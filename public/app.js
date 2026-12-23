// Let's Gym front end. Five pages you can swipe between: Feed, Plans, Camera, Streaks, You.
import { streak, coveredDays, daysIn, withPending, runs, freezes, flagOpen } from "/streak.js";
import { BADGES, BADGE_GROUPS, REACTIONS } from "/badges.js";
import { AWARDS, monthlyAwards } from "/awards.js";
import { morph, sheet, ask, openLayer, closeLayers, topLayer } from "/ui.js";
import { outbox, newId } from "/outbox.js";
import { drawCard, shareImage } from "/share.js";
import { I, ic, at, chevron, DAY, WORDMARK, MEDALS, badgeColours, badgeSvg, awardIcon } from "/look.js";

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const app = $("#app");
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const plural = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;
document.body.insertAdjacentHTML("afterbegin", badgeColours());

// Optional workout types. Anything else can be typed in and saved for next time.
const TYPES = [
  ["Legs", "dumbbell"], ["Push", "dumbbell"], ["Pull", "dumbbell"], ["Cardio", "heart-pulse"], ["Gym", "dumbbell"], ["Upper body", "dumbbell"], ["Running", "footprints"],
  ["Swimming", "waves"], ["Football", "volleyball"], ["Badminton", "feather"], ["Cycling", "bike"], ["Walking", "footprints"], ["Class", "activity"],
];
const typeIcon = (a) => (TYPES.find(([n]) => n.toLowerCase() === String(a).toLowerCase()) || [0, "activity"])[1];
const OFF = { ill: ["Ill", "thermometer"], holiday: ["Holiday", "plane"], injury: ["Injury", "bandage"], other: ["Other", "clock"], save: ["Streak save", "shield-check"], freeze: ["Freeze", "clock"] };
const NOTIFS = [
  ["votes", "Waiting for your vote", "At 8pm, if posts or time off still need your yes or no"],
  ["warn6", "6pm streak warning", "If your streak ends at midnight"],
  ["warn10", "10pm streak warning", "Last call before midnight"],
  ["lastRest", "Last rest day used", "So you know you can't miss another day this week"],
  ["timeOffEnd", "Time off ending", "On the last day of your time off"],
  ["friends", "Friends at risk", "When a friend's streak is about to end, so you can nudge them"],
  ["summary", "Daily summary", "Who trained today, at 9pm"],
];
// What the admin can switch off for the whole group.
const FEATURES = [["dual", "Dual photo (gym shot and selfie)"], ["tag", "Tag friends in posts"], ["flag", "Flagging posts"], ["reacts", "Reactions"], ["comments", "Comments"], ["freeze", "Streak freezes"], ["saves", "Streak saves"],
  ["timeoff", "Time off requests"], ["group", "Group streak"], ["badges", "Badges"], ["stories", "Streak stories"], ["recap", "Weekly recap"], ["awards", "Monthly awards"], ["goals", "Group goals"], ["challenges", "Challenges"], ["plans", "Planned sessions"], ["polls", "Polls"]];

let S = null, older = [], olderMonth = null, tab = "camera", who = null;
const has = (f) => !((S && S.cfg.off) || []).includes(f);

// Small things remembered on this phone. Never throws, even in private browsing.
const store = {
  get(k, d = null) { try { const v = localStorage.getItem("ss_" + k); return v === null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem("ss_" + k, JSON.stringify(v)); } catch { /* full or blocked */ } },
  del(k) { try { localStorage.removeItem("ss_" + k); } catch { /* blocked */ } },
};
// Appearance: follow the phone (default), or always light or dark. Remembered on this device.
const getTheme = () => { try { return localStorage.getItem("ss_theme") || "system"; } catch { return "system"; } };
function applyTheme(t) {
  if (t === "light" || t === "dark") document.documentElement.dataset.theme = t; else delete document.documentElement.dataset.theme;
  const m = $('meta[name="theme-color"]'); if (m) m.content = getComputedStyle(document.body).backgroundColor; // the phone's status bar matches the page
}
applyTheme(getTheme());
matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => applyTheme(getTheme()));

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
function signedOut() {
  S = null; etag = null; store.del("state"); older = []; olderMonth = null; adminUsers = invites = null; draft = null; stopCamera(); closeLayers();
  if (window.caches) caches.delete("ss-photos").catch(() => {});
  if (navigator.clearAppBadge) navigator.clearAppBadge().catch(() => {});
  renderWelcome();
}
const buzz = (ms = 12) => { if (navigator.vibrate) navigator.vibrate(ms); };
function toast(title, body = "") {
  const t = $("#toasts");
  t.innerHTML = `<div class="toast" role="status"><span class="appic">${I.flame.replace("#FF6A2C", "#fff")}</span><span class="sp"><b>${esc(title)}</b>${body ? `<div>${esc(body)}</div>` : ""}</span></div>`;
  clearTimeout(toast.t); toast.t = setTimeout(() => { t.innerHTML = ""; }, body ? 4200 : 2800);
}
async function act(btn, fn, ...ok) {
  if (btn) btn.disabled = true;
  try { await fn(); if (ok[0]) toast(...ok); await load(); } catch (e) { toast(e.message); } finally { if (btn) btn.disabled = false; }
}

/* ---------- helpers ---------- */
const me = () => S.me.username;
const group = () => S.cfg.groupName;
const isAdmin = () => S.me.role === "admin", isMod = () => isAdmin() || S.me.role === "co";
const member = (u) => S.members.find((m) => m.username === u) || { username: u, name: u || "Someone", color: "#8E8782" };
const nameOf = (u) => (u === me() ? "You" : member(u).name);
const listNames = (us) => us.length < 2 ? us.map(nameOf).join("") : us.slice(0, -1).map(nameOf).join(", ") + " and " + (us[us.length - 1] === me() ? "you" : nameOf(us[us.length - 1]));
// PBs are typed as text ("Bench 95kg"). Weights in them are shown in each person's chosen units.
const units = () => (S.me && S.me.units) || "kg";
const pbText = (t) => String(t || "").replace(/(\d+(?:\.\d+)?)\s*(kgs?|kilos?|kilograms?|lbs?|pounds?)\b/gi, (all, n, u) => {
  const isKg = /^k/i.test(u), want = units();
  if ((isKg && want === "kg") || (!isKg && want === "lb")) return all;
  const v = isKg ? parseFloat(n) * 2.20462 : parseFloat(n) / 2.20462;
  return (isKg ? Math.round(v) : Math.round(v * 2) / 2) + want;
});
const avatarUrl = (u, v) => `/api/avatar/${encodeURIComponent(u)}?v=${encodeURIComponent(v)}`;
const avBg = (m) => `background:${esc(m.color || "#8E8782")}${m.avatar ? ` url('${avatarUrl(m.username, m.avatar)}') center/cover` : ""}`;
const av = (u, cls = "", px = 0) => { const m = member(u); return `<span class="av ${cls}" style="${avBg(m)}${px ? `;width:${px}px;height:${px}px;font-size:${px * 0.38}px` : ""}" aria-hidden="true">${m.avatar ? "" : esc((m.name || u || "?")[0].toUpperCase())}</span>`; };
const addDays = (s, n) => { const d = new Date(s + "T12:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const fmt = (s, o) => new Date(s + "T12:00:00Z").toLocaleDateString("en-GB", { ...o, timeZone: "UTC" });
const dayLabel = (s) => s === S.today ? "Today" : s === addDays(S.today, -1) ? "Yesterday" : s === addDays(S.today, 1) ? "Tomorrow" : fmt(s, { weekday: "short", day: "numeric", month: "short" });
const ago = (t) => { const m = Math.round((Date.now() - t) / 60e3); return m < 1 ? "just now" : m < 60 ? m + " min ago" : m < 1440 ? Math.round(m / 60) + "h ago" : Math.round(m / 1440) + "d ago"; };
const clock = (t) => new Date(t).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/London" });
const others = (u) => S.members.filter((m) => m.username !== u).length;
const majority = (n) => (n > 0 ? Math.floor(n / 2) + 1 : 0);
const needFor = (kind, owner) => (kind === "h" ? majority(others(owner)) : Math.min(S.cfg.need, others(owner)));
const weekStart = (s) => { const d = new Date(s + "T12:00:00Z"); return addDays(s, -((d.getUTCDay() + 6) % 7)); };
const allWorkouts = () => [...S.workouts, ...older];
// the clock in the UK, where days start and end
const ukParts = () => { const [h, m] = new Date().toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: "Europe/London" }).split(":").map(Number); return h * 60 + m; };
const hoursLeft = () => Math.max(1, Math.ceil((1440 - ukParts()) / 60)), dayLeftPct = () => ((1440 - ukParts()) / 1440) * 100;

// Streak sums are worked out once per person per refresh, then reused all over the screen.
let memo = new Map(), memoFor = null;
function once(key, fn) { if (memoFor !== S.days) { memo = new Map(); memoFor = S.days; } if (!memo.has(key)) memo.set(key, fn()); return memo.get(key); }
const changed = () => { memoFor = null; }; // call after editing S in place
const offOf = (u) => S.holidays.filter((h) => h.user === u);
// Days that hold someone's streak: approved posts, plus earlier posts still waiting for votes.
const heldDays = (u) => once("held/" + u, () => withPending(S.days[u] || {}, S.workouts.filter((w) => w.user === u), S.today));
const streakOn = (u, day) => once(`on/${u}/${day}`, () => streak(heldDays(u), offOf(u), day, S.cfg.restDays).current);
const runsOf = (u) => once("runs/" + u, () => runs(heldDays(u), offOf(u), S.today, S.cfg.restDays));
const totalOf = (u) => once("total/" + u, () => Object.values(S.days[u] || {}).filter((n) => n > 0).length);
const monthOf = (u) => daysIn(S.days[u], S.today.slice(0, 7) + "-01", S.today);
const freezeOf = (u) => once("fz/" + u, () => freezes(S.days[u] || {}, offOf(u), S.cfg.freezeEvery || 14));
// Today for one person. day: g trained, p waiting for a yes, q flagged, f frozen, h time off, r resting, n nothing yet
const status = (u) => once("status/" + u, () => {
  const s = streak(heldDays(u), offOf(u), S.today, S.cfg.restDays), mine = S.workouts.filter((w) => w.user === u && w.date === S.today);
  const cover = offOf(u).filter((h) => h.status === "approved" && h.from <= S.today && h.to >= S.today);
  const pending = mine.some((w) => w.status === "pending") || (u === me() && queue.some((q) => q.body.date === S.today && !q.error));
  const flagged = s.todayDone && mine.length > 0 && mine.filter((w) => w.status === "approved").every((w) => flagOpen(w));
  const resting = member(u).rest === S.today && s.restLeft > 0;
  const day = flagged ? "q" : s.todayDone ? "g" : pending ? "p" : cover.some((h) => h.kind === "freeze") ? "f" : cover.length ? "h" : resting ? "r" : "n";
  return { ...s, day, restLeft: Math.max(0, s.restLeft - (day === "r" ? 1 : 0)), risk: day === "n" && s.current > 0 && s.restLeft === 0 };
});
const needsMyVote = () => [
  ...S.workouts.filter((w) => w.status === "pending" && w.user !== me() && !(w.votes || {})[me()]).map((w) => ["w", w]),
  ...S.holidays.filter((h) => h.status === "pending" && h.user !== me() && !(h.votes || {})[me()] && Date.now() - h.created < 48 * 3600e3).map((h) => ["h", h]),
];
const canCheck = (w) => flagOpen(w) && w.user !== me() && w.flag.by !== me() && (w.tags || {})[me()] !== "yes";
const started = (e) => e.date < S.today || (e.date === S.today && (!!e.attended || (!!e.time && e.time <= clock(Date.now()))));
const openPlans = () => (has("plans") ? S.events.filter((e) => !started(e) && !(e.responses || {})[me()]).length : 0) + (has("polls") ? S.polls.filter((p) => !p.closed && Date.now() < p.closes && !(me() in p.votes)).length : 0);
const closesIn = (h) => { const left = h.created + 48 * 3600e3 - Date.now(); return left <= 0 ? "Voting closed" : left < 3600e3 ? `${Math.ceil(left / 60e3)}m left to vote` : `${Math.floor(left / 3600e3)}h left to vote`; };
// posts from friends you haven't marked as seen float to the top of the feed
const seenBase = store.get("seenFrom") || (store.set("seenFrom", Date.now() - 864e5), Date.now() - 864e5);
const isSeen = (w) => w.user === me() || w.created < seenBase || (store.get("seenPosts", [])).includes(w.id);
const markSeen = (id) => { const l = store.get("seenPosts", []); if (!l.includes(id)) store.set("seenPosts", [...l, id].slice(-400)); };

/* ---------- load and route ---------- */
let etag = null, loadNo = 0, edits = 0;
const ukToday = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/London", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
async function load() {
  const no = ++loadNo, was = edits;
  const r = await api("state", { raw: true, headers: etag ? { "if-none-match": etag } : {} });
  if (no !== loadNo || was !== edits) return; // something newer happened while this was on its way
  if (r.same && S) { flush(); return; }
  S = r.data; etag = r.etag; changed(); store.set("state", S);
  render(); celebrate(); flush();
}
const refresh = () => load().catch(() => {});
const MAIN = ["feed", "plans", "camera", "streaks", "me"];
const SUB = ["post", "timeoff", "rules", "admin", "settings", "edit", "user"];
let trail = [];
function go(h) { if (location.hash !== "#" + h) location.hash = h; else route(); }
const back = () => { if (trail.length > 1) history.back(); else go("me"); };
function route() {
  if (!S) return;
  const h = (location.hash || "#camera").slice(1), was = tab;
  closeLayers();
  const p = /^post\/([wm])\/([\w-]+)$/.exec(h), u = /^u\/([\w.-]+)$/.exec(h);
  if (p) { history.replaceState(null, "", "#feed"); tab = "feed"; render(); openPost(p[2], p[1]); return; } // from a notification
  if (h.startsWith("join/")) history.replaceState(null, "", "#camera");
  if (u) { tab = "user"; who = u[1]; } else tab = h === "log" ? "camera" : [...MAIN, ...SUB].includes(h) ? h : "camera";
  if (tab === "post" && !draft) { tab = "camera"; history.replaceState(null, "", "#camera"); }
  if (tab === "admin" && !isMod()) tab = "me";
  if (MAIN.includes(tab)) trail = [h]; else if (trail[trail.length - 2] === h) trail.pop(); else if (trail[trail.length - 1] !== h) trail.push(h);
  if (tab === "streaks" && was !== "streaks") board = "now";
  if (tab !== "camera") stopCamera(); else if (was !== "camera" && !draft) { cam.step = 1; cam.first = null; }
  feedShown = PAGE;
  render(); window.scrollTo(0, 0);
  if (tab === "camera" && !cam.on && store.get("camok")) startCamera();
  const a = MAIN.indexOf(was), b = MAIN.indexOf(tab);
  if (a > -1 && b > -1 && a !== b) slide(b > a ? "slideR" : "slideL");
}
addEventListener("hashchange", route);
const typing = () => { const a = document.activeElement; return a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.nodeName); };
const idle = () => !document.hidden && S && !topLayer() && !typing();
document.addEventListener("visibilitychange", () => {
  if (document.hidden) return stopCamera();
  if (S && tab === "camera" && store.get("camok") && !topLayer()) startCamera();
  if (S && !topLayer()) refresh();
});
addEventListener("online", () => { if (S) refresh(); });
setInterval(() => { if (idle()) refresh(); else if (S && !document.hidden) flush(); if (S) paintDock(); }, 60e3);

/* ---------- posts waiting to send ---------- */
let queue = [], sending = false;
async function flush() {
  if (sending || !S || !queue.some((q) => !q.error)) return;
  sending = true;
  try {
    for (const q of queue.filter((x) => !x.error)) {
      try {
        const r = await api("workouts", { body: { ...q.body, cid: q.cid }, wait: 60e3 }), w = r.workout;
        await outbox.remove(q.cid); queue = queue.filter((x) => x !== q);
        if (!S.workouts.some((x) => x.id === w.id)) S.workouts.unshift(w);
        if (w.status === "approved") S.days[me()] = { ...S.days[me()], [w.date]: ((S.days[me()] || {})[w.date] || 0) + 1 };
        edits++; changed(); render();
        if (q.quiet) toast("Posted!", w.status === "approved" ? "It counts already." : "Waiting for a yes from the group."); else posted(w);
        refresh();
      } catch (e) {
        if (e instanceof Offline) { if (!q.quiet) { q.quiet = true; toast("Saved on your phone", "It'll post by itself when you've got signal."); } break; }
        if (!S) return;
        q.error = e.message; await outbox.put(q); changed(); render(); toast("Couldn't post that", e.message); // the server said no: keep the photo so they can see why
      }
    }
  } finally { sending = false; }
}
const queueCard = (q) => `<article class="card row outq" data-key="q-${q.cid}"><img src="${q.body.small || q.body.photo}" alt="">
  <div class="sp"><b>${q.error ? "Couldn't post this" : online ? "Posting…" : "Waiting for signal"}</b><div class="sub small">${q.error ? esc(q.error) : online ? esc(q.body.activity || "Workout") : "Saved on your phone. It'll post by itself."}</div></div>
  ${q.error ? `<button class="iconbtn flat" data-a="dropQueued" data-v="${q.cid}" aria-label="Delete this unsent post">${ic("trash-2")}</button>` : ""}</article>`;

/* ---------- shell ---------- */
const live = new Set(); // open sheets that redraw themselves after each refresh
function render() {
  if (!S) return;
  const today = ukToday(); if (today > S.today) { S.today = today; changed(); } // the day has turned over since the last refresh
  const pills = $$(".seg", app).map((s) => { const o = $("button.on", s); return o && [o.offsetLeft, o.offsetTop, o.offsetWidth, o.offsetHeight]; }), before = render.last;
  const cls = tab === "camera" ? "camwrap" : "scr" + (SUB.includes(tab) ? " nonav" : "");
  morph(app, `<div class="${cls}" data-key="page-${tab}${tab === "user" ? "-" + esc(who) : ""}">${online || tab === "camera" ? "" : `<p class="offpill">${ic("wifi-off", 15)} No connection. Showing what was last loaded.</p>`}${VIEWS[tab]()}</div>`);
  if (before === tab) glide(pills); render.last = tab;
  paintDock(); watchEnd(); ringTilt(); magnet();
  const n = needsMyVote().length + openPlans();
  if (navigator.setAppBadge) (n ? navigator.setAppBadge(n) : navigator.clearAppBadge()).catch(() => {});
  for (const paint of live) paint();
}
// Anything waiting for you: votes, flags to check, tags to confirm, friends about to lose a streak, or news.
const waiting = () => needsMyVote().length + S.workouts.filter((w) => canCheck(w) || (w.tags || {})[me()] === "pending").length + activity().filter((x) => x.at > lastSeen()).length;

/* ---------- the bottom bar ---------- */
const PAGES = { feed: ["Feed", "feed"], plans: ["Plans", null], camera: ["Camera", "cam"], streaks: ["Streaks", "trophy"] };
const pageIcon = (p) => (PAGES[p][1] ? at(PAGES[p][1], 20) : ic("calendar-days", 20));
let dockOpen = false, dockTimer = null, chase = 0;
function buildDock() {
  const d = document.createElement("nav"); d.className = "dock"; d.id = "dock"; d.setAttribute("aria-label", "Pages");
  d.innerHTML = `<span class="bub" aria-hidden="true"></span><button class="ptitle" data-a="dock" aria-label="Show pages"><span class="pi"></span></button>
    <button class="dlogo" data-a="dock" aria-label="Show pages">${WORDMARK}<span class="dstkw"><svg class="dring" viewBox="0 0 60 30" aria-hidden="true"><rect class="trk" x="1.5" y="1.5" width="57" height="27" rx="13.5" pathLength="100"/><rect class="arc" x="1.5" y="1.5" width="57" height="27" rx="13.5" pathLength="100"/></svg><span class="dstk"></span></span></button>
    <div class="dots icons">${Object.keys(PAGES).map((p) => `<button data-a="page" data-v="${p}" aria-label="${PAGES[p][0]}">${pageIcon(p)}<i class="dot"></i></button>`).join("")}</div>
    <button class="fpro2" data-a="page" data-v="me" aria-label="You"><span class="avw"></span></button>`;
  $("#shell").append(d); return d;
}
function paintDock() {
  const d = $("#dock") || buildDock(), main = MAIN.includes(tab); d.hidden = !S || !main;
  if (d.hidden) { shownTab = null; return; }
  const s = status(me()), done = s.day !== "n", wait = waiting(), badge = { feed: needsMyVote().length, plans: openPlans() };
  d.classList.toggle("open", dockOpen || tab === "me"); d.classList.toggle("onpro", tab === "me");
  $(".pi", d).innerHTML = PAGES[tab] ? pageIcon(tab) : "";
  $(".dstkw", d).className = "dstkw " + (done ? "done" : "todo"); $(".arc", d).style.strokeDasharray = `${done ? 100 : dayLeftPct().toFixed(1)} 100`;
  $(".dstk", d).innerHTML = s.current + I.flame; $(".dlogo", d).setAttribute("aria-label", `Your streak: ${plural(s.current, "day")}. Show pages`);
  morph($(".avw", d), av(me(), "", 44) + (wait ? '<i class="dot avdot"></i>' : ""));
  for (const b of $$(".dots button", d)) { const on = b.dataset.v === tab; b.classList.toggle("on", on); if (on) b.setAttribute("aria-current", "page"); else b.removeAttribute("aria-current"); $(".dot", b).hidden = !badge[b.dataset.v]; }
  for (const b of $$(".dots button", d)) b.tabIndex = d.classList.contains("open") ? 0 : -1;
  if (shownTab === null) placeBubble(true); else follow(shownTab === tab ? 60 : 620);
  shownTab = tab;
}
let shownTab = null;
// The orange bubble slides behind whichever icon is current.
function placeBubble(now) {
  const d = $("#dock"), b = $(".bub", d), t = tab === "me" ? $(".fpro2 .av", d) : d.classList.contains("open") ? $(`.dots button[data-v="${tab}"]`, d) : $(".pi", d);
  if (!t || d.hidden) return;
  const r = t.getBoundingClientRect(), q = d.getBoundingClientRect(), pro = tab === "me", size = pro ? r.width + 8 : 42;
  if (now) b.style.transition = "none";
  Object.assign(b.style, { left: r.left - q.left - 1 + (r.width - size) / 2 + "px", top: r.top - q.top - 1 + (r.height - size) / 2 + "px", width: size + "px", height: size + "px" });
  if (now) { void b.offsetWidth; b.style.transition = ""; }
}
function follow(ms) { cancelAnimationFrame(chase); const end = performance.now() + ms; const step = () => { placeBubble(); if (performance.now() < end) chase = requestAnimationFrame(step); }; step(); }
function openDock(ms = 4000) { dockOpen = true; paintDock(); follow(560); clearTimeout(dockTimer); dockTimer = setTimeout(() => { dockOpen = false; if (S) { paintDock(); follow(560); } }, ms); }
addEventListener("resize", () => { if (S) placeBubble(true); });

