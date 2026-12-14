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
  box.append(node("p","Requires tracker 7.0 or newer. Pairing again turns sharing off. Markers expire within 45 seconds of the last update.","sub"),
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

function trafficMap(container) {
  const root=node("section",undefined,"panel live-map traffic-map");
  const bar=node("div",undefined,"map-bar"),server=node("select"),status=node("span","","sub");
  server.setAttribute("aria-label","TruckersMP server");
  for (const [id,label] of Object.entries({
    "ets2/sim1":"ETS2 · Simulation 1","ets2/sim2":"ETS2 · Simulation 2","ets2/arc":"ETS2 · Arcade",
    "ets2/sgp":"ETS2 · Singapore","ats/us-sim":"ATS · US Simulation","ats/sim":"ATS · Simulation",
    "ats/us-arc":"ATS · US Arcade","promods/pm":"ProMods · Simulation","promods/pm-arc":"ProMods · Arcade"
  })) server.add(new Option(label,id));
  const link=(name,url)=>{
    const a=node("a",name);a.href=url;a.target="_blank";a.rel="noopener noreferrer";return a;
  };
  const mode=node("select");
  mode.setAttribute("aria-label","Traffic display");
  mode.add(new Option("Player dots","dots"));
  mode.add(new Option("City counts","counts"));
  const explanation=node("p","Each dot represents one player in a city. Dots are grouped by count and do not show exact truck positions.","sub");
  mode.onchange=()=>{
    explanation.hidden=mode.value!=="dots";
    if (selected) describe(selected);
    draw();
  };
  bar.append(server,mode,status,link("Exact positions ↗","https://map.truckersmp.com/"));
  if (document.fullscreenEnabled) bar.append(button("Full screen",()=>document.fullscreenElement?document.exitFullscreen():root.requestFullscreen()));
  const layout=node("div",undefined,"map-layout"),stage=node("div",undefined,"map-stage");
  const canvas=node("canvas"),ctx=canvas.getContext("2d"),paint=roadLayer();
  canvas.setAttribute("aria-label","TruckersMP player counts by city. Use the traffic list to focus a city.");
  const tools=node("div",undefined,"map-zoom"),key=node("div",undefined,"map-key");
  for (const text of ["1–9","10–49","50+ players"]) key.append(node("span",text));
  tools.append(button("+",()=>zoom(1.6)),button("−",()=>zoom(1/1.6)),button("Fit",fit));
  stage.append(canvas,tools,key);
  const side=node("div",undefined,"map-side"),search=node("input"),list=node("div",undefined,"map-roster");
  search.type="search";search.placeholder="Search cities & roads";search.setAttribute("aria-label",search.placeholder);
  const detail=node("p","Select a location for details.","sub");
  side.append(search,detail,list);layout.append(stage,side);
  const footer=node("p","","sub"),error=node("p","","remove");
  error.setAttribute("role","status");
  root.append(bar,explanation,error,layout,footer);container.append(root);
  const norm=s=>s.toLowerCase().normalize("NFD").replace(/\p{M}/gu,"").replaceAll("ł","l").replaceAll("ø","o");
  const aliases=new Map(Object.entries({
    Prague:"Praha",Vienna:"Wien",Munich:"München",Hanover:"Hannover",Cologne:"Köln",
    Frankfurt:"Frankfurt am Main",Nuremberg:"Nürnberg",Brussels:"Brussel",Antwerp:"Antwerpen",
    Warsaw:"Warszawa",Copenhagen:"København",Gothenburg:"Göteborg",Geneva:"Genève",Tirana:"Tiranë",
    Milan:"Milano",Rome:"Roma",Turin:"Torino",Venice:"Venezia",Florence:"Firenze",Genoa:"Genova",
    Naples:"Napoli",Lisbon:"Lisboa",Seville:"Sevilla",Bucharest:"București",Sofia:"София",
    Belgrade:"Београд",Athens:"Αθήνα",Skopje:"Скопје","Saint Petersburg":"Санкт-Петербург",
    "Newcastle upon Tyne":"Newcastle",Thessaloniki:"Θεσσαλονίκη",Plovdiv:"Пловдив",Varna:"Варна"
  }).map(([a,b])=>[norm(a),norm(b)]));
  let atlas,rows=[],hits=[],selected,scale,cx,cz,w,h,drag,generation=0,timer;
  function frame(points) {
    if (!points.length) return;
    const xs=points.map(p=>p[0]),zs=points.map(p=>p[1]);
    cx=(Math.min(...xs)+Math.max(...xs))/2;cz=(Math.min(...zs)+Math.max(...zs))/2;
    scale=Math.min(.06,.84*w/(Math.max(...xs)-Math.min(...xs)||1),.76*h/(Math.max(...zs)-Math.min(...zs)||1));
    draw();
  }
  function fit() { selected=null;detail.textContent="Select a location for details.";if (atlas) frame(atlas.cities); }
  function zoom(by,x=w/2,y=h/2) {
    if (!scale) return;
    const next=Math.max(.0008,Math.min(1,scale*by));
    cx+=(x-w/2)*(1/scale-1/next);cz+=(y-h/2)*(1/scale-1/next);scale=next;draw();
  }
  const colour=n=>n>=50?"#ff7169":n>=10?"#ff9b43":"#68e6aa";
  function draw() {
    hits=[];
    ctx.fillStyle="#15191f";ctx.fillRect(0,0,w,h);
    if (!atlas || !scale) return;
    paint(ctx,atlas,cx,cz,w,h,scale);
    ctx.textAlign="center";ctx.textBaseline="middle";ctx.font="bold 12px system-ui";
    for (const row of selected?[selected,...rows]:rows) {
      if (row!==selected && (row.type!=="city" || !row.players)) continue;
      for (const [a,b] of row.points) {
        const x=w/2+(a-cx)*scale,y=h/2+(b-cz)*scale;
        if (x<0||y<0||x>w||y>h) continue;
        const label=row.points.length>1 ? "•" : String(row.players);
        const dots=mode.value==="dots" && row.points.length===1 && row.players>0 && row.players<=5000;
        const dotScale=row===selected?4:Math.min(3.5,1.8+scale*60);
        const radius=dots?Math.min(96,Math.max(7,Math.sqrt(row.players)*dotScale+4)):Math.max(11,ctx.measureText(label).width/2+5);
        if (hits.some(p=>Math.abs(p.x-x)<radius+p.r && Math.abs(p.y-y)<radius+p.r)) continue;
        ctx.fillStyle=dots?"#10151df5":colour(row.players);
        ctx.strokeStyle=row===selected?"white":dots?colour(row.players):"#15191f";ctx.lineWidth=dots?1:2;
        ctx.beginPath();ctx.arc(x,y,radius,0,Math.PI*2);ctx.fill();ctx.stroke();
        if (dots) {
          // A packed count symbol at the city centre, never simulated road positions.
          const spacing=(radius-4)/Math.sqrt(row.players);
          ctx.fillStyle=colour(row.players);
          ctx.beginPath();
          for (let i=0;i<row.players;i++) {
            const angle=i*2.39996323,d=spacing*Math.sqrt(i);
            const px=x+d*Math.cos(angle),py=y+d*Math.sin(angle);
            const size=spacing*(row.players===1 ? .9 : .62);
            ctx.moveTo(px+size,py);ctx.arc(px,py,size,0,Math.PI*2);
          }
          ctx.fill();
        } else {
          ctx.fillStyle="#101319";ctx.fillText(label,x,y);
        }
        hits.push({x,y,row,r:radius});
        if ((scale>.018 || row===selected) && row.points.length===1) {
          const title=dots?row.name+" · "+number(row.players):row.name;
          ctx.strokeStyle="#15191f";ctx.lineWidth=4;ctx.strokeText(title,x,y+radius+11);
          ctx.fillStyle="white";ctx.fillText(title,x,y+radius+11);
        }
      }
    }
  }
  function describe(row) {
    detail.textContent=row.name+" · "+row.players+" players"+(!row.points.length?" · List only, outside mapped coverage":row.points.length>1?" · Route endpoints":"");
    if (mode.value==="dots" && row.points.length!==1 && row.players && row.players<=5000) {
      const chart=node("span",undefined,"traffic-dot-grid");
      chart.setAttribute("aria-hidden","true");
      chart.style.color=colour(row.players);
      for (let i=0;i<row.players;i++) chart.append(node("i"));
      detail.append(chart);
    }
  }
  function select(row) {
    selected=row;
    describe(row);
    frame(row.points);draw();
  }
  function roster() {
    const q=norm(search.value.trim()),scroll=list.scrollTop;
    const matches=rows.filter(r=>norm(r.name).includes(q)||r.points.some(p=>norm(p[2]).includes(q)));
    list.replaceChildren(...matches.map(r=>{
      const b=button(r.name,()=>select(r));
      b.append(node("small",r.type+" · "+r.players+" players"+(r.points.length?"":" · List only"),"sub"));
      return b;
    }));
    if (!matches.length) list.append(node("p","No locations found."));
    list.scrollTop=scroll;
  }
  search.oninput=()=>{list.scrollTop=0;roster();};
  canvas.onwheel=e=>{e.preventDefault();zoom(e.deltaY<0?1.3:1/1.3,e.offsetX,e.offsetY);};
  canvas.onpointerdown=e=>{
    if (!scale) return;
    canvas.setPointerCapture(e.pointerId);drag={x:e.offsetX,y:e.offsetY,cx,cz};
  };
  canvas.onpointermove=e=>{
    if (!drag) return;
    cx=drag.cx+(drag.x-e.offsetX)/scale;cz=drag.cz+(drag.y-e.offsetY)/scale;draw();
  };
  canvas.onpointerup=e=>{
    if (drag && Math.hypot(e.offsetX-drag.x,e.offsetY-drag.y)<5) {
      const hit=hits.find(p=>Math.hypot(p.x-e.offsetX,p.y-e.offsetY)<=p.r+3);
      if (hit) select(hit.row);
    }
    drag=null;
  };
  canvas.onpointercancel=()=>drag=null;
  const observer=new ResizeObserver(resize);
  function resize() {
    const ratio=Math.min(2,devicePixelRatio||1);
    w=stage.clientWidth;h=stage.clientHeight;canvas.width=w*ratio;canvas.height=h*ratio;
    ctx.setTransform(ratio,0,0,ratio,0,0);draw();
  }
  resize();observer.observe(stage);
  async function refreshTraffic(id) {
    if (!root.isConnected) {observer.disconnect();return;}
    if (document.hidden) {
      timer=setTimeout(()=>refreshTraffic(id),5000);
      return;
    }
    try {
      const [roads,snapshot]=await Promise.all([atlas||loadRoads(server.value.startsWith("ats/")?"ATS":"ETS2"),request("traffic/"+server.value)]);
      if (id!==generation || !root.isConnected) return;
      const cities=new Map(roads.cities.map(c=>[norm(c[2]),c]));
      rows=snapshot.locations.map(r=>{
        const names=r.type==="road"?r.name.split(" - "):r.type==="city"?[r.name]:[];
        const points=names.map(n=>cities.get(aliases.get(norm(n))||norm(n)));
        return {...r,points:points.every(Boolean)&&(r.type!=="road"||points.length===2)?points:[]};
      });
      if (!atlas) {atlas=roads;fit();}
      if (selected) {
        selected=rows.find(r=>r.name===selected.name && r.type===selected.type);
        if (selected) describe(selected);
        else detail.textContent="Location no longer reported.";
      }
      status.textContent=number(snapshot.players)+" online · Received "+new Date(snapshot.received).toLocaleTimeString();
      error.textContent="";roster();draw();
    } catch (e) {
      if (id!==generation) return;
      error.textContent=e.message+" "+(atlas?"Showing the last successful update.":"Retrying in one minute.");
      if (!atlas) status.textContent="Offline";
    } finally {
      if (id===generation) timer=setTimeout(()=>refreshTraffic(id),60000);
    }
  }
  server.onchange=()=>{
    clearTimeout(timer);atlas=scale=selected=drag=null;rows=[];search.value="";list.replaceChildren();draw();
    status.textContent="Loading traffic…";error.textContent="";detail.textContent="";
    footer.replaceChildren("City counts refresh every minute. Zoom in for overlapping markers. ",
      server.value.startsWith("ats/")?"Roads cover California, Nevada and Arizona. ":"Base game roads only. ",
      "Traffic by ",link("Krashnz","https://traffic.krashnz.com/")," · ",link("Official TruckersMP map","https://map.truckersmp.com/"));
    void refreshTraffic(++generation);
  };
  server.onchange();
}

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
        paint.strokeStyle="#ffcc33";
        for (const tile of tiles) paint.stroke(tile.paths[layer]);
      }
    }
    ctx.drawImage(buffer,(cache.cx-cx)*scale-pad,(cache.cz-cz)*scale-pad,w,h);
  };
}

