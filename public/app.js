const $ = (selector) => document.querySelector(selector);
function setupCookieNotice() {
  const key = "norrfood.cookieNotice.v1";
  const banner = $("#cookie-notice");
  const confirmButton = $("#cookie-confirm");
  const info = $("#cookie-info");
  let reopened = false;
  function show(visible) {
    banner.hidden = !visible;
    info.setAttribute("aria-expanded", String(visible));
  }
  try {
    show(localStorage.getItem(key) !== "seen");
  } catch {
    show(true);
  }
  info.onclick = () => {
    reopened = true;
    show(true);
    banner.scrollIntoView({ block: "start" });
    confirmButton.focus({ preventScroll: true });
  };
  confirmButton.onclick = () => {
    try {
      localStorage.setItem(key, "seen");
    } catch {
      // Storage may be blocked. Dismiss for this page only.
    }
    show(false);
    if (reopened) info.focus();
  };
}
setupCookieNotice();
setupPortal();
const number = (value) =>
  Math.ceil(value).toLocaleString();
let data,
  page = "Overview",
  mode = "login";
function node(tag, text, cls) {
  const item = document.createElement(tag);
  if (text !== undefined) item.textContent = text;
  if (cls) item.className = cls;
  return item;
}
function button(label, handler, cls) {
  const item = node("button", label, cls);
  item.type = "button";
  item.onclick = () => perform(item, handler);
  return item;
}
function notice(message = "") {
  const area=$("#notice");
  area.textContent=message;
  if (message) {
    const dismiss=node("button");
    dismiss.type="button";
    dismiss.setAttribute("aria-label","Dismiss message");
    dismiss.append(icon("close"));
    dismiss.onclick=()=>notice();
    area.append(dismiss);
  }
}
async function perform(control, action) {
  control.disabled = true;
  notice();
  try {
    await action();
  } catch (error) {
    notice(error.message);
  } finally {
    control.disabled = false;
  }
}
function signupVerification(email) {
  return new Promise((resolve,reject)=>{
    const dialog=node("dialog",undefined,"bot-check"),form=node("form");
    const input=node("input"),submit=node("button","Verify and submit","primary");
    dialog.setAttribute("aria-label","Verify your Gmail address");
    input.autocomplete="one-time-code";
    input.required=true;
    input.pattern="[a-fA-F0-9]{32}";
    input.oninput=()=>{input.value=input.value.trim();};
    const label=node("label","One-time code");
    label.append(input);
    form.append(node("h2","Check your Gmail"),node("p","Paste the code sent to "+email+
      " within 15 minutes. Check spam if needed. Staff approval is still required."),label,submit,
      button("Cancel",()=>dialog.close()));
    form.onsubmit=event=>{
      event.preventDefault();
      dialog.close(input.value.toLowerCase());
    };
    dialog.onclose=()=>{
      dialog.remove();
      if (dialog.returnValue) resolve(dialog.returnValue);
      else reject(new Error("Verification cancelled. No application was submitted."));
    };
    dialog.append(form);
    document.body.append(dialog);
    dialog.showModal();
  });
}
function securityCheck(action) {
  return new Promise((resolve,reject)=>{
    const dialog=node("dialog",undefined,"bot-check"), target=node("div");
    const title=node("h2","Security check");
    dialog.setAttribute("aria-label",title.textContent);
    let widget,script,done=false;
    function finish(token,message) {
      if (done) return;
      done=true;
      clearTimeout(timer);
      if (widget!==undefined) window.turnstile.remove(widget);
      script?.remove();
      dialog.close();
      dialog.remove();
      if (token) resolve(token);
      else reject(new Error(message || "Security check unavailable. Allow challenges.cloudflare.com and retry."));
    }
    const timer=setTimeout(()=>finish(null,"Security check timed out. Please try again."),120000);
    const cancel=()=>finish(null,"Security check cancelled.");
    dialog.oncancel=cancel;
    dialog.append(title,node("p","Please wait while Cloudflare checks your browser."),target,button("Cancel",cancel));
    document.body.append(dialog);
    dialog.showModal();
    function render() {
      if (done) return;
      try {
        widget=window.turnstile.render(target,{
          sitekey:"0x4AAAAAAGvfzCaz22ngD5i2",action,theme:"dark",size:"flexible",
          callback:token=>finish(token),"error-callback":()=>finish(),
          "expired-callback":()=>finish(null,"Security check expired. Please retry.")
        });
      } catch { finish(); }
    }
    if (window.turnstile) render();
    else {
      script=document.createElement("script");
      script.src="https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
      script.onload=render;
      script.onerror=()=>finish();
      document.head.append(script);
    }
  });
}
async function request(path, body) {
  const options =
    body === undefined
      ? {}
      : {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        };
  let response;
  try {
    response = await fetch("/api/" + path, { ...options, cache: "no-store" });
  } catch (error) {
    if (!(error instanceof TypeError)) throw error;
    throw new Error("Cannot reach the dashboard server. Once it is back online, refresh to check the latest job status before retrying.");
  }
  const answer = await response.json();
  if (response.status===428 && body && !body.turnstile &&
      ["login","register","driver-application","reset"].includes(path)) {
    return request(path,{...body,turnstile:await securityCheck(path)});
  }
  if (!response.ok) {
    if (response.status === 401 && data) showAuth();
    const error = new Error(
      answer.error || "Request failed. Please try again.",
    );
    error.status = response.status;
    throw error;
  }
  return answer;
}
function selectMode(value) {
  mode = value;
  const applying = value === "driver-application";
  const registering = value !== "login";
  $("#forgot").hidden = registering;
  $("#forgot").open = false;
  $("#login-factor").hidden = true;
  $("#auth-form").elements.code.disabled = true;
  $("#auth-form").elements.code.value = "";
  $("#terms-field").hidden = !registering;
  const terms = $("#auth-form").elements.termsVersion;
  terms.disabled = !registering;
  terms.checked = false;
  $("#driver-fields").hidden = !applying;
  $("#driver-fields").disabled = !applying;
  $("#apply-tab").setAttribute("aria-pressed", applying);
  $("#identity-label").textContent = registering ? "Public driver name" : "Gmail address or existing username";
  $("#gmail-field").hidden = !registering;
  $("#stay-field").hidden = registering;
  $("#auth-form").elements.stayLoggedIn.disabled = registering;
  $("#auth-form").elements.email.disabled = !registering;
  $("#login-tab").setAttribute("aria-pressed", !registering);
  $("#register-tab").setAttribute("aria-pressed", value === "register");
  $("#auth-heading").textContent = registering
    ? "Join the fleet"
    : "Driver sign-in";
  $("#auth-help").textContent = registering
    ? "Use a Gmail address and create a separate dashboard password. HR or an admin must approve your registration."
    : "Sign in to track deliveries and view your rank.";
  $("#auth-submit").textContent = registering
    ? "Request registration"
    : "Sign in";
  $("#auth-form").elements.password.autocomplete = registering
    ? "new-password"
    : "current-password";
  if (applying) {
    $("#auth-heading").textContent = "Apply to be a driver";
    $("#auth-help").textContent = "New drivers can apply and request an account in one step. Create a dashboard password of at least 8 characters. HR or an admin will review your answers before you can sign in.";
    $("#auth-submit").textContent = "Send driver application";
  }
  notice();
}
let expiryTimer, deadline;
function checkExpiry() {
  clearTimeout(expiryTimer);
  if (!data) return;
  const remaining = deadline - Date.now();
  if (remaining > 0) {
    expiryTimer = setTimeout(checkExpiry, remaining);
  } else {
    showAuth();
    notice("Your session expired. Please sign in again.");
  }
}
document.addEventListener("visibilitychange", checkExpiry);
window.addEventListener("pageshow", checkExpiry);
function showAuth() {
  resetPortal();
  selectedDriver = null;
  requestedConvoy = null;
  fleetPage = 1;
  fleetSize = 25;
  for (const state of [historyPaging,boardPaging]) {
    state.page = 1;
    state.size = state.sizes[0];
  }
  settingsSection = "password";
  restoreResetForm();
  clearTimeout(expiryTimer);
  $("#auth-form").elements.stayLoggedIn.checked = false;
  document.querySelectorAll("dialog[open]").forEach(dialog => dialog.close());
  data = null;
  page = "Overview";
  $("#content").replaceChildren();
  $("#nav").replaceChildren();
  $("#account").replaceChildren();
  $("#dashboard").hidden = true;
  $("#auth").hidden = false;
  selectMode("login");
}
$("#login-tab").onclick = () => selectMode("login");
$("#register-tab").onclick = () => selectMode("register");
$("#apply-tab").onclick = () => selectMode("driver-application");
function resetStage(enterCode) {
  $("#reset-fields").disabled = $("#reset-fields").hidden = !enterCode;
  $("#send-reset").hidden = $("#send-reset").disabled = enterCode;
  $("#reset-toggle").textContent = enterCode ? "Request another code" : "I already have a code";
}
function restoreResetForm() {
  $("#auth-form").after($("#forgot"));
  $("#forgot").open = false;
  $("#reset-form").reset();
  $("#reset-form").elements.email.readOnly = false;
  $("#reset-status").textContent = "";
  resetStage(false);
}
$("#reset-toggle").onclick = () => {
  resetStage($("#reset-fields").hidden);
  $("#reset-status").textContent = "";
};
$("#reset-form").onsubmit = async event => {
  event.preventDefault();
  const form = event.currentTarget;
  const fields = Object.fromEntries(new FormData(form));
  const status = $("#reset-status");
  const submit = event.submitter || $("#send-reset");
  submit.disabled = true;
  status.textContent = "Please wait…";
  try {
    await request("reset",fields);
    if (fields.code === undefined) {
      resetStage(true);
      status.textContent = "If this verified address matches an approved account, check your inbox. Codes expire in 15 minutes.";
    } else {
      showAuth();
      $("#auth-form").elements.name.value = fields.email;
      $("#auth-form").elements.password.value = "";
      notice("Password reset. Sign in again and pair your tracker with a new code.");
    }
  } catch (error) { status.textContent = error.message; }
  finally { submit.disabled = submit.hidden; }
};
$("#auth-form").onsubmit = (event) => {
  event.preventDefault();
  const form = event.target;
  const registering = mode !== "login";
  const applying = mode === "driver-application";
  perform($("#auth-submit"), async () => {
    const fields = Object.fromEntries(new FormData(form));
    if (!registering) fields.stayLoggedIn = form.elements.stayLoggedIn.checked;
    const path=mode;
    let result = await request(path, fields);
    if (result.verifySignup) {
      fields.signupCode=await signupVerification(fields.email);
      result=await request(path,fields);
    }
    if (result.requiresCode) {
      $("#login-factor").hidden = false;
      form.elements.code.disabled = false;
      form.elements.code.focus();
      return;
    }
    form.elements.code.value = "";
    form.elements.password.value = "";
    if (registering) {
      for (const field of $("#driver-fields").elements) field.value = "";
      form.elements.name.value = form.elements.email.value;
      form.elements.email.value = "";
      selectMode("login");
      notice(
        (applying ? "Driver application sent. " : "Registration submitted. ") + (result.mailConfigured ? "Confirmation email queued. " : "Email delivery is unavailable. ") + "HR or an admin must approve your account before sign-in.",
      );
    } else await refresh();
  });
};
async function refresh() {
  data = await request("dashboard");
  deadline = Date.now() + data.sessionRemainingMs;
  checkExpiry();
  if (!data) return;
  $("#auth").hidden = true;
  $("#dashboard").hidden = false;
  const settings = button("Settings", () => {
    if (page !== "Settings") {
      page = "Settings";
      render();
    }
    $("#dashboard h1").focus();
  });
  settings.id = "settings";
  const inbox=button("Notifications",()=>{
    page="Notifications";
    render();
    $("#dashboard h1").focus();
  });
  inbox.id="inbox";
  const badge=node("span",undefined,"unread-count");
  badge.id="unread";
  inbox.append(badge);
  $("#account").replaceChildren(
    profileLink(data.user.id,data.user.name),
    inbox,
    settings,
    button("Sign out", async () => {
      await request("logout", {});
      showAuth();
    }),
  );
  styleAccount();
  updateInboxCount(data.unread);
  render();
}
$("#refresh").onclick = () => perform($("#refresh"), refresh);
function panel(title, cls = "") {
  const box = node("section", undefined, "panel " + cls);
  box.append(node("h2", title));
  return box;
}
function metric(label, value, note) {
  const box = node("div", undefined, "panel");
  box.append(
    node("span", label, "sub"),
    node("div", value, "metric"),
    node("span", note, "sub"),
  );
  return box;
}
function history(list) {
  const box = panel("Job history");
  if (!list.length)
    box.append(
      node(
        "p",
        "No jobs logged yet. Connect the tracker or submit a manual job.",
      ),
    );
  pagedList(box,list,historyPaging,job => {
    const row = node("div", undefined, "row"),
      info = node("div");
    info.append(
      node("strong", job.origin + " → " + job.destination),
      node(
        "p",
        job.cargo + " · " + number(job.km) + " km · " + job.source,
        "sub",
      ),
    );
    row.append(info, node("span", job.status, "tag " + job.status));
    return row;
  });
  return box;
}
function overview(container) {
  const columns = node("div", undefined, "columns"),
    fleet = panel("Recent VTC jobs","recent-jobs");
  const recent = data.recentJobs || [];
  fleet.append(node("p",recent.length ? "Latest 10 approved deliveries across the fleet" : "No approved deliveries yet.","sub"));
  for (const job of recent) {
    const row = node("div",undefined,"row");
    const heading = node("div",undefined,"recent-heading");
    heading.append(driverLink(job.uid,job.name),node("strong",number(job.km)+" km"));
    const logged = job.logged_at ? new Date(job.logged_at*1000).toLocaleString(undefined,{
      month:"short",day:"numeric",hour:"2-digit",minute:"2-digit"
    }) : "";
    row.append(heading,node("p",job.origin+" → "+job.destination),
      node("small",[job.cargo,logged].filter(Boolean).join(" · "),"sub"));
    fleet.append(row);
  }
  columns.append(history(data.jobs), fleet);
  container.append(overviewMetrics(),performancePanels(),columns);
}
function pageControls(current,pages,go) {
  const controls = node("div",undefined,"fleet-pager");
  const prev = button("Previous",()=>go(current-1));
  const next = button("Next",()=>go(current+1));
  prev.disabled = current<=1;
  next.disabled = current>=pages;
  const jump = node("select");
  jump.setAttribute("aria-label","Go to page");
  for (let n=1;n<=pages;n++) jump.add(new Option("Page "+n+" of "+pages,n,false,n===current));
  jump.onchange = ()=>go(Number(jump.value));
  controls.append(prev,jump,next);
  return controls;
}
const historyPaging = {page:1,size:25,sizes:[25,50,100],label:"Jobs"};
const boardPaging = {page:1,size:0,sizes:[0,25,50,100],label:"Drivers"};
let weeklyBoard = false, boardMetric = "points";
function standings(container) {
  const box = panel("Fleet leaderboard");
  container.append(box);
  function toggles(label,options,selected,set) {
    const group = node("div",undefined,"board-options");
    group.setAttribute("role","group");
    group.setAttribute("aria-label",label);
    for (const [value,title] of options) {
      const control = button(title,()=>{
        set(value);
        boardPaging.page = 1;
        render();
        $("#content [aria-label='"+label+"'] [aria-pressed=true]").focus({preventScroll:true});
      });
      control.setAttribute("aria-pressed",String(value===selected));
      group.append(control);
    }
    return group;
  }
  const filters = node("div",undefined,"board-filters");
  filters.append(
    toggles("Time period",[[false,"Overall"],[true,"This week"]],weeklyBoard,value=>weeklyBoard=value),
    toggles("Rank by",[["points","Points"],["jobs","Jobs"],["free","Freeroam"]],boardMetric,value=>boardMetric=value)
  );
  const drivers = data.leaderboard.map(driver => {
    const meters = weeklyBoard ? driver.weeklyMeters : driver.meters;
    const free = weeklyBoard ? driver.weeklyExtraMeters : driver.extraMeters;
    return {
      id:driver.id, name:driver.name, jobs:weeklyBoard ? driver.weeklyJobs : driver.jobs,
      free, freePoints:Math.ceil(free/1000), delivered:meters-free, points:Math.ceil(meters/1000)
    };
  }).sort((a,b)=>b[boardMetric]-a[boardMetric] ||
    (boardMetric==="jobs" ? b.delivered-a.delivered : 0) || a.name.localeCompare(b.name));
  const sum = key => drivers.reduce((total,d)=>total+d[key],0);
  const km = meters => number(meters/1000)+" km";
  const stats = node("div",undefined,"stats");
  stats.append(metric("Overall points",number((sum("delivered")+sum("free"))/1000),km(sum("delivered")+sum("free"))+" total"),
    metric("Completed jobs",number(sum("jobs")),km(sum("delivered"))+" delivered"),
    metric("Freeroam points",number(sum("free")/1000),km(sum("free"))+" outside deliveries"));
  const period = weeklyBoard ? "Since Monday, "+data.weekStart+" (UTC)" : "All time";
  const headings = {points:"Overall points",jobs:"Completed jobs",free:"Freeroam points"};
  box.append(filters,node("p",period+" · Approved records only","sub"),stats,node("h3",headings[boardMetric]));
  pagedList(box,drivers,boardPaging,(d,position) => {
    const row = node("div",undefined,"row board-driver");
    const info = node("div");
    const details = {
      points:number(d.jobs)+" jobs · "+km(d.delivered+d.free)+" total",
      jobs:km(d.delivered)+" delivered",
      free:km(d.free)+(d.free+d.delivered ? " · "+number(Math.round(100*d.free/(d.free+d.delivered)))+"% of driving distance" : "")
    };
    const score = {points:number(d.points)+" pts",jobs:number(d.jobs)+(d.jobs===1?" job":" jobs"),free:number(d.freePoints)+" pts"};
    info.append(driverLink(d.id,d.name,position),node("p",details[boardMetric],"sub"));
    row.append(info,node("strong",score[boardMetric]));
    return row;
  });
}
function pagedList(box,items,state,makeRow) {
  const toolbar = node("div",undefined,"fleet-toolbar");
  const label = node("label",state.label+" per page");
  const limit = node("select");
  for (const n of state.sizes) limit.add(new Option(n || "All",n,false,n===state.size));
  label.append(limit);
  const summary = node("span","","sub");
  summary.setAttribute("role","status");
  const list = node("div",undefined,"paged-list");
  box.append(toolbar,list);
  function go(page) {
    draw(page);
    toolbar.scrollIntoView({block:"nearest"});
    (toolbar.querySelector(".fleet-pager select") || limit).focus({preventScroll:true});
  }
  function draw(page) {
    const size = state.size || Math.max(1,items.length);
    const pages = Math.max(1,Math.ceil(items.length/size));
    state.page = Math.min(page,pages);
    const offset = (state.page-1)*size;
    const visible = items.slice(offset,offset+size);
    const noun = state.label.toLowerCase();
    summary.textContent = items.length ? (offset+1)+"–"+(offset+visible.length)+" of "+number(items.length)+" "+noun : "0 "+noun;
    toolbar.replaceChildren(label,summary);
    list.replaceChildren(...visible.map((item,i)=>makeRow(item,offset+i+1)));
    if (pages>1) {
      toolbar.append(pageControls(state.page,pages,go));
      list.append(pageControls(state.page,pages,go));
    }
  }
  limit.onchange = () => {
    state.size = Number(limit.value);
    draw(1);
    limit.focus({preventScroll:true});
  };
  draw(state.page);
}
function inputField(label, name, type = "text") {
  const field = node("label", label),
    input = node(type === "textarea" ? "textarea" : "input");
  if (type !== "textarea") input.type = type;
  if (type === "number") {
    input.min = "0.001";
    input.step = "any";
  }
  input.name = name;
  input.required = true;
  field.append(input);
  return field;
}
function manual(container) {
  const box = panel("Manual job log", "form-panel");
  box.append(
    node(
      "p",
      "Manual jobs earn points only after an administrator approves the delivery.",
    ),
  );
  const form = node("form"),
    fields = node("div", undefined, "fields");
  fields.append(
    inputField("Departure city", "origin"),
    inputField("Arrival city", "destination"),
    inputField("Cargo", "cargo"),
    inputField("Distance driven (km)", "km", "number"),
  );
  const submit = node("button", "Submit for review", "primary");
  form.append(
    fields,
    inputField(
      "Delivery evidence (screenshot link or details)",
      "evidence",
      "textarea",
    ),
    submit,
  );
  form.onsubmit = (e) => {
    e.preventDefault();
    perform(submit, async () => {
      const job = Object.fromEntries(new FormData(form));
      job.km = Number(job.km);
      await request("manual", job);
      page = "Overview";
      await refresh();
      notice("Job submitted for admin review.");
    });
  };
  box.append(form);
  container.append(box);
}
function tracker(container) {
  const box = panel("Connect your tracker", "tracker-help"),
    steps = node("ol");
  box.append(node("p","Tracker 9 for Windows. Already paired? Finish your job, wait for uploads, close the game and exit the tracker from the tray if available. Run setup with the code blank to keep your pairing and Live Map settings."));
  steps.append(
    node("li", "Close ETS2 and ATS, then download and open NorrFoodSetup.exe on your gaming PC."),
    node(
      "li",
      "First installation only: create a pairing code below. Paste it into the installer and click Install.",
    ),
    node(
      "li",
      "Start the game and accept the SDK prompt. The tracker starts automatically at Windows sign-in.",
    ),
  );
  steps.append(node("li", "Open NorrFood Express Tracker from Start or the system tray to check uploads and enable optional Discord status. Route and cargo sharing has its own switch."));
  const guide = node("a", "Windows setup guide");
  guide.href = "/tracker-guide";
  const download = node("a", "Download for Windows", "primary");
  download.href = "/NorrFoodSetup.exe";
  download.download = "NorrFoodSetup.exe";
  const actions = node("div", undefined, "actions"),
    output = node("div");
  actions.append(
    download,
    button(
      "Create pairing code",
      async () => {
        if (
          !confirm(
            "Generate a new key? This replaces the previous tracker key and turns off Live Map sharing.",
          )
        )
          return;
        const result = await request("token", {});
        data.mapSettings={enabled:false,speed:false,cargo:false};
        const label = node("label", "Private pairing code"),
          key = node("input");
        key.id = "token-value";
        key.readOnly = true;
        key.value = location.origin + "#" + result.token;
        label.append(key);
        output.replaceChildren(
          label,
          button("Copy pairing code", async () => {
            key.select();
            if (navigator.clipboard) {
              await navigator.clipboard.writeText(key.value);
              notice("Pairing code copied.");
            } else notice("Press Ctrl+C to copy the selected key.");
          }),
        );
      },
      "primary",
    ),
    guide,
  );
  const disclosure = node("p", "Optional Windows tracker. Starts at Windows sign-in and uploads deliveries and free driving distance, including single-player sessions. You can log deliveries manually instead. ");
  const privacy = node("a", "Tracker privacy and removal instructions");
  privacy.href = "/legal#tracker";
  disclosure.append(privacy);
  box.append(disclosure, steps, actions, output);
  container.append(box);
}
function reviews(container) {
  const columns = node("div", undefined, "columns");
  for (const [kind, title, items] of [
    ["job", "Manual jobs", data.pendingJobs],
    ["user", "Registrations & driver applications", data.pendingUsers],
  ]) {
    if (kind === "job" && data.user.role !== "admin") continue;
    const box = panel(title);
    if (!items.length) box.append(node("p", "Nothing awaiting review."));
    for (const item of items) {
      const row = node("div", undefined, "row"),
        info = node("div"),
        actions = node("div", undefined, "actions");
      info.append(node("strong", item.name));
      if (item.driver_application) {
        const answers = JSON.parse(item.driver_application);
        info.append(node("p", "Driver application", "overline"));
        const details = node("details", undefined, "driver-answers");
        details.append(node("summary", "View application"));
        if (item.email) details.append(node("strong","Gmail"),node("p",item.email));
        if (/^https:\/\/truckersmp\.com\/user\/[1-9]\d*$/.test(answers.profile)) {
          const link = node("a",answers.profile);
          link.href = answers.profile;
          link.target = "_blank";
          link.rel = "noopener noreferrer";
          const line = node("p");
          line.append(link);
          details.append(node("strong","TruckersMP profile"),line);
        } else details.append(node("strong","TruckersMP"),node("p",answers.profile));
        for (const [label, answer] of [
          ["Tell us about yourself", answers.about],
          ["Driving experience", answers.experience], ["Why join us?", answers.motivation],
          ["Availability", answers.availability],
        ]) if (answer) details.append(node("strong", label), node("p", answer));
        info.append(details);
      }
      if (kind === "job")
        info.append(
          node(
            "p",
            item.origin +
              " → " +
              item.destination +
              " · " +
              number(item.km) +
              " km",
          ),
          node("p", item.cargo),
          node("p", "Evidence: " + item.evidence, "sub"),
        );
      for (const status of ["approved", "rejected"])
        actions.append(
          button(status === "approved" ? "Approve" : "Reject", async () => {
            await request("review", { kind, id: item.id, status });
            await refresh();
            notice(
              (kind === "job" ? "Job" : "Registration") + " " + status + ".",
            );
          }),
        );
      row.append(info, actions);
      box.append(row);
    }
    columns.append(box);
  }
  container.append(columns);
  if (data.protection) {
    const box=panel("Sign-in & bot protection");
    box.append(node("p",data.protection.managed ? "Cloudflare Turnstile and rate limits enabled" : "Local rate limits enabled"));
    const totals=new Map(data.protection.counts.map(row=>[row.bucket,row.attempts]));
    const history=node("details");
    history.append(node("summary","Previous six days (UTC)"));
    for (let i=0;i<7;i++) {
      const day=data.today-i;
      const count=kind=>number(totals.get("daily:"+day+":"+kind)||0);
      const label=i ? new Date(day*86400000).toISOString().slice(0,10) : "Today (UTC)";
      (i ? history : box).append(node("p",label+" · "+count("failed")+" failed passwords · "+
        count("verification")+" rejected checks · "+count("limited")+" rate-limited requests"));
    }
    box.append(history,node("small","Counts include genuine mistakes and retries.","sub"));
    container.append(box);
  }
}
let fleetPage = 1, fleetSize = 25;
function fleetJobs(container) {
  const box = panel("Fleet jobs");
  const list = node("div", "Loading jobs…");
  box.append(list);
  container.append(box);
  async function load(page,size,scroll=false) {
    list.setAttribute("aria-busy","true");
    list.inert = true;
    try {
      const result = await request("fleet-jobs",{page,size});
      if (!box.isConnected) return;
      const {jobs,total,pages} = result;
      fleetPage = result.page;
      fleetSize = result.size;
      const pager = ()=>pageControls(fleetPage,pages,n=>load(n,fleetSize,true));
      const toolbar = node("div",undefined,"fleet-toolbar");
      const label = node("label","Jobs per page");
      const limit = node("select");
      for (const n of [25,50,100]) limit.add(new Option(n,n,false,n===fleetSize));
      limit.onchange = ()=>load(1,Number(limit.value),true);
      label.append(limit);
      const offset = (fleetPage-1)*fleetSize;
      const summary = node("span",total ? (offset+1)+"–"+(offset+jobs.length)+" of "+number(total)+" jobs" : "No fleet jobs logged yet.","sub");
      summary.setAttribute("role","status");
      toolbar.append(label,summary);
      if (pages>1) toolbar.append(pager());
      list.replaceChildren(toolbar);
      for (const job of jobs) {
        const row = node("div",undefined,"row");
        const info = node("div");
        const route = job.origin + " → " + job.destination;
        info.append(node("strong",job.name+" · "+route),
          node("p",[job.cargo,number(job.km)+" km",job.source,job.status,"#"+job.id].join(" · "),"sub"));
        row.classList.add("fleet-job-row");
        row.append(miniAvatar(job.uid,job.name),info,button("Delete job",async()=>{
          if (!confirm("Delete job #"+job.id+" for "+job.name+" ("+route+")? Any points from this job will be removed.")) return;
          await request("delete-job",{id:job.id});
          await refresh();
          notice("Job deleted. Fleet standings updated.");
        }));
        list.append(row);
      }
      if (pages>1) list.append(pager());
      if (scroll) {
        box.scrollIntoView({block:"start"});
        list.inert = false;
        (toolbar.querySelector(".fleet-pager select") || limit).focus({preventScroll:true});
      }
    } catch (error) {
      list.replaceChildren(node("p",error.message),button("Retry",()=>load(page,size)));
    } finally {
      list.inert = false;
      list.removeAttribute("aria-busy");
    }
  }
  void load(fleetPage,fleetSize);
}
function members(container) {
  const admin = data.user.role === "admin";
  const box = panel("Members");
  if (admin && !data.mailConfigured) box.append(node("p", "Registration emails are paused. Configure an email sender to enable them."));
  for (const member of data.members) {
    const row = node("div", undefined, "row member");
    const info = node("div");
    const driver = data.leaderboard.find(d => d.id === member.id);
    info.append(node("strong", member.name), node("p", admin ? member.email || "Legacy account" : member.teams || "", "sub"),
      node("p", [member.role, member.status, driver?.rank].filter(Boolean).join(" · "), "sub"));
    row.append(info);
    if (driver && admin) {
      const roles = node("div", undefined, "actions");
      for (const {team,name} of data.recruitment) {
        const assigned = member.teams?.split(",").includes(team);
        const control = button((assigned ? "Remove " : "Assign ") + team, async () => {
          if (team === "HR" && !assigned && !confirm("Give " + member.name + " access to driver approvals, rank changes and CC/ET recruitment conversations?")) return;
          await request("team", {id:member.id,team,action:assigned ? "revoke" : "assign"});
          await refresh();
          notice(name + " role updated for " + member.name + ".");
        });
        control.title = name;
        roles.append(control);
      }
      info.append(roles);
    }
    if (driver && (admin || (member.role === "driver" && member.id !== data.user.id))) {
      const select = node("select");
      select.setAttribute("aria-label", "Rank for " + member.name);
      select.add(new Option("Automatic (points)", ""));
      for (const rank of data.ranks) select.add(new Option(rank, rank));
      select.value = member.assigned_rank || "";
      row.append(select, button("Save rank", async () => {
        await request("member", {id: member.id, rank: select.value || null});
        await refresh();
        notice("Rank updated for " + member.name + ".");
      }));
    }
    if (admin && member.id !== data.user.id) row.append(button("Remove", async () => {
      if (!confirm("Remove " + member.name + " from the fleet? This revokes access and cancels pending jobs. Past deliveries remain on file.")) return;
      await request("member", {id: member.id, remove: true});
      await refresh();
      notice("Removed " + member.name + ".");
    }, "remove"));
    box.append(row);
  }
  container.append(box);
}
const applicationLabels = {
  pending: "New", reviewing: "Pending review", accepted: "Accepted", declined: "Declined", revoked: "Role removed"
};
function applicationLabel(status, waiting) {
  return waiting && status === "reviewing" ? "Waiting for user response" : applicationLabels[status];
}
function privateMessages(dialog, team, id, reviewer, hrVisible, updateStatus) {
  const thread = node("div", undefined, "thread");
  thread.setAttribute("role", "log");
  const form = node("form");
  const label = inputField("Private message", "message", "textarea");
  const input = label.querySelector("textarea");
  input.maxLength = 2000;
  const send = node("button", "Send message", "primary");
  const error = node("p");
  error.setAttribute("role", "alert");
  const permission = node("label", "Allow applicant replies", "team-toggle");
  const toggle = node("input");
  toggle.type = "checkbox";
  toggle.disabled = true;
  permission.prepend(toggle);
  const locked = node("p", "You can reply when a reviewer requests a response.", "sub");
  form.hidden = !reviewer;
  form.append(label, send);
  const audience = hrVisible ? "Visible to the applicant, HR and admins." : "Visible to the applicant and admins.";
  dialog.append(node("h3", "Private conversation"), node("p", audience, "sub"), thread, reviewer ? permission : locked, form, error);
  let latest = 0;
  let version = 0;
  async function sync(message, permissionChange) {
    const requestVersion = ++version;
    try {
      const result = await request("messages", {team, id, message, allowReplies:permissionChange});
      const {messages,allowReplies} = result;
      if (requestVersion === version) {
        updateStatus(result);
        toggle.checked = Boolean(allowReplies);
        toggle.disabled = false;
        form.hidden = !reviewer && !allowReplies;
        locked.hidden = Boolean(allowReplies);
        error.textContent = "";
      }
      if (!messages.length && !latest) thread.textContent = "No messages yet.";
      for (const item of messages) {
        if (item.id <= latest) continue;
        if (!latest) thread.replaceChildren();
        latest = item.id;
        const sender = item.name ? item.name + (item.role === "admin" ? " · Admin" : "") : "Application status";
        thread.append(node("strong",sender), node("small",new Date(item.sent).toLocaleString(),"sub"), node("p",item.message));
        thread.scrollTop = thread.scrollHeight;
      }
      if (message) {
        input.value = "";
        error.textContent = "";
      }
    } catch (err) {
      if (permissionChange !== undefined) {
        toggle.checked = !permissionChange;
        toggle.disabled = false;
      }
      error.textContent = err.message;
      if (err.status === 401 || err.status === 403) dialog.close();
    }
  }
  toggle.onchange = () => {
    toggle.disabled = true;
    void sync(undefined, toggle.checked);
  };
  form.onsubmit = async event => {
    event.preventDefault();
    if (!input.value.trim() || send.disabled) return;
    send.disabled = input.readOnly = true;
    await sync(input.value.trim());
    send.disabled = input.readOnly = false;
  };
  void sync();
  const timer = setInterval(() => { if (!document.hidden && (!reviewer || !toggle.disabled)) void sync(); }, 6000);
  dialog.addEventListener("close", () => clearInterval(timer), {once:true});
}
function viewApplication(team, person, badge) {
  const dialog = node("dialog", undefined, "application-dialog");
  dialog.setAttribute("aria-label", person.name + " application");
  const status = node("p", applicationLabel(person.status,person.waiting), "overline");
  dialog.append(node("h2", person.name), node("p", team.name), status);
  const reviewer = team.canManage && person.uid !== data.user.id;
  if (reviewer) for (const [label, answer] of [["Motivation", person.motivation], ["Experience", person.experience], ["Availability", person.availability]]) {
    dialog.append(node("h3", label), node("p", answer || "No answer recorded"));
  }
  const feedback = node("p");
  feedback.setAttribute("role", "alert");
  const actions = node("div", undefined, "actions");
  const reason = inputField("Reason for declining (optional, visible to applicant)", "reason", "textarea");
  const reasonInput = reason.querySelector("textarea");
  reasonInput.maxLength = 2000;
  const explanation = node("p");
  dialog.append(reason, explanation);
  function renderActions() {
    reason.hidden = !reviewer || person.status !== "reviewing";
    explanation.textContent = person.reason ? "Reason for declining: " + person.reason : "";
    actions.replaceChildren();
    const choices = !reviewer ? [] : person.status === "pending" ? [["Mark pending review","review","reviewing"]]
      : person.status === "reviewing" ? [["Accept","accept","accepted"],["Decline","decline","declined"]] : [];
    for (const [label, action, next] of choices) {
      actions.append(button(label, async () => {
        for (const control of actions.children) control.disabled = true;
        try {
          const reason = action === "decline" ? reasonInput.value.trim() : "";
          await request("team", {id:person.uid, team:team.team, action, reason});
          person.reason = reason;
          person.status = next;
          if (next === "accepted") {
            const member = data.members.find(item => item.id === person.uid);
            if (member) member.teams = [member.teams, team.team].filter(Boolean).join(",");
          }
          badge.textContent = status.textContent = applicationLabels[next];
          feedback.textContent = "Status saved.";
          renderActions();
          actions.firstElementChild.focus();
        } catch (error) {
          feedback.textContent = error.message;
          for (const control of actions.children) control.disabled = false;
        }
      }, action === "decline" ? "remove" : "primary"));
    }
    actions.append(button("Close", () => dialog.close()));
  }
  renderActions();
  dialog.append(feedback, actions);
  privateMessages(dialog, team.team, person.uid, reviewer, person.hr_visible ?? team.hrVisible, result => {
    const changed = person.status !== result.status;
    person.status = result.status;
    person.waiting = result.waiting;
    person.reason = result.reason;
    status.textContent = applicationLabel(person.status, person.waiting);
    if (reviewer) badge.textContent = status.textContent;
    else {
      team.application = result.status;
      team.waiting = result.waiting;
      team.reason = result.reason;
      badge.textContent = "Status: " + status.textContent;
    }
    if (changed) renderActions();
  });
  dialog.onclose = () => dialog.remove();
  document.body.append(dialog);
  dialog.showModal();
}
let deadlineTimer;
function recruitment(container) {
  const grid = node("div", undefined, "stats");
  const settings = [];
  for (const team of data.recruitment) {
    const box = panel(team.name);
    const status = node("p", team.team + (team.open ? " · Open" : " · Closed"), "overline");
    box.append(status);
    if (team.open && team.closes)
      box.append(node("p", "Closes " + new Date(team.closes).toLocaleString(), "sub"));
    if (team.canManage) {
      const label = node("label", "Open recruitment", "team-toggle");
      const checkbox = node("input");
      checkbox.type = "checkbox";
      checkbox.checked = team.open;
      label.prepend(checkbox);
      const until = node("label", "Close automatically (local time, optional)");
      const date = node("input");
      date.type = "datetime-local";
      date.disabled = !team.open;
      checkbox.onchange = () => { date.disabled = !checkbox.checked; };
      if (team.open && team.closes) {
        const end = new Date(team.closes);
        date.value = new Date(end.getTime()-end.getTimezoneOffset()*60000).toISOString().slice(0,16);
      }
      until.append(date);
      settings.push({team, checkbox, date});
      box.append(label, until, node("h3", "Applications (" + team.applicants.length + ")"));
      for (const person of team.applicants) {
        const row = node("div",undefined,"row");
        const info = node("div");
        const badge = node("p",applicationLabel(person.status,person.waiting),"sub");
        info.append(node("strong",person.name),badge);
        row.append(info, button("View", () => viewApplication(team,person,badge)));
        box.append(row);
      }
    }
    if (data.user.role !== "admin") {
      const badge = node("p", "Status: " + applicationLabel(team.application,team.waiting));
      if (team.application) box.append(badge);
      if (team.reason) box.append(node("p", "Reason for declining: " + team.reason));
      if (team.canMessage) {
        box.append(button("Messages", () => viewApplication(team, {
          uid: data.user.id, name: data.user.name, status: team.application, reason: team.reason, waiting:team.waiting
        },badge)));
      }
      if (team.open && !["pending","reviewing","accepted"].includes(team.application)) {
        const form = node("form");
        const shared = team.application ? team.hrVisible : team.team !== "HR";
        form.append(node("p", shared ? "HR and admins can review your answers and messages." : "Only admins can review your answers and messages.", "sub"));
        const submit = node("button","Submit application","primary");
        form.append(inputField("Why would you like to join " + team.team + "?","motivation","textarea"),
          inputField("Relevant experience (or none)","experience","textarea"),
          inputField("Availability and time zone","availability","textarea"),submit);
        for (const field of form.querySelectorAll("textarea")) field.maxLength = 1000;
        form.onsubmit = event => {
          event.preventDefault();
          perform(submit,async () => {
            await request("apply",{team:team.team,...Object.fromEntries(new FormData(form))});
            await refresh();
            notice("Application submitted to " + team.name + ".");
          });
        };
        box.append(form);
      }
    }
    grid.append(box);
  }
  container.append(grid);
  if (settings.length) container.append(button("Save recruitment settings", async () => {
    const changes = [];
    for (const {team,checkbox,date} of settings) {
      if (checkbox.checked && !date.reportValidity()) return;
      const closes = checkbox.checked && date.value ? new Date(date.value).getTime() : null;
      if (closes !== null && closes <= Date.now()) throw new Error("Choose a future closing time for " + team.team + ".");
      if (team.open !== checkbox.checked || (team.open && closes !== team.closes))
        changes.push({team:team.team,open:checkbox.checked,closes});
    }
    for (const change of changes) await request("recruitment", change);
    await refresh();
    notice("Recruitment settings saved.");
  }, "primary"));
  const deadlines = data.recruitment.filter(t => t.open && t.closes).map(t => t.closes);
  if (deadlines.length) deadlineTimer = setTimeout(() => {
    for (const team of data.recruitment)
      if (team.closes && team.closes <= Date.now()) team.open = false;
    if (page === "Recruitment") render();
  }, Math.min(2147483647, Math.max(0, Math.min(...deadlines)-Date.now())));
}
const privacyAction = (action,fields={}) => request("privacy",{action,...fields});
function requestSummary(item) {
  const entry = node("article",undefined,"privacy-entry");
  entry.append(node("span",item.status,"overline"),
    node("h3","#"+item.id+" · "+item.kind+(item.name ? " · "+item.name : "")),
    node("small",new Date(item.created).toLocaleString(),"sub"),
    node("p",item.details));
  if (item.response) entry.append(node("strong","Admin response"),node("p",item.response));
  return entry;
}
function privacyForm(box,title,submit,destructive=false) {
  const form = node("form");
  const send = node("button",title,destructive ? "remove" : "primary");
  const status = node("p","");
  status.setAttribute("role","status");
  form.append(send,status);
  form.onsubmit = async event => {
    event.preventDefault();
    if (send.disabled) return;
    send.disabled = true;
    status.textContent = "Please wait…";
    try {
      status.textContent = await submit(Object.fromEntries(new FormData(form))) || "";
      form.reset();
    } catch (error) {
      status.textContent = error.message;
    } finally { send.disabled = false; }
  };
  box.append(form);
  return send;
}
function memberPrivacy(factor) {
  const tools = panel("Your data");
  const requests = panel("Privacy requests");
  function identity(send) {
    const pass = inputField("Current password","password","password");
    pass.querySelector("input").autocomplete = "current-password";
    send.before(pass);
    if (factor) send.before(inputField("Fresh 6-digit authenticator code","code"));
  }
  tools.append(node("p","Download a private JSON file with your profile, driving records, applications, messages and account activity. Keep it somewhere safe."));
  identity(privacyForm(tools,"Download my data",async fields=>{
    const file = await privacyAction("export",fields);
    const url = URL.createObjectURL(new Blob([JSON.stringify(file,null,2)],{type:"application/json"}));
    const link = node("a");
    link.href = url;
    link.download = "NorrFood-data-"+file.exportedAt.slice(0,10)+".json";
    link.click();
    setTimeout(()=>URL.revokeObjectURL(url),60000);
    return "Your download has started.";
  }));
  if (data.user.role === "admin") {
    tools.append(node("p","Admin accounts can submit an erasure request. Direct deletion is disabled to keep the fleet accessible."));
  } else {
    const danger = node("details",undefined,"erase-account");
    danger.append(node("summary","Delete my account","remove"),
      node("p","This permanently removes your account, jobs, points, applications, recruitment messages and privacy requests from the live dashboard. All sessions and tracker access end immediately. Download your data first. Files on your PC are unaffected."));
    const erase = privacyForm(danger,"Permanently delete my account",async fields=>{
      if (!confirm("Permanently delete your NorrFood Express account and driving history? This cannot be undone.")) return;
      await privacyAction("erase",fields);
      showAuth();
      $("#auth-form").reset();
      notice("Your account was deleted. Remove the tracker from your PC if installed.");
    },true);
    identity(erase);
    erase.before(inputField("Type DELETE to confirm","confirmation"));
    tools.append(danger);
  }
  requests.append(node("p","Send a private request to the administrators. Check back here for a reply. An erasure request asks for a review and does not automatically delete your account. Never include a password or pairing code."));
  const history = node("div");
  const category = node("label","Request type");
  const select = node("select");
  select.name = "kind";
  category.append(select);
  const details = inputField("How can we help?","details","textarea");
  details.querySelector("textarea").maxLength = 2000;
  const send = privacyForm(requests,"Send privacy request",async fields=>{
    await privacyAction("submit",fields);
    await load();
    return "Request sent to the administrators.";
  });
  send.before(category,details);
  requests.append(history);
  async function load() {
    const result = await privacyAction("list");
    select.replaceChildren(...result.categories.map(kind=>new Option(kind,kind)));
    history.replaceChildren(...result.requests.map(requestSummary));
    if (!result.requests.length) history.append(node("p","No requests yet."));
  }
  void load().catch(error=>{history.textContent=error.message;});
  return {tools,requests};
}
function adminPrivacy(container) {
  const root = node("div",undefined,"security-grid");
  const queue = panel("Privacy requests");
  const log = panel("Staff activity");
  root.append(queue,log);
  container.append(root);
  async function load(before) {
    const {requests,activity} = await privacyAction("admin",{before});
    if (!root.isConnected) return;
    if (!before) {
      const count = requests.filter(r=>r.status!=="closed").length;
      queue.append(node("p",count+" awaiting a decision. Replies are visible to the requester. Closing a request records your reply only. Complete any necessary action separately."));
      for (const item of requests) {
        const entry = requestSummary(item);
        queue.append(entry);
        if (item.status==="closed") continue;
        const label = node("label","Status");
        const select = node("select");
        select.name = "status";
        select.add(new Option("Under review","reviewing"));
        select.add(new Option("Closed","closed"));
        label.append(select);
        const response = inputField("Reply to member","response","textarea");
        const text = response.querySelector("textarea");
        text.maxLength = 2000;
        text.required = false;
        text.value = item.response || "";
        const submit = privacyForm(entry,"Save decision",async fields=>{
          await privacyAction("respond",{...fields,id:item.id,updated:item.updated});
          entry.replaceWith(requestSummary({...item,...fields}));
          if (root.isConnected) render();
        });
        submit.before(label,response);
      }
      log.append(node("p","Last 90 days · newest first. Message text and passwords are excluded."));
      if (!activity.length) log.append(node("p","No staff activity recorded yet."));
    }
    log.querySelector("button")?.remove();
    for (const item of activity) {
      const entry = node("div",undefined,"privacy-entry");
      entry.append(node("small",new Date(item.recorded).toLocaleString(),"sub"),
        node("p",item.actor || "Deleted account"),node("strong",item.action+(item.subject ? " · "+item.subject : "")));
      log.append(entry);
    }
    if (activity.length===50) log.append(button("Show older activity",()=>load(activity.at(-1).id)));
  }
  void load().catch(error=>{root.textContent=error.message;});
}
let settingsSection = "password";
function settingsLayout(root,panels) {
  const sections = [
    ["password","Password","M3 11h18v10H3z M7 11V7a5 5 0 0 1 10 0v4 M12 15v2"],
    ["factor","Two-factor authentication","M12 2 3 6v5q0 7 9 11 9-4 9-11V6Z M8 12l3 3 5-6"],
    ["email","Recovery email","M2 5h20v14H2z M2 6l10 7L22 6"],
    ["sessions","Active sessions","M2 3h20v14H2z M12 17v4 M7 21h10"],
    ["map","Live Map","M3 5l6-3 6 3 6-3v17l-6 3-6-3-6 3z M9 2v17 M15 5v17"],
    ["tools","Your data","M12 2v13 M7 10l5 5 5-5 M3 15v6h18v-6"],
    ["requests","Privacy requests","M3 4h18v13H9l-6 5Z M8 9h8 M8 13h5"],
  ];
  const menu = node("div",undefined,"settings-menu");
  menu.setAttribute("role","group");
  menu.setAttribute("aria-label","Account settings");
  const picker = node("select",undefined,"settings-picker");
  picker.setAttribute("aria-label","Settings section");
  const controls = new Map();
  function choose(key) {
    settingsSection = key;
    picker.value = key;
    for (const [id,control] of controls) {
      panels[id].hidden = id !== key;
      control.setAttribute("aria-pressed",String(id === key));
    }
  }
  for (const [key,label,path] of sections) {
    if (key === "password" || key === "map")
      menu.append(node("span",key === "password" ? "Sign-in & security" : "Privacy","overline"));
    const control = node("button",label);
    control.type = "button";
    const icon = document.createElementNS("http://www.w3.org/2000/svg","svg");
    icon.setAttribute("viewBox","0 0 24 24");
    icon.setAttribute("aria-hidden","true");
    const stroke = document.createElementNS(icon.namespaceURI,"path");
    stroke.setAttribute("d",path);
    icon.append(stroke);
    control.prepend(icon);
    panels[key].id = "settings-"+key;
    control.setAttribute("aria-controls",panels[key].id);
    control.onclick = () => choose(key);
    menu.append(control);
    controls.set(key,control);
    picker.add(new Option(label,key));
  }
  picker.onchange = () => choose(picker.value);
  choose(settingsSection);
  root.replaceChildren(menu,picker,...Object.values(panels));
}
function securityPanel(container) {
  const root = node("div", undefined, "security-grid settings-layout");
  root.append(node("p","Loading account security…"));
  container.append(root);
  const update = (action, fields = {}) => request("security", {action,...fields});
  const signedOut = message => {
    showAuth();
    notice(message);
  };
  function formFor(box, title, action, success) {
    const form = node("form");
    const password = inputField("Current password","password","password");
    password.querySelector("input").autocomplete = "current-password";
    const submit = node("button",title,"primary");
    const feedback = node("p", "", "sub");
    feedback.setAttribute("role","status");
    form.append(password,submit,feedback);
    box.append(form);
    form.onsubmit = async event => {
      event.preventDefault();
      if (submit.disabled) return;
      submit.disabled = true;
      feedback.textContent = "Please wait…";
      try {
        const fields = Object.fromEntries(new FormData(form));
        if (fields.newPassword && fields.newPassword !== fields.confirmPassword)
          throw new Error("New passwords do not match.");
        delete fields.confirmPassword;
        const result = await update(action,fields);
        if (!form.isConnected) return;
        feedback.textContent = "";
        success(result,form,submit,feedback);
      } catch (error) {
        feedback.textContent = error.message;
      } finally { submit.disabled = false; }
    };
    return {form,submit};
  }
  function codeField(text) {
    const field = inputField(text,"code");
    field.querySelector("input").autocomplete = "one-time-code";
    return field;
  }
  async function load() {
    const info = await update("list");
    if (!root.isConnected) return;
    const factor = panel("Two-factor authentication");
    const email = panel("Recovery email");
    const password = panel("Change password");
    const sessions = panel("Active sessions");
    restoreResetForm();
    const {tools,requests} = memberPrivacy(info.factor);
    settingsLayout(root,{password,factor,email,sessions,map:mapPreferences(),tools,requests});
    factor.append(node("span",info.factor ? "Enabled" : "Off","overline"));
    if (info.factor) {
      factor.append(node("p","Sign-in requires your password and a fresh 6-digit authenticator code. Turning this off signs out every browser."));
      const {submit} = formFor(factor,"Turn off 2FA","disable",() => signedOut("Two-factor authentication disabled. Sign in again."));
      submit.before(codeField("Authenticator code"));
    } else {
      factor.append(node("p","Use a time-based authenticator app to protect your account even if your password leaks."));
      formFor(factor,"Set up authenticator","start",(setup,first) => {
        first.remove();
        const instructions = node("div",undefined,"factor-instructions");
        instructions.append(
          node("p","1. Add NorrFood Express in your authenticator app. Choose a time-based key (6 digits, 30 seconds)."),
          node("code",setup.secret),
          node("p","2. Save this single-use recovery code privately. Using it with your password disables 2FA if you lose your device."),
          node("code",setup.recovery),
          node("p","3. Confirm within 10 minutes. All browsers will sign out. Wait for the next code before signing back in.")
        );
        factor.append(instructions);
        const {form,submit} = formFor(factor,"Enable 2FA","enable",() => signedOut("2FA enabled. Sign in using the next code from your authenticator."));
        const ticket = node("input");
        ticket.type = "hidden";
        ticket.name = "ticket";
        ticket.value = setup.ticket;
        const saved = node("label","I saved my recovery code.","team-toggle");
        const checkbox = node("input");
        checkbox.type = "checkbox";
        checkbox.required = true;
        saved.prepend(checkbox);
        submit.before(ticket,codeField("Authenticator code"),saved);
        form.append(button("Cancel setup",load));
      });
    }
    email.append(node("span",info.verified ? "Verified" : "Unverified","overline"));
    if (info.email) email.append(node("p",info.email));
    if (!info.mail) email.append(node("p","Email delivery is unavailable. Verification and password recovery are paused. You can still change your password or enable 2FA."));
    else if (!info.verified) {
      email.append(node("p","Verify your Gmail address to use password recovery. A registration receipt alone does not verify ownership."));
      const {form,submit} = formFor(email,"Send verification code","verify",(result,form,submit,feedback) => {
        if (form.elements.code) {
          notice("Recovery email verified.");
          void load().catch(error => notice(error.message));
          return;
        }
        if (form.elements.email) form.elements.email.readOnly = true;
        submit.before(codeField("Email code"));
        submit.textContent = "Verify email";
        feedback.textContent = "Check your inbox. This code expires in 15 minutes.";
        form.append(button("Start over",load));
      });
      if (!info.email) submit.before(inputField("Recovery Gmail address","email","email"));
    }
    password.append(node("p","Use at least 12 characters. Changing your password signs out all browser sessions."));
    const change = formFor(password,"Change password","password",() => signedOut("Password changed. Sign in with your new password."));
    for (const [label,name] of [["New password","newPassword"],["Repeat new password","confirmPassword"]]) {
      const field = inputField(label,name,"password");
      Object.assign(field.querySelector("input"),{minLength:12,maxLength:256,autocomplete:"new-password"});
      change.submit.before(field);
    }
    if (info.verified) {
      $("#reset-form").elements.email.value = info.email;
      $("#reset-form").elements.email.readOnly = true;
      password.append($("#forgot"));
    } else {
      password.append(node("p","Forgot your password? Email resets require a verified recovery address. See Recovery email for details."));
    }
    const selected = new Set();
    const revoke = async sid => {
      await update("revoke",Array.isArray(sid) ? {sids:sid} : {sid});
      await load();
      notice("Session access revoked.");
    };
    const bulk = button("Sign out selected",()=>revoke([...selected]),"primary");
    bulk.disabled = true;
    if (info.sessions.length>1) {
      sessions.append(node("p","Select browsers to sign out. This session will stay signed in."));
      const actions = node("div",undefined,"actions");
      actions.append(bulk,button("Sign out all other sessions",()=>revoke("others")));
      sessions.append(actions);
    }
    for (const session of info.sessions) {
      const row = node("div",undefined,"row session-row");
      const details = node("div");
      if (!session.current && session.sid) {
        const check = node("input");
        check.type = "checkbox";
        check.setAttribute("aria-label","Select "+(session.device || "earlier session")+" expiring "+new Date(session.expires).toLocaleString());
        check.onchange = () => {
          if (check.checked) selected.add(session.sid);
          else selected.delete(session.sid);
          bulk.disabled = !selected.size;
          bulk.textContent = selected.size ? "Sign out selected ("+selected.size+")" : "Sign out selected";
        };
        row.append(check);
      }
      details.append(node("strong",(session.device || "Earlier session") + (session.current ? " · This session" : "")),
        node("p","Expires " + new Date(session.expires).toLocaleString(),"sub"));
      row.append(details);
      if (!session.current && session.sid) row.append(button("Sign out",()=>revoke(session.sid)));
      sessions.append(row);
    }
  }
  void load().catch(error => {root.textContent = error.message;});
}
function updateInboxCount(count) {
  data.unread=count;
  const badge=$("#unread");
  badge.hidden=!count;
  badge.textContent=count>99 ? "99+" : String(count);
  $("#inbox").setAttribute("aria-label", "Notifications, "+count+" unread");
}

