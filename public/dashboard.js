const glyphs={
  "TruckersMP Map":"M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0 M2 12h20 M12 2q-9 10 0 20 9-10 0-20",
  Overview:"M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z",
  Leaderboard:"M4 20v-8h5v8 M9 20V4h6v16 M15 20V9h5v11 M2 20h20",
  Drivers:"M15 20v-2a5 5 0 0 0-5-5H7a5 5 0 0 0-5 5v2 M12 7a3.5 3.5 0 1 1-7 0 3.5 3.5 0 1 1 7 0 M16 4a3.5 3.5 0 0 1 0 7 M17 14q5 1 5 6",
  "Live Map":"M3 5l6-3 6 3 6-3v17l-6 3-6-3-6 3z M9 2v17 M15 5v17",
  Convoys:"M4 5h16v16H4z M8 3v4 M16 3v4 M4 10h16 M8 14h2 M14 14h2 M8 17h2",
  "Log a job":"M12 5v14 M5 12h14",
  Tracker:"M3 12h4l3-9 4 18 3-9h4",
  Recruitment:"M17 20v-2q0-5-7-5t-7 5v2 M13 7a3.5 3.5 0 1 1-7 0 3.5 3.5 0 1 1 7 0 M19 6v6 M16 9h6",
  "Admin review":"M9 5H5v16h14V5h-4 M9 3h6v4H9z M8 14l3 3 5-6",
  Members:"M12 3l9 4v5q-1 6-9 10-8-4-9-10V7z M8 12l3 3 5-6",
  "Fleet jobs":"M3 17V5h12v12 M15 9h4l3 4v4h-2 M8 17h8 M3 17h1 M8 17a2 2 0 1 1-4 0 2 2 0 1 1 4 0 M20 17a2 2 0 1 1-4 0 2 2 0 1 1 4 0",
  "Privacy & activity":"M5 10h14v11H5z M8 10V7a4 4 0 0 1 8 0v3 M12 14v3",
  Notifications:"M5 10a7 7 0 0 1 14 0v4l2 3H3l2-3z M10 20q2 3 4 0",
  Settings:"M4 7h5 M13 7h7 M4 17h9 M17 17h3 M13 7a2 2 0 1 1-4 0 2 2 0 0 1 4 0 M17 17a2 2 0 1 1-4 0 2 2 0 0 1 4 0",
  "Sign out":"M10 4H4v16h6 M10 12h11 M17 8l4 4-4 4",
  Refresh:"M20 5v5h-5 M4 19v-5h5 M20 10a8 8 0 0 0-15-2 M4 14a8 8 0 0 0 15 2",
  menu:"M3 5h18 M3 12h18 M3 19h18", close:"M5 5l14 14M19 5L5 19",
  route:"M8 6a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0 M21 18a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0 M8 6h9a3 3 0 0 1 0 6H7a3 3 0 0 0 0 6h9",
  points:"M6 4h12v5a6 6 0 1 1-12 0z M6 6H2q0 7 5 7 M18 6h4q0 7-5 7 M12 15v5 M8 21h8"
};
function icon(name) {
  const svg=document.createElementNS("http://www.w3.org/2000/svg","svg");
  svg.setAttribute("class","glyph");
  svg.setAttribute("viewBox","0 0 24 24");
  svg.setAttribute("aria-hidden","true");
  const path=document.createElementNS(svg.namespaceURI,"path");
  path.setAttribute("d",glyphs[name]||glyphs["Admin review"]);
  svg.append(path);
  return svg;
}