let requestedConvoy=null;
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
  for (const text of ["Delivering","Free roaming","Convoy","Signal delayed"])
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
      source.textContent=simulator+" "+atlas.version+" / Game coordinates / All roads shown as explored. "+(simulator==="ATS"?"California, Nevada and Arizona. ":"")+" Modded maps and other versions may differ. Includes single-player.";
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
  const picker=node("select");
  picker.setAttribute("aria-label","Map convoy");
  picker.add(new Option("All fleet",""));
  const summary=node("div",undefined,"map-event");
  const mapError=node("p","","remove");
  mapError.setAttribute("role","alert");
  bar.insertBefore(picker,status);
  root.insertBefore(summary,layout);
  root.insertBefore(mapError,layout);

  let events=[],eventId=requestedConvoy,editing=null,onlyGroup=false,trackGroup=false;
  requestedConvoy=null;
  let schedule=false,serverTime=0,sharing=data.mapSettings.enabled,first=true;
  const event=()=>events.find(e=>e.id===eventId);
  const group=()=>drivers.filter(d=>d.convoy===eventId && eventId && d.game===game.value);
  const normalizeCity=s=>s.trim().toLowerCase().normalize("NFD").replace(/\p{M}/gu,"");
  function pins() {
    if (editing) return editing.points;
    const e=event();
    if (!e || !atlas) return [];
    if (e.points.length) return e.points;
    const cities=[e.origin,e.destination].map(label=>atlas.cities.find(c=>normalizeCity(c[2])===normalizeCity(label)));
    return cities.every(Boolean)?cities.map(c=>c.slice(0,2)):[];
  }
  function framePoints(points) {
    if (!points.length) return;
    const xs=points.map(p=>p[0]),zs=points.map(p=>p[1]);
    const left=Math.min(...xs),right=Math.max(...xs),top=Math.min(...zs),bottom=Math.max(...zs);
    cx=(left+right)/2;
    cz=(top+bottom)/2;
    scale=Math.min(.14,Math.max(1,width-130)/Math.max(1,right-left),Math.max(1,height-150)/Math.max(1,bottom-top));
  }
  function focusPoints(points) {
    follow=null;
    trackGroup=false;
    framePoints(points);
    refreshList();
    draw();
  }
  function drawPins(X,Y) {
    const points=pins();
    if (!points.length) return;
    ctx.save();
    ctx.strokeStyle="#68ceff";
    ctx.lineWidth=2;
    ctx.setLineDash([6,6]);
    ctx.beginPath();
    for (const [x,z] of points) ctx.lineTo(X(x),Y(z));
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.textAlign="center";
    ctx.font="bold 12px system-ui";
    points.forEach(([x,z],i)=>{
      const a=X(x),b=Y(z);
      ctx.beginPath();ctx.arc(a,b,12,0,Math.PI*2);
      ctx.fillStyle=i===0?"#74e3ac":i===points.length-1?"#ffbb6a":"#8edbff";
      ctx.fill();ctx.strokeStyle="#101822";ctx.stroke();
      ctx.fillStyle="#101822";
      ctx.fillText(i===0?"A":i===points.length-1?"B":String(i),a,b+4);
    });
    ctx.restore();
  }
  function chooseConvoy(id) {
    eventId=id;
    editing=null;
    follow=null;
    onlyGroup=trackGroup=false;
    mapError.textContent="";
    if (event()) game.value=event().game;
    if (loading!==game.value) void changeGame();
    else fit();
  }
  picker.onchange=()=>chooseConvoy(Number(picker.value)||null);

  async function convoyAction(action,fields) {
    const e=event();
    mapError.textContent="";
    try {
      await request("convoys",{action,id:e.id,revision:e.revision,...fields});
      if (!root.isConnected || eventId!==e.id) return;
      editing=null;
      await poll(true);
    } catch (error) {mapError.textContent=error.message;}
  }
  function showConvoy() {
    const e=event();
    summary.replaceChildren();
    game.disabled=Boolean(e);
    picker.disabled=!!editing;
    if (!e) return;
    const info=node("div");
    info.append(node("strong",e.origin+" \u2192 "+e.destination),
      node("div",e.server+" \u00b7 Meet "+new Date(e.meeting).toLocaleString()+" \u00b7 Depart "+new Date(e.departure).toLocaleTimeString(),"sub"));
    const actions=node("div",undefined,"actions");
    const help=node("small",undefined,"sub");
    summary.append(info,actions,help);
    const points=pins();
    if (editing) {
      help.textContent="Tap the map to add pins in order. A is the meeting point, B is the last pin. Drag to pan. "+points.length+" / 24 pins.";
      const save=button(points.length?"Save pins":"Remove saved pins",()=>convoyAction("waypoints",{points}),"primary");
      save.disabled=points.length===1 || (!points.length && !e.points.length);
      actions.append(button("Undo",()=>{points.pop();showConvoy();draw();}),
        button("Clear",()=>{points.length=0;showConvoy();draw();}),save,
        button("Cancel",()=>{editing=null;showConvoy();draw();}));
      return;
    }
    const count=group().length;
    if (points.length) {
      actions.append(button("Fit route",()=>focusPoints(points)),button("Meet A",()=>focusPoints([points[0]])));
      if (points.length>2) {
        const jump=node("select");
        jump.setAttribute("aria-label","Jump to checkpoint");
        jump.add(new Option("Checkpoint...",""));
        for (let i=1;i<points.length-1;i++) jump.add(new Option("Checkpoint "+i,i));
        jump.onchange=()=>{if (jump.value) focusPoints([points[Number(jump.value)]]);};
        actions.append(jump);
      }
      actions.append(button("Finish B",()=>focusPoints([points.at(-1)])));
    }
    if (schedule && serverTime<e.meeting && atlas) actions.append(button("Edit pins",()=>{
      editing={revision:e.revision,points:e.points.slice()};
      trackGroup=false;follow=null;refreshList();draw();
    }));
    if (e.live) {
      actions.append(button(onlyGroup?"Show fleet":"Convoy only",()=>{
        onlyGroup=!onlyGroup;refreshList();draw();
      }));
      if (count || trackGroup) actions.append(button(trackGroup?"Stop group follow":"Follow group",()=>{
        trackGroup=!trackGroup;follow=null;refreshList();draw();
      }));
      if (e.mine && e.mine!=="absent" && sharing)
        actions.append(button(e.sharing?"Hide convoy label":"Show my convoy label",()=>convoyAction("mapGroup",{enabled:!e.sharing})));
    }
    const guidance=points.length?(e.points.length?"Saved pins. ":"City centres only. ")+"Dashed lines show stop order, not navigation. ":"No pins yet. ";
    const phase=e.live?count+" sharing in this convoy. "+(e.mine && e.mine!=="absent"?
      sharing?"A blue label identifies you to members for one convoy.":"Enable Live Map sharing to show a convoy label.":"Registration and sharing are separate."):
      "Live labels open 30 minutes before the meeting.";
    help.textContent=guidance+phase+" Labels expire six hours after departure.";
  }
  const visible=()=>onlyGroup?group():drivers.filter(d=>d.game===game.value);
  const age=d=>d.age+performance.now()-received;
  function fit() {
    trackGroup=false;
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
    if (event() && !editing) framePoints(pins());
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
    if (trackGroup) {trackGroup=false;showConvoy();}
    const next=Math.max(.0007,Math.min(1.5,scale*factor));
    if (!follow) {
      cx+=(x-width/2)*(1/scale-1/next);
      cz+=(y-height/2)*(1/scale-1/next);
    }
    scale=next;
    draw();
  }
  function select(d) {
    trackGroup=false;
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
    if (trackGroup) framePoints(group().map(d=>{const p=position(d);return [p.x,p.z];}));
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
    drawPins(X,Y);
    markers=[];
    for (const d of active.sort((a,b)=>Number(a.id===follow)-Number(b.id===follow))) {
      const {x,z}=position(d),a=X(x),b=Y(z);
      markers.push({a,b,d});
      ctx.save();
      ctx.translate(a,b);
      ctx.rotate(-d.heading*Math.PI*2);
      ctx.fillStyle=age(d)>25000?"#aaa":d.convoy?"#55bbff":d.onJob?"#5ee392":"#ff8b38";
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
    showConvoy();
    const active=visible();
    const d=active.find(d=>d.id===follow);
    if (!d) follow=null;
    status.textContent=failed?"Reconnecting...":active.length+" sharing here / "+drivers.length+" total";
    details.replaceChildren();
    if (d) {
      const info=[d.onJob?"Delivering":"Free roaming"];
      if (d.convoy) info.unshift(events.find(e=>e.id===d.convoy)?.title);
      if (d.convoy && age(d)<25000) {
        const others=active.filter(o=>o.id!==d.id && o.convoy===d.convoy && age(o)<25000)
          .map(o=>({name:o.name,gap:Math.round(Math.hypot(o.x-d.x,o.z-d.z))}))
          .sort((a,b)=>a.gap-b.gap);
        if (others.length) info.push("Nearest: "+others[0].name+" ("+number(others[0].gap)+" m straight-line gap)");
      }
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
      item.append(node("small",driver.convoy?"Convoy":driver.onJob?"Delivering":"Free roaming","sub"));
      roster.append(item);
    }
    const normalize=s=>s.toLowerCase().normalize("NFD").replace(/\p{M}/gu,"");
    const query=normalize(search.value.trim());
    if (query && atlas) for (const [x,z,name] of atlas.cities) {
      if (!normalize(name).includes(query)) continue;
      const city=button(name,()=>{
        follow=null;
        trackGroup=false;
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
  let sequence=0;
  async function poll(force=false) {
    if ((pending && force!==true) || document.hidden || !root.isConnected) return;
    const seq=++sequence;
    pending=true;
    const start=performance.now();
    try {
      const result=await request("map");
      if (!root.isConnected || seq!==sequence) return;
      const previous=event();
      events=result.events.map(e=>({...e,points:JSON.parse(e.waypoints)}));
      schedule=result.schedule;
      serverTime=result.now;
      sharing=result.enabled;
      if (editing && (!schedule || event()?.revision!==editing.revision || serverTime>=event()?.meeting)) {
        editing=null;
        mapError.textContent="The convoy changed or the meeting started. Editing closed.";
      }
      if (eventId && !event()) {
        eventId=null;onlyGroup=trackGroup=false;
        mapError.textContent="This convoy was cancelled or its map window ended.";
      }
      if (!event()?.live) onlyGroup=trackGroup=false;
      const options=events.map(e=>[e.id,e.game+" / "+e.title+" / "+new Date(e.departure).toLocaleDateString()]);
      const signature=JSON.stringify(options);
      if (picker.dataset.options!==signature) {
        picker.replaceChildren(new Option("All fleet",""));
        for (const [id,label] of options) picker.add(new Option(label,id));
        picker.dataset.options=signature;
      }
      picker.value=eventId?String(eventId):"";
      const old=new Map(drivers.map(d=>[d.id,d]));
      const now=performance.now();
      drivers=result.drivers.map(d=>{
        const to=mapPoint(d),prev=old.get(d.id);
        const from=prev?.game===d.game && Math.hypot(prev.to.x-to.x,prev.to.z-to.z)<5000 ? prev.to : to;
        return {...d,from,to,age:d.age+now-start};
      }).filter(d=>d.age<45000);
      if (event() && (first || previous?.game!==event().game)) chooseConvoy(eventId);
      else if (first && drivers.length) {
        game.value=(drivers.find(d=>d.id===data.user.id)||drivers[0]).game;
        void changeGame();
      }
      first=false;
      received=now;
      failed=false;
    } catch { if (seq===sequence) failed=true; }
    finally {if (seq===sequence) pending=false;}
    if (seq!==sequence || !root.isConnected) return;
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
      if (follow || trackGroup) {follow=null;trackGroup=false;refreshList();}
      cx-=(e.clientX-prev.clientX)/scale;
      cz-=(e.clientY-prev.clientY)/scale;
      draw();
    }
  };
  canvas.onpointerup=e=>{
    pointers.delete(e.pointerId);
    if (tap) {
      const hit=markers.findLast(m=>Math.hypot(e.offsetX-m.a,e.offsetY-m.b)<20);
      if (editing && atlas) {
        if (editing.points.length<24) editing.points.push([Math.round(cx+(e.offsetX-width/2)/scale),Math.round(cz+(e.offsetY-height/2)/scale)]);
        showConvoy();draw();
      } else if (hit) select(hit.d);
    }
    tap=null;
  };
  canvas.onpointercancel=e=>{pointers.delete(e.pointerId);tap=null;};
  canvas.onwheel=e=>{e.preventDefault();zoom(e.deltaY<0?1.25:.8,e.offsetX,e.offsetY);};
  game.onchange=()=>{first=false;void changeGame();};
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
