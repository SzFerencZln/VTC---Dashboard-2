// Only public, aggregate traffic. Never forward cookies or tracking credentials.
const allowed = new Set(["ets2/sim1","ets2/sim2","ets2/arc","ets2/sgp","ats/sim","ats/us-sim","ats/us-arc","promods/pm","promods/pm-arc"]);
const cache=new Map();
const count=n=>Number.isSafeInteger(n) && n>=0;

export async function traffic(key,send=fetch) {
  if (!allowed.has(key)) throw Object.assign(Error("Unknown traffic server."),{status:404});
  const previous=cache.get(key);
  if (previous?.until>Date.now()) return previous.value;
  try {
    const response=await send("https://traffic.krashnz.com/api/v4/server/"+key,{
      redirect:"manual",signal:AbortSignal.timeout(8000),cf:{cacheTtl:60,cacheEverything:true}
    });
    if (!response.ok) throw Error();
    const {server,traffic:groups}=await response.json();
    if (server.game+"/"+server.url!==key || !count(server.players)) throw Error();
    const locations=groups.flatMap(group=>group.locations)
      .filter(p=>typeof p?.name==="string" && typeof p.type==="string" && count(p.players))
      .map(({name,type,players})=>({name,type,players}))
      .sort((a,b)=>b.players-a.players);
    if (!locations.length) throw Error();
    const value={players:server.players,locations,received:Date.now()};
    cache.set(key,{value,until:Date.now()+60000});
    return value;
  } catch {
    if (!(cache.get(key)?.until>Date.now())) cache.set(key,{value:null,until:Date.now()+15000});
    return cache.get(key).value;
  }
}
