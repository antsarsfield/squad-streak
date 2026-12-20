// End-to-end API test against a local Netlify Blobs server.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { BlobsServer } from "@netlify/blobs/server";
import fs from "node:fs";

let server, handler;
const dir = ".blobs-test";
before(async () => {
  fs.rmSync(dir, { recursive: true, force: true });
  server = new BlobsServer({ directory: dir, token: "t" });
  const { port } = await server.start();
  process.env.NETLIFY_BLOBS_CONTEXT = Buffer.from(JSON.stringify({ edgeURL: `http://localhost:${port}`, uncachedEdgeURL: `http://localhost:${port}`, token: "t", siteID: "site" })).toString("base64");
  process.env.SESSION_SECRET = "x".repeat(40);
  process.env.ADMIN_USERNAME = "anthony";
  process.env.ADMIN_PASSWORD = "adminpass1";
  handler = (await import("../netlify/functions/api.mjs")).default;
});
after(async () => { await server.stop(); fs.rmSync(dir, { recursive: true, force: true }); });

const jar = {};
async function call(who, method, path, body) {
  const headers = { "x-requested-with": "squad", "content-type": "application/json" };
  if (jar[who]) headers.cookie = jar[who];
  const res = await handler(new Request("http://localhost/api/" + path, { method, headers, body: body ? JSON.stringify(body) : undefined }), {});
  const sc = res.headers.get("set-cookie"); if (sc) jar[who] = sc.split(";")[0];
  const ct = res.headers.get("content-type") || "";
  return { status: res.status, body: ct.includes("json") ? await res.json() : await res.arrayBuffer() };
}
const photo = "data:image/jpeg;base64," + Buffer.alloc(3000, 7).toString("base64");
const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/London" }).format(new Date());