/* ---------- small movements ---------- */
const calm = matchMedia("(prefers-reduced-motion: reduce)");
function slide(cls) { app.classList.remove("slideR", "slideL"); void app.offsetWidth; app.classList.add(cls); clearTimeout(slide.t); slide.t = setTimeout(() => app.classList.remove("slideR", "slideL"), 380); openDock(1800); }
// the white pill on a row of options glides to the new choice
function glide(was) {
  $$(".seg", app).forEach((s, i) => {
    const o = was[i], n = $("button.on", s); if (!o || !n || calm.matches || (o[0] === n.offsetLeft && o[2] === n.offsetWidth)) return;
    $(".gpill", s)?.remove(); s.classList.add("gliding");
    const g = document.createElement("i"); g.className = "gpill"; g.style.cssText = `left:${o[0]}px;top:${o[1]}px;width:${o[2]}px;height:${o[3]}px`; s.append(g);
    requestAnimationFrame(() => requestAnimationFrame(() => { g.style.left = n.offsetLeft + "px"; g.style.width = n.offsetWidth + "px"; g.style.top = n.offsetTop + "px"; }));
    setTimeout(() => { g.remove(); s.classList.remove("gliding"); }, 420);
  });
}
// faces lean a little as you flick through them
function ringTilt() {
  const r = $(".rings", app); if (!r || r.tilt || calm.matches) return; r.tilt = true;
  let x = r.scrollLeft, t = performance.now(), v = 0, raf = 0;
  const step = () => { v *= 0.86; const still = Math.abs(v) < 0.01; r.style.setProperty("--tilt", still ? "0deg" : Math.max(-14, Math.min(14, v * -9)).toFixed(2) + "deg"); raf = still ? 0 : requestAnimationFrame(step); };
  r.addEventListener("scroll", () => { const n = performance.now(); v = v * 0.5 + ((r.scrollLeft - x) / Math.max(1, n - t)) * 0.5; x = r.scrollLeft; t = n; if (!raf) raf = requestAnimationFrame(step); }, { passive: true });
}
// the shutter leans towards your thumb
function magnet() {
  const b = $(".shutter", app); if (!b || b.mag || calm.matches) return; b.mag = true;
  const off = () => { b.style.transform = ""; b.classList.remove("mag"); };
  const on = (e) => { const r = b.getBoundingClientRect(), dx = e.clientX - r.left - r.width / 2, dy = e.clientY - r.top - r.height / 2, d = Math.hypot(dx, dy); if (d > 110) return off(); const k = (1 - d / 110) * 0.38; b.style.transform = `translate(${dx * k}px,${dy * k}px) scale(${1 + (1 - d / 110) * 0.06})`; b.classList.add("mag"); };
  for (const t of ["pointermove", "pointerdown"]) b.parentElement.addEventListener(t, on);
  for (const t of ["pointerup", "pointerleave", "pointercancel"]) b.parentElement.addEventListener(t, off);
}

/* ---------- swiping between pages, and between leaderboards ---------- */
let sw = null;
app.addEventListener("touchstart", (e) => {
  const t = e.touches[0]; sw = null;
  if (e.touches.length !== 1 || !S || !MAIN.includes(tab) || topLayer() || e.target.closest(".rings,input,textarea,.seg,.types,.heat")) return;
  sw = { x: t.clientX, y: t.clientY, at: Date.now(), dx: 0, lock: null, board: !!e.target.closest(".rswipe") };
}, { passive: true });
app.addEventListener("touchmove", (e) => {
  if (!sw) return;
  const t = e.touches[0], dx = t.clientX - sw.x, dy = t.clientY - sw.y;
  if (!sw.lock && Math.max(Math.abs(dx), Math.abs(dy)) > 8) sw.lock = Math.abs(dx) > Math.abs(dy) * 1.3 ? "x" : "y";
  if (sw.lock !== "x") return;
  const ks = Object.keys(BOARDS), k = ks.indexOf(board) + (dx < 0 ? 1 : -1); sw.inner = sw.board && k >= 0 && k < ks.length;
  const i = MAIN.indexOf(tab) + (dx < 0 ? 1 : -1), edge = !sw.inner && (i < 0 || i >= MAIN.length);
  sw.dx = dx; drag(sw.inner ? $(".rswipe", app) : app.firstElementChild, edge ? dx * 0.25 : dx);
}, { passive: true });
for (const type of ["touchend", "touchcancel"]) app.addEventListener(type, () => {
  const s = sw; sw = null; if (!s || s.lock !== "x") return;
  const el = s.inner ? $(".rswipe", app) : app.firstElementChild, dir = s.dx < 0 ? 1 : -1, fast = Math.abs(s.dx) / Math.max(1, Date.now() - s.at) > 0.45;
  const far = Math.abs(s.dx) > (s.inner ? 70 : innerWidth * 0.28) || (fast && Math.abs(s.dx) > 30);
  if (type === "touchend" && far && s.inner) { drag(el, 0); return setBoard(Object.keys(BOARDS)[Object.keys(BOARDS).indexOf(board) + dir]); }
  const next = MAIN[MAIN.indexOf(tab) + dir];
  if (type === "touchcancel" || !far || !next) return drag(el, 0, true);
  drag(el, 0); go(next);
}, { passive: true });
function drag(el, x, ease) { if (!el) return; el.style.transition = ease ? "transform .26s cubic-bezier(.2,.8,.2,1),opacity .26s" : "none"; el.style.transform = x ? `translateX(${x}px)` : ""; el.style.opacity = x ? String(1 - Math.min(0.35, (Math.abs(x) / innerWidth) * 0.5)) : ""; }

/* ---------- one listener for every button: data-a says what it does, data-v to what ---------- */
document.addEventListener("click", (e) => {
  const b = e.target.closest && e.target.closest("[data-a]"); if (!b || b.disabled || b.dataset.held) { if (b) delete b.dataset.held; return; }
  const f = A[b.dataset.a]; if (f && (S || OPEN.includes(b.dataset.a))) f(b.dataset.v, b, e);
});
document.addEventListener("submit", (e) => { e.preventDefault(); const f = FORMS[e.target.dataset.form]; if (f) f(e.target); });
document.addEventListener("input", (e) => { if (e.target.id === "fsq") { feedQuery = e.target.value; render(); } });
// Press and hold: a reaction shows who reacted; the red and orange admin buttons need a hold so they can't be tapped by accident.
let held = null;
document.addEventListener("pointerdown", (e) => {
  const r = e.target.closest("[data-a=react]"), h = e.target.closest("[data-hold]");
  if (r) { const v = r.dataset.v; held = { t: setTimeout(() => { r.dataset.held = "1"; buzz(20); openReactions(...v.split("|")); setTimeout(() => delete r.dataset.held, 600); }, 450) }; }
  if (h) { h.classList.add("holding"); buzz(8); held = { b: h, t: setTimeout(() => { held = null; h.classList.remove("holding"); h.classList.add("done"); buzz([10, 40, 20]); setTimeout(() => { h.classList.remove("done"); A[h.dataset.hold](h.dataset.v, h); }, 180); }, 1200) }; }
});
const letGo = () => { if (held) { clearTimeout(held.t); if (held.b) held.b.classList.remove("holding"); held = null; } };
for (const ev of ["pointerup", "pointercancel", "scroll"]) document.addEventListener(ev, letGo, true);
document.addEventListener("contextmenu", (e) => { if (e.target.closest("[data-hold],[data-a=react]")) e.preventDefault(); });
// the same admin buttons with a keyboard or screen reader: ask instead of holding
document.addEventListener("keydown", async (e) => { const h = e.target.closest && e.target.closest("[data-hold]"); if (!h || (e.key !== "Enter" && e.key !== " ")) return; e.preventDefault(); if (await ask({ title: h.innerText.replace(/^Hold to /, "").replace(/^./, (c) => c.toUpperCase()) + "?", ok: "Yes", danger: true })) A[h.dataset.hold](h.dataset.v, h); });

const VIEWS = {}, A = {}, FORMS = {};
const OPEN = ["authtab", "forgot"]; // buttons that work before you've logged in
A.page = (v) => { if (v === tab) return v === "me" ? openAlerts() : openDock(); if (v !== tab) go(v); };
A.dock = () => { if (dockOpen) { dockOpen = false; paintDock(); follow(560); } else openDock(); };
A.go = (v) => go(v);
A.back = back;
A.user = (v) => { if (v && !(tab === "user" && who === v && !topLayer())) go("u/" + v); };

/* ---------- people ---------- */
// Every badge with how far someone has got. Streak badges count how many separate streaks reached them.
const badgesOf = (u) => once("badges/" + u, () => Object.entries(BADGES).map(([id, b]) => {
  const got = (S.badges[u] || {})[id], goal = b.streak || b.total || 1, haveN = b.streak ? status(u).best : b.total ? totalOf(u) : id === "first" ? Math.min(1, totalOf(u)) : 0;
  const earned = haveN >= goal || !!got, times = b.streak ? runsOf(u).filter((r) => r.len >= goal).length : (got && got.n) || 1;
  return { id, ...b, goal, have: Math.min(goal, haveN), earned, times: earned ? Math.max(1, times) : 0, at: got && got.at };
}));
const topBadge = (u) => badgesOf(u).filter((b) => b.earned && b.c === "s").pop();
const medal = (b, small) => `<div class="medal ${b.earned ? "" : "locked"} ${small ? "sm" : ""}"><span class="bwrap">${badgeSvg(b.id, small ? 30 : 58, b.earned)}${b.times > 1 ? `<em class="x">×${b.times}</em>` : ""}</span>${small ? "" : `<b>${b.t}</b><span>${b.earned || !(b.streak || b.total) ? b.d : `${b.goal - b.have} ${b.total ? "sessions" : "days"} to go`}</span>`}</div>`;
function badgePanel(u) {
  const all = badgesOf(u);
  return `<div class="row head"><h2 class="sp">Badges</h2><span class="sub small">${all.filter((b) => b.earned).length} of ${all.length}</span></div>
  <div class="bcomp">${BADGE_GROUPS.map(([c, name]) => {
    const l = all.filter((b) => b.c === c), got = l.filter((b) => b.earned), best = got[got.length - 1] || l[0], n = got.reduce((a, b) => a + b.times, 0);
    return `<details class="bcat" data-key="b-${c}"><summary><span class="sumb">${badgeSvg(best.id, 42, best.earned)}</span><span class="sp"><b>${got.length ? best.t : "Not earned yet"}</b><span class="sub small">${name} · ${got.length} of ${l.length} earned${n > got.length ? ` · ${n} collected` : ""}</span></span><span class="chev" aria-hidden="true">▾</span></summary>
      <div class="medals">${l.map((b) => medal(b)).join("")}</div></details>`;
  }).join("")}</div>`;
}
// One dot per day this week, Monday to Sunday.
function weekDots(u) {
  const off = offOf(u), { workouts, holidays } = coveredDays(heldDays(u), off), real = S.days[u] || {}, ws = weekStart(S.today), st = status(u);
  let used = 0, alive = streak(heldDays(u), off, addDays(ws, -1), S.cfg.restDays).current > 0;
  return ["M", "T", "W", "T", "F", "S", "S"].map((l, i) => {
    const d = addDays(ws, i); let c = "";
    if (d === S.today) c = st.day === "n" ? "" : st.day;
    else if (d > S.today) c = holidays.has(d) ? "h" : "";
    else if (workouts.has(d)) { c = real[d] > 0 ? "g" : "p"; alive = true; }
    else if (holidays.has(d)) c = off.some((h) => h.kind === "freeze" && h.from === d) ? "f" : "h";
    else if (alive && used < S.cfg.restDays) { used++; c = "r"; } else { c = alive ? "x" : ""; alive = false; }
    return `<div class="wd ${c} ${d === S.today ? "today" : ""}" role="img" aria-label="${dayLabel(d)}${c ? ": " + DAY[c][0] : ""}"><i></i><span aria-hidden="true">${l}</span></div>`;
  }).join("");
}
function ring(u) {
  const s = status(u), [label, icon] = DAY[s.day], top = has("badges") && topBadge(u);
  return `<button class="ring s${s.day} ${s.risk ? "risk" : ""}" data-key="r-${esc(u)}" data-a="${has("stories") ? "story" : "user"}" data-v="${esc(u)}" aria-label="${esc(nameOf(u))}: ${s.current} day streak, ${s.risk ? "ends at midnight" : label.toLowerCase()}">
    <span class="rav">${av(u)}${top ? `<span class="rbd">${badgeSvg(top.id, 22)}</span>` : ""}${icon ? `<span class="sb">${icon}</span>` : s.risk ? '<span class="sb">!</span>' : ""}</span><span class="rn">${esc(nameOf(u))}</span><span class="rd">${s.current}${at("flame", 11)}</span></button>`;
}

