// Squad Streak front end. Camera-first and simple: Feed, Streaks, (camera), Plans, Me.
import { streak, coveredDays, daysIn, withPending } from "/streak.js";
import { BADGES, REACTIONS } from "/badges.js";
import { morph, sheet, ask, openLayer, closeLayers, topLayer } from "/ui.js";
import { outbox, newId } from "/outbox.js";
import { drawCard, shareImage } from "/share.js";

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
  ["votes", "Waiting for your vote", "At 8pm, if posts or time off still need your yes or no"],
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
function applyTheme(t) {
  if (t === "light" || t === "dark") document.documentElement.dataset.theme = t; else delete document.documentElement.dataset.theme;
  const m = $('meta[name="theme-color"]'); if (m) m.content = getComputedStyle(document.body).backgroundColor; // the phone's status bar matches the page
}
applyTheme(getTheme());
matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => applyTheme(getTheme()));
// Small things remembered on this phone. Never throws, even in private browsing.
const store = {
  get(k, d = null) { try { const v = localStorage.getItem("ss_" + k); return v === null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem("ss_" + k, JSON.stringify(v)); } catch { /* full or blocked */ } },
  del(k) { try { localStorage.removeItem("ss_" + k); } catch { /* blocked */ } },
};

/* ---------- api ---------- */
class Offline extends Error {} // no answer from the server: no signal, or it's briefly down
async function api(path, opts = {}) {
  let r;
  const stop = new AbortController(), timer = setTimeout(() => stop.abort(), opts.wait || 25e3);
  try {
    r = await fetch("/api/" + path, {
      method: opts.method || (opts.body ? "POST" : "GET"),
      headers: { "content-type": "application/json", "x-requested-with": "squad", ...(opts.headers || {}) },
      body: opts.body ? JSON.stringify(opts.body) : undefined, credentials: "same-origin", signal: stop.signal,
    });
  } catch { setOnline(false); throw new Offline("No connection. Try again when you've got signal"); } finally { clearTimeout(timer); }
  if (r.status === 304) { setOnline(true); return opts.raw ? { same: true } : {}; }
  let d = {}; try { d = await r.json(); } catch { /* empty or not JSON */ }
  if (r.status >= 502) throw new Offline("The server isn't answering. Try again in a minute");
  setOnline(true);
  if (r.status === 401 && path !== "login") { signedOut(); throw new Error(d.error || "Please log in"); }
  if (!r.ok) throw Object.assign(new Error(d.error || "Something went wrong"), { status: r.status });
  return opts.raw ? { data: d, etag: r.headers.get("etag") } : d;
}
let online = true;
function setOnline(v) { if (v === online) return; online = v; if (S) render(); }
function signedOut() { S = null; etag = null; store.del("state"); older = []; olderMonth = null; adminUsers = invites = null; closeLayers(); if (window.caches) caches.delete("ss-photos").catch(() => {}); if (navigator.clearAppBadge) navigator.clearAppBadge().catch(() => {}); renderLogin(); }
const buzz = (ms = 12) => { if (navigator.vibrate) navigator.vibrate(ms); };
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
// Streak sums are worked out once per person per refresh, then reused all over the screen.
let memo = new Map(), memoFor = null;
function once(key, fn) { if (memoFor !== S.days) { memo = new Map(); memoFor = S.days; } if (!memo.has(key)) memo.set(key, fn()); return memo.get(key); }
const offOf = (u) => S.holidays.filter((h) => h.user === u);
// Days that hold someone's streak: approved posts, plus earlier posts still waiting for votes.
const heldDays = (u) => once("held/" + u, () => withPending(S.days[u] || {}, S.workouts.filter((w) => w.user === u), S.today));
const streakOn = (u, day) => once(`on/${u}/${day}`, () => streak(heldDays(u), offOf(u), day, S.cfg.restDays).current);
const status = (u) => once("status/" + u, () => {
  const s = streak(heldDays(u), offOf(u), S.today, S.cfg.restDays);
  const off = S.holidays.some((h) => h.user === u && h.status === "approved" && h.from <= S.today && h.to >= S.today);
  const pending = S.workouts.some((w) => w.user === u && w.date === S.today && w.status === "pending") || (u === S.me.username && queue.some((q) => q.body.date === S.today && !q.error));
  const atRisk = s.current > 0 && !s.todayDone && !pending && !off && s.restLeft === 0;
  return { ...s, off, pending, atRisk, state: s.todayDone ? "done" : pending ? "pending" : off ? "off" : atRisk ? "risk" : "todo" };
});
const changed = () => { memoFor = null; }; // call after editing S in place
const needsMyVote = () => [
  ...S.workouts.filter((w) => w.status === "pending" && w.user !== S.me.username && !(w.votes || {})[S.me.username]).map((w) => ["w", w]),
  ...S.holidays.filter((h) => h.status === "pending" && h.user !== S.me.username && !(h.votes || {})[S.me.username] && Date.now() - h.created < 48 * 3600e3).map((h) => ["h", h]),
];
const ukTime = () => new Date().toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/London" });
const started = (e) => e.date < S.today || (e.date === S.today && (!!e.attended || (!!e.time && e.time <= ukTime())));
const openPlans = () => S.events.filter((e) => !started(e) && !(e.responses || {})[S.me.username]).length;
const closesIn = (h) => { const left = h.created + 48 * 3600e3 - Date.now(); return left <= 0 ? "Voting closed" : left < 3600e3 ? `${Math.ceil(left / 60e3)}m left to vote` : `${Math.floor(left / 3600e3)}h left to vote`; };

/* ---------- load and route ---------- */
let etag = null, loadNo = 0, edits = 0;
const ukToday = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/London", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
async function load() {
  const no = ++loadNo, at = edits;
  const r = await api("state", { raw: true, headers: etag ? { "if-none-match": etag } : {} });
  if (no !== loadNo || at !== edits) return; // something newer happened while this was on its way
  if (r.same && S) { flush(); return; }
  S = r.data; etag = r.etag; changed(); store.set("state", S);
  render(); celebrate(); flush();
}
const refresh = () => load().catch(() => {});
const TABS = ["feed", "streaks", "plans", "me", "timeoff", "rules", "admin"];
function go(t) { if (t === "streaks") board = "now"; if (location.hash !== "#" + t) location.hash = t; else route(); }
function route() {
  const h = (location.hash || "#feed").slice(1);
  if (!S) return;
  closeLayers();
  if (h === "log") { history.replaceState(null, "", "#" + tab); openCamera(); return; }
  const p = /^post\/([wm])\/([\w-]+)$/.exec(h); // from a notification: open that post
  if (p) { history.replaceState(null, "", "#feed"); tab = "feed"; render(); openPost(p[2], p[1]); return; }
  if (h.startsWith("join/")) history.replaceState(null, "", "#feed");
  tab = TABS.includes(h) ? h : "feed"; feedShown = PAGE;
  render(); window.scrollTo(0, 0);
}
addEventListener("hashchange", route);
const typing = () => { const a = document.activeElement; return a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.nodeName); };
const idle = () => !document.hidden && S && !topLayer() && !typing();
document.addEventListener("visibilitychange", () => { if (!document.hidden && S && !topLayer()) refresh(); });
addEventListener("online", () => { if (S) refresh(); });
setInterval(() => { if (idle()) refresh(); else if (S && !document.hidden) flush(); }, 60e3);

/* ---------- posts waiting to send ---------- */
let queue = [], sending = false;
async function flush() {
  if (sending || !S || !queue.some((q) => !q.error)) return;
  sending = true;
  try {
    for (const q of queue.filter((x) => !x.error)) {
      try {
        const r = await api("workouts", { body: { ...q.body, cid: q.cid }, wait: 60e3 });
        await outbox.remove(q.cid); queue = queue.filter((x) => x !== q);
        if (!S.workouts.some((w) => w.id === r.workout.id)) S.workouts.unshift(r.workout);
        if (r.workout.status === "approved") S.days[S.me.username] = { ...S.days[S.me.username], [r.workout.date]: ((S.days[S.me.username] || {})[r.workout.date] || 0) + 1 };
        edits++; changed(); render();
        if (q.quiet) toast(r.workout.status === "approved" ? "Posted 🔥" : "Posted. Waiting for the squad"); else posted(r.workout);
        refresh();
      } catch (e) {
        if (e instanceof Offline) { if (!q.quiet) { q.quiet = true; toast("Saved. It'll post when you've got signal"); } break; }
        if (!S) return;
        q.error = e.message; await outbox.put(q); changed(); render(); toast(e.message); // the server said no: keep the photo so they can see why
      }
    }
  } finally { sending = false; }
}
const queueCard = (q) => `<article class="card outq ${q.error ? "bad" : ""}" data-key="q-${q.cid}"><img src="${q.body.small || q.body.photo}" alt="">
  <div><b>${q.error ? "Couldn't post this" : online ? "Posting…" : "Waiting for signal"}</b><p class="mute small">${q.error ? esc(q.error) : online ? esc(q.body.activity || "Workout") : "Saved on your phone. It'll post by itself."}</p></div>
  ${q.error ? `<button class="iconbtn" data-x="dropQueued" data-id="${q.cid}" aria-label="Delete this unsent post">${ic("trash-2")}</button>` : ""}</article>`;

