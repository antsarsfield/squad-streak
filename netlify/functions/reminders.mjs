// Runs every 15 minutes. Two jobs:
// 1. Plan chasers: anyone who hasn't replied to an upcoming session gets a reminder every hour
//    until they reply (I'm in, can't go or another time), the session starts or it's cancelled.
//    No chasers between 22:00 and 08:00 UK time; they pick up again in the morning.
// 2. Streak warnings (see runStreakAlerts below).
// 3. Weekly plans, finished challenges, the Sunday 8pm recap and the monthly winner (runSocialJobs).
import { pushStore, pushUser } from "../lib/push.mjs";
import { getCfg, localDate, items, activeMembers, update, allDayIndexes, listItems, decideTimeOff, PREFS } from "../lib/core.mjs";
import { streak, withPending } from "../../public/streak.js";
import { weeklyRecap, monthlyWinner, finishChallenges, runSeries, checkGoals, monthlyReview, monthlyAwardsCard, planActions } from "../lib/social.mjs";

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
        url: "/#plans", tag: "e-" + e.id, renotify: true, actions: planActions(e.id),
      });
    }
  }
  return sent;
}

// Streak warnings, each at most once a day and each can be turned off in the app:
//  18:00 and 22:00  your streak ends at midnight (no post, no rest days left, not on time off)
//                   friends get a heads-up at the same times so they can nudge you
//  08:00            you used your last rest day of the week yesterday
//  09:00            your time off ends today
//  20:00            posts or time off are still waiting for your vote
//  21:00            daily summary (off by default)
const SLOTS = { votes: 20, warn6: 18, warn10: 22, lastRest: 8, timeOffEnd: 9, summary: 21 };
const inSlot = (hour, h) => hour >= h && hour < h + 2;