/* ---------- feed ---------- */
const PAGE = 12; let feedShown = PAGE, endWatch = null, feedQuery = "", searchOpen = false, commentOn = null, allComments = new Set();
// Shows the feed a dozen posts at a time; more appear as you get near the bottom.
function watchEnd() {
  if (endWatch) endWatch.disconnect(); endWatch = null;
  const end = $("#feedend"); if (!end) return;
  endWatch = new IntersectionObserver((es) => { if (es.some((x) => x.isIntersecting)) { feedShown += PAGE; render(); } }, { rootMargin: "800px" });
  endWatch.observe(end);
}
const photoBox = (w, cls = "", a = "photo", small = false) => `<button class="photo ${cls}" data-a="${a}" data-v="${a === "photo" ? "" : "w|"}${w.id}" aria-label="${esc(nameOf(w.user))}, ${esc(w.activity || "Workout")}, ${dayLabel(w.date)}"><img src="/api/photo/${esc(w.photo)}${small ? "?s=1" : ""}" alt="" loading="lazy" decoding="async">${w.photo2 && has("dual") ? `<span class="inset"><img src="/api/photo/${esc(w.photo2)}" alt="" loading="lazy"></span>` : ""}${small && w.status !== "approved" ? `<span class="pst">${w.status === "pending" ? "Waiting" : "Doesn't count"}</span>` : ""}${small && w.pb ? '<span class="ppb">🏆</span>' : ""}</button>`;
// Reactions and comments, the same under every kind of post. Press and hold a reaction to see who reacted.
function social(kind, it) {
  const R = it.reactions || {}, mine = R[me()], C = it.comments || [], id = kind + "|" + it.id, open = commentOn === id, all = allComments.has(id) || open, who = Object.keys(R);
  const bubble = '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linejoin="round" aria-hidden="true"><path d="M4 5.5h16v10H9l-5 4z"/></svg>';
  return `${has("reacts") || has("comments") ? `<div class="reacts">${has("reacts") ? REACTIONS.map((r) => { const n = who.filter((u) => R[u] === r).length; return `<button class="rx ${mine === r ? "on" : ""} ${popped === id + "|" + r ? "lq" : ""}" data-a="react" data-v="${id}|${r}" aria-pressed="${mine === r}" aria-label="React ${r}${n ? `, ${n} so far` : ""}">${r}${n ? ` <span>${n}</span>` : ""}</button>`; }).join("") : ""}
    ${has("comments") ? `<button class="rx cbtn ${open ? "on" : ""}" data-a="comment" data-v="${id}" aria-expanded="${open}" aria-label="Write a comment">${bubble}${C.length ? ` <span>${C.length}</span>` : ""}</button>` : ""}</div>` : ""}
  ${has("reacts") && who.length ? `<button class="sub small whor" data-a="whoReacted" data-v="${id}">${esc(who.length > 3 ? `${listNames(who.slice(0, 2)).replace(" and ", ", ")} and ${who.length - 2} others` : listNames(who))} reacted</button>` : ""}
  ${has("comments") ? `${C.length > 2 && !all ? `<button class="sub small allc" data-a="allComments" data-v="${id}">View all ${C.length} comments</button>` : ""}
    ${(all ? C : C.slice(-2)).map((c) => `<div class="cm" data-key="c-${c.id}"><b>${esc(nameOf(c.user))}</b> ${esc(c.text)} <span class="sub small">${ago(c.at)}${c.user === me() || isAdmin() ? ` · <button class="hlink" data-a="delComment" data-v="${id}|${c.id}">Delete</button>` : ""}</span></div>`).join("")}
    ${open ? `<form class="cform cin" data-form="comment" data-v="${id}" novalidate><input name="t" maxlength="300" placeholder="Add a comment…" autocomplete="off" aria-label="Add a comment"><button class="csend" aria-label="Send comment">${I.send}</button></form>` : ""}` : ""}`;
}
let popped = null;
function voteBox(kind, it) {
  const V = Object.entries(it.votes || {}), ups = V.filter(([, x]) => x.v === "up").length, mine = (it.votes || {})[me()], own = it.user === me(), shut = kind === "h" && Date.now() - it.created >= 48 * 3600e3, need = needFor(kind, it.user);
  const said = V.length ? `<div class="sub small votes">${V.map(([u, x]) => `${esc(nameOf(u))}: ${x.v === "up" ? "yes" : "no"}${x.reason ? `, “${esc(x.reason)}”` : ""}`).join(" · ")}</div>` : "";
  if (it.status !== "pending") return said;
  return `<div class="flagbox">${own || shut ? `<b>Waiting for ${need === 1 ? "a yes" : `${need} yeses`}.</b> ${ups} so far${kind === "h" ? `, ${closesIn(it).toLowerCase()}` : ". Your streak is safe until the group decides"}.` : `<b>${kind === "w" ? "Does it look like a real session?" : `Say yes to ${esc(member(it.user).name)}?`}</b> ${ups} of ${need} yes${kind === "h" ? " · " + closesIn(it) : ""}
    <div class="acts"><button class="btn ${mine && mine.v === "down" ? "ghost" : ""}" data-a="vote" data-v="${kind}|${it.id}|up" aria-pressed="${!!(mine && mine.v === "up")}">${mine && mine.v === "up" ? I.check + " " : ""}${kind === "w" ? "Looks real" : "Yes"}</button><button class="btn ${mine && mine.v === "down" ? "" : "ghost"}" data-a="vote" data-v="${kind}|${it.id}|down" aria-pressed="${!!(mine && mine.v === "down")}">${kind === "w" ? "Doesn't count" : "No"}</button></div>`}${said}</div>`;
}
function flagNote(w) {
  if (flagOpen(w)) return canCheck(w) ? `<div class="flagbox"><b>${esc(nameOf(w.flag.by))} flagged this.</b> Does it look like a real session?<div class="acts"><button class="btn" data-a="check" data-v="${w.id}|1">Looks real</button><button class="btn ghost" data-a="check" data-v="${w.id}|0">Doesn't count</button></div></div>`
    : `<div class="sub small note2">${esc(nameOf(w.flag.by))} flagged this. It still counts unless someone else agrees within 24 hours.</div>`;
  if (w.removed) return `<div class="sub small note2">Flagged by ${esc(nameOf(w.removed.flagger))} and ${esc(nameOf(w.removed.by) === "You" ? "you" : nameOf(w.removed.by))} agreed. This day doesn't count.</div>`;
  if (w.kept) return `<div class="sub small note2">Flagged, then checked by ${esc(nameOf(w.kept.by) === "You" ? "you" : nameOf(w.kept.by))}: it counts.</div>`;
  return "";
}
function post(w, top = false) {
  const T = Object.entries(w.tags || {}).filter(([, v]) => v !== "no"), yes = T.filter(([, v]) => v === "yes").map(([u]) => u), crew = [w.user, ...yes], mine = w.user === me(), tagMe = (w.tags || {})[me()] === "pending";
  const open = flagOpen(w), tag = open ? '<span class="tag pend">Flagged</span>' : w.status === "pending" ? '<span class="tag pend">Waiting</span>' : w.status === "denied" ? '<span class="tag no">Doesn\'t count</span>' : "";
  const canFlag = has("flag") && !mine && w.status === "approved" && !w.flag && !w.kept && (w.tags || {})[me()] !== "yes" && S.days[w.user];
  return `<article class="card post ${w.pb ? "pbpost" : ""} ${w.status === "denied" ? "out" : ""}" data-key="w-${w.id}" data-id="${w.id}">
    ${w.pb ? `<div class="pbbar">🏆 New PB · ${esc(pbText(w.pb))}</div>` : ""}
    <div class="row">${yes.length ? `<button class="jstack" data-a="user" data-v="${esc(w.user)}" aria-label="${esc(nameOf(w.user))}">${crew.slice(0, 3).map((u) => av(u)).join("")}</button>` : `<button data-a="user" data-v="${esc(w.user)}" aria-label="${esc(nameOf(w.user))}">${av(w.user)}</button>`}
      <div class="sp"><b>${esc(listNames(crew))}</b><div class="sub small">${ago(w.takenAt || w.created)} · ${esc(w.activity || "Workout")}${yes.length ? " · Joint session" : ""}</div></div>${tag}
      ${canFlag ? `<button class="flagbtn" data-a="flag" data-v="${w.id}" aria-label="Flag this post">${I.flag} Flag</button>` : ""}${mine || isAdmin() ? `<button class="iconbtn flat" data-a="del" data-v="w|${w.id}" aria-label="Delete this post">${ic("trash-2", 17)}</button>` : ""}</div>
    ${photoBox(w)}
    ${T.length && has("tag") ? `<div class="tagline">${at("user", 15)}<span>with ${T.map(([u, v]) => `${esc(u === me() ? "you" : member(u).name)}${v === "yes" ? "" : ' <span class="sub small">(waiting)</span>'}`).join(", ")}</span></div>` : ""}
    ${tagMe && has("tag") ? `<div class="flagbox"><b>${esc(member(w.user).name)} tagged you.</b> Were you there? It'll count for your streak too.<div class="acts"><button class="btn" data-a="tagged" data-v="${w.id}|1">Yes, I was there</button><button class="btn ghost" data-a="tagged" data-v="${w.id}|0">No</button></div></div>` : ""}
    <div class="row pstat"><span>${at("clock", 14)} ${clock(w.takenAt || w.created)}</span>${w.status === "approved" ? `<span>${I.flame} Day ${streakOn(w.user, w.date)}</span>` : ""}</div>
    ${w.note ? `<div class="cap">${esc(w.note)}</div>` : ""}
    ${voteBox("w", w)}${flagNote(w)}
    ${social("w", w)}
    ${top && !needsMyVote().some(([, x]) => x === w) && !canCheck(w) && !tagMe ? `<button class="btn ghost seen" data-a="seen" data-v="${w.id}">Seen</button>` : ""}
  </article>`;
}
const daysOf = (h) => Math.round((Date.parse(h.to) - Date.parse(h.from)) / 864e5) + 1;
function timeOffCard(h) {
  const [label, icon] = OFF[h.kind] || OFF.holiday, canDel = (h.user === me() && (h.status !== "approved" || h.from > S.today)) || isAdmin();
  return `<article class="card" data-key="h-${h.id}"><div class="row">${av(h.user)}<div class="sp"><b>${esc(nameOf(h.user))}</b> ${h.kind === "save" ? "asked for a streak save" : h.status === "pending" ? "asked for time off" : ""}
      <div class="sub small tidy">${ic(icon, 14)} ${label} · ${dayLabel(h.from)}${h.to !== h.from ? " to " + dayLabel(h.to) : ""} · ${plural(daysOf(h), "day")}</div></div>
      ${h.status === "approved" ? '<span class="tag ok">Approved</span>' : h.status === "denied" ? '<span class="tag no">Not approved</span>' : ""}${canDel ? `<button class="iconbtn flat" data-a="del" data-v="h|${h.id}" aria-label="Remove this">${ic("trash-2", 17)}</button>` : ""}</div>
    ${h.reason ? `<div class="cap">${esc(h.reason)}</div>` : ""}${voteBox("h", h)}</article>`;
}
const appHead = (title, sub, icon = "trophy") => `<div class="row"><span class="appic big2">${I[icon].replace("currentColor", "#fff")}</span><div class="sp"><b>${title}</b><div class="sub small">${sub}</div></div></div>`;
const CARDS = {
  milestone: (c) => { const b = BADGES[c.badge]; return `<div class="row"><span class="mile">${b ? badgeSvg(c.badge, 44) : esc(c.emoji || "🎉")}</span><div class="sp"><b>${esc(c.text)}</b><div class="sub small">${b ? esc(b.t) + " · " : ""}${ago(c.created)}</div></div></div>`; },
  recap: (c) => `${appHead("Your week in " + esc(group()), "Week of " + fmt(c.week, { day: "numeric", month: "short" }), "group")}
    <div class="inner">${c.rows.map((r) => `<div class="row rr">${av(r.user, "mini2")}<span class="sp">${esc(nameOf(r.user))}</span><span class="wdots" aria-hidden="true">${Array.from({ length: 7 }, (_, i) => `<i class="${i < r.days ? "on" : ""}"></i>`).join("")}</span><b>${r.days}</b></div>`).join("")}</div>
    <div class="facts">${c.top.length ? `<div><span>Trained most</span><b>${esc(listNames(c.top))}</b></div>` : ""}${c.longest ? `<div><span>Longest streak</span><b>${esc(nameOf(c.longest.user))} ${c.longest.streak}${I.flame}</b></div>` : ""}<div><span>Group streak</span><b>${c.group}${I.flame}</b></div></div>${bestPhoto(c, "week")}`,
  month: (c) => { const max = Math.max(1, ...c.rows.map((r) => r.days)); return `${appHead(esc(c.label), "Month in review", "group")}
    <div class="facts"><div><span>Sessions</span><b>${c.total}</b></div><div><span>Planned together</span><b>${c.sessions}</b></div><div><span>New PBs</span><b>${c.pbs.length}</b></div></div>
    <div class="inner">${c.rows.map((r) => `<div class="row bar1">${av(r.user, "mini2")}<div class="sp"><div class="row"><span class="sp small"><b>${esc(nameOf(r.user))}</b></span><span class="sub small">${r.streak}-day streak · ${plural(r.kudos, "reaction")}</span></div><div class="prog"><i style="width:${(r.days / max) * 100}%"></i></div></div><b>${r.days}</b></div>`).join("")}</div>
    ${c.pbs.map((x) => `<div class="small pbl">🏆 <b>${esc(nameOf(x.user))}</b> ${esc(pbText(x.pb))}</div>`).join("")}${bestPhoto(c, "month")}`; },
  awards: (c) => `${appHead("Let’s Gym", `${esc(c.label)} · Monthly awards`)}<button class="awpost" data-a="reveal" data-v="${c.id}">${c.awards.map((a) => `<span class="row">${awardIcon(a.k, 32)}<span class="sp small"><b>${AWARDS[a.k].t}</b></span>${av(a.user, "mini2")}<b class="small">${esc(nameOf(a.user))}</b></span>`).join("")}<span class="sub small">Tap to watch the reveal</span></button>`,
  myweek: (c) => { const ps = c.posts.filter((p) => c.created < Date.now() - 50 * 864e5 || S.workouts.some((w) => w.id === p.id)); return `<div class="row">${av(c.user)}<div class="sp"><b>${esc(nameOf(c.user))}</b><div class="sub small">${ago(c.created)} · Weekly recap</div></div></div>
    <div class="rgrid big">${ps.map((p) => `<button class="photo" data-a="openPost" data-v="w|${p.id}" aria-label="Open photo"><img src="/api/photo/${esc(p.photo)}?s=1" alt="" loading="lazy"></button>`).join("")}</div><div><b>${plural(c.days, "session")} this week</b> · ${fmt(c.from, { day: "numeric", month: "short" })} to ${fmt(c.to, { day: "numeric", month: "short" })}</div>`; },
};
const bestPhoto = (c, when) => (c.photo ? `<div class="sub small bestl">Photo of the ${when} · ${esc(nameOf(c.photo.user))}</div><button class="photo best" data-a="openPost" data-v="w|${c.photo.id}" aria-label="Photo of the ${when}"><img src="/api/photo/${esc(c.photo.photo)}" alt="" loading="lazy"></button>` : "");
const card = (c) => `<article class="card post" data-key="m-${c.id}">${(CARDS[c.kind] || CARDS.milestone)(c)}${social("m", c)}</article>`;
const cardOn = (c) => !((c.kind === "recap" || c.kind === "myweek") && !has("recap")) && !(c.kind === "awards" && !has("awards")) && !(c.badge && !has("badges"));

VIEWS.feed = () => {
  const q = feedQuery.trim().toLowerCase(), need = needsMyVote(), order = [me(), ...S.members.map((m) => m.username).filter((u) => u !== me())];
  const first = (w) => need.some(([, x]) => x === w) || canCheck(w) || ((w.tags || {})[me()] === "pending" && has("tag")) || !isSeen(w);
  const ws = allWorkouts(), top = q ? [] : [...need.filter(([k]) => k === "h").map(([, h]) => [3, h.created, () => timeOffCard(h)]), ...ws.filter(first).map((w) => [canCheck(w) ? 2 : need.some(([, x]) => x === w) ? 1 : 0, w.created, () => post(w, true)])].sort((a, b) => b[0] - a[0] || b[1] - a[1]);
  const match = (w) => [member(w.user).name, w.activity, w.note, w.pb, ...Object.keys(w.tags || {}).map((u) => member(u).name)].join(" ").toLowerCase().includes(q);
  const rest = q ? ws.filter(match).map((w) => [w.created, () => post(w)]) : [...ws.filter((w) => !first(w)).map((w) => [w.created, () => post(w)]), ...S.cards.filter(cardOn).map((c) => [c.created, () => card(c)]), ...S.holidays.filter((h) => h.status === "pending" && !need.some(([, x]) => x === h)).map((h) => [h.created, () => timeOffCard(h)])];
  rest.sort((a, b) => b[0] - a[0]);
  return `<h1 class="vh">Feed</h1>
  <div class="fsearch ${searchOpen || q ? "open" : ""}"><button class="fsbtn" data-a="search" aria-label="Search posts">${I.search}</button><input id="fsq" placeholder="Search people, workouts or captions" autocomplete="off" aria-label="Search posts" ${searchOpen || q ? "" : 'tabindex="-1"'}><button class="fsx" data-a="searchOff" aria-label="Close search">${I.x}</button></div>
  <div class="rings ${order.length > 4 ? "big" : "fit"}" aria-label="Today">${order.map(ring).join("")}</div>
  ${queue.map(queueCard).join("")}${q ? "" : setupCard()}
  ${q ? "" : top.length ? `<div data-key="top">${top.map((x) => x[2]()).join("")}</div>` : ws.length ? `<div class="card quiet" data-key="quiet"><b>All caught up</b><p class="sub">Nothing new to approve or see.</p></div>` : `<div class="card quiet" data-key="none"><b>No posts yet</b><p class="sub">Swipe to the camera and post the first session.</p></div>`}
  ${S.members.length === 1 ? `<div class="card quiet" data-key="lonely"><b>It's just you so far</b><p class="sub">Streaks need mates to check them.</p>${isMod() ? '<button class="btn acc" data-a="newInvite">Invite your mates</button>' : ""}</div>` : ""}
  ${rest.length ? `${q ? "" : "<h2>Earlier</h2>"}<div data-key="rest">${rest.slice(0, feedShown).map((x) => x[1]()).join("")}</div>` : q ? `<p class="sub quiet">No posts match “${esc(feedQuery.trim())}”.</p>` : ""}
  ${rest.length > feedShown ? '<div id="feedend" data-key="end"></div>' : `<button class="btn ghost" data-a="older" data-key="older">Load older posts</button>`}`;
};
A.search = () => { searchOpen = true; render(); setTimeout(() => $("#fsq").focus(), 180); };
A.searchOff = () => { searchOpen = false; feedQuery = ""; $("#fsq").value = ""; $("#fsq").blur(); render(); };
A.seen = (v) => { markSeen(v); render(); };
A.older = async (v, b) => {
  b.disabled = true;
  try {
    const d = new Date((olderMonth || S.today.slice(0, 7)) + "-15T12:00:00Z"); d.setUTCMonth(d.getUTCMonth() - (olderMonth ? 1 : 2));
    olderMonth = d.toISOString().slice(0, 7);
    const r = await api("workouts?month=" + olderMonth), name = fmt(olderMonth + "-15", { month: "long" }); older = older.concat(r.workouts); render();
    toast(r.workouts.length ? "Loaded " + name : "No posts in " + name);
  } catch (e) { toast(e.message); } finally { b.disabled = false; }
};
A.whoReacted = (v) => openReactions(...v.split("|"));
A.allComments = (v) => { allComments.add(v); render(); };
A.comment = (v, b) => { commentOn = commentOn === v ? null : v; render(); if (commentOn) setTimeout(() => { const i = b.closest("article") && $(".cform input", b.closest("article")); if (i) i.focus(); }, 60); };
FORMS.comment = async (f) => {
  const [k, id] = f.dataset.v.split("|"), t = f.t.value.trim(), it = findItem(k, id); if (!t || !it) return;
  f.querySelector("button").disabled = true;
  try { it.comments = (await api(`comments/${k}/${id}`, { body: { text: t } })).comments; f.reset(); edits++; changed(); allComments.add(f.dataset.v); render(); } catch (e) { toast(e.message); } finally { f.querySelector("button").disabled = false; }
};
A.delComment = async (v) => { const [k, id, c] = v.split("|"), it = findItem(k, id); if (!it || !await ask({ title: "Delete this comment?", ok: "Delete", danger: true })) return; try { it.comments = (await api(`comments/${k}/${id}/${c}`, { method: "DELETE" })).comments; edits++; changed(); render(); } catch (e) { toast(e.message); } };
const findItem = (kind, id) => (kind === "w" ? allWorkouts().find((x) => x.id === id) : S.cards.find((x) => x.id === id));
async function setReaction(kind, id, e) {
  const it = findItem(kind, id); if (!it) return;
  const was = it.reactions || {}; it.reactions = { ...was };
  if (e) { it.reactions[me()] = e; buzz(); popped = `${kind}|${id}|${e}`; setTimeout(() => { popped = null; }, 700); } else delete it.reactions[me()];
  edits++; render();
  try { it.reactions = (await api(`react/${kind}/${id}`, { body: { e } })).reactions; edits++; } catch (err) { it.reactions = was; render(); toast(err.message); }
}
A.react = (v) => { const [k, id, r] = v.split("|"), it = findItem(k, id); if (it) setReaction(k, id, (it.reactions || {})[me()] === r ? null : r); };
function openReactions(kind, id) {
  const it = findItem(kind, id); if (!it) return; const R = Object.entries(it.reactions || {});
  sheet(`<h2>Reactions</h2>${R.length ? `<div class="card">${R.map(([u, e]) => `<div class="lrow">${av(u)}<b class="sp">${esc(nameOf(u))}</b><span class="bigr">${e}</span></div>`).join("")}</div>` : '<p class="sub">No reactions yet.</p>'}`);
}
// Tap a photo to see it full size. Double-tap it to give it a flame.
let lastTap = { id: null, t: 0 }, tapTimer = null;
A.photo = (v, b, e) => {
  if (lastTap.id === v && Date.now() - lastTap.t < 320) {
    clearTimeout(tapTimer); lastTap = { id: null, t: 0 };
    if (!has("reacts")) return;
    const r = b.getBoundingClientRect(), f = document.createElement("span"); f.className = "lqburst"; f.style.left = (e.clientX || r.left + r.width / 2) - r.left + "px"; f.style.top = (e.clientY || r.top + r.height / 2) - r.top + "px"; f.innerHTML = "<span>🔥</span>";
    b.append(f); buzz(); setTimeout(() => { f.remove(); const it = findItem("w", v); if (it && !(it.reactions || {})[me()]) setReaction("w", v, "🔥"); }, 850); return;
  }
  lastTap = { id: v, t: Date.now() }; clearTimeout(tapTimer); tapTimer = setTimeout(() => viewPhoto(v), 320);
};
A.openPost = (v) => { const [k, id] = v.split("|"); openPost(id, k); };
function openPost(id, kind = "w") {
  let paint;
  sheet('<div class="onepost"></div>', (el) => {
    paint = () => { const it = findItem(kind, id); morph($(".onepost", el), !it ? '<p class="sub">This post isn\'t here any more.</p>' : kind === "w" ? post(it) : card(it)); };
    paint(); live.add(paint);
  }, () => live.delete(paint));
}
function overlay(cls, label, html, setup, onClosed) {
  const v = document.createElement("div"); v.className = cls; v.setAttribute("role", "dialog"); v.setAttribute("aria-modal", "true"); v.setAttribute("aria-label", label); v.tabIndex = -1; v.innerHTML = html; document.body.append(v);
  const close = openLayer(v, () => { v.remove(); if (onClosed) onClosed(); });
  $$("[data-close]", v).forEach((b) => { b.onclick = close; }); if (setup) setup(v, close); v.focus({ preventScroll: true }); return close;
}
function viewPhoto(id) {
  const w = findItem("w", id); if (!w) return;
  overlay("viewer full", "Photo", `<img src="/api/photo/${esc(w.photo)}" alt="${esc(nameOf(w.user))}, ${esc(w.activity)}">${w.photo2 && has("dual") ? `<button class="inset" aria-label="Swap photos"><img src="/api/photo/${esc(w.photo2)}" alt=""></button>` : ""}<button class="iconbtn glass vx" data-close aria-label="Close">${I.x}</button>${w.user === me() ? `<button class="btn glass vshare">${ic("share")} Share</button>` : ""}`, (v, close) => {
    const a = $("img", v), s = $(".inset", v); if (s) s.onclick = (e) => { e.stopPropagation(); const b = $("img", s), t = a.src; a.src = b.src; b.src = t; };
    a.onclick = close; const b = $(".vshare", v); if (b) b.onclick = () => sharePost(w, b);
  });
}
// Voting shows straight away; the server's answer then settles it.
A.vote = async (value) => {
  const [kind, id, v] = value.split("|"), it = (kind === "w" ? allWorkouts() : S.holidays).find((x) => x.id === id); if (!it) return;
  const mine = (it.votes || {})[me()];
  const send = async (body) => {
    const was = it.votes; it.votes = { ...(it.votes || {}) }; if (body.v) it.votes[me()] = { ...body, at: Date.now() }; else delete it.votes[me()];
    buzz(); edits++; changed(); render();
    try {
      const r = await api(`${kind === "w" ? "workouts" : "holidays"}/${id}/vote`, { body }), before = it.status; Object.assign(it, r.workout || r.holiday); settle(it, before);
      if (kind === "w" && it.status !== before) { markSeen(id); toast(it.status === "approved" ? `${member(it.user).name}'s session counts` : "Doesn't count"); }
      changed(); render(); refresh();
    } catch (e) { it.votes = was; changed(); render(); toast(e.message); }
  };
  if (mine && mine.v === v) return send({ v: null });
  if (v === "up") return send({ v: "up" });
  const reason = await ask({ title: kind === "w" ? `Say ${member(it.user).name}'s post doesn't count?` : `Vote no to ${member(it.user).name}?`, ok: kind === "w" ? "Doesn't count" : "Vote no", danger: true, input: { placeholder: "Reason (optional, they'll see it)", label: "Reason" } });
  if (reason !== null) send({ v: "down", reason });
};
// keeps the day counts right on screen when a post starts or stops counting
function settle(it, before) {
  edits++; if (!it.date || before === it.status) return;
  const n = it.status === "approved" ? 1 : before === "approved" ? -1 : 0, d = { ...(S.days[it.user] || {}) }; d[it.date] = Math.max(0, (d[it.date] || 0) + n); S.days[it.user] = d;
}
A.flag = async (v) => {
  const it = findItem("w", v); if (!it || !await ask({ title: `Flag ${member(it.user).name}'s post?`, body: "It still counts until someone else in the group checks it. If nobody does within 24 hours, it stands.", ok: "Flag it", danger: true })) return;
  try { Object.assign(it, (await api(`workouts/${v}/flag`, { body: {} })).workout); markSeen(v); edits++; changed(); render(); toast("Flagged", "Someone else in the group will check it."); } catch (e) { toast(e.message); }
};
A.check = async (v, b) => {
  const [id, y] = v.split("|"), it = findItem("w", id); if (!it) return; b.disabled = true;
  try { const before = it.status, w = (await api(`workouts/${id}/check`, { body: { real: y === "1" } })).workout; delete it.flag; Object.assign(it, w); settle(it, before); markSeen(id); changed(); render(); toast(y === "1" ? "Checked: it counts" : "Doesn't count"); refresh(); } catch (e) { toast(e.message); b.disabled = false; }
};
A.tagged = (v, b) => { const [id, y] = v.split("|"); markSeen(id); act(b, () => api(`workouts/${id}/tag`, { body: { yes: y === "1" } }), y === "1" ? "Counted for you too" : "Tag removed"); };
A.del = async (v, b) => {
  const [kind, id] = v.split("|");
  if (!await ask(kind === "w" ? { title: "Delete this post?", body: "The photo goes too, and it stops counting towards the streak.", ok: "Delete", danger: true } : { title: "Remove this request?", ok: "Remove", danger: true })) return;
  await act(b, () => api((kind === "w" ? "workouts/" : "holidays/") + id, { method: "DELETE" }), "Deleted");
  if (older.some((w) => w.id === id)) { older = older.filter((w) => w.id !== id); render(); }
};
A.dropQueued = async (v) => { if (!await ask({ title: "Delete this unsent post?", body: "The photo isn't saved anywhere else.", ok: "Delete", danger: true })) return; await outbox.remove(v); queue = queue.filter((q) => q.cid !== v); changed(); render(); };
A.nudge = (v, b) => act(b, () => api("nudge/" + v, { body: {} }), "Nudge sent", `${member(v).name} gets a reminder to post.`);