/* ---------- shell ---------- */
function render() {
  if (!S) return;
  const today = ukToday(); if (today > S.today) { S.today = today; changed(); } // the day has turned over since the last refresh
  const st = status(S.me.username), votes = needsMyVote().length, plans = openPlans(), news = activity().filter((x) => x.at > lastSeen()).length;
  const tb = (id, label, icon, badge, also = []) => `<button class="tab" data-go="${id}" aria-label="${label}${badge ? `, ${badge} waiting for you` : ""}" ${tab === id || also.includes(tab) ? 'aria-current="page"' : ""}>${ic(icon)}${badge ? `<span class="dot">${badge}</span>` : ""}</button>`;
  morph(app, `
  <header class="top"><div class="wrap">
    <span class="grp">${esc(S.cfg.groupName)}</span>
    <button class="bell" data-x="activity" aria-label="Activity${news ? `, ${news} new` : ""}">${ic("bell")}${news ? `<span class="pip"></span>` : ""}</button>
    <button class="mystreak ${st.current ? "" : "cold"} ${st.atRisk ? "risk" : ""}" data-go="streaks" aria-label="Your streak: ${st.current} days">${ic("flame")}<b>${st.current}</b></button>
  </div>${online ? "" : `<p class="offbar">${ic("wifi-off")}No connection. Showing what was last loaded.</p>`}</header>
  <main class="wrap" id="main" data-key="tab-${tab}">${VIEWS[tab]()}</main>
  <nav class="tabs" aria-label="Main"><div class="wrap">
    ${tb("feed", "Feed", "house", votes)}${tb("streaks", "Streaks", "trophy", 0, ["rules"])}
    <div><button class="shutter ${st.todayDone ? "done" : ""}" data-cam aria-label="${st.todayDone ? "Done for today. Take another photo" : "Take a workout photo"}">${ic(st.todayDone ? "check" : "camera")}</button></div>
    ${tb("plans", "Plans", "calendar-days", plans)}${tb("me", "Me", "user-round", 0, ["timeoff", "admin"])}
  </div></nav>`);
  if (navigator.setAppBadge) (votes + plans ? navigator.setAppBadge(votes + plans) : navigator.clearAppBadge()).catch(() => {});
  watchEnd();
  for (const paint of live) paint();
}
const live = new Set(); // open sheets that redraw themselves after each refresh (a profile or a post)

// One listener for every button in the app: the data- attribute says what it does.
const ACTIONS = {
  go: (b) => go(b.dataset.go), cam: () => openCamera(), photo: (b) => viewPhoto(b.dataset.photo), vote, del, ev: evAction,
  who: (b) => { const at = b.closest("[data-self]"); if (!at || at.dataset.self !== b.dataset.who) openFriend(b.dataset.who); },
  story: (b) => openStory(b.dataset.story),
  tagok: (b) => { const [id, y] = b.dataset.tagok.split("|"); act(b, () => api(`workouts/${id}/tag`, { body: { yes: y === "1" } }), y === "1" ? "Counted for your streak too 🔥" : "Removed"); },
  att: (b) => openAttendance(b.dataset.att), pollv: pollVote, react,
  whoReacted: (b) => openReactions(...b.dataset.whoReacted.split("|")), comments: (b) => openComments(...b.dataset.comments.split("|")),
  nudge: (b) => act(b, () => api("nudge/" + b.dataset.nudge, { body: {} }), "Nudge sent 👊"),
  post: (b) => openPost(...b.dataset.post.split("|").reverse()), x: (b) => EXTRA[b.dataset.x](b),
};
const HOOKS = Object.keys(ACTIONS), HOOKSEL = HOOKS.map((k) => `[data-${k.replace(/[A-Z]/g, (c) => "-" + c.toLowerCase())}]`).join(",");
document.addEventListener("click", (e) => {
  const b = e.target.closest && e.target.closest(HOOKSEL);
  if (b && b.nodeName !== "SELECT" && S) ACTIONS[HOOKS.find((k) => k in b.dataset)](b);
});
document.addEventListener("change", (e) => { if (e.target.matches("select[data-x]")) EXTRA[e.target.dataset.x](e.target); });
// press and hold 🔥 to pick another reaction
let hold = null;
document.addEventListener("pointerdown", (e) => { const b = e.target.closest("[data-react]"); if (b) delete b.dataset.held; if (b) hold = setTimeout(() => { b.dataset.held = "1"; buzz(20); openReactions(...b.dataset.react.split("|")); }, 450); });
for (const ev of ["pointerup", "pointercancel", "scroll"]) document.addEventListener(ev, () => clearTimeout(hold), true);
document.addEventListener("contextmenu", (e) => { if (e.target.closest("[data-react]")) e.preventDefault(); });

