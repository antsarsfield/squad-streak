// Let's Gym API: one Netlify Function that handles every /api/* request.
// Storage: Netlify Blobs (built in, nothing extra to sign up for).
// Required environment variables (Netlify > Site configuration > Environment variables):
//   SESSION_SECRET   long random string (32+ characters) used to sign login cookies
//   ADMIN_USERNAME   your admin username (created on your first login)
//   ADMIN_PASSWORD   your first admin password (change it in the app afterwards)
// Optional:
//   PUSH_CONTACT     email sent to push services with notifications
import crypto from "node:crypto";
import { getVapid, pushStore, validSub } from "../lib/push.mjs";
import {
  users, items, photos, settings, getCfg, DEFAULT_CFG, FEATURES, localDate, validDate, TIME, addDays, daysBetween,
  update, allUsers, activeMembers, pubMember, decide, setDayCount, allDayIndexes, rid, wKey, WID, ID, notify,
  decideTimeOff, votingClosed, localMinutes, localDateOf, index, PREFS, listAll, listItems,
} from "../lib/core.mjs";
import { allBadges, checkMilestones, groupStreakInfo, createEvent, syncCredit, checkGoals } from "../lib/social.mjs";
import { REACTIONS } from "../../public/badges.js";
import { runs, withPending, streak, freezes, flagOpen } from "../../public/streak.js";

const MAXAGE = 60 * 60 * 24 * 60; // 60 days, renewed while the app is in use
const UNAME = /^[a-z0-9_.-]{3,32}$/;
const COLORS = ["#ff5a1f", "#0f9d58", "#2563eb", "#c026d3", "#e11d48", "#0891b2", "#ca8a04", "#7c3aed", "#059669", "#db2777"];

const json = (body, status = 200, headers = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store", ...headers } });
const fail = (status, error) => json({ error }, status);
const secret = () => process.env.SESSION_SECRET || "";
const str = (v, max) => String(v ?? "").trim().slice(0, max);

/* ---------- passwords and sessions ---------- */
const hashPw = (pw, salt) => crypto.scryptSync(pw, salt, 64).toString("hex");
function newCreds(pw) { const salt = crypto.randomBytes(16).toString("hex"); return { salt, hash: hashPw(pw, salt) }; }
function checkPw(u, pw) {
  const a = Buffer.from(hashPw(pw, u.salt), "hex"), b = Buffer.from(u.hash, "hex");
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
function safeEq(a, b) {
  const x = crypto.createHash("sha256").update(String(a)).digest(), y = crypto.createHash("sha256").update(String(b)).digest();
  return crypto.timingSafeEqual(x, y);
}
function sign(payload) {
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  return body + "." + crypto.createHmac("sha256", secret()).update(body).digest("base64url");
}
function verify(tok) {
  if (!tok || !secret()) return null;
  const [body, mac] = tok.split(".");
  if (!body || !mac) return null;
  const exp = crypto.createHmac("sha256", secret()).update(body).digest("base64url");
  if (exp.length !== mac.length || !crypto.timingSafeEqual(Buffer.from(exp), Buffer.from(mac))) return null;
  try { const p = JSON.parse(Buffer.from(body, "base64url").toString()); return p.exp > Date.now() ? p : null; } catch { return null; }
}
function readCookie(req, name) {
  for (const part of (req.headers.get("cookie") || "").split(/;\s*/)) {
    const i = part.indexOf("=");
    if (i > 0 && part.slice(0, i) === name) return decodeURIComponent(part.slice(i + 1));
  }
  return null;
}
function sessionCookie(req, tok) {
  const secure = new URL(req.url).protocol === "https:" ? "; Secure" : "";
  return `ss_session=${tok || ""}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${tok ? MAXAGE : 0}${secure}`;
}
const issue = (u) => sign({ u: u.username, tv: u.tv, exp: Date.now() + MAXAGE * 1000 });
const getUser = async (name) => (name && UNAME.test(name) ? await users().get("u:" + name, { type: "json" }) : null);
// Changes one person's record without undoing anything saved at the same moment from another phone.
const patchUser = (name, fn) => update(users(), "u:" + name, (cur) => (cur ? fn(cur) : undefined));
// Creates someone, unless the username was taken a moment ago.
async function createUser(u) {
  const r = await users().setJSON("u:" + u.username, u, { onlyIfNew: true });
  if (r && r.modified === false) throw Object.assign(new Error("That username is taken"), { status: 400 });
}

async function auth(req) {
  const p = verify(readCookie(req, "ss_session"));
  if (!p) return null;
  const u = await getUser(p.u);
  if (!u || u.disabled || u.tv !== p.tv) return null;
  if (!u.lastSeen || Date.now() - u.lastSeen > 5 * 60e3) { u.lastSeen = Date.now(); await patchUser(u.username, (cur) => ({ ...cur, lastSeen: Date.now() })); }
  u.renew = p.exp - Date.now() < (MAXAGE - 7 * 86400) * 1000; // cookie is over a week old
  return u;
}
async function readBody(req, limit = 100_000) {
  const t = await req.text();
  if (t.length > limit) throw Object.assign(new Error("That's too large to upload"), { status: 413 });
  try { return t ? JSON.parse(t) : {}; } catch { throw Object.assign(new Error("Invalid JSON"), { status: 400 }); }
}
async function newColor() {
  const used = new Set((await allUsers()).map((u) => u.color));
  return COLORS.find((c) => !used.has(c)) || COLORS[Math.floor(Math.random() * COLORS.length)];
}

/* ---------- listing ---------- */
const listJSON = listItems;
const monthsBack = (today, n) => { const out = []; const d = new Date(today.slice(0, 7) + "-15T12:00:00Z"); for (let i = 0; i < n; i++) { out.push(d.toISOString().slice(0, 7)); d.setUTCMonth(d.getUTCMonth() - 1); } return out; };
async function workoutsFor(months) {
  const all = (await Promise.all(months.map((m) => listJSON(`w/${m}/`)))).flat();
  return all.sort((a, b) => b.created - a.created);
}

/* ---------- photos ---------- */
function parsePhoto(dataUrl) {
  const m = /^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/=]+)$/.exec(String(dataUrl || ""));
  if (!m) throw Object.assign(new Error("Add a photo as proof"), { status: 400 });
  const buf = Buffer.from(m[2], "base64");
  if (buf.length < 1000) throw Object.assign(new Error("That photo didn't come through. Try again."), { status: 400 });
  if (buf.length > 2_500_000) throw Object.assign(new Error("Photo is too large"), { status: 413 });
  return { buf, type: "image/" + m[1] };
}

/* ---------- a session as a calendar file ---------- */
function ics(e, cfg) {
  const t = (s) => String(s || "").replace(/\\/g, "\\\\").replace(/\r?\n/g, "\\n").replace(/([,;])/g, "\\$1");
  const d = e.date.replace(/-/g, ""), stamp = new Date().toISOString().replace(/[-:]|\.\d+/g, "");
  let when = `DTSTART;VALUE=DATE:${d}`;
  if (e.time) { // an hour long, in UK time
    const [h, mi] = e.time.split(":").map(Number), pad = (n) => String(n).padStart(2, "0");
    when = `DTSTART;TZID=${cfg.tz}:${d}T${pad(h)}${pad(mi)}00\r\nDURATION:PT1H`;
  }
  return ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Lets Gym//EN", "BEGIN:VEVENT", `UID:${e.id}@squad-streak`, `DTSTAMP:${stamp}`, when,
    `SUMMARY:${t(e.activity)}`, e.place && `LOCATION:${t(e.place)}`, e.note && `DESCRIPTION:${t(e.note)}`, "END:VEVENT", "END:VCALENDAR"].filter(Boolean).join("\r\n") + "\r\n";
}

