// Build compact dashboard vector layers from a local game-sector export.
// Inputs are the visible road, city-area, junction, node and definition
// records described in docs/live-map.md. No game textures or models are used.
import { readFileSync, writeFileSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { join } from "node:path";

const [dir,region,version]=process.argv.slice(2);
if (!dir || !["europe","usa"].includes(region) || !version)
  throw new Error("Usage: node build-map.js export-dir europe|usa game-version");
const read=name=>JSON.parse(readFileSync(join(dir,region+"-"+name+".json"),"utf8"));
const nodes=new Map(read("nodes").map(n=>[n.uid,n]));
const junctions=read("junctions"),looks=read("looks"),names=read("cities");
const tiles=new Map(),cities=[],missing=new Map();
let roadCount=0,junctionCount=0,skipped=0;
// Sectors shared with neighboring DLCs can contain disconnected road fragments.
// Keep only guards available in the installed map sets used for this release.
const available=guard=>region==="usa" ? [0,1,2].includes(guard) : ![13,14].includes(guard);
const cell=4000;
function line(points,major=false) {
  const x=Math.floor(points[0]/cell),z=Math.floor(points[1]/cell);
  const key=x+","+z;
  if (!tiles.has(key)) tiles.set(key,[x,z,[],[]]);
  const layer=tiles.get(key)[major?3:2];
  layer.push(points.length/2);
  for (let i=0;i<points.length;i+=2)
    layer.push(Math.round(points[i]-x*cell),Math.round(points[i+1]-z*cell));
}

for (const road of read("roads")) {
  if (road.hidden || road.secret || !available(road.dlcGuard)) continue;
  const a=nodes.get(road.startNodeUid),b=nodes.get(road.endNodeUid);
  if (!a || !b) {skipped++;continue;}
  const length=Math.hypot(a.x-b.x,a.y-b.y);
  const look=looks[road.roadLookToken];
  const major=Math.max(look?.lanesLeft?.length||0,look?.lanesRight?.length||0)>=2;
  // Cubic Hermite curve in game space, with tangent length equal to the chord.
  const path=[a.x,a.y];
  const segments=Math.min(64,Math.max(1,Math.ceil(length/45),Math.ceil(Math.abs(Math.sin(a.rotation-b.rotation))*12)));
  for (let i=1;i<segments;i++) {
    const t=i/segments,u=1-t,w=t*t*(3-2*t);
    const m=length*t*u*u,n=-length*t*t*u;
    path.push(a.x+(b.x-a.x)*w+m*Math.cos(a.rotation)+n*Math.cos(b.rotation),
      a.y+(b.y-a.y)*w+m*Math.sin(a.rotation)+n*Math.sin(b.rotation));
  }
  path.push(b.x,b.y);
  line(path,major);
  roadCount++;
}
for (const item of read("prefabs")) {
  if (item.hidden || item.secret || !available(item.dlcGuard)) continue;
  const def=junctions[item.token],anchor=nodes.get(item.nodeUids[0]);
  const origin=def?.nodes[item.originNodeIndex];
  if (!origin || !anchor) {
    missing.set(item.token,(missing.get(item.token)||0)+1);
    continue;
  }
  const theta=anchor.rotation-origin.rotation,c=Math.cos(theta),s=Math.sin(theta);
  const points=def.mapPoints.map(p=>[anchor.x+c*(p.x-origin.x)-s*(p.y-origin.y),
    anchor.y+s*(p.x-origin.x)+c*(p.y-origin.y)]);
  let added=false;
  for (const [i,p] of def.mapPoints.entries()) {
    if (p.type!=="road") continue;
    for (const j of p.neighbors) if (j>i && points[j]) {
      line([...points[i],...points[j]],Math.max(p.lanesLeft,p.lanesRight)>=2);
      added=true;
    }
  }
  if (added) junctionCount++;
}
for (const a of read("areas").sort((a,b)=>b.width*b.height-a.width*a.height)) {
  if (a.hidden || !names[a.token] || cities.some(c=>c[3]===a.token)) continue;
  const name=names[a.token].name;
  cities.push([Math.round(a.x+a.width/2),Math.round(a.y+a.height/2),name,a.token]);
}
cities.sort((a,b)=>(names[b[3]].population||0)-(names[a[3]].population||0));
const data={version,cell,roadCount,junctionCount,cities:cities.map(c=>c.slice(0,3)),tiles:[...tiles.values()]};
const json=JSON.stringify(data);
if (json.includes("null") || !roadCount || !cities.length || !junctionCount || skipped || missing.size) throw Error("Incomplete geometry: "+skipped);
const archive=gzipSync(json,{level:9});
console.log({region,roadCount,junctionCount,cities:cities.length,bytes:archive.length,missing:[...missing.values()].reduce((a,b)=>a+b,0)},[...missing].slice(0,8));
writeFileSync("public/"+region+".roads",archive);
