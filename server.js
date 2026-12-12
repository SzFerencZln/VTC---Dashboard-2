import http from "node:http";
import nodemailer from "nodemailer";
import { existsSync } from "node:fs";
if (existsSync(".env")) process.loadEnvFile();
import {
  randomBytes,
  createHash,
  scryptSync,
  timingSafeEqual,
} from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

const dir = process.env.VTC_DATA || path.join(import.meta.dirname, "data");
mkdirSync(dir, { recursive: true });
const db = new DatabaseSync(path.join(dir, "dispatch.sqlite"));
db.exec(`PRAGMA journal_mode=WAL;
CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY,name TEXT UNIQUE COLLATE NOCASE,password TEXT NOT NULL,role TEXT NOT NULL,status TEXT NOT NULL,token TEXT UNIQUE);
CREATE TABLE IF NOT EXISTS sessions(hash TEXT PRIMARY KEY,uid INTEGER NOT NULL,expires INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS jobs(id INTEGER PRIMARY KEY,uid INTEGER NOT NULL,origin TEXT,destination TEXT,cargo TEXT,meters INTEGER,evidence TEXT,source TEXT,status TEXT,event TEXT,UNIQUE(uid,event));`);
const get = (sql, ...args) => db.prepare(sql).get(...args);
const all = (sql, ...args) => db.prepare(sql).all(...args);
const run = (sql, ...args) => db.prepare(sql).run(...args);
if (!all("PRAGMA table_info(users)").some(column => column.name === "email")) {
  db.exec("ALTER TABLE users ADD COLUMN email TEXT COLLATE NOCASE");
}
db.exec("CREATE UNIQUE INDEX IF NOT EXISTS users_email ON users(email)");
if (!all("PRAGMA table_info(jobs)").some(column => column.name === "logged_at")) {
  db.exec("ALTER TABLE jobs ADD COLUMN logged_at INTEGER");
}
// A trigger also timestamps submissions from an older server during an upgrade.
db.exec(`CREATE TRIGGER IF NOT EXISTS timestamp_new_job AFTER INSERT ON jobs
  WHEN NEW.logged_at IS NULL BEGIN
    UPDATE jobs SET logged_at=unixepoch() WHERE id=NEW.id;
  END;`);
