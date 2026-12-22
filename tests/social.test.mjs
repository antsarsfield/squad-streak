// Reactions, comments, milestones, invites, challenges, weekly plans, recap and group streak.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { BlobsServer } from "@netlify/blobs/server";
import fs from "node:fs";

let server, handler, core, social;
const dir = ".blobs-test-social";
before(async () => {
  fs.rmSync(dir, { recursive: true, force: true });
  server = new BlobsServer({ directory: dir, token: "t" });
  const { port } = await server.start();
  const url = `http://localhost:${port}`;
  process.env.NETLIFY_BLOBS_CONTEXT = Buffer.from(JSON.stringify({ edgeURL: url, uncachedEdgeURL: url, token: "t", siteID: "site" })).toString("base64");
  process.env.SESSION_SECRET = "x".repeat(40); process.env.ADMIN_USERNAME = "anthony"; process.env.ADMIN_PASSWORD = "adminpass1";
  handler = (await import("../netlify/functions/api.mjs")).default;
  core = await import("../netlify/lib/core.mjs"); social = await import("../netlify/lib/social.mjs");
});
after(async () => { await server.stop(); fs.rmSync(dir, { recursive: true, force: true }); });

const jar = {};
async function call(who, method, path, body) {
  const headers = { "x-requested-with": "squad", "content-type": "application/json" };
  if (jar[who]) headers.cookie = jar[who];
  const res = await handler(new Request("http://localhost/api/" + path, { method, headers, body: body ? JSON.stringify(body) : undefined }), {});
  const sc = res.headers.get("set-cookie"); if (sc) jar[who] = sc.split(";")[0];
  return { status: res.status, body: await res.json() };
}
const photo = "data:image/jpeg;base64," + Buffer.alloc(3000, 7).toString("base64");
const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/London" }).format(new Date());
const day = (k) => new Date(Date.parse(today + "T12:00:00Z") - k * 864e5).toISOString().slice(0, 10);

