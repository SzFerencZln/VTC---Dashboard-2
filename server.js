import { dispatch } from "./api.js";
import { cleanup } from "./privacy.js";
import http from "node:http";
import nodemailer from "nodemailer";
import { existsSync } from "node:fs";
if (existsSync(".env")) process.loadEnvFile();
import { randomBytes, scryptSync } from "node:crypto";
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
if (!all("PRAGMA table_info(users)").some(column => column.name === "factor")) {
  const migration = readFileSync(path.join(import.meta.dirname, "migrations/0005_account_security.sql"), "utf8");
  db.exec("BEGIN;\n" + migration + "\nCOMMIT;");
}
const keyFile = path.join(dir, "factor.key");
if (!existsSync(keyFile)) writeFileSync(keyFile, randomBytes(32).toString("hex"), {flag:"wx",mode:0o600});
const factorKey = readFileSync(keyFile, "utf8").trim();
for (const [column, type] of [["terms_version", "TEXT"], ["terms_accepted_at", "INTEGER"]]) {
  if (!all("PRAGMA table_info(users)").some(item => item.name === column))
    db.exec("ALTER TABLE users ADD COLUMN " + column + " " + type);
}
if (!all("PRAGMA table_info(users)").some(column => column.name === "driver_application")) {
  db.exec("ALTER TABLE users ADD COLUMN driver_application TEXT");
}
if (
  !all("PRAGMA table_info(users)").some((column) => column.name === "email")
) {
  db.exec("ALTER TABLE users ADD COLUMN email TEXT COLLATE NOCASE");
}
db.exec("CREATE UNIQUE INDEX IF NOT EXISTS users_email ON users(email)");
if (
  !all("PRAGMA table_info(jobs)").some((column) => column.name === "logged_at")
) {
  db.exec("ALTER TABLE jobs ADD COLUMN logged_at INTEGER");
}
// A trigger also timestamps submissions from an older server during an upgrade.
db.exec(`CREATE TRIGGER IF NOT EXISTS timestamp_new_job AFTER INSERT ON jobs
  WHEN NEW.logged_at IS NULL BEGIN
    UPDATE jobs SET logged_at=unixepoch() WHERE id=NEW.id;
  END;`);