const secret = () => randomBytes(32).toString("base64url");
const hash = (value) => createHash("sha256").update(value).digest("hex");
function passwordHash(password, salt = randomBytes(16).toString("hex")) {
  return salt + ":" + scryptSync(password, salt, 32).toString("hex");
}
if (!get("SELECT id FROM users WHERE role='admin'")) {
  const password = process.env.VTC_ADMIN_PASSWORD || secret();
  if (password.length < 12)
    throw Error("Use an admin password of at least 12 characters.");
  if (!process.env.VTC_ADMIN_PASSWORD)
    writeFileSync(path.join(dir, "admin-password.txt"), password, {
      mode: 0o600,
      flag: "wx",
    });
  run(
    "INSERT INTO users(name,password,role,status) VALUES('admin',?,'admin','approved')",
    passwordHash(password),
  );
}
const ranks = [
  [0, "Recruit"],
  [1000, "Driver"],
  [5000, "Senior Driver"],
  [15000, "Fleet Captain"],
  [50000, "Roadmaster"],
];
if (!all("PRAGMA table_info(users)").some(column => column.name === "assigned_rank")) {
  db.exec("ALTER TABLE users ADD COLUMN assigned_rank TEXT");
}
const teams = { HR: "Human Resources", CC: "Convoy Control", ET: "Event Team" };
db.exec(`CREATE TABLE IF NOT EXISTS recruitment(team TEXT PRIMARY KEY, enabled INTEGER, closes INTEGER);
CREATE TABLE IF NOT EXISTS applications(team TEXT, uid INTEGER, PRIMARY KEY(team,uid));
CREATE TRIGGER IF NOT EXISTS revoke_member AFTER UPDATE OF status ON users
WHEN NEW.status='removed' BEGIN
  DELETE FROM sessions WHERE uid=NEW.id;
  DELETE FROM applications WHERE uid=NEW.id;
  UPDATE jobs SET status='deleted' WHERE uid=NEW.id AND status='pending';
END;`);
const applicationColumns = all("PRAGMA table_info(applications)");
if (!applicationColumns.some(column => column.name === "waiting")) {
  db.exec("ALTER TABLE applications ADD COLUMN waiting INTEGER NOT NULL DEFAULT 0");
}
if (!applicationColumns.some(column => column.name === "allow_replies")) {
  db.exec("ALTER TABLE applications ADD COLUMN allow_replies INTEGER NOT NULL DEFAULT 0");
}
for (const column of ["motivation", "experience", "availability", "status", "reason"]) {
  if (!applicationColumns.some(item => item.name === column)) {
    const defaults = column === "status" ? " DEFAULT 'pending'" : "";
    db.exec("ALTER TABLE applications ADD COLUMN " + column + " TEXT" + defaults);
  }
}
db.exec(`CREATE TABLE IF NOT EXISTS recruitment_messages(
  id INTEGER PRIMARY KEY, team TEXT NOT NULL, applicant INTEGER NOT NULL,
  sender INTEGER NOT NULL, message TEXT NOT NULL, sent INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS conversation ON recruitment_messages(team,applicant,id);
CREATE TRIGGER IF NOT EXISTS log_reply_request AFTER UPDATE OF waiting ON applications
WHEN NEW.waiting=1 AND OLD.waiting=0 BEGIN
  INSERT INTO recruitment_messages(team,applicant,sender,message,sent)
    VALUES(NEW.team,NEW.uid,0,'Waiting for user response',unixepoch()*1000);
END;
CREATE TRIGGER IF NOT EXISTS acknowledge_reply AFTER INSERT ON recruitment_messages
WHEN NEW.sender=NEW.applicant BEGIN
  UPDATE applications SET waiting=0 WHERE team=NEW.team AND uid=NEW.applicant AND waiting=1;
END;
CREATE TRIGGER IF NOT EXISTS finish_wait AFTER UPDATE OF status ON applications
WHEN NEW.status!='reviewing' AND NEW.waiting=1 BEGIN
  UPDATE applications SET waiting=0 WHERE team=NEW.team AND uid=NEW.uid;
END;
CREATE TABLE IF NOT EXISTS registration_mail(uid INTEGER PRIMARY KEY);
  CREATE TRIGGER IF NOT EXISTS queue_confirmation AFTER INSERT ON users
  WHEN NEW.email IS NOT NULL AND NEW.status='pending' BEGIN
    INSERT INTO registration_mail VALUES(NEW.id);
  END;`);
const smtp = process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASSWORD
  ? nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port: Number(process.env.SMTP_PORT || 465),
      secure: Number(process.env.SMTP_PORT || 465) === 465,
      requireTLS: true,
      auth: {user: process.env.SMTP_USER, pass: process.env.SMTP_PASSWORD},
    }) : null;
