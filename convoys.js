const early=30*60*1000,late=6*60*60*1000;

export async function mapEvents(all,uid,now) {
  return all(`SELECT c.id,c.title,c.game,c.server,c.origin,c.destination,c.meeting,c.departure,
    c.revision,c.waypoints,c.meeting<=? AS live,s.attendance AS mine,
    coalesce(p.map_convoy=c.id,0) AS sharing
    FROM convoys c LEFT JOIN convoy_signups s ON s.convoy=c.id AND s.uid=?
    LEFT JOIN driver_profiles p ON p.uid=s.uid
    WHERE c.cancelled=0 AND c.departure>? ORDER BY c.departure,c.id`,now+early,uid,now-late);
}

export async function convoys({user,data,all,get,run,reply,audit,field,fail}) {
  const {action,id,revision} = data;
  const now = Date.now();
  const roles = await all("SELECT team FROM applications WHERE uid=? AND status='accepted' AND team IN ('ET','CC')",user.id);
  const has = team => user.role==="admin" || roles.some(row=>row.team===team);
  const schedule = has("ET"), control = has("CC");
  if (action==="list") {
    const events = await all(`SELECT c.*,count(s.uid) AS registrations,
      count(*) FILTER (WHERE s.attendance='present') AS attended,
      count(*) FILTER (WHERE s.attendance='absent') AS absent,
      max(CASE WHEN s.uid=? THEN s.attendance END) AS mine
      FROM convoys c LEFT JOIN convoy_signups s ON c.id=s.convoy
      GROUP BY c.id ORDER BY c.departure,c.id`,user.id);
    return reply({events,schedule,control,now,mapCutoff:now-late});
  }
  if (action!=="create" && !Number.isSafeInteger(id)) fail(400,"Invalid convoy.");
  if (action==="roster") {
    if (!control && !schedule) fail(403,"Event staff only.");
    const drivers = await all(`SELECT u.name,s.uid,s.attendance FROM convoy_signups s
      JOIN users u ON u.id=s.uid WHERE s.convoy=? ORDER BY u.name`,id);
    return reply({drivers});
  }
  if (action!=="create" && !Number.isSafeInteger(revision)) fail(400,"Refresh the convoy list.");
  const conflict = () => fail(409,"The convoy or registration changed. Refresh and try again.");
  if (action==="mapGroup") {
    if (typeof data.enabled!=="boolean") fail(400,"Choose whether to share.");
    const result=data.enabled
      ? await run(`UPDATE driver_profiles SET map_convoy=? WHERE uid=? AND map_key IS NOT NULL
          AND EXISTS(SELECT 1 FROM convoys c JOIN convoy_signups s ON s.convoy=c.id
          WHERE c.id=? AND c.revision=? AND c.cancelled=0 AND c.meeting<=? AND c.departure>?
          AND s.uid=? AND s.attendance!='absent')`,id,user.id,id,revision,now+early,now-late,user.id)
      : await run("UPDATE driver_profiles SET map_convoy=NULL WHERE uid=? AND map_convoy=?",user.id,id);
    if (!result.changes) fail(409,"Check registration, live sharing and convoy times, then refresh.");
    return reply({ok:true});
  }
  if (action==="waypoints") {
    if (!schedule) fail(403,"Event Team or admin access required.");
    const points=data.points;
    if (!Array.isArray(points) || points.length===1 || points.length>24 ||
      !points.every(p=>Array.isArray(p) && p.length===2 &&
        p.every(n=>Number.isSafeInteger(n) && Math.abs(n)<=1000000)))
      fail(400,"Choose a meeting point and finish, with up to 22 checkpoints.");
    const result=await run(`UPDATE convoys SET waypoints=?,revision=revision+1
      WHERE id=? AND revision=? AND cancelled=0 AND meeting>?`,JSON.stringify(points),id,revision,now);
    if (!result.changes) conflict();
    await audit("Updated convoy map #"+id);
    return reply({ok:true});
  }
  if (["create","edit","cancel"].includes(action)) {
    if (!schedule) fail(403,"Event Team or admin access required.");
    if (action==="cancel") {
      const result = await run(`UPDATE convoys SET cancelled=1,revision=revision+1
        WHERE id=? AND revision=? AND cancelled=0 AND departure>?`,id,revision,now);
      if (!result.changes) conflict();
      await audit("Cancelled convoy #"+id);
      return reply({ok:true});
    }
    const {game,meeting,departure} = data;
    if (!["ETS2","ATS"].includes(game)) fail(400,"Choose ETS2 or ATS.");
    if (!Number.isSafeInteger(meeting) || !Number.isSafeInteger(departure) ||
        meeting<=now || departure<=meeting || departure>253402300799999)
      fail(400,"Choose a future meeting time and a later departure.");
    if (data.notes!=null && typeof data.notes!=="string") fail(400,"Invalid instructions.");
    const fields = [field(data.title,90),game,field(data.server,80),field(data.origin,120),
      field(data.destination,120),data.notes?.trim() ? field(data.notes,1500) : "",meeting,departure];
    if (action==="create") {
      const created = await get(`INSERT INTO convoys(title,game,server,origin,destination,notes,meeting,departure)
        VALUES(?,?,?,?,?,?,?,?) RETURNING id`,...fields);
      await audit("Scheduled convoy #"+created.id);
      return reply(created,201);
    }
    const result = await run(`UPDATE convoys SET waypoints=CASE WHEN game<>? OR origin<>? OR destination<>? THEN '[]' ELSE waypoints END,
      title=?,game=?,server=?,origin=?,destination=?,notes=?,
      meeting=?,departure=?,revision=revision+1 WHERE id=? AND revision=? AND cancelled=0 AND meeting>?`,
      game,fields[3],fields[4],...fields,id,revision,now);
    if (!result.changes) conflict();
    await audit("Edited convoy #"+id);
    return reply({ok:true});
  }
  if (action==="join" || action==="leave") {
    const open = "SELECT id FROM convoys WHERE id=? AND revision=? AND cancelled=0 AND departure>?";
    const result = action==="join"
      ? await run(`INSERT OR IGNORE INTO convoy_signups(convoy,uid,joined)
          SELECT id,?,? FROM convoys WHERE id=? AND revision=? AND cancelled=0 AND departure>?
          AND EXISTS(SELECT 1 FROM users WHERE id=? AND status='approved')`,user.id,now,id,revision,now,user.id)
      : await run(`DELETE FROM convoy_signups WHERE uid=? AND attendance='registered' AND convoy IN (${open})`,
          user.id,id,revision,now);
    if (!result.changes) conflict();
    return reply({ok:true});
  }
  if (action==="attendance") {
    if (!control) fail(403,"Convoy Control or admin access required.");
    const {uid,status,previous} = data;
    const options = ["registered","present","absent"];
    if (!Number.isSafeInteger(uid) || !options.includes(status) || !options.includes(previous))
      fail(400,"Invalid attendance.");
    if (uid===user.id && user.role!=="admin") fail(403,"Another controller must confirm your attendance.");
    const updated = await run(`UPDATE convoy_signups SET attendance=? WHERE uid=? AND attendance=?
      AND convoy IN (SELECT id FROM convoys WHERE id=? AND revision=? AND cancelled=0
        AND meeting<=? AND (? != 'absent' OR departure<=?))`,status,uid,previous,id,revision,now,status,now);
    if (!updated.changes) conflict();
    await audit("Convoy #"+id+" · "+status,uid);
    return reply({ok:true});
  }
  fail(400,"Unknown convoy action.");
}