const secret = () => randomBytes(32).toString("base64url");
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
if (
  !all("PRAGMA table_info(users)").some(
    (column) => column.name === "assigned_rank",
  )
) {
  db.exec("ALTER TABLE users ADD COLUMN assigned_rank TEXT");
}
db.exec(`CREATE TABLE IF NOT EXISTS recruitment(team TEXT PRIMARY KEY, enabled INTEGER, closes INTEGER);
CREATE TABLE IF NOT EXISTS applications(team TEXT, uid INTEGER, PRIMARY KEY(team,uid));
CREATE TRIGGER IF NOT EXISTS revoke_member AFTER UPDATE OF status ON users
WHEN NEW.status='removed' BEGIN
  DELETE FROM sessions WHERE uid=NEW.id;
  DELETE FROM applications WHERE uid=NEW.id;
  UPDATE jobs SET status='deleted' WHERE uid=NEW.id AND status='pending';
END;`);
const applicationColumns = all("PRAGMA table_info(applications)");
if (!applicationColumns.some((column) => column.name === "waiting")) {
  db.exec(
    "ALTER TABLE applications ADD COLUMN waiting INTEGER NOT NULL DEFAULT 0",
  );
}
if (!applicationColumns.some(column => column.name === "hr_visible")) {
  db.exec("ALTER TABLE applications ADD COLUMN hr_visible INTEGER NOT NULL DEFAULT 0");
}
if (!applicationColumns.some((column) => column.name === "allow_replies")) {
  db.exec(
    "ALTER TABLE applications ADD COLUMN allow_replies INTEGER NOT NULL DEFAULT 0",
  );
}
for (const column of [
  "motivation",
  "experience",
  "availability",
  "status",
  "reason",
]) {
  if (!applicationColumns.some((item) => item.name === column)) {
    const defaults = column === "status" ? " DEFAULT 'pending'" : "";
    db.exec(
      "ALTER TABLE applications ADD COLUMN " + column + " TEXT" + defaults,
    );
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
if (!get("SELECT 1 FROM sqlite_master WHERE type='table' AND name='privacy_requests'")) {
  const migration = readFileSync(path.join(import.meta.dirname, "migrations/0006_privacy.sql"), "utf8");
  db.exec("BEGIN;\n" + migration + "\nCOMMIT;");
}
if (!get("SELECT 1 FROM sqlite_master WHERE type='table' AND name='convoys'")) {
  const migration = readFileSync(path.join(import.meta.dirname, "migrations/0007_convoys.sql"), "utf8");
  db.exec("BEGIN;\n" + migration + "\nCOMMIT;");
}
if (!get("SELECT 1 FROM sqlite_master WHERE type='table' AND name='driver_profiles'")) {
  const migration = readFileSync(path.join(import.meta.dirname, "migrations/0008_driver_profiles.sql"), "utf8");
  db.exec("BEGIN;\n" + migration + "\nCOMMIT;");
}
if (!get("SELECT 1 FROM sqlite_master WHERE type='table' AND name='notifications'")) {
  const migration = readFileSync(path.join(import.meta.dirname, "migrations/0009_notifications.sql"), "utf8");
  db.exec("BEGIN;\n" + migration + "\nCOMMIT;");
}
if (!get("SELECT 1 FROM pragma_table_info('driver_profiles') WHERE name='map_key'")) {
  const migration = readFileSync(path.join(import.meta.dirname,"migrations/0010_live_map.sql"),"utf8");
  db.exec("BEGIN;\n"+migration+"\nCOMMIT;");
}
if (!get("SELECT 1 FROM pragma_table_info('convoys') WHERE name='waypoints'")) {
  const migration = readFileSync(path.join(import.meta.dirname,"migrations/0011_convoy_map.sql"),"utf8");
  db.exec("BEGIN;\n"+migration+"\nCOMMIT;");
}
function cleanExpiredData() {
  void cleanup(run).catch(error=>console.error("Privacy cleanup failed",error.message));
}
cleanExpiredData();
setInterval(cleanExpiredData,3600000).unref();
const smtp =
  process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASSWORD
    ? nodemailer.createTransport({
        host: process.env.SMTP_HOST,
        port: Number(process.env.SMTP_PORT || 465),
        secure: Number(process.env.SMTP_PORT || 465) === 465,
        requireTLS: true,
        auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASSWORD },
      })
    : null;
let sending = false;
async function deliverConfirmations() {
  if (!smtp || sending) return;
  sending = true;
  try {
    run(
      "DELETE FROM registration_mail WHERE uid IN (SELECT id FROM users WHERE status!='pending')",
    );
    for (const { uid, email } of all(
      "SELECT uid,email FROM registration_mail JOIN users ON users.id=uid WHERE status='pending'",
    )) {
      try {
        await smtp.sendMail({
          from: process.env.SMTP_FROM || process.env.SMTP_USER,
          to: email,
          subject: "NorrFood Express registration received",
          text: "We received your NorrFood Express driver registration. An administrator will review it before you can sign in. If you did not register, you can ignore this message.",
        });
        run("DELETE FROM registration_mail WHERE uid=?", uid);
      } catch (error) {
        console.error("Registration email failed. SMTP code:", error.code);
      }
    }
  } finally {
    sending = false;
  }
}
if (smtp) {
  setInterval(deliverConfirmations, 60000).unref();
  void deliverConfirmations();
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
  ["/legal", ["public/legal.html", "text/html"]],
  ["/europe.roads", ["public/europe.roads", "application/octet-stream"]],
  ["/usa.roads", ["public/usa.roads", "application/octet-stream"]],
  ["/favicon.svg", ["public/favicon.svg", "image/svg+xml"]],
  ["/road.jpg", ["public/road.jpg", "image/jpeg"]],
  ["/tracker-guide", ["tracker/README.md", "text/plain"]],
  ["/tracker-release.json", ["public/tracker-release.json", "application/json"]],
  ["/tracker.zip", ["public/tracker.zip", "application/zip"]],
  [
    "/NorrFoodSetup.exe",
    ["public/NorrFoodSetup.exe", "application/octet-stream"],
  ],
]);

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
    return await dispatch({
      get,
      all,
      run,
      route,
      data,
      headers: req.headers,
      address: req.socket.remoteAddress,
      secure: process.env.VTC_HTTPS === "1",
      setHeader: res.setHeader.bind(res),
      reply,
      smtp,
      factorKey,
      background: task => void task.catch(() => console.error("Email request failed.")),
      sendCode: smtp && ((to, subject, text) => smtp.sendMail({
        from: process.env.SMTP_FROM || process.env.SMTP_USER, to, subject, text,
      })),
      deliverConfirmations,
      passwordHash,
    });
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