/* ---------- feed ---------- */
function ring(u) {
  const s = status(u);
  return `<button class="story ${s.state}" data-key="s-${esc(u)}" data-story="${esc(u)}" aria-label="${esc(member(u).name)}: ${s.current} day streak, ${s.state === "done" ? "trained today" : s.state === "risk" ? "streak at risk" : s.state === "off" ? "on time off" : "not posted yet"}">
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
  return `<article class="post ${w.pb ? "pb" : ""}" data-key="w-${w.id}">
    ${w.pb ? `<div class="pbbanner">🏆 New PB · ${esc(pbText(w.pb))}</div>` : ""}
    <div class="ph-hd"><button class="who" data-who="${esc(w.user)}">${avatar(w.user, "s")}<b>${esc(nameOf(w.user))}</b></button><span class="mute">${dayLabel(w.date)} · ${ago(w.created)}</span>
      ${canDel ? `<button class="iconbtn" data-del="w|${w.id}" aria-label="Delete this post">${ic("trash-2")}</button>` : ""}</div>
    <button class="ph" data-photo="${esc(w.photo)}" aria-label="Open photo"><img src="/api/photo/${esc(w.photo)}" alt="${esc(nameOf(w.user))}'s workout photo" loading="lazy" decoding="async">
      ${w.activity && w.activity !== "Workout" ? `<span class="tag">${ic(typeIcon(w.activity))}${esc(w.activity)}</span>` : ""}</button>
    <div class="pb">
      <div class="stat3"><span><small>Workout</small><b>${esc(w.activity || "Workout")}</b></span><span><small>Taken</small><b>${new Date(w.takenAt || w.created).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/London" })}</b></span>
        <span><small>Streak</small><b class="fire">${ic("flame")}${w.status === "approved" ? streakOn(w.user, w.date) : "–"}</b></span></div>
      ${w.note ? `<p class="cap"><b>${esc(nameOf(w.user))}</b> ${esc(w.note)}</p>` : ""}
      ${tagLine(w)}
      ${w.status === "pending" ? voteBar("w", w) : `<p class="vstate ${w.status}">${w.status === "approved" ? ic("check") + "Approved" : ic("x") + "Not approved"}${Object.values(w.votes || {}).some((x) => x.reason) ? ": " + esc(Object.values(w.votes).filter((x) => x.reason).map((x) => x.reason).join(", ")) : ""}</p>`}
      ${social("w", w)}</div>
  </article>`;
}
function timeOffCard(h) {
  const [label, icon] = OFF[h.kind] || OFF.holiday, n = Math.round((Date.parse(h.to) - Date.parse(h.from)) / 864e5) + 1;
  const canDel = (h.user === S.me.username && (h.status !== "approved" || h.from > S.today)) || S.me.role === "admin";
  return `<article class="card off" data-key="h-${h.id}">
    <div class="row sp"><button class="who" data-who="${esc(h.user)}">${avatar(h.user, "s")}<b>${esc(nameOf(h.user))}</b></button>
      ${canDel ? `<button class="iconbtn" data-del="h|${h.id}" aria-label="Remove this time off">${ic("trash-2")}</button>` : ""}</div>
    <p class="offline">${ic(icon)}<b>${label}</b><span class="mute">${dayLabel(h.from)}${h.to !== h.from ? " to " + dayLabel(h.to) : ""} · ${n} day${n > 1 ? "s" : ""}</span></p>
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
  return `<article class="card recap month" data-key="m-${c.id}">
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
  return `<article class="cele-row" data-key="m-${c.id}"><span class="emo" aria-hidden="true">${b.e}</span><div class="cele-txt"><p class="ct">${esc(c.text)}</p><p class="mute small">${ago(c.created)}</p></div>${social("m", c, true)}</article>`;
}
function recapCard(c) {
  const nm = (u) => (u === S.me.username ? "You" : member(u).name);
  const wk = new Date(c.week + "T12:00:00Z").toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
  return `<article class="card recap" data-key="m-${c.id}">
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
  const was = it.reactions || {};
  it.reactions = { ...was }; if (e) { it.reactions[S.me.username] = e; buzz(); } else delete it.reactions[S.me.username];
  edits++; render();
  try { const r = await api(`react/${kind}/${id}`, { body: { e } }); it.reactions = r.reactions; edits++; } catch (err) { it.reactions = was; render(); toast(err.message); }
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
    <div class="row cbar"><input class="in cap-in2" id="ct" maxlength="300" placeholder="Add a comment…" aria-label="Comment"><button class="send" id="cs" aria-label="Send">${ic("arrow-up")}</button></div>`, (el) => {
    const redraw = () => { edits++; $("#cl", el).innerHTML = list(); bindDel(); render(); };
    const bindDel = () => el.querySelectorAll("[data-dc]").forEach((x) => x.onclick = async () => { try { it.comments = (await api(`comments/${kind}/${id}/${x.dataset.dc}`, { method: "DELETE" })).comments; redraw(); } catch (e) { toast(e.message); } });
    bindDel();
    const send = async () => {
      const t = $("#ct", el).value.trim(); if (!t) return;
      $("#cs", el).disabled = true;
      try { it.comments = (await api(`comments/${kind}/${id}`, { body: { text: t } })).comments; $("#ct", el).value = ""; redraw(); $("#cl", el).lastElementChild?.scrollIntoView({ block: "nearest" }); }
      catch (e) { toast(e.message); } finally { $("#cs", el).disabled = false; $("#ct", el).focus(); }
    };
    $("#cs", el).onclick = send; $("#ct", el).onkeydown = (e) => { if (e.key === "Enter") send(); };
  });
}
const VIEWS = {};
const PAGE = 12; let feedShown = PAGE, endWatch = null;
// Shows the feed a dozen posts at a time; more appear as you get near the bottom.
function watchEnd() {
  if (endWatch) endWatch.disconnect(); endWatch = null;
  const end = $("#feedend"); if (!end) return;
  endWatch = new IntersectionObserver((es) => { if (es.some((x) => x.isIntersecting)) { feedShown += PAGE; render(); } }, { rootMargin: "800px" });
  endWatch.observe(end);
}
VIEWS.feed = () => {
  const todo = needsMyVote();
  const ws = allWorkouts().filter((w) => !todo.some(([k, x]) => k === "w" && x.id === w.id));
  const offs = S.holidays.filter((h) => h.status === "pending" && !todo.some(([k, x]) => k === "h" && x.id === h.id));
  const order = [S.me.username, ...S.members.map((m) => m.username).filter((u) => u !== S.me.username)];
  const all = [...ws.map((w) => [w.created, () => post(w)]), ...S.cards.map((c) => [c.created, () => card(c)])].sort((a, b) => b[0] - a[0]);
  return `
  <div class="stories" aria-label="Today">${order.map(ring).join("")}</div>
  ${queue.length ? `<div class="stack outqs">${queue.map(queueCard).join("")}</div>` : ""}
  ${todo.length ? `<h2 class="lbl">Needs your vote</h2><div class="feed" data-key="votes">${todo.map(([k, x]) => (k === "w" ? post(x) : timeOffCard(x))).join("")}</div><h2 class="lbl">Feed</h2>` : ""}
  ${setupCard()}
  ${offs.length ? `<div class="feed" data-key="offs">${offs.map(timeOffCard).join("")}</div>` : ""}
  ${all.length ? `<div class="feed" data-key="feed">${all.slice(0, feedShown).map((x) => x[1]()).join("")}</div>
    ${all.length > feedShown ? `<div id="feedend" class="feedend" data-key="end"></div>` : `<div class="btns" style="margin:16px 0" data-key="older"><button class="btn ghost full" data-x="older">Load older</button></div>`}`
    : queue.length ? "" : `<div class="empty">${ic("camera")}<h3>No posts yet</h3><p class="mute">Tap the blue camera button to post your first workout.</p></div>`}
  ${S.members.length === 1 ? `<div class="card lonely"><h3>It's just you so far</h3><p class="mute">Streaks need mates to approve them.${S.me.role === "admin" ? " Send your group an invite link and they'll set up their own login." : ""}</p>${S.me.role === "admin" ? `<button class="btn pri full" data-x="newInvite" style="margin-top:12px">${ic("user-plus")}Invite your mates</button>` : ""}</div>` : ""}`;
};
const card = (c) => (c.kind === "recap" ? recapCard(c) : c.kind === "month" ? monthCard(c) : milestoneCard(c));

/* ---------- first few days: get the app set up ---------- */
const standalone = () => matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
const ios = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
let installEvent = null;
addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); installEvent = e; if (S) render(); });
const pushOn = () => S.push.subs > 0 && store.get("push") === 1;
function setupSteps() {
  const phone = matchMedia("(pointer: coarse)").matches, steps = [];
  if (phone || installEvent) steps.push(["install", "Add it to your Home Screen", "Opens like a normal app", standalone(), "smartphone"]);
  if (phone && ("PushManager" in window || ios())) steps.push(["pushStep", "Turn on notifications", "So your streak never ends by surprise", pushOn(), "bell"]);
  steps.push(["pickAvatar", "Add a profile photo", "So the squad can spot you", !!S.me.avatar, "user-round"]);
  steps.push(["firstPost", "Post your first workout", "Take a photo and get it approved", Object.keys(S.days[S.me.username] || {}).length > 0 || S.workouts.some((w) => w.user === S.me.username), "camera"]);
  return steps;
}
function setupCard() {
  if (store.get("setup_done")) return "";
  const steps = setupSteps(), left = steps.filter((x) => !x[3]);
  if (!left.length) { store.set("setup_done", 1); return ""; }
  return `<section class="card setup" data-key="setup"><div class="row sp"><h3>Get set up</h3><button class="iconbtn" data-x="setupDone" aria-label="Hide this">${ic("x")}</button></div>
    <div class="pbar"><i style="width:${((steps.length - left.length) / steps.length) * 100}%"></i></div>
    ${steps.map(([x, t, d, done, icon]) => done ? `<div class="step done">${ic("check")}<span><b>${t}</b></span></div>` : `<button class="step" data-x="${x}">${ic(icon)}<span><b>${t}</b><small>${d}</small></span>${ic("chevron-left", "flip")}</button>`).join("")}
    <input type="file" id="avfile2" accept="image/*" hidden></section>`;
}

/* ---------- activity: what happened on your posts and plans ---------- */
function activity() {
  return once("activity", () => {
    const me = S.me.username, out = [], add = (at, u, text, to, icon) => at && u !== me && out.push({ at, u, text, to, icon });
    for (const [kind, it] of [...S.workouts.map((w) => ["w", w]), ...S.cards.map((c) => ["m", c])]) {
      const mine = it.user === me, what = kind === "m" ? "your milestone" : it.activity && it.activity !== "Workout" ? `your ${it.activity} post` : "your post", to = `${kind}|${it.id}`;
      const joined = (it.comments || []).some((c) => c.user === me);
      if (mine) {
        if (kind === "w") for (const [u, v] of Object.entries(it.votes || {})) add(v.at, u, v.v === "up" ? `approved ${what}` : `didn't approve ${what}${v.reason ? `: ${v.reason}` : ""}`, to, v.v === "up" ? "✅" : "❌");
        // one line per post, however many people reacted
        const rs = Object.entries(it.reactions || {}).filter(([u]) => u !== me).map(([u, e]) => [(it.reactedAt || {})[u] || 0, u, e]).sort((a, b) => b[0] - a[0]);
        if (rs.length) add(rs[0][0], rs[0][1], `${rs.length === 2 ? `and ${member(rs[1][1]).name} ` : rs.length > 2 ? `and ${rs.length - 1} others ` : ""}reacted to ${what}`, to, rs[0][2]);
      }
      for (const c of it.comments || []) if (mine || (joined && c.user !== me)) add(c.at, c.user, `${mine ? `commented on ${what}` : "also commented"}: ${c.text}`, to, "💬");
      if (kind === "w" && (it.tags || {})[me] === "pending") add(it.created, it.user, "says you trained together. Is that right?", to, "🤝");
    }
    for (const h of S.holidays) if (h.user === me) for (const [u, v] of Object.entries(h.votes || {})) add(v.at, u, `voted ${v.v === "up" ? "yes" : "no"} on your ${h.kind === "save" ? "streak save" : "time off"}`, "timeoff", v.v === "up" ? "✅" : "❌");
    for (const e of S.events) if (e.by === me) for (const [u, x] of Object.entries(e.responses || {})) add(x.at, u, x.r === "going" ? `is in for ${e.activity}` : x.r === "no" ? `can't make ${e.activity}` : `suggested another time for ${e.activity}`, "plans", x.r === "going" ? "💪" : x.r === "no" ? "🙅" : "🕒");
    const month = Date.now() - 30 * 864e5;
    return out.filter((x) => x.at > month).sort((a, b) => b.at - a.at).slice(0, 60);
  });
}
const lastSeen = () => store.get("seen", Date.now() - 2 * 864e5);
function openActivity() {
  const list = activity(), seen = lastSeen();
  store.set("seen", Date.now()); render();
  sheet(`<h2>Activity</h2>${list.length ? `<div class="acts">${list.map((x) => `<button class="actv ${x.at > seen ? "new" : ""}" data-to="${x.to}"><span class="aface">${avatar(x.u)}<i>${x.icon}</i></span><span><b>${esc(nameOf(x.u))}</b> ${esc(x.text)}<small class="mute"> ${ago(x.at)}</small></span></button>`).join("")}</div>`
    : `<div class="empty">${ic("bell")}<h3>Nothing yet</h3><p class="mute">Votes, reactions and comments on your posts show up here.</p></div>`}`, (el, close) => {
    el.querySelectorAll("[data-to]").forEach((b) => b.onclick = () => { const [k, id] = b.dataset.to.split("|"); if (id) openPost(id, k); else { close(); go(k); } });
  });
}

