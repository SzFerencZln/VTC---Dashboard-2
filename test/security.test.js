import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {readFileSync,readdirSync} from "node:fs";
import {randomBytes,scryptSync} from "node:crypto";
import {TOTP,Secret} from "otpauth";
import {dispatch} from "../api.js";

const password = "temporary-test-password";
const email = "testdriver@gmail.com";
const login = {name:"admin",password};

function fixture(t) {
  const db = new DatabaseSync(":memory:");
  t.after(()=>db.close());
  for (const file of readdirSync("migrations").filter(f=>f.endsWith(".sql")).sort())
    db.exec(readFileSync("migrations/"+file,"utf8"));
  const passwordHash = (password,salt=randomBytes(16).toString("hex")) =>
    salt+":"+scryptSync(password,salt,32).toString("hex");
  const run = (sql,...args)=>db.prepare(sql).run(...args);
  const get = (sql,...args)=>db.prepare(sql).get(...args);
  const all = (sql,...args)=>db.prepare(sql).all(...args);
  run("INSERT INTO users(name,password,role,status) VALUES('admin',?,'admin','approved')",passwordHash(password));
  const inbox = [];
  const factorKey = randomBytes(32).toString("hex");
  async function api(path,data,cookie="",address="test") {
    let session;
    try {
      return await dispatch({data,route:"POST /api/"+path,run,get,all,address,passwordHash,factorKey,
        headers:{cookie,"user-agent":"Chrome Windows"},secure:true,
        setHeader:(_,value)=>{session=value.split(";")[0];},
        sendCode:async(to,subject,text)=>inbox.push({to,subject,code:text.match(/[a-f0-9]{32}/)[0]}),
        reply:(body,status=200)=>({body,status,session})});
    } catch (error) {
      if (!error.status) throw error;
      return {status:error.status};
    }
  }
  const settings = (session,action,fields={})=>api("security",{action,...fields},session);
  return {api,settings,run,get,inbox};
}

test("session revocation and password changes invalidate prior access",async t=>{
  const {api,settings}=fixture(t);
  const first=(await api("login",login)).session;
  const second=(await api("login",login)).session;
  const sessions=(await settings(first,"list")).body.sessions;
  assert.equal(sessions.length,2);
  assert.equal(sessions[0].current,1);
  assert.equal(sessions[1].device,"Chrome on Windows");
  assert.equal(sessions[1].hash,undefined);
  await settings(first,"revoke",{sid:sessions[1].sid});
  assert.equal((await settings(second,"list")).status,401);
  const newPassword="updated-test-password";
  assert.equal((await settings(first,"password",{password:"wrong",newPassword})).status,403);
  assert.equal((await settings(first,"password",{password,newPassword})).status,200);
  assert.equal((await settings(first,"list")).status,401);
  assert.equal((await api("login",login)).status,401);
  assert.ok((await api("login",{...login,password:newPassword})).session);
});

test("TOTP needs proof, rejects replay and permits one recovery",async t=>{
  const {api,settings,get}=fixture(t);
  const first=(await api("login",login)).session;
  const second=(await api("login",login)).session;
  const {secret,ticket,recovery}=(await settings(first,"start",{password})).body;
  const otp=new TOTP({secret:Secret.fromBase32(secret)});
  const code=otp.generate();
  assert.equal((await settings(second,"enable",{password,ticket,code})).status,400);
  assert.equal((await settings(first,"enable",{password,ticket,code})).status,200);
  assert.ok(!get("SELECT factor FROM users").factor.includes(secret));
  assert.equal((await settings(first,"list")).status,401);
  assert.equal((await settings(second,"list")).status,401);
  const challenge=await api("login",login);
  assert.equal(challenge.body.requiresCode,true);
  assert.equal(challenge.session,undefined);
  assert.equal((await api("login",{...login,code})).status,400);
  const next=otp.generate({timestamp:Date.now()+30000});
  const active=(await api("login",{...login,code:next})).session;
  assert.ok(active);
  assert.equal((await api("login",{...login,code:next})).status,400);
  assert.equal((await api("login",{...login,password:"wrong",code:recovery})).status,401);
  assert.ok((await api("login",{...login,code:recovery})).session);
  assert.equal((await settings(active,"list")).status,401);
  assert.equal(get("SELECT recovery_hash FROM users").recovery_hash,null);
});

test("verified recovery email, expiring single-use resets and legacy admin sign-in",async t=>{
  const {api,settings,inbox,run,get}=fixture(t);
  const first=(await api("login",login)).session;
  await api("reset",{email});
  assert.equal(inbox.length,0);
  await settings(first,"verify",{password,email});
  const verify=inbox.pop();
  assert.equal(verify.to,email);
  assert.equal((await settings(first,"verify",{password,email:"different@gmail.com",code:verify.code})).status,400);
  assert.equal((await settings(first,"verify",{password,email,code:verify.code})).status,200);
  assert.equal((await settings(first,"list")).body.verified,true);
  await api("token",{},first);
  await api("reset",{email});
  const request={email,newPassword:"replacement-test-password",code:inbox.pop().code};
  run("UPDATE auth_codes SET expires=0");
  assert.equal((await api("reset",request)).status,400);
  await api("reset",{email});
  request.code=inbox.pop().code;
  assert.equal((await api("reset",request)).status,200);
  assert.equal((await api("reset",request)).status,400);
  assert.equal(get("SELECT token FROM users").token,null);
  assert.equal((await settings(first,"list")).status,401);
  assert.ok((await api("login",{...login,password:request.newPassword})).session);
});

test("failed login limit persists across addresses",async t=>{
  const {api}=fixture(t);
  for(let i=0;i<10;i++)
    assert.equal((await api("login",{...login,password:"bad"},"","test-"+i)).status,401);
  assert.equal((await api("login",login)).status,429);
});
