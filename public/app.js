// Squad Streak front end. One page, hash routes: #feed #streaks #plans #me (+ #log, #holidays, #admin).
import { streak, coveredDays } from "/streak.js";

const $ = (s, el = document) => el.querySelector(s);
const app = $("#app");
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const ic = (n, cls = "") => `<svg class="i ${cls}" aria-hidden="true"><use href="/sprite.svg#${n}"/></svg>`;

const ACTS = [
  ["Gym", "dumbbell"], ["Running", "footprints"], ["Swimming", "waves"], ["Football", "volleyball"],
  ["Badminton", "feather"], ["Cycling", "bike"], ["Walking", "footprints"], ["Hiking", "mountain"],
  ["Class / HIIT", "heart-pulse"], ["Tennis / Padel", "activity"],
];
const actIcon = (a) => (ACTS.find(([n]) => n.toLowerCase() === String(a).toLowerCase()) || [0, "activity"])[1];
const HOL = { holiday: ["Holiday", "plane"], ill: ["Sick", "thermometer"], injury: ["Injury", "bandage"], other: ["Other", "tree-palm"] };

let S = null;           // state from /api/state
let older = [];         // extra feed months loaded on demand
let olderMonth = null;
let tab = "feed";

/* ---------- api ---------- */
async function api(path, opts = {}) {
  const r = await fetch("/api/" + path, {
    method: opts.method || (opts.body ? "POST" : "GET"),
    headers: { "content-type": "application/json", "x-requested-with": "squad" },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
    credentials: "same-origin",
  });
  let d = {};
  try { d = await r.json(); } catch {}
  if (r.status === 401 && path !== "login") { S = null; renderLogin(); throw new Error(d.error || "Please log in"); }
  if (!r.ok) throw new Error(d.error || "Something went wrong");
  return d;
}
function toast(msg) {
  const t = $("#toast"); t.textContent = msg; t.classList.add("show");
  clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove("show"), 2600);
}
async function act(btn, fn, okMsg) {
  if (btn) btn.disabled = true;
  try { await fn(); if (okMsg) toast(okMsg); await load(); }
  catch (e) { toast(e.message); }
  finally { if (btn) btn.disabled = false; }
}

