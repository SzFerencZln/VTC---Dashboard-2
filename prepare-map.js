// Prepare a disposable, pinned TruckSim Maps checkout for the dashboard's
// roads-only export. Run from the project root. See docs/live-map.md.
import {execFileSync} from "node:child_process";
import {writeFileSync} from "node:fs";

const cwd="dist/scsmaps";
const revision="43f52224cdd29d03eb09279df2983805c3981574";
const git=(...args)=>execFileSync("git",args,{cwd,encoding:"utf8"}).trimEnd();
if (git("rev-parse","HEAD")!==revision) throw Error("Unexpected parser revision");
function prepare(file,transform) {
  const name="packages/clis/parser/game-files/"+file+".ts";
  const source=git("show","HEAD:"+name).replaceAll("\r","");
  writeFileSync(cwd+"/"+name,transform(source)+"\n");
}
function between(source,start,end,replacement="") {
  const a=source.indexOf(start),b=source.indexOf(end,a);
  if (a<0 || b<0) throw Error("Missing parser section "+start);
  return source.slice(0,a)+replacement+source.slice(b);
}
// Map sectors are zlib-compressed. Only the texture reader needs GDeflate.
prepare("scs-archive",source=>between(source,"const { city64","const FileHeader",`
import {cityhash64} from '../../../../../hash/node_modules/ch-city-wasm/node.js';
const modern=require(process.cwd()+'/../hash/node_modules/google-cityhash');
await new Promise(r=>setTimeout(r,300));
const city64=(s:string)=>Buffer.byteLength(s)>64 ? BigInt(modern.city64(s).toString()) : Buffer.from(cityhash64(Buffer.from(s))).readBigUInt64LE();
const gdeflate=()=>{throw Error("Unexpected GDeflate entry")};
`));
prepare("def-parser",source=>between(source,"  const defCompany =","  const defWorld =")
  .replace("city|country|company|cargo|ferry","city")
  .replace("prefab|road_look|sign|model","prefab|road_look")
  .replace("logger.info('parsed', prefabs.size","return {cities,prefabs,roadLooks}; logger.info('parsed', prefabs.size")
  .replace("if (ppd.mapPoints.some(p => p.type === 'polygon'))","if(false)"));

prepare("map-files-parser",source=>"import fs from 'node:fs';\n"+source
  .replace("parsedSector.items.map(item =>","parsedSector.items.filter(i=>[ItemType.Road,ItemType.City,ItemType.Prefab].includes(i.type)).map(item =>")
  .replace("sector.nodes.push(node);","sector.nodes.push({uid:node.uid,x:node.x,y:node.y,rotation:node.rotation});")
  .replace("    const l10n =",`
    const items=[],nodes=[];
    for (const sector of parseSectorFiles(entries).sectors.values()) {
      for (const item of sector.items) items.push(item);
      for (const node of sector.nodes) nodes.push(node);
    }
    const save=(file,data)=>fs.writeFileSync('../'+map+'-'+file+'.json',
      JSON.stringify(data,(k,v)=>typeof v==='bigint'?v.toString(16):v));
    const needed=new Set(items.flatMap(i=>i.nodeUids||[i.startNodeUid,i.endNodeUid]));
    save('nodes',nodes.filter(n=>needed.has(n.uid)));
    for (const [type,file] of [[ItemType.Road,'roads'],[ItemType.City,'areas'],[ItemType.Prefab,'prefabs']])
      save(file,items.filter(i=>i.type===type && !i.hidden && !i.secret));
    save('cities',Object.fromEntries(defData.cities));
    save('looks',Object.fromEntries(defData.roadLooks));
    save('junctions',Object.fromEntries([...defData.prefabs].map(([key,{nodes,mapPoints}])=>[key,{nodes,mapPoints}])));
    console.log("saved",map,version.version);
    process.exit(0);
    const l10n =`));
