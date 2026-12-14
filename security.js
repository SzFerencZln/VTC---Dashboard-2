import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { Secret, TOTP } from "otpauth";

export const digest = value => createHash("sha256").update(value).digest("hex");
const minute = 60000;
const randomCode = () => randomBytes(16).toString("hex");
const gmail = /^[a-z0-9]+(?:\.[a-z0-9]+)*(?:\+[a-z0-9._-]+)?@gmail\.com$/;
function fail(status, message) {
  throw Object.assign(new Error(message), {status});
}

export function deviceName(agent = "") {
  const browser = /Edg/.test(agent) ? "Edge" : /Firefox|FxiOS/.test(agent) ? "Firefox" :
    /Chrome|CriOS/.test(agent) ? "Chrome" : /Safari/.test(agent) ? "Safari" : "Browser";
  const os = /Android|iPhone|iPad|Windows|Macintosh|Linux/.exec(agent)?.[0];
  return os ? browser + " on " + os : browser;
}

// Bind ciphertext to its account and purpose. Setup tickets are also session-bound.
async function crypt(key, context, value, decrypt = false) {
  if (!/^[a-f0-9]{64}$/.test(key || "")) fail(503, "Authenticator service unavailable.");
  const aes = await crypto.subtle.importKey("raw", Buffer.from(key,"hex"), "AES-GCM", false, ["encrypt","decrypt"]);
  const bytes = Buffer.from(value, decrypt ? "base64url" : "utf8");
  const iv = decrypt ? bytes.subarray(0,12) : randomBytes(12);
  const params = {name:"AES-GCM", iv, additionalData: Buffer.from(context)};
  if (decrypt) {
    try {
      return Buffer.from(await crypto.subtle.decrypt(params,aes,bytes.subarray(12))).toString();
    } catch { fail(400, "Invalid authenticator data. Start again or use your recovery code."); }
  }
  return Buffer.concat([iv, Buffer.from(await crypto.subtle.encrypt(params,aes,bytes))]).toString("base64url");
}

function step(secret, code) {
  const now = Date.now();
  const otp = new TOTP({secret: Secret.fromBase32(secret), period:30, digits:6, algorithm:"SHA1"});
  const delta = otp.validate({token:String(code || "").trim(), timestamp:now, window:1});
  if (delta === null) fail(400,"Invalid authenticator code. Check your device clock.");
  return Math.floor(now / 30000) + delta;
}

export function gmailKey(email) {
  return email.toLowerCase().split(/[+@]/)[0].replaceAll(".","");
}
export const mailboxSQL = "replace(substr(lower(email),1,instr(replace(email,'+','@'),'@')-1),'.','')";

export async function verifyTurnstile(secret, hostname, token, action, address, send=fetch) {
  if (!secret) fail(503,"Verification is unavailable. Please contact the operator.");
  if (typeof token !== "string" || !token || token.length>2048) return false;
  try {
    const body = new URLSearchParams({secret,response:token});
    if (address) body.set("remoteip",address);
    const res = await send("https://challenges.cloudflare.com/turnstile/v0/siteverify",
      {method:"POST",body,signal:AbortSignal.timeout(8000)});
    if (!res.ok) throw new Error();
    const result = await res.json();
    return result.success===true && result.hostname===hostname && result.action===action;
  } catch { fail(503,"Verification unavailable. Please try again later."); }
}