/* ---------- helpers ---------- */
const member = (u) => (S.members.find((m) => m.username === u) || { username: u, name: u, color: "#888" });
const nameOf = (u) => (u === S.me.username ? "You" : member(u).name);
const avatar = (u, s = "") => { const m = member(u); return `<span class="av ${s}" style="background:${esc(m.color || "#888")}" aria-hidden="true">${esc((m.name || u)[0].toUpperCase())}</span>`; };
const addDays = (s, n) => { const d = new Date(s + "T12:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
function dayLabel(s) {
  if (s === S.today) return "Today";
  if (s === addDays(S.today, -1)) return "Yesterday";
  if (s === addDays(S.today, 1)) return "Tomorrow";
  return new Date(s + "T12:00:00Z").toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
}
const ago = (t) => { const m = Math.round((Date.now() - t) / 60e3); return m < 1 ? "just now" : m < 60 ? m + "m ago" : m < 1440 ? Math.round(m / 60) + "h ago" : Math.round(m / 1440) + "d ago"; };
const others = () => S.members.filter((m) => m.username !== S.me.username);
const need = (owner) => Math.min(S.cfg.need, S.members.filter((m) => m.username !== owner).length);
const myStreak = (u = S.me.username) => streak(S.days[u] || {}, S.holidays.filter((h) => h.user === u), S.today, S.cfg.restDays);
const allWorkouts = () => [...S.workouts, ...older];
const needsMyVote = () => [
  ...S.workouts.filter((w) => w.status === "pending" && w.user !== S.me.username && !(w.votes || {})[S.me.username]).map((w) => ["w", w]),
  ...S.holidays.filter((h) => h.status === "pending" && h.user !== S.me.username && !(h.votes || {})[S.me.username]).map((h) => ["h", h]),
];
const openPlans = () => S.events.filter((e) => e.date >= S.today && !(e.responses || {})[S.me.username]).length;

/* ---------- load and route ---------- */
async function load() {
  S = await api("state");
  render();
}
function go(t) { if (location.hash !== "#" + t) location.hash = t; else route(); }
let closeOpenSheet = null;
function route() {
  if (closeOpenSheet) closeOpenSheet(); // back button or a link closes any open sheet
  const h = (location.hash || "#feed").slice(1);
  if (!S) return;
  if (h === "log") { openLog(); history.replaceState(null, "", "#" + tab); return; }
  tab = ["feed", "streaks", "plans", "me", "holidays", "admin"].includes(h) ? h : "feed";
  render();
  window.scrollTo(0, 0);
}
addEventListener("hashchange", route);
document.addEventListener("visibilitychange", () => { if (!document.hidden && S && !$(".sheet.open")) load().catch(() => {}); });
setInterval(() => { if (!document.hidden && S && !$(".sheet.open")) load().catch(() => {}); }, 60e3);

/* ---------- shell ---------- */
function render() {
  const st = myStreak();
  const votes = needsMyVote().length, plans = openPlans();
  const tabBtn = (id, label, icon, badge) => `<button class="tab" data-go="${id}" ${tab === id || (id === "me" && ["holidays", "admin"].includes(tab)) ? 'aria-current="page"' : ""}>${ic(icon)}<span>${label}</span>${badge ? `<span class="dot">${badge}</span>` : ""}</button>`;
  app.innerHTML = `
  <header class="top"><div class="wrap">
    <span class="grp">${esc(S.cfg.groupName)}</span>
    <button class="mystreak ${st.current ? "" : "cold"}" data-go="streaks" aria-label="Your streak: ${st.current} days">${ic("flame")}<b>${st.current}</b></button>
  </div></header>
  <main class="wrap" id="main">${VIEWS[tab]()}</main>
  <nav class="tabs" aria-label="Main"><div class="wrap">
    ${tabBtn("feed", "Feed", "house", votes)}
    ${tabBtn("streaks", "Streaks", "trophy")}
    <div><button class="logbtn ${st.todayDone ? "done" : ""}" data-log aria-label="Log a workout">${ic(st.todayDone ? "check" : "plus")}</button></div>
    ${tabBtn("plans", "Plans", "calendar-days", plans)}
    ${tabBtn("me", "Me", "user-round")}
  </div></nav>`;
  bind();
}
function bind() {
  app.querySelectorAll("[data-go]").forEach((b) => b.onclick = () => go(b.dataset.go));
  app.querySelectorAll("[data-log]").forEach((b) => b.onclick = () => openLog());
  app.querySelectorAll("[data-photo]").forEach((b) => b.onclick = () => viewPhoto(b.dataset.photo));
  app.querySelectorAll("[data-vote]").forEach((b) => b.onclick = () => vote(b));
  app.querySelectorAll("[data-del]").forEach((b) => b.onclick = () => del(b));
  app.querySelectorAll("[data-ev]").forEach((b) => b.onclick = () => evAction(b));
  app.querySelectorAll("[data-x]").forEach((b) => b.onclick = () => EXTRA[b.dataset.x](b));
}

/* ---------- feed ---------- */
function voteChips(it) {
  const v = Object.entries(it.votes || {});
  if (!v.length) return "";
  return `<div class="voters">${v.map(([u, x]) => `<span class="chip ${x.v === "up" ? "ok" : "no"}" title="${esc(x.reason || "")}">${ic(x.v === "up" ? "check" : "x")}${esc(nameOf(u))}${x.reason ? ": " + esc(x.reason) : ""}</span>`).join("")}</div>`;
}
function statusChip(it) {
  if (it.status === "approved") return `<span class="chip ok">${ic("shield-check")}Approved</span>`;
  if (it.status === "denied") return `<span class="chip no">${ic("x")}Not approved</span>`;
  const ups = Object.values(it.votes || {}).filter((x) => x.v === "up").length;
  return `<span class="chip wait">${ic("clock")}${ups}/${need(it.user)} approvals</span>`;
}
function voteButtons(kind, it) {
  if (it.user === S.me.username) return "";
  const mine = (it.votes || {})[S.me.username];
  return `<div class="btns">
    <button class="btn ${mine && mine.v === "up" ? "ok" : ""}" data-vote="${kind}|${it.id}|up">${ic("check")}${mine && mine.v === "up" ? "Approved" : "Approve"}</button>
    <button class="btn no ${mine && mine.v === "down" ? "on" : ""}" data-vote="${kind}|${it.id}|down">${ic("x")}${mine && mine.v === "down" ? "Denied" : "Deny"}</button>
  </div>`;
}
function postCard(w) {
  const mine = w.user === S.me.username;
  return `<article class="card post">
    <div class="hd row sp">
      <div class="row">${avatar(w.user)}<div><div class="who">${esc(nameOf(w.user))}</div><div class="mute">${dayLabel(w.date)} · ${ago(w.created)}</div></div></div>
      ${statusChip(w)}
    </div>
    <button class="ph" data-photo="${esc(w.photo)}" aria-label="Open photo full screen"><img class="ph" src="/api/photo/${esc(w.photo)}" alt="${esc(nameOf(w.user))}'s ${esc(w.activity)} photo" loading="lazy" decoding="async"></button>
    <div class="bd">
      <div class="row sp"><div class="act">${ic(actIcon(w.activity))}${esc(w.activity)}${w.minutes ? `<span class="mute">· ${w.minutes} min</span>` : ""}</div>
      ${mine || S.me.role === "admin" ? `<button class="btn ghost sm" data-del="w|${w.id}" aria-label="Delete this workout">${ic("trash-2")}</button>` : ""}</div>
      ${w.note ? `<p class="note">${esc(w.note)}</p>` : ""}
      ${voteChips(w)}
      ${w.status !== "denied" || !mine ? voteButtons("w", w) : ""}
    </div>
  </article>`;
}
function holidayCard(h, withVotes = true) {
  const [label, icon] = HOL[h.kind] || HOL.holiday;
  const days = Math.round((Date.parse(h.to) - Date.parse(h.from)) / 864e5) + 1;
  const mine = h.user === S.me.username;
  return `<article class="card">
    <div class="row sp" style="flex-wrap:wrap;align-items:flex-start"><div class="row" style="flex:1 1 220px">${avatar(h.user)}<div><div class="who" style="font-weight:700">${esc(nameOf(h.user))}</div>
      <div class="mute">${ic(icon)} ${label} · ${dayLabel(h.from)}${h.to !== h.from ? " to " + dayLabel(h.to) : ""} (${days} day${days > 1 ? "s" : ""})</div></div></div>
      ${h.status === "approved" ? `<span class="chip hol">${ic("shield-check")}Approved</span>` : statusChip(h)}
    </div>
    ${h.reason ? `<p class="note" style="margin-top:10px">${esc(h.reason)}</p>` : ""}
    ${voteChips(h)}
    ${withVotes ? voteButtons("h", h) : ""}
    ${(mine && (h.status !== "approved" || h.from > S.today)) || S.me.role === "admin" ? `<div class="btns" style="margin-top:10px"><button class="btn ghost sm" data-del="h|${h.id}">${ic("trash-2")}Remove</button></div>` : ""}
  </article>`;
}
const VIEWS = {};
VIEWS.feed = () => {
  const todo = needsMyVote();
  const ws = allWorkouts().filter((w) => !todo.some(([k, x]) => k === "w" && x.id === w.id));
  const st = myStreak();
  const nudge = !st.todayDone && !allWorkouts().some((w) => w.user === S.me.username && w.date === S.today && w.status === "pending");
  return `
  ${nudge ? `<div class="sec card row sp"><div><h3>${st.current ? `Keep your ${st.current}-day streak going` : "Start a streak today"}</h3><p class="mute">${st.restLeft ? `You've got ${st.restLeft} rest day${st.restLeft > 1 ? "s" : ""} left this week.` : "No rest days left this week."}</p></div><button class="btn pri" data-log>${ic("camera")}Log</button></div>` : ""}
  ${todo.length ? `<section class="sec"><div class="sechd"><h2>Needs your vote</h2><span class="mute">${todo.length}</span></div><div class="stack">${todo.map(([k, x]) => (k === "w" ? postCard(x) : holidayCard(x))).join("")}</div></section>` : ""}
  <section class="sec"><div class="sechd"><h2>Feed</h2></div>
  ${ws.length ? `<div class="stack">${ws.map(postCard).join("")}</div>` : `<div class="card empty">${ic("camera")}<h3>No workouts yet</h3><p class="mute">Log one with a photo and the squad will approve it.</p></div>`}
  <div class="btns" style="margin-top:16px"><button class="btn" data-x="older">Load older</button></div>
  </section>`;
};

/* ---------- streaks ---------- */
VIEWS.streaks = () => {
  const rows = S.members.map((m) => {
    const s = myStreak(m.username);
    const wk = Object.entries(S.days[m.username] || {}).filter(([d]) => d >= weekStart(S.today) && d <= S.today).reduce((a, [, n]) => a + n, 0);
    const onHol = S.holidays.some((h) => h.user === m.username && h.status === "approved" && h.from <= S.today && h.to >= S.today);
    const pend = S.workouts.some((w) => w.user === m.username && w.date === S.today && w.status === "pending");
    const today = onHol ? `<span class="chip hol">${ic("plane")}On holiday</span>` : s.todayDone ? `<span class="chip ok">${ic("check")}Done today</span>` : pend ? `<span class="chip wait">${ic("clock")}Waiting</span>` : `<span class="chip">Not yet today</span>`;
    return { m, s, wk, today };
  }).sort((a, b) => b.s.current - a.s.current || b.s.best - a.s.best || b.wk - a.wk);
  const me = myStreak();
  return `
  <section class="sec"><div class="sechd"><h2>Leaderboard</h2><span class="mute">${S.cfg.restDays} rest day${S.cfg.restDays === 1 ? "" : "s"} a week</span></div>
  <div class="card board">${rows.map((r, i) => `<div class="r">
    <span class="pos">${i + 1}</span>${avatar(r.m.username)}
    <div><div style="font-weight:700">${esc(r.m.username === S.me.username ? r.m.name + " (you)" : r.m.name)}</div><div class="mute">Best ${r.s.best} · ${r.wk} this week</div><div style="margin-top:4px">${r.today}</div></div>
    <div class="big ${r.s.current ? "" : "cold"}" aria-label="${r.s.current} day streak">${ic("flame")}${r.s.current}</div>
  </div>`).join("")}</div></section>
  <section class="sec"><div class="sechd"><h2>Your last 5 weeks</h2></div>
  <div class="card">${calendar()}
    <div class="stats"><div><b>${me.current}</b><span>Current</span></div><div><b>${me.best}</b><span>Best</span></div><div><b>${me.restLeft}</b><span>Rest days left</span></div></div>
  </div></section>
  <div class="btns sec"><button class="btn full" data-go="holidays">${ic("plane")}Holidays and breaks</button></div>`;
};
function weekStart(s) { const d = new Date(s + "T12:00:00Z"); const wd = (d.getUTCDay() + 6) % 7; return addDays(s, -wd); }
function calendar() {
  const u = S.me.username;
  const { workouts, holidays } = coveredDays(S.days[u] || {}, S.holidays.filter((h) => h.user === u));
  const pending = new Set(S.workouts.filter((w) => w.user === u && w.status === "pending").map((w) => w.date));
  const start = addDays(weekStart(S.today), -28);
  // replay the rest-day rule to mark which gaps were rest days
  const restDays = new Set(); let wk = null, used = 0, alive = false;
  for (let d = start; d <= S.today; d = addDays(d, 1)) {
    if (weekStart(d) !== wk) { wk = weekStart(d); used = 0; }
    if (workouts.has(d) || holidays.has(d)) alive = true;
    else if (d !== S.today) { if (alive && used < S.cfg.restDays) { used++; restDays.add(d); } else alive = false; }
  }
  let cells = ["M", "T", "W", "T", "F", "S", "S"].map((x) => `<div class="dh">${x}</div>`).join("");
  for (let i = 0; i < 35; i++) {
    const d = addDays(start, i);
    const cls = workouts.has(d) ? "w" : holidays.has(d) ? "h" : pending.has(d) ? "p" : restDays.has(d) ? "rest" : "";
    cells += `<div class="d ${cls} ${d === S.today ? "t" : ""} ${d > S.today ? "f" : ""}" title="${d}">${+d.slice(8)}</div>`;
  }
  return `<div class="cal">${cells}</div><div class="legend"><span><i style="background:var(--or)"></i>Workout</span><span><i style="background:color-mix(in srgb,var(--blue) 60%,var(--card2))"></i>Holiday</span><span><i style="box-shadow:inset 0 0 0 2px color-mix(in srgb,var(--or) 50%,transparent)"></i>Rest day</span><span><i class="p" style="background:repeating-linear-gradient(135deg,color-mix(in srgb,var(--or) 35%,var(--card2)) 0 4px,var(--card2) 4px 8px)"></i>Waiting</span></div>`;
}

/* ---------- plans ---------- */
function eventCard(e) {
  const d = new Date(e.date + "T12:00:00Z");
  const R = e.responses || {};
  const going = Object.entries(R).filter(([, x]) => x.r === "going").map(([u]) => u);
  const no = Object.entries(R).filter(([, x]) => x.r === "no").map(([u]) => u);
  const alts = Object.entries(R).filter(([, x]) => x.r === "alt");
  const waiting = S.members.filter((m) => !R[m.username]).map((m) => m.username);
  const mine = R[S.me.username];
  const canMove = e.by === S.me.username || S.me.role === "admin";
  const past = e.date < S.today;
  return `<article class="card"><div class="ev">
    <div class="dateblk"><div class="m">${d.toLocaleDateString("en-GB", { month: "short", timeZone: "UTC" })}</div><div class="dd">${d.getUTCDate()}</div><div class="wd">${d.toLocaleDateString("en-GB", { weekday: "short", timeZone: "UTC" })}</div></div>
    <div>
      <h3 class="row" style="gap:6px">${ic(actIcon(e.activity))}${esc(e.activity)}</h3>
      <p class="mute">${e.time ? ic("clock") + " " + esc(e.time) + " " : ""}${e.place ? ic("map-pin") + " " + esc(e.place) : ""}</p>
      <p class="mute">Suggested by ${esc(nameOf(e.by))}</p>
      ${e.note ? `<p class="note">${esc(e.note)}</p>` : ""}
      <div class="resp">
        ${going.map((u) => `<span class="chip ok">${ic("check")}${esc(nameOf(u))}</span>`).join("")}
        ${no.map((u) => `<span class="chip no">${ic("x")}${esc(nameOf(u))}</span>`).join("")}
        ${waiting.length && !past ? `<span class="chip" title="They get a reminder every hour until they reply">${waiting.length} not replied · reminded hourly</span>` : ""}
      </div>
    </div></div>
      ${alts.map(([u, x]) => `<div class="alt"><span>${ic("repeat")} <b>${esc(nameOf(u))}</b> ${u === S.me.username ? "suggested" : "suggests"} ${dayLabel(x.date)}${x.time ? " at " + esc(x.time) : ""}${x.note ? ": " + esc(x.note) : ""}</span>${canMove && !past ? `<button class="btn sm" data-ev="move|${e.id}|${x.date}|${esc(x.time || "")}">Move to this</button>` : ""}</div>`).join("")}
      ${past ? "" : `<div class="btns" style="margin-top:12px">
        <button class="btn sm ${mine && mine.r === "going" ? "ok" : ""}" data-ev="going|${e.id}">${ic("check")}I'm in</button>
        <button class="btn sm ${mine && mine.r === "alt" ? "on" : ""}" data-ev="alt|${e.id}">${ic("repeat")}Another time</button>
        <button class="btn sm no ${mine && mine.r === "no" ? "on" : ""}" data-ev="no|${e.id}">${ic("x")}Can't go</button>
      </div>`}
      ${canMove && !past ? `<div class="btns" style="margin-top:6px"><button class="btn ghost sm" data-ev="cancel|${e.id}">${ic("trash-2")}Cancel session</button></div>` : ""}
  </article>`;
}
VIEWS.plans = () => {
  const up = S.events.filter((e) => e.date >= S.today), past = S.events.filter((e) => e.date < S.today).reverse();
  return `
  <section class="sec"><div class="sechd"><h2>Plans</h2><button class="btn pri sm" data-x="newEvent">${ic("plus")}Suggest</button></div>
  ${up.length ? `<div class="stack">${up.map(eventCard).join("")}</div>` : `<div class="card empty">${ic("calendar-days")}<h3>Nothing planned</h3><p class="mute">Suggest a session and see who's in.</p></div>`}
  </section>
  ${past.length ? `<section class="sec"><details><summary>Past sessions (${past.length})</summary><div class="stack" style="margin-top:8px">${past.map(eventCard).join("")}</div></details></section>` : ""}`;
};

/* ---------- me, holidays, admin ---------- */
VIEWS.me = () => {
  const p = S.push.prefs;
  const pushOk = "serviceWorker" in navigator && "PushManager" in window;
  const iosNotInstalled = /iphone|ipad/i.test(navigator.userAgent) && !navigator.standalone;
  return `
  <section class="sec"><div class="row">${avatar(S.me.username)}<div><h2>${esc(S.me.name)}</h2><p class="mute">@${esc(S.me.username)}${S.me.role === "admin" ? " · admin" : ""}</p></div></div></section>
  <section class="sec card list">
    <button class="li btn ghost" style="width:100%;color:var(--ink)" data-go="holidays"><span class="row">${ic("plane")}Holidays and breaks</span>${S.holidays.filter((h) => h.status === "pending").length ? `<span class="chip wait">${S.holidays.filter((h) => h.status === "pending").length} waiting</span>` : ""}</button>
    ${S.me.role === "admin" ? `<button class="li btn ghost" style="width:100%;color:var(--ink)" data-go="admin"><span class="row">${ic("settings")}Admin: members and rules</span></button>` : ""}
  </section>
  <section class="sec"><div class="sechd"><h2>Notifications</h2></div><div class="card list">
    ${!pushOk ? `<p class="mute">This browser can't show notifications.</p>` : iosNotInstalled ? `<p class="tip">On iPhone, add this app to your Home Screen first (Share, then Add to Home Screen), open it from there, then turn notifications on here.</p>` : `
    <div class="li"><div><div style="font-weight:600">On this phone</div><div class="mute">New workouts to approve, plans and results</div></div><button class="sw" role="switch" aria-checked="${S.push.subs > 0 && localStorage.getItem("ss_push") === "1"}" aria-label="Notifications on this phone" data-x="push"></button></div>
    <div class="li"><div><div style="font-weight:600">Streak reminder</div><div class="mute">If you haven't logged by</div></div>
      <div class="row"><select class="in" style="width:auto;min-height:40px" data-x="hour" aria-label="Reminder time">${[17, 18, 19, 20, 21, 22].map((h) => `<option value="${h}" ${p.hour === h ? "selected" : ""}>${h}:00</option>`).join("")}</select>
      <button class="sw" role="switch" aria-checked="${p.remind}" aria-label="Streak reminder" data-x="remind"></button></div></div>`}
  </div></section>
  <section class="sec"><div class="sechd"><h2>Account</h2></div><div class="card">
    <div class="fld"><label class="f" for="nm">Display name</label><input class="in" id="nm" maxlength="30" value="${esc(S.me.name)}"></div>
    <div class="btns" style="margin-top:10px"><button class="btn" data-x="saveName">Save name</button></div>
    <details style="margin-top:12px"><summary>Change password</summary>
      <div class="fld"><label class="f" for="pw0">Current password</label><input class="in" id="pw0" type="password" autocomplete="current-password"></div>
      <div class="fld"><label class="f" for="pw1">New password (8+ characters)</label><input class="in" id="pw1" type="password" autocomplete="new-password"></div>
      <div class="btns" style="margin-top:10px"><button class="btn" data-x="savePw">Change password</button></div>
    </details>
  </div></section>
  <div class="btns sec"><button class="btn ghost full" data-x="logout">${ic("log-out")}Log out</button></div>`;
};
VIEWS.holidays = () => {
  const mine = S.holidays.filter((h) => h.user === S.me.username), rest = S.holidays.filter((h) => h.user !== S.me.username);
  return `
  <section class="sec"><button class="btn ghost sm" data-go="me">${ic("chevron-left")}Back</button></section>
  <section class="sec"><div class="sechd"><h2>Holidays and breaks</h2><button class="btn pri sm" data-x="newHoliday">${ic("plus")}Add</button></div>
    <p class="mute">Approved days keep your streak alive. Up to ${S.cfg.maxHoliday} days at a time.</p></section>
  <section class="sec"><div class="sechd"><h3>Yours</h3></div>${mine.length ? `<div class="stack">${mine.map((h) => holidayCard(h, false)).join("")}</div>` : `<p class="mute">None yet.</p>`}</section>
  <section class="sec"><div class="sechd"><h3>Everyone else</h3></div>${rest.length ? `<div class="stack">${rest.map((h) => holidayCard(h)).join("")}</div>` : `<p class="mute">None yet.</p>`}</section>`;
};
let adminUsers = null;
VIEWS.admin = () => {
  if (S.me.role !== "admin") return "";
  if (!adminUsers) { api("admin/users").then((d) => { adminUsers = d.users; if (tab === "admin") render(); }).catch((e) => toast(e.message)); }
  const c = S.cfg;
  return `
  <section class="sec"><button class="btn ghost sm" data-go="me">${ic("chevron-left")}Back</button></section>
  <section class="sec"><div class="sechd"><h2>Members</h2></div><div class="card list">
    ${(adminUsers || []).map((u) => `<div class="li"><div class="row">${avatar(u.username, "s")}<div><div style="font-weight:600">${esc(u.name)} ${u.disabled ? '<span class="chip no">Disabled</span>' : ""} ${u.role === "admin" ? '<span class="chip">Admin</span>' : ""}</div><div class="mute">@${esc(u.username)} · seen ${u.lastSeen ? ago(u.lastSeen) : "never"}</div></div></div>
      ${u.username === S.me.username ? "" : `<select class="in" style="width:auto;min-height:40px" data-x="userAction" data-u="${esc(u.username)}" aria-label="Actions for ${esc(u.name)}"><option value="">Manage</option><option value="reset">Reset password</option><option value="${u.disabled ? "enable" : "disable"}">${u.disabled ? "Enable" : "Disable"}</option><option value="${u.role === "admin" ? "member" : "admin"}">${u.role === "admin" ? "Remove admin" : "Make admin"}</option><option value="delete">Delete</option></select>`}</div>`).join("") || `<p class="mute">Loading…</p>`}
  </div>
  <details class="card" style="margin-top:12px"><summary>${ic("plus")}&nbsp;Add a member</summary>
    <div class="fld"><label class="f" for="au">Username (they log in with this)</label><input class="in" id="au" autocapitalize="none" autocomplete="off" placeholder="e.g. jamie"></div>
    <div class="fld"><label class="f" for="an">Display name</label><input class="in" id="an" placeholder="Jamie"></div>
    <div class="fld"><label class="f" for="ap">Password (8+ characters, they can change it)</label><input class="in" id="ap" autocomplete="off"></div>
    <div class="btns" style="margin-top:12px"><button class="btn pri" data-x="addUser">Add member</button></div>
  </details></section>
  <section class="sec"><div class="sechd"><h2>Rules</h2></div><div class="card">
    <div class="fld"><label class="f" for="cg">Group name</label><input class="in" id="cg" maxlength="30" value="${esc(c.groupName)}"></div>
    <div class="grid2" style="margin-top:14px">
      <div><label class="f" for="cn">Approvals needed</label><input class="in" id="cn" type="number" min="0" max="10" value="${c.need}"></div>
      <div><label class="f" for="cr">Rest days a week</label><input class="in" id="cr" type="number" min="0" max="6" value="${c.restDays}"></div>
      <div><label class="f" for="cb">Days back you can log</label><input class="in" id="cb" type="number" min="0" max="7" value="${c.backDays}"></div>
      <div><label class="f" for="cm">Longest holiday (days)</label><input class="in" id="cm" type="number" min="1" max="60" value="${c.maxHoliday}"></div>
    </div>
    <p class="mute" style="margin-top:10px">Approvals are capped at the number of other members. 0 means posts are approved straight away.</p>
    <div class="btns" style="margin-top:12px"><button class="btn pri" data-x="saveRules">Save rules</button></div>
  </div></section>`;
};

/* ---------- actions ---------- */
async function vote(b) {
  const [kind, id, v] = b.dataset.vote.split("|");
  const it = (kind === "w" ? allWorkouts() : S.holidays).find((x) => x.id === id);
  const mine = it && (it.votes || {})[S.me.username];
  const path = (kind === "w" ? "workouts/" : "holidays/") + id + "/vote";
  if (mine && mine.v === v) return act(b, () => api(path, { body: { v: null } }), "Vote removed");
  if (v === "up") return act(b, () => api(path, { body: { v: "up" } }), "Approved");
  sheet(`<h2>Deny this?</h2><div class="fld"><label class="f" for="why">Why? (optional, they'll see it)</label><input class="in" id="why" maxlength="200" placeholder="e.g. That photo's from last week"></div>
    <div class="btns" style="margin-top:16px"><button class="btn" data-close>Cancel</button><button class="btn no" id="dn">${ic("x")}Deny</button></div>`, (el, close) => {
    $("#dn", el).onclick = async (e) => { await act(e.currentTarget, () => api(path, { body: { v: "down", reason: $("#why", el).value } }), "Denied"); close(); };
  });
}
async function del(b) {
  const [kind, id] = b.dataset.del.split("|");
  if (!confirm(kind === "w" ? "Delete this workout and its photo?" : "Remove this holiday?")) return;
  await act(b, () => api((kind === "w" ? "workouts/" : "holidays/") + id, { method: "DELETE" }), "Deleted");
  older = older.filter((w) => w.id !== id);
}
async function evAction(b) {
  const [a, id, date, time] = b.dataset.ev.split("|");
  const e = S.events.find((x) => x.id === id);
  const mine = e && (e.responses || {})[S.me.username];
  if (a === "going" || a === "no") return act(b, () => api(`events/${id}/respond`, { body: { r: mine && mine.r === a ? null : a } }));
  if (a === "move") { if (confirm(`Move to ${dayLabel(date)}${time ? " at " + time : ""}? Everyone will be asked again.`)) return act(b, () => api(`events/${id}/move`, { body: { date, time } }), "Moved, everyone's been told"); return; }
  if (a === "cancel") { if (confirm("Cancel this session?")) return act(b, () => api(`events/${id}`, { method: "DELETE" }), "Cancelled"); return; }
  if (a === "alt") sheet(`<h2>Suggest another time</h2>
    <div class="grid2"><div><label class="f" for="ad">Date</label><input class="in" id="ad" type="date" min="${S.today}" value="${e.date}"></div><div><label class="f" for="at">Time</label><input class="in" id="at" type="time" value="${esc(e.time || "")}"></div></div>
    <div class="fld"><label class="f" for="anote">Note (optional)</label><input class="in" id="anote" maxlength="200" placeholder="e.g. I'm at work till 6"></div>
    <p class="err" id="aerr"></p>
    <div class="btns" style="margin-top:12px"><button class="btn" data-close>Cancel</button><button class="btn pri" id="asend">Send suggestion</button></div>`, (el, close) => {
    $("#asend", el).onclick = async (ev) => {
      const btn = ev.currentTarget; btn.disabled = true;
      try { await api(`events/${id}/respond`, { body: { r: "alt", date: $("#ad", el).value, time: $("#at", el).value, note: $("#anote", el).value } }); close(); toast("Suggestion sent"); await load(); }
      catch (err) { $("#aerr", el).textContent = err.message; btn.disabled = false; }
    };
  });
}
const EXTRA = {
  async older(b) {
    b.disabled = true;
    try {
      const base = olderMonth || S.today.slice(0, 7);
      const d = new Date(base + "-15T12:00:00Z"); d.setUTCMonth(d.getUTCMonth() - (olderMonth ? 1 : 2));
      olderMonth = d.toISOString().slice(0, 7);
      const r = await api("workouts?month=" + olderMonth);
      older = older.concat(r.workouts);
      render();
      toast(r.workouts.length ? `Loaded ${new Date(olderMonth + "-15").toLocaleDateString("en-GB", { month: "long", year: "numeric" })}` : "Nothing older in " + new Date(olderMonth + "-15").toLocaleDateString("en-GB", { month: "long" }));
    } catch (e) { toast(e.message); b.disabled = false; }
  },
  newEvent: () => openEvent(),
  newHoliday: () => openHoliday(),
  async push(b) {
    const on = b.getAttribute("aria-checked") === "true";
    try {
      const reg = await navigator.serviceWorker.ready;
      if (on) {
        const sub = await reg.pushManager.getSubscription();
        if (sub) { await api("push", { body: { remove: sub.endpoint } }); await sub.unsubscribe(); }
        localStorage.removeItem("ss_push"); toast("Notifications off");
      } else {
        if ((await Notification.requestPermission()) !== "granted") return toast("Notifications are blocked in your settings");
        const { key } = await api("push");
        const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64(key) });
        await api("push", { body: { sub: sub.toJSON() } });
        localStorage.setItem("ss_push", "1"); toast("Notifications on");
      }
      await load();
    } catch (e) { toast(e.message || "Couldn't change notifications"); }
  },
  remind: (b) => act(null, () => api("push", { body: { prefs: { remind: b.getAttribute("aria-checked") !== "true" } } })),
  hour: (b) => { b.onchange = () => act(null, () => api("push", { body: { prefs: { hour: +b.value } } }), "Reminder time saved"); },
  saveName: (b) => act(b, () => api("account", { body: { name: $("#nm").value } }), "Name saved"),
  savePw: (b) => act(b, () => api("account", { body: { current: $("#pw0").value, next: $("#pw1").value } }), "Password changed"),
  async logout() { await api("logout", { body: {} }).catch(() => {}); S = null; renderLogin(); },
  addUser: (b) => act(b, async () => { await api("admin/users", { body: { username: $("#au").value, name: $("#an").value, password: $("#ap").value } }); adminUsers = null; }, "Member added. Send them their username and password."),
  saveRules: (b) => act(b, () => api("admin/settings", { body: { groupName: $("#cg").value, need: +$("#cn").value, restDays: +$("#cr").value, backDays: +$("#cb").value, maxHoliday: +$("#cm").value } }), "Rules saved"),
  userAction(sel) {
    sel.onchange = async () => {
      const u = sel.dataset.u, a = sel.value; sel.value = "";
      let body = null;
      if (a === "reset") { const pw = prompt("New password for " + u + " (8+ characters):"); if (!pw) return; body = { password: pw }; }
      if (a === "disable" || a === "enable") body = { disabled: a === "disable" };
      if (a === "admin" || a === "member") body = { role: a };
      if (a === "delete") { if (!confirm(`Delete ${u}? Their login goes; their past posts stay.`)) return; return act(null, async () => { await api("admin/users/" + encodeURIComponent(u), { method: "DELETE" }); adminUsers = null; }, "Deleted"); }
      if (body) act(null, async () => { await api("admin/users/" + encodeURIComponent(u), { body }); adminUsers = null; }, "Saved");
    };
  },
};
// select elements need their change handler bound on render, not on click
const _bind = bind;
bind = function () { _bind(); app.querySelectorAll("select[data-x]").forEach((s) => { s.onclick = null; EXTRA[s.dataset.x](s); }); };
const b64 = (s) => { const p = "=".repeat((4 - (s.length % 4)) % 4); const r = atob((s + p).replace(/-/g, "+").replace(/_/g, "/")); return Uint8Array.from(r, (c) => c.charCodeAt(0)); };

/* ---------- sheets ---------- */
function sheet(html, setup) {
  const scrim = document.createElement("div"); scrim.className = "scrim";
  const el = document.createElement("div"); el.className = "sheet"; el.setAttribute("role", "dialog"); el.setAttribute("aria-modal", "true");
  el.innerHTML = `<div class="grab"></div>` + html;
  document.body.append(scrim, el);
  const prev = document.activeElement;
  const close = () => { if (closeOpenSheet === close) closeOpenSheet = null; el.classList.remove("open"); scrim.classList.remove("open"); document.removeEventListener("keydown", onKey); setTimeout(() => { el.remove(); scrim.remove(); }, 280); prev && prev.focus && prev.focus(); };
  const onKey = (e) => { if (e.key === "Escape") close(); };
  document.addEventListener("keydown", onKey);
  scrim.onclick = close;
  el.querySelectorAll("[data-close]").forEach((b) => b.onclick = close);
  requestAnimationFrame(() => { el.classList.add("open"); scrim.classList.add("open"); const f = el.querySelector("input:not([type=file]),select,textarea,button:not([data-close])"); f && f.focus({ preventScroll: true }); });
  setup && setup(el, close);
  closeOpenSheet = close;
  return close;
}
function viewPhoto(id) {
  const v = document.createElement("div"); v.className = "viewer"; v.setAttribute("role", "dialog");
  v.innerHTML = `<img src="/api/photo/${esc(id)}" alt="Workout photo"><button aria-label="Close">${ic("x")}</button>`;
  const close = () => { v.remove(); document.removeEventListener("keydown", k); };
  const k = (e) => { if (e.key === "Escape") close(); };
  v.onclick = close; document.addEventListener("keydown", k); document.body.append(v); v.querySelector("button").focus();
}

// Shrinks a photo to at most 1280px on the long side as a JPEG, so uploads are quick and storage stays small.
async function shrink(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((ok, bad) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => bad(new Error("Couldn't read that photo. Try another one.")); i.src = url; });
    const k = Math.min(1, 1280 / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement("canvas"); c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k);
    c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
    return c.toDataURL("image/jpeg", 0.8);
  } finally { URL.revokeObjectURL(url); }
}

function openLog() {
  const days = Array.from({ length: S.cfg.backDays + 1 }, (_, i) => addDays(S.today, -i));
  let activity = localStorage.getItem("ss_last") || "Gym", date = S.today, photo = null;
  sheet(`<h2>Log a workout</h2>
    <label class="photo" id="ph">${ic("camera")}<span><b>Add a photo</b><br><span class="mute">Proof for the squad: you at the gym, your watch, the pitch</span></span>
      <input type="file" accept="image/*" id="file" aria-label="Add a photo"></label>
    <div class="fld"><span class="f" style="display:block;font-weight:600;font-size:14px;margin-bottom:6px">Activity</span>
      <div class="opts" id="acts">${ACTS.map(([n, i]) => `<button type="button" class="opt" aria-pressed="${n === activity}" data-a="${esc(n)}">${ic(i)}${esc(n)}</button>`).join("")}
      <button type="button" class="opt" aria-pressed="${!ACTS.some(([n]) => n === activity)}" data-a="__other">${ic("sparkles")}Other</button></div>
      <input class="in ${ACTS.some(([n]) => n === activity) ? "hide" : ""}" id="otherAct" maxlength="40" placeholder="What did you do?" value="${ACTS.some(([n]) => n === activity) ? "" : esc(activity)}" style="margin-top:8px" aria-label="Other activity">
    </div>
    ${days.length > 1 ? `<div class="fld"><span class="f" style="display:block;font-weight:600;font-size:14px;margin-bottom:6px">When</span><div class="opts" id="days">${days.map((d) => `<button type="button" class="opt" aria-pressed="${d === date}" data-d="${d}">${dayLabel(d)}</button>`).join("")}</div></div>` : ""}
    <div class="grid2 fld"><div><label class="f" for="mins">Minutes (optional)</label><input class="in" id="mins" type="number" inputmode="numeric" min="1" max="600" placeholder="45"></div><div></div></div>
    <div class="fld"><label class="f" for="note">Note (optional)</label><textarea class="in" id="note" maxlength="280" placeholder="Leg day. Never again."></textarea></div>
    <p class="err" id="err"></p>
    <button class="btn pri full" id="send" style="margin-top:8px">${ic("check")}Post for approval</button>`, (el, close) => {
    $("#file", el).onchange = async (e) => {
      const f = e.target.files[0]; if (!f) return;
      $("#err", el).textContent = "";
      try { photo = await shrink(f); $("#ph", el).querySelector("img")?.remove(); const i = new Image(); i.src = photo; i.alt = "Your photo"; $("#ph", el).prepend(i); }
      catch (err) { $("#err", el).textContent = err.message; }
    };
    el.querySelectorAll("[data-a]").forEach((b) => b.onclick = () => {
      el.querySelectorAll("[data-a]").forEach((x) => x.setAttribute("aria-pressed", x === b));
      const other = b.dataset.a === "__other";
      $("#otherAct", el).classList.toggle("hide", !other);
      if (other) $("#otherAct", el).focus(); else activity = b.dataset.a;
    });
    el.querySelectorAll("[data-d]").forEach((b) => b.onclick = () => { el.querySelectorAll("[data-d]").forEach((x) => x.setAttribute("aria-pressed", x === b)); date = b.dataset.d; });
    $("#send", el).onclick = async (e) => {
      const btn = e.currentTarget;
      const otherOn = !$("#otherAct", el).classList.contains("hide");
      const a = otherOn ? $("#otherAct", el).value.trim() : activity;
      if (!photo) return ($("#err", el).textContent = "Add a photo first. It's how the squad approves it.");
      if (!a) return ($("#err", el).textContent = "Say what you did.");
      btn.disabled = true; btn.innerHTML = "Posting…";
      try {
        const r = await api("workouts", { body: { activity: a, date, minutes: +$("#mins", el).value || 0, note: $("#note", el).value, photo } });
        localStorage.setItem("ss_last", a);
        close(); toast(r.workout.status === "approved" ? "Posted and approved" : "Posted. Waiting for the squad to approve");
        tab = "feed"; history.replaceState(null, "", "#feed"); await load();
      } catch (err) { $("#err", el).textContent = err.message; btn.disabled = false; btn.innerHTML = `${ic("check")}Post for approval`; }
    };
  });
}
function openEvent() {
  sheet(`<h2>Suggest a session</h2>
    <div class="fld"><span class="f" style="display:block;font-weight:600;font-size:14px;margin-bottom:6px">Activity</span>
      <div class="opts" id="eacts">${ACTS.map(([n, i], k) => `<button type="button" class="opt" aria-pressed="${k === 3}" data-a="${esc(n)}">${ic(i)}${esc(n)}</button>`).join("")}
      <button type="button" class="opt" aria-pressed="false" data-a="__other">${ic("sparkles")}Other</button></div>
      <input class="in hide" id="eother" maxlength="40" placeholder="What are we doing?" style="margin-top:8px" aria-label="Other activity"></div>
    <div class="grid2 fld"><div><label class="f" for="ed">Date</label><input class="in" id="ed" type="date" min="${S.today}" value="${addDays(S.today, 1)}"></div><div><label class="f" for="et">Time</label><input class="in" id="et" type="time" value="19:00"></div></div>
    <div class="fld"><label class="f" for="ep">Where (optional)</label><input class="in" id="ep" maxlength="80" placeholder="e.g. Leisure centre"></div>
    <div class="fld"><label class="f" for="en">Note (optional)</label><textarea class="in" id="en" maxlength="280" placeholder="Bring a ball"></textarea></div>
    <p class="err" id="eerr"></p>
    <button class="btn pri full" id="esend" style="margin-top:8px">Send to the squad</button>`, (el, close) => {
    let a = ACTS[3][0];
    el.querySelectorAll("[data-a]").forEach((b) => b.onclick = () => {
      el.querySelectorAll("[data-a]").forEach((x) => x.setAttribute("aria-pressed", x === b));
      const other = b.dataset.a === "__other"; $("#eother", el).classList.toggle("hide", !other);
      if (other) $("#eother", el).focus(); else a = b.dataset.a;
    });
    $("#esend", el).onclick = async (e) => {
      const btn = e.currentTarget; btn.disabled = true;
      const activity = $("#eother", el).classList.contains("hide") ? a : $("#eother", el).value.trim();
      try { await api("events", { body: { activity, date: $("#ed", el).value, time: $("#et", el).value, place: $("#ep", el).value, note: $("#en", el).value } }); close(); toast("Sent. Everyone's been asked"); await load(); }
      catch (err) { $("#eerr", el).textContent = err.message; btn.disabled = false; }
    };
  });
}
function openHoliday() {
  sheet(`<h2>Add a holiday or break</h2>
    <div class="fld"><div class="opts" id="hk">${Object.entries(HOL).map(([k, [l, i]], n) => `<button type="button" class="opt" aria-pressed="${n === 0}" data-k="${k}">${ic(i)}${l}</button>`).join("")}</div></div>
    <div class="grid2 fld"><div><label class="f" for="hf">From</label><input class="in" id="hf" type="date" min="${addDays(S.today, -7)}" value="${S.today}"></div><div><label class="f" for="ht">To</label><input class="in" id="ht" type="date" min="${addDays(S.today, -7)}" value="${addDays(S.today, 6)}"></div></div>
    <div class="fld"><label class="f" for="hr">Note for the squad (optional)</label><input class="in" id="hr" maxlength="200" placeholder="e.g. Tenerife, back on the 2nd"></div>
    <p class="mute" style="margin-top:8px">The squad needs to approve it. Up to ${S.cfg.maxHoliday} days.</p>
    <p class="err" id="herr"></p>
    <button class="btn pri full" id="hsend" style="margin-top:8px">Ask the squad</button>`, (el, close) => {
    let kind = "holiday";
    el.querySelectorAll("[data-k]").forEach((b) => b.onclick = () => { el.querySelectorAll("[data-k]").forEach((x) => x.setAttribute("aria-pressed", x === b)); kind = b.dataset.k; });
    $("#hsend", el).onclick = async (e) => {
      const btn = e.currentTarget; btn.disabled = true;
      try { const r = await api("holidays", { body: { kind, from: $("#hf", el).value, to: $("#ht", el).value, reason: $("#hr", el).value } }); close(); toast(r.holiday.status === "approved" ? "Approved" : "Sent for approval"); await load(); }
      catch (err) { $("#herr", el).textContent = err.message; btn.disabled = false; }
    };
  });
}

/* ---------- login ---------- */
function renderLogin(msg = "") {
  app.innerHTML = `<main class="login"><form class="card" id="lf">
    <img class="logo" src="/icons/logo.svg" alt="">
    <h1>Squad Streak</h1><p class="mute" style="margin-bottom:18px">Log in with the details from your group admin.</p>
    <div class="fld"><label class="f" for="u">Username</label><input class="in" id="u" autocomplete="username" autocapitalize="none" required></div>
    <div class="fld"><label class="f" for="p">Password</label><input class="in" id="p" type="password" autocomplete="current-password" required></div>
    <p class="err" id="lerr">${esc(msg)}</p>
    <button class="btn pri full" style="margin-top:8px">Log in</button>
  </form></main>`;
  $("#lf").onsubmit = async (e) => {
    e.preventDefault();
    const btn = e.target.querySelector("button"); btn.disabled = true;
    try { await api("login", { body: { username: $("#u").value, password: $("#p").value } }); await load(); route(); }
    catch (err) { $("#lerr").textContent = err.message; btn.disabled = false; }
  };
}

if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js").catch(() => {});
(async () => {
  try { await load(); route(); } catch (e) { if (!S) renderLogin(); }
})();