/* ---------- first few days: get the app set up ---------- */
const standalone = () => matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
const ios = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
let installEvent = null;
addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); installEvent = e; if (S) render(); });
const pushOn = () => S.push.subs > 0 && store.get("push") === 1;
function setupCard() {
  if (store.get("setup_done")) return "";
  const phone = matchMedia("(pointer: coarse)").matches, steps = [];
  if (phone || installEvent) steps.push(["install", "", "Add it to your Home Screen", "Opens like a normal app", standalone(), "smartphone"]);
  if (phone && ("PushManager" in window || ios())) steps.push(["pushStep", "", "Turn on notifications", "So your streak never ends by surprise", pushOn(), "bell"]);
  steps.push(["go", "edit", "Add a profile photo", "So your mates can spot you", !!S.me.avatar, "user-round"]);
  steps.push(["go", "camera", "Post your first session", "Take a photo and get it approved", totalOf(me()) > 0 || S.workouts.some((w) => w.user === me()), "camera"]);
  const left = steps.filter((x) => !x[4]); if (!left.length) { store.set("setup_done", 1); return ""; }
  return `<section class="card" data-key="setup"><div class="row"><h2 class="sp">Get set up</h2><button class="iconbtn flat" data-a="setupDone" aria-label="Hide this">${at("x", 18)}</button></div><div class="prog"><i style="width:${((steps.length - left.length) / steps.length) * 100}%;background:var(--acc)"></i></div>
    ${steps.map(([a, v, t, d, done, icon]) => (done ? `<div class="srow done"><span class="sico">${I.check}</span><b>${t}</b></div>` : `<button class="srow" data-a="${a}" data-v="${v}"><span class="sico">${ic(icon)}</span><span class="sp"><b>${t}</b><div class="sub small">${d}</div></span>${chevron}</button>`)).join("")}</section>`;
}
A.setupDone = () => { store.set("setup_done", 1); render(); toast("Hidden", "It's all still in your settings."); };
A.install = () => openInstall();
A.pushStep = () => { if (ios() && !standalone()) return openInstall("Notifications only work from the Home Screen on iPhone, so do this first."); togglePush(false); };
async function openInstall(why = "") {
  if (installEvent) { const ev = installEvent; installEvent = null; ev.prompt(); const r = await ev.userChoice.catch(() => ({})); if (r.outcome === "accepted") toast("Added", "Open it from your Home Screen."); render(); return; }
  const steps = ios() ? [["share", "Tap the Share button in Safari's toolbar"], ["plus", "Scroll down and tap Add to Home Screen"], ["flame", "Open Let’s Gym from your Home Screen and log in"]] : [["settings", "Open your browser's menu (the three dots)"], ["plus", "Tap Install app or Add to Home screen"], ["flame", "Open Let’s Gym from your Home Screen"]];
  sheet(`<h2>Add to your Home Screen</h2>${why ? `<p class="sub">${esc(why)}</p>` : ""}<div class="card">${steps.map(([i, t]) => `<div class="srow"><span class="sico">${ic(i)}</span><span class="sp">${t}</span></div>`).join("")}</div><button class="btn acc" data-close>Got it</button>`);
}

/* ---------- alerts: what's waiting for you, and what happened on your posts and plans ---------- */
function activity() {
  return once("activity", () => {
    const mine = me(), out = [], add = (time, u, text, to, icon) => time && u !== mine && out.push({ at: time, u, text, to, icon });
    for (const [kind, it] of [...S.workouts.map((w) => ["w", w]), ...S.cards.map((c) => ["m", c])]) {
      const own = it.user === mine, what = kind === "m" ? (it.kind === "myweek" ? "your week" : "your milestone") : it.activity && it.activity !== "Workout" ? `your ${it.activity} post` : "your post", to = `${kind}|${it.id}`, joined = (it.comments || []).some((c) => c.user === mine);
      if (own) {
        if (kind === "w") {
          for (const [u, v] of Object.entries(it.votes || {})) add(v.at, u, v.v === "up" ? `said ${what} looks real` : `said ${what} doesn't count${v.reason ? `: ${v.reason}` : ""}`, to, v.v === "up" ? "✅" : "❌");
          if (flagOpen(it)) add(it.flag.at, it.flag.by, `flagged ${what}. It still counts unless someone agrees`, to, "🚩");
          if (it.kept) add(it.kept.at, it.kept.by, `checked ${what}: it counts`, to, "✅"); if (it.removed) add(it.removed.at, it.removed.by, `agreed ${what} doesn't count`, to, "❌");
        }
        // one line per post, however many people reacted
        const rs = Object.entries(it.reactions || {}).filter(([u]) => u !== mine).map(([u, e]) => [(it.reactedAt || {})[u] || 0, u, e]).sort((a, b) => b[0] - a[0]);
        if (rs.length) add(rs[0][0], rs[0][1], `${rs.length === 2 ? `and ${member(rs[1][1]).name} ` : rs.length > 2 ? `and ${rs.length - 1} others ` : ""}reacted to ${what}`, to, rs[0][2]);
      }
      for (const c of it.comments || []) if (own || (joined && c.user !== mine)) add(c.at, c.user, `${own ? `commented on ${what}` : "also commented"}: ${c.text}`, to, "💬");
    }
    for (const h of S.holidays) if (h.user === mine) for (const [u, v] of Object.entries(h.votes || {})) add(v.at, u, `voted ${v.v === "up" ? "yes" : "no"} on your ${h.kind === "save" ? "streak save" : "time off"}`, "timeoff", v.v === "up" ? "✅" : "❌");
    for (const e of S.events) if (e.by === mine) for (const [u, x] of Object.entries(e.responses || {})) add(x.at, u, x.r === "going" ? `is in for ${e.activity}` : x.r === "no" ? `can't make ${e.activity}` : `suggested another time for ${e.activity}`, "plans", x.r === "going" ? "💪" : x.r === "no" ? "🙅" : "🕒");
    return out.filter((x) => x.at > Date.now() - 30 * 864e5).sort((a, b) => b.at - a.at).slice(0, 60);
  });
}
const lastSeen = () => store.get("seen", Date.now() - 2 * 864e5);
// The panel that slides in from the right: the menu, or your alerts. Drag it right to close.
function drawer(label, html, from) {
  let shut, paint;
  shut = overlay("drawer", label, `<aside class="dpanel"></aside>`, (v, close) => {
    const p = $(".dpanel", v); paint = () => { morph(p, html()); }; paint(); live.add(paint);
    p.addEventListener("click", (e) => { if (e.target.closest("[data-x]")) leave(); });
    const leave = () => { v.classList.add("out"); setTimeout(close, calm.matches ? 0 : 230); };
    v.addEventListener("click", (e) => { if (e.target === v) leave(); });
    if (from && !calm.matches) { const r = from.getBoundingClientRect(), q = p.getBoundingClientRect(); p.style.transformOrigin = `${r.left + r.width / 2 - q.left}px ${r.top + r.height / 2 - q.top}px`; p.classList.add("fromorigin"); }
    let x = 0, y = 0, dx = 0, lock = null;
    p.addEventListener("touchstart", (e) => { x = e.touches[0].clientX; y = e.touches[0].clientY; dx = 0; lock = null; }, { passive: true });
    p.addEventListener("touchmove", (e) => { const a = e.touches[0].clientX - x, b = e.touches[0].clientY - y; if (!lock && Math.max(Math.abs(a), Math.abs(b)) > 8) lock = Math.abs(a) > Math.abs(b) ? "x" : "y"; if (lock !== "x") return; dx = Math.max(0, a); p.style.animation = p.style.transition = "none"; p.style.transform = `translateX(${dx}px)`; }, { passive: true });
    p.addEventListener("touchend", () => { if (lock !== "x") return; p.style.transition = "transform .22s cubic-bezier(.2,.8,.2,1)"; if (dx > p.offsetWidth * 0.3) { p.style.transform = "translateX(100%)"; setTimeout(close, 200); } else p.style.transform = ""; }, { passive: true });
  }, () => live.delete(paint));
}
function openAlerts(b) {
  const seen = lastSeen(); store.set("seen", Date.now()); paintDock();
  drawer("Alerts", () => {
    const hs = needsMyVote().filter(([k]) => k === "h"), ws = [...needsMyVote().filter(([k]) => k === "w").map(([, w]) => w), ...S.workouts.filter((w) => canCheck(w) || ((w.tags || {})[me()] === "pending" && has("tag")))], risk = S.members.filter((m) => m.username !== me() && status(m.username).risk), news = activity();
    return `<div class="row dhead"><h2 class="sp">Alerts</h2><button class="iconbtn" data-x aria-label="Close alerts">${I.x}</button></div><div class="dscroll">
      ${!pushOn() ? `<div class="card row"><div class="sp small"><b>Get streak warnings</b><br><span class="muted">${ios() && !standalone() ? "Add Let’s Gym to your Home Screen and turn on notifications." : "Turn on notifications on this phone."}</span></div><button class="btn sm" data-a="pushStep">Turn on</button></div>` : ""}
      ${hs.map(([, h]) => timeOffCard(h)).join("")}
      ${ws.map((w) => `<button class="card row wide" data-a="openPost" data-v="w|${w.id}">${av(w.user)}<span class="sp"><b>${esc(member(w.user).name)}</b> ${canCheck(w) ? "was flagged. Can you check it?" : (w.tags || {})[me()] === "pending" ? "tagged you. Were you there?" : `posted ${esc(w.activity || "a session")}. Does it count?`}<div class="sub small">${ago(w.created)}</div></span>${chevron}</button>`).join("")}
      ${risk.map((m) => `<div class="card row">${av(m.username)}<div class="sp"><b>${esc(m.name)}</b>'s ${status(m.username).current}-day streak ends at midnight<div class="sub small">${hoursLeft()}h left</div></div><button class="btn sm" data-a="nudge" data-v="${esc(m.username)}">Nudge</button></div>`).join("")}
      ${news.length ? `<div class="card flush">${news.map((x) => `<button class="srow" data-a="alert" data-v="${esc(x.to)}"><span class="aface">${av(x.u)}<i>${x.icon}</i></span><span class="sp small"><b>${esc(nameOf(x.u))}</b> ${esc(x.text)}<span class="sub"> ${ago(x.at)}</span></span>${x.at > seen ? '<i class="dot new"></i>' : ""}</button>`).join("")}</div>` : hs.length + ws.length + risk.length ? "" : '<div class="card quiet"><b>Nothing yet</b><p class="sub">Votes, reactions and comments on your posts show up here.</p></div>'}</div>`;
  }, b || $("#dock .fpro2"));
}
A.alerts = (v, b) => openAlerts(b);
A.alert = (v) => { const [k, id] = v.split("|"); if (id) openPost(id, k); else go(k); };
A.menu = (v, b) => drawer("Menu", () => `<div class="row dhead"><div class="sp"><b class="dname">${esc(S.me.name)}</b><span class="sub small">@${esc(me())} · ${esc(group())}</span></div><button class="iconbtn" data-x aria-label="Close menu">${I.x}</button></div>
  <div class="dscroll">${[["edit", "Edit profile", "Name, bio, photo and password", I.user], ["u/" + me(), "Preview my profile", "See what your friends see", I.feed], ["alerts", "Alerts", "Votes, nudges and updates", I.bell], ...(has("timeoff") ? [["timeoff", "Time off", "Ill, on holiday or injured? Protect your streak", at("clock", 20)]] : []), ["rules", "How streaks work", "Rest days, freezes, flags and saves", ic("circle-help", 20)], ...(isMod() ? [["admin", "Admin", "Members, passwords, rules and features", I.shield]] : []), ["settings", "Settings", "Notifications, appearance and units", I.gear]]
    .map(([v2, l, d, i]) => `<button class="ditem" data-a="${v2 === "alerts" ? "alerts" : "go"}" data-v="${esc(v2)}"><span class="dic">${i}</span><span class="sp"><b>${l}</b><span class="sub small">${d}</span></span>${chevron}</button>`).join("")}</div>
  <button class="btn ghost" data-a="logout">Log out</button>`, b);

/* ---------- streaks ---------- */
let board = "now";
// leaderboards: [label, score, what the number means]
const BOARDS = { now: ["Current", (u) => status(u).current, "d"], best: ["Best ever", (u) => status(u).best, "d"], month: ["This month", monthOf, " days"], all: ["All time", totalOf, " total"] };
const ranked = (f) => S.members.map((m) => m.username).sort((a, b) => f(b) - f(a) || status(b).current - status(a).current || status(b).best - status(a).best);
// places gained or lost on the streak board since this time last week
function moved(u) {
  const then = addDays(S.today, -7), old = ranked((x) => streakOn(x, then)), d = old.indexOf(u) - ranked(BOARDS.now[1]).indexOf(u);
  return d > 0 ? `<span class="up" aria-label="up ${d} since last week">▲${d}</span>` : d < 0 ? `<span class="down" aria-label="down ${-d} since last week">▼${-d}</span>` : '<span class="muted small" aria-hidden="true">–</span>';
}
function setBoard(k) {
  if (k === board) return; const ks = Object.keys(BOARDS), right = ks.indexOf(k) > ks.indexOf(board); board = k; render();
  const r = $(".rswipe", app); if (!r) return; r.classList.remove("rinR", "rinL"); void r.offsetWidth; r.classList.add(right ? "rinR" : "rinL"); setTimeout(() => r.classList.remove("rinR", "rinL"), 760);
}
A.board = setBoard;
VIEWS.streaks = () => {
  const [, score, unit] = BOARDS[board], list = ranked(score), st = status(me()), risky = S.members.filter((m) => m.username !== me() && status(m.username).risk), keys = Object.keys(BOARDS);
  const pod = (u, n) => {
    if (!u) return '<span class="pod"></span>'; const [name, a, b, c] = MEDALS[n];
    return `<button class="pod p${n}" data-a="user" data-v="${esc(u)}" aria-label="${n}: ${esc(nameOf(u))}, ${score(u)}${unit}">${n === 1 ? I.crown : ""}<span class="mring" style="background:conic-gradient(from 210deg,${a},${b},${c},${b},${a},${b},${c},${a})">${av(u)}<span class="rk" style="background:linear-gradient(160deg,${a},${b} 55%,${c})">${n}</span></span>
      <b>${esc(nameOf(u))}</b><div class="sub small">${score(u)}${unit}</div><div class="blk" style="height:${[0, 100, 78, 64][n]}px;background:linear-gradient(180deg,${a},${b} 45%,${c});color:${n === 2 ? "#3c444c" : "#fff"}">${n}<span>${name}</span></div></button>`;
  };
  return `<h1 class="ptop">Rankings</h1>
  <div class="rswipe"><div class="podium">${pod(list[1], 2)}${pod(list[0], 1)}${pod(list[2], 3)}</div>
    ${list.length > 3 ? `<div class="card board">${list.slice(3).map((u, i) => `<button class="lrow ${u === me() ? "me" : ""}" data-a="user" data-v="${esc(u)}"><b class="pos">${i + 4}</b>${av(u)}<b class="sp">${esc(nameOf(u))}</b><b>${score(u)}${unit}</b>${board === "now" ? moved(u) : ""}</button>`).join("")}</div>` : ""}</div>
  <div class="seg rseg" style="--n:${keys.length}"><i class="segind" style="transform:translateX(${keys.indexOf(board) * 100}%)"></i>${keys.map((k) => `<button class="${board === k ? "on" : ""}" data-a="board" data-v="${k}" aria-pressed="${board === k}"><span>${BOARDS[k][0]}</span></button>`).join("")}</div>
  ${st.day === "q" ? '<div class="card row"><span class="tag pend">Flagged</span><div class="sp small">Someone flagged your post. It still counts unless another friend agrees.</div></div>' : ""}
  ${risky.map((m) => `<div class="card row">${av(m.username)}<div class="sp"><b>${esc(m.name)}</b>'s streak ends at midnight<div class="sub small">${hoursLeft()}h left, no rest days</div></div><button class="btn sm" data-a="nudge" data-v="${esc(m.username)}">Nudge</button></div>`).join("")}
  ${has("group") ? groupCard() : ""}${has("recap") ? recapPreview() : ""}
  ${has("goals") ? `<div class="row head"><h2 class="sp">Group goals</h2><button class="btn sm ghost" data-a="newGoal">${at("plus", 16)} New</button></div>${S.goals.length ? S.goals.map(goalCard).join("") : '<div class="card quiet"><p class="sub">Set one target for everyone, like 100 sessions this month.</p></div>'}` : ""}
  ${has("challenges") ? `<div class="row head"><h2 class="sp">Challenges</h2><button class="btn sm ghost" data-a="newChallenge">${at("plus", 16)} New</button></div>${S.challenges.length ? S.challenges.map(challengeCard).join("") : '<div class="card quiet"><p class="sub">No challenges yet. Start one, like “most days in January”.</p></div>'}` : ""}
  ${has("awards") ? awardsCard() : ""}
  <button class="hlink mid" data-a="go" data-v="rules">How streaks work</button>`;
};
function groupCard() {
  const us = S.members.map((m) => m.username), out = us.filter((u) => status(u).day === "n"), done = us.length - out.length, all = !out.length;
  return `<div class="card gcard2"><div class="row high"><div class="sp"><div class="sub">${esc(group())} group streak</div><div class="streak"><span class="big">${S.group.current}</span><span class="unit">days</span></div>
    <div class="row chipsr"><span class="chipm">Best ${S.group.best}</span><span class="chipm ${all ? "ok" : ""}">${done} of ${us.length} in today</span></div></div><div class="flamebox gbox">${I.group}</div></div>
    <div class="gdots2">${us.map((u) => `<span class="${status(u).day === "n" ? "w" : ""}">${av(u)}${status(u).day === "n" ? "" : `<i class="gt">${I.check}</i>`}</span>`).join("")}</div>
    <div class="prog"><i style="width:${Math.round((done / us.length) * 100)}%;background:var(--acc)"></i></div>
    <div class="small">${all ? "<b>Everyone is in today.</b>" : `Waiting on <b>${esc(listNames(out).replace(/^You/, "you"))}</b>.`}</div><div class="sub small">The number of days in a row that nobody has broken their streak.</div></div>`;
}
function goalCard(g) {
  const n = (u) => daysIn(S.days[u], g.from, g.to < S.today ? g.to : S.today), us = S.members.map((m) => m.username), total = us.reduce((a, u) => a + n(u), 0), left = Math.round((Date.parse(g.to) - Date.parse(S.today)) / 864e5) + 1, hit = total >= g.target;
  return `<article class="card" data-key="g-${g.id}"><div class="row high"><div class="sp"><b>${g.title ? esc(g.title) : plural(g.target, "session")}</b><div class="sub small">${dayLabel(g.from)} to ${dayLabel(g.to)} · ${hit ? "Smashed it 🎯" : g.done || left < 1 ? "Finished" : left === 1 ? "Last day" : `${left} days left`}</div></div>${(g.by === me() || isAdmin()) && !g.done ? `<button class="iconbtn flat" data-a="delGoal" data-v="${g.id}" aria-label="Remove goal">${ic("trash-2", 17)}</button>` : ""}</div>
    <div class="streak"><span class="big mid2">${total}</span><span class="unit">of ${g.target} sessions</span></div><div class="prog tall"><i style="width:${Math.min(100, (total / g.target) * 100)}%;background:${hit ? "#22A65A" : "var(--acc)"}"></i></div>
    <div class="row chipsr">${us.sort((a, b) => n(b) - n(a)).map((u) => `<span class="contrib">${av(u, "mini2")}<b>${n(u)}</b></span>`).join("")}</div></article>`;
}
function challengeCard(c) {
  const rows = c.done && c.rows ? c.rows : S.members.map((m) => ({ user: m.username, days: daysIn(S.days[m.username], c.from, c.to < S.today ? c.to : S.today) })).sort((a, b) => b.days - a.days), max = c.type === "target" ? c.target : Math.max(1, ...rows.map((r) => r.days)), left = Math.round((Date.parse(c.to) - Date.parse(S.today)) / 864e5) + 1;
  return `<article class="card" data-key="c-${c.id}"><div class="row high"><div class="sp"><b>${esc(c.title)}</b><div class="sub small">${c.type === "target" ? `Train ${plural(c.target, "day")}` : "Most days wins"} · ${c.done || left < 1 ? "Finished" : c.from > S.today ? `Starts ${dayLabel(c.from)}` : left === 1 ? "Last day" : `${left} days left`}</div></div>${(c.by === me() || isAdmin()) && !c.done ? `<button class="iconbtn flat" data-a="delChallenge" data-v="${c.id}" aria-label="Remove challenge">${ic("trash-2", 17)}</button>` : ""}</div>
    ${c.done ? `<div class="won">${c.winners && c.winners.length ? `🥇 ${esc(listNames(c.winners))}` : "Nobody made it this time"}</div>` : ""}
    ${rows.map((r) => `<div class="row bar1">${av(r.user, "mini2")}<div class="sp prog"><i style="width:${Math.min(100, (r.days / max) * 100)}%;background:var(--acc)"></i></div><b>${r.days}${c.type === "target" ? "/" + c.target : ""}</b></div>`).join("")}</article>`;
}

/* ---------- monthly awards ---------- */
let awardTab = "last";
const prevMonth = () => addDays(S.today.slice(0, 8) + "01", -1).slice(0, 7);
const awardsFor = (month) => once("aw/" + month, () => { const c = S.cards.find((x) => x.kind === "awards" && x.month === month); return c ? c.awards : monthlyAwards({ month, today: S.today, users: S.members.map((m) => m.username), days: S.days, holidays: S.holidays, posts: S.workouts.filter((w) => w.date.startsWith(month)), restDays: S.cfg.restDays }); });
function awardsCard() {
  const last = awardTab === "last", list = awardsFor(last ? prevMonth() : S.today.slice(0, 7)), name = fmt(prevMonth() + "-15", { month: "long" });
  return `<div class="card aw"><div class="row"><h2 class="sp">Monthly awards</h2>${last && list.length ? '<button class="hlink" data-a="reveal">Watch reveal</button>' : ""}</div>
    <div class="seg"><button class="${last ? "on" : ""}" data-a="awardTab" data-v="last">${name} winners</button><button class="${last ? "" : "on"}" data-a="awardTab" data-v="now">This month so far</button></div>
    ${list.length ? list.map((a) => `<button class="lrow awl" data-a="user" data-v="${esc(a.user)}">${awardIcon(a.k, 40)}<span><b>${AWARDS[a.k].t}</b><span class="sub small">${AWARDS[a.k].d}</span></span>${av(a.user)}<span class="aws"><b>${esc(nameOf(a.user))}</b><span class="sub small">${esc(a.stat)}</span></span></button>`).join("") : `<p class="sub quiet">${last ? `Nobody trained in ${name}, so there are no winners.` : "Nobody has trained this month yet."}</p>`}
    <div class="sub small">${last ? "Announced on the 1st and posted to the feed." : "Leaders right now. Winners are announced on the 1st."}</div></div>`;
}
A.awardTab = (v) => { awardTab = v; render(); };
const confetti = (n) => `<div class="confetti" aria-hidden="true">${Array.from({ length: n }, (_, i) => `<i style="left:${(i * 37) % 100}%;background:${["#FF6A2C", "#FFC371", "#4FD1C5", "#7F5AF0", "#E5397A", "#9CCBFF"][i % 6]};animation-delay:${(i % 9) * 0.12}s;animation-duration:${1.6 + (i % 5) * 0.25}s"></i>`).join("")}</div>`;
A.reveal = (v) => {
  const c = v && S.cards.find((x) => x.id === v), list = c ? c.awards : awardsFor(prevMonth()), label = c ? c.label : fmt(prevMonth() + "-15", { month: "long" });
  overlay("unl", `${label} awards`, `${confetti(30)}<div class="unlbox"><div class="over">${esc(group())}</div><h1>${esc(label)} awards</h1>${list.map((a, i) => `<div class="awrow" style="animation-delay:${0.15 + i * 0.25}s">${awardIcon(a.k, 46)}<div class="sp"><span>${AWARDS[a.k].t}</span><b>${esc(nameOf(a.user))}</b></div>${av(a.user)}<small>${esc(a.stat)}</small></div>`).join("")}<button class="btn acc" data-close>Nice one</button></div>`);
};

/* ---------- full-screen slides: weekly recap and streak stories ---------- */
function slides({ label, who: u, count, start = 0, auto, draw }) {
  let i = start, timer = null, shut = false, t0 = 0, left = 0, close;
  overlay("viewer", label, "", (v, c) => { close = c;
    const show = (n) => { if (n >= count) return close(); i = Math.max(0, n); paint(); };
    const stop = () => { clearTimeout(timer); if (t0) left -= Date.now() - t0; t0 = 0; }, play = () => { if (!auto || shut) return; v.classList.remove("wait"); t0 = Date.now(); clearTimeout(timer); timer = setTimeout(() => show(i + 1), left); };
    function paint() {
      stop(); left = 4500; const d = draw(i); v.classList.toggle("auto", !!auto); v.classList.toggle("wait", !!auto);
      v.innerHTML = `<div class="bars">${Array.from({ length: count }, (_, k) => `<i class="${k < i || (k === i && !auto) ? "on" : k === i ? "now" : ""}"></i>`).join("")}</div><div class="row vhead"><button class="row sp" data-w>${av(u)}<span class="sp"><b>${esc(d.head)}</b><small>${d.sub}</small></span></button><button class="iconbtn glass" data-x aria-label="Close">${I.x}</button></div><div class="rbody">${d.body}</div>${d.end ? "" : `<button class="snav l" aria-label="Back"></button><button class="snav r" aria-label="Next"></button>`}`;
      $("[data-x]", v).onclick = close; $("[data-w]", v).onclick = () => { close(); A.user(u); };
      if (d.setup) d.setup(v, close);
      let down = 0; for (const [s, n] of [[".snav.l", -1], [".snav.r", 1]]) { const b = $(s, v); if (!b) continue; b.onpointerdown = () => { down = Date.now(); v.classList.add("held"); stop(); }; b.onpointerup = b.onpointercancel = () => { v.classList.remove("held"); play(); }; b.onclick = () => { if (!down || Date.now() - down < 350) show(i + n); }; } // a long hold is a pause, not a tap
      const img = $(".rbody > .photo img", v); if (!img || (img.complete && img.naturalWidth)) play(); else img.onload = img.onerror = play; // the timer waits for the photo
    }
    v.addEventListener("keydown", (e) => { if (e.key === "ArrowRight") show(i + 1); if (e.key === "ArrowLeft") show(i - 1); }); paint();
  }, () => { shut = true; clearTimeout(timer); });
}
const slidePhoto = (p, tag, line) => `<div class="photo"><img src="/api/photo/${esc(p.photo)}" alt="${esc(p.activity || "Workout")}">${p.photo2 && has("dual") ? `<span class="inset"><img src="/api/photo/${esc(p.photo2)}" alt=""></span>` : ""}</div><div class="row vfoot"><b class="sp">${esc(line)}</b><span class="tag">${esc(tag)}</span></div>${p.pb ? `<div class="small">🏆 ${esc(pbText(p.pb))}</div>` : ""}${p.note ? `<div class="small vnote">${esc(p.note)}</div>` : ""}`;
const myWeek = () => S.workouts.filter((w) => w.user === me() && w.date >= weekStart(S.today) && w.status !== "denied").sort((a, b) => a.created - b.created);
const weekRange = () => `${fmt(weekStart(S.today), { day: "numeric", month: "short" })} to ${fmt(S.today, { day: "numeric", month: "short" })}`;
function recapPreview() {
  const ws = myWeek(), n = daysIn(S.days[me()], weekStart(S.today), S.today);
  return `<button class="card recapc wide" data-a="recap"><div class="row"><div class="sp"><b>Your weekly recap</b><div class="sub small">${plural(n, "session")} this week · tap to watch</div></div><span class="tag">New</span></div>${ws.length ? `<div class="rgrid">${ws.slice(-5).map((w) => `<span class="photo"><img src="/api/photo/${esc(w.photo)}?s=1" alt="" loading="lazy"></span>`).join("")}</div>` : ""}</button>`;
}
A.recap = () => {
  const ws = myWeek(), from = weekStart(S.today), n = (u) => daysIn(S.days[u], from, S.today), dots = weekDots(me()), rest = (dots.match(/class="wd r/g) || []).length, table = S.members.map((m) => m.username).sort((a, b) => n(b) - n(a) || status(b).current - status(a).current), shared = S.cards.some((c) => c.kind === "myweek" && c.user === me() && c.from === from);
  slides({ label: "Weekly recap", who: me(), count: ws.length + 2, draw: (i) => {
    const sub = `${i + 1} of ${ws.length + 2}`, head = "Weekly recap";
    if (i === 0) return { head, sub, body: `<div class="rslide"><div class="over">${weekRange()}</div><div class="huge">Your week<br>in the gym</div><div class="rstats"><div><b>${n(me())}</b>${n(me()) === 1 ? "session" : "sessions"}</div><div><b>${rest}</b>${rest === 1 ? "rest day" : "rest days"}</div><div><b>${status(me()).current}</b>day streak</div></div><p class="over">Tap to see every snap</p></div>` };
    if (i <= ws.length) return { head, sub, body: slidePhoto(ws[i - 1], ws[i - 1].activity || "Workout", dayLabel(ws[i - 1].date)) };
    return { head, sub, end: true, body: `<div class="rslide"><div class="huge2">${esc(group())} this week</div>${table.map((u, k) => `<div class="row rtab"><b>${k + 1}</b>${av(u)}<b class="sp">${esc(nameOf(u))}</b><b>${plural(n(u), "session")}</b></div>`).join("")}<div class="rbtns">${ws.some((w) => w.status === "approved") ? `<button class="btn acc" data-share>${shared ? "Update your recap in the feed" : "Post recap to the feed"}</button>` : ""}<button class="btn white" data-x2>Done</button></div></div>`,
      setup: (v, close) => { $("[data-x2]", v).onclick = close; const b = $("[data-share]", v); if (b) b.onclick = async () => { b.disabled = true; try { await api("recap", { body: {} }); close(); toast("Recap posted", "Your friends can see it in the feed."); refresh(); } catch (e) { toast(e.message); b.disabled = false; } }; } };
  } });
};
// Every photo from someone's current streak. Old ones only open for the person whose streak it was.
A.story = async (v, b) => {
  const [u, from] = v.split("|"); let r; b.classList.add("loading");
  try { r = await api("story/" + encodeURIComponent(u) + (from ? "?from=" + from : "")); } catch (e) { return toast(e.message); } finally { b.classList.remove("loading"); }
  if (!r.run || !r.posts.length) return go("u/" + u);
  const t0 = Date.parse(r.run.from + "T12:00:00Z");
  slides({ label: `${member(u).name}'s streak story`, who: u, count: r.posts.length, start: from ? 0 : r.posts.length - 1, auto: true, draw: (i) => {
    const p = r.posts[i], day = Math.round((Date.parse(p.date + "T12:00:00Z") - t0) / 864e5) + 1; if (r.posts[i + 1]) new Image().src = `/api/photo/${r.posts[i + 1].photo}`;
    return { head: member(u).name, sub: `${r.run.live ? "" : "Ended streak · "}Day ${day} of ${r.run.len}`, body: slidePhoto(p, p.activity || "Workout", dayLabel(p.date) + (p.user !== u ? ` with ${nameOf(p.user)}` : "")) };
  } });
};

