// Social features: milestones and badges, group streak, weekly recap, monthly winner,
// challenges and recurring plans. Used by the API and the scheduled reminders function.
import { BADGES } from "../../public/badges.js";
import { streak, groupStreak, daysIn } from "../../public/streak.js";
import { monthlyAwards } from "../../public/awards.js";
import { items, index, settings, getCfg, localDate, activeMembers, allDayIndexes, update, rid, notify, addDays, setDayCount, listItems, listAll } from "./core.mjs";

export { listItems };
export const allBadges = async () => Object.fromEntries((await listAll(index(), "badges/")).map(({ key, value }) => [key.slice(7), value]));
const weekStart = (s) => { const d = new Date(s + "T12:00:00Z"); return addDays(s, -((d.getUTCDay() + 6) % 7)); };

// Gives a badge (once, or again for repeatable ones), posts a celebration card in the feed and tells the group.
export async function award(user, badge, text, later, extra = {}) {
  const b = BADGES[badge]; if (!b) return false;
  const repeat = badge === "month" || badge === "challenge";
  let isNew = false;
  await update(index(), "badges/" + user, (cur) => {
    cur = cur || {};
    if (cur[badge] && !repeat) return undefined;
    cur[badge] = { at: Date.now(), n: ((cur[badge] && cur[badge].n) || 0) + 1 };
    isNew = true; return cur;
  });
  if (!isNew) return false;
  const card = { id: rid(), kind: "milestone", user, badge, text, created: Date.now(), reactions: {}, comments: [], ...extra };
  await items().setJSON("m/" + card.id, card);
  const members = (await activeMembers()).map((m) => m.username);
  later(notify(members, { title: `${b.e} ${text}`, body: "Tap to give them some love.", url: "/#post/m/" + card.id, tag: "m-" + card.id }));
  return true;
}

// Called whenever someone's approved days or time off change.
export async function checkMilestones(user, later) {
  const cfg = await getCfg(), today = localDate(cfg.tz);
  const [dayIdx, hols, members] = await Promise.all([index().get("days/" + user, { type: "json" }), listItems("h/"), activeMembers()]);
  const days = (dayIdx && dayIdx.d) || {};
  const name = (members.find((m) => m.username === user) || {}).name || user;
  const total = Object.values(days).filter((n) => n > 0).length;
  const s = streak(days, hols.filter((h) => h.user === user), today, cfg.restDays);
  if (total >= 1) await award(user, "first", `${name} posted their first snap`, later);
  for (const [k, b] of Object.entries(BADGES)) {
    if (b.streak && s.current >= b.streak) await award(user, k, `${name} hit a ${b.streak}-day streak`, later);
    if (b.total && total >= b.total) await award(user, k, `${name} reached ${b.total} sessions`, later);
  }
}

// Remembers the group's best streak so it can be shown next to the current one.
export async function groupStreakInfo(members, days, holidays, today, restDays) {
  const current = groupStreak(members, days, holidays, today, restDays);
  const rec = await update(settings(), "group", (cur) => (!cur || current > (cur.best || 0) ? { best: current, at: Date.now() } : undefined));
  return { current, best: Math.max(current, (rec && rec.best) || 0) };
}

/* ---------- scheduled jobs (run from reminders.mjs every 15 minutes) ---------- */
const jobKey = () => settings();
async function doOnce(name, value, fn) {
  let go = false;
  await update(jobKey(), "jobs", (cur) => { cur = cur || {}; if (cur[name] === value) return undefined; cur[name] = value; go = true; return cur; });
  if (!go) return false;
  try { await fn(); } catch (e) {
    // it failed part way: clear the mark so the next run tries again
    await update(jobKey(), "jobs", (cur) => { if (!cur || cur[name] !== value) return undefined; delete cur[name]; return cur; });
    throw e;
  }
  return true;
}