/* ---------- voting on workouts and holidays ---------- */
async function castVote(kind, key, u, b, cfg, ctx) {
  const v = b.v === "up" || b.v === "down" ? b.v : null;
  const members = await activeMembers();
  let before = null, after = null, owner = null;
  const item = await update(items(), key, (cur) => {
    if (!cur) throw Object.assign(new Error("Not found"), { status: 404 });
    if (cur.user === u.username) throw Object.assign(new Error("You can't vote on your own"), { status: 400 });
    if (cur.removed || flagOpen(cur)) throw Object.assign(new Error("This post has been flagged, so it can't be voted on"), { status: 400 });
    if (kind === "h" && votingClosed(cur)) throw Object.assign(new Error("Voting on this has closed"), { status: 400 });
    before = cur.status; owner = cur.user;
    cur.votes = cur.votes || {};
    if (v) cur.votes[u.username] = { v, at: Date.now(), reason: v === "down" ? str(b.reason, 200) : "" };
    else delete cur.votes[u.username];
    const others = members.filter((m) => m.username !== cur.user).length;
    cur.status = kind === "h" ? decideTimeOff(cur, others) : decide(cur, others, cfg);
    after = cur.status;
    return cur;
  });
  if (kind === "w" && before !== after) {
    if (after === "approved") await setDayCount(item.user, item.date, +1);
    if (before === "approved") await setDayCount(item.user, item.date, -1);
  }
  if (before !== after && after === "approved") ctx.later(checkMilestones(item.user, ctx.later));
  if (kind === "w" && before !== after) await syncCredit(key, ctx.later);
  if (before !== after) ctx.later(checkGoals(ctx.later));
  if (before !== after && after !== "pending") {
    const label = kind === "w" ? `${item.activity} post` : `time off (${item.from} to ${item.to})`;
    ctx.later(notify([owner], {
      title: after === "approved" ? "Approved ✅" : "Not approved ❌",
      body: after === "approved" ? `Your ${label} was approved.` : `Your ${label} was turned down.`,
      url: kind === "w" ? "/#post/w/" + item.id : "/#timeoff", tag: "dec-" + item.id,
    }));
  }
  return item;
}

// After members change or settings change, re-check every pending item.
export async function closeExpiredTimeOff() {
  const members = await activeMembers();
  for (const h of await listJSON("h/")) {
    if (h.status !== "pending" || !votingClosed(h)) continue;
    const s = decideTimeOff(h, members.filter((m) => m.username !== h.user).length);
    if (s !== "pending") await update(items(), "h/" + h.id, (cur) => { if (!cur || cur.status !== "pending") return undefined; cur.status = s; cur.closed = true; return cur; });
  }
}
async function recheckPending(cfg, later) {
  const members = await activeMembers();
  const today = localDate(cfg.tz);
  const ws = await workoutsFor(monthsBack(today, 2));
  const hs = await listJSON("h/");
  for (const it of [...ws.map((x) => ["w", x]), ...hs.map((x) => ["h", x])]) {
    const [kind, x] = it;
    if (x.status !== "pending") continue;
    const others = members.filter((m) => m.username !== x.user).length;
    const s = kind === "h" ? decideTimeOff(x, others) : decide(x, others, cfg);
    if (s === "pending") continue;
    const key = kind === "w" ? wKey(x.id) : "h/" + x.id;
    await update(items(), key, (cur) => { if (!cur || cur.status !== "pending") return undefined; cur.status = s; return cur; });
    if (kind === "w" && s === "approved") await setDayCount(x.user, x.date, +1);
    if (kind === "w") await syncCredit(key, later);
    if (s === "approved") later(checkMilestones(x.user, later));
  }
}

/* ---------- router ---------- */
export default async (req, context) => {
  const pending = [];
  const ctx = { later: (p) => { p = Promise.resolve(p).catch((e) => console.error("background job failed", e)); if (context && typeof context.waitUntil === "function") context.waitUntil(p); else pending.push(p); } };
  try {
    const res = await route(req, ctx);
    while (pending.length) await Promise.allSettled(pending.splice(0));
    return res;
  } catch (e) {
    while (pending.length) await Promise.allSettled(pending.splice(0));
    if (e.status) return fail(e.status, e.message);
    if (e instanceof URIError) return fail(400, "Bad address");
    console.error(e);
    return fail(500, "Something went wrong");
  }
};

