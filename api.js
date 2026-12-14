import { randomBytes, createHash } from "node:crypto";
import { security, deviceName, gmailKey, mailboxSQL } from "./security.js";
import { privacy } from "./privacy.js";
import { fleetMap,localFleet,preferences } from "./live.js";
import { convoys } from "./convoys.js";
import { traffic } from "./traffic.js";
const secret = () => randomBytes(32).toString("base64url");
const hash = (value) => createHash("sha256").update(value).digest("hex");
const ranks = [
  [0, "Recruit"],
  [1000, "Driver"],
  [5000, "Senior Driver"],
  [15000, "Fleet Captain"],
  [50000, "Roadmaster"],
];
const teams = { HR: "Human Resources", CC: "Convoy Control", ET: "Event Team" };
const rank = (points) =>
  ranks.findLast(([threshold]) => points >= threshold)[1];
function fail(status, message) {
  throw Object.assign(new Error(message), { status });
}
function field(value, max = 100) {
  if (typeof value !== "string" || !value.trim() || value.trim().length > max)
    fail(400, "Missing or invalid text field.");
  return value.trim();
}
function truckersLink(value) {
  const match = /^https?:\/\/(?:www\.)?truckersmp\.com\/user\/([1-9]\d{0,15})\/?(?:[?#].*)?$/i.exec(field(value,500));
  if (!match) fail(400,"Enter a TruckersMP profile link like https://truckersmp.com/user/123456.");
  return "https://truckersmp.com/user/"+match[1];
}
export async function dispatch({
  get,
  all,
  run,
  route,
  data,
  headers,
  address,
  secure,
  setHeader,
  reply,
  smtp,
  deliverConfirmations,
  passwordHash,
  factorKey,
  sendCode,
  background,
  fleet=localFleet,
  verifyHuman,
}) {
  const auth = security({get,all,run,address,passwordHash,factorKey,sendCode,background,reply,data,verifyHuman});
  if (route === "POST /api/reset") return auth.reset();
  async function openings(uid) {
    const [settings, own, applicants] = await Promise.all([
      all("SELECT * FROM recruitment"),
      all(
        "SELECT team,status,waiting,reason,motivation,hr_visible FROM applications WHERE uid=?",
        uid,
      ),
      staff
        ? all(`SELECT team,uid,name,motivation,experience,availability,a.status,a.reason,a.waiting,a.hr_visible
      FROM applications a JOIN users u ON u.id=a.uid
      WHERE (a.status IN ('pending','reviewing') OR (a.motivation IS NOT NULL AND a.status IN ('accepted','declined')))
      AND u.status='approved' AND (?=1 OR (a.hr_visible=1 AND a.team IN ('CC','ET') AND a.uid!=?))
      ORDER BY a.status NOT IN ('pending','reviewing'), name`, Number(admin), uid)
        : [],
    ]);
    return Object.entries(teams).map(([team, name]) => {
      const row = settings.find((item) => item.team === team);
      const entry = own.find((item) => item.team === team);
      return {
        team,
        name,
        canManage: managesTeam(team),
        hrVisible: Boolean(entry?.hr_visible),
        closes: row?.closes ?? null,
        open: Boolean(row?.enabled && (!row.closes || row.closes > Date.now())),
        application: entry?.status,
        waiting: Boolean(entry?.waiting),
        reason: entry?.status === "declined" ? entry.reason : undefined,
        canMessage: Boolean(
          entry &&
            entry.status !== "revoked" &&
            (entry.motivation ||
              ["pending", "reviewing"].includes(entry.status)),
        ),
        applicants: applicants.filter((item) => item.team === team),
      };
    });
  }
  const applying = route === "POST /api/driver-application";
  if (applying || route === "POST /api/login" || route === "POST /api/register") {
    const password = data.password;
    if (typeof password !== "string" || password.length > 256)
      fail(400, "Invalid password.");
    const now = Date.now();
    await auth.limit("auth-ip",address,30);
    if (applying || route === "POST /api/register") {
      const action = applying ? "driver-application" : "register";
      const confirming = Boolean(verifyHuman && data.signupCode);
      if (!confirming) await auth.challenge(action);
      if (data.termsVersion !== "2026-12-12")
        fail(400, "Please refresh and accept the current Terms of Service before submitting.");
      const application = applying ? JSON.stringify({
        profile: truckersLink(data.profile),
        about: field(data.about, 1000),
        motivation: field(data.motivation, 1000),
      }) : null;
      const name = field(data.name, 50);
      const email = field(data.email || "", 254).toLowerCase();
      if (
        !/^[a-z0-9]+(?:\.[a-z0-9]+)*(?:\+[a-z0-9._-]+)?@gmail\.com$/.test(email)
      )
        fail(400, "Enter a valid @gmail.com address.");
      if (name.includes("@"))
        fail(400, "Choose a public driver name without @.");
      if (password.length < 8) fail(400, "Use at least 8 characters.");
      if (confirming) {
        const code = String(data.signupCode).trim();
        const consumed = await run("DELETE FROM auth_codes WHERE uid IS NULL AND purpose='signup' AND digest=? AND expires>?",
          hash(action+":"+email+":"+code),now);
        if (!consumed.changes) fail(400,"Invalid or expired email code. Request a new code.");
      } else await auth.limit(action,address,3,3600000);
      if (await get(`SELECT id FROM users WHERE ${mailboxSQL}=? OR name=?`,gmailKey(email),email))
        fail(409, "Email unavailable.");
      if (await get("SELECT id FROM users WHERE name=?", name))
        fail(409, "Name unavailable.");
      if (verifyHuman && !confirming) {
        if (!sendCode) fail(503,"Registration email unavailable. Contact the operator.");
        await auth.limit("signup-mail",gmailKey(email),3,3600000);
        const code=randomBytes(16).toString("hex");
        const digest=hash(action+":"+email+":"+code);
        await run("INSERT INTO auth_codes(uid,purpose,digest,expires) VALUES(NULL,'signup',?,?)",digest,now+900000);
        try {
          await sendCode(email,"NorrFood Express | Verify your registration",
            "Enter this one-time code on the NorrFood Express website within 15 minutes:\n\n"+code+
            "\n\nNever share it. If you did not request it, ignore this email.");
        } catch {
          await run("DELETE FROM auth_codes WHERE purpose='signup' AND digest=?",digest);
          fail(503,"Could not send your verification code. Please try again later.");
        }
        return reply({verifySignup:true},202);
      }
      const inserted = await run(
        `INSERT INTO users(name,email,password,role,status,driver_application,terms_version,terms_accepted_at,email_verified_at)
         SELECT ?,?,?,'driver','pending',?,?,?,? WHERE NOT EXISTS(SELECT 1 FROM users WHERE ${mailboxSQL}=?)`,
        name,
        email,
        await passwordHash(password),
        application,
        data.termsVersion,
        now,
        confirming ? now : null,
        gmailKey(email),
      );
      if (!inserted.changes) fail(409,"Email unavailable.");
      void deliverConfirmations();
      return reply({ status: "pending", mailConfigured: Boolean(smtp) }, 201);
    }
    const login = field(data.email ?? data.name, 254);
    const u = await get(
      "SELECT * FROM users WHERE status!='erased' AND (email=? OR ((email IS NULL OR role='admin') AND name=?))",
      login,
      login,
    );
    const bucket = await auth.loginCheck(u ? "id:"+u.id : "name:"+login.toLowerCase());
    if (!await auth.passwordMatches(u,password)) {
      await auth.record("failed");
      fail(401, "Incorrect Gmail address, legacy username or password.");
    }
    if (u.status !== "approved") fail(403, "Registration " + u.status + ".");
    if (u.factor && !data.code) {
      await run("UPDATE auth_limits SET attempts=attempts-1 WHERE bucket=? AND attempts>0",bucket);
      return reply({requiresCode:true});
    }
    await auth.loginFactor(u);
    const token = secret();
    const lifetimeSeconds = 7 * 24 * 60 * 60;
    await run("DELETE FROM sessions WHERE expires<=?", now);
    const created = await run(
      "INSERT INTO sessions(hash,uid,expires) SELECT ?,id,? FROM users WHERE id=? AND password=? AND factor IS ? AND status='approved'",
      hash(token),
      Date.now() + lifetimeSeconds * 1000,
      u.id,u.password,u.factor,
    );
    if (!created.changes) fail(403,"Account changed. Please sign in again.");
    await run("UPDATE session_devices SET device=? WHERE hash=?",deviceName(headers["user-agent"]),hash(token));
    await run("DELETE FROM auth_limits WHERE bucket=?",bucket);
    setHeader(
      "Set-Cookie",
      "vtc=" +
        token +
        "; HttpOnly; SameSite=Strict; Path=/" +
        (data.stayLoggedIn === true ? "; Max-Age=" + lifetimeSeconds : "") +
        (secure ? "; Secure" : ""),
    );
    return reply({ ok: true });
  }
  const cookie = /(?:^|;\s*)vtc=([\w-]+)/.exec(headers.cookie || "")?.[1] || "";
  const tracked =
    route === "POST /api/tracked" || route === "POST /api/check-tracker";
  const liveUpload=route==="POST /api/live";
  const user = tracked || liveUpload
    ? await get(
        "SELECT * FROM users WHERE token=? AND status='approved'",
        hash(/^Bearer ([\w-]+)$/.exec(headers.authorization || "")?.[1] || ""),
      )
    : await get(
        `SELECT u.*, s.expires AS sessionExpires,
          EXISTS(SELECT 1 FROM applications WHERE uid=u.id AND team='HR' AND status='accepted') AS hr
          FROM users u JOIN sessions s ON s.uid=u.id WHERE s.hash=? AND s.expires>? AND u.status='approved'`,
        hash(cookie),
        Date.now(),
      );
  if (!user) fail(401, "Sign in required.");
  if (route.startsWith("GET /api/traffic/")) {
    const snapshot=await traffic(route.slice("GET /api/traffic/".length));
    if (!snapshot) fail(503,"Traffic feed unavailable. Retrying shortly.");
    return reply(snapshot);
  }
  if (liveUpload || route==="GET /api/map" || route==="POST /api/map-settings")
    return fleetMap({route,user,get,all,run,reply,data,fail,secret,fleet});
  if (route === "POST /api/security") return auth.settings(user,hash(cookie));
  const unreadCount = async () => (await get(
    "SELECT count(*) AS total FROM notifications WHERE uid=? AND seen=0",user.id)).total;
  if (route === "POST /api/notifications") {
    const {action,id}=data;
    if (action==="read" || action==="readAll") {
      if (!Number.isSafeInteger(id) || id<1) fail(400,"Invalid notification.");
      const condition=action==="read" ? "id=?" : "id<=?";
      await run("UPDATE notifications SET seen=1 WHERE uid=? AND seen=0 AND "+condition,user.id,id);
    } else if (action==="list") {
      const before=data.before ?? Number.MAX_SAFE_INTEGER;
      if (!Number.isSafeInteger(before) || before<1) fail(400,"Invalid page.");
      const rows=await all("SELECT id,message,destination,created,seen FROM notifications WHERE uid=? AND id<? ORDER BY id DESC LIMIT 26",user.id,before);
      return reply({items:rows.slice(0,25),more:rows.length>25,unread:await unreadCount()});
    } else if (action!=="count") fail(400,"Invalid action.");
    return reply({unread:await unreadCount()});
  }
  if (route==="POST /api/avatars") {
    const {ids}=data;
    if (!Array.isArray(ids) || !ids.length || ids.length>25 || !ids.every(Number.isSafeInteger))
      fail(400,"Invalid driver list.");
    return reply(await all(`SELECT uid,avatar FROM driver_profiles p JOIN users u ON u.id=p.uid
      WHERE u.status='approved' AND p.avatar!='' AND uid IN (${ids.map(()=>"?").join(",")})`,...ids));
  }
  if (route === "POST /api/profile") {
    const {id,action} = data;
    if (!Number.isSafeInteger(id)) fail(400,"Choose a driver.");
    if (action==="save") {
      if (id!==user.id) fail(403,"You can only edit your own profile.");
      const {bio,avatar,truckersmp} = data;
      if (typeof bio!=="string" || bio.length>400 || typeof truckersmp!=="string")
        fail(400,"Use a bio of up to 400 characters and a valid profile link.");
      if (typeof avatar!=="string" || avatar.length>13500 ||
          (avatar && !/^data:image\/jpeg;base64,\/9j\/[A-Za-z0-9+/]+={0,2}$/.test(avatar)))
        fail(400,"Choose a valid profile photo.");
      await run("UPDATE driver_profiles SET bio=?,truckersmp=?,avatar=? WHERE uid=?",
        bio.trim(),truckersmp.trim() ? truckersLink(truckersmp) : "",avatar,id);
    } else if (action!=="view") fail(400,"Invalid profile action.");
    const profile = await get(`SELECT p.bio,p.truckersmp,p.avatar,p.since,p.exact_date,u.name,
      (SELECT group_concat(team) FROM applications WHERE uid=u.id AND status='accepted') AS teams,
      (SELECT max(meters) FROM jobs WHERE uid=u.id AND status='approved' AND source!='distance') AS longest
      FROM driver_profiles p JOIN users u ON u.id=p.uid WHERE u.status='approved' AND u.id=?`,id);
    if (!profile) fail(404,"Driver profile unavailable.");
    return reply(profile);
  }
  const admin = user.role === "admin";
  const staff = admin || Boolean(user.hr);
  const audit = (action,subject=null) => run(
    "INSERT INTO staff_activity(actor,action,subject,recorded) VALUES(?,?,?,?)",
    user.id,action,subject,Date.now());
  if (route === "POST /api/privacy")
    return privacy({user,data,auth,all,get,run,reply,audit,setHeader,session:hash(cookie)});
  if (route === "POST /api/convoys")
    return convoys({user,data,all,get,run,reply,audit,field,fail});
  const managesTeam = team => admin || (staff && ["CC","ET"].includes(team));
  async function canReview(team, id) {
    return admin || (managesTeam(team) && id !== user.id && Number.isSafeInteger(id) &&
      Boolean(await get("SELECT 1 FROM applications WHERE team=? AND uid=? AND hr_visible=1", team, id)));
  }
  if (route === "POST /api/logout") {
    await run("DELETE FROM sessions WHERE hash=?", hash(cookie));
    setHeader(
      "Set-Cookie",
      "vtc=; Path=/; Max-Age=0; HttpOnly; SameSite=Strict",
    );
    return reply({ ok: true });
  }
  if (route === "POST /api/check-tracker") return reply({ ok: true });
  if (route === "POST /api/token") {
    const token = secret();
    await run("UPDATE users SET token=? WHERE id=?", hash(token), user.id);
    return reply({ token });
  }
  if (tracked && data.kind === "distance") {
    const meters = Math.round(data.km * 1000);
    if (
      typeof data.km !== "number" ||
      !Number.isSafeInteger(meters) ||
      meters < 1 ||
      meters > 100000000
    )
      fail(400, "Invalid driving distance.");
    await run(
      `INSERT INTO jobs(uid,source,status,event,meters)
           VALUES(?,'distance','approved',?,?) ON CONFLICT(uid,event) DO NOTHING`,
      user.id,
      field(data.event, 200),
      meters,
    );
    return reply({ ok: true });
  }
  if (route === "POST /api/manual" || tracked) {
    const origin = field(data.origin),
      destination = field(data.destination),
      cargo = field(data.cargo);
    const meters = Math.round(data.km * 1000);
    if (
      typeof data.km !== "number" ||
      !Number.isSafeInteger(meters) ||
      meters < 1 ||
      meters > 100000000
    )
      fail(400, "Invalid distance.");
    const event = tracked ? field(data.event, 200) : null;
    await run(
      "INSERT INTO jobs(uid,origin,destination,cargo,meters,evidence,source,status,event) VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(uid,event) DO NOTHING",
      user.id,
      origin,
      destination,
      cargo,
      meters,
      tracked ? "" : field(data.evidence, 1000),
      tracked ? "tracker" : "manual",
      tracked ? "approved" : "pending",
      event,
    );
    return reply({ ok: true });
  }
  if (route === "POST /api/member") {
    if (!staff || (!admin && (data.remove === true || data.id === user.id)))
      fail(403, "Admin required.");
    if (!Number.isSafeInteger(data.id)) fail(400, "Invalid member.");
    if (!admin && !(await get("SELECT 1 FROM users WHERE id=? AND role='driver'", data.id)))
      fail(403, "Only driver ranks can be changed.");
    if (data.remove === true) {
      if (data.id === user.id) fail(400, "You cannot remove your own account.");
      if (
        !(
          await run(
            "UPDATE users SET status='removed',token=NULL WHERE id=? AND status NOT IN ('removed','erased')",
            data.id,
          )
        ).changes
      )
        fail(404, "Member unavailable.");
      await audit("Removed member",data.id);
    } else {
      if (data.rank !== null && !ranks.some(([, name]) => name === data.rank))
        fail(400, "Invalid rank.");
      if (
        !(
          await run(
            "UPDATE users SET assigned_rank=? WHERE id=? AND status='approved'",
            data.rank,
            data.id,
          )
        ).changes
      )
        fail(404, "Member unavailable.");
      await audit("Set rank · "+(data.rank || "Automatic"),data.id);
    }
    return reply({ ok: true });
  }
  if (route === "POST /api/recruitment") {
    if (!managesTeam(data.team)) fail(403, "Recruitment access required.");
    const { team, open, closes } = data;
    if (
      typeof team !== "string" ||
      !Object.hasOwn(teams, team) ||
      typeof open !== "boolean"
    )
      fail(400, "Invalid team settings.");
    if (
      closes !== null &&
      (!Number.isSafeInteger(closes) ||
        closes <= Date.now() ||
        closes > 8640000000000000)
    )
      fail(400, "Choose a future closing time.");
    await run(
      "INSERT OR REPLACE INTO recruitment(team,enabled,closes) VALUES(?,?,?)",
      team,
      Number(open),
      open ? closes : null,
    );
    await audit(team+" recruitment · "+(open ? "opened" : "closed"));
    return reply({ ok: true });
  }
  if (route === "POST /api/messages") {
    const { id, team } = data;
    const reviewer = await canReview(team, id);
    if (!reviewer && id !== user.id)
      fail(403, "Private conversation.");
    if (
      !Number.isSafeInteger(id) ||
      typeof team !== "string" ||
      !(await get(
        "SELECT 1 FROM applications WHERE team=? AND uid=? AND status!='revoked' AND (motivation IS NOT NULL OR status IN ('pending','reviewing'))",
        team,
        id,
      ))
    )
      fail(404, "Application unavailable.");
    if (data.allowReplies !== undefined) {
      if (!reviewer) fail(403, "Reviewer access required.");
      if (typeof data.allowReplies !== "boolean")
        fail(400, "Invalid reply permission.");
      const enabled = Number(data.allowReplies);
      const changed = await run(
        `UPDATE applications SET allow_replies=?,
          waiting=CASE WHEN status IN ('pending','reviewing') THEN ? ELSE 0 END,
          status=CASE WHEN status='pending' AND ?=1 THEN 'reviewing' ELSE status END
          WHERE team=? AND uid=? AND allow_replies!=?`,
        enabled,
        enabled,
        enabled,
        team,
        id,
        enabled,
      );
      if (changed.changes) await audit(team+" replies · "+(enabled ? "enabled" : "disabled"),id);
    }
    if (data.message !== undefined) {
      if (
        !(
          await run(
            `INSERT INTO recruitment_messages(team,applicant,sender,message,sent)
          SELECT team,uid,?,?,? FROM applications WHERE team=? AND uid=? AND status!='revoked'
          AND (allow_replies=1 OR ?=1)`,
            user.id,
            field(data.message, 2000),
            Date.now(),
            team,
            id,
            Number(reviewer),
          )
        ).changes
      )
        fail(403, "A reviewer must enable replies first.");
      if (reviewer) await audit(team+" · sent recruitment message",id);
    }
    const messages = await all(
      `SELECT m.id,u.name,u.role,m.message,m.sent FROM recruitment_messages m
        LEFT JOIN users u ON u.id=m.sender WHERE m.team=? AND m.applicant=? ORDER BY m.id`,
      team,
      id,
    );
    const application = await get(
      "SELECT allow_replies,waiting,status,reason FROM applications WHERE team=? AND uid=?",
      team,
      id,
    );
    return reply({
      messages,
      allowReplies: Boolean(application.allow_replies),
      waiting: Boolean(application.waiting),
      status: application.status,
      reason: application.reason,
    });
  }
  if (route === "POST /api/apply") {
    const team = field(data.team, 2);
    const answers = [data.motivation, data.experience, data.availability].map(
      (value) => field(value, 1000),
    );
    if (
      !(
        await run(
          `INSERT INTO applications(team,uid,motivation,experience,availability,hr_visible)
          SELECT team,?,?,?,?,team IN ('CC','ET') FROM recruitment WHERE team=? AND enabled=1 AND (closes IS NULL OR closes>?)
          ON CONFLICT(team,uid) DO UPDATE SET motivation=excluded.motivation,experience=excluded.experience,
          availability=excluded.availability,status='pending',reason=NULL,allow_replies=0 WHERE applications.status IN ('declined','revoked')`,
          user.id,
          ...answers,
          team,
          Date.now(),
        )
      ).changes
    )
      fail(409, "Recruitment closed or already applied.");
    return reply({ ok: true });
  }
  if (route === "POST /api/team") {
    const { id, team, action } = data;
    if (!admin && (!["review","accept","decline"].includes(action) || !(await canReview(team,id))))
      fail(403, "Admin required.");
    if (
      !Number.isSafeInteger(id) ||
      typeof team !== "string" ||
      !Object.hasOwn(teams, team) ||
      !(await get("SELECT id FROM users WHERE id=? AND status='approved'", id))
    )
      fail(400, "Invalid member or team.");
    if (action === "assign") {
      await run(
        `INSERT INTO applications(team,uid,status) VALUES(?,?,'accepted')
          ON CONFLICT(team,uid) DO UPDATE SET status='accepted',reason=NULL`,
        team,
        id,
      );
    } else {
      if (!["review", "accept", "decline", "revoke"].includes(action))
        fail(400, "Invalid decision.");
      const status = {
        review: "reviewing",
        accept: "accepted",
        decline: "declined",
        revoke: "revoked",
      }[action];
      const current = action === "revoke" ? "accepted" : "pending";
      const alternative =
        action === "accept" || action === "decline" ? "reviewing" : current;
      const reason =
        action === "decline" && data.reason ? field(data.reason, 2000) : null;
      if (
        !(
          await run(
            "UPDATE applications SET status=?,reason=? WHERE team=? AND uid=? AND status IN (?,?)",
            status,
            reason,
            team,
            id,
            current,
            alternative,
          )
        ).changes
      )
        fail(409, "Application or role changed. Refresh and try again.");
    }
    await audit(team+" · "+action,id);
    return reply({ ok: true });
  }
  if (route === "POST /api/delete-job") {
    if (user.role !== "admin") fail(403, "Admin required.");
    if (!Number.isSafeInteger(data.id) || data.id < 1)
      fail(400, "Invalid job.");
    // Retain the event ID so a delayed tracker retry cannot restore this job.
    if (
      !(
        await run(
          "UPDATE jobs SET status='deleted' WHERE id=? AND status!='deleted'",
          data.id,
        )
      ).changes
    )
      fail(404, "Job no longer exists.");
    await audit("Deleted job #"+data.id,(await get("SELECT uid FROM jobs WHERE id=?",data.id))?.uid);
    return reply({ ok: true });
  }
  if (route === "POST /api/review") {
    if (!admin && !(staff && data.kind === "user")) fail(403, "Admin required.");
    const table = { job: "jobs", user: "users" }[data.kind];
    if (
      !["jobs", "users"].includes(table) ||
      !["approved", "rejected"].includes(data.status) ||
      !Number.isSafeInteger(data.id)
    )
      fail(400, "Invalid review.");
    if (
      !(
        await run(
          "UPDATE " + table + " SET status=? WHERE id=? AND status='pending'",
          data.status,
          data.id,
        )
      ).changes
    )
      fail(409, "No longer pending.");
    if (table==="jobs") await audit("Job #"+data.id+" · "+data.status,(await get("SELECT uid FROM jobs WHERE id=?",data.id))?.uid);
    else await audit("Registration · "+data.status,data.id);
    return reply({ ok: true });
  }
  if (route === "POST /api/fleet-jobs") {
    if (!admin) fail(403,"Admin required.");
    const {page=1,size=25} = data;
    if (![25,50,100].includes(size) || !Number.isSafeInteger(page) || page<1)
      fail(400,"Invalid page or page size.");
    const source = `FROM jobs j JOIN users u ON u.id=j.uid
      WHERE j.source!='distance' AND j.status!='deleted'`;
    const {total} = await get("SELECT count(*) AS total "+source);
    const pages = Math.max(1,Math.ceil(total/size));
    const current = Math.min(page,pages);
    const jobs = await all(`SELECT j.id,j.uid,u.name,origin,destination,cargo,meters/1000.0 km,source,j.status
      ${source} ORDER BY j.id DESC LIMIT ? OFFSET ?`,size,(current-1)*size);
    return reply({jobs,total,pages,page:current,size});
  }
  if (route === "GET /api/dashboard") {
    const monday = new Date();
    monday.setUTCHours(0, 0, 0, 0);
    monday.setUTCDate(monday.getUTCDate() - ((monday.getUTCDay() + 6) % 7));
    const weekStart = monday.getTime() / 1000;
    const leaderboard = (
      await all(
        `SELECT u.id,u.name,u.assigned_rank, COUNT(j.id) FILTER (WHERE j.source!='distance') jobs, COALESCE(SUM(j.meters),0) meters,
          COALESCE(SUM(j.meters) FILTER (WHERE j.source='distance'),0) extraMeters,
          COUNT(j.id) FILTER (WHERE j.source!='distance' AND j.logged_at >= ? AND j.logged_at < ?) weeklyJobs,
          COALESCE(SUM(j.meters) FILTER (WHERE j.logged_at >= ? AND j.logged_at < ?),0) weeklyMeters,
          COALESCE(SUM(j.meters) FILTER (WHERE j.source='distance' AND j.logged_at >= ? AND j.logged_at < ?),0) weeklyExtraMeters
         FROM users u LEFT JOIN jobs j ON j.uid=u.id AND j.status='approved'
         WHERE u.status='approved' GROUP BY u.id ORDER BY meters DESC,u.name,u.id`,
        weekStart,
        weekStart + 604800,
        weekStart,
        weekStart + 604800,
        weekStart,
        weekStart + 604800,
      )
    ).map((row) => {
      const points = Math.ceil(row.meters / 1000);
      return { ...row, points, rank: row.assigned_rank ?? rank(points) };
    });
    const { points } = leaderboard.find((row) => row.id === user.id);
    const next = ranks.find(([threshold]) => threshold > points);
    const today=Math.floor(Date.now()/86400000);
    const daily=await all(`SELECT CAST(logged_at/86400 AS INTEGER) AS day,
      SUM(CASE WHEN source='distance' THEN meters ELSE 0 END) AS free,
      SUM(CASE WHEN source!='distance' THEN meters ELSE 0 END) AS delivery
      FROM jobs WHERE uid=? AND status='approved' AND logged_at>=? AND logged_at<?
      GROUP BY 1 ORDER BY 1`,user.id,(today-29)*86400,(today+1)*86400);
    const jobs = await all(
      "SELECT id,origin,destination,cargo,meters/1000.0 km,status,source FROM jobs WHERE uid=? AND source!='distance' AND status!='deleted' ORDER BY id DESC",
      user.id,
    );
    return reply({
      staff,
      mapSettings:preferences(await get("SELECT map_key,map_speed,map_cargo FROM driver_profiles WHERE uid=?",user.id)),
      unread:await unreadCount(),
      today,daily,rankStart:ranks.findLast(([threshold])=>threshold<=points)[0],
      sessionRemainingMs: Math.max(0, user.sessionExpires - Date.now()),
      user: { id: user.id, name: user.name, role: user.role },
      points,
      rank: user.assigned_rank ?? rank(points),
      assigned: Boolean(user.assigned_rank),
      nextRank:
        next && !user.assigned_rank ? { name: next[1], points: next[0] } : null,
      members: staff
        ? await all(`SELECT id,name,CASE WHEN ?=1 THEN email END AS email,role,status,assigned_rank,
          (SELECT group_concat(team) FROM applications WHERE uid=users.id AND status='accepted') teams
          FROM users WHERE status NOT IN ('removed','erased') ORDER BY name`, Number(admin))
        : [],
      mailConfigured: admin && Boolean(smtp),
      protection: admin ? {
        managed: Boolean(verifyHuman),
        counts: await all("SELECT bucket,attempts FROM auth_limits WHERE bucket LIKE 'daily:%' AND expires>?",Date.now())
      } : undefined,
      ranks: ranks.map(([, name]) => name),
      recruitment: await openings(user.id),
      jobs,
      leaderboard,
      recentJobs: await all(`SELECT u.id AS uid,u.name,j.origin,j.destination,j.cargo,j.meters/1000.0 AS km,j.logged_at
        FROM jobs j JOIN users u ON u.id=j.uid
        WHERE u.status='approved' AND j.status='approved' AND j.source IN ('manual','tracker')
        ORDER BY j.logged_at DESC,j.id DESC LIMIT 10`),
      weekStart: monday.toISOString().slice(0, 10),
      pendingUsers: staff
        ? await all("SELECT id,name,CASE WHEN ?=1 THEN email END AS email,driver_application FROM users WHERE status='pending' AND role='driver'", Number(admin))
        : [],
      pendingJobs: admin
        ? await all(
            "SELECT j.id,u.name,origin,destination,cargo,meters/1000.0 km,evidence FROM jobs j JOIN users u ON u.id=j.uid WHERE j.status='pending'",
          )
        : [],
    });
  }
  fail(404, "Not found.");
}
