function mapPreferences() {
  const box=panel("Live Map sharing");
  box.append(node("p","Share your in-game location, direction and job status with approved members while playing ETS2 or ATS, including single-player. No real-world GPS or route history is collected by the map."));
  const fields={};
  for (const [key,label] of [["enabled","Share my live position"],["speed","Show speed"],["cargo","Show current cargo"]]) {
    const row=node("label",undefined,"map-choice");
    const input=fields[key]=node("input");
    input.type="checkbox";
    input.checked=data.mapSettings[key];
    row.append(input,node("span",label));
    box.append(row);
  }
  function toggle() {
    fields.speed.disabled=fields.cargo.disabled=!fields.enabled.checked;
  }
  fields.enabled.onchange=toggle;
  toggle();
  const status=node("p","","sub");
  status.setAttribute("role","status");
  box.append(node("p","Requires tracker 7.0. Pairing again turns sharing off. Markers expire within 45 seconds of the last update.","sub"),
    button("Save map settings",async()=>{
      const saved=await request("map-settings",Object.fromEntries(Object.entries(fields).map(([k,v])=>[k,v.checked])));
      if (!box.isConnected) return;
      data.mapSettings=saved;
      for (const key of Object.keys(fields)) fields[key].checked=saved[key];
      toggle();
      status.textContent=saved.enabled?"Sharing enabled. Allow up to 30 seconds for the tracker to connect.":"Sharing is off.";
    },"primary"),status);
  return box;
}

function mapPoint(d) {
  let {x,z}=d;
  // UK content uses a different game scale. Approximate the boundary near Calais.
  const col=Math.floor(x/4000),row=Math.floor(z/4000);
  if (d.game==="ETS2" && col<=-8 && row<=-2 && row>=-14 && (col!==-8 || row!==-2)) {
    x=(x-32210)*.75+16660;
    z=(z-6900)*.75+4150;
  }
  return {x,z};
}