const compactNav=matchMedia("(max-width: 930px)");
function setupPortal() {
  const trigger=$("#menu-trigger"),dialog=$("#mobile-nav");
  trigger.append(icon("menu"));
  $("#close-nav").append(icon("close"));
  function restore() {
    $("#rail").prepend($("#nav"));
    trigger.setAttribute("aria-expanded",String(!compactNav.matches && !document.body.classList.contains("narrow")));
  }
  dialog.onclose=restore;
  $("#close-nav").onclick=()=>dialog.close();
  dialog.onclick=e=>{if (e.target===dialog && e.clientX>dialog.getBoundingClientRect().right) dialog.close();};
  compactNav.onchange=()=>{dialog.close();restore();};
  trigger.onclick=()=>{
    if (compactNav.matches) {
      dialog.append($("#nav"));
      dialog.showModal();
      trigger.setAttribute("aria-expanded","true");
    } else {
      document.body.classList.toggle("narrow");
      restore();
    }
  };
  restore();
  for (const [id,label] of [["refresh","Refresh"],["quick-job","Log a job"]]) {
    const control=$("#"+id);
    control.title=label;
    control.replaceChildren(icon(label),node("span",label));
    control.setAttribute("aria-label",label);
  }
  $("#quick-job").onclick=()=>{
    page="Log a job";render();$("#dashboard h1").focus();
  };
}
function addNavigation(nav,link,name) {
  const group={Overview:"Dashboard","Live Map":"Operations","Admin review":"Management","Driver applications":"Management"};
  if (group[name]) nav.append(node("div",group[name],"nav-group"));
  link.title=name;
  link.setAttribute("aria-label",name);
  link.replaceChildren(icon(name),node("span",name));
  nav.append(link);
}
function updatePortal() {
  const dialog=$("#mobile-nav");
  if (dialog.open) {
    dialog.close();
    $("#rail").prepend($("#nav"));
  }
  $("#refresh").hidden=page==="Notifications";
  $("#breadcrumb strong").textContent=page;
  $("#quick-job").hidden=page!=="Overview";
  $("#dashboard").dataset.section=page;
}
function resetPortal() {
  $("#mobile-nav").close();
  $("#rail-user").replaceChildren();
  document.body.classList.remove("narrow");
  $("#menu-trigger").setAttribute("aria-expanded",String(!compactNav.matches));
}
function styleAccount() {
  const account=$("#account");
  const profile=account.firstElementChild;
  const avatar=miniAvatar(data.user.id,data.user.name);
  profile.prepend(avatar);
  profile.setAttribute("aria-label",data.user.name);
  const card=driverLink(data.user.id,data.user.name);
  card.setAttribute("aria-label","My driver profile");
  const details=node("div");
  details.append(node("strong",data.user.name),node("small",data.user.role==="admin"?"Administrator":data.rank));
  card.replaceChildren(card.firstChild,details);
  $("#rail-user").replaceChildren(card);
  for (const [control,label] of [[$("#inbox"),"Notifications"],[$("#settings"),"Settings"],[account.lastElementChild,"Sign out"]]) {
    control.firstChild.remove();
    control.prepend(icon(label),node("span",label,"account-label"));
    control.title=label;
    control.setAttribute("aria-label",label);
  }
}

const avatarQueue=new Set();
let avatarTimer;
const avatarObserver=new IntersectionObserver(entries=>{
  for (const {target,isIntersecting} of entries) if (isIntersecting) {
    avatarObserver.unobserve(target);
    avatarQueue.add(target);
    clearTimeout(avatarTimer);
    avatarTimer=setTimeout(loadAvatars,40);
  }
},{rootMargin:"80px"});
// Rows can disappear before scrolling into view (filtering or paging).
new MutationObserver(records=>{
  for (const record of records) for (const item of record.removedNodes) {
    if (item.nodeType!==1 || item.isConnected) continue;
    if (item.matches(".mini-avatar")) avatarObserver.unobserve(item);
    for (const avatar of item.querySelectorAll(".mini-avatar")) avatarObserver.unobserve(avatar);
  }
}).observe(document.body,{childList:true,subtree:true});

function miniAvatar(id,name) {
  const el=node("span",Array.from(name)[0].toUpperCase(),"mini-avatar");
  el.dataset.driver=id;
  el.setAttribute("aria-hidden","true");
  avatarObserver.observe(el);
  return el;
}
async function loadAvatars() {
  const visible=[...avatarQueue].filter(el=>el.isConnected);
  avatarQueue.clear();
  const ids=[...new Set(visible.map(el=>Number(el.dataset.driver)))];
  while (ids.length && data) {
    try {
      const photos=await request("avatars",{ids:ids.splice(0,25)});
      for (const el of visible) {
        const photo=photos.find(p=>p.uid===Number(el.dataset.driver));
        if (el.isConnected && photo) {
          const image=node("img");image.src=photo.avatar;image.alt="";
          el.replaceChildren(image);
        }
      }
    } catch {return;}
  }
}
function driverLink(id,name,position) {
  const link=profileLink(id,name);
  link.classList.add("driver-link");
  link.prepend(miniAvatar(id,name));
  if (position) link.prepend(node("span",String(position),"place"));
  return link;
}