/* ---------- plans ---------- */
const weekly = (e) => e.series && S.series.some((x) => x.id === e.series);
function eventCard(e) {
  const R = e.responses || {}, by = (r) => Object.entries(R).filter(([, x]) => x.r === r), going = by("going").map(([u]) => u), no = by("no").map(([u]) => u), wait = S.members.filter((m) => !R[m.username]).length, mine = R[me()], can = e.by === me() || isAdmin(), past = started(e), missed = e.attended ? going.filter((u) => !e.attended.includes(u)) : [];
  return `<article class="card" data-key="e-${e.id}"><div class="row high"><div class="dateb"><span>${fmt(e.date, { month: "short" })}</span><b>${+e.date.slice(8)}</b><span>${fmt(e.date, { weekday: "short" })}</span></div>
      <div class="sp"><b class="evt">${esc(e.activity)}</b>${weekly(e) ? ` <span class="tag">Every ${fmt(e.date, { weekday: "short" })}</span>` : ""}<div class="sub small">${[e.time, e.place, "by " + nameOf(e.by)].filter(Boolean).map(esc).join(" · ")}</div>${e.note ? `<div class="cap small">${esc(e.note)}</div>` : ""}
      <div class="faces">${going.map((u) => `<span class="fy" title="${esc(nameOf(u))}: in">${av(u, "mini2")}</span>`).join("")}${no.map((u) => `<span class="fn" title="${esc(nameOf(u))}: can't go">${av(u, "mini2")}</span>`).join("")}${wait && !past ? `<span class="sub small">${wait} not replied</span>` : ""}</div></div></div>
    ${by("alt").map(([u, x]) => `<div class="inner row small"><span class="sp"><b>${esc(nameOf(u))}</b> ${u === me() ? "suggested" : "suggests"} ${dayLabel(x.date)}${x.time ? " " + esc(x.time) : ""}${x.note ? `: ${esc(x.note)}` : ""}</span>${can && !past ? `<button class="btn sm" data-a="moveEvent" data-v="${e.id}|${x.date}|${esc(x.time || "")}">Move</button>` : ""}</div>`).join("")}
    ${e.attended ? `<div class="small turn"><b>Turned up:</b> ${esc(e.attended.length ? listNames(e.attended) : "nobody")}${missed.length ? `<br><span class="down">Said they'd come: ${esc(listNames(missed))}</span>` : ""}</div>` : ""}
    ${past ? "" : `<div class="seg ans" role="group" aria-label="Your answer">${[["going", "I'm in"], ["alt", "Other time"], ["no", "Can't go"]].map(([r, l]) => `<button class="${mine && mine.r === r ? "on " + r : ""}" data-a="answer" data-v="${e.id}|${r}" aria-pressed="${!!(mine && mine.r === r)}">${l}</button>`).join("")}</div>`}
    <div class="row links">${!past && mine && mine.r === "going" ? `<a class="hlink" href="/api/events/${e.id}/calendar" target="_blank" rel="noopener">Add to calendar</a>` : ""}${can && e.date <= S.today ? `<button class="hlink" data-a="attend" data-v="${e.id}">${e.attended ? "Edit who turned up" : "Who turned up?"}</button>` : ""}${can && !past ? `<button class="hlink" data-a="cancelEvent" data-v="${e.id}">Cancel${weekly(e) ? " this week" : ""}</button>${weekly(e) ? `<button class="hlink" data-a="stopSeries" data-v="${e.series}">Stop repeating</button>` : ""}` : ""}</div></article>`;
}
function pollCard(p) {
  const n = p.options.map((_, i) => Object.values(p.votes).filter((v) => v === i).length), total = n.reduce((a, b) => a + b, 0), mine = p.votes[me()], shut = p.closed || Date.now() > p.closes, best = Math.max(...n);
  return `<article class="card" data-key="p-${p.id}"><div class="row">${av(p.by)}<div class="sp"><b>${esc(p.question)}</b><div class="sub small">Poll by ${esc(nameOf(p.by) === "You" ? "you" : nameOf(p.by))} · ${shut ? "closed" : `${Math.max(1, Math.round((p.closes - Date.now()) / 3600e3))}h left`}</div></div></div>
    <div class="opts">${p.options.map((o, i) => `<button class="popt ${mine === i ? "on" : ""} ${shut && best && n[i] === best ? "win" : ""}" ${shut ? "disabled" : `data-a="pollVote" data-v="${p.id}|${i}"`} aria-pressed="${mine === i}"><i style="width:${total ? (n[i] / total) * 100 : 0}%"></i><span class="sp">${esc(o)}</span><b>${n[i]}</b></button>`).join("")}</div>
    <div class="sub small">${total} of ${S.members.length} voted${total ? `: ${esc(listNames(Object.keys(p.votes)))}` : ""}</div>
    ${p.by === me() || isAdmin() ? `<div class="row links">${has("plans") ? `<button class="hlink" data-a="planFromPoll" data-v="${p.id}">Make it a plan</button>` : ""}${shut ? "" : `<button class="hlink" data-a="closePoll" data-v="${p.id}">Close poll</button>`}<button class="hlink" data-a="delPoll" data-v="${p.id}">Delete</button></div>` : ""}</article>`;
}
VIEWS.plans = () => {
  const up = S.events.filter((e) => e.date >= S.today), past = S.events.filter((e) => e.date < S.today).reverse();
  if (!has("plans") && !has("polls")) return `<h1 class="ptop">Plans</h1><div class="card quiet"><b>Plans are switched off</b><p class="sub">Your group admin can turn them back on.</p></div>`;
  return `<div class="row ptop"><h1 class="sp">Plans</h1>${has("polls") ? '<button class="btn sm ghost" data-a="newPoll">New poll</button>' : ""}${has("plans") ? `<button class="btn sm acc" data-a="newEvent">${at("plus", 16)} Session</button>` : ""}</div>
  ${has("polls") ? S.polls.map(pollCard).join("") : ""}
  ${has("plans") ? `${up.length ? up.map(eventCard).join("") : `<div class="card quiet"><b>Nothing planned</b><p class="sub">Suggest a session and see who's in.</p><button class="btn" data-a="newEvent">Suggest a session</button></div>`}${past.length ? `<details class="past" data-key="past"><summary>Past sessions (${past.length})</summary>${past.map(eventCard).join("")}</details>` : ""}` : ""}`;
};
A.answer = async (v) => {
  const [id, r] = v.split("|"), e = S.events.find((x) => x.id === id); if (!e) return; if (r === "alt") return openAlt(e);
  const was = e.responses || {}, next = was[me()] && was[me()].r === r ? null : r; e.responses = { ...was }; if (next) e.responses[me()] = { r: next, at: Date.now() }; else delete e.responses[me()];
  buzz(); edits++; changed(); render();
  try { Object.assign(e, (await api(`events/${id}/respond`, { body: { r: next } })).event); edits++; } catch (err) { e.responses = was; toast(err.message); } changed(); render();
};
A.moveEvent = async (v, b) => { const [id, date, time] = v.split("|"); if (await ask({ title: `Move to ${dayLabel(date)}${time ? " at " + time : ""}?`, body: "Everyone gets asked again.", ok: "Move it" })) act(b, () => api(`events/${id}/move`, { body: { date, time } }), "Moved"); };
A.cancelEvent = async (v, b) => { const e = S.events.find((x) => x.id === v); if (e && await ask({ title: `Cancel ${e.activity}?`, body: "Anyone who said yes gets told.", ok: "Cancel it", danger: true })) act(b, () => api("events/" + v, { method: "DELETE" }), "Cancelled"); };
A.stopSeries = async (v, b) => { if (await ask({ title: "Stop repeating every week?", body: "This week's session stays.", ok: "Stop repeating" })) act(b, () => api(`series/${v}/stop`, { body: {} }), "Stopped repeating"); };
A.pollVote = async (v) => { const [id, i] = v.split("|"), p = S.polls.find((x) => x.id === id); if (!p) return; const was = p.votes, n = was[me()] === +i ? null : +i; p.votes = { ...was }; if (n === null) delete p.votes[me()]; else p.votes[me()] = n; buzz(); edits++; render(); try { Object.assign(p, (await api(`polls/${id}/vote`, { body: { i: n } })).poll); edits++; } catch (e) { p.votes = was; toast(e.message); } render(); };
A.closePoll = (v, b) => act(b, () => api(`polls/${v}/close`, { body: {} }), "Poll closed");
const remover = (what, path) => async (v, b) => { if (await ask({ title: `Remove this ${what}?`, ok: "Remove", danger: true })) act(b, () => api(path + v, { method: "DELETE" }), "Removed"); };
A.delPoll = remover("poll", "polls/"); A.delGoal = remover("group goal", "goals/"); A.delChallenge = remover("challenge", "challenges/");
A.planFromPoll = (v) => { const p = S.polls.find((x) => x.id === v), n = p.options.map((_, i) => Object.values(p.votes).filter((x) => x === i).length); openEvent("", `${p.question} ${p.options[n.indexOf(Math.max(...n))]}`); };

