let selectedDriver = null;

function profileLink(id, label) {
  const control = button(label,()=>{
    selectedDriver = id;
    page = "Drivers";
    render();
    $("#dashboard h1").focus();
  },"profile-link");
  control.title = "View driver profile";
  return control;
}

function driverDirectory(container) {
  const drivers = [...data.leaderboard].sort((a,b)=>a.name.localeCompare(b.name));
  const root = node("div",undefined,"driver-directory");
  const menu = panel("Fleet directory","driver-menu");
  const search = node("input");
  search.type = "search";
  search.placeholder = "Find a driver";
  search.setAttribute("aria-label","Find a driver");
  const list = node("div",undefined,"driver-options");
  const sheet = node("div",undefined,"driver-sheet");
  sheet.setAttribute("aria-live","polite");
  menu.append(search,button("My profile",()=>open(data.user.id),"profile-self"),list);
  root.append(menu,sheet);
  container.append(root);
  function filter() {
    const query = search.value.trim().toLowerCase();
    list.replaceChildren();
    for (const driver of drivers) {
      if (!driver.name.toLowerCase().includes(query)) continue;
      const option = button(driver.name,()=>open(driver.id));
      option.prepend(miniAvatar(driver.id,driver.name));
      option.setAttribute("aria-pressed",String(driver.id===selectedDriver));
      list.append(option);
    }
    if (!list.childElementCount) list.append(node("p","No matching drivers."));
  }
  search.oninput=filter;
  let version=0;
  async function open(id,scroll=true) {
    const current=++version;
    selectedDriver=id;
    filter();
    sheet.replaceChildren(node("p","Loading profile…"));
    if (scroll && matchMedia("(max-width: 760px)").matches) sheet.scrollIntoView({block:"start"});
    try {
      const profile = await request("profile",{action:"view",id});
      if (current===version && root.isConnected) show(profile);
    } catch (error) {
      if (current===version) sheet.replaceChildren(node("p",error.message));
    }
  }
  function show(profile) {
    const driver = drivers.find(d=>d.id===selectedDriver);
    const card = node("section",undefined,"panel driver-card");
    const header = node("div",undefined,"driver-heading");
    const identity = node("div");
    identity.append(node("span",driver.rank,"overline"),node("h2",profile.name));
    const roles = {HR:"Human Resources",CC:"Convoy Control",ET:"Event Team"};
    for (const role of profile.teams?.split(",") || []) identity.append(node("span",roles[role],"tag"));
    header.append(driverAvatar(profile),identity);
    if (driver.id===data.user.id) header.append(button("Edit profile",()=>edit(profile),"primary"));
    card.append(header);
    if (profile.bio) card.append(node("p",profile.bio,"driver-bio"));
    else if (driver.id===data.user.id) card.append(node("p","Add a photo and introduction so your fellow drivers can get to know you."));
    const days = Math.max(0,Math.floor((Date.now()-profile.since)/86400000));
    const duration = days ? number(days)+(days===1?" day":" days") : "less than one day";
    const since = new Date(profile.since).toLocaleDateString(undefined,{dateStyle:"medium"});
    const membership = profile.exact_date ? "Joined "+since+" · "+duration :
      (days ? "Member for at least "+duration : "Membership tracked since "+since+" · Exact join date unavailable");
    const meta = node("div",undefined,"driver-meta");
    meta.append(node("span",membership,"sub"));
    if (profile.truckersmp) {
      const link = node("a","TruckersMP profile ↗");
      link.href=profile.truckersmp;
      link.target="_blank";
      link.rel="noopener noreferrer";
      link.title="Driver-provided link";
      meta.append(link);
    }
    card.append(meta);
    const stats = panel("Driving statistics");
    const table = node("table");
    const headings = node("tr");
    for (const text of ["Activity","This week","All time"]) headings.append(node("th",text));
    table.append(headings);
    const km = meters => number(meters/1000)+" km";
    for (const [label,weekly,total] of [
      ["Points",number(Math.floor(driver.weeklyMeters/1000)),number(driver.points)],
      ["Deliveries",number(driver.weeklyJobs),number(driver.jobs)],
      ["On jobs",km(driver.weeklyMeters-driver.weeklyExtraMeters),km(driver.meters-driver.extraMeters)],
      ["Freeroam",km(driver.weeklyExtraMeters),km(driver.extraMeters)],
      ["Total",km(driver.weeklyMeters),km(driver.meters)]
    ]) {
      const row = node("tr");
      row.append(node("th",label),node("td",weekly),node("td",total));
      table.append(row);
    }
    stats.append(table,node("p","Longest delivery: "+(profile.longest ? km(profile.longest) : "None yet")+" · Week starts Monday UTC","sub"));
    const badges = panel("Achievements");
    const grid = node("div",undefined,"badge-grid");
    let earned=0;
    for (const [icon,title,goal,done] of [
      ["01","First delivery","Complete a job",driver.jobs>=1],
      ["10","Regular hauler","Complete 10 jobs",driver.jobs>=10],
      ["50","Fleet veteran","Complete 50 jobs",driver.jobs>=50],
      ["1K","Long haul","1,000 km in one delivery",profile.longest>=1000000],
      ["5K","Explorer","5,000 km of freeroam",driver.extraMeters>=5000000],
      ["10K","Road legend","Earn 10,000 points",driver.points>=10000]
    ]) {
      const badge = node("div",undefined,"driver-badge"+(done?" earned":""));
      const text = node("div");
      text.append(node("strong",title),node("small",goal,"sub"));
      badge.append(node("span",done?icon:"–"),text);
      badge.title=done?"Earned":"Locked";
      badge.setAttribute("aria-label",title+" · "+badge.title);
      grid.append(badge);
      if (done) earned++;
    }
    badges.append(node("p",earned+" of 6 earned · Based on approved driving records","sub"),grid);
    sheet.replaceChildren(card,stats,badges);
  }
  function edit(profile) {
    const form = node("form",undefined,"panel profile-editor");
    const preview = node("div",undefined,"driver-heading");
    const photo = node("input");
    photo.type="file";
    photo.accept="image/png,image/jpeg,image/webp";
    photo.setAttribute("aria-label","Choose profile picture");
    const bio = inputField("About me","bio","textarea");
    const link = inputField("TruckersMP profile link","truckersmp","url");
    const message = node("p","","remove");
    message.setAttribute("role","alert");
    const save = node("button","Save profile","primary");
    const actions = node("div",undefined,"actions");
    actions.append(save,button("Cancel",()=>show(profile)));
    let avatar=profile.avatar;
    const id=data.user.id;
    function updatePreview() {
      preview.replaceChildren(driverAvatar({...profile,avatar}),photo);
      if (avatar) preview.append(button("Remove photo",()=>{
        avatar="";
        photo.value="";
        updatePreview();
      }));
    }
    updatePreview();
    photo.onchange=async()=>{
      const file=photo.files[0];
      if (!file) return;
      save.disabled=photo.disabled=true;
      message.textContent="";
      try {
        avatar=await profilePicture(file);
        updatePreview();
      } catch(error) {
        photo.value="";
        message.textContent=error.message;
      } finally { save.disabled=photo.disabled=false; }
    };
    form.append(node("h2","Edit profile"),node("p","These optional details are visible to signed-in fleet members. Keep personal contact information private."),
      preview,node("small","JPG, PNG or WebP up to 5 MB. Photos are cropped to a square.","sub"),bio,link,message,actions);
    form.elements.bio.required=form.elements.truckersmp.required=false;
    form.elements.bio.maxLength=400;
    form.elements.bio.placeholder="Introduce yourself in up to 400 characters";
    form.elements.bio.value=profile.bio;
    form.elements.truckersmp.value=profile.truckersmp;
    form.elements.truckersmp.placeholder="https://truckersmp.com/user/123456";
    form.onsubmit=async event=>{
      event.preventDefault();
      if (save.disabled) return;
      save.disabled=true;
      try {
        const updated=await request("profile",{action:"save",id,avatar,bio:form.elements.bio.value,truckersmp:form.elements.truckersmp.value});
        if (form.isConnected) {
          show(updated);
          for (const avatar of document.querySelectorAll('.mini-avatar[data-driver="'+id+'"]')) {
            avatar.replaceWith(miniAvatar(id,updated.name));
          }
        }
      } catch(error) { message.textContent=error.message; }
      finally {save.disabled=false;}
    };
    sheet.replaceChildren(form);
  }
  const initial=drivers.some(d=>d.id===selectedDriver)?selectedDriver:data.user.id;
  void open(initial,false);
}

function driverAvatar(profile) {
  if (!profile.avatar) return node("span",Array.from(profile.name)[0].toUpperCase(),"driver-avatar");
  const image=node("img",undefined,"driver-avatar");
  image.src=profile.avatar;
  image.alt="";
  return image;
}

async function profilePicture(file) {
  if (!["image/jpeg","image/png","image/webp"].includes(file.type) || file.size>5*1024*1024)
    throw new Error("Choose a JPG, PNG or WebP image up to 5 MB.");
  const image=await createImageBitmap(file);
  try {
    const side=Math.min(image.width,image.height);
    const canvas=node("canvas");
    canvas.width=canvas.height=160;
    const ctx=canvas.getContext("2d");
    ctx.fillStyle="#241e19";
    ctx.fillRect(0,0,160,160);
    ctx.drawImage(image,(image.width-side)/2,(image.height-side)/2,side,side,0,0,160,160);
    for (const quality of [.86,.7,.5,.3,.15]) {
      const url=canvas.toDataURL("image/jpeg",quality);
      if (url.length<=13500) return url;
    }
    throw new Error("Choose a less detailed image.");
  } finally {image.close();}
}