/* ---------- streaks ---------- */
function weekStrip(u) {
  const mine = offOf(u), { workouts, holidays } = coveredDays(heldDays(u), mine), real = S.days[u] || {};
  const ws = weekStart(S.today); let used = 0, alive = streak(heldDays(u), mine, addDays(ws, -1), S.cfg.restDays).current > 0;
  const words = { w: "trained", p: "waiting for votes", h: "time off", r: "rest day", x: "missed", t: "today", "": "" };
  return `<div class="week">${["M", "T", "W", "T", "F", "S", "S"].map((l, i) => {
    const d = addDays(ws, i); let cls = "";
    if (workouts.has(d)) { cls = real[d] > 0 ? "w" : "p"; alive = true; } else if (holidays.has(d)) cls = "h";
    else if (d < S.today) { if (alive && used < S.cfg.restDays) { used++; cls = "r"; } else { cls = alive ? "x" : ""; alive = false; } }
    else if (d === S.today) cls = status(u).pending ? "p" : "t";
    return `<div class="wd ${cls}" role="img" aria-label="${dayLabel(d)}${words[cls] ? ": " + words[cls] : ""}"><span>${l}</span><i>${cls === "w" ? ic("check") : cls === "p" ? ic("clock") : cls === "h" ? ic("plane") : cls === "r" ? "R" : cls === "x" ? ic("x") : ""}</i></div>`;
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
    <p class="mute small">Days in a row that nobody has broken their streak.</p></div>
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
// Only days where a save would actually bring the streak back.
function saveDays() {
  const u = S.me.username, mine = offOf(u), now = status(u).current;
  const { workouts, holidays } = coveredDays(heldDays(u), mine), pend = new Set(mine.filter((h) => h.status === "pending").map((h) => h.from));
  return [1, 2, 3].map((k) => addDays(S.today, -k)).filter((d) => !workouts.has(d) && !holidays.has(d) && !pend.has(d)
    && streak(heldDays(u), [...mine, { status: "approved", from: d, to: d }], S.today, S.cfg.restDays).current > now);
}
function goalCard(g) {
  const total = S.members.reduce((a, m) => a + daysIn(S.days[m.username], g.from, g.to < S.today ? g.to : S.today), 0);
  const pct = Math.min(100, (total / g.target) * 100), left = Math.round((Date.parse(g.to) - Date.parse(S.today)) / 864e5) + 1;
  const canDel = g.by === S.me.username || S.me.role === "admin";
  return `<article class="card goal ${total >= g.target ? "hit" : ""}" data-key="g-${g.id}">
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
  return `<article class="card chal" data-key="c-${c.id}">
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
    <h3>Streaks</h3><p>Your streak is the number of days in a row you trained (an approved post), took a rest day or had approved time off. A day with none of these resets it to 0. Days run midnight to midnight, UK time. A streak starts with a workout, so time off can protect one but can't start one.</p>
    <h3>Rest days</h3><p>Up to ${S.cfg.restDays} rest days a week, Monday to Sunday. They're used automatically: if you don't post, a rest day is used. Unused rest days don't carry over, and missing a day once they've run out breaks the streak.</p>
    <h3>Posts</h3><p>Live camera photos only, no uploads from your gallery. The app stamps the date and time on the photo. Adding a caption and workout type is optional. One post counts per day; extra posts just show in the feed. ${S.cfg.need ? `A post needs ${S.cfg.need} approval${S.cfg.need > 1 ? "s" : ""} from the group. While it's waiting for votes your streak is held, so you won't lose it because everyone was asleep.` : ""} No signal? Take the photo anyway: it's saved on your phone and posts itself. It counts for the day you took it if it arrives by 3am.</p>
    <h3>Warnings</h3><p>At 6pm and 10pm if your streak ends at midnight, when you've used your last rest day, and when your time off is ending. Friends get a heads-up when your streak is at risk so they can nudge you. You can turn each one off in Me, and there's a daily summary if you want it.</p>
    <h3>Badges and challenges</h3><p>Badges for your first post, 7, 30, 100 and 365-day streaks, 25 and 100 workouts, topping the month and winning challenges. Everyone sees a card in the feed when you earn one. Anyone can start a challenge, either most training days in a period or a target everyone tries to hit. The squad streak counts the days in a row that everyone's streak stayed alive. Anyone new counts from their first post, so joining never resets it. Every Sunday at 8pm there's a recap of the week.</p>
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
  const mine = R[S.me.username], canMove = e.by === S.me.username || S.me.role === "admin", past = started(e);
  return `<article class="card ev-card" data-key="e-${e.id}">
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
    ${!past && mine && mine.r === "going" ? `<a class="linkbtn cal" href="/api/events/${e.id}/calendar" target="_blank" rel="noopener">${ic("calendar-plus")}Add to calendar</a>` : ""}
    ${canMove && !past ? `<div class="row" style="margin-top:6px"><button class="btn ghost sm" data-ev="cancel|${e.id}">${ic("trash-2")}Cancel${e.series && S.series.some((x) => x.id === e.series) ? " this week" : ""}</button>${e.series && S.series.some((x) => x.id === e.series) ? `<button class="btn ghost sm" data-x="stopSeries" data-id="${e.series}">Stop repeating</button>` : ""}</div>` : ""}
  </article>`;
}
function pollCard(p) {
  const counts = p.options.map((_, i) => Object.values(p.votes).filter((v) => v === i).length), total = counts.reduce((a, b) => a + b, 0);
  const mine = p.votes[S.me.username], closed = p.closed || Date.now() > p.closes, mineOwn = p.by === S.me.username || S.me.role === "admin";
  const win = Math.max(...counts);
  return `<article class="card poll" data-key="p-${p.id}">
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
  const iosNotInstalled = ios() && !standalone(), on = pushOn();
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
    ${iosNotInstalled ? `<button class="li" data-x="install"><span class="row">${ic("smartphone")}<span>Add to your Home Screen first<small class="mute" style="display:block">iPhones only allow notifications from there</small></span></span>${ic("chevron-left", "flip")}</button>` : !pushOk ? `<p class="mute" style="padding:12px 0">This browser can't show notifications.</p>` : `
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
    ${(adminUsers || []).map((u) => `<div class="li" data-key="u-${esc(u.username)}-${u.role}-${!!u.disabled}"><div class="row">${avatar(u.username, "s")}<div><b>${esc(u.name)}</b> ${u.disabled ? '<span class="chip no">Disabled</span>' : ""}${u.role === "admin" ? '<span class="chip">Admin</span>' : ""}<div class="mute">@${esc(u.username)} · seen ${u.lastSeen ? (ago(u.lastSeen) === "now" ? "just now" : ago(u.lastSeen) + " ago") : "never"}</div></div></div>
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
// Voting shows straight away; the server's answer then settles it.
async function vote(b) {
  const [kind, id, v] = b.dataset.vote.split("|"), path = (kind === "w" ? "workouts/" : "holidays/") + id + "/vote", me = S.me.username;
  const it = (kind === "w" ? allWorkouts() : S.holidays).find((x) => x.id === id); if (!it) return;
  const mine = (it.votes || {})[me];
  const send = async (body) => {
    const was = it.votes; it.votes = { ...(it.votes || {}) };
    if (body.v) it.votes[me] = { ...body, at: Date.now() }; else delete it.votes[me];
    buzz(); edits++; changed(); render();
    try {
      const r = await api(path, { body }), now = r.workout || r.holiday, before = it.status;
      Object.assign(it, now); edits++;
      if (kind === "w" && before !== now.status) {
        const n = now.status === "approved" ? 1 : before === "approved" ? -1 : 0, d = { ...(S.days[it.user] || {}) };
        d[it.date] = Math.max(0, (d[it.date] || 0) + n); S.days[it.user] = d;
        if (now.status === "approved") toast(`Approved ${member(it.user).name}'s post`);
      }
      changed(); render(); refresh();
    } catch (e) { it.votes = was; changed(); render(); toast(e.message); }
  };
  if (mine && mine.v === v) return send({ v: null });
  if (v === "up") return send({ v: "up" });
  const reason = await ask({ title: kind === "w" ? `Don't approve ${member(it.user).name}'s post?` : `Vote no to ${member(it.user).name}'s request?`, ok: kind === "w" ? "Don't approve" : "Vote no", danger: true, input: { placeholder: "Reason (optional, they'll see it)", label: "Reason" } });
  if (reason !== null) send({ v: "down", reason });
}
async function pollVote(b) {
  const [id, i] = b.dataset.pollv.split("|"), p = S.polls.find((x) => x.id === id), me = S.me.username; if (!p) return;
  const was = p.votes, n = was[me] === +i ? null : +i;
  p.votes = { ...was }; if (n === null) delete p.votes[me]; else p.votes[me] = n;
  buzz(); edits++; render();
  try { Object.assign(p, (await api(`polls/${id}/vote`, { body: { i: n } })).poll); edits++; render(); } catch (e) { p.votes = was; render(); toast(e.message); }
}
async function del(b) {
  const [kind, id] = b.dataset.del.split("|");
  if (!await ask(kind === "w" ? { title: "Delete this post?", body: "The photo goes too, and it stops counting towards the streak.", ok: "Delete", danger: true } : { title: "Remove this time off?", ok: "Remove", danger: true })) return;
  await act(b, () => api((kind === "w" ? "workouts/" : "holidays/") + id, { method: "DELETE" }), "Deleted");
  if (older.some((w) => w.id === id)) { older = older.filter((w) => w.id !== id); render(); }
}
async function evAction(b) {
  const [a, id, date, time] = b.dataset.ev.split("|");
  const e = S.events.find((x) => x.id === id), mine = e && (e.responses || {})[S.me.username];
  if (!e) return;
  if (a === "going" || a === "no") {
    const me = S.me.username, was = e.responses || {}, r = mine && mine.r === a ? null : a;
    e.responses = { ...was }; if (r) e.responses[me] = { r, at: Date.now() }; else delete e.responses[me];
    buzz(); edits++; changed(); render();
    try { Object.assign(e, (await api(`events/${id}/respond`, { body: { r } })).event); edits++; changed(); render(); } catch (err) { e.responses = was; changed(); render(); toast(err.message); }
    return;
  }
  if (a === "move") { if (await ask({ title: `Move to ${dayLabel(date)}${time ? " at " + time : ""}?`, body: "Everyone gets asked again.", ok: "Move it" })) act(b, () => api(`events/${id}/move`, { body: { date, time } }), "Moved"); return; }
  if (a === "cancel") { if (await ask({ title: `Cancel ${e.activity}?`, body: "Anyone who said yes gets told.", ok: "Cancel it", danger: true })) act(b, () => api(`events/${id}`, { method: "DELETE" }), "Cancelled"); return; }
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
  const earned = S.badges[u] || {}; let done = () => {};
  sheet(`<div data-self="${esc(u)}"><div class="friend">${avatar(u, "l")}<h2>${esc(me ? m.name + " (you)" : m.name)}</h2>
    <div class="big">${ic("flame")}<b>${s.current}</b></div><p class="mute">day streak · best ${s.best}</p>
    ${weekStrip(u)}<p class="mute">${s.restLeft} of ${S.cfg.restDays} rest days left this week</p>
    ${!me && s.atRisk ? `<p class="riskline">Their streak ends at midnight</p>` : ""}
    ${!me ? `<button class="btn ${s.atRisk ? "pri" : ""} full" id="nudge">👊 Nudge ${esc(m.name)}</button>` : s.current ? `<button class="btn full" id="shareme">${ic("share")}Share your streak</button>` : ""}
  </div>
  <div id="fwait"></div>
  <div class="pstats"><div><b>${total}</b><small>Workouts</small></div><div><b>${month}</b><small>This month</small></div><div><b>${bestM ? bestM[1] : 0}</b><small>${bestM ? "Best: " + new Date(bestM[0] + "-15").toLocaleDateString("en-GB", bestM[0].slice(0, 4) === S.today.slice(0, 4) ? { month: "short" } : { month: "short", year: "numeric" }) : "Best month"}</small></div><div><b id="fav">…</b><small>Favourite</small></div><div><b id="ses">…</b><small>Sessions</small></div><div><b id="pbn">…</b><small>PBs</small></div></div>
  <div id="pblist"></div>
  ${me ? `<h3 class="lbl">Your streak stories</h3><div id="runs"><p class="mute small">Loading…</p></div>` : ""}
  <h3 class="lbl">Posts</h3><div id="fgrid"></div>
  <h3 class="lbl">Last 6 months</h3>${heatmap(u)}
  <h3 class="lbl">Badges</h3>
  <div class="badges">${Object.entries(BADGES).map(([k, b]) => { const goal = b.streak || b.total, have = Math.min(goal, b.streak ? s.best : total); return `<div class="bdg ${earned[k] ? "on" : ""}"><span aria-hidden="true">${b.e}</span><small>${esc(b.t)}${earned[k] && earned[k].n > 1 ? ` ×${earned[k].n}` : ""}</small>${!earned[k] && goal ? `<div class="pbar" role="img" aria-label="${have} of ${goal}"><i style="width:${(have / goal) * 100}%"></i></div><em>${have}/${goal}</em>` : `<em>${earned[k] ? new Date(earned[k].at).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "2-digit" }) : esc(b.d)}</em>`}</div>`; }).join("")}</div></div>`, (el, close) => {
    // Posts and time off by this person, and which ones still need votes. Redrawn after every vote.
    const paint = () => {
      const posts = allWorkouts().filter((w) => w.user === u).sort((a, b) => b.created - a.created);
      const offs = offOf(u).filter((h) => h.status === "pending" && Date.now() - h.created < 48 * 3600e3);
      const waiting = [...posts.filter((w) => w.status === "pending"), ...offs];
      const mineToDo = waiting.filter((x) => !(x.votes || {})[S.me.username]).length;
      morph($("#fwait", el), !waiting.length ? "" : `<h3 class="lbl">${me ? "Waiting for votes" : mineToDo ? `Needs your vote · ${mineToDo}` : "Waiting for votes"}</h3>
        <div class="stack fwait" style="margin-top:0">${waiting.map((x) => x.photo ? post(x) : timeOffCard(x)).join("")}</div>`);
      morph($("#fgrid", el), posts.length ? `<div class="pgrid">${posts.map((w) => `<button class="pg ${w.status}" data-key="g-${w.id}" data-post="w|${w.id}" aria-label="${esc(w.activity || "Workout")}, ${dayLabel(w.date)}, ${w.status === "pending" ? "waiting for votes" : w.status === "denied" ? "not approved" : "approved"}">
          <img src="/api/photo/${esc(w.photo)}?s=1" alt="" loading="lazy">${w.status === "pending" ? `<span class="pgs">${ic("clock")}${me || (w.votes || {})[S.me.username] ? "Waiting" : "Vote"}</span>` : w.status === "denied" ? `<span class="pgs no">${ic("x")}</span>` : ""}${w.pb ? `<span class="pgpb">🏆</span>` : ""}</button>`).join("")}</div>
        <p class="mute small" style="margin-top:6px">Posts from the last 2 months. Tap one to open it.</p>` : `<p class="mute small">No posts in the last 2 months.</p>`);
    };
    paint(); live.add(paint); done = () => live.delete(paint);
    const sm = $("#shareme", el); if (sm) sm.onclick = () => shareStreak(sm);
    if (!me && el.querySelector(".fwait")) setTimeout(() => el.querySelector("#fwait").scrollIntoView({ behavior: "smooth", block: "start" }), 350);
    const n = $("#nudge", el); if (n) n.onclick = async () => { n.disabled = true; try { await api("nudge/" + u, { body: {} }); toast("Nudge sent 👊"); close(); } catch (e) { toast(e.message); n.disabled = false; } };
    api("profile/" + encodeURIComponent(u)).then((p) => {
      const f = Object.entries(p.types).sort((a, b) => b[1] - a[1])[0]; $("#fav", el).textContent = f ? f[0] : "–";
      $("#ses", el).textContent = p.sessions; $("#pbn", el).textContent = p.pbs.length;
      if (p.pbs.length) $("#pblist", el).innerHTML = `<h3 class="lbl">Personal bests</h3><div class="card list">${p.pbs.map((x) => `<div class="li"><span>🏆 <b>${esc(pbText(x.pb))}</b></span><span class="mute small">${dayLabel(x.date)}</span></div>`).join("")}</div>`;
    }).catch(() => { for (const x of ["#fav", "#ses", "#pbn"]) $(x, el).textContent = "–"; });
    if (me) api("story/" + encodeURIComponent(u)).then((r) => {
      $("#runs", el).innerHTML = r.runs.length ? `<p class="mute small" style="margin-bottom:8px">Only you can see stories from streaks that have ended.</p><div class="card list">${r.runs.map((x) => `<button class="li" data-run="${x.from}"><span class="row">${ic("flame")}<b>${x.len} days</b>${x.live ? ' <span class="chip ok">Live</span>' : ""}</span><span class="mute small">${dayLabel(x.from)} to ${x.live ? "now" : dayLabel(x.to)}</span></button>`).join("")}</div>` : `<p class="mute small">Your streaks of 2 days or more will appear here.</p>`;
      el.querySelectorAll("[data-run]").forEach((b) => b.onclick = () => openStory(u, b.dataset.run));
    }).catch(() => { $("#runs", el).innerHTML = `<p class="mute small">Couldn't load these. Check your signal.</p>`; });
  }, () => done());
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
  delGoal: async (b) => { if (await ask({ title: "Remove this squad goal?", ok: "Remove", danger: true })) act(b, () => api("goals/" + b.dataset.id, { method: "DELETE" }), "Removed"); },
  newSave: () => openSave(),
  newPoll: () => openPoll(),
  closePoll: (b) => act(b, () => api(`polls/${b.dataset.id}/close`, { body: {} }), "Poll closed"),
  delPoll: async (b) => { if (await ask({ title: "Delete this poll?", ok: "Delete", danger: true })) act(b, () => api("polls/" + b.dataset.id, { method: "DELETE" }), "Deleted"); },
  planFromPoll: (b) => { const p = S.polls.find((x) => x.id === b.dataset.id); const counts = p.options.map((_, i) => Object.values(p.votes).filter((v) => v === i).length); openEvent(p.options[counts.indexOf(Math.max(...counts))]); },
  delChallenge: async (b) => { if (await ask({ title: "Remove this challenge?", ok: "Remove", danger: true })) act(b, () => api("challenges/" + b.dataset.id, { method: "DELETE" }), "Removed"); },
  stopSeries: async (b) => { if (await ask({ title: "Stop repeating every week?", body: "This week's session stays.", ok: "Stop repeating" })) act(b, () => api(`series/${b.dataset.id}/stop`, { body: {} }), "Stopped repeating"); },
  myProfile: () => openFriend(S.me.username),
  async newInvite(b) { b.disabled = true; try { const r = await api("admin/invites", { body: {} }); invites = null; showInvite(r.invite.token); render(); } catch (e) { toast(e.message); b.disabled = false; } },
  showInvite: (b) => showInvite(b.dataset.t),
  revokeInvite: (b) => act(b, async () => { await api("admin/invites/" + b.dataset.t, { method: "DELETE" }); invites = null; }, "Link turned off"),
  newTimeOff: () => openTimeOff(),
  async push(b) {
    const on = b.getAttribute("aria-checked") === "true";
    try {
      const reg = await navigator.serviceWorker.ready;
      if (on) { const sub = await reg.pushManager.getSubscription(); if (sub) { await api("push", { body: { remove: sub.endpoint } }); await sub.unsubscribe(); } store.del("push"); toast("Notifications off"); }
      else {
        if ((await Notification.requestPermission()) !== "granted") return toast("Notifications are blocked in your phone's settings");
        const { key } = await api("push");
        const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64(key) });
        await api("push", { body: { sub: sub.toJSON() } }); store.set("push", 1); toast("Notifications on");
      }
      await load();
    } catch (e) { toast(e.message || "Couldn't change notifications"); }
  },
  pref: (b) => act(null, () => api("push", { body: { prefs: { [b.dataset.k]: b.getAttribute("aria-checked") !== "true" } } })),
  activity: () => openActivity(),
  setupDone: () => { store.set("setup_done", 1); render(); toast("You can do these any time in Me"); },
  firstPost: () => openCamera(),
  install: () => openInstall(),
  pushStep: () => { if (ios() && !standalone()) return openInstall("Notifications only work from the Home Screen on iPhone, so do this first."); EXTRA.push({ getAttribute: () => "false" }); },
  dropQueued: async (b) => { if (!await ask({ title: "Delete this unsent post?", body: "The photo isn't saved anywhere else.", ok: "Delete", danger: true })) return; await outbox.remove(b.dataset.id); queue = queue.filter((q) => q.cid !== b.dataset.id); changed(); render(); },
  pickAvatar: () => {
    const f = $("#avfile") || $("#avfile2"); f.value = "";
    f.onchange = async () => {
      const file = f.files && f.files[0]; if (!file) return;
      try { toast("Uploading…"); const photo = await squarePhoto(file, 512); const r = await api("me/avatar", { body: { photo } }); S.me = { ...S.me, ...r.user }; toast("Profile photo updated"); await load(); }
      catch (e) { toast(e.message || "Couldn't use that photo"); }
    };
    f.click();
  },
  board: (b) => { board = b.dataset.b; render(); },
  units: (b) => { S.me.units = b.dataset.u; render(); act(null, () => api("account", { body: { units: b.dataset.u } }), b.dataset.u === "lb" ? "Showing pounds" : "Showing kilos"); },
  removeAvatar: async (b) => { if (await ask({ title: "Remove your profile photo?", ok: "Remove", danger: true })) act(b, () => api("me/avatar", { method: "DELETE" }), "Photo removed"); },
  saveName: (b) => act(b, () => api("account", { body: { name: $("#nm").value } }), "Saved"),
  savePw: (b) => act(b, () => api("account", { body: { current: $("#pw0").value, next: $("#pw1").value } }), "Password changed"),
  async logout() {
    if (queue.length && !await ask({ title: "Log out with a post waiting?", body: "It stays on this phone and sends when you log back in.", ok: "Log out" })) return;
    try { await api("logout", { body: {} }); } catch (e) { return toast(e.message); }
    signedOut();
  },
  addUser: (b) => act(b, async () => { await api("admin/users", { body: { username: $("#au").value, name: $("#an").value, password: $("#ap").value } }); adminUsers = null; }, "Added. Send them their username and password."),
  saveRules: (b) => act(b, () => api("admin/settings", { body: { groupName: $("#cg").value, need: +$("#cn").value, restDays: +$("#cr").value, maxHoliday: +$("#cm").value } }), "Rules saved"),
  userAction(sel) {
    sel.onchange = async () => {
      const u = sel.dataset.u, a = sel.value; sel.value = ""; let body = null;
      if (a === "reset") {
        const pw = await ask({ title: `New password for ${member(u).name}`, body: "Send this to them. They can change it in Me.", ok: "Set password", input: { value: newId().slice(0, 10), label: "New password", cap: "none", max: 100 } });
        if (!pw) return; body = { password: pw };
      }
      if (a === "disable" || a === "enable") body = { disabled: a === "disable" };
      if (a === "admin" || a === "member") body = { role: a };
      if (a === "delete") { if (await ask({ title: `Delete ${member(u).name}?`, body: "Their login goes. Past posts stay.", ok: "Delete", danger: true })) act(null, async () => { await api("admin/users/" + encodeURIComponent(u), { method: "DELETE" }); adminUsers = null; }, "Deleted"); return; }
      if (body) act(null, async () => { await api("admin/users/" + encodeURIComponent(u), { body }); adminUsers = null; }, "Saved");
    };
  },
};
const b64 = (s) => { const p = "=".repeat((4 - (s.length % 4)) % 4); const r = atob((s + p).replace(/-/g, "+").replace(/_/g, "/")); return Uint8Array.from(r, (c) => c.charCodeAt(0)); };