let sending = false;
async function deliverConfirmations() {
  if (!smtp || sending) return;
  sending = true;
  try {
    run("DELETE FROM registration_mail WHERE uid IN (SELECT id FROM users WHERE status!='pending')");
    for (const {uid,email} of all("SELECT uid,email FROM registration_mail JOIN users ON users.id=uid WHERE status='pending'")) {
      try {
        await smtp.sendMail({
          from: process.env.SMTP_FROM || process.env.SMTP_USER, to: email,
          subject: "NorrFood Express registration received",
          text: "We received your NorrFood Express driver registration. An administrator will review it before you can sign in. If you did not register, you can ignore this message.",
        });
        run("DELETE FROM registration_mail WHERE uid=?",uid);
      } catch (error) {
        console.error("Registration email failed. SMTP code:", error.code);
      }
    }
  } finally { sending = false; }
}
if (smtp) {
  setInterval(deliverConfirmations, 60000).unref();
  void deliverConfirmations();
}
function openings(uid, admin) {
  return Object.entries(teams).map(([team,name]) => {
    const row = get("SELECT * FROM recruitment WHERE team=?",team);
    return {
      team, name, closes: row?.closes ?? null,
      open: Boolean(row?.enabled && (!row.closes || row.closes > Date.now())),
      application: get("SELECT status FROM applications WHERE team=? AND uid=?",team,uid)?.status,
      waiting: Boolean(get("SELECT waiting FROM applications WHERE team=? AND uid=?",team,uid)?.waiting),
      reason: get("SELECT reason FROM applications WHERE team=? AND uid=? AND status='declined'",team,uid)?.reason,
      canMessage: Boolean(get("SELECT 1 FROM applications WHERE team=? AND uid=? AND status!='revoked' AND (motivation IS NOT NULL OR status IN ('pending','reviewing'))",team,uid)),
      applicants: admin ? all(`SELECT uid,name,motivation,experience,availability,a.status,a.reason,a.waiting FROM applications a JOIN users u ON u.id=a.uid
        WHERE team=? AND (a.status IN ('pending','reviewing') OR (a.motivation IS NOT NULL AND a.status IN ('accepted','declined')))
        AND u.status='approved' ORDER BY a.status NOT IN ('pending','reviewing'), name`,team) : []
    };
  });
}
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
async function body(req) {
  if (!req.headers["content-type"]?.startsWith("application/json"))
    fail(415, "JSON required.");
  let buf = "";
  req.setEncoding("utf8");
  for await (const chunk of req) {
    buf += chunk;
    if (Buffer.byteLength(buf) > 16384) fail(413, "Request too large.");
  }
  try {
    const obj = JSON.parse(buf);
    if (obj && typeof obj === "object" && !Array.isArray(obj)) return obj;
  } catch {}
  fail(400, "Invalid JSON object.");
}
const staticFiles = new Map([
  ["/", ["public/index.html", "text/html"]],
  ["/road.jpg", ["public/road.jpg", "image/jpeg"]],
  ["/tracker-guide", ["tracker/README.md", "text/plain"]],
  ["/tracker.zip", ["public/tracker.zip", "application/zip"]],
  ["/NorrFoodSetup.exe", ["public/NorrFoodSetup.exe", "application/octet-stream"]],
]);
const attempts = new Map();
const server = http.createServer(async (req, res) => {
  const reply = (obj, status = 200) => {
    res.writeHead(status, {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
    });
    res.end(JSON.stringify(obj));
  };
  res.setHeader("X-Content-Type-Options", "nosniff");
  try {
    let url;
    try {
      url = new URL(req.url, "http://localhost").pathname;
    } catch {
      fail(400, "Invalid request URL.");
    }
    if (req.method === "GET" && !url.startsWith("/api/")) {
      const asset =
        staticFiles.get(url) ||
        (/^\/[\w-]+\.(css|js)$/.test(url) && [
          "public" + url,
          url.endsWith(".js") ? "text/javascript" : "text/css",
        ]);
      if (!asset) fail(404, "Not found.");
      let bytes;
      try {
        bytes = readFileSync(path.join(import.meta.dirname, asset[0]));
      } catch {
        fail(404, "Not found.");
      }
      res.writeHead(200, { "Content-Type": asset[1] + "; charset=utf-8" });
      return res.end(bytes);
    }
    const data = req.method === "POST" ? await body(req) : {};
    const route = req.method + " " + url;
    if (route === "POST /api/login" || route === "POST /api/register") {
      const password = data.password;
      if (typeof password !== "string" || password.length > 256)
        fail(400, "Invalid password.");
      const key = req.socket.remoteAddress,
        now = Date.now();
      const bucket = attempts.get(key);
      if (!bucket || bucket.until <= now)
        attempts.set(key, { count: 0, until: now + 60000 });
      if (++attempts.get(key).count > 30)
        fail(429, "Too many attempts. Try again in a minute.");
      if (url.endsWith("/register")) {
        const name = field(data.name, 50);
        const email = field(data.email || "", 254).toLowerCase();
        if (!/^[a-z0-9]+(?:\.[a-z0-9]+)*(?:\+[a-z0-9._-]+)?@gmail\.com$/.test(email))
          fail(400, "Enter a valid @gmail.com address.");
        if (name.includes("@")) fail(400, "Choose a public driver name without @.");
        if (get("SELECT id FROM users WHERE email=? OR name=?", email, email))
          fail(409, "Email unavailable.");
        if (password.length < 8) fail(400, "Use at least 8 characters.");
        if (get("SELECT id FROM users WHERE name=?", name))
          fail(409, "Name unavailable.");
        run(
          "INSERT INTO users(name,email,password,role,status) VALUES(?,?,?,'driver','pending')",
          name,
          email,
          passwordHash(password),
        );
        void deliverConfirmations();
        return reply({ status: "pending", mailConfigured: Boolean(smtp) }, 201);
      }
      const login = field(data.email ?? data.name, 254);
      const u = get("SELECT * FROM users WHERE email=? OR (email IS NULL AND name=?)", login, login);
      if (
        !u ||
        !timingSafeEqual(
          Buffer.from(u.password),
          Buffer.from(passwordHash(password, u.password.split(":")[0])),
        )
      )
        fail(401, "Incorrect Gmail address, legacy username or password.");
      if (u.status !== "approved") fail(403, "Registration " + u.status + ".");
      const token = secret();
      run("DELETE FROM sessions WHERE expires<=?", now);
      run(
        "INSERT INTO sessions VALUES(?,?,?)",
        hash(token),
        u.id,
        now + 604800000,
      );
      res.setHeader(
        "Set-Cookie",
        "vtc=" +
          token +
          "; HttpOnly; SameSite=Strict; Path=/; Max-Age=604800" +
          (process.env.VTC_HTTPS === "1" ? "; Secure" : ""),
      );
      return reply({ ok: true });
    }
    const cookie =
      /(?:^|;\s*)vtc=([\w-]+)/.exec(req.headers.cookie || "")?.[1] || "";
    const tracked = route === "POST /api/tracked" || route === "POST /api/check-tracker";
    const user = tracked
      ? get(
          "SELECT * FROM users WHERE token=? AND status='approved'",
          hash(
            /^Bearer ([\w-]+)$/.exec(req.headers.authorization || "")?.[1] ||
              "",
          ),
        )
      : get(
          "SELECT u.* FROM users u JOIN sessions s ON s.uid=u.id WHERE s.hash=? AND s.expires>? AND u.status='approved'",
          hash(cookie),
          Date.now(),
        );
    if (!user) fail(401, "Sign in required.");
    if (route === "POST /api/logout") {
      run("DELETE FROM sessions WHERE hash=?", hash(cookie));
      res.setHeader(
        "Set-Cookie",
        "vtc=; Path=/; Max-Age=0; HttpOnly; SameSite=Strict",
      );
      return reply({ ok: true });
    }
    if (route === "POST /api/check-tracker") return reply({ok:true});
    if (route === "POST /api/token") {
      const token = secret();
      run("UPDATE users SET token=? WHERE id=?", hash(token), user.id);
      return reply({ token });
    }
    if (tracked && data.kind === "distance") {
      const meters = Math.round(data.km * 1000);
      if (typeof data.km !== "number" || !Number.isSafeInteger(meters) || meters < 1 || meters > 100000000)
        fail(400, "Invalid driving distance.");
      run(`INSERT INTO jobs(uid,source,status,event,meters)
           VALUES(?,'distance','approved',?,?) ON CONFLICT(uid,event) DO NOTHING`,
           user.id, field(data.event,200), meters);
      return reply({ok:true});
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
      run(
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
      if (user.role !== "admin") fail(403, "Admin required.");
      if (!Number.isSafeInteger(data.id)) fail(400, "Invalid member.");
      if (data.remove === true) {
        if (data.id === user.id) fail(400, "You cannot remove your own account.");
        if (!run("UPDATE users SET status='removed',token=NULL WHERE id=? AND status!='removed'",data.id).changes)
          fail(404, "Member unavailable.");
      } else {
        if (data.rank !== null && !ranks.some(([,name]) => name === data.rank))
          fail(400, "Invalid rank.");
        if (!run("UPDATE users SET assigned_rank=? WHERE id=? AND status='approved'",data.rank,data.id).changes)
          fail(404, "Member unavailable.");
      }
      return reply({ok:true});
    }
    if (route === "POST /api/recruitment") {
      if (user.role !== "admin") fail(403, "Admin required.");
      const {team,open,closes} = data;
      if (typeof team !== "string" || !Object.hasOwn(teams,team) || typeof open !== "boolean")
        fail(400, "Invalid team settings.");
      if (closes !== null && (!Number.isSafeInteger(closes) || closes <= Date.now() || closes > 8640000000000000))
        fail(400, "Choose a future closing time.");
      run("INSERT OR REPLACE INTO recruitment(team,enabled,closes) VALUES(?,?,?)",team,Number(open),open ? closes : null);
      return reply({ok:true});
    }
    if (route === "POST /api/messages") {
      const {id,team} = data;
      if (user.role !== "admin" && id !== user.id) fail(403,"Private conversation.");
      if (!Number.isSafeInteger(id) || typeof team !== "string" ||
          !get("SELECT 1 FROM applications WHERE team=? AND uid=? AND status!='revoked' AND (motivation IS NOT NULL OR status IN ('pending','reviewing'))",team,id))
        fail(404,"Application unavailable.");
      if (data.allowReplies !== undefined) {
        if (user.role !== "admin") fail(403,"Admin required.");
        if (typeof data.allowReplies !== "boolean") fail(400,"Invalid reply permission.");
        const enabled = Number(data.allowReplies);
        run(`UPDATE applications SET allow_replies=?,
          waiting=CASE WHEN status IN ('pending','reviewing') THEN ? ELSE 0 END,
          status=CASE WHEN status='pending' AND ?=1 THEN 'reviewing' ELSE status END
          WHERE team=? AND uid=? AND allow_replies!=?`,enabled,enabled,enabled,team,id,enabled);
      }
      if (data.message !== undefined) {
        if (!run(`INSERT INTO recruitment_messages(team,applicant,sender,message,sent)
          SELECT team,uid,?,?,? FROM applications WHERE team=? AND uid=? AND status!='revoked'
          AND (allow_replies=1 OR ?='admin')`,
          user.id,field(data.message,2000),Date.now(),team,id,user.role).changes)
          fail(403,"An admin must enable replies first.");
      }
      const messages = all(`SELECT m.id,u.name,u.role,m.message,m.sent FROM recruitment_messages m
        LEFT JOIN users u ON u.id=m.sender WHERE m.team=? AND m.applicant=? ORDER BY m.id`,team,id);
      const application = get("SELECT allow_replies,waiting,status,reason FROM applications WHERE team=? AND uid=?",team,id);
      return reply({messages,allowReplies:Boolean(application.allow_replies),waiting:Boolean(application.waiting),
        status:application.status,reason:application.reason});
    }
    if (route === "POST /api/apply") {
      const team = field(data.team,2);
      const answers = [data.motivation,data.experience,data.availability].map(value => field(value,1000));
      if (!run(`INSERT INTO applications(team,uid,motivation,experience,availability)
          SELECT team,?,?,?,? FROM recruitment WHERE team=? AND enabled=1 AND (closes IS NULL OR closes>?)
          ON CONFLICT(team,uid) DO UPDATE SET motivation=excluded.motivation,experience=excluded.experience,
          availability=excluded.availability,status='pending',reason=NULL,allow_replies=0 WHERE applications.status IN ('declined','revoked')`,
          user.id,...answers,team,Date.now()).changes) fail(409,"Recruitment closed or already applied.");
      return reply({ok:true});
    }
    if (route === "POST /api/team") {
      if (user.role !== "admin") fail(403,"Admin required.");
      const {id,team,action} = data;
      if (!Number.isSafeInteger(id) || typeof team !== "string" || !Object.hasOwn(teams,team) ||
          !get("SELECT id FROM users WHERE id=? AND status='approved'",id)) fail(400,"Invalid member or team.");
      if (action === "assign") {
        run(`INSERT INTO applications(team,uid,status) VALUES(?,?,'accepted')
          ON CONFLICT(team,uid) DO UPDATE SET status='accepted',reason=NULL`,team,id);
      } else {
        if (!["review","accept","decline","revoke"].includes(action)) fail(400,"Invalid decision.");
        const status = {review:"reviewing",accept:"accepted",decline:"declined",revoke:"revoked"}[action];
        const current = action === "revoke" ? "accepted" : "pending";
        const alternative = action === "accept" || action === "decline" ? "reviewing" : current;
        const reason = action === "decline" && data.reason ? field(data.reason,2000) : null;
        if (!run("UPDATE applications SET status=?,reason=? WHERE team=? AND uid=? AND status IN (?,?)",
          status,reason,team,id,current,alternative).changes)
          fail(409,"Application or role changed. Refresh and try again.");
      }
      return reply({ok:true});
    }
    if (route === "POST /api/delete-job") {
      if (user.role !== "admin") fail(403, "Admin required.");
      if (!Number.isSafeInteger(data.id) || data.id < 1) fail(400, "Invalid job.");
      // Retain the event ID so a delayed tracker retry cannot restore this job.
      if (!run("UPDATE jobs SET status='deleted' WHERE id=? AND status!='deleted'", data.id).changes)
        fail(404, "Job no longer exists.");
      return reply({ ok: true });
    }
    if (route === "POST /api/review") {
      if (user.role !== "admin") fail(403, "Admin required.");
      const table = { job: "jobs", user: "users" }[data.kind];
      if (
        !["jobs", "users"].includes(table) ||
        !["approved", "rejected"].includes(data.status) ||
        !Number.isSafeInteger(data.id)
      )
        fail(400, "Invalid review.");
      if (
        !run(
          "UPDATE " + table + " SET status=? WHERE id=? AND status='pending'",
          data.status,
          data.id,
        ).changes
      )
        fail(409, "No longer pending.");
      return reply({ ok: true });
    }
    if (route === "GET /api/dashboard") {
      const monday = new Date();
      monday.setUTCHours(0,0,0,0);
      monday.setUTCDate(monday.getUTCDate() - (monday.getUTCDay()+6)%7);
      const weekStart = monday.getTime()/1000;
      const leaderboard = all(
        `SELECT u.id,u.name,u.assigned_rank, COUNT(j.id) FILTER (WHERE j.source!='distance') jobs, COALESCE(SUM(j.meters),0) meters,
          COALESCE(SUM(j.meters) FILTER (WHERE j.source='distance'),0) extraMeters,
          COUNT(j.id) FILTER (WHERE j.source!='distance' AND j.logged_at >= ? AND j.logged_at < ?) weeklyJobs,
          COALESCE(SUM(j.meters) FILTER (WHERE j.logged_at >= ? AND j.logged_at < ?),0) weeklyMeters
         FROM users u LEFT JOIN jobs j ON j.uid=u.id AND j.status='approved'
         WHERE u.status='approved' GROUP BY u.id ORDER BY meters DESC,u.name,u.id`,
        weekStart,weekStart+604800,weekStart,weekStart+604800
      ).map(row => {
        const points = Math.floor(row.meters/1000);
        return {...row, points, rank: row.assigned_rank ?? rank(points)};
      });
      const { points } = leaderboard.find((row) => row.id === user.id);
      const next = ranks.find(([threshold]) => threshold > points);
      const jobs = all(
        "SELECT id,origin,destination,cargo,meters/1000.0 km,status,source FROM jobs WHERE uid=? AND source!='distance' AND status!='deleted' ORDER BY id DESC",
        user.id,
      );
      const admin = user.role === "admin";
      return reply({
        user: { id: user.id, name: user.name, role: user.role },
        points,
        rank: user.assigned_rank ?? rank(points),
        assigned: Boolean(user.assigned_rank),
        nextRank: next && !user.assigned_rank ? { name: next[1], points: next[0] } : null,
        members: admin ? all(`SELECT id,name,email,role,status,assigned_rank,
          (SELECT group_concat(team) FROM applications WHERE uid=users.id AND status='accepted') teams
          FROM users WHERE status!='removed' ORDER BY name`) : [],
        mailConfigured: admin && Boolean(smtp),
        ranks: ranks.map(([,name]) => name),
        recruitment: openings(user.id,admin),
        jobs,
        leaderboard,
        weekStart: monday.toISOString().slice(0,10),
        fleetJobs: admin ? all("SELECT j.id,u.name,origin,destination,cargo,meters/1000.0 km,source,j.status FROM jobs j JOIN users u ON u.id=j.uid WHERE j.source!='distance' AND j.status!='deleted' ORDER BY j.id DESC") : [],
        pendingUsers: admin
          ? all("SELECT id,name FROM users WHERE status='pending'")
          : [],
        pendingJobs: admin
          ? all(
              "SELECT j.id,u.name,origin,destination,cargo,meters/1000.0 km,evidence FROM jobs j JOIN users u ON u.id=j.uid WHERE j.status='pending'",
            )
          : [],
      });
    }
    fail(404, "Not found.");
  } catch (err) {
    if (!err.status) console.error(err.message);
    reply(
      { error: err.status ? err.message : "Server error." },
      err.status || 500,
    );
  }
});
server.listen(
  Number(process.env.PORT || 47821),
  process.env.HOST || "127.0.0.1",
  () => console.log("Dispatch listening on port " + server.address().port),
);