async function route(req, ctx) {
  const url = new URL(req.url);
  const parts = url.pathname.replace(/^\/api\/?/, "").split("/").filter(Boolean).map(decodeURIComponent);
  const m = req.method;
  if (m !== "GET" && req.headers.get("x-requested-with") !== "squad") return fail(403, "Missing request header");

  if (parts[0] === "login" && m === "POST") {
    if (secret().length < 16) return fail(500, "Server not set up: add SESSION_SECRET (16+ characters) in Netlify, then redeploy.");
    const b = await readBody(req);
    const name = str(b.username, 40).toLowerCase(), pw = String(b.password || "");
    let u = await getUser(name);
    const adminName = (process.env.ADMIN_USERNAME || "").trim().toLowerCase();
    if (!u && adminName && name === adminName && process.env.ADMIN_PASSWORD && safeEq(pw, process.env.ADMIN_PASSWORD)) {
      u = { username: name, name: name[0].toUpperCase() + name.slice(1), role: "admin", ...newCreds(pw), created: Date.now(), tv: 1, color: await newColor() };
      await createUser(u);
    }
    if (!u || u.disabled) { hashPw(pw, "timing-pad"); return fail(401, "Wrong username or password"); }
    if (u.lockUntil && u.lockUntil > Date.now()) return fail(429, "Too many attempts. Try again in 15 minutes.");
    if (!checkPw(u, pw)) {
      await patchUser(name, (cur) => {
        const fails = (cur.fails || 0) + 1;
        return fails >= 8 ? { ...cur, fails: 0, lockUntil: Date.now() + 15 * 60e3 } : { ...cur, fails };
      });
      return fail(401, "Wrong username or password");
    }
    await patchUser(name, (cur) => ({ ...cur, fails: 0, lockUntil: 0, lastSeen: Date.now() }));
    return json({ user: pubMember(u) }, 200, { "set-cookie": sessionCookie(req, issue(u)) });
  }
  // a one-time code from an admin: choose a new password without knowing the old one
  if (parts[0] === "reset" && m === "POST") {
    if (secret().length < 16) return fail(500, "Server not set up");
    const b = await readBody(req), name = str(b.username, 40).toLowerCase(), pw = String(b.password || "");
    if (pw.length < 8) return fail(400, "Password: at least 8 characters");
    const code = String(b.code || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
    let ok = false;
    // every try is counted, and a code stops working after 6 wrong ones, so it can't be guessed
    const nu = await getUser(name) && await patchUser(name, (cur) => {
      ok = false;
      const r = cur.reset;
      if (!r || cur.disabled || r.exp < Date.now() || r.tries >= 6) return undefined;
      if (!safeEq(hashPw(code, r.salt), r.hash)) return { ...cur, reset: { ...r, tries: r.tries + 1 } };
      ok = true;
      const next = { ...cur, ...newCreds(pw), tv: (cur.tv || 1) + 1, fails: 0, lockUntil: 0, lastSeen: Date.now() };
      delete next.reset; return next;
    });
    if (!ok) return fail(400, "That username and code don't match, or the code has expired. Ask your admin for a new one.");
    return json({ user: pubMember(nu) }, 200, { "set-cookie": sessionCookie(req, issue(nu)) });
  }
  if (parts[0] === "logout" && m === "POST") return json({ ok: true }, 200, { "set-cookie": sessionCookie(req, "") });

  /* ----- invite links (no login needed) ----- */
  if (parts[0] === "invite" && m === "GET" && /^[A-Za-z0-9_-]{16,64}$/.test(parts[1] || "")) {
    const inv = await index().get("inv/" + parts[1], { type: "json" });
    if (!inv || inv.exp < Date.now()) return fail(404, "This invite link has expired. Ask for a new one.");
    return json({ group: (await getCfg()).groupName, by: inv.byName });
  }
  if (parts[0] === "join" && m === "POST") {
    if (secret().length < 16) return fail(500, "Server not set up");
    const b = await readBody(req);
    const inv = /^[A-Za-z0-9_-]{16,64}$/.test(b.token || "") ? await index().get("inv/" + b.token, { type: "json" }) : null;
    if (!inv || inv.exp < Date.now()) return fail(404, "This invite link has expired. Ask for a new one.");
    const name = str(b.username, 40).toLowerCase(), pw = String(b.password || "");
    if (!UNAME.test(name)) return fail(400, "Username: 3–32 lowercase letters, numbers, dots, dashes or underscores");
    if (pw.length < 8) return fail(400, "Password: at least 8 characters");
    if (await getUser(name)) return fail(400, "That username is taken");
    if ((inv.used || 0) >= 30) return fail(400, "This invite link has been used too many times");
    const nu = { username: name, name: str(b.name, 30) || name, role: "member", ...newCreds(pw), created: Date.now(), tv: 1, color: await newColor(), invitedBy: inv.by };
    await createUser(nu);
    await update(index(), "inv/" + b.token, (cur) => (cur ? { ...cur, used: (cur.used || 0) + 1 } : undefined));
    ctx.later(notify([inv.by], { title: `${nu.name} joined the squad`, body: "They used your invite link.", url: "/#streaks", tag: "join-" + name }));
    return json({ user: pubMember(nu) }, 200, { "set-cookie": sessionCookie(req, issue(nu)) });
  }

  const u = await auth(req);
  if (!u) return fail(401, "Please log in");
  const cfg = await getCfg();
  const today = localDate(cfg.tz);
  const isAdmin = u.role === "admin", isMod = isAdmin || u.role === "co"; // co-admins can invite, reset passwords and remove members
  const has = (f) => !cfg.off.includes(f);

  if (parts[0] === "me" && m === "GET") return json({ user: pubMember(u) });
  // Profile photo: a small square picture each person chooses (from the camera or their photos)
  if (parts[0] === "me" && parts[1] === "avatar" && (m === "POST" || m === "DELETE")) {
    let v = null;
    if (m === "POST") {
      const b = await readBody(req, 1_200_000);
      const { buf, type } = parsePhoto(b.photo);
      if (buf.length > 800_000) return fail(413, "Photo is too large");
      await photos().set("av/" + u.username, buf, { metadata: { type } });
      v = rid();
    } else await photos().delete("av/" + u.username);
    const nu = await update(users(), "u:" + u.username, (cur) => (cur ? { ...cur, avatar: v } : undefined));
    return json({ user: pubMember(nu || u) });
  }
  if (parts[0] === "avatar" && m === "GET" && UNAME.test(parts[1] || "")) {
    const r = await photos().getWithMetadata("av/" + parts[1], { type: "arrayBuffer" });
    if (!r) return fail(404, "Not found");
    return new Response(r.data, { headers: { "content-type": (r.metadata && r.metadata.type) || "image/jpeg", "cache-control": "private, max-age=31536000, immutable" } });
  }
  // Each person's own list of activities (on top of the standard ones)
  if (parts[0] === "me" && parts[1] === "acts" && m === "POST") {
    const b = await readBody(req);
    const add = str(b.add, 30), remove = str(b.remove, 30);
    let acts = [], full = false;
    await update(users(), "u:" + u.username, (cur) => {
      if (!cur) return undefined;
      acts = (cur.acts || []).filter((x) => !remove || x.toLowerCase() !== remove.toLowerCase());
      if (add && !acts.some((x) => x.toLowerCase() === add.toLowerCase())) acts.push(add);
      if (acts.length > 20) { full = true; return undefined; }
      return { ...cur, acts };
    });
    if (full) return fail(400, "You can save up to 20 activities");
    return json({ acts });
  }

  /* ----- everything the app needs on load ----- */
  if (parts[0] === "state" && m === "GET") {
    await closeExpiredTimeOff();
    const [members, workouts, holidays, events, days, pushRec, badges, cards, challenges, series, goals, polls] = await Promise.all([
      activeMembers(), workoutsFor(monthsBack(today, 2)), listJSON("h/"), listJSON("e/"), allDayIndexes(),
      pushStore().get(u.username, { type: "json" }), allBadges(), listItems("m/"), listItems("c/"), listItems("s/"), listItems("g/"), listItems("p/"),
    ]);
    // posts still waiting for votes hold a streak until the squad decides
    const held = Object.fromEntries(members.map((x) => [x.username, withPending(days[x.username], workouts.filter((w) => w.user === x.username), today)]));
    const group = await groupStreakInfo(members.map((x) => x.username), held, holidays, today, cfg.restDays);
    const cutoff = addDays(today, -14);
    const body = JSON.stringify({
      me: { ...pubMember(u), acts: u.acts || [], units: u.units || "kg" }, today, cfg,
      members: members.map(pubMember),
      workouts, holidays: holidays.sort((a, b) => (a.from < b.from ? 1 : -1)),
      events: events.filter((e) => e.date >= cutoff).sort((a, b) => (a.date + a.time < b.date + b.time ? -1 : 1)),
      days, badges, group,
      cards: cards.filter((c) => c.created > Date.now() - 60 * 864e5).sort((a, b) => b.created - a.created),
      challenges: challenges.filter((c) => !c.done || c.to >= addDays(today, -21)).sort((a, b) => (a.to < b.to ? -1 : 1)),
      series: series.filter((x) => x.active),
      goals: goals.filter((g) => !g.done || g.to >= addDays(today, -14)).sort((a, b) => (a.to < b.to ? -1 : 1)),
      polls: polls.filter((p) => p.created > Date.now() - 14 * 864e5).sort((a, b) => b.created - a.created),
      push: { subs: (pushRec && pushRec.subs || []).length, prefs: { ...PREFS, ...((pushRec && pushRec.prefs) || {}) } },
    });
    // the app checks once a minute: if nothing changed, send an empty "same as before" answer
    const tag = `"${crypto.createHash("sha1").update(body).digest("base64url")}"`;
    const headers = { "content-type": "application/json", "cache-control": "no-store", etag: tag, ...(u.renew ? { "set-cookie": sessionCookie(req, issue(u)) } : {}) };
    return req.headers.get("if-none-match") === tag ? new Response(null, { status: 304, headers }) : new Response(body, { headers });
  }

  /* ----- older feed months ----- */
  if (parts[0] === "workouts" && m === "GET" && parts.length === 1) {
    const month = String(url.searchParams.get("month") || "");
    if (!/^\d{4}-\d{2}$/.test(month)) return fail(400, "Bad month");
    return json({ workouts: await workoutsFor([month]) });
  }

  /* ----- account ----- */
  if (parts[0] === "account" && m === "POST") {
    const b = await readBody(req);
    const ch = {};
    if (b.name !== undefined) { ch.name = str(b.name, 30); if (!ch.name) return fail(400, "Name can't be empty"); }
    if (b.bio !== undefined) ch.bio = str(b.bio, 80);
    if (b.color && COLORS.includes(b.color)) ch.color = b.color;
    if (b.units === "kg" || b.units === "lb") ch.units = b.units;
    let cookie = {};
    if (b.next !== undefined) {
      if (!checkPw(u, String(b.current || ""))) return fail(400, "Current password is wrong");
      const next = String(b.next || "");
      if (next.length < 8) return fail(400, "Use at least 8 characters");
      Object.assign(ch, newCreds(next), { tv: (u.tv || 1) + 1 });
      cookie = { "set-cookie": sessionCookie(req, issue({ ...u, ...ch })) };
    }
    const nu = await patchUser(u.username, (cur) => ({ ...cur, ...ch }));
    return json({ user: pubMember(nu) }, 200, cookie);
  }

  /* ----- photos ----- */
  if (parts[0] === "photo" && m === "GET" && ID.test(parts[1] || "")) {
    // ?s=1 asks for the small version used in grids; older posts only have the full one
    const r = (url.searchParams.has("s") && await photos().getWithMetadata("sm/" + parts[1], { type: "arrayBuffer" })) || await photos().getWithMetadata(parts[1], { type: "arrayBuffer" });
    if (!r) return fail(404, "Not found");
    return new Response(r.data, { headers: { "content-type": (r.metadata && r.metadata.type) || "image/jpeg", "cache-control": "private, max-age=31536000, immutable" } });
  }

  /* ----- workouts ----- */
  if (parts[0] === "workouts" && m === "POST" && parts.length === 1) {
    const b = await readBody(req, 3_600_000);
    const activity = str(b.activity, 40) || "Workout", date = String(b.date || today);
    if (!validDate(date)) return fail(400, "Pick a date");
    const back = daysBetween(date, today);
    // live photos only, so posts are for today. A photo taken before midnight that was stuck without signal
    // still counts for that day if it arrives by 3am.
    const takenOn = Number.isFinite(+b.takenAt) && +b.takenAt > 0 && +b.takenAt < 8e15 ? localDateOf(cfg.tz, +b.takenAt) : null;
    if (!(back === 0 || (back === 1 && localMinutes(cfg.tz) < 180 && takenOn === date))) return fail(400, "Posts are for today only. Take a new photo.");
    // the phone gives each post its own id, so sending it again after a dropped connection can't post it twice
    const cid = /^[a-z0-9]{10,20}$/.test(b.cid || "") ? b.cid : rid();
    const already = await items().get(wKey(`${date}_${cid}`), { type: "json" });
    if (already) return already.user === u.username ? json({ workout: already }) : fail(400, "Take a new photo");
    const { buf, type } = parsePhoto(b.photo);
    const small = b.small ? parsePhoto(b.small) : null;
    const mins = Math.max(0, Math.min(600, Math.round(+b.minutes || 0)));
    const members = await activeMembers();
    const tagged = [...new Set((Array.isArray(b.tags) ? b.tags : []).map(String))].filter((t) => t !== u.username && members.some((x) => x.username === t)).slice(0, 10);
    const second = b.photo2 && has("dual") ? parsePhoto(b.photo2) : null; // dual photo: the selfie, shown in the corner
    if (second && second.buf.length > 600_000) return fail(413, "The second photo is too large");
    const photo = rid(), photo2 = second ? rid() : null;
    if (second) await photos().set(photo2, second.buf, { metadata: { type: second.type, user: u.username } });
    await photos().set(photo, buf, { metadata: { type, user: u.username } });
    if (small && small.buf.length < 200_000) await photos().set("sm/" + photo, small.buf, { metadata: { type: small.type } });
    const w = {
      id: `${date}_${cid}`, user: u.username, activity, date, minutes: mins || null, note: str(b.note, 280),
      takenAt: Number.isFinite(+b.takenAt) ? Math.min(+b.takenAt, Date.now()) : Date.now(),
      photo, created: Date.now(), votes: {}, status: "pending",
      tags: Object.fromEntries(tagged.map((t) => [t, "pending"])), credited: [], pb: str(b.pb, 60), ...(photo2 ? { photo2 } : {}),
    };
    w.status = decide(w, members.filter((x) => x.username !== u.username).length, cfg);
    const saved = await items().setJSON(wKey(w.id), w, { onlyIfNew: true });
    if (saved && saved.modified === false) { await Promise.all([photos().delete(photo), photos().delete("sm/" + photo), photo2 && photos().delete(photo2)]).catch(() => {}); return json({ workout: await items().get(wKey(w.id), { type: "json" }) }); }
    if (w.status === "approved") { await setDayCount(u.username, date, +1); ctx.later(checkMilestones(u.username, ctx.later)); ctx.later(checkGoals(ctx.later)); }
    if (w.status === "approved") ctx.later(notify(members.filter((x) => x.username !== u.username && !tagged.includes(x.username)).map((x) => x.username), {
      title: w.pb ? `🏆 ${u.name || u.username} set a new PB: ${w.pb}` : `${u.name || u.username} trained: ${activity}`, body: "Tap to see the photo.", url: "/#post/w/" + w.id, tag: "w-" + w.id,
    }));
    else ctx.later(notify(members.filter((x) => x.username !== u.username && !tagged.includes(x.username)).map((x) => x.username), {
      title: w.pb ? `🏆 ${u.name || u.username} set a new PB: ${w.pb}` : `${u.name || u.username} logged ${activity}`, body: "Check the photo and approve it 👀", url: "/#post/w/" + w.id, tag: "w-" + w.id,
      actions: [{ title: "Approve", path: `workouts/${w.id}/vote`, body: { v: "up" }, done: "Approved ✅" }],
    }));
    if (tagged.length) ctx.later(notify(tagged, { title: `${u.name || u.username} tagged you in ${activity}`, body: "Did you train together? Confirm it and it counts for your streak too.", url: "/#post/w/" + w.id, tag: "t-" + w.id, renotify: true, actions: [{ title: "Yes, count it", path: `workouts/${w.id}/tag`, body: { yes: true }, done: "Counted for your streak 🔥" }, { title: "Not me", path: `workouts/${w.id}/tag`, body: { yes: false }, done: "Removed" }] }));
    return json({ workout: w });
  }
  if (parts[0] === "workouts" && WID.test(parts[1] || "")) {
    const key = wKey(parts[1]);
    if (parts[2] === "vote" && m === "POST") return json({ workout: await castVote("w", key, u, await readBody(req), cfg, ctx) });
    if (parts[2] === "tag" && m === "POST") {
      const b = await readBody(req);
      let owner = null, act = null;
      await update(items(), key, (cur) => {
        if (!cur) throw Object.assign(new Error("Not found"), { status: 404 });
        if (!cur.tags || !(u.username in cur.tags)) throw Object.assign(new Error("You're not tagged in this"), { status: 400 });
        cur.tags[u.username] = b.yes ? "yes" : "no"; owner = cur.user; act = cur.activity; return cur;
      });
      await syncCredit(key, ctx.later);
      if (b.yes) ctx.later(notify([owner], { title: `${u.name || u.username} confirmed they trained with you`, body: act, url: "/#post/w/" + parts[1], tag: "tc-" + parts[1] }));
      return json({ workout: await items().get(key, { type: "json" }) });
    }
    // Flagging: anyone can question a post that counts. It keeps counting until someone else checks it, for up to 24 hours.
    if (parts[2] === "flag" && m === "POST") {
      if (!has("flag")) return fail(400, "Flagging is switched off for this group");
      const week = Date.now() - 7 * 864e5;
      if ((u.flags || []).filter((t) => t > week).length >= cfg.flagsPerWeek) return fail(429, `You can flag ${cfg.flagsPerWeek} posts a week, and you've used them all`);
      const w = await update(items(), key, (cur) => {
        if (!cur) throw Object.assign(new Error("Not found"), { status: 404 });
        if (cur.user === u.username) throw Object.assign(new Error("You can't flag your own post"), { status: 400 });
        if ((cur.tags || {})[u.username] === "yes") throw Object.assign(new Error("You said you were there, so you can't flag it"), { status: 400 });
        if (cur.status !== "approved") throw Object.assign(new Error("Only posts that count can be flagged"), { status: 400 });
        if (cur.flag || cur.kept) throw Object.assign(new Error("This has already been flagged and looked at"), { status: 400 });
        cur.flag = { by: u.username, at: Date.now() }; return cur;
      });
      await patchUser(u.username, (cur) => ({ ...cur, flags: [...(cur.flags || []).filter((t) => t > week), Date.now()] }));
      const checkers = (await activeMembers()).map((x) => x.username).filter((x) => x !== u.username && x !== w.user && (w.tags || {})[x] !== "yes");
      ctx.later(notify(checkers, { title: `${u.name || u.username} flagged a post`, body: "Does it look like a real session? Have a look and decide.", url: "/#post/w/" + w.id, tag: "f-" + w.id }));
      ctx.later(notify([w.user], { title: "Your post was flagged", body: "It still counts unless someone else in the group agrees.", url: "/#post/w/" + w.id, tag: "f-" + w.id }));
      return json({ workout: w });
    }
    if (parts[2] === "check" && m === "POST") {
      const b = await readBody(req), real = b.real === true;
      let flagger = null;
      const w = await update(items(), key, (cur) => {
        if (!cur) throw Object.assign(new Error("Not found"), { status: 404 });
        if (!flagOpen(cur)) throw Object.assign(new Error("This flag has already been settled"), { status: 400 });
        if (cur.user === u.username || cur.flag.by === u.username || (cur.tags || {})[u.username] === "yes") throw Object.assign(new Error("Someone else needs to check this one"), { status: 403 });
        flagger = cur.flag.by;
        const done = { by: u.username, flagger, at: Date.now() }; delete cur.flag;
        if (real) cur.kept = done; else { cur.removed = done; cur.status = "denied"; }
        return cur;
      });
      if (!real) { await setDayCount(w.user, w.date, -1); await syncCredit(key, ctx.later); }
      ctx.later(notify([w.user], { title: real ? `${u.name || u.username} checked your post: it counts ✅` : "Your post doesn't count ❌", body: real ? "The flag has been cleared." : "It was flagged and someone else agreed.", url: "/#post/w/" + w.id, tag: "f-" + w.id }));
      return json({ workout: await items().get(key, { type: "json" }) });
    }
    if (m === "DELETE" && !parts[2]) {
      const w = await items().get(key, { type: "json" });
      if (!w) return fail(404, "Not found");
      if (w.user !== u.username && !isAdmin) return fail(403, "Only the person who logged it (or an admin) can delete it");
      await items().delete(key);
      await Promise.all([photos().delete(w.photo), photos().delete("sm/" + w.photo), w.photo2 && photos().delete(w.photo2)]).catch(() => {});
      if (w.status === "approved") await setDayCount(w.user, w.date, -1);
      for (const t of w.credited || []) await setDayCount(t, w.date, -1);
      return json({ ok: true });
    }
  }

  /* ----- rest today, and streak freezes ----- */
  // Rest days are used automatically at midnight. Saying so early tells the group and stops them nudging you.
  if (parts[0] === "rest" && m === "POST") {
    const b = await readBody(req);
    if (b.on) {
      const [d, hols] = await Promise.all([index().get("days/" + u.username, { type: "json" }), listJSON("h/")]);
      const s = streak((d && d.d) || {}, hols.filter((h) => h.user === u.username), today, cfg.restDays);
      if (s.todayDone) return fail(400, "You've already trained today");
      if (s.restLeft < 1) return fail(400, "No rest days left this week");
    }
    const nu = await patchUser(u.username, (cur) => ({ ...cur, rest: b.on ? today : null }));
    return json({ user: pubMember(nu) });
  }
  if (parts[0] === "freeze" && m === "POST") {
    if (!has("freeze")) return fail(400, "Freezes are switched off for this group");
    const [d, all] = await Promise.all([index().get("days/" + u.username, { type: "json" }), listJSON("h/")]);
    const days = (d && d.d) || {}, mine = all.filter((h) => h.user === u.username);
    if (days[today] > 0) return fail(400, "You've already trained today");
    if (mine.some((h) => h.status === "approved" && h.from <= today && h.to >= today)) return fail(400, "Today is already covered");
    const recent = (await workoutsFor(monthsBack(today, 2))).filter((w) => w.user === u.username);
    if (!streak(withPending(days, recent, today), mine, today, cfg.restDays).current) return fail(400, "There's no streak to freeze yet");
    if (freezes(days, mine, cfg.freezeEvery).left < 1) return fail(400, `No freezes left. You earn one every ${cfg.freezeEvery} sessions.`);
    // one record per person per day, so tapping twice can't use two
    const h = { id: "fz" + today.replace(/-/g, "") + crypto.createHash("sha1").update(u.username).digest("hex").slice(0, 8), user: u.username, kind: "freeze", from: today, to: today, reason: "", created: Date.now(), votes: {}, status: "approved" };
    await items().setJSON("h/" + h.id, h);
    return json({ holiday: h });
  }

  /* ----- share your own weekly recap in the feed (once a week) ----- */
  if (parts[0] === "recap" && m === "POST") {
    if (!has("recap")) return fail(400, "Recaps are switched off for this group");
    const from = addDays(today, -((new Date(today + "T12:00:00Z").getUTCDay() + 6) % 7));
    const mine = (await workoutsFor([...new Set([from.slice(0, 7), today.slice(0, 7)])])).filter((w) => w.user === u.username && w.status === "approved" && w.date >= from).sort((a, b) => a.created - b.created);
    if (!mine.length) return fail(400, "Post a session first, then share your week");
    const id = "wr" + from.replace(/-/g, "") + crypto.createHash("sha1").update(u.username).digest("hex").slice(0, 8);
    const card = await update(items(), "m/" + id, (cur) => ({ reactions: {}, comments: [], created: Date.now(), ...(cur || {}), id, kind: "myweek", user: u.username, from, to: today, days: new Set(mine.map((w) => w.date)).size, posts: mine.map((w) => ({ id: w.id, photo: w.photo })).slice(-9) }));
    return json({ card });
  }

  /* ----- holidays ----- */
  if (parts[0] === "holidays" && m === "POST" && parts.length === 1) {
    const b = await readBody(req);
    const from = String(b.from || ""), to = String(b.to || "");
    const kind = ["holiday", "ill", "injury", "other", "save"].includes(b.kind) ? b.kind : "holiday";
    if (!validDate(from) || !validDate(to)) return fail(400, "Pick the dates");
    if (kind === "save") {
      // streak save: one missed day in the last 3 days, once a calendar month, voted on like time off
      if (from !== to) return fail(400, "A streak save covers one day");
      const back = daysBetween(from, today);
      if (back < 1 || back > 3) return fail(400, "You can save a day from the last 3 days");
      const all = await listJSON("h/");
      if (all.some((h) => h.user === u.username && h.kind === "save" && h.status !== "denied" && (h.created && new Date(h.created).toISOString().slice(0, 7) === today.slice(0, 7)))) return fail(400, "You've already used your streak save this month");
      const dayIdx = await index().get("days/" + u.username, { type: "json" });
      if (dayIdx && dayIdx.d && dayIdx.d[from] > 0) return fail(400, "You trained that day, so it doesn't need saving");
      if (all.some((h) => h.user === u.username && h.status === "approved" && h.from <= from && h.to >= from)) return fail(400, "That day is already covered by time off");
      const members = await activeMembers();
      const h = { id: rid(), user: u.username, kind, from, to, reason: str(b.reason, 200), created: Date.now(), votes: {}, status: "pending" };
      h.status = decideTimeOff(h, members.filter((x) => x.username !== u.username).length);
      await items().setJSON("h/" + h.id, h);
      if (h.status === "pending") ctx.later(notify(members.filter((x) => x.username !== u.username).map((x) => x.username), {
        title: `${u.name || u.username} asked for a streak save`, body: `For ${from}${h.reason ? ": " + h.reason : ""}. Vote within 48 hours.`, url: "/#feed", tag: "h-" + h.id,
      }));
      return json({ holiday: h });
    }
    if (to < from) return fail(400, "The end date is before the start date");
    if (daysBetween(today, from) < -7) return fail(400, "A holiday can start at most 7 days ago");
    if (daysBetween(today, from) > 365) return fail(400, "That's more than a year away");
    const len = daysBetween(from, to) + 1;
    const maxLen = Math.min(14, +cfg.maxHoliday || 14);
    if (len > maxLen) return fail(400, `Time off can be at most ${maxLen} days`);
    const mine = (await listJSON("h/")).filter((h) => h.user === u.username && h.status !== "denied" && h.kind !== "freeze");
    if (mine.some((h) => !(to < h.from || from > h.to))) return fail(400, "That overlaps a holiday you've already added");
    const members = await activeMembers();
    const h = { id: rid(), user: u.username, kind, from, to, reason: str(b.reason, 200), created: Date.now(), votes: {}, status: "pending" };
    h.status = decideTimeOff(h, members.filter((x) => x.username !== u.username).length);
    await items().setJSON("h/" + h.id, h);
    if (h.status === "pending") ctx.later(notify(members.filter((x) => x.username !== u.username).map((x) => x.username), {
      title: `${u.name || u.username} asked for time off`, body: `${{ holiday: "Holiday", ill: "Illness", injury: "Injury", other: "Time off" }[kind]}, ${from} to ${to}. Vote within 48 hours.`, url: "/#timeoff", tag: "h-" + h.id,
    }));
    return json({ holiday: h });
  }
  if (parts[0] === "holidays" && ID.test(parts[1] || "")) {
    const key = "h/" + parts[1];
    if (parts[2] === "vote" && m === "POST") return json({ holiday: await castVote("h", key, u, await readBody(req), cfg, ctx) });
    if (m === "DELETE" && !parts[2]) {
      const h = await items().get(key, { type: "json" });
      if (!h) return fail(404, "Not found");
      if (h.user !== u.username && !isAdmin) return fail(403, "Only the person who added it (or an admin) can remove it");
      if (!isAdmin && h.status === "approved" && h.from <= today) return fail(400, "This holiday has already started. Ask an admin to remove it.");
      await items().delete(key);
      return json({ ok: true });
    }
  }

  /* ----- planned sessions ----- */
  if (parts[0] === "events" && m === "POST" && parts.length === 1) {
    const b = await readBody(req);
    const activity = str(b.activity, 40), date = String(b.date || ""), time = String(b.time || "");
    if (!activity) return fail(400, "Pick an activity");
    if (!validDate(date) || date < today) return fail(400, "Pick today or a future date");
    if (time && !TIME.test(time)) return fail(400, "Pick a time");
    const fields = { by: u.username, byName: u.name, activity, date, time, place: str(b.place, 80), note: str(b.note, 280) };
    let series = null;
    if (b.repeat === "weekly") {
      series = { id: rid(), by: u.username, activity, time, place: fields.place, note: fields.note, last: date, active: true, created: Date.now() };
      await items().setJSON("s/" + series.id, series);
    }
    const e = await createEvent({ ...fields, series: series && series.id }, ctx.later);
    return json({ event: e });
  }
  if (parts[0] === "series" && ID.test(parts[1] || "") && parts[2] === "stop" && m === "POST") {
    const sr = await items().get("s/" + parts[1], { type: "json" });
    if (!sr) return fail(404, "Not found");
    if (sr.by !== u.username && !isAdmin) return fail(403, "Only the person who set it up can stop it");
    await update(items(), "s/" + sr.id, (cur) => (cur ? { ...cur, active: false } : undefined));
    return json({ ok: true });
  }

  /* ----- reactions and comments on posts and milestone cards ----- */
  if ((parts[0] === "react" || parts[0] === "comments") && ["w", "m"].includes(parts[1])) {
    const id = parts[2] || "";
    if (parts[1] === "w" ? !WID.test(id) : !/^[a-z0-9]{6,20}$/.test(id)) return fail(400, "Bad id");
    const key = parts[1] === "w" ? wKey(id) : "m/" + id;
    if (parts[0] === "react" && m === "POST") {
      const b = await readBody(req);
      const e = b.e === null ? null : REACTIONS.includes(b.e) ? b.e : undefined;
      if (e === undefined) return fail(400, "Pick a reaction");
      const it = await update(items(), key, (cur) => {
        if (!cur) throw Object.assign(new Error("Not found"), { status: 404 });
        cur.reactions = cur.reactions || {};
        cur.reactedAt = cur.reactedAt || {};
        if (e) { cur.reactions[u.username] = e; cur.reactedAt[u.username] = Date.now(); } else { delete cur.reactions[u.username]; delete cur.reactedAt[u.username]; }
        return cur;
      });
      return json({ reactions: it.reactions });
    }
    if (parts[0] === "comments" && m === "POST" && !parts[3]) {
      const b = await readBody(req);
      const text = str(b.text, 300);
      if (!text) return fail(400, "Write something first");
      let owner = null;
      const it = await update(items(), key, (cur) => {
        if (!cur) throw Object.assign(new Error("Not found"), { status: 404 });
        cur.comments = [...(cur.comments || []), { id: rid(), user: u.username, text, at: Date.now() }].slice(-200);
        owner = cur.user; return cur;
      });
      const thread = [...new Set([owner, ...it.comments.map((c) => c.user)])].filter((x) => x && x !== u.username);
      if (thread.length) ctx.later(notify(thread, { title: `${u.name || u.username} commented`, body: text.slice(0, 120), url: `/#post/${parts[1]}/${id}`, tag: "c-" + id }));
      return json({ comments: it.comments });
    }
    if (parts[0] === "comments" && m === "DELETE" && /^[a-z0-9]{6,20}$/.test(parts[3] || "")) {
      const it = await update(items(), key, (cur) => {
        if (!cur) throw Object.assign(new Error("Not found"), { status: 404 });
        const c = (cur.comments || []).find((x) => x.id === parts[3]);
        if (!c) return undefined;
        if (c.user !== u.username && !isAdmin) throw Object.assign(new Error("You can only delete your own comments"), { status: 403 });
        cur.comments = cur.comments.filter((x) => x.id !== parts[3]); return cur;
      });
      return json({ comments: (it && it.comments) || [] });
    }
  }

  /* ----- challenges ----- */
  if (parts[0] === "challenges" && m === "POST" && !parts[1]) {
    const b = await readBody(req);
    const title = str(b.title, 60), type = b.type === "target" ? "target" : "most";
    const from = String(b.from || ""), to = String(b.to || ""), target = Math.round(+b.target || 0);
    if (!title) return fail(400, "Give it a name");
    if (!validDate(from) || !validDate(to) || to < from) return fail(400, "Pick a start and end date");
    if (to < today) return fail(400, "The end date has already passed");
    if (daysBetween(from, to) > 92) return fail(400, "Challenges can last up to 3 months");
    if (type === "target" && (target < 1 || target > daysBetween(from, to) + 1)) return fail(400, "Pick a target that fits the dates");
    const c = { id: rid(), by: u.username, title, type, target: type === "target" ? target : null, from, to, created: Date.now(), done: false };
    await items().setJSON("c/" + c.id, c);
    const members = await activeMembers();
    ctx.later(notify(members.filter((x) => x.username !== u.username).map((x) => x.username), {
      title: `New challenge: ${title}`, body: type === "target" ? `Train ${target} days between ${from} and ${to}.` : `Most training days between ${from} and ${to} wins.`, url: "/#streaks", tag: "ch-" + c.id,
    }));
    return json({ challenge: c });
  }
  if (parts[0] === "challenges" && ID.test(parts[1] || "") && m === "DELETE") {
    const c = await items().get("c/" + parts[1], { type: "json" });
    if (!c) return fail(404, "Not found");
    if (c.by !== u.username && !isAdmin) return fail(403, "Only the person who set it up (or an admin) can remove it");
    await items().delete("c/" + c.id);
    return json({ ok: true });
  }

  /* ----- group goals ----- */
  if (parts[0] === "goals" && m === "POST" && !parts[1]) {
    const b = await readBody(req);
    const target = Math.round(+b.target || 0), from = String(b.from || ""), to = String(b.to || "");
    if (target < 1 || target > 5000) return fail(400, "Pick a target number of workouts");
    if (!validDate(from) || !validDate(to) || to < from) return fail(400, "Pick a start and end date");
    if (to < today) return fail(400, "The end date has already passed");
    if (daysBetween(from, to) > 92) return fail(400, "Goals can last up to 3 months");
    const g = { id: rid(), by: u.username, title: str(b.title, 60), target, from, to, created: Date.now(), done: false };
    await items().setJSON("g/" + g.id, g);
    const members = await activeMembers();
    ctx.later(notify(members.filter((x) => x.username !== u.username).map((x) => x.username), { title: `New squad goal: ${target} workouts`, body: `Between ${from} and ${to}. Everyone's workouts count.`, url: "/#streaks", tag: "g-" + g.id }));
    return json({ goal: g });
  }
  if (parts[0] === "goals" && ID.test(parts[1] || "") && m === "DELETE") {
    const g = await items().get("g/" + parts[1], { type: "json" });
    if (!g) return fail(404, "Not found");
    if (g.by !== u.username && !isAdmin) return fail(403, "Only the person who set it (or an admin) can remove it");
    await items().delete("g/" + g.id); return json({ ok: true });
  }

  /* ----- polls ----- */
  if (parts[0] === "polls" && m === "POST" && !parts[1]) {
    const b = await readBody(req);
    const q = str(b.question, 120), opts = (Array.isArray(b.options) ? b.options : []).map((o) => str(o, 60)).filter(Boolean).slice(0, 6);
    if (!q) return fail(400, "Write a question");
    if (opts.length < 2) return fail(400, "Add at least 2 options");
    const p = { id: rid(), by: u.username, question: q, options: opts, votes: {}, created: Date.now(), closes: Date.now() + 48 * 3600e3, closed: false };
    await items().setJSON("p/" + p.id, p);
    const members = await activeMembers();
    ctx.later(notify(members.filter((x) => x.username !== u.username).map((x) => x.username), { title: `${u.name || u.username} asked: ${q}`, body: opts.join(" · "), url: "/#plans", tag: "p-" + p.id }));
    return json({ poll: p });
  }
  if (parts[0] === "polls" && ID.test(parts[1] || "")) {
    const key = "p/" + parts[1];
    if (parts[2] === "vote" && m === "POST") {
      const b = await readBody(req);
      const p = await update(items(), key, (cur) => {
        if (!cur) throw Object.assign(new Error("Not found"), { status: 404 });
        if (cur.closed || Date.now() > cur.closes) throw Object.assign(new Error("This poll has closed"), { status: 400 });
        if (b.i === null) delete cur.votes[u.username];
        else { const i = +b.i; if (!Number.isInteger(i) || i < 0 || i >= cur.options.length) throw Object.assign(new Error("Pick an option"), { status: 400 }); cur.votes[u.username] = i; }
        return cur;
      });
      return json({ poll: p });
    }
    if ((parts[2] === "close" && m === "POST") || (m === "DELETE" && !parts[2])) {
      const p = await items().get(key, { type: "json" });
      if (!p) return fail(404, "Not found");
      if (p.by !== u.username && !isAdmin) return fail(403, "Only the person who asked can do that");
      if (m === "DELETE") await items().delete(key);
      else await update(items(), key, (cur) => (cur ? { ...cur, closed: true } : undefined));
      return json({ ok: true });
    }
  }

  /* ----- streak story: the photos from someone's current streak ----- */
  // Anyone can see a live streak's story; once a streak ends only its owner can open it.
  if (parts[0] === "story" && m === "GET" && parts[1]) {
    const t = await getUser(parts[1]);
    if (!t) return fail(404, "Not found");
    const [dayIdx, hols] = await Promise.all([index().get("days/" + t.username, { type: "json" }), listJSON("h/")]);
    const recent = (await workoutsFor(monthsBack(today, 2))).filter((w) => w.user === t.username);
    const all = runs(withPending((dayIdx && dayIdx.d) || {}, recent, today), hols.filter((h) => h.user === t.username), today, cfg.restDays);
    const own = t.username === u.username;
    const want = url.searchParams.get("from");
    const run = want ? all.find((r) => r.from === want) : all.find((r) => r.live);
    if (!run) return json({ run: null, posts: [], runs: own ? all.slice().reverse() : [] });
    if (!run.live && !own) return fail(403, "This streak has ended, so its story is private now");
    const months = []; for (let d = run.from.slice(0, 7); d <= run.to.slice(0, 7); d = addDays(d + "-28", 4).slice(0, 7)) months.push(d);
    const posts = (await workoutsFor(months)).filter((w) => w.status === "approved" && w.date >= run.from && w.date <= run.to
      && (w.user === t.username || (w.credited || []).includes(t.username))).sort((a, b) => a.created - b.created)
      .map((w) => ({ id: w.id, user: w.user, photo: w.photo, activity: w.activity, date: w.date, note: w.note, pb: w.pb, takenAt: w.takenAt }));
    return json({ run, posts, runs: own ? all.filter((r) => r.len >= 2).slice().reverse() : [] });
  }

  /* ----- someone's stats ----- */
  if (parts[0] === "profile" && m === "GET" && parts[1]) {
    const t = await getUser(parts[1]);
    if (!t) return fail(404, "Not found");
    const all = (await listJSON("w/")).filter((w) => w.user === t.username && w.status === "approved");
    const types = {};
    for (const w of all) if (w.activity && w.activity !== "Workout") types[w.activity] = (types[w.activity] || 0) + 1;
    const pbs = all.filter((w) => w.pb).sort((a, b) => b.created - a.created).map((w) => ({ id: w.id, pb: w.pb, date: w.date, activity: w.activity }));
    const sessions = (await listJSON("e/")).filter((e) => (e.attended || []).includes(t.username)).length;
    return json({ posts: all.length, types, pbs, sessions });
  }

  if (parts[0] === "events" && ID.test(parts[1] || "")) {
    const key = "e/" + parts[1];
    if (parts[2] === "calendar" && m === "GET") {
      const e = await items().get(key, { type: "json" });
      if (!e) return fail(404, "Not found");
      return new Response(ics(e, cfg), { headers: { "content-type": "text/calendar; charset=utf-8", "content-disposition": 'inline; filename="session.ics"', "cache-control": "no-store" } });
    }
    if (parts[2] === "respond" && m === "POST") {
      const b = await readBody(req);
      const r = ["going", "no", "alt", "maybe"].includes(b.r) ? b.r : null;
      if (b.r !== null && !r) return fail(400, "Pick a response");
      if (r === "alt") {
        if (!validDate(b.date || "") || b.date < today) return fail(400, "Pick a date that hasn't passed");
        if (b.time && !TIME.test(b.time)) return fail(400, "Pick a time");
      }
      let by = null;
      const e = await update(items(), key, (cur) => {
        if (!cur) throw Object.assign(new Error("Not found"), { status: 404 });
        by = cur.by;
        cur.responses = cur.responses || {};
        if (!r) delete cur.responses[u.username];
        else cur.responses[u.username] = r === "alt" ? { r, date: b.date, time: String(b.time || ""), note: str(b.note, 200), at: Date.now() } : { r, note: str(b.note, 200), at: Date.now() };
        return cur;
      });
      if (by !== u.username && (r === "alt" || r === "no")) ctx.later(notify([by], {
        title: r === "alt" ? `${u.name || u.username} suggested another time` : `${u.name || u.username} can't make it`,
        body: r === "alt" ? `${e.activity}: how about ${b.date}${b.time ? " at " + b.time : ""}?` : `${e.activity} on ${e.date}`, url: "/#plans", tag: "er-" + e.id,
      }));
      return json({ event: e });
    }
    if (parts[2] === "attendance" && m === "POST") {
      const b = await readBody(req);
      const members = await activeMembers();
      const list = [...new Set((Array.isArray(b.users) ? b.users : []).map(String))].filter((x) => members.some((mm) => mm.username === x));
      const e = await update(items(), key, (cur) => {
        if (!cur) throw Object.assign(new Error("Not found"), { status: 404 });
        if (cur.by !== u.username && !isAdmin) throw Object.assign(new Error("Only the organiser can mark who turned up"), { status: 403 });
        if (cur.date > today) throw Object.assign(new Error("You can mark this once the day comes"), { status: 400 });
        cur.attended = list; cur.attendedAt = Date.now(); return cur;
      });
      return json({ event: e });
    }
    if (parts[2] === "move" && m === "POST") {
      const b = await readBody(req);
      if (!validDate(b.date || "") || b.date < today) return fail(400, "Pick a date that hasn't passed");
      if (b.time && !TIME.test(b.time)) return fail(400, "Pick a time");
      const e = await update(items(), key, (cur) => {
        if (!cur) throw Object.assign(new Error("Not found"), { status: 404 });
        if (cur.by !== u.username && !isAdmin) throw Object.assign(new Error("Only the person who suggested it can change the time"), { status: 403 });
        cur.history = [...(cur.history || []), { date: cur.date, time: cur.time, at: Date.now() }].slice(-10);
        cur.date = b.date; cur.time = String(b.time || "");
        const next = { [cur.by]: { r: "going", at: Date.now() } };
        // anyone who suggested exactly this slot is now going
        for (const [n, x] of Object.entries(cur.responses || {})) if (x.r === "alt" && x.date === cur.date && (x.time || "") === cur.time) next[n] = { r: "going", at: Date.now() };
        cur.responses = next;
        cur.pings = {}; // everyone who hasn't re-answered gets chased again from now
        return cur;
      });
      const members = await activeMembers();
      await update(items(), key, (cur) => { if (!cur) return undefined; for (const m of members) if (!cur.responses[m.username]) cur.pings[m.username] = Date.now(); return cur; });
      ctx.later(notify(members.filter((x) => x.username !== u.username).map((x) => x.username), {
        title: `${e.activity} moved`, body: `Now ${e.date}${e.time ? " at " + e.time : ""}. Are you still in?`, url: "/#plans", tag: "e-" + e.id, renotify: true, sticky: true,
      }));
      return json({ event: e });
    }
    if (m === "DELETE" && !parts[2]) {
      const e = await items().get(key, { type: "json" });
      if (!e) return fail(404, "Not found");
      if (e.by !== u.username && !isAdmin) return fail(403, "Only the person who suggested it (or an admin) can cancel it");
      await items().delete(key);
      const going = Object.entries(e.responses || {}).filter(([n, x]) => n !== u.username && x.r !== "no").map(([n]) => n);
      if (e.date >= today) ctx.later(notify(going, { title: `${e.activity} cancelled`, body: `${e.date}${e.time ? " at " + e.time : ""} is off.`, url: "/#plans", tag: "e-" + e.id }));
      return json({ ok: true });
    }
  }

  /* ----- nudge a friend whose streak is at risk ----- */
  if (parts[0] === "nudge" && m === "POST" && parts[1]) {
    const t = await getUser(parts[1]);
    if (!t || t.disabled || t.username === u.username) return fail(400, "Can't nudge them");
    const key = `nudge/${u.username}/${t.username}`;
    const last = await index().get(key, { type: "json" });
    if (last && Date.now() - last.at < 3600e3) return fail(429, "You've nudged them recently. Give it an hour.");
    await index().setJSON(key, { at: Date.now() });
    ctx.later(notify([t.username], { title: `${u.name || u.username} nudged you 👊`, body: "Get a workout in and keep your streak alive.", url: "/#log", tag: "nudge-" + u.username, renotify: true }));
    return json({ ok: true });
  }

  /* ----- notifications ----- */
  if (parts[0] === "push") {
    if (m === "GET") return json({ key: (await getVapid()).pub });
    if (m === "POST") {
      const b = await readBody(req);
      const rec = (await pushStore().get(u.username, { type: "json" })) || { subs: [], prefs: {} };
      if (b.sub) { if (!validSub(b.sub)) return fail(400, "Bad subscription"); rec.subs = rec.subs.filter((s) => s.endpoint !== b.sub.endpoint); rec.subs.push({ endpoint: b.sub.endpoint, keys: { p256dh: b.sub.keys.p256dh, auth: b.sub.keys.auth } }); rec.subs = rec.subs.slice(-5); }
      if (b.remove) rec.subs = rec.subs.filter((s) => s.endpoint !== b.remove);
      if (b.prefs) {
        rec.prefs = rec.prefs || {};
        for (const k of Object.keys(PREFS)) if (typeof b.prefs[k] === "boolean") rec.prefs[k] = b.prefs[k];
      }
      await pushStore().setJSON(u.username, rec);
      return json({ subs: rec.subs.length, prefs: { ...PREFS, ...rec.prefs } });
    }
  }

  /* ----- admin ----- */
  if (parts[0] === "admin") {
    if (!isMod) return fail(403, "Admins only");
    if (parts[1] === "invites") {
      if (m === "POST") {
        const token = crypto.randomBytes(18).toString("base64url");
        const inv = { token, by: u.username, byName: u.name || u.username, exp: Date.now() + 7 * 864e5, used: 0, created: Date.now() };
        await index().setJSON("inv/" + token, inv);
        return json({ invite: inv });
      }
      if (m === "GET") {
        const list = (await listAll(index(), "inv/")).map((x) => x.value).filter((x) => x.exp > Date.now());
        return json({ invites: list.sort((a, b) => b.created - a.created) });
      }
      if (m === "DELETE" && parts[2]) { await index().delete("inv/" + parts[2]); return json({ ok: true }); }
    }
    if (parts[1] === "users" && m === "GET" && !parts[2]) {
      const list = await allUsers();
      return json({ users: list.map((x) => ({ ...pubMember(x), disabled: !!x.disabled, lastSeen: x.lastSeen || 0 })).sort((a, b) => a.created - b.created) });
    }
    // co-admins stop here, apart from resetting a member's password and removing a member (checked below)
    const coOk = parts[1] === "users" && parts[2] && (m === "DELETE" || (m === "POST" && parts[3] === "code"));
    if (!isAdmin && !coOk) return fail(403, "Only the admin can do that");
    if (parts[1] === "users" && m === "POST" && !parts[2]) {
      const b = await readBody(req);
      const name = str(b.username, 40).toLowerCase(), pw = String(b.password || "");
      if (!UNAME.test(name)) return fail(400, "Username: 3–32 lowercase letters, numbers, dots, dashes or underscores");
      if (pw.length < 8) return fail(400, "Password: at least 8 characters");
      if (await getUser(name)) return fail(400, "That username is taken");
      const nu = { username: name, name: str(b.name, 30) || name, role: b.role === "admin" ? "admin" : "member", ...newCreds(pw), created: Date.now(), tv: 1, color: await newColor() };
      await createUser(nu);
      return json({ user: pubMember(nu) });
    }
    if (parts[1] === "users" && parts[2]) {
      const t = await getUser(parts[2]);
      if (!t) return fail(404, "No such user");
      if (!isAdmin && t.role !== "member") return fail(403, "Only the admin can change other admins");
      if (m === "POST" && parts[3] === "code") {
        if (t.username === u.username) return fail(400, "Change your own password in Edit profile");
        const abc = "ABCDEFGHJKMNPQRSTUVWXYZ23456789", code = Array.from({ length: 8 }, () => abc[crypto.randomInt(abc.length)]).join("");
        const salt = crypto.randomBytes(16).toString("hex");
        await patchUser(t.username, (cur) => ({ ...cur, reset: { salt, hash: hashPw(code, salt), exp: Date.now() + 864e5, tries: 0 } }));
        return json({ code: code.slice(0, 4) + "-" + code.slice(4) });
      }
      if (m === "POST" && parts[3] === "handover") {
        if (t.username === u.username || t.disabled) return fail(400, "Pick someone else in the group");
        await patchUser(t.username, (cur) => ({ ...cur, role: "admin" }));
        await patchUser(u.username, (cur) => ({ ...cur, role: "member" }));
        ctx.later(notify([t.username], { title: "You're the admin now", body: `${u.name || u.username} handed the group over to you.`, url: "/#admin", tag: "admin" }));
        return json({ ok: true });
      }
      if (m === "DELETE") {
        if (t.username === u.username) return fail(400, "You can't delete yourself");
        await users().delete("u:" + t.username);
        await photos().delete("av/" + t.username).catch(() => {});
        await pushStore().delete(t.username).catch(() => {});
        await recheckPending(cfg, ctx.later);
        return json({ ok: true });
      }
      if (m === "POST") {
        const b = await readBody(req);
        const ch = {};
        if (b.password !== undefined) { if (String(b.password).length < 8) return fail(400, "Password: at least 8 characters"); Object.assign(ch, newCreds(String(b.password)), { tv: (t.tv || 1) + 1, fails: 0, lockUntil: 0 }); }
        if (typeof b.disabled === "boolean") { if (t.username === u.username) return fail(400, "You can't disable yourself"); ch.disabled = b.disabled; ch.tv = (t.tv || 1) + 1; }
        if (["admin", "co", "member"].includes(b.role)) { if (t.username === u.username && b.role !== "admin") return fail(400, "You can't remove your own admin role"); ch.role = b.role; }
        if (b.name !== undefined) ch.name = str(b.name, 30) || t.username;
        const nt = await patchUser(t.username, (cur) => ({ ...cur, ...ch }));
        if (typeof b.disabled === "boolean") await recheckPending(cfg, ctx.later);
        return json({ user: { ...pubMember(nt), disabled: !!nt.disabled } });
      }
    }
    if (parts[1] === "settings" && m === "POST") {
      const b = await readBody(req);
      const next = { ...cfg };
      const int = (v, lo, hi) => Number.isInteger(+v) && +v >= lo && +v <= hi;
      if (b.groupName !== undefined) next.groupName = str(b.groupName, 30) || DEFAULT_CFG.groupName;
      if (b.need !== undefined) { if (!int(b.need, 0, 10)) return fail(400, "Approvals needed: 0 to 10"); next.need = +b.need; }
      if (b.restDays !== undefined) { if (!int(b.restDays, 0, 6)) return fail(400, "Rest days: 0 to 6"); next.restDays = +b.restDays; }
      if (b.maxHoliday !== undefined) { if (!int(b.maxHoliday, 1, 14)) return fail(400, "Longest time off: 1 to 14 days"); next.maxHoliday = +b.maxHoliday; }
      if (b.freezeEvery !== undefined) { if (!int(b.freezeEvery, 3, 60)) return fail(400, "Freezes: every 3 to 60 sessions"); next.freezeEvery = +b.freezeEvery; }
      if (b.flagsPerWeek !== undefined) { if (!int(b.flagsPerWeek, 1, 10)) return fail(400, "Flags: 1 to 10 a week"); next.flagsPerWeek = +b.flagsPerWeek; }
      if (Array.isArray(b.off)) next.off = FEATURES.filter((f) => b.off.includes(f));
      await settings().setJSON("config", next);
      if (next.need < cfg.need) await recheckPending(next, ctx.later);
      return json({ cfg: next });
    }
  }

  return fail(404, "Not found");
}

export const config = { path: "/api/*" };