/* ---------- forms in sheets ---------- */
const field = (id, label, attrs = "", cls = "") => `<label class="field ${cls}"><span>${label}</span><input id="${id}" ${attrs}></label>`;
const toggle = (a, v, label, sub, on, cls = "") => `<button type="button" class="srow ${cls}" data-a="${a}" data-v="${v}" role="switch" aria-checked="${!!on}"><span class="sp">${label}${sub ? `<div class="sub small">${sub}</div>` : ""}</span><span class="tog ${on ? "on" : ""}"></span></button>`;
// Opens a form in a sheet. `read` returns what to send; the sheet closes once the server has it.
function form({ title, intro = "", body, ok, send, done, setup }) {
  sheet(`<h2>${title}</h2>${intro ? `<p class="sub">${intro}</p>` : ""}${body}<p class="err" role="alert"></p><button class="btn acc" data-send>${ok}</button>`, (el, close) => {
    if (setup) setup(el);
    $("[data-send]", el).onclick = async (e) => { const b = e.currentTarget; b.disabled = true; try { await send(el); close(); toast(...[].concat(done)); await load(); } catch (err) { $(".err", el).textContent = err.message; b.disabled = false; } };
  });
}
const pick = (el, sel, fn) => $$(sel, el).forEach((b) => { b.onclick = () => { $$(sel, el).forEach((x) => { x.classList.toggle("on", x === b); x.setAttribute("aria-pressed", x === b); }); fn(b.dataset.k); }; });
const chips = (list, on, icons) => `<div class="chips">${list.map(([k, l, i]) => `<button type="button" class="chip ${k === on ? "on" : ""}" data-k="${esc(k)}" aria-pressed="${k === on}">${icons && i ? ic(i, 15) + " " : ""}${esc(l)}</button>`).join("")}</div>`;
const val = (el, id) => $("#" + id, el).value;
const monthEndOf = (d) => { const x = new Date(d.slice(0, 8) + "01T12:00:00Z"); x.setUTCMonth(x.getUTCMonth() + 1); x.setUTCDate(0); return x.toISOString().slice(0, 10); };
function openAlt(e) {
  form({ title: "Another time", body: `<div class="row two">${field("ad", "Date", `type="date" min="${S.today}" value="${e.date}"`)}${field("at", "Time", `type="time" value="${esc(e.time || "")}"`)}</div>${field("an", "Note (optional)", 'maxlength="200"')}`, ok: "Suggest it", done: "Sent",
    send: (el) => api(`events/${e.id}/respond`, { body: { r: "alt", date: val(el, "ad"), time: val(el, "at"), note: val(el, "an") } }) });
}
// your own saved activities, on top of the standard ones
const ownActs = () => (S.me.acts || []).filter((x) => !TYPES.some(([n]) => n.toLowerCase() === x.toLowerCase()));
const known = (t) => [...TYPES.map(([n]) => n), ...ownActs()].some((x) => x.toLowerCase() === t.toLowerCase());
async function saveAct(t) { S.me.acts = (await api("me/acts", { body: { add: t } })).acts; toast(`${t} saved for next time`); }
A.newEvent = () => openEvent(); A.newPoll = () => openPoll(); A.newGoal = () => openGoal(); A.newChallenge = () => openChallenge();
function openEvent(prefill = "", note = "") {
  let a = prefill ? "" : "Gym", weeklyOn = false;
  form({ title: "Suggest a session", ok: "Send to the group", done: ["Sent to the group", "Everyone gets asked if they're in."],
    body: `<div id="eacts"></div>${field("eo", "Or something else", `maxlength="30" placeholder="e.g. Padel" value="${esc(prefill)}"`)}<div id="esave"></div>
      <div class="row two">${field("ed", "Date", `type="date" min="${S.today}" value="${addDays(S.today, 1)}"`)}${field("et", "Time", 'type="time" value="19:00"')}</div>${field("ep", "Where (optional)", 'maxlength="80"')}${field("en", "Note (optional)", `maxlength="280" value="${esc(note)}"`)}
      <div class="card flush">${toggle("noop", "", "Repeat every week", "Same day and time, e.g. football every Tuesday", false)}</div><p class="sub small">Anyone who hasn't replied gets a reminder every hour until they do.</p>`,
    setup: (el) => {
      const list = () => [["Gym", "Gym"], ["Running", "Running"], ["Football", "Football"], ...ownActs().map((x) => [x, x])];
      const paint = () => { $("#eacts", el).innerHTML = chips(list(), a) + (ownActs().includes(a) ? `<button type="button" class="hlink" data-rm>Remove ${esc(a)} from my list</button>` : ""); pick(el, "#eacts .chip", (k) => { a = k; $("#eo", el).value = ""; paint(); offer(); }); const rm = $("[data-rm]", el); if (rm) rm.onclick = async () => { try { S.me.acts = (await api("me/acts", { body: { remove: a } })).acts; a = "Gym"; paint(); } catch (e) { toast(e.message); } }; };
      const offer = () => { const t = val(el, "eo").trim(); $("#esave", el).innerHTML = t && !known(t) ? `<button type="button" class="hlink">Save “${esc(t)}” for next time</button>` : ""; const b = $("#esave button", el); if (b) b.onclick = async () => { b.disabled = true; try { await saveAct(t); a = t; $("#eo", el).value = ""; paint(); offer(); } catch (e) { toast(e.message); b.disabled = false; } }; };
      $("#eo", el).oninput = () => { a = val(el, "eo").trim() ? "" : a || "Gym"; paint(); offer(); };
      const t = $(".srow[role=switch]", el); t.onclick = () => { weeklyOn = !weeklyOn; t.setAttribute("aria-checked", weeklyOn); $(".tog", t).className = "tog jt" + (weeklyOn ? " on" : ""); };
      paint(); offer();
    },
    send: (el) => { const activity = val(el, "eo").trim() || a; if (!activity) throw new Error("Pick or type an activity"); return api("events", { body: { activity, date: val(el, "ed"), time: val(el, "et"), place: val(el, "ep"), note: val(el, "en"), repeat: weeklyOn ? "weekly" : "" } }); } });
}
A.noop = () => {};
function openPoll() {
  form({ title: "New poll", intro: "Closes after 48 hours. Everyone gets a notification.", ok: "Ask the group", done: "Poll sent", body: `${field("pq", "Question", 'maxlength="120" placeholder="Which night for football?"')}<div id="pos">${[1, 2, 3].map((i) => field("po" + i, `Option ${i}${i > 2 ? " (optional)" : ""}`, 'class="po" maxlength="60"')).join("")}</div><button type="button" class="hlink" id="padd">Add another option</button>`,
    setup: (el) => { $("#padd", el).onclick = (e) => { const n = $$(".po", el).length + 1; $("#pos", el).insertAdjacentHTML("beforeend", field("po" + n, `Option ${n} (optional)`, 'class="po" maxlength="60"')); $("#po" + n, el).focus(); if (n >= 6) e.currentTarget.remove(); }; },
    send: (el) => api("polls", { body: { question: val(el, "pq"), options: $$(".po", el).map((x) => x.value) } }) });
}
function openGoal() {
  form({ title: "New group goal", intro: "One target for everyone. Every day someone trains counts towards it.", ok: "Set the goal", done: "Goal set", body: `${field("gt", "Sessions as a group", `type="number" min="1" max="5000" inputmode="numeric" value="${S.members.length * 15}"`)}<div class="row two">${field("gf", "From", `type="date" value="${S.today.slice(0, 8)}01"`)}${field("gu", "To", `type="date" min="${S.today}" value="${monthEndOf(S.today)}"`)}</div>${field("gn", "Name (optional)", 'maxlength="60" placeholder="e.g. January push"')}`,
    send: (el) => api("goals", { body: { target: +val(el, "gt"), from: val(el, "gf"), to: val(el, "gu"), title: val(el, "gn") } }) });
}
function openChallenge() {
  let type = "most";
  form({ title: "New challenge", ok: "Start challenge", done: "Challenge started", body: `<div class="seg" id="ct"><button type="button" class="on" data-k="most">Most days wins</button><button type="button" data-k="target">Hit a target</button></div>${field("cn", "Name", 'maxlength="60" placeholder="e.g. Most days in January"')}<div class="row two">${field("cf", "From", `type="date" value="${S.today}"`)}${field("cu", "To", `type="date" min="${S.today}" value="${monthEndOf(S.today)}"`)}</div><div id="cw" hidden>${field("cg", "Days to train", 'type="number" min="1" max="92" inputmode="numeric" value="12"')}</div><p class="sub small" id="ch">Whoever trains the most days wins a badge.</p>`,
    setup: (el) => pick(el, "#ct button", (k) => { type = k; $("#cw", el).hidden = k !== "target"; $("#ch", el).textContent = k === "target" ? "Everyone who hits the target gets a badge." : "Whoever trains the most days wins a badge."; }),
    send: (el) => api("challenges", { body: { title: val(el, "cn"), type, from: val(el, "cf"), to: val(el, "cu"), target: +val(el, "cg") } }) });
}
A.attend = (v) => {
  const e = S.events.find((x) => x.id === v); if (!e) return; const R = e.responses || {}, here = new Set(e.attended || S.members.filter((m) => (R[m.username] || {}).r === "going").map((m) => m.username));
  form({ title: "Who turned up?", intro: `${esc(e.activity)} · ${dayLabel(e.date)}${e.time ? " " + esc(e.time) : ""}`, ok: "Save", done: "Saved", body: `<div class="card flush">${S.members.map((m) => `<button type="button" class="srow" role="switch" aria-checked="${here.has(m.username)}" data-u="${esc(m.username)}">${av(m.username)}<span class="sp"><b>${esc(nameOf(m.username))}</b>${(R[m.username] || {}).r === "going" ? '<div class="sub small">Said yes</div>' : ""}</span><span class="tog ${here.has(m.username) ? "on" : ""}"></span></button>`).join("")}</div>`,
    setup: (el) => $$("[data-u]", el).forEach((b) => { b.onclick = () => { const u = b.dataset.u, on = !here.has(u); if (on) here.add(u); else here.delete(u); b.setAttribute("aria-checked", on); $(".tog", b).className = "tog jt" + (on ? " on" : ""); }; }),
    send: () => api(`events/${v}/attendance`, { body: { users: [...here] } }) });
};

/* ---------- you ---------- */
// Only days where a save would actually bring the streak back.
function saveDays() {
  const u = me(), off = offOf(u), now = status(u).current, { workouts, holidays } = coveredDays(heldDays(u), off), asked = new Set(off.filter((h) => h.status === "pending").map((h) => h.from));
  return [1, 2, 3].map((k) => addDays(S.today, -k)).filter((d) => !workouts.has(d) && !holidays.has(d) && !asked.has(d) && streak(heldDays(u), [...off, { status: "approved", from: d, to: d }], S.today, S.cfg.restDays).current > now);
}
const canSave = () => has("saves") && !S.holidays.some((h) => h.user === me() && h.kind === "save" && h.status !== "denied" && new Date(h.created).toISOString().slice(0, 7) === S.today.slice(0, 7)) && saveDays().length > 0;
const SNOW = (n = 16) => at("snow", n);
function streakCard() {
  const s = status(me()), pos = ranked(BOARDS.now[1]).indexOf(me()) + 1, met = s.current > 0 && MEDALS[pos], fz = freezeOf(me()), max = S.cfg.restDays, ladder = Object.entries(BADGES).filter(([, b]) => b.streak), next = ladder.find(([, b]) => b.streak > s.current), prev = ladder.filter(([, b]) => b.streak <= s.current).map(([, b]) => b.streak).pop() || 0;
  const strip = s.risk ? `<div class="rstrip"><div class="row">${I.clock}<div class="sp"><b>Streak ends in ${hoursLeft()}h</b><div class="sub small">No rest days left this week</div></div></div><div class="row pair"><button class="btn sm" data-a="page" data-v="camera">Post now</button>${has("freeze") && fz.left ? `<button class="btn ghost sm" data-a="freeze">${SNOW()} Use a freeze</button>` : ""}</div></div>`
    : s.day === "f" ? `<div class="rstrip frozen row">${SNOW()}<div class="sp small"><b>Streak frozen for today.</b> It's safe, and if you still make it to the gym you get the freeze back.</div></div>` : "";
  const inner = `<div class="ms"><div class="row high"><div class="sp"><div class="sub">Your streak</div><div class="streak"><span class="big">${s.current}</span><span class="unit">${s.current === 1 ? "day" : "days"}</span></div>
      <div class="row chipsr"><span class="chipm ${met ? "m" + pos : ""}">#${pos} in ${esc(group())}</span><span class="chipm">Best ${s.best}</span>${has("freeze") ? `<span class="chipm ice">${SNOW(13)} ${plural(fz.left, "freeze")}</span>` : ""}</div></div><div class="flamebox">${at("flame", 58)}</div></div>
    ${strip}<div class="week">${weekDots(me())}</div>
    <div class="row foot">${max ? `<div class="restd"><div class="sub small">Rest days left${s.day === "n" && s.restLeft ? ' · <button class="hlink" data-a="rest">Rest today</button>' : s.day === "r" ? ' · <button class="hlink" data-a="unrest">Undo</button>' : ""}</div><div class="row">${Array.from({ length: max }, (_, i) => `<i class="${i < max - s.restLeft ? "used" : ""}"></i>`).join("")}<b class="${s.restLeft ? "" : "out"}">${s.restLeft}/${max}</b></div></div>` : ""}
      ${next && has("badges") ? `<div class="sp nextb">${badgeSvg(next[0], 28)}<div class="sp"><div class="small"><b>${plural(next[1].streak - s.current, "day")}</b> to ${next[1].t}</div><div class="prog"><i style="width:${((s.current - prev) / (next[1].streak - prev)) * 100}%;background:var(--acc)"></i></div></div></div>` : ""}</div>
    ${has("freeze") ? `<div class="sub small fznote">${SNOW(14)} <span>Next freeze in ${plural(fz.next, "session")} · you earn 1 every ${S.cfg.freezeEvery}${!s.risk && s.day === "n" && s.current > 0 && fz.left ? ' · <button class="hlink" data-a="freeze">Freeze today</button>' : ""}</span></div>` : ""}
    ${canSave() ? '<button class="btn ghost sm fit" data-a="newSave">Missed a day? Ask for a streak save</button>' : ""}${s.current ? `<button class="hlink mid" data-a="shareStreak">Share your streak</button>` : ""}</div>`;
  return met ? `<div class="metal" style="background:linear-gradient(135deg,${met[1]},${met[2]} 40%,${met[3]} 70%,${met[1]})"><div class="card">${inner}</div><span class="metaltag" style="background:linear-gradient(160deg,${met[1]},${met[2]} 55%,${met[3]});color:${pos === 2 ? "#3c444c" : pos === 1 ? "#5A3A00" : "#fff"}">${met[0]} · #${pos}</span></div>` : `<div class="card">${inner}</div>`;
}
A.rest = (v, b) => act(b, () => api("rest", { body: { on: true } }), "Rest day taken", "Your streak is safe today. Enjoy the rest.");
A.unrest = (v, b) => act(b, () => api("rest", { body: { on: false } }));
A.freeze = async (v, b) => { if (await ask({ title: "Freeze today?", body: `Today is covered without training. You have ${plural(freezeOf(me()).left, "freeze")}.`, ok: "Use a freeze" })) act(b, () => api("freeze", { body: {} }), "Streak frozen", "Today is covered. Your streak is safe."); };
A.shareStreak = (v, b) => shareStreak(b);
A.newSave = () => {
  const ds = saveDays(); let d = ds[0]; if (!d) return;
  form({ title: "Streak save", intro: "Forgot to post, or couldn't? Ask the group to save one missed day from the last 3 days. You get one a month, and it needs a majority yes within 48 hours.", ok: "Ask the group", done: ["Sent", "Voting closes in 48 hours."], body: `<div id="sd">${chips(ds.map((x) => [x, dayLabel(x)]), d)}</div>${field("sr", "What happened? (they'll see it)", 'maxlength="200"')}`,
    setup: (el) => pick(el, "#sd .chip", (k) => { d = k; }), send: (el) => api("holidays", { body: { kind: "save", from: d, to: d, reason: val(el, "sr") } }) });
};
// Stats, PBs and old stories come from the server the first time you look, then stay on screen.
const extra = new Map();
function extras(u) {
  const key = u + "/" + S.today; if (!extra.has(key)) { extra.set(key, {}); const set = (o) => { Object.assign(extra.get(key), o); if (S) render(); };
    api("profile/" + encodeURIComponent(u)).then((p) => set({ p })).catch(() => extra.delete(key)); if (u === me() && has("stories")) api("story/" + encodeURIComponent(u)).then((s) => set({ runs: s.runs })).catch(() => {}); }
  return extra.get(key) || {};
}
const facts = (l) => `<div class="card stats">${l.map(([n, t]) => `<div><b>${n}</b><span>${t}</span></div>`).join("")}</div>`;
function heat(u) {
  const { workouts, holidays } = coveredDays(S.days[u] || {}, offOf(u)), end = addDays(weekStart(S.today), 6); let c = "";
  for (let d = addDays(weekStart(S.today), -175); d <= end; d = addDays(d, 1)) c += `<i class="${workouts.has(d) ? "g" : holidays.has(d) ? "h" : ""} ${d > S.today ? "f" : ""}"></i>`;
  return `<div class="card"><b>Last 6 months</b><div class="heat" role="img" aria-label="${plural([...workouts].filter((d) => d >= addDays(S.today, -182)).length, "session")} in the last 6 months">${c}</div></div>`;
}
function calendar(u) {
  const m = S.today.slice(0, 7), off = offOf(u), { workouts, holidays } = coveredDays(S.days[u] || {}, off), n = +monthEndOf(S.today).slice(8), lead = (new Date(m + "-01T12:00:00Z").getUTCDay() + 6) % 7, run = runsOf(u), n3 = { g: 0, r: 0, h: 0 };
  const cells = Array.from({ length: n }, (_, i) => { const d = `${m}-${String(i + 1).padStart(2, "0")}`; let c = d > S.today ? "" : workouts.has(d) ? "g" : holidays.has(d) ? "h" : (d < S.today && run.some((r) => d >= r.from && d <= r.to)) || (d === S.today && status(u).day === "r") ? "r" : ""; if (c) n3[c]++; return `<i class="${c}" title="${dayLabel(d)}"></i>`; });
  return `<div class="card"><b>${fmt(S.today, { month: "long" })}</b><div class="cal">${["M", "T", "W", "T", "F", "S", "S"].map((d) => `<span>${d}</span>`).join("")}${"<span></span>".repeat(lead)}${cells.join("")}</div><div class="legend"><span><i style="background:#22A65A"></i>Trained</span><span><i style="background:var(--rest)"></i>Rest</span><span><i style="background:var(--off)"></i>Time off</span></div></div>${facts([[n3.g, "Gym days"], [n3.r, "Rest days"], [n3.h, "Time off"]])}`;
}
function record(u) {
  const x = extras(u), p = x.p, by = {}, days = S.days[u] || {}; for (const d of Object.keys(days)) if (days[d] > 0) by[d.slice(0, 7)] = (by[d.slice(0, 7)] || 0) + 1;
  const best = Object.entries(by).sort((a, b) => b[1] - a[1])[0], fav = p && Object.entries(p.types).sort((a, b) => b[1] - a[1])[0];
  return `<h2>Record</h2>${facts([[totalOf(u), "Sessions"], [best ? best[1] : 0, best ? "Best month, " + fmt(best[0] + "-15", { month: "short" }) : "Best month"], [p ? p.sessions : "…", "Plans attended"]])}
    <div class="card row"><span class="sp">Favourite workout</span><b>${p ? (fav ? esc(fav[0]) : "Not enough posts yet") : "…"}</b></div>
    ${p && p.pbs.length ? `<h2>Personal bests</h2><div class="card flush">${p.pbs.map((b) => `<div class="srow"><span class="sp">🏆 <b>${esc(pbText(b.pb))}</b></span><span class="sub small">${dayLabel(b.date)}</span></div>`).join("")}</div>` : ""}`;
}
function photoGrid(u) { const ps = allWorkouts().filter((w) => w.user === u).sort((a, b) => b.created - a.created); return ps.length ? `<div class="grid">${ps.map((w) => photoBox(w, "", "openPost", true)).join("")}</div>` : ""; }
VIEWS.me = () => {
  const x = extras(me()), grid = photoGrid(me());
  return `<h1 class="vh">You</h1><div class="row mehead">${`<button data-a="go" data-v="edit" aria-label="Edit profile">${av(me(), "bigav", 76)}</button>`}<div class="sp"><div class="mename">${esc(S.me.name)}</div><div class="sub">@${esc(me())} · ${esc(group())}</div>
    ${has("badges") ? `<div class="tbadges">${BADGE_GROUPS.map(([c]) => badgesOf(me()).filter((b) => b.c === c && b.earned).pop()).filter(Boolean).map((b) => `<span class="tb" title="${b.t}">${badgeSvg(b.id, 30)}</span>`).join("")}</div>` : ""}${S.me.bio ? `<div class="small bio">${esc(S.me.bio)}</div>` : ""}</div>
    <div class="row mebtns"><button class="iconbtn" data-a="alerts" aria-label="Alerts">${I.bell}${waiting() ? '<i class="dot"></i>' : ""}</button><button class="iconbtn" data-a="menu" aria-label="Menu">${I.menu}</button></div></div>
  ${streakCard()}${has("badges") ? badgePanel(me()) : ""}
  <h2>Your posts</h2>${grid || `<div class="card quiet"><p class="sub">No posts in the last 2 months. Post today's session to keep your streak.</p><button class="btn" data-a="page" data-v="camera">Post a gym photo</button></div>`}
  ${has("stories") && x.runs && x.runs.length ? `<h2>Your streak stories</h2><p class="sub small">Once a streak ends, only you can see its story.</p><div class="card flush">${x.runs.map((r) => `<button class="srow" data-a="story" data-v="${esc(me())}|${r.from}">${I.flame}<span class="sp"><b>${plural(r.len, "day")}</b> <span class="sub small">${dayLabel(r.from)} to ${r.live ? "now" : dayLabel(r.to)}</span></span>${r.live ? '<span class="tag">Live</span>' : chevron}</button>`).join("")}</div>` : ""}
  ${record(me())}${heat(me())}`;
};
const topbar = (title, right = '<span class="gap"></span>') => `<div class="top"><button class="iconbtn" data-a="back" aria-label="Back">${I.back}</button><h2>${title}</h2>${right}</div>`;
VIEWS.user = () => {
  const m = S.members.find((x) => x.username === who); if (!m) return `${topbar("Profile")}<div class="card quiet"><p class="sub">They're not in the group any more.</p></div>`;
  const u = who, own = u === me(), s = status(u), pos = ranked(BOARDS.now[1]).indexOf(u) + 1, wait = own ? [] : needsMyVote().filter(([, x]) => x.user === u), grid = photoGrid(u);
  return `${topbar(esc(m.name))}
  ${own ? `<div class="card row pvb">${at("user", 18)}<div class="sp small"><b>Preview.</b> This is what your friends see when they tap your name.</div></div>` : ""}
  <div class="hero">${av(u, "bigav", 84)}<div class="streak"><span class="big">${s.current}</span><span class="unit">${s.current === 1 ? "day" : "days"}</span></div><div class="sub small">@${esc(u)}</div>${m.bio ? `<div class="small bio">${esc(m.bio)}</div>` : ""}<div class="sub">#${pos} in ${esc(group())} · best ever ${s.best}</div>
    ${has("badges") ? `<div class="brow">${badgesOf(u).filter((b) => b.earned).map((b) => `<span title="${b.t}">${medal(b, true)}</span>`).join("")}</div>` : ""}</div>
  ${!own && s.risk ? `<div class="card row">${I.clock}<div class="sp"><b>Their streak ends at midnight</b><div class="sub small">${hoursLeft()}h left, no rest days</div></div></div>` : ""}${!own && s.day === "n" ? `<button class="btn acc" data-a="nudge" data-v="${esc(u)}">Nudge ${esc(m.name)}</button>` : ""}
  ${wait.length ? `<h2>Needs your vote</h2>${wait.map(([k, x]) => (k === "w" ? post(x) : timeOffCard(x))).join("")}` : ""}
  <div class="card"><b>This week</b><div class="week">${weekDots(u)}</div></div>${calendar(u)}
  <h2>Posts</h2>${grid || '<div class="card quiet"><p class="sub">No posts in the last 2 months.</p></div>'}${record(u)}${heat(u)}${has("badges") ? badgePanel(u) : ""}`;
};