// Sunday from 20:00: a recap card for the week, and a notification.
export async function weeklyRecap(now, later, force = false) {
  const cfg = await getCfg(), today = localDate(cfg.tz, 0);
  const hour = +new Intl.DateTimeFormat("en-GB", { timeZone: cfg.tz, hour: "2-digit", hourCycle: "h23" }).format(new Date(now));
  const dow = new Date(today + "T12:00:00Z").getUTCDay();
  if (!force && !(dow === 0 && hour >= 20)) return false;
  if (!force && cfg.off.includes("recap")) return false;
  const ws = weekStart(today);
  return doOnce("recap", ws, async () => {
    const [members, days, hols] = await Promise.all([activeMembers(), allDayIndexes(), listItems("h/")]);
    const us = members.map((m) => m.username);
    const rows = us.map((u) => ({ user: u, days: daysIn(days[u], ws, today), streak: streak(days[u] || {}, hols.filter((h) => h.user === u), today, cfg.restDays).current }))
      .sort((a, b) => b.days - a.days || b.streak - a.streak);
    const top = rows.filter((r) => r.days > 0 && r.days === rows[0].days).map((r) => r.user);
    const longest = rows.slice().sort((a, b) => b.streak - a.streak)[0];
    // photo of the week: the approved post with the most reactions
    const months = [...new Set([ws.slice(0, 7), today.slice(0, 7)])];
    const ws_ = (await Promise.all(months.map((m) => listItems(`w/${m}/`)))).flat().filter((w) => w.date >= ws && w.date <= today && w.status === "approved");
    const best = ws_.sort((a, b) => Object.keys(b.reactions || {}).length - Object.keys(a.reactions || {}).length || a.created - b.created)[0];
    const card = {
      id: "r" + ws.replace(/-/g, ""), kind: "recap", week: ws, to: today, rows, top, longest: longest && longest.streak ? longest : null,
      photo: best ? { id: best.id, photo: best.photo, user: best.user, reactions: Object.keys(best.reactions || {}).length } : null,
      group: groupStreak(us, days, hols, today, cfg.restDays), created: Date.now(), reactions: {}, comments: [],
    };
    await items().setJSON("m/" + card.id, card);
    const name = (u) => (members.find((m) => m.username === u) || {}).name || u;
    later(notify(us, { title: "Your week in the gym", body: top.length ? `${top.map(name).join(" & ")} trained most (${rows[0].days} day${rows[0].days === 1 ? "" : "s"}). Tap for the recap.` : "Tap for the recap.", url: "/#feed", tag: "recap" }));
  });
}

// On the 1st of each month: the person (or people) with the most training days last month get a badge.
export async function monthlyWinner(now, later) {
  const cfg = await getCfg(), today = localDate(cfg.tz);
  const last = addDays(today.slice(0, 8) + "01", -1), month = last.slice(0, 7);
  return doOnce("month", month, async () => {
    const [members, days] = await Promise.all([activeMembers(), allDayIndexes()]);
    const counts = members.map((m) => [m, daysIn(days[m.username], month + "-01", last)]).filter(([, n]) => n > 0);
    if (!counts.length) return;
    const max = Math.max(...counts.map(([, n]) => n));
    const label = new Date(last + "T12:00:00Z").toLocaleDateString("en-GB", { month: "long", timeZone: "UTC" });
    for (const [m, n] of counts.filter(([, n]) => n === max)) await award(m.username, "month", `${m.name || m.username} trained the most in ${label} (${n} days)`, later);
  });
}

// When a challenge's end date has passed: work out the winners and post the result.
export function challengeResult(c, days, members) {
  const rows = members.map((u) => ({ user: u, days: daysIn(days[u], c.from, c.to) })).sort((a, b) => b.days - a.days);
  const winners = c.type === "target" ? rows.filter((r) => r.days >= c.target).map((r) => r.user)
    : rows[0] && rows[0].days > 0 ? rows.filter((r) => r.days === rows[0].days).map((r) => r.user) : [];
  return { rows, winners, allMet: c.type === "target" && winners.length === members.length };
}
export async function finishChallenges(later) {
  const cfg = await getCfg(), today = localDate(cfg.tz);
  const open = (await listItems("c/")).filter((c) => !c.done && c.to < today);
  if (!open.length) return 0;
  const [members, days] = await Promise.all([activeMembers(), allDayIndexes()]);
  const us = members.map((m) => m.username), name = (u) => (members.find((m) => m.username === u) || {}).name || u;
  for (const c of open) {
    let claimed = false;
    await update(items(), "c/" + c.id, (cur) => { if (!cur || cur.done) return undefined; claimed = true; Object.assign(cur, challengeResult(cur, days, us), { done: true }); return cur; });
    if (!claimed) continue;
    const r = challengeResult(c, days, us);
    for (const w of r.winners) await award(w, "challenge", c.type === "target" ? `${name(w)} completed "${c.title}"` : `${name(w)} won "${c.title}"`, later, { challenge: c.id });
    if (!r.winners.length) later(notify(us, { title: `"${c.title}" has finished`, body: "Nobody hit it this time. Check the results.", url: "/#streaks", tag: "c-" + c.id }));
  }
  return open.length;
}