export async function runStreakAlerts(now = Date.now(), send = pushUser) {
  const cfg = await getCfg();
  const today = localDate(cfg.tz), hour = localStamp(cfg.tz, now).hour;
  const yesterday = new Date(Date.parse(today + "T12:00:00Z") - 864e5).toISOString().slice(0, 10);
  const members = await activeMembers();
  const names = Object.fromEntries(members.map((m) => [m.username, m.name || m.username]));
  const months = [...new Set([today.slice(0, 7), yesterday.slice(0, 7)])];
  const [counted, holidays, recent] = await Promise.all([
    allDayIndexes(), listItems("h/"), Promise.all(months.map((x) => listItems(`w/${x}/`))).then((x) => x.flat()),
  ]);
  const todays = recent.filter((w) => w.date === today);
  // a post still waiting for votes holds the streak
  const days = Object.fromEntries(members.map((m) => [m.username, withPending(counted[m.username], recent.filter((w) => w.user === m.username), today)]));
  const info = {};
  for (const m of members) {
    const u = m.username, hs = holidays.filter((h) => h.user === u);
    const s = streak(days[u] || {}, hs, today, cfg.restDays);
    const offToday = hs.some((h) => h.status === "approved" && h.from <= today && h.to >= today);
    const posted = todays.some((w) => w.user === u && w.status !== "denied");
    const coveredY = (days[u] || {})[yesterday] > 0 || hs.some((h) => h.status === "approved" && h.from <= yesterday && h.to >= yesterday);
    info[u] = {
      s,
      atRisk: s.current > 0 && !s.todayDone && !posted && !offToday && s.restLeft === 0,
      usedLastRest: s.current > 0 && s.restLeft === 0 && !coveredY && cfg.restDays > 0,
      offEnds: hs.find((h) => h.status === "approved" && h.to === today),
      posted: s.todayDone || posted, offToday, resting: m.rest === today,
    };
  }
  // recipients: people with notifications on this phone
  const recs = {};
  for (const m of members) { const r = await pushStore().get(m.username, { type: "json" }); if (r && r.subs && r.subs.length) recs[m.username] = r; }
  let sent = 0;
  const once = async (u, key, msg) => {
    const r = recs[u]; if (!r) return;
    if (!r.sent || r.sent.d !== today) r.sent = { d: today, k: [] };
    if (r.sent.k.includes(key)) return;
    r.sent.k.push(key); r.dirty = true;
    sent += await send(u, msg);
  };
  for (const u of Object.keys(recs)) {
    const p = { ...PREFS, ...(recs[u].prefs || {}) }, me = info[u];
    if (!me) continue;
    for (const [slot, h] of [["warn6", SLOTS.warn6], ["warn10", SLOTS.warn10]]) {
      if (!inSlot(hour, h)) continue;
      if (p[slot] && me.atRisk) await once(u, slot, { title: `Your ${me.s.current}-day streak ends at midnight`, body: "No rest days left this week. Post a workout to keep it going.", url: "/#log", tag: "risk", renotify: true });
      if (p.friends) for (const [f, fi] of Object.entries(info)) {
        if (f !== u && fi.atRisk) await once(u, `${slot}-friend-${f}`, { title: `${names[f]}'s ${fi.s.current}-day streak is at risk`, body: "It ends at midnight. Give them a nudge.", url: "/#streaks", tag: "friend-" + f });
      }
    }
    if (inSlot(hour, SLOTS.lastRest) && p.lastRest && me.usedLastRest)
      await once(u, "lastRest", { title: "That was your last rest day this week", body: `Post every day until Sunday to keep your ${me.s.current}-day streak.`, url: "/#streaks", tag: "rest" });
    if (inSlot(hour, SLOTS.timeOffEnd) && p.timeOffEnd && me.offEnds)
      await once(u, "timeOffEnd", { title: "Your time off ends today", body: `From tomorrow your ${me.s.current}-day streak needs a post or a rest day again.`, url: "/#streaks", tag: "timeoff" });
    if (inSlot(hour, SLOTS.votes) && p.votes) {
      const voted = (x) => (x.votes || {})[u];
      const ws = recent.filter((w) => w.status === "pending" && w.user !== u && names[w.user] && !voted(w));
      const hs = holidays.filter((h) => h.status === "pending" && h.user !== u && names[h.user] && !voted(h) && decideTimeOff(h, members.length - 1, now) === "pending");
      const n = ws.length + hs.length, who = [...new Set([...ws, ...hs].map((x) => names[x.user]))];
      if (n) await once(u, "votes", { title: `${n} waiting for your vote`, body: `${who.slice(0, 3).join(", ")}${who.length > 3 ? " and others" : ""} need${who.length === 1 ? "s" : ""} a yes or no from you.`, url: "/#feed", tag: "votes" });
    }
    if (inSlot(hour, SLOTS.summary) && p.summary) {
      const done = members.filter((m) => info[m.username].posted).length;
      await once(u, "summary", { title: `Today: ${done} of ${members.length} trained`, body: `Your streak: ${me.s.current} day${me.s.current === 1 ? "" : "s"}${me.posted ? ", done for today" : me.offToday ? ", on time off" : me.resting ? ", resting today" : `, ${me.s.restLeft} rest day${me.s.restLeft === 1 ? "" : "s"} left this week`}.`, url: "/#streaks", tag: "summary" });
    }
  }
  for (const [u, r] of Object.entries(recs)) if (r.dirty) { delete r.dirty; await update(pushStore(), u, (cur) => cur ? { ...cur, sent: r.sent } : undefined); }
  return sent;
}
// Weekly repeats, finished challenges, the Sunday recap and the monthly winner.
export async function runSocialJobs(now = Date.now()) {
  const jobs = [], later = (p) => jobs.push(p);
  const cfg = await getCfg();
  const hour = localStamp(cfg.tz, now).hour;
  // each job runs on its own, so one failing never stops the others
  await safely("weekly plans", () => runSeries(later));
  if (hour >= 9) {
    await safely("challenges", () => finishChallenges(later));
    await safely("monthly winner", () => monthlyWinner(now, later));
    await safely("month in review", () => monthlyReview(now, later));
    await safely("monthly awards", () => monthlyAwardsCard(later));
    await safely("goals", () => checkGoals(later));
  }
  await safely("weekly recap", () => weeklyRecap(now, later));
  await Promise.allSettled(jobs);
}

async function safely(name, fn) { try { return await fn(); } catch (e) { console.error(name + " failed", e); return 0; } }

export default async () => {
  // streak warnings first: they matter most and are the most time-sensitive
  const b = await safely("streak alerts", () => runStreakAlerts());
  const a = await safely("plan chasers", () => runPlanChasers());
  await safely("social jobs", () => runSocialJobs());
  console.log("plan chasers sent:", a, "streak alerts sent:", b);
};

export const config = { schedule: "*/15 * * * *" };