async function checkInbox() {
  if (!data || document.hidden) return;
  const account=data, previous=data.unread;
  try {
    const {unread}=await request("notifications",{action:"count"});
    if (account===data && previous===data.unread && previous!==unread) {
      updateInboxCount(unread);
      const hint=$("#inbox-update");
      if (hint) hint.textContent="Your inbox changed. Refresh to see the latest updates.";
    }
  } catch { /* Retry on the next check. */ }
}
setInterval(checkInbox,60000);
document.addEventListener("visibilitychange",checkInbox);

function inboxPanel(container) {
  const box=panel("Notifications","inbox-panel");
  const controls=node("div",undefined,"actions");
  const list=node("div");
  const hint=node("div",undefined,"sub");
  hint.id="inbox-update";
  hint.setAttribute("role","status");
  box.append(controls,hint,list);
  container.append(box);
  let newest,version=0;
  async function load(before) {
    const current=++version;
    const {items,more,unread}=await request("notifications",{action:"list",before});
    if (!box.isConnected || version!==current) return;
    updateInboxCount(unread);
    if (!before) {
      hint.textContent="";
      newest=items[0]?.id;
      list.replaceChildren();
      if (!items.length) {
        const empty=node("div",undefined,"inbox-empty");
        empty.append(icon("Notifications"),node("h3","No notifications yet"),node("p","Job decisions, recruitment messages and convoy updates will appear here.","sub"));
        list.append(empty);
      }
    }
    const reload=button("Refresh inbox",()=>load());
    reload.prepend(icon("Refresh"));
    controls.replaceChildren(reload);
    if (newest && unread) controls.append(button("Mark all as read",async()=>{
      await request("notifications",{action:"readAll",id:newest});
      if (box.isConnected) await load();
    }));
    list.querySelector(".older")?.remove();
    for (const item of items) {
      const row=node("article",undefined,"inbox-row");
      const summary=node("div");
      const label=node("span",item.seen?"Read":"Unread","inbox-state");
      summary.append(label,node("strong",item.message),
        node("small",item.destination+" / "+new Date(item.created).toLocaleString(),"sub"));
      async function mark() {
        if (item.seen) return;
        const result=await request("notifications",{action:"read",id:item.id});
        if (!row.isConnected) return;
        updateInboxCount(result.unread);
        item.seen=1;
        label.textContent="Read";
        row.classList.remove("is-unread");
        read.remove();
        if (!result.unread) controls.children[1]?.remove();
      }
      const read=button("Mark as read",mark);
      const markIcon=node("span",undefined,"inbox-icon");
      markIcon.append(icon(item.destination));
      row.append(markIcon,summary,button("Open",async()=>{
        await mark();
        if (!row.isConnected) return;
        page=item.destination;
        await refresh();
        $("#dashboard h1").focus();
      }));
      if (!item.seen) {
        row.classList.add("is-unread");
        row.append(read);
      }
      list.append(row);
    }
    if (more) list.append(button("Load older",()=>load(items.at(-1).id),"older"));
  }
  load().catch(error=>{
    if (box.isConnected) controls.replaceChildren(node("p",error.message),button("Retry",()=>load()));
  });
}

