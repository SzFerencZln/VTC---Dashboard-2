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

// The tracker and game sector files already use the same X/Z plane.
function mapPoint({x,z}) { return {x,z}; }

async function loadRoads(game) {
  const res=await fetch(game==="ATS"?"/usa.roads":"/europe.roads");
  if (!res.ok) throw Error("Map unavailable");
  const stream=res.body.pipeThrough(new DecompressionStream("gzip"));
  const atlas=await new Response(stream).json();
  const tiles=atlas.tiles.map(([x,z,...groups])=>{
    const left=x*atlas.cell,top=z*atlas.cell;
    let minX=Infinity,minZ=Infinity,maxX=-Infinity,maxZ=-Infinity;
    const paths=groups.map(coords=>{
      const path=new Path2D();
      for (let i=0;i<coords.length;) {
        const count=coords[i++];
        for (let n=0;n<count;n++) {
          const px=left+coords[i++],pz=top+coords[i++];
          minX=Math.min(px,minX);maxX=Math.max(px,maxX);
          minZ=Math.min(pz,minZ);maxZ=Math.max(pz,maxZ);
          if (n===0) path.moveTo(px,pz);
          else path.lineTo(px,pz);
        }
      }
      return path;
    });
    return {minX,minZ,maxX,maxZ,paths};
  });
  return {...atlas,tiles};
}

// Cache a margin around the viewport so following a truck doesn't redraw
// an entire continent for every intermediate animation frame.
function roadLayer() {
  const buffer=node("canvas"),paint=buffer.getContext("2d");
  let cache;
  return function renderRoads(ctx,atlas,cx,cz,width,height,scale) {
    const ratio=ctx.getTransform().a;
    const pad=96;
    const w=width+2*pad,h=height+2*pad;
    if (!cache || cache.atlas!==atlas || cache.scale!==scale || cache.ratio!==ratio ||
        cache.w!==w || cache.h!==h || Math.abs(cx-cache.cx)*scale>pad || Math.abs(cz-cache.cz)*scale>pad) {
      cache={atlas,scale,ratio,cx,cz,w,h};
      buffer.width=Math.ceil(w*ratio);
      buffer.height=Math.ceil(h*ratio);
      const left=cx-w/(2*scale),top=cz-h/(2*scale);
      const tiles=atlas.tiles.filter(t=>t.maxX>=left && t.minX<=left+w/scale &&
        t.maxZ>=top && t.minZ<=top+h/scale);
      paint.setTransform(ratio*scale,0,0,ratio*scale,-left*scale*ratio,-top*scale*ratio);
      paint.lineCap=paint.lineJoin="round";
      for (const layer of [0,1]) {
        paint.lineWidth=(layer?Math.min(11,1.1+scale*12):Math.min(8,.72+scale*9))/scale;
        paint.strokeStyle=layer?"#ffb355":"#a4a9b0";
        for (const tile of tiles) paint.stroke(tile.paths[layer]);
      }
    }
    ctx.drawImage(buffer,(cache.cx-cx)*scale-pad,(cache.cz-cz)*scale-pad,w,h);
  };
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
  canvas.setAttribute("aria-label","In-game fleet positions. Select a driver from the list to follow.");
  const ctx=canvas.getContext("2d");
  const side=node("div",undefined,"map-side");
  const search=node("input");
  search.type="search";
  search.placeholder="Find a driver or city";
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
  const source=node("p","","sub");
  const mapState=node("div",undefined,"map-state");
  mapState.setAttribute("role","status");
  stage.append(mapState);
  root.append(bar,layout,source);
  const paintRoads=roadLayer();
  let atlas,loading;
  async function changeGame() {
    const simulator=game.value;
    if (loading===simulator) return;
    loading=simulator;
    atlas=null;
    mapState.hidden=false;
    mapState.replaceChildren(node("span","Loading "+simulator+" roads..."));
    source.textContent="";
    fit();
    try {
      const result=await loadRoads(simulator);
      if (!root.isConnected || loading!==simulator) return;
      atlas=result;
      if (!follow) fit();
      mapState.hidden=true;
      source.textContent=simulator+" "+atlas.version+" / Game coordinates / Orange highways and grey roads. "+(simulator==="ATS"?"California, Nevada and Arizona. ":"")+" Modded maps and other versions may differ. Includes single-player.";
      draw();
    } catch {
      if (loading!==simulator) return;
      loading=null;
      mapState.replaceChildren(node("span","Could not load roads."),button("Retry",changeGame));
    }
  }
  container.append(root);

  let drivers=[],follow=null,cx,cz,scale,width,height,received=0;
  let markers=[],pending=false,failed=false,frame=0,lastDraw=0;
  const visible=()=>drivers.filter(d=>d.game===game.value);
  const age=d=>d.age+performance.now()-received;
  function fit() {
    const tiles=atlas?.tiles;
    if (tiles?.length) {
      const left=Math.min(...tiles.map(t=>t.minX)),right=Math.max(...tiles.map(t=>t.maxX));
      const top=Math.min(...tiles.map(t=>t.minZ)),bottom=Math.max(...tiles.map(t=>t.maxZ));
      cx=(left+right)/2;
      cz=(top+bottom)/2;
      scale=Math.min((width-36)/(right-left),(height-86)/(bottom-top));
    } else {
      cx=cz=0;
      scale=.002;
    }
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
    const next=Math.max(.0007,Math.min(1.5,scale*factor));
    if (!follow) {
      cx+=(x-width/2)*(1/scale-1/next);
      cz+=(y-height/2)*(1/scale-1/next);
    }
    scale=next;
    draw();
  }
  function select(d) {
    follow=d.id;
    scale=Math.max(.09,scale);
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
    ctx.fillStyle="#171b21";
    ctx.fillRect(0,0,width,height);
    if (!atlas) {markers=[];return;}
    paintRoads(ctx,atlas,cx,cz,width,height,scale);
    ctx.font="600 12px system-ui";
    const labels=[];
    for (const [x,z,name] of atlas.cities) {
      const a=X(x),b=Y(z);
      if (a<0||a>width||b<10||b>height-10) continue;
      const right=a+ctx.measureText(name).width+14;
      if (right>width || labels.some(([l,r,y])=>Math.abs(y-b)<24 && l<right && r>a)) continue;
      labels.push([a,right,b]);
      ctx.strokeStyle="#14161c";ctx.lineWidth=3.5;
      ctx.strokeText(name,a+6,b+4);
      ctx.fillStyle="#f1eee8";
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
    const normalize=s=>s.toLowerCase().normalize("NFD").replace(/\p{M}/gu,"");
    const query=normalize(search.value.trim());
    if (query && atlas) for (const [x,z,name] of atlas.cities) {
      if (!normalize(name).includes(query)) continue;
      const city=button(name,()=>{
        follow=null;
        cx=x;cz=z;scale=Math.min(width,height)/5800;
        refreshList();
        draw();
      });
      city.append(node("small","City","sub"));
      roster.append(city);
    }
    if (!roster.childElementCount) roster.append(node("p",query?"No matches.":"No drivers sharing on "+game.value+".","sub"));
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
      if (!received) void changeGame();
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
  game.onchange=changeGame;
  search.oninput=refreshList;
  const observer=new ResizeObserver(resize);
  observer.observe(stage);
  resize();
  void changeGame();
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