function overviewMetrics() {
  const me=data.leaderboard.find(driver=>driver.id===data.user.id);
  const stats=node("div",undefined,"stats overview-stats");
  for (const [title,value,unit,weekly,glyph] of [
    ["Total distance",number(me.meters/1000),"km",number(me.weeklyMeters/1000)+" km","route"],
    ["Driver points",number(data.points),"pts",number(Math.ceil(me.weeklyMeters/1000))+" pts","points"],
    ["Approved jobs",number(me.jobs),"",number(me.weeklyJobs)+(me.weeklyJobs===1?" job":" jobs"),"Fleet jobs"]
  ]) {
    const card=metric(title,value,"");
    card.querySelector(".metric").append(node("small",unit));
    card.lastChild.append(node("strong",weekly)," this week");
    const mark=node("div",undefined,"stat-symbol");
    mark.append(icon(glyph));card.prepend(mark);
    stats.append(card);
  }
  return stats;
}
function performancePanels() {
  const grid=node("div",undefined,"insights");
  const rank=panel("Current rank","rank-panel");
  const badge=node("div",undefined,"rank-emblem");
  badge.setAttribute("aria-hidden","true");
  badge.innerHTML='<svg viewBox="0 0 110 112" fill="none"><path fill="#442912" stroke="#ff903d" stroke-width="2" d="M55 3 99 19v39q0 29-44 50Q11 87 11 58V19Z"/><path fill="#231f1e" stroke="#9e5524" d="M55 10 92 24v34q0 24-37 43Q18 82 18 58V24Z"/><path fill="#ffae56" d="m55 19 5 11 12 1-9 9 2 12-10-6-10 6 2-12-9-9 12-1Z"/><path stroke="#ff842d" stroke-width="7" d="m31 53 24 14 24-14M34 69l21 13 21-13"/></svg>';
  rank.append(badge,node("strong",data.rank,"rank-name"));
  if (data.nextRank) {
    const info=node("div",undefined,"rank-line");
    info.append(node("span","Next rank"),node("strong",data.nextRank.name));
    const progress=node("progress");
    progress.max=data.nextRank.points-data.rankStart;
    progress.value=data.points-data.rankStart;
    progress.setAttribute("aria-label","Progress to "+data.nextRank.name);
    rank.append(info,progress,node("small",number(data.nextRank.points-data.points)+" points to go","sub"));
  } else rank.append(node("p",data.assigned?"Rank assigned by staff":"Highest rank achieved","sub"));
  grid.append(distanceChart(),rank);
  return grid;
}
function distanceChart() {
  const box=panel("Driving activity","driving-chart");
  const head=node("div",undefined,"chart-head");
  const range=node("select");
  range.setAttribute("aria-label","Activity period");
  for (const days of [7,14,30]) range.add(new Option("Last "+days+" days",days));
  head.append(box.firstChild,range);
  const caption=node("div",undefined,"chart-caption");
  caption.setAttribute("aria-live","polite");
  const plot=node("div",undefined,"chart-plot");
  const legend=node("div",undefined,"chart-legend");
  legend.append(node("span","Jobs"),node("span","Freeroam"),node("small","Kilometres / UTC"));
  box.append(head,caption,plot,legend);
  function paint() {
    const length=Number(range.value);
    const entries=Array.from({length},(_,i)=>{
      const day=data.today-length+i+1;
      const row=data.daily.find(r=>r.day===day)||{delivery:0,free:0};
      return {...row,total:row.delivery+row.free,date:new Date(day*86400000)};
    });
    const km=meters=>number(meters/1000)+" km";
    const total=entries.reduce((sum,d)=>sum+d.total,0);
    const overview=()=>caption.replaceChildren(node("strong",km(total)),total?" across "+length+" days":" recorded in this period");
    overview();
    const top=Math.max(1000,...entries.map(d=>d.total));
    const axis=node("div",undefined,"chart-axis");
    const ceiling=Math.ceil(top/2000)*2;
    for (const tick of [ceiling,ceiling/2,0]) axis.append(node("span",number(tick)));
    const bars=node("div",undefined,"chart-bars");
    const format=options=>new Intl.DateTimeFormat("en",{...options,timeZone:"UTC"});
    const dates=format({month:"short",day:"numeric"}),days=format({weekday:"short"});
    for (const [i,d] of entries.entries()) {
      const col=node("button",undefined,"chart-day");
      col.type="button";
      const text=dates.format(d.date)+" / "+km(d.delivery)+" jobs / "+km(d.free)+" freeroam";
      col.setAttribute("aria-label",text);
      col.onfocus=col.onmouseenter=col.onclick=()=>{caption.textContent=text;};
      col.onblur=col.onmouseleave=overview;
      const label=length===7?days.format(d.date):i%Math.ceil(length/6)===0?String(d.date.getUTCDate()):"";
      for (const value of [d.free,d.delivery]) {
        const part=node("span");
        part.style.height=value/(ceiling*1000)*100+"%";
        part.hidden=!value;
        col.append(part);
      }
      col.append(node("small",label));
      bars.append(col);
    }
    plot.replaceChildren(axis,bars);
  }
  range.onchange=paint;
  paint();
  return box;
}
