// Streak maths, shared by the app (browser) and the tests (Node).
// A day counts if the person has an approved workout or is on an approved holiday.
// A streak always starts with a workout: time off keeps a streak going but can't start one.
// Each Monday–Sunday week also allows `restDays` uncounted days without breaking the streak.
// Today never breaks a streak: it is still open until midnight.

const DAY = 86400e3;
const toN = (s) => Math.floor(Date.parse(s + "T12:00:00Z") / DAY);
const toS = (n) => new Date(n * DAY).toISOString().slice(0, 10);
const weekOf = (n) => Math.floor((n + 3) / 7); // day 0 (1970-01-01) was a Thursday, so +3 makes weeks start on Monday

export function coveredDays(workoutDays, holidays) {
  const set = new Set(Object.keys(workoutDays || {}).filter((d) => workoutDays[d] > 0));
  const hol = new Set();
  for (const h of holidays || []) {
    if (h.status !== "approved") continue;
    for (let n = toN(h.from), end = toN(h.to); n <= end; n++) hol.add(toS(n));
  }
  return { workouts: set, holidays: hol };
}

// Returns { current, best, restLeft, todayDone } for one person. todayDone means trained today (not time off).
export function streak(workoutDays, holidays, today, restDays = 1) {
  const { workouts, holidays: hol } = coveredDays(workoutDays, holidays);
  const all = [...workouts, ...hol].sort();
  const t = toN(today);
  if (!all.length) return { current: 0, best: 0, restLeft: restDays, todayDone: false };
  let run = 0, best = 0, wk = null, rest = 0;
  for (let n = toN(all[0]); n <= t; n++) {
    if (weekOf(n) !== wk) { wk = weekOf(n); rest = 0; }
    const s = toS(n);
    if (workouts.has(s) || (run > 0 && hol.has(s))) run++;
    else if (n === t || hol.has(s)) { /* today is still open */ }
    else if (run > 0 && rest < restDays) { rest++; run++; }
    else run = 0;
    best = Math.max(best, run);
  }
  // rest days left this week (today not yet counted against it)
  return { current: run, best, restLeft: Math.max(0, restDays - rest), todayDone: workouts.has(today) };
}

// A post that is still waiting for votes holds the streak until the group decides, so nobody loses a
// streak because their friends were asleep. It doesn't count for badges, goals or challenges.
export function withPending(dayMap, posts, today) {
  const held = (posts || []).filter((w) => w.status === "pending" && w.date < today && !((dayMap || {})[w.date] > 0));
  if (!held.length) return dayMap || {};
  const out = { ...dayMap }; for (const w of held) out[w.date] = 1;
  return out;
}

// Group streak: days in a row that everyone's streak has been alive. People count from their first ever post,
// so someone new joining doesn't reset it, but anyone breaking a streak does.
export function groupStreak(members, days, holidays, today, restDays = 2) {
  let limit = Infinity, longest = 0;
  for (const u of members) {
    const mine = holidays.filter((h) => h.user === u), trained = Object.keys(days[u] || {}).filter((d) => days[u][d] > 0).sort();
    if (!trained.length) continue; // hasn't started yet
    const { current } = streak(days[u], mine, today, restDays);
    longest = Math.max(longest, current);
    const live = runs(days[u], mine, today, restDays).find((r) => r.live);
    if (!live || live.from > trained[0]) limit = Math.min(limit, current);
  }
  return Math.min(limit, longest);
}

// Approved training days per person between two dates (inclusive).
export function daysIn(dayMap, from, to) {
  return Object.keys(dayMap || {}).filter((d) => dayMap[d] > 0 && d >= from && d <= to).length;
}

// Every streak someone has had, oldest first: { from, to, len }. The last one is the current streak
// if it is still alive. Rest days inside a streak count; a streak ends on its last covered day.
export function runs(workoutDays, holidays, today, restDays = 2) {
  const { workouts, holidays: hol } = coveredDays(workoutDays, holidays);
  const covered = (s) => workouts.has(s) || hol.has(s);
  const all = [...workouts, ...hol].sort();
  if (!all.length) return [];
  const out = []; let cur = null, wk = null, rest = 0;
  const t = toN(today);
  for (let n = toN(all[0]); n <= t; n++) {
    if (weekOf(n) !== wk) { wk = weekOf(n); rest = 0; }
    const s = toS(n);
    if (workouts.has(s) || (cur && hol.has(s))) { if (!cur) cur = { from: s, to: s, len: 0 }; cur.to = s; cur.len = n - toN(cur.from) + 1; }
    else if (n === t || hol.has(s)) { /* today is still open; time off with no streak changes nothing */ }
    else if (cur && rest < restDays) { rest++; }
    else if (cur) { out.push(cur); cur = null; }
  }
  if (cur) {
    const s = streak(workoutDays, holidays, today, restDays);
    if (s.current > 0) { cur.live = true; cur.len = s.current; cur.to = covered(today) ? today : toS(t - 1); }
    out.push(cur);
  }
  return out;
}

export const _test = { toN, toS, weekOf };

/* ---------- streak freezes ---------- */
// One freeze is earned for every `every` training days. A freeze covers the day it's used on; if you end up
// training that day after all, you get it back.
export function freezes(dayMap, holidays, every) {
  const total = Object.values(dayMap || {}).filter((n) => n > 0).length;
  const used = (holidays || []).filter((h) => h.kind === "freeze" && h.status === "approved" && !((dayMap || {})[h.from] > 0)).length;
  return { left: Math.max(0, Math.floor(total / every) - used), next: every - (total % every) };
}

/* ---------- flagged posts ---------- */
// A flagged post still counts. If nobody checks it within 24 hours the flag lapses and it carries on counting.
export const FLAG_WINDOW = 24 * 3600e3;
export const flagOpen = (w, now = Date.now()) => !!(w && w.flag && w.status === "approved" && now - w.flag.at < FLAG_WINDOW);
