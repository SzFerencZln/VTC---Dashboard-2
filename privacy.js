const day = 86400000;
const categories = ["Access", "Correction", "Erasure", "Restriction", "Objection", "Portability", "Other"];
const fail = (status, message) => { throw Object.assign(new Error(message), {status}); };

export async function cleanup(run, now = Date.now()) {
  for (const table of ["sessions","auth_codes","auth_limits"])
    await run("DELETE FROM " + table + " WHERE expires<=?", now);
  await run("DELETE FROM privacy_requests WHERE status='closed' AND updated<=?", now - 90*day);
  await run("UPDATE driver_profiles SET map_convoy=NULL WHERE map_convoy IN (SELECT id FROM convoys WHERE departure<=?)",now-6*3600000);
  await run("DELETE FROM notifications WHERE created<=?",now - 30*day);
  await run("DELETE FROM staff_activity WHERE recorded<=?", now - 90*day);
  const clear = "NOT EXISTS(SELECT 1 FROM privacy_requests p WHERE p.uid=users.id AND p.status!='closed')";
  await run(`UPDATE users SET status='erased' WHERE role='driver' AND status IN ('removed','rejected')
    AND decision_at<=? AND ${clear}`, now - 30*day);
  await run(`UPDATE users SET driver_application=NULL WHERE status='approved' AND driver_application IS NOT NULL
    AND decision_at<=? AND ${clear}`, now - 90*day);
  // Keep the team decision (including an accepted role), but clear the underlying interview.
  await run(`UPDATE applications SET motivation=NULL,experience=NULL,availability=NULL,reason=NULL,
    allow_replies=0,waiting=0,closed_at=NULL WHERE status IN ('accepted','declined','revoked')
    AND closed_at<=? AND NOT EXISTS(SELECT 1 FROM privacy_requests p WHERE p.uid=applications.uid AND p.status!='closed')`,
    now - 90*day);
}