/* ---------- time off ---------- */
let offKind = "";
VIEWS.timeoff = () => {
  const list = S.holidays.filter((h) => h.kind !== "freeze"), mine = list.filter((h) => h.user === me()), rest = list.filter((h) => h.user !== me()), n = others(me()), need = majority(n), max = Math.min(14, S.cfg.maxHoliday);
  return `${topbar("Time off")}${!has("timeoff") ? '<div class="card quiet"><p class="sub">Time off is switched off for this group.</p></div>' : `<form data-form="timeoff" novalidate><div class="sub lab">Reason</div><div class="chips">${["ill", "holiday", "injury", "other"].map((k) => `<button type="button" class="chip ${offKind === k ? "on" : ""}" data-a="offKind" data-v="${k}" aria-pressed="${offKind === k}">${OFF[k][0]}</button>`).join("")}</div>
    <div class="row two">${field("tf", "From", `type="date" min="${addDays(S.today, -7)}"`)}${field("tt", "To", `type="date" min="${addDays(S.today, -7)}"`)}</div>${field("tn", "Note to the group (optional)", 'maxlength="200"')}<p class="err" role="alert" id="terr"></p><button class="btn acc" type="submit">Send request</button>
    <p class="sub small ctr">Up to ${max} days. ${n ? `You need ${need} of the other ${n} to say yes within 48 hours.` : ""} Approved days protect your streak and don't use rest days.</p></form>`}
  ${mine.length ? `<h2>Yours</h2>${mine.map(timeOffCard).join("")}` : ""}${rest.length ? `<h2>Everyone else</h2>${rest.map(timeOffCard).join("")}` : ""}`;
};
A.offKind = (v) => { offKind = v; render(); };
FORMS.timeoff = async (f) => {
  const e = $("#terr"), b = $("button[type=submit]", f), from = $("#tf").value, to = $("#tt").value; e.textContent = "";
  if (!offKind || !from || !to || to < from) { e.textContent = "Pick a reason and a start and end date."; return; }
  b.disabled = true; try { const r = await api("holidays", { body: { kind: offKind, from, to, reason: $("#tn").value } }); f.reset(); offKind = ""; toast(r.holiday.status === "approved" ? "Time off approved" : "Sent to the group", r.holiday.status === "approved" ? "" : "Voting closes in 48 hours."); await load(); } catch (err) { e.textContent = err.message; } finally { b.disabled = false; }
};

VIEWS.rules = () => {
  const c = S.cfg, r = [["Streaks", `The number of days in a row you trained, took a rest day or had time off. A day with none of these takes it back to 0. Days run midnight to midnight, UK time. A streak always starts with a session.`],
    ["Rest days", `Up to ${c.restDays} a week, Monday to Sunday. They're used by themselves on days you don't post. Tap Rest today to let the group know early. They don't carry over.`],
    ["Posts", `Live camera photos only, no uploads. The date and time are stamped on. ${c.need ? `A post counts once ${plural(c.need, "friend")} ${c.need === 1 ? "says" : "say"} it looks real, and your streak is safe while you wait.` : "A post counts straight away."} One post counts per day. No signal? It's saved on your phone and posts itself, and counts for that day if it arrives by 3am.`],
    has("flag") && ["Flags", `Think a post isn't real? Flag it. It still counts until someone else checks it, and if nobody does within 24 hours it stands. You get ${c.flagsPerWeek} a week.`],
    has("freeze") && ["Freezes", `You earn one for every ${c.freezeEvery} sessions. Use it on a day you can't make it. If you train after all, you get it back.`],
    has("saves") && ["Streak saves", "Once a month, ask the group to save one missed day from the last 3 days. It needs a majority yes within 48 hours."],
    has("timeoff") && ["Time off", `For illness, a holiday or an injury, up to ${Math.min(14, c.maxHoliday)} days. It needs a majority yes within 48 hours and doesn't use your rest days.`],
    has("tag") && ["Training together", "Tag who you trained with. Once they confirm, the post counts for them too."],
    has("group") && ["Group streak", "Days in a row that nobody has broken their streak. Someone new counts from their first post, so joining never resets it."],
    has("stories") && ["Stories", "Tap someone's face in the feed to see every photo from their current streak. When a streak ends, only its owner can still see it."],
    ["Warnings", "At 6pm and 10pm if your streak ends at midnight, and when you've used your last rest day. Turn each one off in Settings."]].filter(Boolean);
  return `${topbar("How streaks work")}<div class="card rules">${r.map(([t, d]) => `<h3>${t}</h3><p class="sub">${d}</p>`).join("")}</div>`;
};

/* ---------- edit profile and settings ---------- */
VIEWS.edit = () => `${topbar("Edit profile")}<div class="hero">${av(me(), "bigav", 96)}<div class="row ctr2"><button class="btn ghost sm" data-a="pickAvatar">${S.me.avatar ? "Change photo" : "Add a photo"}</button>${S.me.avatar ? '<button class="btn ghost sm" data-a="removeAvatar">Remove</button>' : ""}</div></div>
  <form class="card" data-form="profile" novalidate>${field("epn", "Display name", `maxlength="30" value="${esc(S.me.name)}"`)}<label class="field"><span>Bio</span><textarea id="epb" rows="2" maxlength="80" placeholder="e.g. Push day every Monday">${esc(S.me.bio || "")}</textarea></label><p class="sub small">Your username is @${esc(me())}. It can't be changed.</p><button class="btn acc" type="submit">Save changes</button></form>
  <h2>Change password</h2><form class="card" data-form="password" novalidate><input type="text" autocomplete="username" value="${esc(me())}" hidden>${field("pw0", "Current password", 'type="password" autocomplete="current-password"')}${field("pw1", "New password", 'type="password" autocomplete="new-password" placeholder="At least 8 characters"')}<button class="btn" type="submit">Update password</button></form>`;
FORMS.profile = (f) => act($("button", f), () => api("account", { body: { name: $("#epn").value, bio: $("#epb").value } }), "Profile saved");
FORMS.password = (f) => act($("button", f), async () => { await api("account", { body: { current: $("#pw0").value, next: $("#pw1").value } }); f.reset(); }, "Password updated", "Use it next time you log in.");
const picker = Object.assign(document.createElement("input"), { type: "file", accept: "image/*", hidden: true }); document.body.append(picker);
A.pickAvatar = () => { picker.value = ""; picker.click(); };
picker.onchange = async () => { const f = picker.files[0]; if (!f || !S) return; try { toast("Uploading…"); const r = await api("me/avatar", { body: { photo: await squarePhoto(f, 512) } }); S.me = { ...S.me, ...r.user }; toast("Photo updated"); await load(); } catch (e) { toast(e.message || "Couldn't use that photo"); } };
A.removeAvatar = async (v, b) => { if (await ask({ title: "Remove your profile photo?", ok: "Remove", danger: true })) act(b, () => api("me/avatar", { method: "DELETE" }), "Photo removed"); };
// Crops the middle of a picture to a square and shrinks it: profile photos, and the small version of each post.
async function squarePhoto(file, size) {
  const url = typeof file === "string" ? file : URL.createObjectURL(file);
  try {
    const img = await new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => no(new Error("Couldn't open that picture")); i.src = url; }), side = Math.min(img.naturalWidth, img.naturalHeight), c = document.createElement("canvas"); c.width = c.height = size;
    c.getContext("2d").drawImage(img, (img.naturalWidth - side) / 2, (img.naturalHeight - side) / 2, side, side, 0, 0, size, size); return c.toDataURL("image/jpeg", 0.8);
  } finally { if (url !== file) URL.revokeObjectURL(url); }
}
let flipped = null; // the switch that was just tapped, so it can squash as it moves
const sw2 = (a, v, l, d, on, cls) => toggle(a, v, l, d, on, cls).replace('class="tog', `class="tog${flipped === a + v ? " jt" : ""}`);
const flip = (k) => { flipped = k; setTimeout(() => { flipped = null; }, 500); };
VIEWS.settings = () => {
  const p = S.push.prefs, can = "serviceWorker" in navigator && "PushManager" in window, first = ios() && !standalone(), on = pushOn();
  const seg = (a, now, l) => `<div class="seg">${l.map(([k, t]) => `<button class="${now === k ? "on" : ""}" data-a="${a}" data-v="${k}" aria-pressed="${now === k}">${t}</button>`).join("")}</div>`;
  return `${topbar("Settings")}<h2>Notifications</h2><div class="card flush">${first ? `<button class="srow" data-a="install"><span class="sp">Add to your Home Screen first<div class="sub small">iPhones only allow notifications from there</div></span>${chevron}</button>` : !can ? '<p class="sub">This browser can\'t show notifications.</p>' : sw2("push", "", "Notifications on this phone", "Posts to check, plans and the alerts below", on) + NOTIFS.map(([k, l, d]) => sw2("pref", k, l, d, p[k], on ? "" : "dim")).join("")}</div>
  <h2>Appearance</h2>${seg("theme", getTheme(), [["system", "Match phone"], ["light", "Light"], ["dark", "Dark"]])}<h2>Weights</h2>${seg("units", units(), [["kg", "Kilos (kg)"], ["lb", "Pounds (lb)"]])}<p class="sub small">PBs from everyone show in your choice.</p>
  ${isMod() ? `<h2>Group</h2><button class="card row wide" data-a="go" data-v="admin"><span class="dic">${I.shield}</span><span class="sp"><b>Admin</b><span class="sub small blk2">Members, invites, rules and features</span></span>${chevron}</button>` : `<p class="sub small ctr">${esc((S.members.find((m) => m.role === "admin") || {}).name || "Someone else")} runs this group. Ask them to change the rules or reset a password.</p>`}
  <button class="btn ghost" data-a="logout">Log out</button>`;
};
A.theme = (v) => { try { localStorage.setItem("ss_theme", v); } catch { /* blocked */ } applyTheme(v); render(); };
A.units = (v) => { S.me.units = v; render(); act(null, () => api("account", { body: { units: v } })); };
A.pref = (v) => { flip("pref" + v); S.push.prefs[v] = !S.push.prefs[v]; edits++; render(); act(null, () => api("push", { body: { prefs: { [v]: S.push.prefs[v] } } })); };
A.push = () => { flip("push"); togglePush(pushOn()); };
const b64 = (s) => { const p = "=".repeat((4 - (s.length % 4)) % 4), r = atob((s + p).replace(/-/g, "+").replace(/_/g, "/")); return Uint8Array.from(r, (c) => c.charCodeAt(0)); };
async function togglePush(on) {
  try {
    if (!("serviceWorker" in navigator) || !("PushManager" in window)) return toast("This browser can't show notifications");
    const reg = await navigator.serviceWorker.ready;
    if (on) { const sub = await reg.pushManager.getSubscription(); if (sub) { await api("push", { body: { remove: sub.endpoint } }); await sub.unsubscribe(); } store.del("push"); toast("Notifications off"); }
    else {
      if ((await Notification.requestPermission()) !== "granted") return toast("Notifications are blocked", "Allow them in your phone's settings.");
      const { key } = await api("push"), sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64(key) });
      await api("push", { body: { sub: sub.toJSON() } }); store.set("push", 1); toast("Notifications on");
    }
    await load();
  } catch (e) { toast(e.message || "Couldn't change notifications"); }
}
A.logout = async () => {
  if (queue.length && !await ask({ title: "Log out with a post waiting?", body: "It stays on this phone and sends when you log back in.", ok: "Log out" })) return;
  try { await api("logout", { body: {} }); } catch (e) { return toast(e.message); } history.replaceState(null, "", "#camera"); signedOut();
};