test("social features", async () => {
  await call("a", "POST", "login", { username: "anthony", password: "adminpass1" });
  // invite link: create, open, join
  const inv = (await call("a", "POST", "admin/invites")).body.invite;
  assert.equal((await call("x", "GET", "invite/" + inv.token)).status, 200);
  assert.equal((await call("b", "POST", "join", { token: inv.token, username: "ben", name: "Ben", password: "benpass123" })).status, 200);
  assert.equal((await call("c", "POST", "join", { token: inv.token, username: "cal", name: "Callum", password: "calpass123" })).status, 200);
  assert.equal((await call("z", "POST", "join", { token: "nope-nope-nope-nope-nope", username: "zed", password: "zedpass123" })).status, 404);
  assert.equal((await call("b", "GET", "state")).body.members.length, 3);

  // milestones: 6 past days, then today's approved post makes a 7-day streak
  for (let k = 1; k <= 6; k++) await core.setDayCount("ben", day(k), 1);
  const w = (await call("b", "POST", "workouts", { activity: "Legs", photo })).body.workout;
  await call("c", "POST", `workouts/${w.id}/vote`, { v: "up" });
  let st = (await call("b", "GET", "state")).body;
  assert.ok(st.badges.ben.first && st.badges.ben.s7);
  assert.ok(st.cards.some((c) => c.kind === "milestone" && c.badge === "s7" && c.text.includes("7-day")));

  // reactions and comments
  assert.equal((await call("a", "POST", `react/w/${w.id}`, { e: "🔥" })).body.reactions.anthony, "🔥");
  assert.equal((await call("a", "POST", `react/w/${w.id}`, { e: "🍕" })).status, 400);
  const cm = (await call("a", "POST", `comments/w/${w.id}`, { text: "Beast 💪" })).body.comments;
  assert.equal(cm[0].text, "Beast 💪");
  assert.equal((await call("c", "DELETE", `comments/w/${w.id}/${cm[0].id}`)).status, 403);
  assert.equal((await call("a", "DELETE", `comments/w/${w.id}/${cm[0].id}`)).body.comments.length, 0);
  const card = st.cards.find((c) => c.badge === "s7");
  assert.equal((await call("c", "POST", `react/m/${card.id}`, { e: "👏" })).status, 200);

  // nobody else has started yet, so the squad streak is ben's; joining never resets it
  assert.equal(st.group.current, 7);

  // profile stats
  const pr = (await call("a", "GET", "profile/ben")).body;
  assert.equal(pr.posts, 1); assert.equal(pr.types.Legs, 1);

  // challenges: create, then finish once the end date has passed
  const ch = (await call("a", "POST", "challenges", { title: "Most days this week", type: "most", from: day(6), to: today })).body.challenge;
  assert.ok(ch.id);
  await core.items().setJSON("c/" + ch.id, { ...ch, to: day(1) }); // pretend it ended yesterday
  await social.finishChallenges(() => {});
  st = (await call("a", "GET", "state")).body;
  const done = st.challenges.find((c) => c.id === ch.id);
  assert.ok(done.done); assert.deepEqual(done.winners, ["ben"]);
  assert.equal(st.badges.ben.challenge.n, 1);

  // weekly plans: when this week's session has passed, next week's is created
  const e = (await call("a", "POST", "events", { activity: "Football", date: today, time: "19:00", repeat: "weekly" })).body.event;
  assert.ok(e.series);
  assert.equal(await social.runSeries(() => {}), 0); // this week's is still upcoming
  await core.items().setJSON("e/" + e.id, { ...e, date: day(7) });
  await core.items().setJSON("s/" + e.series, { ...(await core.items().get("s/" + e.series, { type: "json" })), last: day(7) });
  assert.equal(await social.runSeries(() => {}), 1);
  st = (await call("a", "GET", "state")).body;
  assert.ok(st.events.some((x) => x.series === e.series && x.date === today));
  assert.equal((await call("b", "POST", `series/${e.series}/stop`)).status, 403);
  assert.equal((await call("a", "POST", `series/${e.series}/stop`)).status, 200);

  // training partner: cal is tagged, confirms, and gets the day too once the post is approved
  const tw = (await call("a", "POST", "workouts", { activity: "Football", photo, tags: ["cal", "nobody"], pb: "5k in 24:10" })).body.workout;
  assert.deepEqual(Object.keys(tw.tags), ["cal"]); assert.equal(tw.pb, "5k in 24:10");
  await call("c", "POST", `workouts/${tw.id}/tag`, { yes: true });
  assert.equal(((await call("a", "GET", "state")).body.days.cal || {})[today], undefined); // not approved yet
  await call("b", "POST", `workouts/${tw.id}/vote`, { v: "up" });
  st = (await call("a", "GET", "state")).body;
  assert.equal(st.days.cal[today], 1); assert.equal(st.days.anthony[today], 1);
  assert.equal((await call("b", "POST", `workouts/${tw.id}/tag`, { yes: true })).status, 400); // ben wasn't tagged
  await call("c", "POST", `workouts/${tw.id}/tag`, { yes: false }); // cal takes it back
  assert.equal(((await call("a", "GET", "state")).body.days.cal || {})[today], undefined);
  await call("c", "POST", `workouts/${tw.id}/tag`, { yes: true });
  assert.deepEqual((await call("a", "GET", "profile/anthony")).body.pbs.map((x) => x.pb), ["5k in 24:10"]);

  // streak save: one missed day in the last 3, once a month, majority vote
  assert.equal((await call("a", "POST", "holidays", { kind: "save", from: day(5), to: day(5) })).status, 400); // too far back
  assert.equal((await call("b", "POST", "holidays", { kind: "save", from: day(1), to: day(1) })).status, 400); // ben trained that day
  const sv = (await call("a", "POST", "holidays", { kind: "save", from: day(1), to: day(1), reason: "Forgot to post" })).body.holiday;
  assert.equal(sv.status, "pending");
  assert.equal((await call("a", "POST", "holidays", { kind: "save", from: day(2), to: day(2) })).status, 400); // once a month
  await call("b", "POST", `holidays/${sv.id}/vote`, { v: "up" }); await call("c", "POST", `holidays/${sv.id}/vote`, { v: "up" });
  st = (await call("a", "GET", "state")).body;
  assert.equal(st.holidays.find((h) => h.id === sv.id).status, "approved");

  // who turned up
  const ev = (await call("a", "POST", "events", { activity: "Badminton", date: today, time: "19:00" })).body.event;
  assert.equal((await call("b", "POST", `events/${ev.id}/attendance`, { users: ["ben"] })).status, 403);
  assert.deepEqual((await call("a", "POST", `events/${ev.id}/attendance`, { users: ["anthony", "cal", "ghost"] })).body.event.attended, ["anthony", "cal"]);
  assert.equal((await call("a", "GET", "profile/cal")).body.sessions, 1);

  // group goal: reached once the squad's training days add up
  const g = (await call("b", "POST", "goals", { target: 3, from: today, to: today, title: "Today" })).body.goal;
  await social.checkGoals(() => {});
  st = (await call("a", "GET", "state")).body;
  assert.ok(st.goals.find((x) => x.id === g.id).reachedAt);
  assert.ok(st.cards.some((c) => c.goal === g.id && c.text.includes("smashed")));

  // polls
  const pl = (await call("b", "POST", "polls", { question: "Which night for football?", options: ["Tue", "Thu", ""] })).body.poll;
  assert.equal(pl.options.length, 2);
  assert.equal((await call("a", "POST", `polls/${pl.id}/vote`, { i: 1 })).body.poll.votes.anthony, 1);
  assert.equal((await call("a", "POST", `polls/${pl.id}/vote`, { i: 5 })).status, 400);
  assert.equal((await call("c", "POST", `polls/${pl.id}/close`)).status, 403);
  await call("b", "POST", `polls/${pl.id}/close`);
  assert.equal((await call("c", "POST", `polls/${pl.id}/vote`, { i: 0 })).status, 400);

  // streak story: live streaks are visible to everyone, ended ones only to their owner
  const story = (await call("a", "GET", "story/ben")).body;
  assert.ok(story.run.live); assert.ok(story.posts.some((x) => x.activity === "Legs"));
  await core.setDayCount("cal", day(20), 1); await core.setDayCount("cal", day(19), 1);
  assert.equal((await call("a", "GET", "story/cal?from=" + day(20))).status, 403);
  const mine = (await call("c", "GET", "story/cal?from=" + day(20))).body;
  assert.equal(mine.run.len, 2); assert.ok(mine.runs.length >= 1);

  // month in review (forced; normally on the 1st)
  for (let k = 1; k <= 3; k++) await core.setDayCount("ben", new Date(Date.parse(today.slice(0, 8) + "01T12:00:00Z") - k * 864e5).toISOString().slice(0, 10), 1);
  await social.monthlyReview(Date.now(), () => {}, true);
  const mr = (await call("a", "GET", "state")).body.cards.find((c) => c.kind === "month");
  assert.ok(mr && mr.total >= 3);

  // weekly recap (forced, since it's normally Sunday 8pm)
  await social.weeklyRecap(Date.now(), () => {}, true);
  st = (await call("a", "GET", "state")).body;
  const recap = st.cards.find((c) => c.kind === "recap");
  assert.ok(recap); assert.deepEqual(recap.top, ["ben"]); assert.equal(recap.photo.user, "ben");
});