export async function privacy({user, data, auth, all, get, run, reply, audit, setHeader, session}) {
  const {action} = data;
  const now = Date.now();
  const uid = user.id;
  const requestFields = "id,kind,details,status,response,created,updated";
  const mine = () => all("SELECT "+requestFields+" FROM privacy_requests WHERE uid=? ORDER BY id DESC",uid);
  if (action === "list") return reply({categories,requests:await mine()});
  if (action === "submit") {
    if (!categories.includes(data.kind) || typeof data.details !== "string" ||
        !data.details.trim() || data.details.length>2000) fail(400,"Enter a request of up to 2,000 characters.");
    await auth.limit("privacy",uid,5);
    await run(`INSERT INTO privacy_requests(uid,kind,details,created,updated)
      SELECT id,?,?,?,? FROM users WHERE id=? AND status='approved'`,
      data.kind,data.details.trim(),now,now,uid);
    return reply({ok:true},201);
  }
  if (action === "admin" || action === "respond") {
    if (user.role!=="admin") fail(403,"Admin required.");
    if (action === "admin") {
      const before = Number.isSafeInteger(data.before) ? data.before : Number.MAX_SAFE_INTEGER;
      const requests = await all(`SELECT r.*,u.name FROM privacy_requests r JOIN users u ON u.id=r.uid
        ORDER BY r.status='closed',r.updated DESC`);
      const activity = await all(`SELECT a.id,a.action,a.recorded,u.name AS actor,t.name AS subject
        FROM staff_activity a LEFT JOIN users u ON a.actor=u.id LEFT JOIN users t ON a.subject=t.id
        WHERE a.id<? ORDER BY a.id DESC LIMIT 50`,before);
      return reply({requests,activity});
    }
    if (!Number.isSafeInteger(data.id) || !["reviewing","closed"].includes(data.status) ||
        typeof data.response!=="string" || data.response.length>2000 ||
        (data.status==="closed" && !data.response.trim())) fail(400,"Add a reply before closing the request.");
    const updated = await get(`UPDATE privacy_requests SET status=?,response=?,updated=?
      WHERE id=? AND status!='closed' AND updated=? RETURNING uid`,
      data.status,data.response.trim(),now,data.id,data.updated);
    if (!updated) fail(409,"This request has changed. Refresh and try again.");
    await audit("Privacy request #"+data.id+" · "+data.status,updated.uid);
    return reply({ok:true});
  }
  if (!["export","erase"].includes(action)) fail(400,"Unknown privacy action.");
  if (action==="erase" && (data.confirmation!=="DELETE" || user.role==="admin"))
    fail(403,"Driver accounts only. Type DELETE to confirm.");
  await auth.limit("privacy-identity",uid,6,5*60000);
  if (!await auth.passwordMatches(user,data.password)) fail(403,"Incorrect current password.");
  if (user.factor) {
    if (!/^\d{6}$/.test(data.code || "")) fail(400,"Enter your current six-digit authenticator code.");
    await auth.loginFactor(user);
  }
  if (action==="erase") {
    const result = await run(`UPDATE users SET status='erased' WHERE id=? AND role='driver' AND status='approved'
      AND password=? AND factor IS ? AND EXISTS(SELECT 1 FROM sessions WHERE hash=? AND uid=? AND expires>?)`,
      uid,user.password,user.factor,session,uid,Date.now());
    if (!result.changes) fail(409,"Account changed. Sign in again.");
    setHeader("Set-Cookie","vtc=; Path=/; Max-Age=0; HttpOnly; SameSite=Strict");
    return reply({ok:true});
  }
  // Explicit columns keep secrets, other members' profiles and internal IDs out of downloads.
  const profile = await get(`SELECT name,email,role,status,assigned_rank,terms_version,terms_accepted_at,
    email_verified_at,factor IS NOT NULL AS two_factor_enabled,token IS NOT NULL AS tracker_paired
    FROM users WHERE id=?`,uid);
  const driverProfile = await get("SELECT bio,truckersmp,avatar,since,exact_date,map_key IS NOT NULL AS map_enabled,map_speed,map_cargo,map_convoy FROM driver_profiles WHERE uid=?",uid);
  const jobs = await all(`SELECT origin,destination,cargo,meters,evidence,source,status,
    logged_at*1000 AS recorded FROM jobs WHERE uid=? ORDER BY id`,uid);
  const applications = await all(`SELECT team,motivation,experience,availability,status,reason,allow_replies,waiting
    FROM applications WHERE uid=?`,uid);
  const messages = await all(`SELECT team,CASE WHEN sender=? THEN 'You' WHEN sender=0 THEN 'System'
    ELSE 'Reviewer' END AS author,message,sent FROM recruitment_messages
    WHERE applicant=? OR sender=? ORDER BY id`,uid,uid,uid);
  const sessions = await all(`SELECT device,expires FROM sessions LEFT JOIN session_devices USING(hash)
    WHERE uid=? AND expires>?`,uid,now);
  const activity = await all("SELECT action,recorded,actor=? AS by_you FROM staff_activity WHERE actor=? OR subject=? ORDER BY id",uid,uid,uid);
  const convoys = await all(`SELECT c.title,c.game,c.server,c.origin,c.destination,c.meeting,c.departure,
    c.cancelled,s.joined,s.attendance FROM convoy_signups s JOIN convoys c ON c.id=s.convoy
    WHERE s.uid=? ORDER BY c.departure`,uid);
  return reply({exportedAt:new Date(now).toISOString(),timestamps:"Unix milliseconds",
    profile,driverApplication:JSON.parse(user.driver_application || "null"),jobs,applications,messages,
    notifications:await all("SELECT destination,message,created,seen FROM notifications WHERE uid=? ORDER BY id",uid),
    sessions,activity,convoys,driverProfile,privacyRequests:await mine()});
}
