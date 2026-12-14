import test from "node:test";
import assert from "node:assert/strict";
import {traffic} from "../traffic.js";
import {dispatch} from "../api.js";

test("traffic requires a dashboard session and an allowed server",async()=>{
  await assert.rejects(dispatch({route:"GET /api/traffic/ets2/sim1",headers:{},get:async()=>null}),{status:401});
  await assert.rejects(traffic("unknown"),{status:404});
});

test("traffic returns only aggregate fields, busiest first, with a cached result",async()=>{
  let calls=0;
  const send=async(url,options)=>{
    calls++;
    assert.equal(url,"https://traffic.krashnz.com/api/v4/server/ets2/sim1");
    assert.equal(options.headers,undefined);
    assert.equal(options.redirect,"manual");
    return Response.json({server:{game:"ets2",url:"sim1",players:150},traffic:[{locations:[
      {name:"Calais",type:"city",players:12,extra:"unused"},
      {name:"Alpine Route",type:"road",players:40},
      {name:"Missing",type:"city",players:null}
    ]}]});
  };
  const data=await traffic("ets2/sim1",send);
  assert.equal(data.players,150);
  assert.deepEqual(data.locations,[{name:"Alpine Route",type:"road",players:40},{name:"Calais",type:"city",players:12}]);
  assert.equal(await traffic("ets2/sim1",send),data);
  assert.equal(calls,1);
});

test("missing and mismatched feeds cannot show invented totals",async()=>{
  assert.equal(await traffic("ets2/arc",async()=>Response.redirect("https://example.org")),null);
  assert.equal(await traffic("ats/sim",async()=>new Response("",{status:503})),null);
  assert.equal(await traffic("ats/us-sim",async()=>Response.json({server:{game:"ats",url:"sim",players:15}})),null);
});
