// Squad Streak front end. Camera-first and simple: Feed, Streaks, (camera), Plans, Me.
import { streak, coveredDays, daysIn } from "/streak.js";
import { BADGES, REACTIONS } from "/badges.js";

const $ = (s, el = document) => el.querySelector(s);
const app = $("#app");
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const ic = (n, cls = "") => `<svg class="i ${cls}" aria-hidden="true"><use href="/sprite.svg#${n}"/></svg>`;

// Optional workout types. Anything else goes in the caption.
const TYPES = [
  ["Gym", "dumbbell"], ["Legs", "dumbbell"], ["Upper body", "dumbbell"], ["Cardio", "heart-pulse"], ["Running", "footprints"],
  ["Swimming", "waves"], ["Football", "volleyball"], ["Badminton", "feather"], ["Cycling", "bike"], ["Walking", "footprints"], ["Class", "activity"],
];
const typeIcon = (a) => (TYPES.find(([n]) => n.toLowerCase() === String(a).toLowerCase()) || [0, "activity"])[1];
const OFF = { holiday: ["Holiday", "plane"], ill: ["Illness", "thermometer"], injury: ["Injury", "bandage"], save: ["Streak save", "shield-check"] };
const NOTIFS = [
  ["warn6", "6pm warning", "If your streak ends at midnight"],
  ["warn10", "10pm warning", "Last call before midnight"],
  ["lastRest", "Last rest day used", "So you know you can't miss another day this week"],
  ["timeOffEnd", "Time off ending", "On the last day of your time off"],
  ["friends", "Friends at risk", "When a friend's streak is about to end, so you can nudge them"],
  ["summary", "Daily summary", "Who trained today, at 9pm"],
];

let S = null, older = [], olderMonth = null, tab = "feed";

// Appearance: follow the phone (default), or always light or dark. Remembered on this device.
const getTheme = () => { try { return localStorage.getItem("ss_theme") || "system"; } catch { return "system"; } };
function applyTheme(t) { if (t === "light" || t === "dark") document.documentElement.dataset.theme = t; else delete document.documentElement.dataset.theme; }
applyTheme(getTheme());

/* ---------- api ---------- */
async function api(path, opts = {}) {
  const r = await fetch("/api/" + path, {
    method: opts.method || (opts.body ? "POST" : "GET"),
    headers: { "content-type": "application/json", "x-requested-with": "squad" },
    body: opts.body ? JSON.stringify(opts.body) : undefined, credentials: "same-origin",
  });
  let d = {}; try { d = await r.json(); } catch {}
  if (r.status === 401 && path !== "login") { S = null; renderLogin(); throw new Error(d.error || "Please log in"); }
  if (!r.ok) throw new Error(d.error || "Something went wrong");
  return d;
}
function toast(msg) { const t = $("#toast"); t.textContent = msg; t.classList.add("show"); clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove("show"), 2600); }
async function act(btn, fn, okMsg) {
  if (btn) btn.disabled = true;
  try { await fn(); if (okMsg) toast(okMsg); await load(); } catch (e) { toast(e.message); } finally { if (btn) btn.disabled = false; }
}