/* ---------- plans, including weekly repeats ---------- */
// Buttons on the notification itself, on phones that show them (Android).
export const planActions = (id) => [{ title: "I'm in", path: `events/${id}/respond`, body: { r: "going" }, done: "You're in 💪" }, { title: "Can't go", path: `events/${id}/respond`, body: { r: "no" }, done: "Told them you can't make it" }];
export async function createEvent({ by, byName, activity, date, time, place, note, series }, later) {
  const e = { id: rid(), by, activity, date, time: time || "", place: place || "", note: note || "", created: Date.now(), responses: { [by]: { r: "going", at: Date.now() } }, history: [], series: series || null };
  const members = await activeMembers();
  const others = members.filter((x) => x.username !== by).map((x) => x.username);
  e.pings = Object.fromEntries(others.map((n) => [n, Date.now()])); // hourly reminders until each replies
  await items().setJSON("e/" + e.id, e);
  later(notify(others, {
    title: `${byName || by} suggested ${activity}${series ? " (weekly)" : ""}. Are you in?`, body: `${date}${time ? " at " + time : ""}${place ? " · " + place : ""}. Tap to reply.`,
    url: "/#plans", tag: "e-" + e.id, renotify: true, sticky: true, actions: planActions(e.id),
  }));
  return e;
}
// Keeps exactly one upcoming session for each weekly plan: when one passes, the next week's is created.
export async function runSeries(later) {
  const cfg = await getCfg(), today = localDate(cfg.tz);
  const series = (await listItems("s/")).filter((s) => s.active);
  if (!series.length) return 0;
  const events = await listItems("e/"), members = await activeMembers();
  let made = 0;
  for (const s of series) {
    if (!members.some((m) => m.username === s.by)) continue;
    if (events.some((e) => e.series === s.id && e.date >= today)) continue;
    let next = addDays(s.last, 7); while (next < today) next = addDays(next, 7);
    let claimed = false;
    await update(items(), "s/" + s.id, (cur) => { if (!cur || !cur.active || cur.last >= next) return undefined; cur.last = next; claimed = true; return cur; });
    if (!claimed) continue;
    const byName = (members.find((m) => m.username === s.by) || {}).name;
    await createEvent({ ...s, by: s.by, byName, date: next, series: s.id }, later);
    made++;
  }
  return made;
}

/* ---------- training partners ---------- */
// A confirmed tag on an approved post counts as a training day for the tagged person too.
export async function syncCredit(key, later) {
  let diff = null, date = null;
  await update(items(), key, (cur) => {
    if (!cur) return undefined;
    const want = cur.status === "approved" ? Object.entries(cur.tags || {}).filter(([, v]) => v === "yes").map(([u]) => u) : [];
    const had = cur.credited || [];
    const add = want.filter((u) => !had.includes(u)), rem = had.filter((u) => !want.includes(u));
    if (!add.length && !rem.length) return undefined;
    diff = { add, rem }; date = cur.date; cur.credited = want; return cur;
  });
  if (!diff) return;
  for (const u of diff.add) { await setDayCount(u, date, +1); later(checkMilestones(u, later)); }
  for (const u of diff.rem) await setDayCount(u, date, -1);
}