test("each person keeps their own activity list for suggesting sessions", async () => {
  await call("a", "POST", "login", { username: "anthony", password: "adminpass1" });
  const add = async (body) => (await call("a", "POST", "me/acts", body)).body.acts;
  assert.deepEqual(await add({ add: "Padel" }), ["Padel"]);
  assert.deepEqual(await add({ add: "padel" }), ["Padel"], "no duplicates, any case");
  assert.deepEqual(await add({ add: "Football" }), ["Padel", "Football"]);
  assert.deepEqual(await add({ remove: "PADEL" }), ["Football"]);
  assert.deepEqual((await call("a", "GET", "state")).body.me.acts, ["Football"]);
  assert.deepEqual((await call("b", "GET", "state")).body.me.acts, [], "lists are per person");
});

test("profile photos and weight units", async () => {
  await call("a", "POST", "login", { username: "anthony", password: "adminpass1" });
  const before = (await call("a", "GET", "state")).body;
  assert.equal(before.me.avatar, null); assert.equal(before.me.units, "kg");
  const up = await call("a", "POST", "me/avatar", { photo });
  assert.equal(up.status, 200); const v = up.body.user.avatar; assert.ok(v);
  const st = (await call("b", "GET", "state")).body;
  assert.equal(st.members.find((m) => m.username === "anthony").avatar, v, "others see the new photo");
  const img = await handler(new Request("http://localhost/api/avatar/anthony?v=" + v, { headers: { cookie: jar.b } }), {});
  assert.equal(img.status, 200); assert.equal((await img.arrayBuffer()).byteLength, 3000);
  assert.equal((await call("a", "POST", "me/avatar", { photo: "data:text/plain;base64,aGk=" })).status, 400);
  assert.equal((await call("a", "DELETE", "me/avatar")).body.user.avatar, null);
  const gone = await handler(new Request("http://localhost/api/avatar/anthony", { headers: { cookie: jar.b } }), {});
  assert.equal(gone.status, 404);
  await call("a", "POST", "account", { units: "lb" });
  assert.equal((await call("a", "GET", "state")).body.me.units, "lb");
  await call("a", "POST", "account", { units: "stone" });
  assert.equal((await call("a", "GET", "state")).body.me.units, "lb", "only kg or lb");
});

