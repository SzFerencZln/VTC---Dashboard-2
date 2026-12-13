import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { runInNewContext } from "node:vm";

const src=readFileSync("public/map.js","utf8");
test("Truck markers keep game coordinates including the UK",()=>{
  const project=runInNewContext(src+"\nmapPoint");
  for (const [game,x,z] of [["ETS2",-40169,-10685],["ETS2",31817,17362],["ATS",-85672,7870]]) {
    const point=project({game,x,z});
    assert.equal(point.x,x);
    assert.equal(point.z,z);
  }
});

for (const [region,places] of [["europe",["London","Budapest","Paris"]],["usa",["Los Angeles","Las Vegas","Phoenix"]]]) {
  test(region+" roads decode, contain both classes and pass near city centres",()=>{
    const atlas=JSON.parse(gunzipSync(readFileSync("public/"+region+".roads")));
    const cities=places.map(name=>atlas.cities.find(c=>c[2]===name));
    assert.ok(cities.every(Boolean));
    const near=new Set(),counts=[0,0];
    for (const [x,z,...groups] of atlas.tiles) {
      for (const [layer,path] of groups.entries()) {
        for (let i=0;i<path.length;) {
          const n=path[i++];
          assert.ok(n>=2 && i+2*n<=path.length);
          counts[layer]++;
          const px=x*atlas.cell+path[i],pz=z*atlas.cell+path[i+1];
          for (const [cx,cz,name] of cities)
            if (Math.abs(cx-px)<1500 && Math.abs(cz-pz)<1500) near.add(name);
          i+=2*n;
        }
      }
    }
    assert.ok(counts.every(n=>n>0));
    assert.ok(counts[0]+counts[1]>=atlas.roadCount+atlas.junctionCount);
    assert.deepEqual(near,new Set(places));
  });
}
