import {mapEvents} from "./convoys.js";

// Shared by the local server and the Cloudflare object. Never persist positions.
export class FleetPresence {
  #positions=new Map();
  update(id,point) {
    this.list();
    if (point) this.#positions.set(id,{...point,id,time:Date.now()});
    else this.#positions.delete(id);
  }
  list() {
    const now=Date.now();
    const rows=[];
    for (const [id,point] of this.#positions) {
      const age=Math.max(0,now-point.time);
      if (age>=45000) this.#positions.delete(id);
      else rows.push({...point,age});
    }
    return rows;
  }
}
export const localFleet=new FleetPresence();

export function preferences(row) {
  return {enabled:!!row?.map_key,speed:!!row?.map_speed,cargo:!!row?.map_cargo};
}

export async function fleetMap({route,user,get,all,run,reply,data,fail,secret,fleet}) {
  const uid=user.id;
  if (route==="POST /api/map-settings") {
    const {enabled,speed,cargo}=data;
    if (![enabled,speed,cargo].every(v=>typeof v==="boolean")) fail(400,"Invalid map preferences.");
    if (enabled && !user.token) fail(409,"Pair your tracker first.");
    const key=enabled ? secret() : null;
    await run("UPDATE driver_profiles SET map_key=?,map_speed=?,map_cargo=? WHERE uid=?",
      key,Number(enabled&&speed),Number(enabled&&cargo),uid);
    return reply({enabled,speed:enabled&&speed,cargo:enabled&&cargo});
  }
  if (route==="GET /api/map") {
    const rows=await fleet.list();
    const now=Date.now();
    const events=await mapEvents(all,uid,now);
    const schedule=user.role==="admin" || !!(await get("SELECT 1 FROM applications WHERE uid=? AND team='ET' AND status='accepted'",uid));
    const result={events,now,schedule,enabled:!!(await get("SELECT 1 FROM driver_profiles WHERE uid=? AND map_key IS NOT NULL",uid))};
    if (!rows.length) return reply({...result,drivers:[]});
    const members=await all(`SELECT u.name,u.id,p.map_key,p.map_convoy FROM users u JOIN driver_profiles p ON u.id=p.uid
      WHERE u.status='approved' AND p.map_key IS NOT NULL`);
    const keys=new Map(members.map(m=>[m.id,m]));
    const drivers=[];
    for (const {key,time,...point} of rows) {
      const member=keys.get(point.id);
      if (!member || key!==member.map_key) continue;
      const convoy=events.find(e=>e.id===member.map_convoy && e.game===point.game && e.live);
      drivers.push({...point,name:member.name,convoy:convoy?.id??null});
    }
    return reply({...result,drivers});
  }
  const row=await get("SELECT map_key,map_speed,map_cargo FROM driver_profiles WHERE uid=?",uid);
  const config={...preferences(row),key:row?.map_key};
  // First request and every preference change require a fresh handshake.
  if (!config.enabled || data.key!==config.key) return reply(config);
  const {game,x,z,heading,speed,onJob,cargo}=data;
  if (!["ETS2","ATS"].includes(game) || ![x,z,heading].every(Number.isFinite) ||
      Math.abs(x)>1000000 || Math.abs(z)>1000000 || (!x&&!z) ||
      heading<0 || heading>1 || typeof onJob!=="boolean") fail(400,"Invalid game position.");
  const point={key:config.key,game,x,z,heading,onJob};
  if (config.speed && Number.isFinite(speed) && speed>=0 && speed<=500) point.speed=Math.round(speed);
  if (config.cargo && onJob && typeof cargo==="string") point.cargo=cargo.slice(0,100);
  await fleet.update(uid,point);
  return reply(config);
}