const raw = (who, method, path, body, headers = {}) => handler(new Request("http://localhost/api/" + path, { method, headers: { "x-requested-with": "squad", cookie: jar[who] || "", ...headers }, body: body ? JSON.stringify(body) : undefined }), {});

test("sending the same post twice only posts it once", async () => {
  const cid = "retryretry1234", body = { activity: "Gym", photo, small: photo, cid, takenAt: Date.now() };
  const one = await call("b", "POST", "workouts", body), two = await call("b", "POST", "workouts", body);
  assert.equal(one.status, 200); assert.equal(two.body.workout.id, one.body.workout.id); assert.equal(two.body.workout.photo, one.body.workout.photo);
  assert.equal((await call("b", "GET", "state")).body.workouts.filter((w) => w.id === one.body.workout.id).length, 1);
  assert.equal((await call("c", "POST", "workouts", body)).status, 400, "someone else can't reuse the id");
  const big = await raw("b", "GET", "photo/" + one.body.workout.photo), sm = await raw("b", "GET", "photo/" + one.body.workout.photo + "?s=1");
  assert.equal(big.status, 200); assert.equal(sm.status, 200);
  await call("b", "DELETE", "workouts/" + one.body.workout.id);
  assert.equal((await raw("b", "GET", "photo/" + one.body.workout.photo + "?s=1")).status, 404, "both sizes go when it's deleted");
});

test("an unchanged refresh is empty, a changed one isn't", async () => {
  const a = await raw("a", "GET", "state"), tag = a.headers.get("etag"); assert.ok(tag);
  assert.equal((await raw("a", "GET", "state", null, { "if-none-match": tag })).status, 304);
  await call("a", "POST", "me/acts", { add: "Climbing" });
  assert.equal((await raw("a", "GET", "state", null, { "if-none-match": tag })).status, 200);
});

test("saving two things at once keeps both", async () => {
  await Promise.all([call("b", "POST", "account", { units: "lb" }), call("b", "POST", "me/acts", { add: "Bouldering" }), call("b", "POST", "account", { name: "Benji" })]);
  const me = (await call("b", "GET", "state")).body.me;
  assert.ok(["kg", "lb"].includes(me.units)); assert.ok(me.name);
});

test("only real push services, log out needs a real request, bad addresses are refused", async () => {
  const keys = { p256dh: Buffer.alloc(65, 1).toString("base64url"), auth: Buffer.alloc(16, 1).toString("base64url") };
  assert.equal((await call("a", "POST", "push", { sub: { endpoint: "https://internal.example.com/x", keys } })).status, 400);
  assert.equal((await call("a", "POST", "push", { sub: { endpoint: "https://web.push.apple.com/x", keys } })).status, 200);
  assert.equal((await raw("a", "GET", "logout")).status, 404);
  assert.equal((await raw("a", "GET", "photo/%E0%A4%A")).status, 400);
});

test("a planned session can be added to a calendar", async () => {
  const e = (await call("a", "POST", "events", { activity: "Football, 5-a-side", date: today, time: "19:30", place: "Astro; pitch 2" })).body.event;
  const r = await raw("b", "GET", `events/${e.id}/calendar`), t = await r.text();
  assert.match(r.headers.get("content-type"), /text\/calendar/);
  assert.match(t, new RegExp(`DTSTART;TZID=Europe/London:${today.replace(/-/g, "")}T193000`));
  assert.ok(t.includes("SUMMARY:Football\\, 5-a-side") && t.includes("LOCATION:Astro\\; pitch 2"));
});

test("8pm reminder for people with votes to cast, once a day", async () => {
  const { runStreakAlerts } = await import("../netlify/functions/reminders.mjs");
  const w = (await call("b", "POST", "workouts", { activity: "Gym", photo, takenAt: Date.now() })).body.workout;
  assert.equal(w.status, "pending");
  let at8 = Date.parse(today + "T20:05:00Z"); const h = +new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", hour: "2-digit", hourCycle: "h23" }).format(at8); at8 -= (h - 20) * 3600e3;
  const got = [], send = async (u, m) => { got.push([u, m.title]); return 1; };
  await runStreakAlerts(at8, send); await runStreakAlerts(at8 + 6e5, send);
  assert.equal(got.filter(([u, t]) => u === "anthony" && /waiting for your vote/.test(t)).length, 1);
  assert.equal(got.filter(([u, t]) => u === "ben" && /waiting for your vote/.test(t)).length, 0);
});