test("full flow", async () => {
  assert.equal((await call("a", "POST", "login", { username: "anthony", password: "wrong" })).status, 401);
  assert.equal((await call("a", "POST", "login", { username: "anthony", password: "adminpass1" })).status, 200);
  for (const n of ["ben", "cal"]) assert.equal((await call("a", "POST", "admin/users", { username: n, password: n + "pass123", name: n.toUpperCase() })).status, 200);
  assert.equal((await call("b", "POST", "login", { username: "ben", password: "benpass123" })).status, 200);
  assert.equal((await call("c", "POST", "login", { username: "cal", password: "calpass123" })).status, 200);

  // no photo is refused
  assert.equal((await call("b", "POST", "workouts", { activity: "Gym", date: today })).status, 400);
  // future date refused
  assert.equal((await call("b", "POST", "workouts", { activity: "Gym", date: "2099-01-01", photo })).status, 400);
  const w = (await call("b", "POST", "workouts", { activity: "Gym", date: today, minutes: 45, photo })).body.workout;
  assert.equal(w.status, "pending");
  // photo served to members only
  assert.equal((await call("c", "GET", "photo/" + w.photo)).status, 200);
  assert.equal((await call("nobody", "GET", "photo/" + w.photo)).status, 401);
  // can't vote on own
  assert.equal((await call("b", "POST", `workouts/${w.id}/vote`, { v: "up" })).status, 400);
  const v = (await call("c", "POST", `workouts/${w.id}/vote`, { v: "up" })).body.workout;
  assert.equal(v.status, "approved");
  let st = (await call("b", "GET", "state")).body;
  assert.equal(st.days.ben[today], 1);
  assert.equal(st.members.length, 3);
  // changing vote to deny flips it back and clears the day
  const d = (await call("c", "POST", `workouts/${w.id}/vote`, { v: "down", reason: "That's a pub" })).body.workout;
  assert.equal(d.status, "denied");
  st = (await call("b", "GET", "state")).body;
  assert.equal(st.days.ben[today], undefined);

  // raise approvals to 2: a new workout needs both others
  assert.equal((await call("b", "POST", "admin/settings", { need: 2 })).status, 403);
  assert.equal((await call("a", "POST", "admin/settings", { need: 2 })).body.cfg.need, 2);
  const w2 = (await call("a", "POST", "workouts", { activity: "Running", date: today, photo })).body.workout;
  assert.equal((await call("b", "POST", `workouts/${w2.id}/vote`, { v: "up" })).body.workout.status, "pending");
  assert.equal((await call("c", "POST", `workouts/${w2.id}/vote`, { v: "up" })).body.workout.status, "approved");
  // lowering approvals re-checks pending items
  const w3 = (await call("c", "POST", "workouts", { activity: "Swimming", date: today, photo })).body.workout;
  await call("a", "POST", `workouts/${w3.id}/vote`, { v: "up" });
  await call("a", "POST", "admin/settings", { need: 1 });
  st = (await call("c", "GET", "state")).body;
  assert.equal(st.workouts.find((x) => x.id === w3.id).status, "approved");

  // holidays
  const h = (await call("b", "POST", "holidays", { from: today, to: today, kind: "holiday", reason: "Spain" })).body.holiday;
  assert.equal((await call("b", "POST", "holidays", { from: today, to: today })).status, 400); // overlap
  // time off needs a majority of the other members: 2 of 2 here
  assert.equal((await call("c", "POST", `holidays/${h.id}/vote`, { v: "up" })).body.holiday.status, "pending");
  assert.equal((await call("a", "POST", `holidays/${h.id}/vote`, { v: "up" })).body.holiday.status, "approved");
  assert.equal((await call("b", "POST", "holidays", { from: today, to: new Date(Date.parse(today) + 20 * 864e5).toISOString().slice(0, 10) })).status, 400); // over 14 days

  // events
  const e = (await call("a", "POST", "events", { activity: "Football", date: today, time: "19:00", place: "Astro" })).body.event;
  assert.equal(e.responses.anthony.r, "going");
  await call("b", "POST", `events/${e.id}/respond`, { r: "no" });
  const tomorrow = new Date(Date.parse(today) + 86400e3).toISOString().slice(0, 10);
  await call("c", "POST", `events/${e.id}/respond`, { r: "alt", date: tomorrow, time: "18:00" });
  assert.equal((await call("b", "POST", `events/${e.id}/move`, { date: tomorrow, time: "18:00" })).status, 403);
  const moved = (await call("a", "POST", `events/${e.id}/move`, { date: tomorrow, time: "18:00" })).body.event;
  assert.equal(moved.date, tomorrow);
  assert.equal(moved.responses.cal.r, "going");
  assert.equal(moved.responses.ben, undefined);

  // plan chasers: hourly reminders until each person replies
  const { runPlanChasers, dueChasers } = await import("../netlify/functions/reminders.mjs");
  const in2 = new Date(Date.parse(today) + 2 * 86400e3).toISOString().slice(0, 10);
  const e2 = (await call("b", "POST", "events", { activity: "Badminton", date: in2, time: "19:00" })).body.event;
  assert.ok(e2.pings.anthony && e2.pings.cal && !e2.pings.ben);
  const sent = [];
  const fake = async (u, msg) => { sent.push([u, msg.title]); return 1; };
  const noon = Date.parse(new Date(Date.parse(today) + 86400e3).toISOString().slice(0, 10) + "T12:00:00Z"); // UK noon tomorrow
  await runPlanChasers(noon, fake);
  const chased = sent.filter(([, t]) => t.includes("Badminton")).map(([u]) => u).sort();
  assert.deepEqual(chased, ["anthony", "cal"]);
  sent.length = 0; await runPlanChasers(noon + 30 * 60e3, fake);
  assert.equal(sent.filter(([, t]) => t.includes("Badminton")).length, 0); // not again within the hour
  await call("c", "POST", `events/${e2.id}/respond`, { r: "no" });
  sent.length = 0; await runPlanChasers(noon + 61 * 60e3, fake);
  assert.deepEqual(sent.filter(([, t]) => t.includes("Badminton")).map(([u]) => u), ["anthony"]); // cal replied, so stops
  sent.length = 0; await runPlanChasers(Date.parse(new Date(Date.parse(today) + 86400e3).toISOString().slice(0, 10) + "T23:30:00Z"), fake);
  assert.equal(sent.length, 0); // quiet hours
  assert.deepEqual(dueChasers({ ...e2, date: "2000-01-01" }, ["anthony"], Date.now(), "2026-01-01 00:00"), []); // past sessions stop

  // streak warnings: dan's streak ends at midnight; dan and his friends hear about it at 18:00
  {
    const { runStreakAlerts } = await import("../netlify/functions/reminders.mjs");
    const { setDayCount } = await import("../netlify/lib/core.mjs");
    const { pushStore } = await import("../netlify/lib/push.mjs");
    await call("a", "POST", "admin/users", { username: "dan", password: "danpass123", name: "Dan" });
    await call("a", "POST", "admin/settings", { restDays: 0 });
    const day = (k) => new Date(Date.parse(today) - k * 864e5).toISOString().slice(0, 10);
    await setDayCount("dan", day(1), 1); await setDayCount("dan", day(2), 1);
    const sub = { endpoint: "https://push.example/x", keys: { p256dh: "x", auth: "y" } };
    await pushStore().setJSON("dan", { subs: [sub] });
    await pushStore().setJSON("anthony", { subs: [sub], prefs: { friends: true } });
    await pushStore().setJSON("ben", { subs: [sub], prefs: { friends: false } });
    const got = []; const fake = async (u, msg) => { got.push([u, msg.title]); return 1; };
    const six = Date.parse(today + "T18:05:00Z");
    await runStreakAlerts(six, fake);
    assert.ok(got.some(([u, t]) => u === "dan" && t.includes("2-day streak ends at midnight")));
    assert.ok(got.some(([u, t]) => u === "anthony" && t.includes("Dan's 2-day streak")));
    assert.ok(!got.some(([u, t]) => u === "ben" && t.includes("Dan")));
    got.length = 0; await runStreakAlerts(six + 15 * 60e3, fake);
    assert.ok(!got.some(([u]) => u === "dan")); // once per slot
    got.length = 0; await runStreakAlerts(Date.parse(today + "T22:05:00Z"), fake);
    assert.ok(got.some(([u, t]) => u === "dan" && t.includes("ends at midnight"))); // 10pm warning
    await call("a", "POST", "admin/settings", { restDays: 2 });
    await call("a", "DELETE", "admin/users/dan");
  }

  // nudges are rate limited
  assert.equal((await call("a", "POST", "nudge/ben")).status, 200);
  assert.equal((await call("a", "POST", "nudge/ben")).status, 429);
  assert.equal((await call("a", "POST", "nudge/anthony")).status, 400);

  // delete own workout clears the day
  assert.equal((await call("b", "DELETE", `workouts/${w2.id}`)).status, 403);
  assert.equal((await call("a", "DELETE", `workouts/${w2.id}`)).status, 200);
  st = (await call("a", "GET", "state")).body;
  assert.equal(st.days.anthony[today], undefined);

  // disabling a member logs them out
  await call("a", "POST", "admin/users/cal", { disabled: true });
  assert.equal((await call("c", "GET", "state")).status, 401);
});
