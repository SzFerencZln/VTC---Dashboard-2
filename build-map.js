// Run node build-map.js to refresh public/map-data.js from Natural Earth (public domain).
// Game climate parameters from https://github.com/truckermudgeon/maps/blob/main/packages/libs/map/projections.ts
import {writeFileSync} from "node:fs";
import assert from "node:assert/strict";
async function load(name) {
  const url="https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_"+name+".geojson";
  const res=await fetch(url);
  if (!res.ok) throw Error(res.statusText);
  return (await res.json()).features;
}
const [countries,states,places]=await Promise.all([
  load("110m_admin_0_countries"),load("110m_admin_1_states_provinces_lines"),load("10m_populated_places_simple")
]);

// Spherical Lambert conformal conic, scaled to game units. UK trucks are
// normalized to the continental scale by the renderer before plotting.
function projection(first,second,lat,lon,dx,dz,ox=0,oz=0) {
  const rad=Math.PI/180;
  const t=a=>Math.tan(Math.PI/4+a*rad/2);
  const c=a=>Math.cos(a*rad);
  const n=Math.log(c(first)/c(second))/Math.log(t(second)/t(first));
  const rho=a=>c(first)*(t(first)/t(a))**n/n/rad;
  return ([x,y])=>{
    const angle=n*(x-lon)*rad;
    return [Math.round(ox+rho(y)*Math.sin(angle)/dx),Math.round(oz+(rho(lat)-rho(y)*Math.cos(angle))/dz)];
  };
}
const ATS=projection(33,45,39,-96,.000176689948,-.00017706234);
const ETS2=projection(37,65,50,15,.0001729241463,-.000171570875,16660,4150);
assert.deepEqual(ATS([-114.926061316,36.009596146]),[-85672,7870]);
assert.deepEqual(ETS2([2.2454398875,48.96983558]),[-30120,5847]);
assert.deepEqual(ETS2([-.594360214,51.294439605]),[Math.round((-40169-16660-15550)*.75+16660),Math.round((-10685-4150-2750)*.75+4150)]);

function region(project,left,right,bottom,top) {
  const land=[],lines=[],cities=[];
  for (const {geometry:g} of countries) {
    for (const polygon of g.type==="Polygon"?[g.coordinates]:g.coordinates) {
      let ring=polygon[0];
      if (!ring.some(([x,y])=>x>=left && x<=right && y>=bottom && y<=top)) continue;
      for (const [axis,bound,sign] of [[0,left,1],[0,right,-1],[1,bottom,1],[1,top,-1]]) {
        const clipped=[];
        let last=ring.at(-1);
        for (const p of ring) {
          const inside=a=>(a[axis]-bound)*sign>=0;
          if (inside(p)!==inside(last)) {
            const ratio=(bound-last[axis])/(p[axis]-last[axis]);
            clipped.push(p.map((v,i)=>last[i]+ratio*(v-last[i])));
          }
          if (inside(p)) clipped.push(p);
          last=p;
        }
        ring=clipped;
      }
      if (ring.length) land.push(ring.map(project));
    }
  }
  if (project===ATS) for (const {properties:p,geometry:g} of states) {
    if (p.ADM0_A3==="USA" && g.type==="LineString") lines.push(g.coordinates.map(project));
  }
  for (const {properties:p,geometry:g} of places) {
    const [lon,lat]=g.coordinates;
    if (lon<left||lon>right||lat<bottom||lat>top) continue;
    cities.push([...project([lon,lat]),p.name,Number(p.pop_max)+(p.adm0cap?1000000:0)]);
  }
  cities.sort((a,b)=>b[3]-a[3]);
  return {land,lines,cities};
}
const maps={ETS2:region(ETS2,-24,55,26,78),ATS:region(ATS,-142,-51,12,65)};
writeFileSync("public/map-data.js","// Natural Earth - naturalearthdata.com\nconst fleetAtlas="+JSON.stringify(maps)+";\n");