/* ---------- admin ---------- */
let adminUsers = null, invites = null, openMember = null, codes = {};
const joinLink = (t) => `${location.origin}/#join/${t}`;
const adminLoad = () => { if (!adminUsers) { adminUsers = []; api("admin/users").then((d) => { adminUsers = d.users; render(); }).catch((e) => toast(e.message)); } if (!invites) { invites = []; api("admin/invites").then((d) => { invites = d.invites; render(); }).catch(() => {}); } };
const stepper = (k, l, d, lo, hi) => `<div class="srow"><span class="sp">${l}${d ? `<div class="sub small">${d}</div>` : ""}</span><div class="row stps"><button class="stp" data-a="rule" data-v="${k}|-1" ${S.cfg[k] <= lo ? "disabled" : ""} aria-label="${l}: fewer">−</button><b>${S.cfg[k]}</b><button class="stp" data-a="rule" data-v="${k}|1" ${S.cfg[k] >= hi ? "disabled" : ""} aria-label="${l}: more">+</button></div></div>`;
VIEWS.admin = () => {
  adminLoad(); const full = isAdmin(), hold = (a, u, icon, t, red) => `<button class="admbtn hold ${red ? "red" : ""}" data-hold="${a}" data-v="${esc(u)}"><i class="hfill"></i><span>${icon} Hold to ${t}</span></button>`;
  const row = (m) => { const u = m.username, own = u === me(), open = openMember === u && !own, nm = esc(m.name); return `<div data-key="u-${esc(u)}"><button class="lrow admrow ${open ? "open" : ""}" ${own ? "disabled" : `data-a="openMember" data-v="${esc(u)}" aria-expanded="${open}"`}>${av(u)}<span class="sp"><b>${nm}${own ? " (you)" : ""}</b><span class="sub small">@${esc(u)} · ${m.lastSeen ? "seen " + ago(m.lastSeen) : "never logged in"}</span></span>${m.disabled ? '<span class="tag no">Off</span>' : m.role === "admin" ? '<span class="tag ok">Admin</span>' : m.role === "co" ? '<span class="tag">Co-admin</span>' : ""}${own ? "" : '<span class="chev" aria-hidden="true">▾</span>'}</button>
    ${open ? `<div class="admacts">${codes[u] ? `<div class="admcode"><div class="sub small">One-time code for ${nm}</div><b>${codes[u]}</b><div class="sub small">Send it to them. On the log-in screen they tap “I have a reset code” and choose a new password. Works once, for 24 hours.</div></div>` : ""}
      ${full || m.role === "member" ? `<button class="admbtn" data-a="resetCode" data-v="${esc(u)}">${I.clock} Reset password</button>` : ""}
      ${full ? `${m.role === "admin" ? "" : `<button class="admbtn" data-a="setRole" data-v="${esc(u)}|${m.role === "co" ? "member" : "co"}">${I.shield} ${m.role === "co" ? "Remove co-admin" : "Make co-admin"}</button>`}<button class="admbtn" data-a="setRole" data-v="${esc(u)}|${m.role === "admin" ? "member" : "admin"}">${I.shield} ${m.role === "admin" ? "Remove admin" : "Make a second admin"}</button>
      <button class="admbtn" data-a="disable" data-v="${esc(u)}|${m.disabled ? 0 : 1}">${ic("log-out")} ${m.disabled ? "Turn login back on" : "Turn login off"}</button>${m.disabled ? "" : hold("handOver", u, I.user, `make ${nm} the admin instead of you`)}` : ""}${full || m.role === "member" ? hold("kick", u, I.x, `remove ${nm}`, true) : ""}</div>` : ""}</div>`; };
  return `${topbar("Admin")}<div class="row head first"><h2 class="sp">Members</h2><span class="sub small">${adminUsers.length || ""}</span></div><div class="card flush">${adminUsers.map(row).join("") || '<p class="sub">Loading…</p>'}</div><p class="sub small">${full ? "Tap someone to reset their password, make them a co-admin, hand over admin or remove them." : "As a co-admin you can invite people, reset passwords and remove members."}</p>
  <h2>Invite</h2>${invites.map((i) => `<div class="card"><div class="sub small">Invite link · used ${i.used || 0} times · works until ${new Date(i.exp).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}</div><b class="wrapit">${esc(joinLink(i.token).replace(/^https?:\/\//, ""))}</b><div class="row pair"><button class="btn sm" data-a="copyInvite" data-v="${esc(i.token)}">Copy link</button><button class="btn ghost sm" data-a="sendInvite" data-v="${esc(i.token)}">Send it</button></div><button class="hlink" data-a="killInvite" data-v="${esc(i.token)}">Turn this link off</button></div>`).join("")}<button class="btn ${invites.length ? "ghost" : "acc"}" data-a="newInvite">Make ${invites.length ? "another" : "an invite"} link</button>
  ${full ? `<details class="card addm" data-key="addm"><summary>Add someone by hand</summary><form data-form="addUser" novalidate>${field("au", "Username", 'autocapitalize="none" autocomplete="off" spellcheck="false"')}${field("an", "Display name", 'autocomplete="off"')}${field("ap", "Password (8 or more characters)", 'autocomplete="off"')}<button class="btn" type="submit">Add them</button></form></details>
  <h2>Rules</h2><div class="card flush">${stepper("need", "Friends to approve a post", S.cfg.need ? "Before it counts" : "Posts count straight away; friends can flag them", 0, 10)}${stepper("restDays", "Rest days a week", "", 0, 6)}${stepper("maxHoliday", "Longest time off", "Days", 1, 14)}${stepper("freezeEvery", "Earn a freeze every", "Sessions", 3, 60)}${stepper("flagsPerWeek", "Flags per person", "Each week", 1, 10)}<div class="srow"><span class="sp">Unchecked flags are dropped after</span><b>24h</b></div></div>
  <form class="card row groupf" data-form="groupName" novalidate>${field("cg", "Group name", `maxlength="30" value="${esc(S.cfg.groupName)}"`, "sp")}<button class="btn sm" type="submit">Save</button></form>
  <h2>Features</h2><div class="card flush">${FEATURES.map(([k, l]) => sw2("feature", k, l, "", has(k))).join("")}</div><p class="sub small">Changes apply to everyone in ${esc(group())}. Turning something off hides it, and nothing is deleted.</p>` : ""}`;
};
A.openMember = (v) => { openMember = openMember === v ? null : v; render(); };
const adminUser = (u, body, ...ok) => act(null, async () => { await api("admin/users/" + encodeURIComponent(u), { body }); adminUsers = null; }, ...ok);
A.resetCode = async (u) => { try { codes[u] = (await api(`admin/users/${encodeURIComponent(u)}/code`, { body: {} })).code; render(); toast("Reset code ready", `Send it to ${member(u).name}. It works once, for 24 hours.`); } catch (e) { toast(e.message); } };
A.setRole = async (v) => { const [u, role] = v.split("|"), n = member(u).name; if (role === "admin" && !await ask({ title: `Make ${n} an admin too?`, body: "They'll be able to change everything, including removing you as admin.", ok: "Make admin" })) return; adminUser(u, { role }, role === "co" ? "Co-admin added" : role === "admin" ? "Admin added" : "Changed", role === "co" ? `${n} can now invite, reset passwords and remove members.` : ""); };
A.disable = (v) => { const [u, off] = v.split("|"); adminUser(u, { disabled: off === "1" }, off === "1" ? "Login turned off" : "Login turned on"); };
A.kick = (u) => { openMember = null; const n = member(u).name; act(null, async () => { await api("admin/users/" + encodeURIComponent(u), { method: "DELETE" }); adminUsers = null; }, "Member removed", `${n}'s old posts stay, but they're out of the rankings.`); };
A.handOver = (u) => { const n = member(u).name; act(null, async () => { await api(`admin/users/${encodeURIComponent(u)}/handover`, { body: {} }); adminUsers = null; openMember = null; go("me"); }, "Admin handed over", `${n} runs the group now.`); };
A.newInvite = async (v, b) => { b.disabled = true; try { const r = await api("admin/invites", { body: {} }); invites = [r.invite, ...(invites || [])]; if (tab !== "admin") go("admin"); else render(); toast("Invite link ready", "It works for 7 days."); } catch (e) { toast(e.message); } finally { b.disabled = false; } };
A.copyInvite = async (v) => { try { await navigator.clipboard.writeText(joinLink(v)); toast("Copied", "Paste it into your group chat."); } catch { toast("Couldn't copy", "Press and hold the link to copy it."); } };
A.sendInvite = (v) => { const text = `Join ${group()} on Let’s Gym`; if (navigator.share) navigator.share({ text, url: joinLink(v) }).catch(() => {}); else open("https://wa.me/?text=" + encodeURIComponent(`${text}: ${joinLink(v)}`), "_blank", "noopener"); };
A.killInvite = (v, b) => act(b, async () => { await api("admin/invites/" + v, { method: "DELETE" }); invites = null; }, "Link turned off");
FORMS.addUser = (f) => act($("button", f), async () => { await api("admin/users", { body: { username: $("#au").value, name: $("#an").value, password: $("#ap").value } }); adminUsers = null; f.reset(); }, "Added", "Send them their username and password.");
FORMS.groupName = (f) => act($("button", f), () => api("admin/settings", { body: { groupName: $("#cg").value } }), "Saved");
// the numbers move as you tap, and are saved once you stop
let ruleTimer = null;
A.rule = (v) => { const [k, d] = v.split("|"); S.cfg[k] = +S.cfg[k] + +d; edits++; changed(); render(); clearTimeout(ruleTimer); ruleTimer = setTimeout(() => act(null, () => api("admin/settings", { body: Object.fromEntries(["need", "restDays", "maxHoliday", "freezeEvery", "flagsPerWeek"].map((x) => [x, S.cfg[x]])) }), "Rules saved"), 900); };
A.feature = (v) => { flip("feature" + v); const off = S.cfg.off || []; S.cfg.off = has(v) ? [...off, v] : off.filter((x) => x !== v); edits++; changed(); render(); const l = FEATURES.find(([k]) => k === v)[1]; act(null, () => api("admin/settings", { body: { off: S.cfg.off } }), has(v) ? "Turned on" : "Turned off", `${l} ${has(v) ? "is back" : "is hidden"} for everyone.`); };

/* ---------- camera: live photos only ---------- */
const cam = { on: false, front: store.get("facing", "environment") === "user", dual: !!store.get("dual"), step: 1, first: null, err: "", stream: null };
let draft = null; // a photo that's been taken but not posted yet
VIEWS.camera = () => {
  const s = status(me()), dual = has("dual"), two = cam.step === 2;
  return `<h1 class="vh">Camera</h1><div class="vf ${cam.on ? "live" : ""} ${cam.front ? "mirror" : ""}"><video playsinline autoplay muted></video><div class="vfframe"><span class="vfgrid"></span>${cam.first ? `<span class="inset"><img src="${cam.first.photo}" alt="Your first photo"></span>` : ""}</div>
    ${cam.on ? (two ? `<span class="vftip">${cam.front ? "Now a selfie" : "Now your gym shot"}</span>` : "") : `<button class="vfhint" data-a="shoot">${at("cam", 40)}<br>${cam.err ? esc(cam.err) : "Tap to open the camera"}<br><small>${cam.err ? "Tap to try again" : dual && cam.dual ? "Dual is on: gym shot plus a selfie" : dual ? "Turn on Dual to add a selfie" : "Live photos only"}</small></button>`}</div>
  <div class="cambot"><div class="shutrow">${dual ? `<button class="flip dual ${cam.dual ? "on" : ""}" data-a="dual" aria-pressed="${cam.dual}" aria-label="Dual photo: gym shot plus selfie">${I.dual}<small>Dual</small></button>` : '<span class="flipgap"></span>'}<button class="shutter" data-a="shoot" aria-label="${cam.on ? "Take photo" : "Open the camera"}"><i></i></button><button class="flip" data-a="flip" aria-label="Switch camera">${I.flip}</button></div>
    <div class="camweek glass slim"><span class="cwn">${at("flame", 18)}<b>${s.current}</b></span><div class="week">${weekDots(me())}</div>${s.day === "n" && S.cfg.restDays ? `<button class="cwrest ${s.restLeft ? "" : "none"}" data-a="${s.restLeft ? "rest" : "noRest"}" aria-label="Take a rest day, ${s.restLeft} left">${I.moon}Rest</button>` : s.day === "r" ? `<button class="cwrest on" data-a="unrest">${I.moon}Undo</button>` : `<span class="cws">${{ g: "Done", p: "Waiting", q: "Flagged", f: "Frozen", h: "Off", n: hoursLeft() + "h left" }[s.day]}</span>`}</div></div>`;
};
A.noRest = () => toast("No rest days left", has("freeze") && freezeOf(me()).left ? "Post a gym photo, or use a freeze on your profile." : "Post a gym photo to keep your streak.");
A.dual = () => { cam.dual = !cam.dual; store.set("dual", cam.dual); if (!cam.dual && cam.step === 2) { cam.step = 1; cam.first = null; } render(); toast(cam.dual ? "Dual on" : "Dual off", cam.dual ? "You'll take a gym shot, then a selfie." : "Just one photo per post."); };
A.flip = () => { cam.front = !cam.front; if (cam.step === 1) store.set("facing", cam.front ? "user" : "environment"); render(); if (cam.on) startCamera(); };
let camNo = 0;
async function startCamera() {
  const no = ++camNo; cam.err = ""; if (cam.stream) cam.stream.getTracks().forEach((t) => t.stop()); cam.stream = null;
  const fail = (t) => { cam.on = false; cam.err = t; if (S && tab === "camera") render(); };
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) return fail("This browser can't open the camera. Use Safari or Chrome.");
  try {
    const s = await navigator.mediaDevices.getUserMedia({ video: { facingMode: cam.front ? "user" : "environment", width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false });
    if (no !== camNo || tab !== "camera" || !S) return s.getTracks().forEach((t) => t.stop()); // moved on while it was starting
    cam.stream = s; cam.on = true; store.set("camok", 1); render(); const v = $(".vf video"); v.srcObject = s; v.play().catch(() => {});
  } catch (e) { if (no !== camNo) return; if (e.name === "NotAllowedError") store.del("camok"); fail(e.name === "NotAllowedError" ? "Camera access is off. Allow it in your phone's settings." : "Couldn't start the camera. Is another app using it?"); }
}
function stopCamera() { camNo++; if (cam.stream) cam.stream.getTracks().forEach((t) => t.stop()); cam.stream = null; if (cam.on) { cam.on = false; if (S && tab === "camera") render(); } }
A.shoot = async () => {
  if (!cam.on) return startCamera(); const v = $(".vf video"); if (!v.videoWidth) return;
  const takenAt = Date.now(), W = 1080, H = 1350, c = document.createElement("canvas"); c.width = W; c.height = H; const g = c.getContext("2d");
  // take exactly what's inside the frame on screen
  const b = v.getBoundingClientRect(), f = $(".vfframe").getBoundingClientRect(), k = Math.max(b.width / v.videoWidth, b.height / v.videoHeight), ox = (v.videoWidth - b.width / k) / 2, oy = (v.videoHeight - b.height / k) / 2;
  g.save(); if (cam.front) { g.translate(W, 0); g.scale(-1, 1); }
  g.drawImage(v, ox + (f.left - b.left) / k, oy + (f.top - b.top) / k, f.width / k, f.height / k, 0, 0, W, H); g.restore(); buzz(20);
  if (cam.step === 2 && cam.first) { // the second photo of a dual post sits small in the corner
    const s = document.createElement("canvas"); s.width = 540; s.height = 720; s.getContext("2d").drawImage(c, 33.75, 0, 1012.5, 1350, 0, 0, 540, 720); draft = { ...cam.first, photo2: s.toDataURL("image/jpeg", 0.8) }; cam.front = store.get("facing", "environment") === "user"; cam.step = 1; cam.first = null; return go("post");
  }
  await stamp(g, W, H, takenAt); const shot = { photo: c.toDataURL("image/jpeg", 0.82), takenAt, tags: [], type: "", other: false, pb: false };
  if (has("dual") && cam.dual) { cam.first = shot; cam.step = 2; cam.front = !cam.front; render(); startCamera(); } else { draft = shot; go("post"); }
};
// The date and time go onto the photo itself, so they can't be changed afterwards.
async function stamp(g, W, H, t) {
  try { await document.fonts.load('600 40px "Inter Tight"'); } catch { /* system font */ }
  const text = `${new Date(t).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "Europe/London" })} · ${clock(t)}`;
  g.font = '600 38px "Inter Tight", sans-serif'; const w = g.measureText(text).width + 48; g.fillStyle = "rgba(0,0,0,.55)"; g.beginPath(); g.roundRect(28, H - 94, w, 66, 24); g.fill(); g.fillStyle = "#fff"; g.textBaseline = "middle"; g.fillText(text, 52, H - 60);
}
VIEWS.post = () => {
  const d = draft; if (!d) return ""; const used = {}; for (const w of allWorkouts()) if (w.user === me()) used[w.activity] = (used[w.activity] || 0) + 1; // your own most-used types come first
  const types = [...TYPES.map(([n]) => n), ...ownActs()].sort((a, b) => (used[b] || 0) - (used[a] || 0)), mates = S.members.filter((m) => m.username !== me());
  return `${topbar("Preview").replace('data-a="back"', 'data-a="retake"').replace('aria-label="Back"', 'aria-label="Retake"')}
  <div class="photo prev"><img src="${d.photo}" alt="Your photo">${d.photo2 ? `<span class="inset"><img src="${d.photo2}" alt="Your selfie"></span>` : ""}</div>${d.photo2 ? '<button class="chip rmself" data-a="dropSelfie">Remove selfie</button>' : ""}
  <div class="sub lab">Workout (optional)</div><div class="chips types">${types.map((n) => `<button class="chip ${d.type === n && !d.other ? "on" : ""}" data-key="t-${esc(n)}" data-a="type" data-v="${esc(n)}" aria-pressed="${d.type === n && !d.other}">${esc(n)}</button>`).join("")}<button class="chip ${d.other ? "on" : ""}" data-key="t-other" data-a="typeOther" aria-pressed="${d.other}">Other</button></div>
  <div data-key="other" ${d.other ? "" : "hidden"}>${field("oth", "What did you do?", 'maxlength="30" placeholder="e.g. Padel"')}<button class="hlink" data-a="saveType">Save it for next time</button></div>
  ${has("tag") && mates.length ? `<div class="sub lab">Trained with anyone? Tag them</div><div class="chips">${mates.map((m) => { const on = d.tags.includes(m.username); return `<button class="chip tagc ${on ? "on" : ""}" data-a="tag" data-v="${esc(m.username)}" aria-pressed="${on}">${av(m.username, "mini2")} ${esc(m.name)}</button>`; }).join("")}</div>${d.tags.length ? '<div class="sub small">It counts for them too once they confirm they were there.</div>' : ""}` : ""}
  <button class="chip pbchip ${d.pb ? "on" : ""}" data-a="pb" aria-pressed="${d.pb}">🏆 New PB</button><div data-key="pbf" ${d.pb ? "" : "hidden"}>${field("pbt", "What was it?", `maxlength="60" placeholder="e.g. ${units() === "lb" ? "Squat 265lb" : "Squat 120kg"}, or 5k in 24:10"`)}</div>
  ${field("cap", "Caption (optional)", 'maxlength="280" placeholder="How did it go?"')}<p class="err" id="perr" role="alert"></p><button class="btn acc" data-a="publish">Post to ${esc(group())}</button><p class="note">${S.cfg.need ? "It counts once your friends say it looks real. Your streak is safe until then." : "It counts straight away."}</p>`;
};
A.retake = () => { draft = null; cam.step = 1; cam.first = null; go("camera"); };
A.dropSelfie = () => { delete draft.photo2; render(); };
A.type = (v) => { draft.type = draft.type === v && !draft.other ? "" : v; draft.other = false; render(); };
A.typeOther = () => { draft.other = !draft.other; render(); if (draft.other) $("#oth").focus(); };
A.saveType = async () => { const t = $("#oth").value.trim(); if (!t) return $("#oth").focus(); try { if (!known(t)) await saveAct(t); draft.type = [...TYPES.map(([n]) => n), ...ownActs()].find((x) => x.toLowerCase() === t.toLowerCase()) || t; draft.other = false; $("#oth").value = ""; render(); } catch (e) { toast(e.message); } };
A.tag = (v) => { draft.tags = draft.tags.includes(v) ? draft.tags.filter((x) => x !== v) : [...draft.tags, v]; render(); };
A.pb = () => { draft.pb = !draft.pb; render(); if (draft.pb) $("#pbt").focus(); };
A.publish = async (v, b) => {
  const d = draft, err = (t) => { $("#perr").textContent = t; }, activity = d.other ? $("#oth").value.trim() : d.type, pb = d.pb ? $("#pbt").value.trim() : "";
  if (d.other && !activity) return err("Type what you did, or pick one of the workouts."); if (d.pb && !pb) return err("Say what your PB was, or turn it off.");
  b.disabled = true;
  // saved on the phone first, then sent, so losing signal never loses the photo
  const q = { cid: newId(), user: me(), created: Date.now(), body: { activity, note: $("#cap").value, photo: d.photo, photo2: d.photo2, small: await squarePhoto(d.photo, 360).catch(() => undefined), date: new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/London" }).format(new Date(d.takenAt)), takenAt: d.takenAt, tags: d.tags, pb } };
  await outbox.put(q); queue.push(q); draft = null; changed(); location.replace("#feed"); flush();
};

/* ---------- sharing and celebrating ---------- */
async function doShare(btn, o, text) {
  if (btn) btn.disabled = true;
  try { if ((await shareImage(await drawCard({ group: group(), ...o }), text)) === "saved") toast("Picture saved"); } catch { toast("Couldn't make the picture"); } finally { if (btn) btn.disabled = false; }
}
// what the streak is on a post's day, counting the post itself even if it's still waiting for votes
const streakWith = (w) => (w.status === "denied" ? 0 : streak({ ...heldDays(w.user), [w.date]: 1 }, offOf(w.user), w.date, S.cfg.restDays).current);
const sharePost = (w, b) => { const n = streakWith(w); return doShare(b, { photo: `/api/photo/${w.photo}`, big: n || null, label: "day streak", title: w.pb ? `New PB: ${pbText(w.pb)}` : w.activity || "Workout", sub: fmt(w.date, { weekday: "long", day: "numeric", month: "long" }) }, `Day ${n} 🔥`); };
const shareStreak = (b) => { const s = status(me()), last = allWorkouts().find((w) => w.user === me() && w.status === "approved"); return doShare(b, { photo: last ? `/api/photo/${last.photo}` : null, big: s.current, label: "day streak", title: S.me.name, sub: `Best: ${s.best} days` }, `${s.current} days 🔥`); };
function posted(w) {
  const again = S.workouts.filter((x) => x.user === me() && x.date === w.date && x.status !== "denied").length > 1, ok = w.status === "approved", n = streakWith(w), need = needFor("w", me());
  if (again || topLayer()) return toast("Posted!", ok ? "It counts already." : "Waiting for a yes from the group.");
  overlay("donepage", "Posted", `<div class="donebox"><div class="tickring ${ok ? "ok" : ""}">${at("check", 40)}</div><h1>Posted!</h1><div class="streak"><span class="big">${n}</span><span class="unit">${n === 1 ? "day down. You're off" : "days in a row"}</span></div><p class="sub">${ok ? "It counts straight away." : `It counts once ${need === 1 ? "a friend says" : `${need} friends say`} it looks real. Your streak is safe until then.`}</p><div class="card"><div class="week">${weekDots(me())}</div></div><button class="btn" data-close>View in feed</button><button class="btn ghost" data-share>${ic("share")} Share</button></div>`, (v) => { $("[data-share]", v).onclick = (e) => sharePost(w, e.currentTarget); }, () => celebrate());
}
// A new badge since you last looked gets its own moment.
function celebrate() {
  const now = Object.fromEntries(Object.entries(S.badges[me()] || {}).map(([k, v]) => [k, v.n || 1])), seen = store.get("badges"); if (topLayer() || document.hidden) return; store.set("badges", now); if (!seen || !has("badges")) return;
  const k = Object.keys(now).filter((x) => BADGES[x] && now[x] > (seen[x] || 0)).sort((a, b) => (BADGES[b].streak || BADGES[b].total || 0) - (BADGES[a].streak || BADGES[a].total || 0))[0]; if (!k) return;
  const b = BADGES[k]; buzz(40);
  overlay("unl", "Badge unlocked", `${confetti(36)}<div class="unlbox"><div class="rays"></div><div class="bigb">${badgeSvg(k, 150)}</div><div class="over">Badge unlocked</div><h1>${b.t}</h1><p>${b.d}</p><button class="btn acc" data-close>Let's go</button><button class="btn glass" data-share>${ic("share")} Share</button></div>`, (v) => { $("[data-share]", v).onclick = (e) => doShare(e.currentTarget, { emoji: b.e, title: b.t, sub: `${S.me.name} · ${b.d}` }, b.t); });
}

/* ---------- welcome, joining and logging in ---------- */
let authTab = "log", invite = null, authMsg = "";
const LOGO = '<img class="wlogo" src="/icons/logo.svg" alt="" width="112" height="112">';
function renderWelcome(msg = authMsg) {
  authMsg = ""; const d = $("#dock"); if (d) d.hidden = true; shownTab = null; render.last = null;
  const join = authTab === "new", reset = authTab === "code", inv = invite;
  morph(app, `<div class="scr nonav welcome" data-key="welcome"><div class="whead">${LOGO}<h1>Let’s Gym</h1>${inv ? `<div class="invpill"><span class="av" style="background:var(--acc)">${esc(inv.by[0].toUpperCase())}</span><span><b>${esc(inv.by)}</b> invited you to <b>${esc(inv.group)}</b></span></div>` : '<p class="sub">Gym streaks with your mates. Post a photo every gym day and keep the streak alive.</p>'}</div>
    ${reset ? "" : `<div class="seg"><button class="${join ? "on" : ""}" data-a="authtab" data-v="new">Create account</button><button class="${join ? "" : "on"}" data-a="authtab" data-v="log">Log in</button></div>`}
    ${join && !inv ? `<form class="card" data-form="link" data-key="f-link" novalidate><b>Paste your invite link</b><p class="sub small">Whoever runs your group can send you one. It starts with ${esc(location.host)}.</p>${field("jl", "Invite link", 'autocapitalize="none" autocomplete="off" spellcheck="false"')}<p class="err" role="alert">${esc(msg)}</p><button class="btn acc" type="submit">Next</button></form>`
    : `<form class="card" data-form="${join ? "join" : reset ? "reset" : "login"}" data-key="f-${authTab}" novalidate>${reset ? '<b>Choose a new password</b><p class="sub small">Use the one-time code your admin sent you.</p>' : ""}${join ? field("jn", "Your name", 'maxlength="30" autocomplete="given-name"') : ""}${field("un", "Username", 'autocomplete="username" autocapitalize="none" spellcheck="false" maxlength="32"')}${reset ? field("rc", "Reset code", 'autocapitalize="characters" autocomplete="one-time-code" spellcheck="false" placeholder="ABCD-2345"') : ""}${field("pw", join ? "Make a password" : reset ? "New password" : "Password", `type="password" autocomplete="${join || reset ? "new" : "current"}-password" ${join || reset ? 'placeholder="At least 8 characters"' : ""}`)}
      <p class="err" role="alert">${esc(msg)}</p><button class="btn acc" type="submit">${join ? `Join ${esc(inv.group)}` : reset ? "Save and log in" : "Log in"}</button>${join ? "" : `<button type="button" class="hlink mid" data-a="forgot">${reset ? "Back to log in" : "Forgot your password? I have a reset code"}</button>`}</form>`}</div>`);
}
A.authtab = (v) => { const p = $(".seg button.on"), was = [p && [p.offsetLeft, p.offsetTop, p.offsetWidth, p.offsetHeight]]; authTab = v; renderWelcome(); glide(was); };
A.forgot = () => { authTab = authTab === "code" ? "log" : "code"; renderWelcome(authTab === "code" ? "" : ""); };
async function enter(f, send, hello) {
  const b = $("button[type=submit]", f), e = $(".err", f); b.disabled = true; e.textContent = "";
  try { await send(); if (hello) store.set("badges", {}); if (!/^#(post|u)\//.test(location.hash) && !PAGES[location.hash.slice(1)]) history.replaceState(null, "", "#camera"); await start(); if (hello) toast(...hello()); } catch (err) { e.textContent = err.message; b.disabled = false; }
}
const uname = () => $("#un").value.trim().toLowerCase();
FORMS.login = (f) => enter(f, () => api("login", { body: { username: uname(), password: $("#pw").value } }));
FORMS.reset = (f) => enter(f, () => api("reset", { body: { username: uname(), code: $("#rc").value, password: $("#pw").value } }), null);
FORMS.join = (f) => enter(f, () => api("join", { body: { token: invite.token, name: $("#jn").value, username: uname(), password: $("#pw").value } }), () => [`You're in ${group()}`, "Post your first gym photo to start your streak."]);
FORMS.link = async (f) => { const m = /([A-Za-z0-9_-]{16,64})\/?$/.exec($("#jl").value.trim()); if (!m) { $(".err", f).textContent = "That doesn't look like an invite link. Paste the whole thing."; return; } await openInvite(m[1]); };
async function openInvite(token) { authTab = "new"; try { invite = { ...(await api("invite/" + token)), token }; renderWelcome(); } catch (e) { invite = null; renderWelcome(e.message); } }

/* ---------- start ---------- */
async function start() { await load(); queue = await outbox.all(me()); changed(); tab = "start"; route(); flush(); celebrate(); }
if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("/sw.js").catch(() => {});
  // tapping a notification while the app is open
  navigator.serviceWorker.addEventListener("message", (e) => { if (e.data && e.data.go) { if (location.hash === e.data.go) route(); else location.hash = e.data.go; refresh(); } if (e.data && e.data.refresh) refresh(); });
}
addEventListener("hashchange", () => { const j = !S && /^#join\/([\w-]{16,64})$/.exec(location.hash); if (j) openInvite(j[1]); });
(async () => {
  const join = /^#join\/([\w-]{16,64})$/.exec(location.hash), last = join ? null : store.get("state");
  // show what was on screen last time straight away, then refresh it
  if (last && last.me && last.members && last.cfg) { S = last; try { queue = await outbox.all(me()); tab = "start"; route(); } catch { S = null; store.del("state"); } }
  try { if (S) { await load(); flush(); celebrate(); } else await start(); } catch (e) { if (S) return; if (join) return openInvite(join[1]); renderWelcome(e instanceof Offline ? e.message : ""); }
})();
