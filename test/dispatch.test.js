import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

test("membership, manual review, telemetry retries and promotions", async (t) => {
  const dir = await mkdtemp(path.join(tmpdir(), "dispatch-test-"));
  const password = "temporary-test-password";
  const child = spawn(process.execPath, ["server.js"], {
    env: {
      ...process.env,
      SMTP_HOST: "",
      VTC_ADMIN_PASSWORD: password,
      VTC_DATA: dir,
      PORT: "0",
      HOST: "127.0.0.1",
    },
    stdio: ["ignore", "pipe", "inherit"],
  });
  t.after(async () => {
    const stopped = once(child, "exit");
    child.kill();
    await stopped;
    await rm(dir, { recursive: true, force: true });
  });
  const [message] = await once(child.stdout, "data");
  const port = /port (\d+)/.exec(message)[1];
  const api = (route, data, cookie = "", token = "") =>
    fetch("http://127.0.0.1:" + port + "/api/" + route, {
      method: data ? "POST" : "GET",
      headers: {
        "Content-Type": "application/json",
        cookie,
        authorization: "Bearer " + token,
      },
      body: data ? JSON.stringify(data) : undefined,
    });
  async function login(name) {
    const res = await api("login", { name, password });
    assert.equal(res.status, 200);
    assert.doesNotMatch(res.headers.get("set-cookie"), /max-age|expires/i);
    return res.headers.get("set-cookie").split(";")[0];
  }
  const dashboard = async (cookie) =>
    (await api("dashboard", null, cookie)).json();
  const start = Date.now();
  const remembered = await api("login", { name: "admin", password, stayLoggedIn: true });
  const header = remembered.headers.get("set-cookie");
  assert.match(header, /Max-Age=604800(?:;|$)/);
  const persistent = header.split(";")[0];
  const sessions = new DatabaseSync(path.join(dir, "dispatch.sqlite"));
  const expiry = () => sessions.prepare("SELECT MAX(expires) AS end FROM sessions").get().end;
  const end = expiry();
  assert.ok(end >= start + 604800000 && end <= Date.now() + 604800000);
  assert.ok((await dashboard(persistent)).sessionRemainingMs > 0);
  assert.equal(expiry(), end);
  sessions.prepare("UPDATE sessions SET expires=? WHERE expires=?").run(Date.now()-1000, end);
  sessions.close();
  assert.equal((await api("dashboard", null, persistent)).status, 401);
  const admin = await login("admin");
  const email = "hauler@gmail.com";
  const termsVersion = "2026-12-12";
  const legal = await fetch("http://127.0.0.1:" + port + "/legal");
  assert.equal(legal.status, 200);
  const policy = await legal.text();
  for (const id of ["privacy","terms","cookies","tracker","contact"])
    assert.ok(policy.includes('id="' + id + '"'));
  assert.ok(policy.includes(termsVersion));
  assert.equal((await api("register", {name:"Hauler",email,password})).status,400);
  assert.equal((await api("register", {name:"Hauler",email,password,termsVersion:"old"})).status,400);
  for (const invalid of [undefined, "driver@example.com", "driver@gmail.com.fake"]) {
    assert.equal((await api("register", { name: "Hauler", email: invalid, password, termsVersion })).status, 400);
  }
  assert.equal(
    (await api("register", { name: "Hauler", email, password, role: "admin", termsVersion })).status,
    201,
  );
  assert.equal((await api("login", { email, password })).status, 403);
  assert.equal((await api("register", { name: "Other", email: email.toUpperCase(), password, termsVersion })).status, 409);
  const [pending] = (await dashboard(admin)).pendingUsers;
  assert.equal(
    (
      await api(
        "review",
        { kind: "user", id: pending.id, status: "approved" },
        admin,
      )
    ).status,
    200,
  );
  assert.equal((await api("login", { name: "Hauler", password })).status, 401);
  const driver = await login(email.toUpperCase());
  const job = {
    origin: "Paris",
    destination: "Berlin",
    cargo: "Steel",
    km: 1000,
    evidence: "Delivery receipt A",
  };
  await api("manual", { ...job, status: "approved" }, driver);
  assert.deepEqual((await dashboard(driver)).recentJobs,[]);
  assert.equal((await dashboard(driver)).points, 0);
  const [{ id }] = (await dashboard(admin)).pendingJobs;
  const review = { id, kind: "job", status: "approved" };
  assert.equal((await api("review", review, driver)).status, 403);
  assert.equal((await api("review", review, admin)).status, 200);
  assert.equal((await api("review", review, admin)).status, 409);
  const promoted = await dashboard(driver);
  assert.equal(promoted.recentJobs[0].name,"Hauler");
  assert.equal(promoted.recentJobs[0].evidence,undefined);
  assert.equal(promoted.points, 1000);
  assert.equal(promoted.rankStart,1000);
  assert.deepEqual(promoted.daily,[{day:promoted.today,delivery:1000000,free:0}]);
  assert.equal(promoted.rank, "Driver");
  const entry = promoted.leaderboard.find(d => d.name === "Hauler");
  assert.equal(entry.weeklyJobs, 1);
  assert.equal(entry.weeklyMeters, 1000000);
  const historical = new DatabaseSync(path.join(dir, "dispatch.sqlite"));
  historical.prepare("UPDATE jobs SET logged_at=? WHERE id=?").run(Date.parse(promoted.weekStart)/1000-1,id);
  historical.close();
  const previousWeek = (await dashboard(driver)).leaderboard.find(d => d.name === "Hauler");
  assert.equal(previousWeek.jobs, 1);
  assert.equal(previousWeek.weeklyJobs, 0);
  const { token } = await (await api("token", {}, driver)).json();
  assert.equal((await api("check-tracker", {}, "", token)).status, 200);
  assert.equal((await api("check-tracker", {}, "", "invalid")).status, 401);
  const map=async()=> (await api("map",null,admin)).json();
  const live=body=>api("live",body,"",token);
  const prefs={enabled:true,speed:true,cargo:false};
  assert.equal((await api("map",null)).status,401);
  assert.equal((await api("live",{},driver)).status,401);
  assert.equal((await live({})).status,200);
  assert.equal((await (await live({})).json()).enabled,false);
  assert.equal((await api("map-settings",prefs,driver)).status,200);
  const {key}=await (await live({})).json();
  const sample={key,game:"ETS2",x:-30120,z:5847,heading:.25,onJob:true,speed:83,cargo:"Private"};
  assert.equal((await live({...sample,game:"unknown"})).status,400);
  assert.equal((await live({...sample,x:null})).status,400);
  assert.equal((await live(sample)).status,200);
  const first=(await map()).drivers;
  assert.equal(first.length,1);
  assert.equal(first[0].name,"Hauler");
  assert.equal(first[0].speed,83);
  assert.equal(first[0].cargo,undefined);
  assert.equal(first[0].key,undefined);
  const event={title:"Express",game:"ETS2",server:"Sim 1",origin:"Paris",destination:"Berlin",
    meeting:Date.now()+600000,departure:Date.now()+1200000};
  const created=await (await api("convoys",{action:"create",...event},admin)).json();
  const convoy=(action,fields={},session=driver)=>api("convoys",{id:created.id,revision:1,action,...fields},session);
  assert.equal((await convoy("mapGroup",{enabled:true})).status,409);
  assert.equal((await convoy("join")).status,200);
  assert.equal((await map()).drivers[0].convoy,null);
  assert.equal((await map()).events[0].mine,null);
  assert.equal((await convoy("mapGroup",{enabled:true})).status,200);
  assert.equal((await map()).drivers[0].convoy,created.id);
  await live({...sample,game:"ATS"});
  assert.equal((await map()).drivers[0].convoy,null);
  await live(sample);
  assert.equal((await convoy("leave")).status,200);
  assert.equal((await map()).drivers[0].convoy,null);
  await convoy("join");
  await convoy("mapGroup",{enabled:true});
  assert.equal((await convoy("cancel",{},admin)).status,200);
  assert.equal((await map()).drivers[0].convoy,null);
  assert.equal((await map()).events.length,0);
  await live({...sample,x:-30000});
  assert.equal((await map()).drivers[0].x,-30000);
  await api("map-settings",{...prefs,enabled:false},driver);
  assert.equal((await map()).drivers.length,0);
  await api("map-settings",{...prefs,speed:false,cargo:true},driver);
  const renewed=await (await live(sample)).json();
  assert.equal((await map()).drivers.length,0);
  await live({...sample,game:"ATS",key:renewed.key});
  const updated=(await map()).drivers[0];
  assert.equal(updated.speed,undefined);
  assert.equal(updated.cargo,"Private");
  assert.equal(updated.game,"ATS");
  assert.equal((await dashboard(driver)).points,1000);
  const delivery = { ...job, event: "delivery-1" };
  assert.equal((await api("tracked", delivery, driver)).status, 401);
  for (let i = 0; i < 2; i++)
    assert.equal((await api("tracked", delivery, "", token)).status, 200);
  assert.equal((await dashboard(driver)).points, 2000);
  const { jobs:fleetJobs } = await (await api("fleet-jobs",{},admin)).json();
  assert.equal(fleetJobs.length,2);
  assert.equal((await api("fleet-jobs",{},driver)).status,403);
  for (const job of fleetJobs) {
    assert.equal((await api("delete-job", { id: job.id }, driver)).status, 403);
    assert.equal((await api("delete-job", { id: job.id }, admin)).status, 200);
  }
  await api("tracked", delivery, "", token);
  const corrected = await dashboard(driver);
  assert.equal(corrected.jobs.length, 0);
  assert.equal(corrected.points, 0);
  assert.equal(corrected.rank, "Recruit");
  for (const event of ["drive-a", "drive-b", "drive-b"]) {
    const distance = {kind:"distance", km:0.625, event};
    assert.equal((await api("tracked",distance,"",token)).status,200);
  }
  const driving = await dashboard(driver);
  assert.equal(driving.points,2);
  assert.equal(driving.jobs.length,0);
  const totals = driving.leaderboard.find(row => row.id === driving.user.id);
  assert.equal(totals.points,2);
  assert.equal(totals.weeklyMeters,1250);
  assert.equal(totals.weeklyExtraMeters,1250);
  assert.deepEqual(driving.recentJobs,[]);
  const feed = new DatabaseSync(path.join(dir,"dispatch.sqlite"));
  for (let i=0;i<12;i++)
    feed.prepare("INSERT INTO jobs(uid,source,status,cargo,meters,logged_at) VALUES(1,'tracker','approved',?,1000,?)").run("Cargo "+i,100-i);
  assert.deepEqual((await dashboard(driver)).recentJobs.map(j=>j.cargo),Array.from({length:10},(_,i)=>"Cargo "+i));
  feed.exec("DELETE FROM jobs WHERE uid=1 AND source='tracker' AND logged_at BETWEEN 89 AND 100");
  feed.close();
  assert.equal(totals.extraMeters,1250);
  assert.equal(totals.weeklyJobs,0);
  await api("token", {}, driver);
  assert.equal((await api("tracked", delivery, "", token)).status, 401);
  assert.equal((await map()).drivers.length,0);
  assert.equal((await dashboard(driver)).mapSettings.enabled,false);
  await api("manual", job, driver);
  const [second] = (await dashboard(admin)).pendingJobs;
  await api(
    "review",
    { id: second.id, kind: "job", status: "rejected" },
    admin,
  );
  assert.equal((await dashboard(driver)).points, 2);
  const member = {id:pending.id,rank:"Fleet Captain"};
  assert.equal((await api("member",member,driver)).status,403);
  assert.equal((await api("member",member,admin)).status,200);
  assert.equal((await dashboard(driver)).rank,"Fleet Captain");
  await api("member",{id:pending.id,rank:null},admin);
  assert.equal((await dashboard(driver)).rank,"Recruit");
  const opening = {team:"HR",open:true,closes:Date.now()+60000};
  assert.equal((await api("recruitment",opening,driver)).status,403);
  assert.equal((await api("recruitment",opening,admin)).status,200);
  const application = {team:"HR",motivation:"Training",experience:"None",availability:"Weekends UTC"};
  assert.equal((await api("apply",{...application,team:"CC"},driver)).status,409);
  assert.equal((await api("apply",{team:"HR"},driver)).status,400);
  assert.equal((await api("apply",application,driver)).status,200);
  assert.equal((await dashboard(admin)).recruitment[0].applicants[0].name,"Hauler");
  const db = new DatabaseSync(path.join(dir,"dispatch.sqlite"));
  const accepted = db.prepare("SELECT terms_version,terms_accepted_at FROM users WHERE email=?").get(email);
  assert.equal(accepted.terms_version,termsVersion);
  assert.ok(accepted.terms_accepted_at >= start && accepted.terms_accepted_at <= Date.now());
  assert.equal(db.prepare("SELECT terms_version FROM users WHERE role='admin'").get().terms_version,null);
  assert.equal(db.prepare("SELECT count(*) AS n FROM registration_mail").get().n,1);
  db.exec("UPDATE recruitment SET closes=1");
  db.close();
  assert.equal((await dashboard(driver)).recruitment[0].open,false);
  assert.equal((await api("apply",application,admin)).status,409);
  const decision = {team:"HR",id:pending.id,action:"accept"};
  const reviewTeam = {...decision,action:"review"};
  assert.equal((await api("team",reviewTeam,driver)).status,403);
  assert.equal((await api("team",reviewTeam,admin)).status,200);
  assert.equal((await dashboard(driver)).recruitment[0].application,"reviewing");
  await api("recruitment",{team:"ET",open:true,closes:null},admin);
  await api("apply",{...application,team:"ET"},driver);
  const chat = {team:"ET",id:pending.id};
  await api("messages",{...chat,message:"What days?"},admin);
  const reply = {...chat,message:"Saturdays"};
  assert.equal((await api("messages",reply,driver)).status,403);
  assert.equal((await api("messages",{...chat,allowReplies:true},driver)).status,403);
  assert.equal((await (await api("messages",chat,driver)).json()).messages.length,1);
  await api("messages",{...chat,allowReplies:true},admin);
  assert.equal((await dashboard(driver)).recruitment[2].waiting,true);
  await api("messages",{...chat,allowReplies:true},admin);
  assert.equal((await api("messages",{...reply,team:"HR"},driver)).status,403);
  const response = await api("messages",{...chat,message:"Saturdays"},driver);
  assert.deepEqual((await response.json()).messages.map(m=>m.message),["What days?","Waiting for user response","Saturdays"]);
  assert.equal((await dashboard(driver)).recruitment[2].waiting,false);
  assert.equal((await dashboard(driver)).recruitment[2].application,"reviewing");
  await api("messages",{...chat,allowReplies:false},admin);
  assert.equal((await api("messages",reply,driver)).status,403);
  assert.equal((await api("messages",{...chat,id:pending.id+1},driver)).status,403);
  assert.equal((await api("messages",{...chat,id:pending.id+1,message:"Hello"},driver)).status,403);
  assert.equal((await (await api("messages",{...chat,team:"HR"},driver)).json()).messages.length,0);
  assert.equal((await api("team",{...decision,team:"ET",action:"decline",reason:"Sunday shifts needed"},admin)).status,200);
  assert.equal((await dashboard(driver)).recruitment[2].reason,"Sunday shifts needed");
  assert.equal((await dashboard(driver)).recruitment[2].application,"declined");
  assert.equal((await api("team",decision,driver)).status,403);
  assert.equal((await api("team",decision,admin)).status,200);
  assert.equal((await dashboard(driver)).recruitment[0].application,"accepted");
  assert.equal((await api("team",reviewTeam,admin)).status,409);
  assert.equal((await dashboard(admin)).recruitment[0].applicants[0].status,"accepted");
  assert.equal((await api("team",{...decision,team:"CC",action:"assign"},admin)).status,200);
  assert.equal((await dashboard(driver)).recruitment[1].application,"accepted");
  const applicant = {name:"NewDriver",email:"newdriver@gmail.com",password,termsVersion,
    profile:"https://truckersmp.com/user/123456",about:"First VTC",motivation:"Convoys"};
  assert.equal((await api("driver-application",{...applicant,termsVersion:null})).status,400);
  assert.equal((await api("driver-application",{...applicant,profile:" "})).status,400);
  assert.equal((await api("driver-application",{...applicant,profile:"https://example.com/user/123456"})).status,400);
  assert.equal((await api("driver-application",{...applicant,about:" "})).status,400);
  assert.equal((await api("driver-application",{...applicant,profile:applicant.profile+"/?source=test"})).status,201);
  assert.equal((await api("login",{email:applicant.email,password})).status,403);
  const [submitted] = (await dashboard(admin)).pendingUsers;
  assert.deepEqual(JSON.parse(submitted.driver_application),{
    profile:applicant.profile,about:applicant.about,motivation:applicant.motivation,
  });
  const hr = driver;
  const staffView = await dashboard(hr);
  assert.equal(staffView.staff,true);
  assert.equal(staffView.pendingUsers[0].id,submitted.id);
  assert.equal(staffView.pendingUsers[0].email,null);
  assert.ok(staffView.members.every(member => !member.email));
  assert.equal((await api("fleet-jobs",{},hr)).status,403);
  assert.deepEqual(staffView.pendingJobs,[]);
  assert.equal((await api("review",{kind:"job",id:1,status:"approved"},hr)).status,403);
  assert.equal((await api("delete-job",{id:1},hr)).status,403);
  assert.equal((await api("review",{kind:"user",id:submitted.id,status:"approved"},hr)).status,200);
  const newDriver = await login(applicant.email);
  assert.equal((await dashboard(newDriver)).user.role,"driver");
  assert.equal((await dashboard(newDriver)).staff,false);
  const target = {id:submitted.id,team:"CC"};
  const rank = {id:submitted.id,rank:"Driver"};
  assert.equal((await api("member",rank,hr)).status,200);
  assert.equal((await api("member",{...rank,id:pending.id},hr)).status,403);
  assert.equal((await api("member",{...rank,id:1},hr)).status,403);
  assert.equal((await api("member",{...rank,remove:true},hr)).status,403);
  assert.equal((await api("recruitment",opening,hr)).status,403);
  assert.equal((await api("recruitment",{team:"CC",open:true,closes:null},hr)).status,200);
  assert.equal((await api("apply",{...application,team:"CC"},newDriver)).status,200);
  assert.equal((await dashboard(hr)).recruitment[1].applicants[0].uid,submitted.id);
  for (const action of ["assign","revoke"]) {
    assert.equal((await api("team",{...target,action},hr)).status,403);
  }
  assert.equal((await api("team",{...target,team:"HR",action:"accept"},hr)).status,403);
  assert.equal((await api("team",{...chat,action:"accept"},hr)).status,403);
  assert.equal((await api("messages",{...chat,allowReplies:true},hr)).status,403);
  assert.equal((await api("messages",{...target,message:"Available Friday?",allowReplies:true},hr)).status,200);
  assert.equal((await api("messages",{...target,message:"Yes"},newDriver)).status,200);
  assert.equal((await api("team",{...target,action:"accept"},hr)).status,200);
  const legacy = new DatabaseSync(path.join(dir,"dispatch.sqlite"));
  legacy.exec("UPDATE applications SET hr_visible=0 WHERE team='CC'");
  legacy.close();
  assert.equal((await api("messages",target,hr)).status,403);
  assert.equal((await api("messages",target,admin)).status,200);
  assert.deepEqual((await dashboard(hr)).recruitment[1].applicants,[]);
  assert.equal((await api("team",{...decision,action:"revoke"},admin)).status,200);
  assert.equal((await dashboard(hr)).staff,false);
  assert.equal((await api("member",rank,hr)).status,403);
  assert.equal((await api("member",{id:submitted.id,remove:true},admin)).status,200);
  const remove = {id:pending.id,remove:true};
  assert.equal((await api("member",remove,driver)).status,403);
  assert.equal((await api("member",remove,admin)).status,200);
  assert.equal((await dashboard(admin)).members.length,1);
  assert.equal((await api("login",{email,password})).status,403);
  assert.equal((await api("dashboard", null, driver)).status, 401);
});
