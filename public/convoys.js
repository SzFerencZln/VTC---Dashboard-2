function convoyCalendar(container) {
  const root = node("div","Loading convoys…","convoys");
  container.append(root);
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const date = value => new Date(value).toLocaleDateString(undefined,{weekday:"short",day:"numeric",month:"short",year:"numeric"});
  const time = value => new Date(value).toLocaleTimeString(undefined,{hour:"2-digit",minute:"2-digit"});
  const local = value => {
    const d = new Date(value);
    return new Date(d.getTime()-d.getTimezoneOffset()*60000).toISOString().slice(0,16);
  };
  const day = value => local(value).slice(0,10);
  const call = (action, event, fields={}) => request("convoys",{
    action,id:event?.id,revision:event?.revision,...fields
  });
  let state, selected="", view="Upcoming", month=new Date(), version=0;
  month = new Date(month.getFullYear(),month.getMonth(),1);
  const status = {registered:"Registered",present:"Attended",absent:"Absent"};

  async function load() {
    const current = ++version;
    const result = await call("list");
    if (!root.isConnected || version!==current) return;
    state = result;
    draw();
    clearTimeout(deadlineTimer);
    const times = state.events.filter(e=>!e.cancelled).flatMap(e=>[e.meeting,e.departure]).filter(t=>t>state.now);
    if (times.length) deadlineTimer = setTimeout(()=>{
      if (root.isConnected) void load().catch(error=>notice(error.message));
    },Math.min(2147483647,Math.min(...times)-state.now+250));
  }
  function draw() {
    const {events,now,schedule} = state;
    const active = events.filter(e=>!e.cancelled);
    const upcoming = active.filter(e=>e.departure>now);
    const history = active.filter(e=>e.departure<=now);
    const attended = history.filter(e=>e.mine==="present").length;
    const marked = attended + history.filter(e=>e.mine==="absent").length;
    const stats = node("div",undefined,"stats");
    stats.append(metric("Upcoming convoys",upcoming.length,"Fleet schedule"),
      metric("My registrations",upcoming.filter(e=>e.mine).length,"Upcoming departures"),
      metric("My attendance",attended+" / "+marked,marked ? Math.round(attended/marked*100)+"% of marked past registrations" : "No results marked yet"));
    const toolbar = node("div",undefined,"titlebar");
    toolbar.append(node("h2","Convoys & events"));
    if (schedule) toolbar.append(button("Create convoy",()=>editor(),"primary"));
    const grid = node("div",undefined,"convoy-grid");
    const agenda = node("div",undefined,"convoy-agenda");
    grid.append(calendar(),agenda);
    root.replaceChildren(toolbar,stats,grid);
    const tabs = node("div",undefined,"actions");
    const groups = {Upcoming:upcoming,"My events":active.filter(e=>e.mine),Past:history.reverse(),
      Cancelled:events.filter(e=>e.cancelled).reverse()};
    for (const label of Object.keys(groups)) {
      const current = !selected && label===view;
      const toggle = button(label,()=>{
        view=label;
        selected="";
        draw();
      },current ? "primary" : "");
      toggle.setAttribute("aria-pressed",String(current));
      tabs.append(toggle);
    }
    agenda.append(tabs);
    if (selected) {
      const filter = node("div",undefined,"titlebar");
      filter.append(node("strong",date(selected+"T12:00")),button("Clear date",()=>{selected=""; draw();}));
      agenda.append(filter);
    }
    const visible = selected ? events.filter(e=>day(e.departure)===selected) : groups[view];
    if (!visible.length) {
      const empty = panel(selected ? "No departures on this date" : {
        Upcoming:"No upcoming convoys",Past:"No past convoys","My events":"No registrations yet",Cancelled:"No cancelled convoys"
      }[view]);
      empty.append(node("p",selected ? "Pick another day or clear the date to see the schedule." :
        view==="Upcoming" && schedule ? "Create a convoy to publish a route and open registration." :
        view==="My events" ? "Join an upcoming convoy to see it here." : "Events will appear here as the schedule changes."));
      agenda.append(empty);
    }
    for (const event of visible) agenda.append(card(event));
  }

  function calendar() {
    const box = node("section",undefined,"panel convoy-calendar");
    const bar = node("div",undefined,"titlebar");
    function move(delta) {
      const control = button(delta<0?"‹":"›",()=>{
        month=new Date(month.getFullYear(),month.getMonth()+delta,1);
        selected="";
        draw();
      });
      control.setAttribute("aria-label",delta<0?"Previous month":"Next month");
      return control;
    }
    bar.append(move(-1),node("strong",month.toLocaleDateString(undefined,{month:"long",year:"numeric"})),move(1));
    const dates = node("div",undefined,"convoy-days");
    for (const label of ["Mo","Tu","We","Th","Fr","Sa","Su"]) dates.append(node("small",label));
    for (let i=0;i<(month.getDay()+6)%7;i++) dates.append(node("span"));
    const counts = new Map();
    for (const e of state.events) {
      const key = day(e.departure);
      if (!e.cancelled) counts.set(key,(counts.get(key)||0)+1);
    }
    for (let d=1;d<=new Date(month.getFullYear(),month.getMonth()+1,0).getDate();d++) {
      const value = new Date(month.getFullYear(),month.getMonth(),d,12);
      const key = day(value);
      const count = counts.get(key)||0;
      const control = button(String(d),()=>{
        selected = selected===key ? "" : key;
        draw();
        root.querySelector(".convoy-agenda").scrollIntoView({block:"nearest"});
      },count ? "has-convoy" : "");
      control.setAttribute("aria-label",date(value)+" · "+count+" departures");
      control.setAttribute("aria-pressed",String(selected===key));
      if (key===day(state.now)) control.setAttribute("aria-current","date");
      dates.append(control);
    }
    box.append(bar,dates,node("p","●  Convoy departure","convoy-key"),node("small","Times shown in "+zone,"sub"));
    return box;
  }

  function card(event) {
    const {now,schedule,control} = state;
    const past = event.departure<=now;
    const box = panel(event.title,"convoy-card");
    const phase = event.cancelled ? "Cancelled" : past ? "Departed" : now>=event.meeting ? "Meeting now" : event.game;
    box.prepend(node("span",phase+" · "+date(event.departure),"overline"));
    box.append(node("strong",event.origin+" → "+event.destination),
      node("p",(phase===event.game ? "" : event.game+" · ")+event.server,"sub"));
    const times = node("div",undefined,"convoy-times");
    for (const [label,value] of [["Meet",event.meeting],["Depart",event.departure]]) {
      const group = node("div");
      group.append(node("small",label,"sub"),node("strong",time(value)));
      if (day(value)!==day(event.departure)) group.append(node("small",date(value)));
      times.append(group);
    }
    box.append(times);
    if (event.notes) box.append(node("p",event.notes,"convoy-notes"));
    const totals = [event.registrations+" registered"];
    if (!event.cancelled && now>=event.meeting) totals.push(event.attended+" present");
    if (!event.cancelled && past) totals.push(event.absent+" absent",(event.registrations-event.attended-event.absent)+" unmarked");
    box.append(node("p",totals.join(" · "),"sub"));
    if (event.mine && !event.cancelled)
      box.append(node("p",past && event.mine==="registered" ? "Attendance not yet marked" : status[event.mine],"overline"));
    const actions = node("div",undefined,"actions");
    if (!event.cancelled && event.departure>state.mapCutoff)
      actions.append(button("View on map",()=>{
        requestedConvoy=event.id;
        page="Live Map";
        render();
        $("#dashboard h1").focus();
      }));
    if (!event.cancelled && !past) {
      if (!event.mine || event.mine==="registered") actions.append(button(event.mine?"Leave convoy":"Join convoy",async()=>{
        await call(event.mine?"leave":"join",event);
        await load();
      },event.mine?"":"primary"));
      if (schedule && now<event.meeting) actions.append(button("Edit",()=>editor(event)));
      if (schedule) actions.append(button("Cancel convoy",async()=>{
        if (!confirm("Cancel "+event.title+" for everyone? This cannot be undone.")) return;
        await call("cancel",event);
        await load();
        notice("Convoy cancelled.");
      },"remove"));
    }
    if (!event.cancelled && (control || schedule))
      actions.append(button(control && now>=event.meeting ? "Attendance":"Roster",()=>roster(event)));
    if (actions.childElementCount) box.append(actions);
    return box;
  }

  function modal(title) {
    const dialog = node("dialog",undefined,"application-dialog convoy-dialog");
    dialog.setAttribute("aria-label",title);
    const bar = node("div",undefined,"titlebar");
    bar.append(node("h2",title),button("Close",()=>dialog.close()));
    dialog.append(bar);
    document.body.append(dialog);
    dialog.onclose = ()=>dialog.remove();
    return dialog;
  }
  function editor(event) {
    const dialog = modal(event?"Edit convoy":"Create convoy");
    const form = node("form");
    const game = node("label","Game");
    const select = node("select");
    select.name = "game";
    for (const option of ["ETS2","ATS"]) select.add(new Option(option,option));
    game.append(select);
    const fields = node("div",undefined,"fields");
    fields.append(game,inputField("Server","server"),inputField("Meeting point","origin"),
      inputField("Destination","destination"),inputField("Meeting time","meeting","datetime-local"),
      inputField("Departure time","departure","datetime-local"));
    const save = node("button",event?"Save changes":"Publish convoy","primary");
    const error = node("div","","remove");
    error.setAttribute("role","alert");
    form.append(inputField("Convoy name","title"),node("small","Enter dates and times in "+zone+".","sub"),fields,
      inputField("Instructions (optional)","notes","textarea"),error,save);
    form.elements.notes.required=false;
    for (const [key,max] of Object.entries({title:90,server:80,origin:120,destination:120,notes:1500}))
      form.elements[key].maxLength=max;
    if (event?.waypoints && event.waypoints!=="[]") form.append(node("p","Changing the game, meeting point or destination clears the saved pins.","sub"));
    if (event) for (const key of ["title","game","server","origin","destination","notes","meeting","departure"])
      form.elements[key].value = ["meeting","departure"].includes(key) ? local(event[key]) : event[key];
    form.onsubmit = async e=>{
      e.preventDefault();
      const values = Object.fromEntries(new FormData(form));
      for (const key of ["meeting","departure"]) {
        const value = new Date(values[key]);
        if (local(value)!==values[key]) {
          error.textContent="That local time does not exist. Check the daylight saving change.";
          return;
        }
        values[key]=value.getTime();
      }
      save.disabled=true;
      try {
        await call(event?"edit":"create",event,values);
        dialog.close();
        month=new Date(values.departure);
        month=new Date(month.getFullYear(),month.getMonth(),1);
        selected=day(values.departure);
        await load();
      } catch (err) {
        if (dialog.open) error.textContent=err.message;
        else notice(err.message);
      } finally { save.disabled=false; }
    };
    dialog.append(form);
    dialog.showModal();
  }

  async function roster(event) {
    const {drivers} = await call("roster",event);
    if (!root.isConnected) return;
    const dialog = modal(event.title);
    const error = node("p","","remove");
    error.setAttribute("role","alert");
    dialog.append(node("p",drivers.length+" registered · "+event.game),error);
    const mark = state.control && state.now>=event.meeting;
    if (state.control && !mark) dialog.append(node("p","Check-in opens at meeting time."));
    if (mark && state.now<event.departure) dialog.append(node("p","Absences can be marked after departure."));
    for (const driver of drivers) {
      const row = node("div",undefined,"row");
      row.append(node("strong",driver.name));
      if (mark && (data.user.role==="admin" || driver.uid!==data.user.id)) {
        const select = node("select");
        select.setAttribute("aria-label","Attendance for "+driver.name);
        for (const key of Object.keys(status)) {
          if (key==="absent" && state.now<event.departure) continue;
          select.add(new Option(key==="registered"?"Unmarked":status[key],key));
        }
        select.value=driver.attendance;
        select.onchange=async()=>{
          select.disabled=true;
          error.textContent="";
          try {
            await call("attendance",event,{uid:driver.uid,status:select.value,previous:driver.attendance});
            driver.attendance=select.value;
            await load();
          } catch (err) {
            select.value=driver.attendance;
            error.textContent=err.message;
          } finally { select.disabled=false; }
        };
        row.append(select);
      } else row.append(node("span",status[driver.attendance],"sub"));
      dialog.append(row);
    }
    dialog.showModal();
  }
  void load().catch(error=>{root.textContent=error.message;});
}