function render() {
  clearTimeout(deadlineTimer);
  const pages = { Overview: overview, Leaderboard: standings, Drivers: driverDirectory, "Live Map": liveMap, "TruckersMP Map": trafficMap, Convoys: convoyCalendar, "Log a job": manual, Tracker: tracker };
  if (data.staff) pages[data.user.role === "admin" ? "Admin review" : "Driver applications"] = reviews;
  if (data.recruitment) pages.Recruitment = recruitment;
  if (data.staff && data.members) pages.Members = members;
  if (data.user.role === "admin") pages["Fleet jobs"] = fleetJobs;
  if (data.user.role === "admin") pages["Privacy & activity"] = adminPrivacy;
  const settings = page === "Settings";
  const notifications=page==="Notifications";
  $("#inbox").setAttribute("aria-current",notifications ? "page":"false");
  if (!settings && !notifications && !pages[page]) page = "Overview";
  $("#dashboard h1").textContent = page==="Live Map" ? "Live fleet map" : page;
  $("#settings").setAttribute("aria-current", settings ? "page" : "false");
  restoreResetForm();
  const nav = $("#nav"),
    container = $("#content");
  nav.replaceChildren();
  container.replaceChildren();
  for (const name of Object.keys(pages)) {
    const link = button(name, () => {
      page = name;
      render();
      $("#dashboard h1").focus();
    });
    if (name === page) link.setAttribute("aria-current", "page");
    addNavigation(nav,link,name);
  }
  updatePortal();
  if (settings) securityPanel(container);
  else if (notifications) inboxPanel(container);
  else pages[page](container);
}
refresh().catch((error) => {
  showAuth();
  if (error.status !== 401) notice(error.message);
});
