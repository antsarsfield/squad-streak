// Streak maths, shared by the app (browser) and the tests (Node).
// A day counts if the person has an approved workout or is on an approved holiday.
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

// Returns { current, best, restLeft, todayDone } for one person.
export function streak(workoutDays, holidays, today, restDays = 1) {
  const { workouts, holidays: hol } = coveredDays(workoutDays, holidays);
  const covered = (s) => workouts.has(s) || hol.has(s);
  const all = [...workouts, ...hol].sort();
  const t = toN(today);
  if (!all.length) return { current: 0, best: 0, restLeft: restDays, todayDone: false };
  let run = 0, best = 0, wk = null, rest = 0;
  for (let n = toN(all[0]); n <= t; n++) {
    if (weekOf(n) !== wk) { wk = weekOf(n); rest = 0; }
    const s = toS(n);
    if (covered(s)) run++;
    else if (n === t) { /* today is still open */ }
    else if (run > 0 && rest < restDays) { rest++; run++; }
    else run = 0;
    best = Math.max(best, run);
  }
  // rest days left this week (today not yet counted against it)
  return { current: run, best, restLeft: Math.max(0, restDays - rest), todayDone: covered(today) };
}

// Group streak: days in a row that everyone's streak has been alive, i.e. the shortest current streak.
export function groupStreak(members, days, holidays, today, restDays = 2) {
  if (!members.length) return 0;
  return Math.min(...members.map((u) => streak(days[u] || {}, holidays.filter((h) => h.user === u), today, restDays).current));
}

// Approved training days per person between two dates (inclusive).
export function daysIn(dayMap, from, to) {
  return Object.keys(dayMap || {}).filter((d) => dayMap[d] > 0 && d >= from && d <= to).length;
}

export const _test = { toN, toS, weekOf };
