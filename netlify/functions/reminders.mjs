// Hourly: nudges anyone who hasn't logged a workout today (and isn't on holiday)
// at the hour they picked (default 19:00, UK time). Each person gets at most one a day.
import { pushStore, pushUser } from "../lib/push.mjs";
import { getCfg, localDate, localHour, items, activeMembers } from "../lib/core.mjs";

export async function runReminders() {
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
  const n = await runReminders();
  console.log("reminders sent:", n);
};

export const config = { schedule: "5 * * * *" };
