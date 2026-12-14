import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {readFileSync,readdirSync} from "node:fs";
import {randomBytes,scryptSync} from "node:crypto";
import {TOTP,Secret} from "otpauth";
import {dispatch} from "../api.js";
import {cleanup} from "../privacy.js";

const password = "temporary-test-password";
const email = "testdriver@gmail.com";
const login = {name:"admin",password};

function fixture(t,verifyHuman) {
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
      return await dispatch({verifyHuman,deliverConfirmations:()=>{},data,route:"POST /api/"+path,run,get,all,address,passwordHash,factorKey,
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

test("convoy scheduling, private rosters, attendance controls and privacy",async t=>{
  const {api,run,get}=fixture(t);
  const admin=(await api("login",login)).session;
  const sessions=[];
  for(const name of ["planner","controller","member","hr"]){
    run("INSERT INTO users(name,password,role,status) SELECT ?,password,'driver','approved' FROM users WHERE id=1",name);
    sessions.push((await api("login",{name,password})).session);
  }
  const [planner,controller,member,hr]=sessions;
  run("INSERT INTO applications(team,uid,status) VALUES('ET',2,'accepted'),('CC',3,'accepted'),('HR',5,'accepted')");
  const event={title:"Winter run",game:"ETS2",server:"Simulation 1",origin:"Berlin",destination:"Hamburg",
    meeting:Date.now()+600000,departure:Date.now()+1200000};
  const call=(cookie,action,fields={})=>api("convoys",{action,...fields},cookie);
  const list=async cookie=>(await call(cookie,"list")).body.events;
  for(const cookie of [controller,member,hr])
    assert.equal((await call(cookie,"create",event)).status,403);
  assert.equal((await call(planner,"create",{...event,departure:event.meeting})).status,400);
  const {id}=(await call(planner,"create",event)).body;
  const ref={id,revision:1};
  assert.equal((await call(member,"join",{...ref,uid:2})).status,200);
  assert.equal((await call(member,"join",ref)).status,409);
  assert.equal((await call(member,"leave",ref)).status,200);
  assert.equal((await call(member,"join",ref)).status,200);
  assert.equal((await call(member,"roster",ref)).status,403);
  assert.equal((await call(hr,"roster",ref)).status,403);
  assert.equal((await call(planner,"roster",ref)).body.drivers[0].name,"member");
  assert.equal((await call(controller,"edit",{...ref,...event})).status,403);
  assert.equal((await call(planner,"edit",{...ref,...event,title:"Updated"})).status,200);
  assert.equal((await call(planner,"cancel",ref)).status,409);
  ref.revision++;
  assert.equal((await list(member))[0].mine,"registered");
  const mark={...ref,uid:4,previous:"registered",status:"present"};
  assert.equal((await call(controller,"attendance",mark)).status,409);
  run("UPDATE convoys SET meeting=? WHERE id=?",Date.now()-60000,id);
  assert.equal((await call(planner,"attendance",mark)).status,403);
  assert.equal((await call(controller,"attendance",{...mark,uid:3})).status,403);
  assert.equal((await call(controller,"attendance",{...mark,status:"absent"})).status,409);
  assert.equal((await call(controller,"attendance",mark)).status,200);
  assert.equal((await call(member,"leave",ref)).status,409);
  assert.equal((await list(member))[0].attended,1);
  run("UPDATE convoys SET departure=? WHERE id=?",Date.now()-1000,id);
  assert.equal((await call(admin,"join",ref)).status,409);
  assert.equal((await call(admin,"attendance",{...mark,previous:"present",status:"absent"})).status,200);
  assert.equal((await list(member))[0].absent,1);
  const file=await api("privacy",{action:"export",password},member);
  assert.equal(file.body.convoys[0].attendance,"absent");
  const second=(await call(admin,"create",event)).body;
  const cancel={id:second.id,revision:1};
  assert.equal((await call(controller,"cancel",cancel)).status,403);
  assert.equal((await call(planner,"cancel",cancel)).status,200);
  assert.equal((await call(member,"join",{...cancel,revision:2})).status,409);
  run("UPDATE applications SET status='revoked' WHERE team='ET'");
  assert.equal((await call(planner,"create",event)).status,403);
  assert.equal((await api("privacy",{action:"erase",password,confirmation:"DELETE"},member)).status,200);
  assert.equal(get("SELECT count(*) n FROM convoy_signups").n,0);
});

test("fleet jobs limits, ordering and last-page deletion",async t=>{
  const {api,run}=fixture(t);
  const admin=(await api("login",login)).session;
  const page=(fields={})=>api("fleet-jobs",fields,admin);
  assert.equal((await page()).body.total,0);
  for(let i=1;i<=101;i++)
    run("INSERT INTO jobs(uid,source,status,meters) VALUES(1,'tracker','approved',1000)");
  run("INSERT INTO jobs(uid,source,status,meters) VALUES(1,'distance','approved',500),(1,'manual','deleted',1500)");
  const first=(await page()).body;
  assert.equal(first.total,101);
  assert.equal(first.jobs.length,25);
  assert.equal(first.jobs[0].id,101);
  assert.equal(first.pages,5);
  assert.equal((await page({size:50,page:2})).body.jobs[0].id,51);
  assert.equal((await page({size:100})).body.jobs.length,100);
  assert.equal((await page({size:101})).status,400);
  assert.equal((await page({page:0})).status,400);
  const last=(await page({page:5})).body;
  assert.equal(last.jobs.length,1);
  await api("delete-job",{id:last.jobs[0].id},admin);
  assert.equal((await page({page:5})).body.page,4);
});

test("bulk sign-out preserves current, unselected and other users' sessions",async t=>{
  const {api,settings,run}=fixture(t);
  const first=(await api("login",login)).session;
  for(let i=0;i<4;i++) await api("login",login);
  run("INSERT INTO users(name,password,role,status) SELECT 'driver',password,'driver','approved' FROM users WHERE id=1");
  const other=(await api("login",{name:"driver",password})).session;
  const foreign=(await settings(other,"list")).body.sessions[0].sid;
  const ids=(await settings(first,"list")).body.sessions.map(s=>s.sid);
  assert.equal(ids.length,5);
  assert.equal((await settings(first,"revoke",{sids:[foreign,ids[0],ids[1],ids[3]]})).status,200);
  assert.deepEqual((await settings(first,"list")).body.sessions.map(s=>s.sid),[ids[0],ids[2],ids[4]]);
  assert.equal((await settings(other,"list")).status,200);
  await settings(first,"revoke",{sid:"others"});
  assert.equal((await settings(first,"list")).body.sessions.length,1);
});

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
  for(let i=0;i<5;i++)
    assert.equal((await api("login",{...login,password:"bad"},"","test-"+i)).status,401);
  assert.equal((await api("login",login)).status,429);
});

test("private exports, staff-only decisions, recent password and permanent erasure",async t=>{
  const {api,get,run}=fixture(t);
  const admin=(await api("login",login)).session;
  run("INSERT INTO users(name,email,password,role,status) SELECT 'Driver',?,password,'driver','approved' FROM users",email);
  const driver=(await api("login",{email,password})).session;
  const ask=(cookie,action,fields={})=>api("privacy",{action,...fields},cookie);
  assert.equal((await ask("","list")).status,401);
  assert.equal((await ask(admin,"erase",{password,confirmation:"DELETE"})).status,403);
  await api("team",{team:"HR",id:2,action:"assign"},admin);
  assert.equal((await ask(driver,"admin")).status,403);
  assert.equal((await ask(driver,"submit",{kind:"Correction",details:"Fix my name"})).status,201);
  assert.deepEqual((await ask(admin,"list")).body.requests,[]);
  const {requests,activity}=(await ask(admin,"admin")).body;
  assert.equal(activity[0].actor,"admin");
  assert.equal(activity[0].subject,"Driver");
  const change={id:requests[0].id,updated:requests[0].updated,status:"closed",response:"Done"};
  assert.equal((await ask(driver,"respond",change)).status,403);
  assert.equal((await ask(admin,"respond",change)).status,200);
  assert.equal((await ask(admin,"respond",change)).status,409);
  assert.equal((await ask(driver,"list")).body.requests[0].response,"Done");
  run("INSERT INTO jobs(uid,source,status,meters) VALUES(2,'distance','approved',1010),(1,'tracker','approved',9999)");
  run("INSERT INTO recruitment_messages(team,applicant,sender,message,sent) VALUES('HR',2,1,'For driver',1),('CC',1,1,'Private admin',1)");
  const tracker=(await api("token",{},driver)).body.token;
  assert.equal((await ask(driver,"export",{password:"wrong"})).status,403);
  const file=(await ask(driver,"export",{password,id:1})).body;
  assert.equal(file.profile.email,email);
  assert.deepEqual(file.jobs.map(job=>job.meters),[1010]);
  assert.deepEqual(file.messages.map(m=>m.message),["For driver"]);
  const json=JSON.stringify(file);
  for(const secret of [tracker,driver.split("=")[1],get("SELECT password FROM users WHERE id=2").password,"Private admin"])
    assert.ok(!json.includes(secret));
  assert.equal((await ask(driver,"erase",{password})).status,403);
  assert.equal((await ask(driver,"erase",{confirmation:"DELETE",password:"bad"})).status,403);
  assert.equal((await ask(driver,"erase",{confirmation:"DELETE",password,id:1})).status,200);
  assert.equal((await ask(driver,"list")).status,401);
  assert.equal((await ask(admin,"list")).status,200);
  assert.equal(get("SELECT id FROM users WHERE email=?",email),undefined);
  assert.equal(get("SELECT token FROM users WHERE id=2").token,null);
  for(const table of ["sessions","applications","privacy_requests","jobs","registration_mail","auth_codes"])
    assert.equal(get("SELECT 1 FROM "+table+" WHERE uid=2"),undefined);
  assert.equal(get("SELECT count(*) n FROM recruitment_messages").n,1);
  assert.equal(get("SELECT count(*) n FROM jobs").n,1);
  assert.equal(get("SELECT 1 FROM staff_activity WHERE subject=2"),undefined);
});

test("scheduled cleanup respects grace periods, open requests, accepted roles and driver history",async t=>{
  const {run,get}=fixture(t);
  const day=86400000;
  const start=Date.now();
  for(const name of ["keep","removed","held"]) {
    run("INSERT INTO users(name,role,password,status,driver_application) VALUES(?,'driver','x','pending','{}')",name);
    run("UPDATE users SET status=? WHERE name=?",name==="keep"?"approved":name==="held"?"rejected":"removed",name);
  }
  run("INSERT INTO privacy_requests(uid,kind,details,created,updated) VALUES(4,'Access','Pending',?,?)",start,start);
  run("INSERT INTO privacy_requests(uid,kind,details,status,created,updated) VALUES(2,'Access','Done','closed',?,?)",start,start);
  run("INSERT INTO staff_activity(actor,action,recorded) VALUES(1,'Reviewed',?)",start);
  run("INSERT INTO jobs(uid,status,meters) VALUES(2,'approved',2500)");
  run("INSERT INTO applications(team,uid,motivation) VALUES('CC',2,'Answer'),('ET',2,'Open')");
  run("UPDATE applications SET status='accepted' WHERE team='CC'");
  run("INSERT INTO recruitment_messages(team,applicant,sender,message,sent) VALUES('CC',2,1,'Closed',1),('ET',2,1,'Open',1)");
  await cleanup(run,start+29*day);
  assert.equal(get("SELECT status FROM users WHERE id=3").status,"removed");
  await cleanup(run,start+31*day);
  assert.equal(get("SELECT status FROM users WHERE id=3").status,"erased");
  assert.equal(get("SELECT status FROM users WHERE id=4").status,"rejected");
  assert.equal(get("SELECT motivation FROM applications WHERE team='CC'").motivation,"Answer");
  await cleanup(run,start+91*day);
  assert.equal(get("SELECT driver_application FROM users WHERE id=2").driver_application,null);
  assert.equal(get("SELECT status FROM applications WHERE team='CC'").status,"accepted");
  assert.equal(get("SELECT motivation FROM applications WHERE team='CC'").motivation,null);
  assert.equal(get("SELECT message FROM recruitment_messages").message,"Open");
  assert.equal(get("SELECT count(*) n FROM recruitment_messages").n,1);
  assert.equal(get("SELECT count(*) n FROM privacy_requests").n,1);
  assert.equal(get("SELECT count(*) n FROM staff_activity").n,0);
  assert.equal(get("SELECT meters FROM jobs").meters,2500);
});

test("Only approved members see profiles and only the owner can edit",async t=>{
  const {api,run,get}=fixture(t);
  const admin=(await api("login",login)).session;
  const view={action:"view",id:2};
  run("INSERT INTO users(name,password,role,status) SELECT 'Driver',password,'driver','pending' FROM users WHERE id=1");
  assert.equal((await api("profile",view)).status,401);
  assert.equal((await api("profile",view,admin)).status,404);
  assert.equal((await api("avatars",{ids:[2]})).status,401);
  assert.equal((await api("avatars",{ids:Array(26).fill(2)},admin)).status,400);
  assert.deepEqual((await api("avatars",{ids:[2]},admin)).body,[]);
  assert.equal((await api("review",{kind:"user",id:2,status:"approved"},admin)).status,200);
  const member=(await api("login",{name:"Driver",password})).session;
  const save={action:"save",id:2,bio:" Hello ",avatar:"",truckersmp:"https://truckersmp.com/user/123/?x"};
  assert.equal((await api("profile",save,admin)).status,403);
  for (const bad of [{bio:"a".repeat(401)},{avatar:"bad"},{truckersmp:"https://example.com"}])
    assert.equal((await api("profile",{...save,...bad},member)).status,400);
  assert.equal((await api("profile",save,member)).status,200);
  run("INSERT INTO jobs(uid,source,status,meters) VALUES(2,'tracker','approved',1200000),(2,'manual','pending',2000000),(2,'distance','approved',3000000)");
  const {since,...profile}=(await api("profile",view,admin)).body;
  assert.ok(since>0);
  run("UPDATE driver_profiles SET avatar='test-photo' WHERE uid=2");
  const pictures=(await api("avatars",{ids:[1,2]},admin)).body;
  assert.deepEqual(pictures.map(row=>({...row})),[{uid:2,avatar:"test-photo"}]);
  assert.deepEqual(profile,{name:"Driver",bio:"Hello",avatar:"",truckersmp:"https://truckersmp.com/user/123",exact_date:1,teams:null,longest:1200000});
  assert.equal((await api("privacy",{action:"erase",password,confirmation:"DELETE"},member)).status,200);
  assert.ok(!get("SELECT uid FROM driver_profiles WHERE uid=2"));
});

test("Inbox isolates users, protects recruitment messages and preserves new unread events",async t=>{
  const {api,run,get}=fixture(t);
  const admin=(await api("login",login)).session;
  run("INSERT INTO users(name,password,role,status) SELECT 'Driver',password,'driver','approved' FROM users WHERE id=1");
  run("INSERT INTO users(name,password,role,status) SELECT 'Reviewer',password,'driver','approved' FROM users WHERE id=1");
  const driver=(await api("login",{name:"Driver",password})).session;
  const inbox=async (session,action="list",id)=> (await api("notifications",{action,id},session)).body;
  assert.equal((await api("notifications",{action:"list"})).status,401);
  run("INSERT INTO applications(team,uid,status) VALUES('HR',3,'accepted')");
  const hrCount=()=>get("SELECT count(*) n FROM notifications WHERE uid=3").n;
  const initial=hrCount();
  run("INSERT INTO applications(team,uid,hr_visible) VALUES('HR',2,0)");
  assert.equal(hrCount(),initial);
  run("INSERT INTO applications(team,uid,hr_visible) VALUES('ET',2,1)");
  assert.equal(hrCount(),initial+1);
  run("INSERT INTO recruitment_messages(team,applicant,sender,message,sent) VALUES('ET',2,1,'private words',?)",Date.now());
  const first=await inbox(driver);
  assert.equal(first.unread,1);
  assert.equal(first.items[0].destination,"Recruitment");
  assert.ok(!JSON.stringify(first).includes("private words"));
  await inbox(admin,"read",first.items[0].id);
  assert.equal((await inbox(driver)).unread,1);
  run("INSERT INTO jobs(uid,source,status,meters) VALUES(2,'manual','pending',1200000)");
  assert.equal((await inbox(admin)).items[0].destination,"Admin review");
  run("UPDATE jobs SET status='approved' WHERE uid=2");
  assert.equal((await inbox(driver,"readAll",first.items[0].id)).unread,1);
  const latest=(await inbox(driver)).items[0];
  assert.match(latest.message,/approved/);
  assert.equal((await inbox(driver,"read",latest.id)).unread,0);
  run("UPDATE users SET status='removed' WHERE id=2");
  assert.equal(get("SELECT count(*) n FROM notifications WHERE uid=2").n,0);
});

test("Convoy changes alert signed-up drivers and notifications expire",async t=>{
  const {run,get}=fixture(t);
  run("INSERT INTO users(name,password,role,status) SELECT 'Driver',password,'driver','approved' FROM users WHERE id=1");
  run("INSERT INTO convoys(title,game,server,origin,destination,notes,meeting,departure) VALUES('Test','ETS2','Sim','A','B','',1,2)");
  run("INSERT INTO convoy_signups(convoy,uid,joined) VALUES(1,2,1)");
  run("UPDATE convoys SET cancelled=1,revision=revision+1");
  assert.equal(get("SELECT count(*) n FROM notifications WHERE uid=1").n,1);
  assert.equal(get("SELECT count(*) n FROM notifications WHERE uid=2").n,2);
  await cleanup(run,Date.now()+31*86400000);
  assert.equal(get("SELECT count(*) n FROM notifications").n,0);
});

test("Live presence expires after 45 seconds and keeps only the last point",async t=>{
  const {FleetPresence}=await import("../live.js");
  const fleet=new FleetPresence();
  t.mock.timers.enable({apis:["Date"],now:1000});
  fleet.update(4,{x:1});
  fleet.update(4,{x:2});
  t.mock.timers.tick(44999);
  assert.equal(fleet.list().length,1);
  assert.equal(fleet.list()[0].x,2);
  t.mock.timers.tick(1);
  assert.deepEqual(fleet.list(),[]);
});

test("Convoy pins require event permission and labels respect consent and timing",async t=>{
  const {api,run,get}=fixture(t);
  const admin=(await api("login",login)).session;
  run("INSERT INTO users(name,password,role,status) SELECT 'Driver',password,'driver','approved' FROM users WHERE id=1");
  const driver=(await api("login",{name:"Driver",password})).session;
  const now=Date.now();
  const fields={title:"Run",game:"ATS",server:"Sim",origin:"Phoenix",destination:"Las Vegas",
    meeting:now+3600000,departure:now+7200000};
  const {id}=(await api("convoys",{...fields,action:"create"},admin)).body;
  const call=(session,action,extra={})=>api("convoys",{action,id,revision:1,...extra},session);
  const points=[[1,2],[8,9],[7,4]];
  assert.equal((await call(driver,"waypoints",{points})).status,403);
  for (const bad of [[[1,2]],[[1,2],["3",4]],Array(25).fill([1,2])])
    assert.equal((await call(admin,"waypoints",{points:bad})).status,400);
  run("INSERT INTO applications(team,uid,status) VALUES('ET',2,'accepted')");
  assert.equal((await call(driver,"waypoints",{points})).status,200);
  assert.equal((await call(admin,"waypoints",{points})).status,409);
  assert.deepEqual(JSON.parse(get("SELECT waypoints FROM convoys").waypoints),points);
  assert.equal((await call(driver,"join",{revision:2})).status,200);
  const label=()=>call(driver,"mapGroup",{revision:2,enabled:true});
  assert.equal((await label()).status,409);
  run("UPDATE driver_profiles SET map_key='sample' WHERE uid=2");
  assert.equal((await label()).status,409);
  run("UPDATE convoys SET meeting=? WHERE id=?",now-1000,id);
  assert.equal((await call(admin,"waypoints",{revision:2,points})).status,409);
  assert.equal((await label()).status,200);
  run("UPDATE driver_profiles SET map_key=NULL WHERE uid=2");
  assert.equal(get("SELECT map_convoy FROM driver_profiles WHERE uid=2").map_convoy,null);
  run("UPDATE driver_profiles SET map_key='sample' WHERE uid=2");
  run("UPDATE convoys SET meeting=?,departure=? WHERE id=?",now-8*3600000,now-7*3600000,id);
  assert.equal((await label()).status,409);
});

test("managed checks gate public forms, login retries and reset sends",async t=>{
  const {api,get,inbox}=fixture(t,(token,action)=>token===action);
  for (const route of ["driver-application","register","reset"]) {
    assert.equal((await api(route,{email,password})).status,428);
    assert.equal((await api(route,{email,password,turnstile:"wrong"})).status,403);
  }
  for(let i=0;i<2;i++) assert.equal((await api("login",{...login,password:"bad"})).status,401);
  assert.equal((await api("login",login)).status,428);
  assert.ok((await api("login",{...login,turnstile:"login"})).session);
  assert.equal(get("SELECT attempts FROM auth_limits WHERE bucket LIKE 'daily:%:failed'").attempts,2);
  const fields={name:"Driver",email,password,termsVersion:"2026-12-12",turnstile:"register"};
  assert.equal((await api("register",fields)).status,202);
  assert.equal(get("SELECT id FROM users WHERE email=?",email),undefined);
  const signupCode=inbox.pop().code;
  assert.equal((await api("register",{...fields,email:"another@gmail.com",signupCode})).status,400);
  assert.equal((await api("register",{...fields,signupCode})).status,201);
  assert.equal((await api("register",{...fields,signupCode})).status,400);
  const driver=get("SELECT * FROM users WHERE email=?",email);
  assert.ok(driver.email_verified_at);
  assert.equal(driver.status,"pending");
  assert.equal((await api("register",{...fields,name:"Alias",email:"test.driver+other@gmail.com"})).status,409);
  assert.equal((await api("register",fields)).status,409);
  assert.equal((await api("register",fields)).status,429);
  for(let i=0;i<4;i++)assert.equal((await api("reset",{email,turnstile:"reset"})).status,i<3?200:429);
});

test("Turnstile requires matching hostname, action and success",async ()=>{
  const {verifyTurnstile}=await import("../security.js");
  const check=result=>verifyTurnstile("test","example.org","token","register","",async()=>Response.json(result));
  const ok={success:true,hostname:"example.org",action:"register"};
  assert.equal(await check(ok),true);
  for(const change of [{success:false},{hostname:"wrong"},{action:"login"}])
    assert.equal(await check({...ok,...change}),false);
  await assert.rejects(verifyTurnstile("","example.org","token","register"),{status:503});
});
