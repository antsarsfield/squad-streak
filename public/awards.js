// Monthly awards, worked out the same way by the app (this month so far) and the server (last month's winners).
import { daysIn, runs } from "./streak.js";

export const AWARDS = {
  mvp: { t: "MVP", d: "Most sessions" },
  con: { t: "Most consistent", d: "Longest streak in the month" },
  cb: { t: "Comeback", d: "Biggest jump from last month" },
  hype: { t: "Hype man", d: "Most reactions and comments given" },
};
const addDays = (s, n) => { const d = new Date(s + "T12:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const between = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5) + 1;
export const monthEnd = (month) => { const d = new Date(month + "-01T12:00:00Z"); d.setUTCMonth(d.getUTCMonth() + 1); d.setUTCDate(0); return d.toISOString().slice(0, 10); };

// users: usernames. days: { user: { date: count } }. posts: that month's posts. Returns [{ k, user, stat }], skipping awards nobody earned.
export function monthlyAwards({ month, today, users, days, holidays, posts, restDays }) {
  const from = month + "-01", last = monthEnd(month), to = last < today ? last : today;
  const prevEnd = addDays(from, -1), prevFrom = prevEnd.slice(0, 7) + "-01";
  // part-way through a month, compare with the same number of days last month
  const prevTo = to === last ? prevEnd : [addDays(prevFrom, between(from, to) - 1), prevEnd].sort()[0];
  const row = Object.fromEntries(users.map((u) => {
    const n = daysIn(days[u], from, to), before = daysIn(days[u], prevFrom, prevTo);
    const run = Math.max(0, ...runs(days[u] || {}, holidays.filter((h) => h.user === u), to, restDays)
      .map((r) => { const a = r.from > from ? r.from : from, b = r.to < to ? r.to : to; return a <= b ? between(a, b) : 0; }));
    const hype = posts.filter((p) => p.user !== u).reduce((a, p) => a + ((p.reactions || {})[u] ? 1 : 0) + (p.comments || []).filter((c) => c.user === u).length, 0);
    return [u, { n, run, jump: n - before, hype }];
  }));
  const pick = (k, f, tie, stat) => {
    const u = users.filter((x) => row[x][f] > 0).sort((a, b) => row[b][f] - row[a][f] || row[b][tie] - row[a][tie])[0];
    return u ? { k, user: u, stat: stat(row[u][f]) } : null;
  };
  const s = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;
  return [
    pick("mvp", "n", "run", (n) => s(n, "session")), pick("con", "run", "n", (n) => `${n}-day streak`),
    pick("cb", "jump", "n", (n) => `+${s(n, "session")}`), pick("hype", "hype", "n", (n) => `${n} given`),
  ].filter(Boolean);
}