function liveMap(container) {
  const root=node("section",undefined,"panel live-map");
  const bar=node("div",undefined,"actions map-bar");
  const game=node("select");
  game.setAttribute("aria-label","Simulator");
  for (const id of ["ETS2","ATS"]) game.add(new Option(id,id));
  const status=node("span",undefined,"sub");
  const layout=node("div",undefined,"map-layout");
  const stage=node("div",undefined,"map-stage");
  const canvas=node("canvas");
  canvas.setAttribute("aria-label","Approximate fleet positions. Select a driver from the list to follow.");
  const ctx=canvas.getContext("2d");
  const side=node("div",undefined,"map-side");
  const search=node("input");
  search.type="search";
  search.placeholder="Find a driver";
  search.setAttribute("aria-label",search.placeholder);
  const roster=node("div",undefined,"map-roster");
  const details=node("div",undefined,"map-details");
  const tools=node("div",undefined,"map-zoom");
  tools.append(button("+",()=>zoom(1.5)),button("-",()=>zoom(1/1.5)),button("Fit",fit));
  const legend=node("div",undefined,"map-key");
  for (const text of ["Delivering","Free roaming","Signal delayed"])
    legend.append(node("span",text));
  stage.append(canvas,tools,legend);
  side.append(search,details,roster);
  layout.append(stage,side);
  bar.append(game,status,button(data.mapSettings.enabled?"Sharing on":"Sharing off",()=>{
    if (document.fullscreenElement===root) document.exitFullscreen();
    settingsSection="map";
    page="Settings";
    render();
  }));
  if (root.requestFullscreen && document.fullscreenEnabled)
    bar.append(button("Full screen",()=>document.fullscreenElement?document.exitFullscreen():root.requestFullscreen()));
  root.append(bar,layout,node("p","Approximate geography by Natural Earth. Game roads and modded maps may differ. Updates every 10 seconds. Includes single-player.","sub"));
  container.append(root);

  let drivers=[],follow=null,cx,cz,scale,width,height,received=0;
  let markers=[],pending=false,failed=false,frame=0,lastDraw=0;
  const visible=()=>drivers.filter(d=>d.game===game.value);
  const age=d=>d.age+performance.now()-received;
  function fit() {
    const us=game.value==="ATS";
    cx=us?-24000:12000;
    cz=us?0:-8000;
    scale=Math.min(width/(us?295000:200000),height/(us?165000:210000));
    follow=null;
    refreshList();
    draw();
  }
  function resize() {
    const ratio=Math.min(2,devicePixelRatio||1);
    width=stage.clientWidth;
    height=stage.clientHeight;
    canvas.width=width*ratio;
    canvas.height=height*ratio;
    ctx.setTransform(ratio,0,0,ratio,0,0);
    if (!scale) fit(); else draw();
  }
  function zoom(factor,x=width/2,y=height/2) {
    const next=Math.max(.0007,Math.min(.2,scale*factor));
    if (!follow) {
      cx+=(x-width/2)*(1/scale-1/next);
      cz+=(y-height/2)*(1/scale-1/next);
    }
    scale=next;
    draw();
  }
  function select(d) {
    follow=d.id;
    scale=Math.max(.012,scale);
    refreshList();
    draw();
  }
  function position(d) {
    const t=matchMedia("(prefers-reduced-motion: reduce)").matches?1:Math.min(1,(performance.now()-received)/1500);
    return {x:d.from.x+(d.to.x-d.from.x)*t,z:d.from.z+(d.to.z-d.from.z)*t};
  }
  function draw() {
    if (!root.isConnected || !scale) return;
    const active=visible();
    const target=active.find(d=>d.id===follow);
    if (target) ({x:cx,z:cz}=position(target));
    const X=x=>width/2+(x-cx)*scale,Y=z=>height/2+(z-cz)*scale;
    const atlas=fleetAtlas[game.value];
    ctx.fillStyle="#101d26";
    ctx.fillRect(0,0,width,height);
    ctx.strokeStyle="#596262";
    ctx.lineWidth=1;
    for (const group of [atlas.land,atlas.lines]) {
      for (const path of group) {
        ctx.beginPath();
        for (const [x,z] of path) ctx.lineTo(X(x),Y(z));
        if (group===atlas.land) {
          ctx.closePath();
          ctx.fillStyle="#293637";
          ctx.fill();
        }
        ctx.stroke();
      }
    }
    ctx.font="12px system-ui";
    const labels=[];
    for (const [x,z,name] of atlas.cities) {
      const a=X(x),b=Y(z);
      if (a<0||a>width||b<10||b>height-10) continue;
      const right=a+ctx.measureText(name).width+14;
      if (right>width || labels.some(([l,r,y])=>Math.abs(y-b)<24 && l<right && r>a)) continue;
      labels.push([a,right,b]);
      ctx.fillStyle="#a9bfbd";
      ctx.fillRect(a-1,b-1,3,3);
      ctx.fillText(name,a+6,b+4);
    }
    markers=[];
    for (const d of active.sort((a,b)=>Number(a.id===follow)-Number(b.id===follow))) {
      const {x,z}=position(d),a=X(x),b=Y(z);
      markers.push({a,b,d});
      ctx.save();
      ctx.translate(a,b);
      ctx.rotate(-d.heading*Math.PI*2);
      ctx.fillStyle=age(d)>25000?"#aaa":d.onJob?"#5ee392":"#ff8b38";
      ctx.strokeStyle=d.id===follow?"white":"#141211";
      ctx.lineWidth=2;
      ctx.beginPath();
      ctx.moveTo(0,-14);ctx.lineTo(10,11);ctx.lineTo(0,7);ctx.lineTo(-10,11);ctx.closePath();
      ctx.fill();ctx.stroke();ctx.restore();
      ctx.font="bold 13px system-ui";
      ctx.strokeStyle="#171616";ctx.lineWidth=4;
      ctx.strokeText(d.name,a+15,b+5);
      ctx.fillStyle="#fff";ctx.fillText(d.name,a+15,b+5);
    }
    if (!frame && active.some(d=>d.to.x!==d.from.x || d.to.z!==d.from.z) && performance.now()-received<1500 && !matchMedia("(prefers-reduced-motion: reduce)").matches)
      frame=requestAnimationFrame(()=>{frame=0;draw();});
    lastDraw=performance.now();
  }
  function refreshList() {
    const active=visible();
    const d=active.find(d=>d.id===follow);
    if (!d) follow=null;
    status.textContent=failed?"Reconnecting...":active.length+" sharing here / "+drivers.length+" total";
    details.replaceChildren();
    if (d) {
      const info=[d.onJob?"Delivering":"Free roaming"];
      if (d.speed!=null) info.push(d.speed+" km/h");
      if (d.cargo) info.push(d.cargo);
      details.append(node("strong",d.name),node("p",info.join(" / ")),node("small","","sub"),
        button("Stop following",()=>{follow=null;refreshList();draw();}));
    }
    roster.replaceChildren();
    for (const driver of active) {
      if (!driver.name.toLowerCase().includes(search.value.trim().toLowerCase())) continue;
      const item=button(driver.name,()=>select(driver));
      item.setAttribute("aria-pressed",String(follow===driver.id));
      item.append(node("small",driver.onJob?"Delivering":"Free roaming","sub"));
      roster.append(item);
    }
    if (!roster.childElementCount) roster.append(node("p",active.length?"No matching drivers.":"No drivers sharing on "+game.value+".","sub"));
    timeLabel();
  }
  function timeLabel() {
    const d=drivers.find(d=>d.id===follow);
    if (d) details.querySelector("small").textContent="Updated "+Math.floor(age(d)/1000)+"s ago";
  }
  async function poll() {
    if (pending || document.hidden || !root.isConnected) return;
    pending=true;
    const start=performance.now();
    try {
      const result=await request("map");
      if (!root.isConnected) return;
      const old=new Map(drivers.map(d=>[d.id,d]));
      const now=performance.now();
      drivers=result.drivers.map(d=>{
        const to=mapPoint(d),prev=old.get(d.id);
        const from=prev?.game===d.game && Math.hypot(prev.to.x-to.x,prev.to.z-to.z)<5000 ? prev.to : to;
        return {...d,from,to,age:d.age+now-start};
      }).filter(d=>d.age<45000);
      if (!received && drivers.length) game.value=(drivers.find(d=>d.id===data.user.id)||drivers[0]).game;
      if (!received) fit();
      received=now;
      failed=false;
    } catch { failed=true; }
    finally {pending=false;}
    refreshList();draw();
  }
  const pointers=new Map();
  let tap=null;
  canvas.onpointerdown=e=>{
    canvas.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId,e);
    tap=pointers.size===1?e:null;
  };
  canvas.onpointermove=e=>{
    const prev=pointers.get(e.pointerId);
    if (!prev) return;
    if (tap && Math.hypot(e.clientX-tap.clientX,e.clientY-tap.clientY)<4) return;
    tap=null;
    const other=[...pointers.values()].find(p=>p.pointerId!==e.pointerId);
    pointers.set(e.pointerId,e);
    if (other) {
      const dist=p=>Math.hypot(other.clientX-p.clientX,other.clientY-p.clientY);
      zoom(dist(e)/Math.max(1,dist(prev)),e.offsetX,e.offsetY);
    } else {
      if (follow) {follow=null;refreshList();}
      cx-=(e.clientX-prev.clientX)/scale;
      cz-=(e.clientY-prev.clientY)/scale;
      draw();
    }
  };
  canvas.onpointerup=e=>{
    pointers.delete(e.pointerId);
    if (tap) {
      const hit=markers.findLast(m=>Math.hypot(e.offsetX-m.a,e.offsetY-m.b)<20);
      if (hit) select(hit.d);
    }
    tap=null;
  };
  canvas.onpointercancel=e=>{pointers.delete(e.pointerId);tap=null;};
  canvas.onwheel=e=>{e.preventDefault();zoom(e.deltaY<0?1.25:.8,e.offsetX,e.offsetY);};
  game.onchange=fit;
  search.oninput=refreshList;
  const observer=new ResizeObserver(resize);
  observer.observe(stage);
  resize();
  void poll();
  const timer=setInterval(()=>{
    if (!root.isConnected) {
      clearInterval(timer);observer.disconnect();document.removeEventListener("visibilitychange",poll);return;
    }
    const current=drivers.filter(d=>age(d)<45000);
    if (current.length!==drivers.length) {drivers=current;refreshList();draw();}
    else if (drivers.length && performance.now()-lastDraw>2000) draw();
    timeLabel();
  },1000);
  const updates=setInterval(()=>{if (!root.isConnected) clearInterval(updates);else void poll();},10000);
  document.addEventListener("visibilitychange",poll);
}
