// Runs every 15 minutes. Two jobs:
// 1. Plan chasers: anyone who hasn't replied to an upcoming session gets a reminder every hour
//    until they reply (I'm in, can't go or another time), the session starts or it's cancelled.
//    No chasers between 22:00 and 08:00 UK time; they pick up again in the morning.
// 2. Streak nudge: anyone who hasn't logged a workout today (and isn't on holiday) gets one nudge
//    at the hour they picked (default 19:00).
import { pushStore, pushUser } from "../lib/push.mjs";
import { getCfg, localDate, localHour, items, activeMembers, update } from "../lib/core.mjs";

const HOUR = 60 * 60e3;
export const QUIET = { from: 22, to: 8 };

function localStamp(tz, now) {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-GB", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
    .formatToParts(new Date(now)).map((x) => [x.type, x.value]));
  return { stamp: `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}`, hour: +p.hour };
}
const when = (e) => {
  const d = new Date(e.date + "T12:00:00Z").toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
  return d + (e.time ? " at " + e.time : "");
};

// Who still needs chasing for one session, given the time now. Pure, so it's easy to test.
export function dueChasers(e, members, now, nowStamp) {
  if (`${e.date} ${e.time || "23:59"}` <= nowStamp) return []; // already started or past
  const R = e.responses || {}, P = e.pings || {};
  return members.filter((u) => u !== e.by && !R[u] && now - (P[u] || 0) >= HOUR);
}

export async function runPlanChasers(now = Date.now(), send = pushUser) {
  const cfg = await getCfg();
  const { stamp, hour } = localStamp(cfg.tz, now);
  if (hour >= QUIET.from || hour < QUIET.to) return 0;
  const members = (await activeMembers()).map((m) => m.username);
  const names = Object.fromEntries((await activeMembers()).map((m) => [m.username, m.name || m.username]));
  const st = items();
  const { blobs } = await st.list({ prefix: "e/" });
  let sent = 0;
  for (const { key } of blobs) {
    const e = await st.get(key, { type: "json" });
    if (!e) continue;
    const due = dueChasers(e, members, now, stamp);
    if (!due.length) continue;
    // record the ping first so a slow push never causes a double reminder
    await update(st, key, (cur) => { if (!cur) return undefined; cur.pings = cur.pings || {}; for (const u of due) cur.pings[u] = now; return cur; });
    for (const u of due) {
      sent += await send(u, {
        title: `Still need your answer: ${e.activity}`,
        body: `${names[e.by] || e.by} suggested ${e.activity} on ${when(e)}${e.place ? " · " + e.place : ""}. Tap to say if you're in.`,
        url: "/#plans", tag: "e-" + e.id, renotify: true,
      });
    }
  }
  return sent;
}

export async function runStreakNudges() {
  const cfg = await getCfg();
  const today = localDate(cfg.tz), hour = localHour(cfg.tz);
  const members = new Set((await activeMembers()).map((m) => m.username));
  const { blobs } = await pushStore().list();
  const due = [];
  for (const { key } of blobs) {
    if (!members.has(key)) continue;
    const rec = await pushStore().get(key, { type: "json" });
    const p = { remind: true, hour: 19, ...((rec && rec.prefs) || {}) };
    if (!rec || !rec.subs || !rec.subs.length || !p.remind || hour < p.hour || rec.lastNudge === today) continue;
    due.push([key, rec]);
  }
  if (!due.length) return 0;
  const st = items();
  const { blobs: todays } = await st.list({ prefix: `w/${today.slice(0, 7)}/${today}_` });
  const logged = new Set();
  for (const b of todays) { const w = await st.get(b.key, { type: "json" }); if (w && w.status !== "denied") logged.add(w.user); }
  const { blobs: hs } = await st.list({ prefix: "h/" });
  for (const b of hs) { const h = await st.get(b.key, { type: "json" }); if (h && h.status === "approved" && h.from <= today && h.to >= today) logged.add(h.user); }
  let sent = 0;
  for (const [name, rec] of due) {
    rec.lastNudge = today;
    await pushStore().setJSON(name, rec);
    if (logged.has(name)) continue;
    sent += await pushUser(name, { title: "Your streak is at risk 🔥", body: "No workout logged today yet. Even a quick walk counts.", url: "/#log", tag: "nudge" });
  }
  return sent;
}

export default async () => {
  const a = await runPlanChasers();
  const b = await runStreakNudges();
  console.log("plan chasers sent:", a, "streak nudges sent:", b);
};

export const config = { schedule: "*/15 * * * *" };