/* ---------- helpers ---------- */
const member = (u) => S.members.find((m) => m.username === u) || { username: u, name: u, color: "#888" };
const nameOf = (u) => (u === S.me.username ? "You" : member(u).name);
// PBs are typed as text ("Bench 95kg"). Weights in them are shown in each person's chosen units.
const units = () => (S.me && S.me.units) || "kg";
const pbText = (t) => String(t || "").replace(/(\d+(?:\.\d+)?)\s*(kgs?|kilos?|kilograms?|lbs?|pounds?)\b/gi, (all, n, u) => {
  const isKg = /^k/i.test(u), want = units();
  if ((isKg && want === "kg") || (!isKg && want === "lb")) return all;
  const v = isKg ? parseFloat(n) * 2.20462 : parseFloat(n) / 2.20462;
  return (isKg ? Math.round(v) : Math.round(v * 2) / 2) + want;
});
const avatarUrl = (u, v) => `/api/avatar/${encodeURIComponent(u)}?v=${encodeURIComponent(v)}`;
const avatar = (u, s = "") => { const m = member(u); return `<span class="av ${s} ${m.avatar ? "pic" : ""}" style="background-color:${esc(m.color || "#888")}${m.avatar ? `;background-image:url('${avatarUrl(u, m.avatar)}')` : ""}" aria-hidden="true">${m.avatar ? "" : esc((m.name || u)[0].toUpperCase())}</span>`; };
const addDays = (s, n) => { const d = new Date(s + "T12:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const dayLabel = (s) => s === S.today ? "Today" : s === addDays(S.today, -1) ? "Yesterday" : s === addDays(S.today, 1) ? "Tomorrow"
  : new Date(s + "T12:00:00Z").toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
const ago = (t) => { const m = Math.round((Date.now() - t) / 60e3); return m < 1 ? "now" : m < 60 ? m + "m" : m < 1440 ? Math.round(m / 60) + "h" : Math.round(m / 1440) + "d"; };
const others = (u) => S.members.filter((m) => m.username !== u).length;
const majority = (n) => (n > 0 ? Math.floor(n / 2) + 1 : 0);
const needFor = (kind, owner) => kind === "h" ? majority(others(owner)) : Math.min(S.cfg.need, others(owner));
const weekStart = (s) => { const d = new Date(s + "T12:00:00Z"); return addDays(s, -((d.getUTCDay() + 6) % 7)); };
const allWorkouts = () => [...S.workouts, ...older];
function status(u) {
  const s = streak(S.days[u] || {}, S.holidays.filter((h) => h.user === u), S.today, S.cfg.restDays);
  const off = S.holidays.some((h) => h.user === u && h.status === "approved" && h.from <= S.today && h.to >= S.today);
  const pending = S.workouts.some((w) => w.user === u && w.date === S.today && w.status === "pending");
  const atRisk = s.current > 0 && !s.todayDone && !pending && !off && s.restLeft === 0;
  return { ...s, off, pending, atRisk, state: s.todayDone ? "done" : off ? "off" : pending ? "pending" : atRisk ? "risk" : "todo" };
}
const needsMyVote = () => [
  ...S.workouts.filter((w) => w.status === "pending" && w.user !== S.me.username && !(w.votes || {})[S.me.username]).map((w) => ["w", w]),
  ...S.holidays.filter((h) => h.status === "pending" && h.user !== S.me.username && !(h.votes || {})[S.me.username]).map((h) => ["h", h]),
];
const openPlans = () => S.events.filter((e) => e.date >= S.today && !(e.responses || {})[S.me.username]).length;
const closesIn = (h) => { const left = h.created + 48 * 3600e3 - Date.now(); return left <= 0 ? "Voting closed" : left < 3600e3 ? `${Math.ceil(left / 60e3)}m left to vote` : `${Math.floor(left / 3600e3)}h left to vote`; };

/* ---------- load and route ---------- */
async function load() { S = await api("state"); render(); }
let closeOpenSheet = null;
function go(t) { if (t === "streaks") board = "now"; if (location.hash !== "#" + t) location.hash = t; else route(); }
function route() {
  if (closeOpenSheet) closeOpenSheet();
  const h = (location.hash || "#feed").slice(1);
  if (!S) return;
  if (h === "log") { history.replaceState(null, "", "#" + tab); openCamera(); return; }
  if (h.startsWith("join/")) { history.replaceState(null, "", "#feed"); }
  tab = ["feed", "streaks", "plans", "me", "timeoff", "rules", "admin"].includes(h) ? h : "feed";
  render(); window.scrollTo(0, 0);
}
addEventListener("hashchange", route);
const idle = () => !document.hidden && S && !$(".sheet.open") && !$(".cam");
document.addEventListener("visibilitychange", () => { if (idle()) load().catch(() => {}); });
setInterval(() => { if (idle()) load().catch(() => {}); }, 60e3);

/* ---------- shell ---------- */
function render() {
  const st = status(S.me.username), votes = needsMyVote().length, plans = openPlans();
  const tb = (id, label, icon, badge, also = []) => `<button class="tab" data-go="${id}" aria-label="${label}" ${tab === id || also.includes(tab) ? 'aria-current="page"' : ""}>${ic(icon)}${badge ? `<span class="dot">${badge}</span>` : ""}</button>`;
  app.innerHTML = `
  <header class="top"><div class="wrap">
    <span class="grp">${esc(S.cfg.groupName)}</span>
    <button class="mystreak ${st.current ? "" : "cold"} ${st.atRisk ? "risk" : ""}" data-go="streaks" aria-label="Your streak: ${st.current} days">${ic("flame")}<b>${st.current}</b></button>
  </div></header>
  <main class="wrap" id="main">${VIEWS[tab]()}</main>
  <nav class="tabs" aria-label="Main"><div class="wrap">
    ${tb("feed", "Feed", "house", votes)}${tb("streaks", "Streaks", "trophy", 0, ["rules"])}
    <div><button class="shutter ${st.todayDone ? "done" : ""}" data-cam aria-label="Take a workout photo">${ic(st.todayDone ? "check" : "camera")}</button></div>
    ${tb("plans", "Plans", "calendar-days", plans)}${tb("me", "Me", "user-round", 0, ["timeoff", "admin"])}
  </div></nav>`;
  bind();
  if (liveSheet) liveSheet();
}
let liveSheet = null; // a sheet that redraws itself after each refresh (a profile)
function bind(root = app, self = null) {
  const on = (sel, fn) => root.querySelectorAll(sel).forEach((b) => b.onclick = () => fn(b));
  on("[data-go]", (b) => go(b.dataset.go));
  on("[data-cam]", () => openCamera());
  on("[data-photo]", (b) => viewPhoto(b.dataset.photo));
  on("[data-vote]", vote);
  on("[data-del]", del);
  on("[data-ev]", evAction);
  on("[data-who]", (b) => { if (b.dataset.who !== self) openFriend(b.dataset.who); });
  on("[data-story]", (b) => openStory(b.dataset.story));
  on("[data-tagok]", (b) => { const [id, y] = b.dataset.tagok.split("|"); act(b, () => api(`workouts/${id}/tag`, { body: { yes: y === "1" } }), y === "1" ? "Counted for your streak too 🔥" : "Removed"); });
  on("[data-att]", (b) => openAttendance(b.dataset.att));
  on("[data-pollv]", (b) => { const [id, i] = b.dataset.pollv.split("|"); const p = S.polls.find((x) => x.id === id); act(null, () => api(`polls/${id}/vote`, { body: { i: p && p.votes[S.me.username] === +i ? null : +i } })); });
  on("[data-react]", react);
  on("[data-who-reacted]", (b) => openReactions(...b.dataset.whoReacted.split("|")));
  root.querySelectorAll("[data-react]").forEach((b) => {
    let t = null;
    const startHold = () => { t = setTimeout(() => { b.dataset.held = "1"; openReactions(...b.dataset.react.split("|")); }, 450); };
    const stopHold = () => clearTimeout(t);
    b.addEventListener("pointerdown", startHold); ["pointerup", "pointerleave", "pointercancel"].forEach((ev) => b.addEventListener(ev, stopHold));
    b.addEventListener("contextmenu", (e) => e.preventDefault());
  });
  on("[data-comments]", (b) => openComments(...b.dataset.comments.split("|")));
  on("[data-nudge]", (b) => act(b, () => api("nudge/" + b.dataset.nudge, { body: {} }), "Nudge sent 👊"));
  on("[data-x]", (b) => EXTRA[b.dataset.x](b));
  root.querySelectorAll("select[data-x]").forEach((s) => { s.onclick = null; EXTRA[s.dataset.x](s); });
}

/* ---------- feed ---------- */
function ring(u) {
  const s = status(u);
  return `<button class="story ${s.state}" data-story="${esc(u)}" aria-label="${esc(member(u).name)}: ${s.current} day streak, ${s.state === "done" ? "trained today" : s.state === "risk" ? "streak at risk" : s.state === "off" ? "on time off" : "not posted yet"}">
    <span class="ring">${avatar(u)}</span><span class="nm">${esc(u === S.me.username ? "You" : member(u).name)}</span><span class="sk">${ic("flame")}${s.current}</span></button>`;
}
function voteBar(kind, it) {
  const v = Object.entries(it.votes || {}), ups = v.filter(([, x]) => x.v === "up").length;
  const mine = (it.votes || {})[S.me.username], own = it.user === S.me.username;
  const closed = kind === "h" && Date.now() - it.created >= 48 * 3600e3;
  const st = it.status === "approved" ? `<span class="chip ok">${ic("check")}Approved</span>` : it.status === "denied" ? `<span class="chip no">${ic("x")}${it.closed ? "Not approved, voting closed" : "Not approved"}</span>` : `<span class="chip wait">${ups}/${needFor(kind, it.user)} yes${kind === "h" ? " · " + closesIn(it) : ""}</span>`;
  const btns = own || closed ? "" : `<div class="vb">
    <button class="round yes ${mine && mine.v === "up" ? "on" : ""}" data-vote="${kind}|${it.id}|up" aria-label="Approve" aria-pressed="${!!(mine && mine.v === "up")}">${ic("check")}</button>
    <button class="round no ${mine && mine.v === "down" ? "on" : ""}" data-vote="${kind}|${it.id}|down" aria-label="Deny" aria-pressed="${!!(mine && mine.v === "down")}">${ic("x")}</button></div>`;
  const who = v.length ? `<div class="voters">${v.map(([u, x]) => `<span class="${x.v === "up" ? "y" : "n"}">${esc(nameOf(u))}${x.reason ? ": " + esc(x.reason) : ""}</span>`).join(" · ")}</div>` : "";
  return `<div class="bar">${btns}${st}</div>${who}`;
}
function tagLine(w) {
  const T = Object.entries(w.tags || {}).filter(([, v]) => v !== "no");
  if (!T.length) return "";
  const mine = (w.tags || {})[S.me.username];
  return `<p class="tags">${ic("users")} with ${T.map(([u, v]) => `<b class="${v === "yes" ? "" : "unconf"}">${esc(nameOf(u))}</b>`).join(", ")}${T.some(([, v]) => v === "pending") ? ` <span class="mute small">(waiting to confirm)</span>` : ""}</p>
    ${mine === "pending" ? `<div class="tagask"><span>Did you train together?</span><button class="btn sm pri" data-tagok="${w.id}|1">Yes, count it</button><button class="btn sm ghost" data-tagok="${w.id}|0">Not me</button></div>` : ""}`;
}
function post(w) {
  const canDel = w.user === S.me.username || S.me.role === "admin";
  return `<article class="post ${w.pb ? "pb" : ""}">
    ${w.pb ? `<div class="pbbanner">🏆 New PB · ${esc(pbText(w.pb))}</div>` : ""}
    <div class="ph-hd"><button class="who" data-who="${esc(w.user)}">${avatar(w.user, "s")}<b>${esc(nameOf(w.user))}</b></button><span class="mute">${dayLabel(w.date)} · ${ago(w.created)}</span>
      ${canDel ? `<button class="iconbtn" data-del="w|${w.id}" aria-label="Delete this post">${ic("trash-2")}</button>` : ""}</div>
    <button class="ph" data-photo="${esc(w.photo)}" aria-label="Open photo"><img src="/api/photo/${esc(w.photo)}" alt="${esc(nameOf(w.user))}'s workout photo" loading="lazy" decoding="async">
      ${w.activity && w.activity !== "Workout" ? `<span class="tag">${ic(typeIcon(w.activity))}${esc(w.activity)}</span>` : ""}</button>
    <div class="pb">
      <div class="stat3"><span><small>Workout</small><b>${esc(w.activity || "Workout")}</b></span><span><small>Taken</small><b>${new Date(w.takenAt || w.created).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/London" })}</b></span>
        <span><small>Streak</small><b class="fire">${ic("flame")}${w.status === "approved" ? streak(S.days[w.user] || {}, S.holidays.filter((h) => h.user === w.user), w.date, S.cfg.restDays).current : "–"}</b></span></div>
      ${w.note ? `<p class="cap"><b>${esc(nameOf(w.user))}</b> ${esc(w.note)}</p>` : ""}
      ${tagLine(w)}
      ${w.status === "pending" ? voteBar("w", w) : `<p class="vstate ${w.status}">${w.status === "approved" ? ic("check") + "Approved" : ic("x") + "Not approved"}${Object.values(w.votes || {}).some((x) => x.reason) ? ": " + esc(Object.values(w.votes).filter((x) => x.reason).map((x) => x.reason).join(", ")) : ""}</p>`}
      ${social("w", w)}</div>
  </article>`;
}
function timeOffCard(h) {
  const [label, icon] = OFF[h.kind] || OFF.holiday, n = Math.round((Date.parse(h.to) - Date.parse(h.from)) / 864e5) + 1;
  const canDel = (h.user === S.me.username && (h.status !== "approved" || h.from > S.today)) || S.me.role === "admin";
  return `<article class="card off">
    <div class="row sp"><button class="who" data-who="${esc(h.user)}">${avatar(h.user, "s")}<b>${esc(nameOf(h.user))}</b></button>
      ${canDel ? `<button class="iconbtn" data-del="h|${h.id}" aria-label="Remove this time off">${ic("trash-2")}</button>` : ""}</div>
    <p class="offline">${ic(icon)} <b>${label}</b> · ${dayLabel(h.from)}${h.to !== h.from ? " to " + dayLabel(h.to) : ""} · ${n} day${n > 1 ? "s" : ""}</p>
    ${h.reason ? `<p class="cap">${esc(h.reason)}</p>` : ""}
    ${voteBar("h", h)}
  </article>`;
}
// Reactions (Strava's kudos) and comments, kept quiet like Instagram: one 🔥 button and a comment icon.
// Tap 🔥 to react; press and hold it (or tap the count) to pick another reaction and see who reacted.
function social(kind, it, slim = false) {
  const R = it.reactions || {}, mine = R[S.me.username], total = Object.keys(R).length;
  const top = [...new Set(Object.values(R))].slice(0, 3).join("");
  const n = (it.comments || []).length, last = (it.comments || []).slice(-2);
  return `<div class="soc ${slim ? "slim" : ""}">
    <button class="kudos ${mine ? "on" : ""}" data-react="${kind}|${it.id}" aria-label="${mine ? "Remove your reaction" : "React"}" aria-pressed="${!!mine}">${mine || ic("flame")}</button>
    <button class="kudos" data-comments="${kind}|${it.id}" aria-label="Comments">${ic("message-circle")}${n ? `<small>${n}</small>` : ""}</button>
    ${total ? `<button class="rsum" data-who-reacted="${kind}|${it.id}" aria-label="${total} reaction${total > 1 ? "s" : ""}">${top} <small>${total}</small></button>` : ""}
  </div>
  ${!slim && last.length ? `<button class="peek" data-comments="${kind}|${it.id}">${n > 2 ? `<span class="mute">View all ${n} comments</span>` : ""}${last.map((c) => `<span><b>${esc(nameOf(c.user))}</b> ${esc(c.text)}</span>`).join("")}</button>` : ""}`;
}
function monthCard(c) {
  const nm = (u) => (u === S.me.username ? "You" : member(u).name);
  const max = Math.max(1, ...c.rows.map((r) => r.days));
  return `<article class="card recap month">
    <p class="mute small">Month in review</p><h3>${esc(c.label)}</h3>
    <div class="rstats"><div><small>Squad workouts</small><b>${c.total}</b></div><div><small>Sessions together</small><b>${c.sessions}</b></div><div><small>New PBs</small><b>${c.pbs.length}</b></div></div>
    <div class="prog" style="margin-top:14px">${c.rows.map((r) => `<div class="pr">${avatar(r.user, "s")}<div><div class="mrow"><span>${esc(nm(r.user))}</span><span class="mute small">${ic("flame")}${r.streak} · ${r.kudos} reactions${r.sessions ? ` · ${r.sessions} sessions` : ""}</span></div><div class="pbar"><i style="width:${(r.days / max) * 100}%"></i></div></div><b>${r.days}</b></div>`).join("")}</div>
    ${c.pbs.length ? `<p class="mute small" style="margin-top:12px">PBs</p>${c.pbs.map((x) => `<p>🏆 <b>${esc(nm(x.user))}</b> ${esc(pbText(x.pb))}</p>`).join("")}` : ""}
    ${c.photo ? `<p class="mute small" style="margin-top:12px">Photo of the month · ${esc(nm(c.photo.user))}</p><button class="ph potw" data-photo="${esc(c.photo.photo)}" aria-label="Open photo of the month"><img src="/api/photo/${esc(c.photo.photo)}" alt="Photo of the month" loading="lazy"></button>` : ""}
    ${social("m", c)}
  </article>`;
}
function milestoneCard(c) {
  const b = BADGES[c.badge] || { e: c.emoji || "🎉" };
  return `<article class="cele-row"><span class="emo" aria-hidden="true">${b.e}</span><div class="cele-txt"><p class="ct">${esc(c.text)}</p><p class="mute small">${ago(c.created)}</p></div>${social("m", c, true)}</article>`;
}
function recapCard(c) {
  const nm = (u) => (u === S.me.username ? "You" : member(u).name);
  const wk = new Date(c.week + "T12:00:00Z").toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
  return `<article class="card recap">
    <p class="mute small">Week of ${wk}</p><h3>Your week</h3>
    <div class="rrows">${c.rows.map((r) => `<div class="rr">${avatar(r.user, "s")}<span>${esc(nm(r.user))}</span><span class="dots">${Array.from({ length: 7 }, (_, i) => `<i class="${i < r.days ? "on" : ""}"></i>`).join("")}</span><b>${r.days}</b></div>`).join("")}</div>
    <div class="rstats">
      ${c.top.length ? `<div><small>Trained most</small><b>${c.top.map((u) => esc(nm(u))).join(" & ")}</b></div>` : ""}
      ${c.longest ? `<div><small>Longest streak</small><b>${esc(nm(c.longest.user))} ${ic("flame")}${c.longest.streak}</b></div>` : ""}
      <div><small>Squad streak</small><b>${ic("flame")}${c.group}</b></div>
    </div>
    ${c.photo ? `<p class="mute small" style="margin-top:12px">Photo of the week · ${esc(nm(c.photo.user))}</p><button class="ph potw" data-photo="${esc(c.photo.photo)}" aria-label="Open photo of the week"><img src="/api/photo/${esc(c.photo.photo)}" alt="Photo of the week" loading="lazy"></button>` : ""}
    ${social("m", c)}
  </article>`;
}
const findItem = (kind, id) => (kind === "w" ? allWorkouts().find((x) => x.id === id) : S.cards.find((x) => x.id === id));
async function setReaction(kind, id, e) {
  const it = findItem(kind, id); if (!it) return;
  it.reactions = { ...(it.reactions || {}) }; if (e) it.reactions[S.me.username] = e; else delete it.reactions[S.me.username];
  render();
  try { const r = await api(`react/${kind}/${id}`, { body: { e } }); it.reactions = r.reactions; } catch (err) { toast(err.message); await load(); }
}
function react(b) {
  if (b.dataset.held) { delete b.dataset.held; return; }
  const [kind, id] = b.dataset.react.split("|"), it = findItem(kind, id);
  setReaction(kind, id, it && (it.reactions || {})[S.me.username] ? null : "🔥");
}
function openReactions(kind, id) {
  const it = findItem(kind, id); if (!it) return;
  const R = it.reactions || {}, mine = R[S.me.username];
  sheet(`<h2>Reactions</h2>
    <div class="pick">${REACTIONS.map((e) => `<button class="${mine === e ? "on" : ""}" data-pick="${e}" aria-label="React ${e}" aria-pressed="${mine === e}">${e}</button>`).join("")}</div>
    ${Object.keys(R).length ? `<div class="who-r">${Object.entries(R).map(([u, e]) => `<div class="row">${avatar(u, "s")}<span style="flex:1">${esc(nameOf(u))}</span><span class="big-e">${e}</span></div>`).join("")}</div>` : `<p class="mute">No reactions yet.</p>`}`, (el, close) => {
    el.querySelectorAll("[data-pick]").forEach((x) => x.onclick = () => { close(); setReaction(kind, id, mine === x.dataset.pick ? null : x.dataset.pick); });
  });
}
function openComments(kind, id) {
  const it = kind === "w" ? allWorkouts().find((x) => x.id === id) : S.cards.find((x) => x.id === id);
  if (!it) return;
  const list = () => (it.comments || []).length ? (it.comments || []).map((c) => `<div class="cmt">${avatar(c.user, "s")}<div><p><b>${esc(nameOf(c.user))}</b> ${esc(c.text)}</p><p class="mute small">${ago(c.at)}${c.user === S.me.username || S.me.role === "admin" ? ` · <button class="linkbtn" data-dc="${c.id}">Delete</button>` : ""}</p></div></div>`).join("") : `<p class="mute">No comments yet. Say something nice.</p>`;
  sheet(`<h2>Comments</h2><div class="cmts" id="cl">${list()}</div>
    <div class="row cbar"><input class="in cap-in2" id="ct" maxlength="300" placeholder="Add a comment…" aria-label="Comment"><button class="send" id="cs" aria-label="Send">${ic("check")}</button></div>`, (el) => {
    const redraw = () => { $("#cl", el).innerHTML = list(); bindDel(); render(); };
    const bindDel = () => el.querySelectorAll("[data-dc]").forEach((x) => x.onclick = async () => { try { it.comments = (await api(`comments/${kind}/${id}/${x.dataset.dc}`, { method: "DELETE" })).comments; redraw(); } catch (e) { toast(e.message); } });
    bindDel();
    const send = async () => {
      const t = $("#ct", el).value.trim(); if (!t) return;
      $("#cs", el).disabled = true;
      try { it.comments = (await api(`comments/${kind}/${id}`, { body: { text: t } })).comments; $("#ct", el).value = ""; redraw(); $("#cl", el).lastElementChild?.scrollIntoView({ block: "nearest" }); }
      catch (e) { toast(e.message); } finally { $("#cs", el).disabled = false; }
    };
    $("#cs", el).onclick = send; $("#ct", el).onkeydown = (e) => { if (e.key === "Enter") send(); };
  });
}
const VIEWS = {};
VIEWS.feed = () => {
  const todo = needsMyVote();
  const ws = allWorkouts().filter((w) => !todo.some(([k, x]) => k === "w" && x.id === w.id));
  const offs = S.holidays.filter((h) => h.status === "pending" && !todo.some(([k, x]) => k === "h" && x.id === h.id));
  const order = [S.me.username, ...S.members.map((m) => m.username).filter((u) => u !== S.me.username)];
  return `
  <div class="stories" aria-label="Today">${order.map(ring).join("")}</div>
  ${todo.length ? `<h2 class="lbl">Needs your vote</h2><div class="feed">${todo.map(([k, x]) => (k === "w" ? post(x) : timeOffCard(x))).join("")}</div><h2 class="lbl">Feed</h2>` : ""}
  ${offs.length ? `<div class="feed">${offs.map(timeOffCard).join("")}</div>` : ""}
  ${ws.length || S.cards.length ? `<div class="feed">${[...ws.map((w) => [w.created, post(w)]), ...S.cards.map((c) => [c.created, c.kind === "recap" ? recapCard(c) : c.kind === "month" ? monthCard(c) : milestoneCard(c)])].sort((a, b) => b[0] - a[0]).map((x) => x[1]).join("")}</div>
    <div class="btns" style="margin:16px 0"><button class="btn ghost full" data-x="older">Load older</button></div>`
    : `<div class="empty">${ic("camera")}<h3>No posts yet</h3><p class="mute">Tap the camera to post your first workout.</p></div>`}`;
};

/* ---------- streaks ---------- */
function weekStrip(u) {
  const { workouts, holidays } = coveredDays(S.days[u] || {}, S.holidays.filter((h) => h.user === u));
  const ws = weekStart(S.today); let used = 0, alive = streak(S.days[u] || {}, S.holidays.filter((h) => h.user === u), addDays(ws, -1), S.cfg.restDays).current > 0;
  return `<div class="week">${["M", "T", "W", "T", "F", "S", "S"].map((l, i) => {
    const d = addDays(ws, i); let cls = "";
    if (workouts.has(d)) { cls = "w"; alive = true; } else if (holidays.has(d)) { cls = "h"; alive = true; }
    else if (d < S.today) { if (alive && used < S.cfg.restDays) { used++; cls = "r"; } else { cls = "x"; alive = false; } }
    else if (d === S.today) cls = "t";
    return `<div class="wd ${cls}"><span>${l}</span><i>${cls === "w" ? ic("check") : cls === "h" ? ic("plane") : cls === "r" ? "R" : cls === "x" ? ic("x") : ""}</i></div>`;
  }).join("")}</div>`;
}
const stateLine = (s) => ({ done: "Done today", off: "Time off", pending: "Waiting for votes", risk: "Ends at midnight", todo: s.restLeft ? `${s.restLeft} rest day${s.restLeft > 1 ? "s" : ""} left` : "Not posted yet" }[s.state]);
// Leaderboard: current streak (default), each person's best ever streak, or all-time workout days.
let board = "now";
const BOARDS = { now: ["Streak", (r) => r.s.current, "flame", "day streak"], best: ["Best ever", (r) => r.s.best, "trophy", "best streak"], all: ["All time", (r) => r.total, "dumbbell", "workouts"] };
VIEWS.streaks = () => {
  const me = status(S.me.username);
  const [, score, bIcon, bWord] = BOARDS[board];
  const rows = S.members.map((m) => ({ m, s: status(m.username), total: coveredDays(S.days[m.username] || {}, []).workouts.size }))
    .sort((a, b) => score(b) - score(a) || b.s.current - a.s.current || b.s.best - a.s.best);
  const headline = me.todayDone ? "Done for today 🔥" : me.off ? "On time off today" : me.pending ? "Waiting for approval" : me.atRisk ? "Your streak ends at midnight" : me.current ? `Post today or use a rest day` : "Post today to start a streak";
  // podium: 2nd, 1st, 3rd from left to right; everyone else in a list underneath
  const top = rows.slice(0, 3), rest = rows.slice(3);
  const place = (r, i) => !r ? "" : `<button class="pod p${i + 1} ${r.s.state}" data-who="${esc(r.m.username)}" aria-label="${i + 1}${["st", "nd", "rd"][i]}: ${esc(r.m.name)}, ${score(r)} ${bWord}">
      ${i === 0 ? '<span class="crown" aria-hidden="true">👑</span>' : ""}${avatar(r.m.username, "pa")}
      <b class="pn">${esc(r.m.username === S.me.username ? "You" : r.m.name)}</b>
      <span class="pstreak ${board}">${ic(bIcon)}${score(r)}</span>
      <span class="block"><span class="pl">${i + 1}</span><small class="st ${board === "now" ? r.s.state : ""}">${board === "now" ? stateLine(r.s) : board === "best" ? (r.s.best && r.s.best === r.s.current ? "Going now 🔥" : `Now ${r.s.current}`) : `${r.total} day${r.total === 1 ? "" : "s"}`}</small></span>
    </button>`;
  return `
  <h2 class="lbl">Leaderboard</h2>
  <div class="seg" role="group" aria-label="Leaderboard" style="margin:0 0 14px">${Object.entries(BOARDS).map(([k, [l]]) => `<button class="${board === k ? "on" : ""}" data-x="board" data-b="${k}" aria-pressed="${board === k}">${l}</button>`).join("")}</div>
  <section class="podium">${place(top[1], 1)}${place(top[0], 0)}${place(top[2], 2)}</section>
  ${board === "now" && top.some((r) => r.s.atRisk && r.m.username !== S.me.username) ? `<div class="row" style="justify-content:center;gap:8px;margin-top:10px">${top.filter((r) => r.s.atRisk && r.m.username !== S.me.username).map((r) => `<button class="btn sm pri" data-nudge="${esc(r.m.username)}">Nudge ${esc(r.m.name)}</button>`).join("")}</div>` : ""}
  ${rest.length ? `<div class="card board" style="margin-top:12px">${rest.map((r, i) => `<div class="r">
    <span class="pos">${i + 4}</span><button class="who" data-who="${esc(r.m.username)}">${avatar(r.m.username)}<span><b>${esc(r.m.username === S.me.username ? "You" : r.m.name)}</b>
      <small class="st ${board === "now" ? r.s.state : ""}">${board === "now" ? stateLine(r.s) : board === "best" ? `Now ${r.s.current}` : "workouts"}</small></span></button>
    ${board === "now" && r.s.atRisk && r.m.username !== S.me.username ? `<button class="btn sm pri" data-nudge="${esc(r.m.username)}">Nudge</button>` : ""}
    <span class="num ${score(r) ? "" : "cold"}">${ic(bIcon)}${score(r)}</span>
  </div>`).join("")}</div>` : ""}
  <h2 class="lbl">You</h2>
  <section class="card mine ${me.atRisk ? "risk" : ""}">
    <div class="row sp"><div class="mbig">${ic("flame")}<b>${me.current}</b><span class="mute">day streak<br>best ${me.best}</span></div><h3 class="mhead">${headline}</h3></div>
    ${weekStrip(S.me.username)}
    <p class="mute small" style="text-align:center">${me.restLeft} of ${S.cfg.restDays} rest days left this week</p>
    ${saveAvailable() ? `<p style="text-align:center;margin-top:6px"><button class="linkbtn" data-x="newSave">Missed a day? Ask for a streak save</button></p>` : ""}
  </section>
  <div class="card squad"><div class="row sp"><div><small class="mute">Squad streak</small><div class="sq">${ic("flame")}<b>${S.group.current}</b><span class="mute">day${S.group.current === 1 ? "" : "s"}</span></div></div><span class="mute small">Best ${S.group.best}</span></div>
    <p class="mute small">Days in a row everyone's streak stayed alive.</p></div>
  <div class="row sp lbl"><span>Squad goals</span><button class="btn sm" data-x="newGoal">${ic("plus")}New</button></div>
  ${S.goals.length ? `<div class="stack" style="margin-top:0">${S.goals.map(goalCard).join("")}</div>` : `<p class="mute">Set a target for the whole squad, like 100 workouts this month.</p>`}
  <div class="row sp lbl"><span>Challenges</span><button class="btn sm" data-x="newChallenge">${ic("plus")}New</button></div>
  ${S.challenges.length ? `<div class="stack" style="margin-top:0">${S.challenges.map(challengeCard).join("")}</div>` : `<p class="mute">No challenges yet. Start one, like "most days in January".</p>`}
  <div class="btns" style="margin-top:12px"><button class="btn full" data-go="rules">${ic("circle-help")}How streaks work</button></div>`;
};
function saveAvailable() {
  const used = S.holidays.some((h) => h.user === S.me.username && h.kind === "save" && h.status !== "denied" && new Date(h.created).toISOString().slice(0, 7) === S.today.slice(0, 7));
  return !used && saveDays().length > 0;
}
function saveDays() {
  const { workouts, holidays } = coveredDays(S.days[S.me.username] || {}, S.holidays.filter((h) => h.user === S.me.username));
  const pend = new Set(S.holidays.filter((h) => h.user === S.me.username && h.status === "pending").map((h) => h.from));
  return [1, 2, 3].map((k) => addDays(S.today, -k)).filter((d) => !workouts.has(d) && !holidays.has(d) && !pend.has(d));
}
function goalCard(g) {
  const total = S.members.reduce((a, m) => a + daysIn(S.days[m.username], g.from, g.to < S.today ? g.to : S.today), 0);
  const pct = Math.min(100, (total / g.target) * 100), left = Math.round((Date.parse(g.to) - Date.parse(S.today)) / 864e5) + 1;
  const canDel = g.by === S.me.username || S.me.role === "admin";
  return `<article class="card goal ${total >= g.target ? "hit" : ""}">
    <div class="row sp"><div><h3>${g.title ? esc(g.title) : `${g.target} workouts`}</h3><p class="mute small">${dayLabel(g.from)} to ${dayLabel(g.to)} · ${total >= g.target ? "Smashed it 🎯" : g.done ? "Finished" : left === 1 ? "Last day" : `${left} days left`}</p></div>
    ${canDel && !g.done ? `<button class="iconbtn" data-x="delGoal" data-id="${g.id}" aria-label="Remove goal">${ic("trash-2")}</button>` : ""}</div>
    <div class="gnum"><b>${total}</b><span class="mute">/ ${g.target} workouts</span></div>
    <div class="pbar big"><i style="width:${pct}%"></i></div>
    <div class="contrib">${S.members.map((m) => [m.username, daysIn(S.days[m.username], g.from, g.to < S.today ? g.to : S.today)]).sort((a, b) => b[1] - a[1]).map(([u, n]) => `<span>${avatar(u, "xs")}${n}</span>`).join("")}</div>
  </article>`;
}
function challengeCard(c) {
  const us = S.members.map((m) => m.username);
  const rows = (c.done && c.rows) ? c.rows : us.map((u) => ({ user: u, days: daysIn(S.days[u], c.from, c.to < S.today ? c.to : S.today) })).sort((a, b) => b.days - a.days);
  const max = c.type === "target" ? c.target : Math.max(1, ...rows.map((r) => r.days));
  const left = Math.round((Date.parse(c.to) - Date.parse(S.today)) / 864e5) + 1;
  const when = c.done ? "Finished" : c.from > S.today ? `Starts ${dayLabel(c.from)}` : left === 1 ? "Last day" : `${left} days left`;
  const canDel = c.by === S.me.username || S.me.role === "admin";
  return `<article class="card chal">
    <div class="row sp"><div><h3>${esc(c.title)}</h3><p class="mute small">${c.type === "target" ? `Train ${c.target} days` : "Most training days wins"} · ${dayLabel(c.from)} to ${dayLabel(c.to)} · ${when}</p></div>
    ${canDel && !c.done ? `<button class="iconbtn" data-x="delChallenge" data-id="${c.id}" aria-label="Remove challenge">${ic("trash-2")}</button>` : ""}</div>
    ${c.done ? `<p class="won">${c.winners && c.winners.length ? `🥇 ${c.winners.map((u) => esc(nameOf(u))).join(", ")}` : "Nobody made it this time"}</p>` : ""}
    <div class="prog">${rows.map((r) => `<div class="pr">${avatar(r.user, "s")}<div class="pbar"><i style="width:${Math.min(100, (r.days / max) * 100)}%"></i></div><b>${r.days}${c.type === "target" ? "/" + c.target : ""}</b></div>`).join("")}</div>
  </article>`;
}
VIEWS.rules = () => `
  <button class="btn ghost sm back" data-go="streaks">${ic("chevron-left")}Back</button>
  <h2 class="lbl">How streaks work</h2>
  <div class="card rules">
    <h3>Streaks</h3><p>Your streak is the number of days in a row you trained (an approved post), took a rest day or had approved time off. A day with none of these resets it to 0. Days run midnight to midnight, UK time.</p>
    <h3>Rest days</h3><p>Up to ${S.cfg.restDays} rest days a week, Monday to Sunday. They're used automatically: if you don't post, a rest day is used. Unused rest days don't carry over, and missing a day once they've run out breaks the streak.</p>
    <h3>Posts</h3><p>Live camera photos only, no uploads from your gallery. The app stamps the date and time on the photo. Adding a caption and workout type is optional. One post counts per day; extra posts just show in the feed. ${S.cfg.need ? `A post needs ${S.cfg.need} approval${S.cfg.need > 1 ? "s" : ""} from the group.` : ""}</p>
    <h3>Warnings</h3><p>At 6pm and 10pm if your streak ends at midnight, when you've used your last rest day, and when your time off is ending. Friends get a heads-up when your streak is at risk so they can nudge you. You can turn each one off in Me, and there's a daily summary if you want it.</p>
    <h3>Badges and challenges</h3><p>Badges for your first post, 7, 30, 100 and 365-day streaks, 25 and 100 workouts, topping the month and winning challenges. Everyone sees a card in the feed when you earn one. Anyone can start a challenge, either most training days in a period or a target everyone tries to hit. The squad streak counts the days in a row that everyone's streak stayed alive. Every Sunday at 8pm there's a recap of the week.</p>
    <h3>Streak saves</h3><p>Once a month you can ask the squad to save one missed day from the last 3 days. Like time off, it needs a majority yes within 48 hours.</p>
    <h3>Training together</h3><p>Tag the friends you trained with. Once they confirm, the post counts for their streak too. After a planned session the organiser marks who turned up.</p>
    <h3>Stories</h3><p>Tap someone's ring to see every photo from their current streak. When a streak ends, its story disappears for everyone else but stays on your own profile.</p>
    <h3>Time off</h3><p>Ask for time off for illness, a holiday or an injury, from 1 to ${Math.min(14, S.cfg.maxHoliday)} days. It needs a majority yes vote from the rest of the group, and voting closes after 48 hours. Approved days protect your streak and don't use up rest days.</p>
  </div>`;

/* ---------- plans ---------- */
function eventCard(e) {
  const d = new Date(e.date + "T12:00:00Z"), R = e.responses || {};
  const going = Object.entries(R).filter(([, x]) => x.r === "going").map(([u]) => u);
  const no = Object.entries(R).filter(([, x]) => x.r === "no").map(([u]) => u);
  const alts = Object.entries(R).filter(([, x]) => x.r === "alt");
  const waiting = S.members.filter((m) => !R[m.username]).map((m) => m.username);
  const mine = R[S.me.username], canMove = e.by === S.me.username || S.me.role === "admin", past = e.date < S.today;
  return `<article class="card ev-card">
    <div class="ev">
      <div class="dateblk"><div class="m">${d.toLocaleDateString("en-GB", { month: "short", timeZone: "UTC" })}</div><div class="dd">${d.getUTCDate()}</div><div class="wd2">${d.toLocaleDateString("en-GB", { weekday: "short", timeZone: "UTC" })}</div></div>
      <div><h3>${esc(e.activity)}${e.series && S.series.some((x) => x.id === e.series) ? ` <span class="chip">${ic("repeat")}Every ${new Date(e.date + "T12:00:00Z").toLocaleDateString("en-GB", { weekday: "short", timeZone: "UTC" })}</span>` : ""}</h3>
        <p class="mute">${[e.time && esc(e.time), e.place && esc(e.place), "by " + esc(nameOf(e.by))].filter(Boolean).join(" · ")}</p>
        ${e.note ? `<p class="cap">${esc(e.note)}</p>` : ""}
        <div class="faces">${going.map((u) => `<span class="face y" title="${esc(nameOf(u))} is in">${avatar(u, "s")}</span>`).join("")}${no.map((u) => `<span class="face n" title="${esc(nameOf(u))} can't go">${avatar(u, "s")}</span>`).join("")}
          ${waiting.length && !past ? `<span class="mute small">${waiting.length} not replied</span>` : ""}</div>
      </div>
    </div>
    ${alts.map(([u, x]) => `<div class="alt"><span>${ic("repeat")} <b>${esc(nameOf(u))}</b> ${u === S.me.username ? "suggested" : "suggests"} ${dayLabel(x.date)}${x.time ? " " + esc(x.time) : ""}${x.note ? ": " + esc(x.note) : ""}</span>${canMove && !past ? `<button class="btn sm" data-ev="move|${e.id}|${x.date}|${esc(x.time || "")}">Move</button>` : ""}</div>`).join("")}
    ${e.attended ? `<p class="att">${ic("check")} Turned up: ${e.attended.length ? e.attended.map((u) => esc(nameOf(u))).join(", ") : "nobody"}${Object.entries(R).filter(([u, x]) => x.r === "going" && !e.attended.includes(u)).length ? `<br><span class="noshow">Said they'd come: ${Object.entries(R).filter(([u, x]) => x.r === "going" && !e.attended.includes(u)).map(([u]) => esc(nameOf(u))).join(", ")}</span>` : ""}</p>` : ""}
    ${canMove && e.date <= S.today ? `<button class="btn sm" data-att="${e.id}" style="margin-top:10px">${ic("users")}${e.attended ? "Edit who turned up" : "Who turned up?"}</button>` : ""}
    ${past ? "" : `<div class="seg" role="group" aria-label="Your answer">
      <button class="${mine && mine.r === "going" ? "on y" : ""}" data-ev="going|${e.id}">I'm in</button>
      <button class="${mine && mine.r === "alt" ? "on" : ""}" data-ev="alt|${e.id}">Other time</button>
      <button class="${mine && mine.r === "no" ? "on n" : ""}" data-ev="no|${e.id}">Can't go</button></div>`}
    ${canMove && !past ? `<div class="row" style="margin-top:6px"><button class="btn ghost sm" data-ev="cancel|${e.id}">${ic("trash-2")}Cancel${e.series && S.series.some((x) => x.id === e.series) ? " this week" : ""}</button>${e.series && S.series.some((x) => x.id === e.series) ? `<button class="btn ghost sm" data-x="stopSeries" data-id="${e.series}">Stop repeating</button>` : ""}</div>` : ""}
  </article>`;
}
function pollCard(p) {
  const counts = p.options.map((_, i) => Object.values(p.votes).filter((v) => v === i).length), total = counts.reduce((a, b) => a + b, 0);
  const mine = p.votes[S.me.username], closed = p.closed || Date.now() > p.closes, mineOwn = p.by === S.me.username || S.me.role === "admin";
  const win = Math.max(...counts);
  return `<article class="card poll">
    <p class="mute small">${ic("activity")} Poll by ${esc(nameOf(p.by))} · ${closed ? "Closed" : `${Math.max(1, Math.round((p.closes - Date.now()) / 3600e3))}h left`}</p>
    <h3>${esc(p.question)}</h3>
    <div class="opts2">${p.options.map((o, i) => `<button class="popt ${mine === i ? "on" : ""} ${closed && counts[i] === win && win > 0 ? "win" : ""}" ${closed ? "disabled" : `data-pollv="${p.id}|${i}"`} aria-pressed="${mine === i}">
      <i style="width:${total ? (counts[i] / total) * 100 : 0}%"></i><span>${esc(o)}</span><b>${counts[i]}</b></button>`).join("")}</div>
    <p class="mute small">${total} of ${S.members.length} voted${Object.keys(p.votes).length ? ": " + Object.keys(p.votes).map((u) => esc(nameOf(u))).join(", ") : ""}</p>
    ${mineOwn ? `<div class="row" style="margin-top:6px">${!closed ? `<button class="btn ghost sm" data-x="closePoll" data-id="${p.id}">Close poll</button>` : ""}<button class="btn ghost sm" data-x="planFromPoll" data-id="${p.id}">Make it a plan</button><button class="iconbtn" data-x="delPoll" data-id="${p.id}" aria-label="Delete poll">${ic("trash-2")}</button></div>` : ""}
  </article>`;
}
VIEWS.plans = () => {
  const up = S.events.filter((e) => e.date >= S.today), past = S.events.filter((e) => e.date < S.today).reverse();
  return `
  <div class="row sp" style="margin-top:16px"><h2>Plans</h2><div class="row"><button class="btn sm" data-x="newPoll">Poll</button><button class="btn pri sm" data-x="newEvent">${ic("plus")}Suggest</button></div></div>
  ${S.polls.length ? `<div class="stack">${S.polls.map(pollCard).join("")}</div>` : ""}
  ${up.length ? `<div class="stack">${up.map(eventCard).join("")}</div>` : `<div class="empty">${ic("calendar-days")}<h3>Nothing planned</h3><p class="mute">Suggest a session and see who's in.</p></div>`}
  ${past.length ? `<details style="margin-top:16px"><summary>Past (${past.length})</summary><div class="stack">${past.map(eventCard).join("")}</div></details>` : ""}`;
};

/* ---------- me, time off, admin ---------- */
VIEWS.me = () => {
  const p = S.push.prefs, pushOk = "serviceWorker" in navigator && "PushManager" in window;
  const iosNotInstalled = /iphone|ipad/i.test(navigator.userAgent) && !navigator.standalone;
  const on = S.push.subs > 0 && localStorage.getItem("ss_push") === "1";
  const pend = S.holidays.filter((h) => h.user === S.me.username && h.status === "pending").length;
  return `
  <section class="me-hd"><button class="avedit" data-x="pickAvatar" aria-label="${S.me.avatar ? "Change" : "Add"} profile photo">${avatar(S.me.username, "l")}<span class="avcam">${ic("camera")}</span></button>
    <div><h2>${esc(S.me.name)}</h2><p class="mute">@${esc(S.me.username)}</p>
      <div class="row" style="gap:12px;margin-top:4px"><button class="linkbtn" data-x="pickAvatar">${S.me.avatar ? "Change photo" : "Add a profile photo"}</button>${S.me.avatar ? `<button class="linkbtn mute" data-x="removeAvatar">Remove</button>` : ""}</div></div>
    <input type="file" id="avfile" accept="image/*" hidden></section>
  <div class="card list">
    <button class="li" data-x="myProfile"><span class="row">${ic("trophy")}Your stats and badges</span>${ic("chevron-left", "flip")}</button>
    <button class="li" data-go="timeoff"><span class="row">${ic("plane")}Time off</span>${pend ? `<span class="chip wait">${pend} waiting</span>` : ic("chevron-left", "flip")}</button>
    <button class="li" data-go="rules"><span class="row">${ic("circle-help")}How streaks work</span>${ic("chevron-left", "flip")}</button>
    ${S.me.role === "admin" ? `<button class="li" data-go="admin"><span class="row">${ic("settings")}Admin</span>${ic("chevron-left", "flip")}</button>` : ""}
  </div>
  <h2 class="lbl">Appearance</h2>
  <div class="seg" role="group" aria-label="Appearance" style="margin-top:0">${[["system", "Match phone"], ["light", "Light"], ["dark", "Dark"]].map(([k, l]) => `<button class="${getTheme() === k ? "on" : ""}" data-x="theme" data-t="${k}" aria-pressed="${getTheme() === k}">${l}</button>`).join("")}</div>
  <h2 class="lbl">Weights</h2>
  <div class="seg" role="group" aria-label="Weights" style="margin-top:0">${[["kg", "Kilos (kg)"], ["lb", "Pounds (lb)"]].map(([k, l]) => `<button class="${units() === k ? "on" : ""}" data-x="units" data-u="${k}" aria-pressed="${units() === k}">${l}</button>`).join("")}</div>
  <p class="mute small" style="margin-top:6px">PBs from everyone show in your choice.</p>
  <h2 class="lbl">Notifications</h2>
  <div class="card list">
    ${!pushOk ? `<p class="mute">This browser can't show notifications.</p>` : iosNotInstalled ? `<p class="tip">On iPhone, add this app to your Home Screen first (Share, then Add to Home Screen), open it from there, then turn notifications on here.</p>` : `
    <div class="li"><div><b>Notifications on this phone</b><div class="mute">Posts to approve, plans and the alerts below</div></div><button class="sw" role="switch" aria-checked="${on}" aria-label="Notifications on this phone" data-x="push"></button></div>
    ${NOTIFS.map(([k, t, d]) => `<div class="li ${on ? "" : "dim"}"><div><b>${t}</b><div class="mute">${d}</div></div><button class="sw" role="switch" aria-checked="${!!p[k]}" aria-label="${t}" data-x="pref" data-k="${k}"></button></div>`).join("")}`}
  </div>
  <h2 class="lbl">Account</h2>
  <div class="card">
    <label class="f" for="nm">Display name</label><div class="row"><input class="in" id="nm" maxlength="30" value="${esc(S.me.name)}"><button class="btn" data-x="saveName">Save</button></div>
    <details style="margin-top:12px"><summary>Change password</summary>
      <div class="fld"><label class="f" for="pw0">Current password</label><input class="in" id="pw0" type="password" autocomplete="current-password"></div>
      <div class="fld"><label class="f" for="pw1">New password (8+ characters)</label><input class="in" id="pw1" type="password" autocomplete="new-password"></div>
      <button class="btn" data-x="savePw" style="margin-top:10px">Change password</button>
    </details>
  </div>
  <button class="btn ghost full" data-x="logout" style="margin-top:16px">${ic("log-out")}Log out</button>`;
};
VIEWS.timeoff = () => {
  const mine = S.holidays.filter((h) => h.user === S.me.username), rest = S.holidays.filter((h) => h.user !== S.me.username);
  return `
  <button class="btn ghost sm back" data-go="me">${ic("chevron-left")}Back</button>
  <div class="row sp"><h2>Time off</h2><button class="btn pri sm" data-x="newTimeOff">${ic("plus")}Ask</button></div>
  <p class="mute" style="margin-top:6px">Illness, holiday or injury, 1 to ${Math.min(14, S.cfg.maxHoliday)} days. Needs a majority yes within 48 hours. Approved days protect your streak and don't use rest days.</p>
  <h2 class="lbl">Yours</h2>${mine.length ? `<div class="stack">${mine.map(timeOffCard).join("")}</div>` : `<p class="mute">None yet.</p>`}
  <h2 class="lbl">Everyone else</h2>${rest.length ? `<div class="stack">${rest.map(timeOffCard).join("")}</div>` : `<p class="mute">None yet.</p>`}`;
};
let adminUsers = null, invites = null;
VIEWS.admin = () => {
  if (S.me.role !== "admin") return "";
  if (!adminUsers) api("admin/users").then((d) => { adminUsers = d.users; if (tab === "admin") render(); }).catch((e) => toast(e.message));
  if (!invites) { invites = []; api("admin/invites").then((d) => { invites = d.invites; if (tab === "admin") render(); }).catch(() => {}); }
  const c = S.cfg;
  return `
  <button class="btn ghost sm back" data-go="me">${ic("chevron-left")}Back</button>
  <h2 class="lbl">Members</h2>
  <div class="card list">
    ${(adminUsers || []).map((u) => `<div class="li"><div class="row">${avatar(u.username, "s")}<div><b>${esc(u.name)}</b> ${u.disabled ? '<span class="chip no">Disabled</span>' : ""}${u.role === "admin" ? '<span class="chip">Admin</span>' : ""}<div class="mute">@${esc(u.username)} · seen ${u.lastSeen ? (ago(u.lastSeen) === "now" ? "just now" : ago(u.lastSeen) + " ago") : "never"}</div></div></div>
      ${u.username === S.me.username ? "" : `<select class="in mini" data-x="userAction" data-u="${esc(u.username)}" aria-label="Manage ${esc(u.name)}"><option value="">Manage</option><option value="reset">Reset password</option><option value="${u.disabled ? "enable" : "disable"}">${u.disabled ? "Enable" : "Disable"}</option><option value="${u.role === "admin" ? "member" : "admin"}">${u.role === "admin" ? "Remove admin" : "Make admin"}</option><option value="delete">Delete</option></select>`}</div>`).join("") || `<p class="mute">Loading…</p>`}
  </div>
  <h2 class="lbl">Invite link</h2>
  <div class="card">
    <p class="mute small">Send friends a link and they set up their own login. Links last 7 days.</p>
    ${(invites || []).map((i) => `<div class="li"><span class="mute small">Expires ${new Date(i.exp).toLocaleDateString("en-GB", { day: "numeric", month: "short" })} · used ${i.used || 0}×</span><span class="row"><button class="btn sm" data-x="showInvite" data-t="${esc(i.token)}">Share</button><button class="btn sm ghost" data-x="revokeInvite" data-t="${esc(i.token)}">Turn off</button></span></div>`).join("")}
    <button class="btn pri full" data-x="newInvite" style="margin-top:8px">${ic("plus")}Create invite link</button>
  </div>
  <details class="card" style="margin-top:12px"><summary>${ic("plus")}&nbsp;Add a member by hand</summary>
    <div class="fld"><label class="f" for="au">Username (they log in with this)</label><input class="in" id="au" autocapitalize="none" autocomplete="off" placeholder="e.g. jamie"></div>
    <div class="fld"><label class="f" for="an">Display name</label><input class="in" id="an" placeholder="Jamie"></div>
    <div class="fld"><label class="f" for="ap">Password (8+ characters, they can change it)</label><input class="in" id="ap" autocomplete="off"></div>
    <button class="btn pri" data-x="addUser" style="margin-top:12px">Add member</button>
  </details>
  <h2 class="lbl">Rules</h2>
  <div class="card">
    <div class="fld"><label class="f" for="cg">Group name</label><input class="in" id="cg" maxlength="30" value="${esc(c.groupName)}"></div>
    <div class="grid2 fld">
      <div><label class="f" for="cn">Approvals per post</label><input class="in" id="cn" type="number" min="0" max="10" value="${c.need}"></div>
      <div><label class="f" for="cr">Rest days a week</label><input class="in" id="cr" type="number" min="0" max="6" value="${c.restDays}"></div>
      <div><label class="f" for="cm">Longest time off</label><input class="in" id="cm" type="number" min="1" max="14" value="${Math.min(14, c.maxHoliday)}"></div>
    </div>
    <p class="mute" style="margin-top:10px">Time off always needs a majority of the group. 0 approvals means posts count straight away.</p>
    <button class="btn pri" data-x="saveRules" style="margin-top:12px">Save rules</button>
  </div>`;
};

/* ---------- actions ---------- */
async function vote(b) {
  const [kind, id, v] = b.dataset.vote.split("|");
  const it = (kind === "w" ? allWorkouts() : S.holidays).find((x) => x.id === id);
  const mine = it && (it.votes || {})[S.me.username];
  const path = (kind === "w" ? "workouts/" : "holidays/") + id + "/vote";
  if (mine && mine.v === v) return act(b, () => api(path, { body: { v: null } }), "Vote removed");
  if (v === "up") return act(b, () => api(path, { body: { v: "up" } }));
  sheet(`<h2>Deny?</h2><input class="in" id="why" maxlength="200" placeholder="Reason (optional, they'll see it)" aria-label="Reason">
    <div class="btns" style="margin-top:14px"><button class="btn" data-close>Cancel</button><button class="btn no" id="dn">${ic("x")}Deny</button></div>`, (el, close) => {
    $("#dn", el).onclick = async (e) => { await act(e.currentTarget, () => api(path, { body: { v: "down", reason: $("#why", el).value } })); close(); };
  });
}
async function del(b) {
  const [kind, id] = b.dataset.del.split("|");
  if (!confirm(kind === "w" ? "Delete this post and its photo?" : "Remove this time off?")) return;
  await act(b, () => api((kind === "w" ? "workouts/" : "holidays/") + id, { method: "DELETE" }), "Deleted");
  older = older.filter((w) => w.id !== id);
}
async function evAction(b) {
  const [a, id, date, time] = b.dataset.ev.split("|");
  const e = S.events.find((x) => x.id === id), mine = e && (e.responses || {})[S.me.username];
  if (a === "going" || a === "no") return act(b, () => api(`events/${id}/respond`, { body: { r: mine && mine.r === a ? null : a } }));
  if (a === "move") { if (confirm(`Move to ${dayLabel(date)}${time ? " at " + time : ""}? Everyone gets asked again.`)) act(b, () => api(`events/${id}/move`, { body: { date, time } }), "Moved"); return; }
  if (a === "cancel") { if (confirm("Cancel this session?")) act(b, () => api(`events/${id}`, { method: "DELETE" }), "Cancelled"); return; }
  if (a === "alt") sheet(`<h2>Another time</h2>
    <div class="grid2"><div><label class="f" for="ad">Date</label><input class="in" id="ad" type="date" min="${S.today}" value="${e.date}"></div><div><label class="f" for="at">Time</label><input class="in" id="at" type="time" value="${esc(e.time || "")}"></div></div>
    <div class="fld"><input class="in" id="anote" maxlength="200" placeholder="Note (optional)" aria-label="Note"></div>
    <p class="err" id="aerr"></p><button class="btn pri full" id="asend">Send</button>`, (el, close) => {
    $("#asend", el).onclick = async (ev) => {
      const btn = ev.currentTarget; btn.disabled = true;
      try { await api(`events/${id}/respond`, { body: { r: "alt", date: $("#ad", el).value, time: $("#at", el).value, note: $("#anote", el).value } }); close(); toast("Sent"); await load(); }
      catch (err) { $("#aerr", el).textContent = err.message; btn.disabled = false; }
    };
  });
}
function heatmap(u) {
  const { workouts, holidays } = coveredDays(S.days[u] || {}, S.holidays.filter((h) => h.user === u));
  const end = addDays(weekStart(S.today), 6), start = addDays(weekStart(S.today), -7 * 25);
  let cells = "";
  for (let d = start; d <= end; d = addDays(d, 1)) cells += `<i class="${workouts.has(d) ? "w" : holidays.has(d) ? "h" : ""} ${d > S.today ? "f" : ""}" title="${d}"></i>`;
  return `<div class="heat" aria-label="Training over the last 6 months">${cells}</div>`;
}
function openFriend(u) {
  const m = member(u), s = status(u), me = u === S.me.username, days = S.days[u] || {};
  const total = Object.values(days).filter((n) => n > 0).length, month = daysIn(days, S.today.slice(0, 7) + "-01", S.today);
  const byMonth = {}; for (const d of Object.keys(days)) if (days[d] > 0) byMonth[d.slice(0, 7)] = (byMonth[d.slice(0, 7)] || 0) + 1;
  const bestM = Object.entries(byMonth).sort((a, b) => b[1] - a[1])[0];
  const earned = S.badges[u] || {};
  sheet(`<div class="friend">${avatar(u, "l")}<h2>${esc(me ? m.name + " (you)" : m.name)}</h2>
    <div class="big">${ic("flame")}<b>${s.current}</b></div><p class="mute">day streak · best ${s.best}</p>
    ${weekStrip(u)}<p class="mute">${s.restLeft} of ${S.cfg.restDays} rest days left this week</p>
    ${!me && s.atRisk ? `<p class="riskline">Their streak ends at midnight</p>` : ""}
    ${!me ? `<button class="btn ${s.atRisk ? "pri" : ""} full" id="nudge">👊 Nudge ${esc(m.name)}</button>` : ""}
  </div>
  <div id="fwait"></div>
  <div class="pstats"><div><b>${total}</b><small>Workouts</small></div><div><b>${month}</b><small>This month</small></div><div><b>${bestM ? bestM[1] : 0}</b><small>${bestM ? "Best: " + new Date(bestM[0] + "-15").toLocaleDateString("en-GB", bestM[0].slice(0, 4) === S.today.slice(0, 4) ? { month: "short" } : { month: "short", year: "numeric" }) : "Best month"}</small></div><div><b id="fav">…</b><small>Favourite</small></div><div><b id="ses">…</b><small>Sessions</small></div><div><b id="pbn">…</b><small>PBs</small></div></div>
  <div id="pblist"></div>
  ${me ? `<h3 class="lbl">Your streak stories</h3><div id="runs"><p class="mute small">Loading…</p></div>` : ""}
  <h3 class="lbl">Posts</h3><div id="fgrid"></div>
  <h3 class="lbl">Last 6 months</h3>${heatmap(u)}
  <h3 class="lbl">Badges</h3>
  <div class="badges">${Object.entries(BADGES).map(([k, b]) => `<div class="bdg ${earned[k] ? "on" : ""}" title="${esc(b.d)}"><span>${b.e}</span><small>${esc(b.t)}${earned[k] && earned[k].n > 1 ? ` ×${earned[k].n}` : ""}</small></div>`).join("")}</div>`, (el, close) => {
    // Posts and time off by this person, and which ones still need votes. Redrawn after every vote.
    const paint = () => {
      if (!el.isConnected) { if (liveSheet === paint) liveSheet = null; return; }
      const posts = allWorkouts().filter((w) => w.user === u).sort((a, b) => b.created - a.created);
      const offs = S.holidays.filter((h) => h.user === u && h.status === "pending" && Date.now() - h.created < 48 * 3600e3);
      const waiting = [...posts.filter((w) => w.status === "pending"), ...offs];
      const mineToDo = waiting.filter((x) => !(x.votes || {})[S.me.username]).length;
      $("#fwait", el).innerHTML = !waiting.length ? "" : `<h3 class="lbl">${me ? "Waiting for votes" : mineToDo ? `Needs your vote · ${mineToDo}` : "Waiting for votes"}</h3>
        <div class="stack fwait" style="margin-top:0">${waiting.map((x) => x.photo ? post(x) : timeOffCard(x)).join("")}</div>`;
      $("#fgrid", el).innerHTML = posts.length ? `<div class="pgrid">${posts.map((w) => `<button class="pg ${w.status}" data-pg="${w.id}" aria-label="${esc(w.activity || "Workout")}, ${dayLabel(w.date)}, ${w.status === "pending" ? "waiting for votes" : w.status === "denied" ? "not approved" : "approved"}">
          <img src="/api/photo/${esc(w.photo)}" alt="" loading="lazy">${w.status === "pending" ? `<span class="pgs">${ic("clock")}Vote</span>` : w.status === "denied" ? `<span class="pgs no">${ic("x")}</span>` : ""}${w.pb ? `<span class="pgpb">🏆</span>` : ""}</button>`).join("")}</div>
        <p class="mute small" style="margin-top:6px">Posts from the last 2 months. Tap one to open it.</p>` : `<p class="mute small">No posts in the last 2 months.</p>`;
      bind($("#fwait", el), u);
      el.querySelectorAll("[data-pg]").forEach((b) => b.onclick = () => openPost(b.dataset.pg));
    };
    paint(); liveSheet = paint;
    if (!me && el.querySelector(".fwait")) setTimeout(() => el.querySelector("#fwait").scrollIntoView({ behavior: "smooth", block: "start" }), 350);
    const n = $("#nudge", el); if (n) n.onclick = async () => { n.disabled = true; try { await api("nudge/" + u, { body: {} }); toast("Nudge sent 👊"); close(); } catch (e) { toast(e.message); n.disabled = false; } };
    api("profile/" + encodeURIComponent(u)).then((p) => {
      const f = Object.entries(p.types).sort((a, b) => b[1] - a[1])[0]; $("#fav", el).textContent = f ? f[0] : "–";
      $("#ses", el).textContent = p.sessions; $("#pbn", el).textContent = p.pbs.length;
      if (p.pbs.length) $("#pblist", el).innerHTML = `<h3 class="lbl">Personal bests</h3><div class="card list">${p.pbs.map((x) => `<div class="li"><span>🏆 <b>${esc(pbText(x.pb))}</b></span><span class="mute small">${dayLabel(x.date)}</span></div>`).join("")}</div>`;
    }).catch(() => { $("#fav", el).textContent = "–"; });
    if (me) api("story/" + encodeURIComponent(u)).then((r) => {
      $("#runs", el).innerHTML = r.runs.length ? `<p class="mute small" style="margin-bottom:8px">Only you can see stories from streaks that have ended.</p><div class="card list">${r.runs.map((x) => `<button class="li" data-run="${x.from}"><span class="row">${ic("flame")}<b>${x.len} days</b>${x.live ? ' <span class="chip ok">Live</span>' : ""}</span><span class="mute small">${dayLabel(x.from)} to ${x.live ? "now" : dayLabel(x.to)}</span></button>`).join("")}</div>` : `<p class="mute small">Your streaks of 2 days or more will appear here.</p>`;
      el.querySelectorAll("[data-run]").forEach((b) => b.onclick = () => { close(); openStory(u, b.dataset.run); });
    }).catch(() => {});
  });
}
const EXTRA = {
  async older(b) {
    b.disabled = true;
    try {
      const d = new Date((olderMonth || S.today.slice(0, 7)) + "-15T12:00:00Z"); d.setUTCMonth(d.getUTCMonth() - (olderMonth ? 1 : 2));
      olderMonth = d.toISOString().slice(0, 7);
      const r = await api("workouts?month=" + olderMonth); older = older.concat(r.workouts); render();
      toast(r.workouts.length ? "Loaded " + new Date(olderMonth + "-15").toLocaleDateString("en-GB", { month: "long" }) : "Nothing older");
    } catch (e) { toast(e.message); b.disabled = false; }
  },
  theme: (b) => { try { localStorage.setItem("ss_theme", b.dataset.t); } catch {} applyTheme(b.dataset.t); render(); },
  newEvent: () => openEvent(),
  newChallenge: () => openChallenge(),
  newGoal: () => openGoal(),
  delGoal: (b) => { if (confirm("Remove this squad goal?")) act(b, () => api("goals/" + b.dataset.id, { method: "DELETE" }), "Removed"); },
  newSave: () => openSave(),
  newPoll: () => openPoll(),
  closePoll: (b) => act(b, () => api(`polls/${b.dataset.id}/close`, { body: {} }), "Poll closed"),
  delPoll: (b) => { if (confirm("Delete this poll?")) act(b, () => api("polls/" + b.dataset.id, { method: "DELETE" }), "Deleted"); },
  planFromPoll: (b) => { const p = S.polls.find((x) => x.id === b.dataset.id); const counts = p.options.map((_, i) => Object.values(p.votes).filter((v) => v === i).length); openEvent(p.options[counts.indexOf(Math.max(...counts))]); },
  delChallenge: (b) => { if (confirm("Remove this challenge?")) act(b, () => api("challenges/" + b.dataset.id, { method: "DELETE" }), "Removed"); },
  stopSeries: (b) => { if (confirm("Stop repeating this every week? This week's session stays.")) act(b, () => api(`series/${b.dataset.id}/stop`, { body: {} }), "Stopped repeating"); },
  myProfile: () => openFriend(S.me.username),
  async newInvite(b) { b.disabled = true; try { const r = await api("admin/invites", { body: {} }); invites = null; showInvite(r.invite.token); render(); } catch (e) { toast(e.message); b.disabled = false; } },
  showInvite: (b) => showInvite(b.dataset.t),
  revokeInvite: (b) => act(b, async () => { await api("admin/invites/" + b.dataset.t, { method: "DELETE" }); invites = null; }, "Link turned off"),
  newTimeOff: () => openTimeOff(),
  async push(b) {
    const on = b.getAttribute("aria-checked") === "true";
    try {
      const reg = await navigator.serviceWorker.ready;
      if (on) { const sub = await reg.pushManager.getSubscription(); if (sub) { await api("push", { body: { remove: sub.endpoint } }); await sub.unsubscribe(); } localStorage.removeItem("ss_push"); toast("Notifications off"); }
      else {
        if ((await Notification.requestPermission()) !== "granted") return toast("Notifications are blocked in your phone's settings");
        const { key } = await api("push");
        const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64(key) });
        await api("push", { body: { sub: sub.toJSON() } }); localStorage.setItem("ss_push", "1"); toast("Notifications on");
      }
      await load();
    } catch (e) { toast(e.message || "Couldn't change notifications"); }
  },
  pref: (b) => act(null, () => api("push", { body: { prefs: { [b.dataset.k]: b.getAttribute("aria-checked") !== "true" } } })),
  pickAvatar: () => {
    const f = $("#avfile"); f.value = "";
    f.onchange = async () => {
      const file = f.files && f.files[0]; if (!file) return;
      try { toast("Uploading…"); const photo = await squarePhoto(file, 512); const r = await api("me/avatar", { body: { photo } }); S.me = { ...S.me, ...r.user }; toast("Profile photo updated"); await load(); }
      catch (e) { toast(e.message || "Couldn't use that photo"); }
    };
    f.click();
  },
  board: (b) => { board = b.dataset.b; render(); },
  units: (b) => { S.me.units = b.dataset.u; render(); act(null, () => api("account", { body: { units: b.dataset.u } }), b.dataset.u === "lb" ? "Showing pounds" : "Showing kilos"); },
  removeAvatar: (b) => { if (confirm("Remove your profile photo?")) act(b, () => api("me/avatar", { method: "DELETE" }), "Photo removed"); },
  saveName: (b) => act(b, () => api("account", { body: { name: $("#nm").value } }), "Saved"),
  savePw: (b) => act(b, () => api("account", { body: { current: $("#pw0").value, next: $("#pw1").value } }), "Password changed"),
  async logout() { await api("logout", { body: {} }).catch(() => {}); S = null; renderLogin(); },
  addUser: (b) => act(b, async () => { await api("admin/users", { body: { username: $("#au").value, name: $("#an").value, password: $("#ap").value } }); adminUsers = null; }, "Added. Send them their username and password."),
  saveRules: (b) => act(b, () => api("admin/settings", { body: { groupName: $("#cg").value, need: +$("#cn").value, restDays: +$("#cr").value, maxHoliday: +$("#cm").value } }), "Rules saved"),
  userAction(sel) {
    sel.onchange = async () => {
      const u = sel.dataset.u, a = sel.value; sel.value = ""; let body = null;
      if (a === "reset") { const pw = prompt("New password for " + u + " (8+ characters):"); if (!pw) return; body = { password: pw }; }
      if (a === "disable" || a === "enable") body = { disabled: a === "disable" };
      if (a === "admin" || a === "member") body = { role: a };
      if (a === "delete") { if (confirm(`Delete ${u}? Their login goes; past posts stay.`)) act(null, async () => { await api("admin/users/" + encodeURIComponent(u), { method: "DELETE" }); adminUsers = null; }, "Deleted"); return; }
      if (body) act(null, async () => { await api("admin/users/" + encodeURIComponent(u), { body }); adminUsers = null; }, "Saved");
    };
  },
};
const b64 = (s) => { const p = "=".repeat((4 - (s.length % 4)) % 4); const r = atob((s + p).replace(/-/g, "+").replace(/_/g, "/")); return Uint8Array.from(r, (c) => c.charCodeAt(0)); };

/* ---------- sheets ---------- */
function openPost(id) {
  const prevLive = liveSheet;
  sheet(`<div id="onepost"></div>`, (el) => {
    const paint = () => {
      if (!el.isConnected) { if (liveSheet === paint) liveSheet = prevLive; if (liveSheet) liveSheet(); return; }
      const w = allWorkouts().find((x) => x.id === id);
      $("#onepost", el).innerHTML = w ? post(w) : `<p class="mute">This post was deleted.</p>`;
      bind($("#onepost", el), w && w.user);
      if (prevLive) prevLive();
    };
    paint(); liveSheet = paint;
  });
}
function sheet(html, setup) {
  const scrim = document.createElement("div"); scrim.className = "scrim";
  const el = document.createElement("div"); el.className = "sheet"; el.setAttribute("role", "dialog"); el.setAttribute("aria-modal", "true");
  el.innerHTML = `<div class="grab"></div>` + html;
  document.body.append(scrim, el);
  const prev = document.activeElement;
  const close = () => { if (closeOpenSheet === close) closeOpenSheet = null; el.classList.remove("open"); scrim.classList.remove("open"); document.removeEventListener("keydown", onKey); setTimeout(() => { el.remove(); scrim.remove(); }, 280); prev && prev.focus && prev.focus(); };
  const onKey = (e) => { if (e.key === "Escape") close(); };
  document.addEventListener("keydown", onKey); scrim.onclick = close;
  el.querySelectorAll("[data-close]").forEach((b) => b.onclick = close);
  requestAnimationFrame(() => { el.classList.add("open"); scrim.classList.add("open"); const f = el.querySelector("input,select,textarea,button:not([data-close])"); f && f.focus({ preventScroll: true }); });
  setup && setup(el, close); closeOpenSheet = close;
  return close;
}
// Crops the middle of a chosen picture to a square and shrinks it for a profile photo.
async function squarePhoto(file, size) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => no(new Error("Couldn't open that picture")); i.src = url; });
    const side = Math.min(img.naturalWidth, img.naturalHeight), c = document.createElement("canvas"); c.width = c.height = size;
    c.getContext("2d").drawImage(img, (img.naturalWidth - side) / 2, (img.naturalHeight - side) / 2, side, side, 0, 0, size, size);
    return c.toDataURL("image/jpeg", 0.85);
  } finally { URL.revokeObjectURL(url); }
}
function viewPhoto(id) {
  const v = document.createElement("div"); v.className = "viewer"; v.setAttribute("role", "dialog");
  v.innerHTML = `<img src="/api/photo/${esc(id)}" alt="Workout photo"><button aria-label="Close">${ic("x")}</button>`;
  const close = () => { v.remove(); document.removeEventListener("keydown", k); }; const k = (e) => { if (e.key === "Escape") close(); };
  v.onclick = close; document.addEventListener("keydown", k); document.body.append(v); v.querySelector("button").focus();
}

/* ---------- camera: live photos only ---------- */
// Takes a 4:5 photo from the live camera and stamps the date, time and name on it. No gallery uploads.
async function openCamera() {
  if ($(".cam")) return;
  const cam = document.createElement("div"); cam.className = "cam"; cam.setAttribute("role", "dialog"); cam.setAttribute("aria-label", "Camera");
  cam.innerHTML = `<video playsinline autoplay muted></video><canvas hidden></canvas>
    <div class="cam-top"><button class="cbtn" data-c="close" aria-label="Close camera">${ic("x")}</button><span class="cam-msg"></span><button class="cbtn" data-c="flip" aria-label="Switch camera">${ic("repeat")}</button></div>
    <div class="cam-bot"><button class="snap" data-c="snap" aria-label="Take photo"></button></div>`;
  document.body.append(cam); document.body.classList.add("noscroll");
  const video = $("video", cam), msg = $(".cam-msg", cam);
  let stream = null, facing = localStorage.getItem("ss_facing") || "user";
  const stop = () => stream && stream.getTracks().forEach((t) => t.stop());
  const close = () => { stop(); cam.remove(); document.body.classList.remove("noscroll"); document.removeEventListener("keydown", onKey); };
  const onKey = (e) => { if (e.key === "Escape") close(); };
  document.addEventListener("keydown", onKey);
  async function start() {
    stop();
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) { msg.textContent = "This browser can't open the camera. Posts need a live photo."; return; }
    try {
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: facing, width: { ideal: 1440 }, height: { ideal: 1440 } }, audio: false });
      video.srcObject = stream; video.classList.toggle("mirror", facing === "user"); msg.textContent = "";
    } catch (e) { msg.textContent = "Allow camera access to post. Gallery uploads aren't allowed."; }
  }
  cam.querySelector('[data-c="close"]').onclick = close;
  cam.querySelector('[data-c="flip"]').onclick = () => { facing = facing === "user" ? "environment" : "user"; localStorage.setItem("ss_facing", facing); start(); };
  cam.querySelector('[data-c="snap"]').onclick = async () => {
    if (!video.videoWidth) return;
    const takenAt = Date.now(), c = $("canvas", cam), W = 1080, H = 1350;
    c.width = W; c.height = H; const g = c.getContext("2d");
    const vw = video.videoWidth, vh = video.videoHeight, k = Math.max(W / vw, H / vh), sw = W / k, sh = H / k;
    g.save(); if (facing === "user") { g.translate(W, 0); g.scale(-1, 1); }
    g.drawImage(video, (vw - sw) / 2, (vh - sh) / 2, sw, sh, 0, 0, W, H); g.restore();
    await stamp(g, W, H, takenAt);
    stop();
    compose(c.toDataURL("image/jpeg", 0.82), takenAt, cam, close, start);
  };
  start();
}
async function stamp(g, W, H, t) {
  try { await document.fonts.load('800 60px "Barlow Condensed"'); } catch {}
  const grad = g.createLinearGradient(0, H - 260, 0, H); grad.addColorStop(0, "rgba(0,0,0,0)"); grad.addColorStop(1, "rgba(0,0,0,.6)");
  g.fillStyle = grad; g.fillRect(0, H - 260, W, 260);
  const d = new Date(t), tz = "Europe/London";
  const date = d.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: tz }).toUpperCase();
  const time = d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: tz });
  g.fillStyle = "#fff"; g.textBaseline = "alphabetic";
  g.font = '800 92px "Barlow Condensed", sans-serif'; g.fillText(time, 44, H - 92);
  g.font = '700 40px "Barlow Condensed", sans-serif'; g.fillText(date, 46, H - 44);
  g.textAlign = "right"; g.fillStyle = "#8fb0ff"; g.font = '800 40px "Barlow Condensed", sans-serif'; g.fillText((S.me.name || S.me.username).toUpperCase(), W - 44, H - 44); g.textAlign = "left";
}
function compose(photo, takenAt, cam, closeCam, restart) {
  let type = null;
  cam.innerHTML = `<div class="compose">
    <div class="cam-top"><button class="cbtn" data-c="retake" aria-label="Retake">${ic("chevron-left")}</button><span></span><span></span></div>
    <img class="shot" src="${photo}" alt="Your photo">
    <div class="compose-bot">
      <div class="types" role="group" aria-label="Workout type (optional)" id="ctypes"></div>
      <div class="hide" id="cother"><input class="in cap-in" id="cain" maxlength="30" placeholder="What did you do? e.g. Padel" aria-label="Your activity" style="margin-bottom:6px"><div id="csave"></div></div>
      <div class="types" role="group" aria-label="Trained with (optional)"><span class="tlabel">With</span>${S.members.filter((m) => m.username !== S.me.username).map((m) => `<button class="opt" aria-pressed="false" data-tag="${esc(m.username)}">${avatar(m.username, "xs")}${esc(m.name)}</button>`).join("")}
        <button class="opt pbopt" aria-pressed="false" id="pbt">🏆 New PB</button></div>
      <input class="in cap-in hide" id="pbin" maxlength="60" placeholder="Your PB, e.g. ${units() === "lb" ? "Squat 265lb" : "Squat 120kg"} or 5k in 24:10" aria-label="Personal best" style="margin-bottom:8px">
      <div class="row"><input class="in cap-in" id="cap" maxlength="280" placeholder="Add a caption…" aria-label="Caption">
      <button class="send" id="send" aria-label="Post">${ic("check")}</button></div>
      <p class="err" id="err"></p>
    </div></div>`;
  // Workout types: the usual ones, then your own saved activities, then "Other" to type something new.
  let other = false;
  const ownActs = () => (S.me.acts || []).filter((x) => !TYPES.some(([n]) => n.toLowerCase() === x.toLowerCase()));
  const paintTypes = () => {
    const row = $("#ctypes", cam), x = row.scrollLeft;
    row.innerHTML = `<button class="opt" aria-pressed="${other}" id="cot">${ic("plus")}Other</button>`
      + [...ownActs().map((n) => [n, typeIcon(n)]), ...TYPES].map(([n, i]) => `<button class="opt" aria-pressed="${n === type && !other}" data-t="${esc(n)}">${ic(i)}${esc(n)}</button>`).join("");
    row.scrollLeft = x;
    cam.querySelectorAll("[data-t]").forEach((b) => b.onclick = () => { const was = type === b.dataset.t && !other; other = false; type = was ? null : b.dataset.t; $("#cother", cam).classList.add("hide"); paintTypes(); });
    $("#cot", cam).onclick = () => { other = !other; if (other) type = null; $("#cother", cam).classList.toggle("hide", !other); paintTypes(); if (other) $("#cain", cam).focus(); };
  };
  const paintSave = () => {
    const t = $("#cain", cam).value.trim(), saved = (S.me.acts || []).some((x) => x.toLowerCase() === t.toLowerCase()) || TYPES.some(([n]) => n.toLowerCase() === t.toLowerCase());
    $("#csave", cam).innerHTML = t && !saved ? `<button type="button" class="linkbtn" id="cadd" style="margin:0 0 8px;color:#fff">${ic("plus")}Save “${esc(t)}” to my activities for next time</button>` : "";
    const b = $("#cadd", cam); if (b) b.onclick = async () => {
      b.disabled = true;
      try { const r = await api("me/acts", { body: { add: t } }); S.me.acts = r.acts; type = r.acts.find((x) => x.toLowerCase() === t.toLowerCase()) || t; other = false; $("#cain", cam).value = ""; $("#cother", cam).classList.add("hide"); paintTypes(); $("#ctypes", cam).scrollLeft = 0; paintSave(); toast(`${t} saved for next time`); }
      catch (e) { toast(e.message); b.disabled = false; }
    };
  };
  $("#cain", cam).oninput = paintSave;
  paintTypes();
  cam.querySelectorAll("[data-tag]").forEach((b) => b.onclick = () => b.setAttribute("aria-pressed", b.getAttribute("aria-pressed") !== "true"));
  $("#pbt", cam).onclick = (e) => { const on = e.currentTarget.getAttribute("aria-pressed") !== "true"; e.currentTarget.setAttribute("aria-pressed", on); $("#pbin", cam).classList.toggle("hide", !on); if (on) $("#pbin", cam).focus(); };
  cam.querySelector('[data-c="retake"]').onclick = () => { closeCam(); openCamera(); };
  $("#send", cam).onclick = async (e) => {
    const btn = e.currentTarget; btn.disabled = true; btn.classList.add("busy");
    try {
      const d = new Date(takenAt), date = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/London" }).format(d);
      const tags = [...cam.querySelectorAll('[data-tag][aria-pressed="true"]')].map((x) => x.dataset.tag);
      const pb = $("#pbt", cam).getAttribute("aria-pressed") === "true" ? $("#pbin", cam).value.trim() : "";
      if ($("#pbt", cam).getAttribute("aria-pressed") === "true" && !pb) throw new Error("Say what your PB was, or turn PB off");
      const activity = other ? $("#cain", cam).value.trim() : type || "";
      if (other && !activity) throw new Error("Type what you did, or pick one of the types");
      const r = await api("workouts", { body: { activity, note: $("#cap", cam).value, photo, date, takenAt, tags, pb } });
      closeCam(); toast(r.workout.status === "approved" ? "Posted 🔥" : "Posted. Waiting for the squad");
      tab = "feed"; history.replaceState(null, "", "#feed"); await load(); window.scrollTo(0, 0);
    } catch (err) { $("#err", cam).textContent = err.message; btn.disabled = false; btn.classList.remove("busy"); }
  };
}

// Standard activities everyone sees; anything else each person adds to their own list.
const STANDARD = ["Running", "Gym", "Walking"];
function openEvent(prefill = "") {
  sheet(`<h2>Suggest a session</h2>
    <div class="types wrapit" id="et"></div>
    <div class="fld"><input class="in" id="eo" maxlength="30" placeholder="Something else? Type it here" aria-label="Activity" value="${esc(prefill)}"></div>
    <div id="esave"></div>
    <div class="grid2 fld"><div><label class="f" for="ed">Date</label><input class="in" id="ed" type="date" min="${S.today}" value="${addDays(S.today, 1)}"></div><div><label class="f" for="etm">Time</label><input class="in" id="etm" type="time" value="19:00"></div></div>
    <div class="fld"><input class="in" id="ep" maxlength="80" placeholder="Where (optional)" aria-label="Where"></div>
    <div class="fld"><input class="in" id="en" maxlength="280" placeholder="Note (optional)" aria-label="Note"></div>
    <div class="li" style="min-height:48px"><div><b>Repeat every week</b><div class="mute small">Same day and time, e.g. football every Tuesday</div></div><button class="sw" role="switch" aria-checked="false" id="erep" aria-label="Repeat every week"></button></div>
    <p class="err" id="eerr"></p>
    <button class="btn pri full" id="esend">Send to the squad</button>
    <p class="mute small" style="margin-top:8px;text-align:center">Everyone gets a notification, then a reminder every hour until they reply.</p>`, (el, close) => {
    let a = prefill ? "" : STANDARD[0];
    const list = () => [...STANDARD, ...(S.me.acts || []).filter((x) => !STANDARD.some((y) => y.toLowerCase() === x.toLowerCase()))];
    const inList = (t) => list().some((x) => x.toLowerCase() === t.toLowerCase());
    const chips = () => {
      $("#et", el).innerHTML = list().map((n) => {
        const own = !STANDARD.includes(n);
        return `<span class="optw"><button type="button" class="opt ${own ? "own" : ""}" aria-pressed="${n === a}" data-a="${esc(n)}">${ic(typeIcon(n))}${esc(n)}</button>${own ? `<button type="button" class="optx" data-rm="${esc(n)}" aria-label="Remove ${esc(n)} from your list">${ic("x")}</button>` : ""}</span>`;
      }).join("");
      el.querySelectorAll("[data-a]").forEach((b) => b.onclick = () => { a = b.dataset.a; $("#eo", el).value = ""; chips(); saveBtn(); });
      el.querySelectorAll("[data-rm]").forEach((b) => b.onclick = async () => {
        try { const r = await api("me/acts", { body: { remove: b.dataset.rm } }); S.me.acts = r.acts; if (a === b.dataset.rm) a = STANDARD[0]; chips(); toast("Removed from your list"); } catch (e) { toast(e.message); }
      });
    };
    // Typing something new offers to save it to your list for next time
    const saveBtn = () => {
      const t = $("#eo", el).value.trim();
      $("#esave", el).innerHTML = t && !inList(t) ? `<button type="button" class="linkbtn" id="eadd" style="margin-top:8px">${ic("plus")}Add “${esc(t)}” to my activities</button>` : "";
      const b = $("#eadd", el); if (b) b.onclick = async () => {
        b.disabled = true;
        try { const r = await api("me/acts", { body: { add: t } }); S.me.acts = r.acts; a = r.acts.find((x) => x.toLowerCase() === t.toLowerCase()) || t; $("#eo", el).value = ""; chips(); saveBtn(); toast(`Added ${t} to your activities`); }
        catch (e) { toast(e.message); b.disabled = false; }
      };
    };
    $("#eo", el).oninput = () => { const t = $("#eo", el).value.trim(); if (t) { a = ""; chips(); } else if (!a) { a = STANDARD[0]; chips(); } saveBtn(); };
    chips(); saveBtn();
    $("#erep", el).onclick = (ev) => ev.currentTarget.setAttribute("aria-checked", ev.currentTarget.getAttribute("aria-checked") !== "true");
    $("#esend", el).onclick = async (e) => {
      const btn = e.currentTarget;
      const activity = $("#eo", el).value.trim() || a;
      if (!activity) { $("#eerr", el).textContent = "Pick or type an activity"; return; }
      btn.disabled = true;
      try { await api("events", { body: { activity, date: $("#ed", el).value, time: $("#etm", el).value, place: $("#ep", el).value, note: $("#en", el).value, repeat: $("#erep", el).getAttribute("aria-checked") === "true" ? "weekly" : "" } }); close(); toast("Sent to the squad"); await load(); }
      catch (err) { $("#eerr", el).textContent = err.message; btn.disabled = false; }
    };
  });
}
function openTimeOff() {
  const need = majority(others(S.me.username)), max = Math.min(14, S.cfg.maxHoliday);
  sheet(`<h2>Ask for time off</h2>
    <div class="types wrapit">${Object.entries(OFF).map(([k, [l, i]], n) => `<button type="button" class="opt" aria-pressed="${n === 0}" data-k="${k}">${ic(i)}${l}</button>`).join("")}</div>
    <div class="grid2 fld"><div><label class="f" for="hf">From</label><input class="in" id="hf" type="date" min="${addDays(S.today, -7)}" value="${S.today}"></div><div><label class="f" for="ht">To</label><input class="in" id="ht" type="date" min="${addDays(S.today, -7)}" value="${addDays(S.today, 2)}"></div></div>
    <div class="fld"><input class="in" id="hr" maxlength="200" placeholder="Note for the squad (optional)" aria-label="Note"></div>
    <p class="mute small" style="margin-top:8px">Up to ${max} days. Needs ${need} yes vote${need === 1 ? "" : "s"} from the rest of the group within 48 hours.</p>
    <p class="err" id="herr"></p>
    <button class="btn pri full" id="hsend">Ask the squad</button>`, (el, close) => {
    let kind = "holiday";
    el.querySelectorAll("[data-k]").forEach((b) => b.onclick = () => { el.querySelectorAll("[data-k]").forEach((x) => x.setAttribute("aria-pressed", x === b)); kind = b.dataset.k; });
    $("#hsend", el).onclick = async (e) => {
      const btn = e.currentTarget; btn.disabled = true;
      try { const r = await api("holidays", { body: { kind, from: $("#hf", el).value, to: $("#ht", el).value, reason: $("#hr", el).value } }); close(); toast(r.holiday.status === "approved" ? "Approved" : "Sent. Voting closes in 48 hours"); await load(); }
      catch (err) { $("#herr", el).textContent = err.message; btn.disabled = false; }
    };
  });
}

function openChallenge() {
  const mEnd = new Date(S.today.slice(0, 8) + "01T12:00:00Z"); mEnd.setUTCMonth(mEnd.getUTCMonth() + 1); mEnd.setUTCDate(0);
  sheet(`<h2>New challenge</h2>
    <div class="seg" role="group" aria-label="Type" id="ctype"><button class="on" data-ty="most">Most days wins</button><button data-ty="target">Hit a target</button><span></span></div>
    <div class="fld"><input class="in" id="cti" maxlength="60" placeholder="Name, e.g. Most days in January" aria-label="Challenge name"></div>
    <div class="grid2 fld"><div><label class="f" for="cf">From</label><input class="in" id="cf" type="date" value="${S.today}"></div><div><label class="f" for="cto">To</label><input class="in" id="cto" type="date" min="${S.today}" value="${mEnd.toISOString().slice(0, 10)}"></div></div>
    <div class="fld hide" id="ctw"><label class="f" for="ctg">Target training days</label><input class="in" id="ctg" type="number" min="1" max="92" value="12" inputmode="numeric"></div>
    <p class="mute small" style="margin-top:8px" id="chelp">Whoever trains the most days wins a badge.</p>
    <p class="err" id="cerr"></p>
    <button class="btn pri full" id="csend">Start challenge</button>`, (el, close) => {
    let type = "most";
    el.querySelector("#ctype").style.gridTemplateColumns = "1fr 1fr";
    el.querySelectorAll("[data-ty]").forEach((b) => b.onclick = () => {
      type = b.dataset.ty; el.querySelectorAll("[data-ty]").forEach((x) => x.classList.toggle("on", x === b));
      $("#ctw", el).classList.toggle("hide", type !== "target");
      $("#chelp", el).textContent = type === "target" ? "Everyone who hits the target gets a badge." : "Whoever trains the most days wins a badge.";
    });
    $("#csend", el).onclick = async (e) => {
      const btn = e.currentTarget; btn.disabled = true;
      try { await api("challenges", { body: { title: $("#cti", el).value, type, from: $("#cf", el).value, to: $("#cto", el).value, target: +$("#ctg", el).value } }); close(); toast("Challenge started"); await load(); }
      catch (err) { $("#cerr", el).textContent = err.message; btn.disabled = false; }
    };
  });
}
function showInvite(token) {
  const link = `${location.origin}/#join/${token}`;
  sheet(`<h2>Invite link</h2><p class="mute">Anyone with this link can join ${esc(S.cfg.groupName)} for the next 7 days.</p>
    <input class="in" id="il" readonly value="${esc(link)}" aria-label="Invite link" style="margin-top:12px">
    <div class="btns" style="margin-top:12px">${navigator.share ? `<button class="btn pri" id="ish">Share</button>` : ""}<button class="btn" id="icp">Copy</button></div>`, (el) => {
    const sh = $("#ish", el); if (sh) sh.onclick = () => navigator.share({ title: "Join " + S.cfg.groupName, text: `Join ${S.cfg.groupName} on Squad Streak`, url: link }).catch(() => {});
    $("#icp", el).onclick = async () => { try { await navigator.clipboard.writeText(link); toast("Copied"); } catch { $("#il", el).select(); toast("Select and copy the link"); } };
  });
}
async function renderJoin(token) {
  let info;
  try { info = await api("invite/" + token); } catch (e) { return renderLogin(e.message); }
  app.innerHTML = `<main class="login"><form class="card" id="jf">
    <img class="logo" src="/icons/logo.svg" alt="">
    <h1>Join ${esc(info.group)}</h1><p class="mute" style="margin-bottom:18px">${esc(info.by)} invited you. Pick a name and password.</p>
    <div class="fld"><label class="f" for="jn">Your name</label><input class="in" id="jn" maxlength="30" autocomplete="given-name" required></div>
    <div class="fld"><label class="f" for="ju">Username (for logging in)</label><input class="in" id="ju" autocapitalize="none" autocomplete="username" required placeholder="e.g. jamie"></div>
    <div class="fld"><label class="f" for="jp">Password (8+ characters)</label><input class="in" id="jp" type="password" autocomplete="new-password" required></div>
    <p class="err" id="jerr"></p>
    <button class="btn pri full" style="margin-top:8px">Join</button>
    <p class="mute small" style="margin-top:12px;text-align:center">Already have a login? <a href="/" class="linkbtn">Log in</a></p>
  </form></main>`;
  $("#jn").oninput = () => { if (!$("#ju").dataset.touched) $("#ju").value = $("#jn").value.toLowerCase().replace(/[^a-z0-9_.-]/g, ""); };
  $("#ju").oninput = () => { $("#ju").dataset.touched = "1"; };
  $("#jf").onsubmit = async (e) => {
    e.preventDefault(); const btn = e.target.querySelector("button"); btn.disabled = true;
    try { await api("join", { body: { token, name: $("#jn").value, username: $("#ju").value.trim().toLowerCase(), password: $("#jp").value } }); history.replaceState(null, "", "#feed"); await load(); route(); toast("Welcome to the squad 🔥"); }
    catch (err) { $("#jerr").textContent = err.message; btn.disabled = false; }
  };
}

function openSave() {
  const ds = saveDays();
  sheet(`<h2>Streak save</h2><p class="mute">Forgot to post, or couldn't? Ask the squad to save one missed day from the last 3 days. You get one a month, and it needs a majority yes within 48 hours.</p>
    <div class="types wrapit" style="margin-top:12px">${ds.map((d, i) => `<button class="opt" aria-pressed="${i === 0}" data-sd="${d}">${dayLabel(d)}</button>`).join("")}</div>
    <div class="fld"><input class="in" id="sr" maxlength="200" placeholder="What happened? (they'll see it)" aria-label="Reason"></div>
    <p class="err" id="serr"></p><button class="btn pri full" id="ssend">Ask the squad</button>`, (el, close) => {
    let d = ds[0];
    el.querySelectorAll("[data-sd]").forEach((b) => b.onclick = () => { el.querySelectorAll("[data-sd]").forEach((x) => x.setAttribute("aria-pressed", x === b)); d = b.dataset.sd; });
    $("#ssend", el).onclick = async (e) => {
      const btn = e.currentTarget; btn.disabled = true;
      try { await api("holidays", { body: { kind: "save", from: d, to: d, reason: $("#sr", el).value } }); close(); toast("Sent. Voting closes in 48 hours"); await load(); }
      catch (err) { $("#serr", el).textContent = err.message; btn.disabled = false; }
    };
  });
}
function openGoal() {
  const mEnd = new Date(S.today.slice(0, 8) + "01T12:00:00Z"); mEnd.setUTCMonth(mEnd.getUTCMonth() + 1); mEnd.setUTCDate(0);
  const suggest = S.members.length * 15;
  sheet(`<h2>New squad goal</h2><p class="mute">One target for everyone. Every approved training day counts towards it.</p>
    <div class="fld"><label class="f" for="gt">Workouts as a squad</label><input class="in" id="gt" type="number" min="1" max="5000" value="${suggest}" inputmode="numeric"></div>
    <div class="grid2 fld"><div><label class="f" for="gf">From</label><input class="in" id="gf" type="date" value="${S.today.slice(0, 8)}01"></div><div><label class="f" for="gto">To</label><input class="in" id="gto" type="date" min="${S.today}" value="${mEnd.toISOString().slice(0, 10)}"></div></div>
    <div class="fld"><input class="in" id="gn" maxlength="60" placeholder="Name (optional), e.g. December push" aria-label="Goal name"></div>
    <p class="err" id="gerr"></p><button class="btn pri full" id="gsend">Set the goal</button>`, (el, close) => {
    $("#gsend", el).onclick = async (e) => {
      const btn = e.currentTarget; btn.disabled = true;
      try { await api("goals", { body: { target: +$("#gt", el).value, from: $("#gf", el).value, to: $("#gto", el).value, title: $("#gn", el).value } }); close(); toast("Goal set"); await load(); }
      catch (err) { $("#gerr", el).textContent = err.message; btn.disabled = false; }
    };
  });
}
function openPoll() {
  sheet(`<h2>New poll</h2>
    <div class="fld"><input class="in" id="pq" maxlength="120" placeholder="Question, e.g. Which night for football?" aria-label="Question"></div>
    <div id="pos">${[0, 1, 2].map((i) => `<div class="fld"><input class="in po" maxlength="60" placeholder="Option ${i + 1}${i > 1 ? " (optional)" : ""}" aria-label="Option ${i + 1}"></div>`).join("")}</div>
    <button class="linkbtn" id="padd" style="margin-top:10px">+ Add an option</button>
    <p class="mute small" style="margin-top:8px">Closes after 48 hours. Everyone gets a notification.</p>
    <p class="err" id="perr"></p><button class="btn pri full" id="psend">Ask the squad</button>`, (el, close) => {
    $("#padd", el).onclick = () => { if (el.querySelectorAll(".po").length >= 6) return; const d = document.createElement("div"); d.className = "fld"; d.innerHTML = `<input class="in po" maxlength="60" placeholder="Option ${el.querySelectorAll(".po").length + 1} (optional)">`; $("#pos", el).append(d); d.querySelector("input").focus(); };
    $("#psend", el).onclick = async (e) => {
      const btn = e.currentTarget; btn.disabled = true;
      try { await api("polls", { body: { question: $("#pq", el).value, options: [...el.querySelectorAll(".po")].map((x) => x.value) } }); close(); toast("Poll sent"); await load(); }
      catch (err) { $("#perr", el).textContent = err.message; btn.disabled = false; }
    };
  });
}
function openAttendance(id) {
  const e = S.events.find((x) => x.id === id); if (!e) return;
  const R = e.responses || {}, pre = e.attended || S.members.filter((m) => (R[m.username] || {}).r === "going").map((m) => m.username);
  sheet(`<h2>Who turned up?</h2><p class="mute">${esc(e.activity)} · ${dayLabel(e.date)}${e.time ? " " + esc(e.time) : ""}</p>
    <div class="card list" style="margin-top:12px">${S.members.map((m) => `<div class="li"><span class="row">${avatar(m.username, "s")}${esc(nameOf(m.username))}${(R[m.username] || {}).r === "going" ? ' <span class="mute small">said yes</span>' : ""}</span><button class="sw" role="switch" aria-checked="${pre.includes(m.username)}" data-au="${esc(m.username)}" aria-label="${esc(m.name)} turned up"></button></div>`).join("")}</div>
    <button class="btn pri full" id="asave" style="margin-top:14px">Save</button>`, (el, close) => {
    el.querySelectorAll("[data-au]").forEach((b) => b.onclick = () => b.setAttribute("aria-checked", b.getAttribute("aria-checked") !== "true"));
    $("#asave", el).onclick = async (ev) => {
      const users = [...el.querySelectorAll('[data-au][aria-checked="true"]')].map((x) => x.dataset.au);
      ev.currentTarget.disabled = true;
      try { await api(`events/${id}/attendance`, { body: { users } }); close(); toast("Saved"); await load(); } catch (err) { toast(err.message); ev.currentTarget.disabled = false; }
    };
  });
}

/* ---------- streak story: every photo from someone's current streak ---------- */
async function openStory(u, from) {
  let r;
  try { r = await api("story/" + encodeURIComponent(u) + (from ? "?from=" + from : "")); } catch (e) { return toast(e.message); }
  if (!r.run || !r.posts.length) return openFriend(u);
  const posts = r.posts, start = Date.parse(r.run.from + "T12:00:00Z");
  let i = from ? 0 : posts.length - 1, timer = null;
  const v = document.createElement("div"); v.className = "storyv"; v.setAttribute("role", "dialog"); v.setAttribute("aria-label", `${member(u).name}'s streak story`);
  document.body.append(v); document.body.classList.add("noscroll");
  const close = () => { clearTimeout(timer); v.remove(); document.body.classList.remove("noscroll"); document.removeEventListener("keydown", key); };
  const go = (n) => { if (n < 0) n = 0; if (n >= posts.length) return close(); i = n; draw(); };
  const key = (e) => { if (e.key === "Escape") close(); if (e.key === "ArrowRight") go(i + 1); if (e.key === "ArrowLeft") go(i - 1); };
  document.addEventListener("keydown", key);
  function draw() {
    clearTimeout(timer);
    const p = posts[i], dayN = Math.round((Date.parse(p.date + "T12:00:00Z") - start) / 864e5) + 1;
    v.innerHTML = `<div class="sbars">${posts.map((_, k) => `<i class="${k < i ? "done" : k === i ? "now" : ""}"></i>`).join("")}</div>
      <div class="shead"><button class="who" data-sw>${avatar(u, "s")}<span><b>${esc(member(u).name)}</b><small>${r.run.live ? "" : "Ended streak · "}Day ${dayN} of ${r.run.len} ${ic("flame")}</small></span></button><button class="cbtn" data-sx aria-label="Close">${ic("x")}</button></div>
      <img src="/api/photo/${esc(p.photo)}" alt="${esc(p.activity)} on ${dayLabel(p.date)}">
      <div class="sfoot">${p.pb ? `<span class="pbbanner sm">🏆 ${esc(pbText(p.pb))}</span>` : ""}<b>${esc(p.activity && p.activity !== "Workout" ? p.activity : "Workout")} · ${dayLabel(p.date)}</b>${p.user !== u ? `<span>with ${esc(nameOf(p.user))}</span>` : ""}${p.note ? `<span>${esc(p.note)}</span>` : ""}</div>
      <button class="snav l" aria-label="Previous"></button><button class="snav r" aria-label="Next"></button>`;
    v.querySelector("[data-sx]").onclick = close;
    v.querySelector("[data-sw]").onclick = () => { close(); openFriend(u); };
    v.querySelector(".snav.l").onclick = () => go(i - 1);
    v.querySelector(".snav.r").onclick = () => go(i + 1);
    timer = setTimeout(() => go(i + 1), 4500);
  }
  draw();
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
    e.preventDefault(); const btn = e.target.querySelector("button"); btn.disabled = true;
    try { await api("login", { body: { username: $("#u").value, password: $("#p").value } }); await load(); route(); }
    catch (err) { $("#lerr").textContent = err.message; btn.disabled = false; }
  };
}

if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js").catch(() => {});
(async () => {
  const join = /^#join\/([A-Za-z0-9_-]{16,64})$/.exec(location.hash);
  try { await load(); route(); } catch (e) { if (!S) { if (join) renderJoin(join[1]); else renderLogin(); } }
})();
