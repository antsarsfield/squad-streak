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

  // group streak is the shortest current streak (anthony and cal have 0)
  assert.equal(st.group.current, 0);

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

  // weekly recap (forced, since it's normally Sunday 8pm)
  await social.weeklyRecap(Date.now(), () => {}, true);
  st = (await call("a", "GET", "state")).body;
  const recap = st.cards.find((c) => c.kind === "recap");
  assert.ok(recap); assert.deepEqual(recap.top, ["ben"]); assert.equal(recap.photo.user, "ben");
});