/* ---------- sheets ---------- */
function openPost(id, kind = "w") {
  let paint;
  sheet(`<div id="onepost"></div>`, (el) => {
    paint = () => {
      const it = findItem(kind, id);
      morph($("#onepost", el), !it ? `<p class="mute">This post isn't here any more.</p>` : `<div data-self="${esc(it.user || "")}">${kind === "w" ? post(it) : card(it)}</div>`);
    };
    paint(); live.add(paint);
  }, () => live.delete(paint));
}
// Crops the middle of a picture to a square and shrinks it: profile photos, and the small version of each post.
async function squarePhoto(file, size) {
  const url = typeof file === "string" ? file : URL.createObjectURL(file);
  try {
    const img = await new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => no(new Error("Couldn't open that picture")); i.src = url; });
    const side = Math.min(img.naturalWidth, img.naturalHeight), c = document.createElement("canvas"); c.width = c.height = size;
    c.getContext("2d").drawImage(img, (img.naturalWidth - side) / 2, (img.naturalHeight - side) / 2, side, side, 0, 0, size, size);
    return c.toDataURL("image/jpeg", 0.8);
  } finally { if (url !== file) URL.revokeObjectURL(url); }
}
function viewPhoto(id) {
  const w = allWorkouts().find((x) => x.photo === id), mine = w && w.user === S.me.username;
  const v = document.createElement("div"); v.className = "viewer"; v.setAttribute("role", "dialog"); v.setAttribute("aria-label", "Photo"); v.tabIndex = -1;
  v.innerHTML = `<img src="/api/photo/${esc(id)}" alt="${w ? esc(nameOf(w.user)) + "'s" : "Workout"} photo"><button class="vx" aria-label="Close">${ic("x")}</button>${mine ? `<button class="btn vshare" id="vs">${ic("share")}Share</button>` : ""}`;
  document.body.append(v);
  const close = openLayer(v, () => v.remove());
  v.onclick = (e) => { if (!e.target.closest("#vs")) close(); };
  if (mine) $("#vs", v).onclick = (e) => sharePost(w, e.currentTarget);
  $(".vx", v).focus();
}

