// Social features: milestones and badges, group streak, weekly recap, monthly winner,
// challenges and recurring plans. Used by the API and the scheduled reminders function.
import { BADGES } from "../../public/badges.js";
import { streak, groupStreak, daysIn } from "../../public/streak.js";
import { items, index, settings, getCfg, localDate, activeMembers, allDayIndexes, update, rid, notify, addDays } from "./core.mjs";

export async function listItems(prefix) {
  const st = items(); const { blobs } = await st.list({ prefix });
  return (await Promise.all(blobs.map((b) => st.get(b.key, { type: "json" })))).filter(Boolean);
}
export async function allBadges() {
  const { blobs } = await index().list({ prefix: "badges/" });
  const out = {};
  await Promise.all(blobs.map(async (b) => { out[b.key.slice(7)] = (await index().get(b.key, { type: "json" })) || {}; }));
  return out;
}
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
  later(notify(members, { title: `${b.e} ${text}`, body: "Tap to give them some love.", url: "/#feed", tag: "m-" + card.id }));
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
  if (total >= 1) await award(user, "first", `${name} posted their first workout`, later);
  for (const [k, b] of Object.entries(BADGES)) {
    if (b.streak && s.current >= b.streak) await award(user, k, `${name} hit a ${b.streak}-day streak`, later);
    if (b.total && total >= b.total) await award(user, k, `${name} reached ${b.total} workouts`, later);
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
  if (go) await fn();
  return go;
}

// Sunday from 20:00: a recap card for the week, and a notification.
export async function weeklyRecap(now, later, force = false) {
  const cfg = await getCfg(), today = localDate(cfg.tz, 0);
  const hour = +new Intl.DateTimeFormat("en-GB", { timeZone: cfg.tz, hour: "2-digit", hourCycle: "h23" }).format(new Date(now));
  const dow = new Date(today + "T12:00:00Z").getUTCDay();
  if (!force && !(dow === 0 && hour >= 20)) return false;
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
    later(notify(us, { title: "Your week in Squad Streak", body: top.length ? `${top.map(name).join(" & ")} trained most (${rows[0].days} day${rows[0].days === 1 ? "" : "s"}). Tap for the recap.` : "Tap for the recap.", url: "/#feed", tag: "recap" }));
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
export async function createEvent({ by, byName, activity, date, time, place, note, series }, later) {
  const e = { id: rid(), by, activity, date, time: time || "", place: place || "", note: note || "", created: Date.now(), responses: { [by]: { r: "going", at: Date.now() } }, history: [], series: series || null };
  const members = await activeMembers();
  const others = members.filter((x) => x.username !== by).map((x) => x.username);
  e.pings = Object.fromEntries(others.map((n) => [n, Date.now()])); // hourly reminders until each replies
  await items().setJSON("e/" + e.id, e);
  later(notify(others, {
    title: `${byName || by} suggested ${activity}${series ? " (weekly)" : ""}. Are you in?`, body: `${date}${time ? " at " + time : ""}${place ? " · " + place : ""}. Tap to reply.`,
    url: "/#plans", tag: "e-" + e.id, renotify: true, sticky: true,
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
