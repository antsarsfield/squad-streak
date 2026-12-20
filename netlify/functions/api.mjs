// Squad Streak API: one Netlify Function that handles every /api/* request.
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
  users, items, photos, settings, getCfg, DEFAULT_CFG, localDate, validDate, TIME, addDays, daysBetween,
  update, allUsers, activeMembers, pubMember, decide, setDayCount, allDayIndexes, rid, wKey, WID, ID, notify,
  decideTimeOff, votingClosed, majority, localMinutes, index, PREFS,
} from "../lib/core.mjs";

const MAXAGE = 60 * 60 * 24 * 30; // 30 days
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
const putUser = (u) => users().setJSON("u:" + u.username, u);

async function auth(req) {
  const p = verify(readCookie(req, "ss_session"));
  if (!p) return null;
  const u = await getUser(p.u);
  if (!u || u.disabled || u.tv !== p.tv) return null;
  if (!u.lastSeen || Date.now() - u.lastSeen > 5 * 60e3) { u.lastSeen = Date.now(); await putUser(u); }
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
async function listJSON(prefix) {
  const st = items();
  const { blobs } = await st.list({ prefix });
  return (await Promise.all(blobs.map((b) => st.get(b.key, { type: "json" })))).filter(Boolean);
}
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

/* ---------- voting on workouts and holidays ---------- */
async function castVote(kind, key, u, b, cfg, ctx) {
  const v = b.v === "up" || b.v === "down" ? b.v : null;
  const members = await activeMembers();
  let before = null, after = null, owner = null;
  const item = await update(items(), key, (cur) => {
    if (!cur) throw Object.assign(new Error("Not found"), { status: 404 });
    if (cur.user === u.username) throw Object.assign(new Error("You can't vote on your own"), { status: 400 });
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
  if (before !== after && after !== "pending") {
    const label = kind === "w" ? `${item.activity} post` : `time off (${item.from} to ${item.to})`;
    ctx.later(notify([owner], {
      title: after === "approved" ? "Approved ✅" : "Not approved ❌",
      body: after === "approved" ? `Your ${label} was approved.` : `Your ${label} was turned down.`,
      url: kind === "w" ? "/#feed" : "/#holidays", tag: "dec-" + item.id,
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
async function recheckPending(cfg) {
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
  }
}

/* ---------- router ---------- */
export default async (req, context) => {
  const pending = [];
  const ctx = { later: (p) => { if (context && typeof context.waitUntil === "function") context.waitUntil(p); else pending.push(p); } };
  try {
    const res = await route(req, ctx);
    if (pending.length) await Promise.allSettled(pending);
    return res;
  } catch (e) {
    if (pending.length) await Promise.allSettled(pending);
    if (e.status) return fail(e.status, e.message);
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
      await putUser(u);
    }
    if (!u || u.disabled) { hashPw(pw, "timing-pad"); return fail(401, "Wrong username or password"); }
    if (u.lockUntil && u.lockUntil > Date.now()) return fail(429, "Too many attempts. Try again in 15 minutes.");
    if (!checkPw(u, pw)) {
      u.fails = (u.fails || 0) + 1;
      if (u.fails >= 8) { u.lockUntil = Date.now() + 15 * 60e3; u.fails = 0; }
      await putUser(u);
      return fail(401, "Wrong username or password");
    }
    u.fails = 0; u.lockUntil = 0; u.lastSeen = Date.now(); await putUser(u);
    return json({ user: pubMember(u) }, 200, { "set-cookie": sessionCookie(req, issue(u)) });
  }
  if (parts[0] === "logout") return json({ ok: true }, 200, { "set-cookie": sessionCookie(req, "") });

  const u = await auth(req);
  if (!u) return fail(401, "Please log in");
  const cfg = await getCfg();
  const today = localDate(cfg.tz);
  const isAdmin = u.role === "admin";

  if (parts[0] === "me" && m === "GET") return json({ user: pubMember(u) });

  /* ----- everything the app needs on load ----- */
  if (parts[0] === "state" && m === "GET") {
    await closeExpiredTimeOff();
    const [members, workouts, holidays, events, days, pushRec] = await Promise.all([
      activeMembers(), workoutsFor(monthsBack(today, 2)), listJSON("h/"), listJSON("e/"), allDayIndexes(),
      pushStore().get(u.username, { type: "json" }),
    ]);
    const cutoff = addDays(today, -14);
    return json({
      me: pubMember(u), today, cfg,
      members: members.map(pubMember),
      workouts, holidays: holidays.sort((a, b) => (a.from < b.from ? 1 : -1)),
      events: events.filter((e) => e.date >= cutoff).sort((a, b) => (a.date + a.time < b.date + b.time ? -1 : 1)),
      days,
      push: { subs: (pushRec && pushRec.subs || []).length, prefs: { ...PREFS, ...((pushRec && pushRec.prefs) || {}) } },
    });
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
    if (b.name !== undefined) { const n = str(b.name, 30); if (!n) return fail(400, "Name can't be empty"); u.name = n; }
    if (b.color && COLORS.includes(b.color)) u.color = b.color;
    let cookie = {};
    if (b.next !== undefined) {
      if (!checkPw(u, String(b.current || ""))) return fail(400, "Current password is wrong");
      const next = String(b.next || "");
      if (next.length < 8) return fail(400, "Use at least 8 characters");
      Object.assign(u, newCreds(next)); u.tv = (u.tv || 1) + 1;
      cookie = { "set-cookie": sessionCookie(req, issue(u)) };
    }
    await putUser(u);
    return json({ user: pubMember(u) }, 200, cookie);
  }

  /* ----- photos ----- */
  if (parts[0] === "photo" && m === "GET" && ID.test(parts[1] || "")) {
    const r = await photos().getWithMetadata(parts[1], { type: "arrayBuffer" });
    if (!r) return fail(404, "Not found");
    return new Response(r.data, { headers: { "content-type": (r.metadata && r.metadata.type) || "image/jpeg", "cache-control": "private, max-age=31536000, immutable" } });
  }

  /* ----- workouts ----- */
  if (parts[0] === "workouts" && m === "POST" && parts.length === 1) {
    const b = await readBody(req, 3_600_000);
    const activity = str(b.activity, 40) || "Workout", date = String(b.date || today);
    if (!validDate(date)) return fail(400, "Pick a date");
    const back = daysBetween(date, today);
    // live photos only, so posts are for today; a photo taken just before midnight still counts for that day
    if (!(back === 0 || (back === 1 && localMinutes(cfg.tz) < 15))) return fail(400, "Posts are for today only. Take a new photo.");
    const { buf, type } = parsePhoto(b.photo);
    const mins = Math.max(0, Math.min(600, Math.round(+b.minutes || 0)));
    const members = await activeMembers();
    const photo = rid();
    await photos().set(photo, buf, { metadata: { type, user: u.username } });
    const w = {
      id: `${date}_${rid()}`, user: u.username, activity, date, minutes: mins || null, note: str(b.note, 280),
      takenAt: Number.isFinite(+b.takenAt) ? Math.min(+b.takenAt, Date.now()) : Date.now(),
      photo, created: Date.now(), votes: {}, status: "pending",
    };
    w.status = decide(w, members.filter((x) => x.username !== u.username).length, cfg);
    await items().setJSON(wKey(w.id), w);
    if (w.status === "approved") await setDayCount(u.username, date, +1);
    else ctx.later(notify(members.filter((x) => x.username !== u.username).map((x) => x.username), {
      title: `${u.name || u.username} logged ${activity}`, body: "Check the photo and approve it 👀", url: "/#feed", tag: "w-" + w.id,
    }));
    return json({ workout: w });
  }
  if (parts[0] === "workouts" && WID.test(parts[1] || "")) {
    const key = wKey(parts[1]);
    if (parts[2] === "vote" && m === "POST") return json({ workout: await castVote("w", key, u, await readBody(req), cfg, ctx) });
    if (m === "DELETE" && !parts[2]) {
      const w = await items().get(key, { type: "json" });
      if (!w) return fail(404, "Not found");
      if (w.user !== u.username && !isAdmin) return fail(403, "Only the person who logged it (or an admin) can delete it");
      await items().delete(key);
      await photos().delete(w.photo).catch(() => {});
      if (w.status === "approved") await setDayCount(w.user, w.date, -1);
      return json({ ok: true });
    }
  }

  /* ----- holidays ----- */
  if (parts[0] === "holidays" && m === "POST" && parts.length === 1) {
    const b = await readBody(req);
    const from = String(b.from || ""), to = String(b.to || "");
    const kind = ["holiday", "ill", "injury"].includes(b.kind) ? b.kind : "holiday";
    if (!validDate(from) || !validDate(to)) return fail(400, "Pick the dates");
    if (to < from) return fail(400, "The end date is before the start date");
    if (daysBetween(today, from) < -7) return fail(400, "A holiday can start at most 7 days ago");
    if (daysBetween(today, from) > 365) return fail(400, "That's more than a year away");
    const len = daysBetween(from, to) + 1;
    const maxLen = Math.min(14, +cfg.maxHoliday || 14);
    if (len > maxLen) return fail(400, `Time off can be at most ${maxLen} days`);
    const mine = (await listJSON("h/")).filter((h) => h.user === u.username && h.status !== "denied");
    if (mine.some((h) => !(to < h.from || from > h.to))) return fail(400, "That overlaps a holiday you've already added");
    const members = await activeMembers();
    const h = { id: rid(), user: u.username, kind, from, to, reason: str(b.reason, 200), created: Date.now(), votes: {}, status: "pending" };
    h.status = decideTimeOff(h, members.filter((x) => x.username !== u.username).length);
    await items().setJSON("h/" + h.id, h);
    if (h.status === "pending") ctx.later(notify(members.filter((x) => x.username !== u.username).map((x) => x.username), {
      title: `${u.name || u.username} asked for time off`, body: `${{ holiday: "Holiday", ill: "Illness", injury: "Injury" }[kind]}, ${from} to ${to}. Vote within 48 hours.`, url: "/#holidays", tag: "h-" + h.id,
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
    const e = {
      id: rid(), by: u.username, activity, date, time, place: str(b.place, 80), note: str(b.note, 280),
      created: Date.now(), responses: { [u.username]: { r: "going", at: Date.now() } }, history: [],
    };
    const members = await activeMembers();
    const others = members.filter((x) => x.username !== u.username).map((x) => x.username);
    e.pings = Object.fromEntries(others.map((n) => [n, Date.now()])); // reminders/hour until each replies
    await items().setJSON("e/" + e.id, e);
    ctx.later(notify(others, {
      title: `${u.name || u.username} suggested ${activity}. Are you in?`, body: `${date}${time ? " at " + time : ""}${e.place ? " · " + e.place : ""}. Tap to reply.`, url: "/#plans", tag: "e-" + e.id, renotify: true, sticky: true,
    }));
    return json({ event: e });
  }
  if (parts[0] === "events" && ID.test(parts[1] || "")) {
    const key = "e/" + parts[1];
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
    if (!isAdmin) return fail(403, "Admins only");
    if (parts[1] === "users" && m === "GET" && !parts[2]) {
      const list = await allUsers();
      return json({ users: list.map((x) => ({ ...pubMember(x), disabled: !!x.disabled, lastSeen: x.lastSeen || 0 })).sort((a, b) => a.created - b.created) });
    }
    if (parts[1] === "users" && m === "POST" && !parts[2]) {
      const b = await readBody(req);
      const name = str(b.username, 40).toLowerCase(), pw = String(b.password || "");
      if (!UNAME.test(name)) return fail(400, "Username: 3–32 lowercase letters, numbers, dots, dashes or underscores");
      if (pw.length < 8) return fail(400, "Password: at least 8 characters");
      if (await getUser(name)) return fail(400, "That username is taken");
      const nu = { username: name, name: str(b.name, 30) || name, role: b.role === "admin" ? "admin" : "member", ...newCreds(pw), created: Date.now(), tv: 1, color: await newColor() };
      await putUser(nu);
      return json({ user: pubMember(nu) });
    }
    if (parts[1] === "users" && parts[2]) {
      const t = await getUser(parts[2]);
      if (!t) return fail(404, "No such user");
      if (m === "DELETE") {
        if (t.username === u.username) return fail(400, "You can't delete yourself");
        await users().delete("u:" + t.username);
        await pushStore().delete(t.username).catch(() => {});
        await recheckPending(cfg);
        return json({ ok: true });
      }
      if (m === "POST") {
        const b = await readBody(req);
        if (b.password !== undefined) { if (String(b.password).length < 8) return fail(400, "Password: at least 8 characters"); Object.assign(t, newCreds(String(b.password))); t.tv = (t.tv || 1) + 1; t.fails = 0; t.lockUntil = 0; }
        if (typeof b.disabled === "boolean") { if (t.username === u.username) return fail(400, "You can't disable yourself"); t.disabled = b.disabled; t.tv = (t.tv || 1) + 1; }
        if (b.role === "admin" || b.role === "member") { if (t.username === u.username && b.role !== "admin") return fail(400, "You can't remove your own admin role"); t.role = b.role; }
        if (b.name !== undefined) t.name = str(b.name, 30) || t.username;
        await putUser(t);
        if (typeof b.disabled === "boolean") await recheckPending(cfg);
        return json({ user: { ...pubMember(t), disabled: !!t.disabled } });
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
      await settings().setJSON("config", next);
      if (next.need < cfg.need) await recheckPending(next);
      return json({ cfg: next });
    }
  }

  return fail(404, "Not found");
}

export const config = { path: "/api/*" };