/* ---------- sharing and celebrating ---------- */
async function doShare(btn, card, text) {
  if (btn) btn.disabled = true;
  try { const r = await shareImage(await drawCard({ group: S.cfg.groupName, ...card }), text); if (r === "saved") toast("Picture saved"); }
  catch { toast("Couldn't make the picture"); } finally { if (btn) btn.disabled = false; }
}
// what the streak is on a post's day, counting the post itself even if it's still waiting for votes
const streakWith = (w) => (w.status === "denied" ? 0 : streak({ ...heldDays(w.user), [w.date]: 1 }, offOf(w.user), w.date, S.cfg.restDays).current);
const sharePost = (w, btn) => { const n = streakWith(w); return doShare(btn, { photo: `/api/photo/${w.photo}`, big: n || null, label: "day streak", title: w.pb ? `New PB: ${pbText(w.pb)}` : w.activity || "Workout", sub: dayLabel(w.date) === "Today" ? new Date().toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" }) : dayLabel(w.date) }, `Day ${n} 🔥`); };
const shareStreak = (btn) => { const s = status(S.me.username), last = allWorkouts().find((w) => w.user === S.me.username && w.status === "approved"); return doShare(btn, { photo: last ? `/api/photo/${last.photo}` : null, big: s.current, label: "day streak", title: S.me.name, sub: `Best: ${s.best} days` }, `${s.current} days 🔥`); };
// After the first post of the day: what it does for the streak.
function posted(w) {
  const mine = S.workouts.filter((x) => x.user === S.me.username && x.date === w.date), n = streakWith(w);
  if (mine.length > 1 || topLayer()) return toast(w.status === "approved" ? "Posted 🔥" : "Posted. Waiting for the squad");
  const need = needFor("w", S.me.username);
  sheet(`<div class="posted"><div class="big">${ic("flame")}<b>${n}</b></div><h2>${n === 1 ? "day down. You're off" : "days in a row"}</h2>
    <p class="mute">${w.status === "approved" ? "Counted. See you tomorrow." : `Counts as soon as ${need === 1 ? "someone approves" : `${need} people approve`} it. Your streak is safe until then.`}</p>${weekStrip(S.me.username)}
    <div class="btns" style="margin-top:14px"><button class="btn" id="ps">${ic("share")}Share</button><button class="btn pri" data-close>Done</button></div></div>`, (el) => { $("#ps", el).onclick = (e) => sharePost(w, e.currentTarget); });
}
// A new badge since you last looked gets its own moment.
function celebrate() {
  const mine = S.badges[S.me.username] || {}, now = Object.fromEntries(Object.entries(mine).map(([k, v]) => [k, v.n || 1])), seen = store.get("badges");
  store.set("badges", now);
  if (!seen || topLayer() || document.hidden) return;
  const fresh = Object.keys(now).filter((k) => BADGES[k] && now[k] > (seen[k] || 0)); if (!fresh.length) return;
  const k = fresh.sort((a, b) => (BADGES[b].streak || BADGES[b].total || 0) - (BADGES[a].streak || BADGES[a].total || 0))[0], b = BADGES[k];
  buzz(40);
  sheet(`<div class="posted badge"><div class="medal" aria-hidden="true">${b.e}</div><h2>${esc(b.t)}</h2><p class="mute">${esc(b.d)}. The squad can see it in the feed.</p>
    <div class="btns" style="margin-top:16px"><button class="btn" id="bs">${ic("share")}Share</button><button class="btn pri" data-close>Nice</button></div></div>`, (el) => { $("#bs", el).onclick = (e) => doShare(e.currentTarget, { emoji: b.e, title: b.t, sub: `${S.me.name} · ${b.d}` }, b.t); });
}
async function openInstall(why = "") {
  if (installEvent) { const ev = installEvent; installEvent = null; ev.prompt(); const r = await ev.userChoice.catch(() => ({})); if (r.outcome === "accepted") toast("Added. Open it from your Home Screen"); render(); return; }
  const steps = ios() ? [["share", "Tap the Share button in Safari's toolbar"], ["plus", "Scroll down and tap Add to Home Screen"], ["flame", "Open Squad Streak from your Home Screen and log in"]]
    : [["settings", "Open your browser's menu (the three dots)"], ["plus", "Tap Install app or Add to Home screen"], ["flame", "Open Squad Streak from your Home Screen"]];
  sheet(`<h2>Add to your Home Screen</h2>${why ? `<p class="mute">${esc(why)}</p>` : ""}<ol class="howto">${steps.map(([i, t]) => `<li>${ic(i)}<span>${t}</span></li>`).join("")}</ol><button class="btn pri full" data-close>Got it</button>`);
}

/* ---------- camera: live photos only ---------- */
// Takes a 4:5 photo from the live camera and stamps the date, time and name on it. No gallery uploads.
async function openCamera() {
  if ($(".cam")) return;
  const cam = document.createElement("div"); cam.className = "cam"; cam.setAttribute("role", "dialog"); cam.setAttribute("aria-label", "Camera"); cam.tabIndex = -1;
  cam.innerHTML = `<div class="finder"><video playsinline autoplay muted></video></div><canvas hidden></canvas>
    <div class="cam-top"><button class="cbtn" data-c="close" aria-label="Close camera">${ic("x")}</button><span class="cam-msg" role="status"></span><button class="cbtn" data-c="flip" aria-label="Switch camera">${ic("repeat")}</button></div>
    <div class="cam-bot"><button class="btn hide" data-c="retry">Try again</button><button class="snap" data-c="snap" aria-label="Take photo"></button></div>`;
  document.body.append(cam);
  const video = $("video", cam), msg = $(".cam-msg", cam);
  let stream = null, facing = store.get("facing", "user"), shot = false;
  const stop = () => stream && stream.getTracks().forEach((t) => t.stop());
  const close = openLayer(cam, () => { stop(); cam.remove(); document.removeEventListener("visibilitychange", onShow); });
  // phones cut the camera when you switch apps: let go of it, then start again on the way back
  const onShow = () => { if (shot) return; if (document.hidden) stop(); else start(); };
  document.addEventListener("visibilitychange", onShow);
  const problem = (t) => { msg.textContent = t; $('[data-c="retry"]', cam).classList.remove("hide"); $(".snap", cam).classList.add("hide"); };
  async function start() {
    stop();
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) { problem("This browser can't open the camera. Open the app in Safari or Chrome."); return; }
    try {
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: facing, width: { ideal: 1440 }, height: { ideal: 1440 } }, audio: false });
      video.srcObject = stream; video.classList.toggle("mirror", facing === "user"); msg.textContent = "";
      if (!cam.isConnected) return stop();
      $('[data-c="retry"]', cam).classList.add("hide"); $(".snap", cam).classList.remove("hide");
    } catch (e) { problem(e.name === "NotAllowedError" ? "Camera access is off. Allow it in your phone's settings for this app, then try again." : "Couldn't start the camera. Is another app using it?"); }
  }
  cam.querySelector('[data-c="close"]').onclick = close;
  cam.querySelector('[data-c="flip"]').onclick = () => { facing = facing === "user" ? "environment" : "user"; store.set("facing", facing); start(); };
  cam.querySelector('[data-c="retry"]').onclick = start;
  cam.querySelector('[data-c="snap"]').onclick = async () => {
    if (!video.videoWidth) return;
    const takenAt = Date.now(), c = $("canvas", cam), W = 1080, H = 1350;
    c.width = W; c.height = H; const g = c.getContext("2d");
    const vw = video.videoWidth, vh = video.videoHeight, k = Math.max(W / vw, H / vh), sw = W / k, sh = H / k;
    g.save(); if (facing === "user") { g.translate(W, 0); g.scale(-1, 1); }
    g.drawImage(video, (vw - sw) / 2, (vh - sh) / 2, sw, sh, 0, 0, W, H); g.restore();
    buzz(20); shot = true;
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
  // your own most-used types come first
  const used = {}; for (const w of allWorkouts()) if (w.user === S.me.username) used[w.activity] = (used[w.activity] || 0) + 1;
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
      <button class="send" id="send" aria-label="Post">${ic("arrow-up")}</button></div>
      <p class="err" id="err"></p>
    </div></div>`;
  // Workout types: the usual ones, then your own saved activities, then "Other" to type something new.
  let other = false;
  const ownActs = () => (S.me.acts || []).filter((x) => !TYPES.some(([n]) => n.toLowerCase() === x.toLowerCase()));
  const paintTypes = () => {
    const row = $("#ctypes", cam), x = row.scrollLeft;
    row.innerHTML = `<button class="opt" aria-pressed="${other}" id="cot">${ic("plus")}Other</button>`
      + [...ownActs().map((n) => [n, typeIcon(n)]), ...TYPES].sort((a, b) => (used[b[0]] || 0) - (used[a[0]] || 0)).map(([n, i]) => `<button class="opt" aria-pressed="${n === type && !other}" data-t="${esc(n)}">${ic(i)}${esc(n)}</button>`).join("");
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
      // saved on the phone first, then sent, so losing signal never loses the photo
      const q = { cid: newId(), user: S.me.username, created: Date.now(), body: { activity, note: $("#cap", cam).value, photo, small: await squarePhoto(photo, 360).catch(() => undefined), date, takenAt, tags, pb } };
      await outbox.put(q); queue.push(q);
      closeCam(); tab = "feed"; history.replaceState(null, "", "#feed"); changed(); render(); window.scrollTo(0, 0);
      flush();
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
    <div class="seg" role="group" aria-label="Type" id="ctype"><button class="on" data-ty="most">Most days wins</button><button data-ty="target">Hit a target</button></div>
    <div class="fld"><input class="in" id="cti" maxlength="60" placeholder="Name, e.g. Most days in January" aria-label="Challenge name"></div>
    <div class="grid2 fld"><div><label class="f" for="cf">From</label><input class="in" id="cf" type="date" value="${S.today}"></div><div><label class="f" for="cto">To</label><input class="in" id="cto" type="date" min="${S.today}" value="${mEnd.toISOString().slice(0, 10)}"></div></div>
    <div class="fld hide" id="ctw"><label class="f" for="ctg">Target training days</label><input class="in" id="ctg" type="number" min="1" max="92" value="12" inputmode="numeric"></div>
    <p class="mute small" style="margin-top:8px" id="chelp">Whoever trains the most days wins a badge.</p>
    <p class="err" id="cerr"></p>
    <button class="btn pri full" id="csend">Start challenge</button>`, (el, close) => {
    let type = "most";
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
    try { await api("join", { body: { token, name: $("#jn").value, username: $("#ju").value.trim().toLowerCase(), password: $("#jp").value } }); history.replaceState(null, "", "#feed"); store.set("badges", {}); await start(); toast("Welcome to the squad 🔥"); }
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
  v.tabIndex = -1; document.body.append(v);
  let shut = false;
  const close = openLayer(v, () => { shut = true; clearTimeout(timer); v.remove(); document.removeEventListener("keydown", key); });
  const go = (n) => { if (n < 0) n = 0; if (n >= posts.length) return close(); i = n; draw(); };
  const key = (e) => { if (topLayer() && topLayer().el !== v) return; if (e.key === "ArrowRight") go(i + 1); if (e.key === "ArrowLeft") go(i - 1); };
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
    v.querySelector("[data-sw]").onclick = () => { close(); if (!topLayer()) openFriend(u); };
    const tapped = () => Date.now() - (+v.dataset.down || Date.now()) < 350; // a long hold was a pause, not a tap
    v.querySelector(".snav.l").onclick = () => { if (tapped()) go(i - 1); };
    v.querySelector(".snav.r").onclick = () => { if (tapped()) go(i + 1); };
    // the timer waits for the photo, and holding a finger down pauses it
    const img = $("img", v), bar = $(".sbars .now", v); v.classList.add("wait");
    let left = 4500, from = 0;
    const play = () => { if (shut || v.classList.contains("held")) return; v.classList.remove("wait"); from = Date.now(); clearTimeout(timer); timer = setTimeout(() => go(i + 1), left); };
    const pause = () => { if (from) left -= Date.now() - from; from = 0; clearTimeout(timer); };
    if (img.complete && img.naturalWidth) play(); else { img.onload = play; img.onerror = play; }
    v.onpointerdown = (e) => { if (!e.target.closest(".snav")) return; v.dataset.down = Date.now(); v.classList.add("held"); pause(); };
    v.onpointerup = v.onpointercancel = () => { if (!v.classList.contains("held")) return; v.classList.remove("held"); if (bar.isConnected) play(); };
    if (posts[i + 1]) new Image().src = `/api/photo/${posts[i + 1].photo}`;
  }
  draw(); v.focus();
}

