// Shared helpers for Squad Streak: storage, settings, dates, approvals, push fan-out.
import { getStore } from "@netlify/blobs";
import { pushUser } from "./push.mjs";

export const users = () => getStore({ name: "squad-users", consistency: "strong" });
export const items = () => getStore({ name: "squad-items", consistency: "strong" });
export const photos = () => getStore({ name: "squad-photos", consistency: "strong" });
export const index = () => getStore({ name: "squad-index", consistency: "strong" });
export const settings = () => getStore({ name: "squad-settings", consistency: "strong" });

export const DEFAULT_CFG = {
  groupName: "Squad Streak",
  need: 1,          // approvals needed (capped at the number of other members)
  restDays: 1,      // rest days allowed per Mon–Sun week without breaking a streak
  backDays: 1,      // how many days back a workout can be logged (1 = today or yesterday)
  maxHoliday: 21,   // longest holiday in days
  tz: "Europe/London",
};
export async function getCfg() {
  return { ...DEFAULT_CFG, ...((await settings().get("config", { type: "json" })) || {}) };
}

/* ---------- dates ---------- */
export function localDate(tz, offsetDays = 0) {
  const d = new Date(Date.now() + offsetDays * 86400e3);
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-GB", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" })
    .formatToParts(d).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}`;
}
export function localHour(tz) {
  return +new Intl.DateTimeFormat("en-GB", { timeZone: tz, hour: "2-digit", hourCycle: "h23" }).format(new Date());
}
export const DATE = /^\d{4}-\d{2}-\d{2}$/;
export const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
export const validDate = (s) => DATE.test(s || "") && !isNaN(Date.parse(s + "T00:00:00Z")) && new Date(s + "T00:00:00Z").toISOString().slice(0, 10) === s;
export function addDays(s, n) { const d = new Date(s + "T12:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); }
export const daysBetween = (a, b) => Math.round((Date.parse(b + "T12:00:00Z") - Date.parse(a + "T12:00:00Z")) / 86400e3);

/* ---------- read-modify-write with retry on concurrent edits ---------- */
export async function update(store, key, fn, tries = 6) {
  for (let i = 0; i < tries; i++) {
    const cur = await store.getWithMetadata(key, { type: "json" });
    const next = await fn(cur ? cur.data : null);
    if (next === undefined) return cur ? cur.data : null; // no change
    if (next === null) { await store.delete(key); return null; }
    let res;
    try {
      res = !cur ? await store.setJSON(key, next, { onlyIfNew: true })
        : cur.etag ? await store.setJSON(key, next, { onlyIfMatch: cur.etag })
        : await store.setJSON(key, next); // no etag (local dev store): plain write
    } catch (e) {
      // older/local stores without conditional writes: fall back to a plain write
      await store.setJSON(key, next); return next;
    }
    if (!res || res.modified !== false) return next;
    await new Promise((r) => setTimeout(r, 40 + Math.random() * 120));
  }
  throw Object.assign(new Error("Busy, please try again"), { status: 409 });
}

/* ---------- members ---------- */
export async function allUsers() {
  const { blobs } = await users().list({ prefix: "u:" });
  const out = await Promise.all(blobs.map((b) => users().get(b.key, { type: "json" })));
  return out.filter(Boolean);
}
export const activeMembers = async () => (await allUsers()).filter((u) => !u.disabled);
export const pubMember = (u) => ({ username: u.username, name: u.name || u.username, role: u.role, color: u.color || null, created: u.created || 0 });

/* ---------- approvals ---------- */
// Approved when approvals reach the target; rejected when denials reach it and outnumber approvals.
export function decide(item, otherCount, cfg) {
  const need = Math.max(0, Math.min(+cfg.need || 0, otherCount));
  if (need === 0) return "approved";
  const v = Object.values(item.votes || {});
  const up = v.filter((x) => x.v === "up").length, down = v.filter((x) => x.v === "down").length;
  if (down >= need && down > up) return "denied";
  if (up >= need) return "approved";
  return "pending";
}

/* ---------- workout-day index (for streaks across all history) ---------- */
export async function setDayCount(user, date, delta) {
  await update(index(), "days/" + user, (cur) => {
    const d = (cur && cur.d) || {};
    const n = Math.max(0, (d[date] || 0) + delta);
    if (n) d[date] = n; else delete d[date];
    return { d };
  });
}
export async function allDayIndexes() {
  const { blobs } = await index().list({ prefix: "days/" });
  const out = {};
  await Promise.all(blobs.map(async (b) => { const v = await index().get(b.key, { type: "json" }); out[b.key.slice(5)] = (v && v.d) || {}; }));
  return out;
}

/* ---------- keys ---------- */
export const rid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
export const wKey = (id) => `w/${id.slice(0, 7)}/${id}`;   // workout ids start with their date
export const WID = /^\d{4}-\d{2}-\d{2}_[a-z0-9]{6,20}$/;
export const ID = /^[a-z0-9]{6,20}$/;

/* ---------- push fan-out ---------- */
export async function notify(usernames, msg) {
  await Promise.allSettled([...new Set(usernames)].map((n) => pushUser(n, msg).catch(() => 0)));
}