/* ---------- group goals ---------- */
export function goalProgress(g, days, members, today) {
  const end = g.to < today ? g.to : today;
  return members.reduce((a, u) => a + daysIn(days[u], g.from, end), 0);
}
export async function checkGoals(later) {
  const cfg = await getCfg(), today = localDate(cfg.tz);
  const goals = (await listItems("g/")).filter((g) => !g.done);
  if (!goals.length) return;
  const [members, days] = await Promise.all([activeMembers(), allDayIndexes()]);
  const us = members.map((m) => m.username);
  for (const g of goals) {
    const total = goalProgress(g, days, us, today);
    const reached = !g.reachedAt && total >= g.target, ended = g.to < today;
    if (!reached && !ended) continue;
    let claimed = false;
    await update(items(), "g/" + g.id, (cur) => {
      if (!cur || cur.done) return undefined;
      if (reached && cur.reachedAt) return undefined;
      if (reached) cur.reachedAt = Date.now();
      if (ended) { cur.done = true; cur.final = total; }
      claimed = true; return cur;
    });
    if (!claimed) continue;
    if (reached || (ended && !g.reachedAt)) {
      const ok = total >= g.target;
      const text = ok ? `Squad goal smashed: ${g.target} workouts${g.title ? " · " + g.title : ""}` : `Squad goal missed: ${total} of ${g.target} workouts${g.title ? " · " + g.title : ""}`;
      const card = { id: rid(), kind: "milestone", emoji: ok ? "🎯" : "😬", text, goal: g.id, created: Date.now(), reactions: {}, comments: [] };
      await items().setJSON("m/" + card.id, card);
      later(notify(us, { title: text, body: ok ? "Everyone pushed for it. Nice work." : "Go again next month?", url: "/#streaks", tag: "g-" + g.id }));
    }
  }
}

/* ---------- monthly awards (on the 1st) ---------- */
export async function monthlyAwardsCard(later, force = false) {
  const cfg = await getCfg(), today = localDate(cfg.tz);
  if (!force && cfg.off.includes("awards")) return false;
  const month = addDays(today.slice(0, 8) + "01", -1).slice(0, 7);
  const run = async () => {
    const [members, days, holidays, posts] = await Promise.all([activeMembers(), allDayIndexes(), listItems("h/"), listItems(`w/${month}/`)]);
    const us = members.map((m) => m.username), awards = monthlyAwards({ month, today, users: us, days, holidays, posts, restDays: cfg.restDays });
    if (!awards.length) return;
    const label = new Date(month + "-15T12:00:00Z").toLocaleDateString("en-GB", { month: "long", timeZone: "UTC" });
    const card = { id: "aw" + month.replace("-", ""), kind: "awards", month, label, awards, created: Date.now(), reactions: {}, comments: [] };
    await items().setJSON("m/" + card.id, card);
    later(notify(us, { title: `${label} awards are in 🏆`, body: "Tap to watch the reveal.", url: "/#post/m/" + card.id, tag: "awards" }));
  };
  return force ? run() : doOnce("awards", month, run);
}

/* ---------- month in review (on the 1st) ---------- */
export async function monthlyReview(now, later, force = false) {
  const cfg = await getCfg(), today = localDate(cfg.tz);
  const last = addDays(today.slice(0, 8) + "01", -1), month = last.slice(0, 7), first = month + "-01";
  const run = async () => {
    const [members, days, hols, posts, events] = await Promise.all([activeMembers(), allDayIndexes(), listItems("h/"), listItems(`w/${month}/`), listItems("e/")]);
    const us = members.map((m) => m.username);
    const ok = posts.filter((w) => w.status === "approved");
    const rows = us.map((u) => ({
      user: u, days: daysIn(days[u], first, last),
      streak: streak(days[u] || {}, hols.filter((h) => h.user === u), last, cfg.restDays).current,
      kudos: ok.filter((w) => w.user === u).reduce((a, w) => a + Object.keys(w.reactions || {}).length, 0),
      sessions: events.filter((e) => e.date >= first && e.date <= last && (e.attended || []).includes(u)).length,
    })).sort((a, b) => b.days - a.days || b.streak - a.streak);
    const best = ok.slice().sort((a, b) => Object.keys(b.reactions || {}).length - Object.keys(a.reactions || {}).length)[0];
    const label = new Date(last + "T12:00:00Z").toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });
    const card = {
      id: "mr" + month.replace("-", ""), kind: "month", month, label, rows,
      total: rows.reduce((a, r) => a + r.days, 0), pbs: ok.filter((w) => w.pb).map((w) => ({ user: w.user, pb: w.pb })),
      sessions: events.filter((e) => e.date >= first && e.date <= last && (e.attended || []).length).length,
      photo: best ? { id: best.id, photo: best.photo, user: best.user, reactions: Object.keys(best.reactions || {}).length } : null,
      created: Date.now(), reactions: {}, comments: [],
    };
    if (!card.total) return; // nobody trained: no card
    await items().setJSON("m/" + card.id, card);
    later(notify(us, { title: `Your ${label.split(" ")[0]} in review`, body: `${card.total} workouts as a squad. Tap to see the month.`, url: "/#feed", tag: "month" }));
  };
  if (force) return run();
  return doOnce("review", month, run);
}