/* ---------- login ---------- */
function renderLogin(msg = "") {
  app.innerHTML = `<main class="login"><form class="card" id="lf">
    <img class="logo" src="/icons/logo.svg" alt="">
    <h1>Squad Streak</h1><p class="mute" style="margin-bottom:18px">Log in to see how the squad's doing.</p>
    <div class="fld"><label class="f" for="u">Username</label><input class="in" id="u" autocomplete="username" autocapitalize="none" required></div>
    <div class="fld"><label class="f" for="p">Password</label><input class="in" id="p" type="password" autocomplete="current-password" required></div>
    <p class="err" id="lerr">${esc(msg)}</p>
    <button class="btn pri full" style="margin-top:8px">Log in</button>
    <p class="mute small" style="margin-top:14px;text-align:center">Forgotten your password? Ask whoever runs your group to reset it.</p>
  </form></main>`;
  $("#lf").onsubmit = async (e) => {
    e.preventDefault(); const btn = e.target.querySelector("button"); btn.disabled = true;
    try { await api("login", { body: { username: $("#u").value.trim(), password: $("#p").value } }); await start(); }
    catch (err) { $("#lerr").textContent = err.message; btn.disabled = false; }
  };
}

/* ---------- start ---------- */
async function start() {
  await load();
  queue = await outbox.all(S.me.username); changed();
  route(); flush();
}
if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("/sw.js").catch(() => {});
  // tapping a notification while the app is open
  navigator.serviceWorker.addEventListener("message", (e) => { if (e.data && e.data.go) { location.hash = e.data.go; refresh(); } if (e.data && e.data.refresh) refresh(); });
}
(async () => {
  const join = /^#join\/([A-Za-z0-9_-]{16,64})$/.exec(location.hash);
  // show what was on screen last time straight away, then refresh it
  const last = join ? null : store.get("state");
  if (last && last.me && last.members) { S = last; try { queue = await outbox.all(S.me.username); render(); } catch { S = null; store.del("state"); } }
  try { await start(); } catch (e) {
    if (S) { route(); return; }          // offline, showing the last known screen
    if (join) return renderJoin(join[1]);
    renderLogin(e instanceof Offline ? e.message : "");
  }
})();