export function security({get, all, run, passwordHash, address, factorKey, sendCode, background, reply, data, verifyHuman}) {
  async function record(kind) {
    const day = Math.floor(Date.now()/86400000);
    await run("INSERT INTO auth_limits VALUES(?,1,?) ON CONFLICT(bucket) DO UPDATE SET attempts=attempts+1",
      "daily:"+day+":"+kind,(day+7)*86400000);
  }
  async function challenge(action) {
    if (!verifyHuman) return;
    if (!data.turnstile) fail(428,"Complete the security check and try again.");
    if (!await verifyHuman(data.turnstile,action)) {
      await record("verification");
      fail(403,"Security check failed or expired. Please try again.");
    }
  }
  async function loginCheck(identity) {
    const previous = await get("SELECT attempts FROM auth_limits WHERE bucket=? AND expires>?",digest("login:"+identity),Date.now());
    if (previous?.attempts>=2) await challenge("login");
    return limit("login",identity,5,15*minute);
  }
  async function limit(scope, identity, max, duration = minute) {
    const now = Date.now();
    const bucket = digest(scope + ":" + identity);
    await run("DELETE FROM auth_limits WHERE expires<=?", now);
    await run("DELETE FROM auth_codes WHERE expires<=?", now);
    const row = await get(`INSERT INTO auth_limits VALUES(?,1,?)
      ON CONFLICT(bucket) DO UPDATE SET attempts=attempts+1 RETURNING attempts`, bucket, now + duration);
    if (row.attempts > max) {
      await record("limited");
      fail(429,"Too many attempts. Please wait and try again later.");
    }
    return bucket;
  }
  async function passwordMatches(user, password) {
    if (typeof password !== "string" || password.length > 256) return false;
    const candidate = await passwordHash(password,user?.password.split(":")[0] || "00000000000000000000000000000000");
    return !!user && timingSafeEqual(Buffer.from(candidate),Buffer.from(user.password));
  }
  async function loginFactor(user) {
    if (!user.factor) return;
    const code = String(data.code || "").trim();
    if (code && user.recovery_hash === digest(code)) {
      const result = await run(`UPDATE users SET factor=NULL,recovery_hash=NULL,factor_step=NULL
        WHERE id=? AND recovery_hash=? AND password=?`,user.id,digest(code),user.password);
      if (!result.changes) fail(400,"Recovery code already used.");
      user.factor = null;
      return;
    }
    const secret = await crypt(factorKey,"factor:"+user.id,user.factor,true);
    const counter = step(secret,code);
    if (!(await run("UPDATE users SET factor_step=? WHERE id=? AND factor=? AND factor_step<?",
      counter,user.id,user.factor,counter)).changes) fail(400,"Wait for a new authenticator code.");
  }
  async function issue(user, purpose, email) {
    if (!sendCode) fail(503,"Email delivery is not configured. Contact the operator for help.");
    const code = randomCode();
    const hash = digest(purpose+":"+email+":"+code);
    const result = await run(`INSERT INTO auth_codes(uid,purpose,digest,expires)
      SELECT id,?,?,? FROM users WHERE id=? AND password=? AND status='approved'
      ON CONFLICT(uid,purpose) DO UPDATE SET digest=excluded.digest,expires=excluded.expires
      WHERE auth_codes.expires<=?`,purpose,hash,Date.now()+15*minute,user.id,user.password,Date.now()+14*minute);
    if (!result.changes) return;
    const action = purpose === "reset" ? "Reset your password" : "Verify your email";
    try {
      await sendCode(email,"NorrFood Express | "+action,
        action+" using this single-use code within 15 minutes:\n\n"+code+"\n\nEnter it only on your dashboard. Never share it. If you did not request this, ignore this email.");
    } catch {
      await run("DELETE FROM auth_codes WHERE uid=? AND purpose=? AND digest=?",user.id,purpose,hash);
      if (purpose !== "reset") fail(503,"Email delivery failed. Please try again later.");
      console.error("Password reset email delivery failed.");
    }
  }
  async function reset() {
    await limit("reset-ip",address,10);
    if (!sendCode) fail(503,"Email recovery is unavailable. Contact the operator for help.");
    const email = String(data.email || "").trim().toLowerCase();
    if (!gmail.test(email) || email.length>254) fail(400,"Enter a Gmail address.");
    if (data.code === undefined) {
      await challenge("reset");
      await limit("reset-mail",gmailKey(email),3,60*minute);
    } else await limit("reset",email,8,15*minute);
    const user = await get("SELECT * FROM users WHERE email=? AND email_verified_at IS NOT NULL AND status='approved'",email);
    if (data.code === undefined) {
      if (user) {
        const delivery = issue(user,"reset",email);
        if (background) background(delivery);
        else await delivery;
      }
      return reply({ok:true});
    }
    validateNewPassword();
    const hash = digest("reset:"+email+":"+String(data.code).trim());
    const changed = await run(`UPDATE users SET password=?,token=NULL WHERE id=? AND status='approved'
      AND email=? AND email_verified_at IS NOT NULL AND id IN
      (SELECT uid FROM auth_codes WHERE purpose='reset' AND digest=? AND expires>?)`,
      await passwordHash(data.newPassword),user?.id ?? -1,email,hash,Date.now());
    if (!changed.changes) fail(400,"Invalid or expired reset code.");
    return reply({ok:true});
  }
  function validateNewPassword() {
    if (typeof data.newPassword !== "string" || data.newPassword.length<12 || data.newPassword.length>256)
      fail(400,"Use 12 to 256 characters for your new password.");
  }
  async function settings(user, session) {
    const {action} = data;
    if (action === "list") {
      const sessions = await all(`SELECT sid,device,expires,hash=? AS current FROM sessions LEFT JOIN session_devices USING(hash)
        WHERE uid=? AND expires>? ORDER BY current DESC,expires DESC`,session,user.id,Date.now());
      return reply({sessions,email:user.email,verified:!!user.email_verified_at,mail:!!sendCode,factor:!!user.factor});
    }
    if (action === "revoke") {
      if (data.sid === "others")
        await run("DELETE FROM sessions WHERE uid=? AND hash!=?",user.id,session);
      else if (Array.isArray(data.sids) && data.sids.length && data.sids.every(id=>typeof id==="string"))
        await run(`DELETE FROM sessions WHERE uid=? AND hash!=? AND hash IN
          (SELECT hash FROM session_devices WHERE sid IN (SELECT value FROM json_each(?)))`,
          user.id,session,JSON.stringify(data.sids));
      else if (typeof data.sid === "string")
        await run("DELETE FROM sessions WHERE uid=? AND hash!=? AND hash=(SELECT hash FROM session_devices WHERE sid=?)",user.id,session,data.sid);
      else fail(400,"Choose a session.");
      return reply({ok:true});
    }
    await limit("settings",user.id,12);
    if (!await passwordMatches(user,data.password)) fail(403,"Incorrect current password.");
    const context = "setup:"+user.id+":"+session;
    if (action === "start" && !user.factor) {
      const secret = new Secret({size:20}).base32;
      const recovery = randomCode();
      const ticket = await crypt(factorKey,context,JSON.stringify({secret,recovery:digest(recovery),expires:Date.now()+10*minute}));
      return reply({secret,recovery,ticket});
    }
    let result;
    if (action === "enable" && !user.factor) {
      const setup = JSON.parse(await crypt(factorKey,context,String(data.ticket),true));
      if (setup.expires<=Date.now()) fail(400,"Setup expired. Start again.");
      const counter = step(setup.secret,data.code);
      result = await run(`UPDATE users SET factor=?,factor_step=?,recovery_hash=? WHERE id=? AND factor IS NULL AND password=?`,
        await crypt(factorKey,"factor:"+user.id,setup.secret),counter,setup.recovery,user.id,user.password);
    } else if (action === "disable" && user.factor) {
      const counter = step(await crypt(factorKey,"factor:"+user.id,user.factor,true),data.code);
      result = await run("UPDATE users SET factor=NULL,factor_step=NULL,recovery_hash=NULL WHERE id=? AND factor=? AND factor_step<? AND password=?",
        user.id,user.factor,counter,user.password);
    } else if (action === "password") {
      validateNewPassword();
      result = await run("UPDATE users SET password=? WHERE id=? AND password=?",await passwordHash(data.newPassword),user.id,user.password);
    } else if (action === "verify" && !user.email_verified_at) {
      const email = user.email || String(data.email || "").trim().toLowerCase();
      if (!gmail.test(email) || email.length>254) fail(400,"Enter a Gmail address.");
      if (data.code === undefined) {
        await limit("verify-mail",gmailKey(email),3,60*minute);
        await issue(user,"verify",email);
        return reply({ok:true});
      }
      result = await run(`UPDATE users SET email=?,email_verified_at=? WHERE id=? AND password=? AND email_verified_at IS NULL
        AND NOT EXISTS(SELECT 1 FROM users WHERE email=? AND id!=?)
        AND id IN (SELECT uid FROM auth_codes WHERE purpose='verify' AND digest=? AND expires>?)`,
        email,Date.now(),user.id,user.password,email,user.id,digest("verify:"+email+":"+String(data.code).trim()),Date.now());
      if (!result.changes) fail(400,"Invalid or expired code, or email unavailable.");
      await run("DELETE FROM auth_codes WHERE uid=? AND purpose='verify'",user.id);
    } else fail(400,"Invalid security action. Refresh and retry.");
    if (!result.changes) fail(409,"Settings changed or code already used. Refresh and retry.");
    return reply({ok:true});
  }
  return {limit,passwordMatches,loginFactor,settings,reset,challenge,loginCheck,record};
}
