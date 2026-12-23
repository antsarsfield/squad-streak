// The features that came with the Let's Gym redesign: flags, freezes, rest today, dual photos, co-admins, reset codes, awards, recaps.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { BlobsServer } from "@netlify/blobs/server";
import fs from "node:fs";
import { freezes, flagOpen } from "../public/streak.js";
import { monthlyAwards } from "../public/awards.js";

let server, handler, core;
const dir = ".blobs-test-letsgym", jar = {};
before(async () => {
  fs.rmSync(dir, { recursive: true, force: true });
  server = new BlobsServer({ directory: dir, token: "t" }); const { port } = await server.start(), url = `http://localhost:${port}`;
  process.env.NETLIFY_BLOBS_CONTEXT = Buffer.from(JSON.stringify({ edgeURL: url, uncachedEdgeURL: url, token: "t", siteID: "site" })).toString("base64");
  process.env.SESSION_SECRET = "x".repeat(40); process.env.ADMIN_USERNAME = "anthony"; process.env.ADMIN_PASSWORD = "adminpass1";
  handler = (await import("../netlify/functions/api.mjs")).default; core = await import("../netlify/lib/core.mjs");
  await call("anthony", "POST", "login", { username: "anthony", password: "adminpass1" });
  for (const u of ["ben", "cal", "dan"]) { await call("anthony", "POST", "admin/users", { username: u, name: u, password: u + "pass123" }); await call(u, "POST", "login", { username: u, password: u + "pass123" }); }
});
after(async () => { await server.stop(); fs.rmSync(dir, { recursive: true, force: true }); });
async function call(who, method, path, body) {
  const res = await handler(new Request("http://localhost/api/" + path, { method, headers: { "x-requested-with": "squad", "content-type": "application/json", cookie: jar[who] || "" }, body: body ? JSON.stringify(body) : undefined }), {});
  const sc = res.headers.get("set-cookie"); if (sc) jar[who] = sc.split(";")[0];
  return { status: res.status, body: (res.headers.get("content-type") || "").includes("json") ? await res.json() : null };
}
const photo = "data:image/jpeg;base64," + Buffer.alloc(3000, 7).toString("base64");
const today = core0(0); function core0(k) { const t = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/London" }).format(new Date()); return new Date(Date.parse(t + "T12:00:00Z") - k * 864e5).toISOString().slice(0, 10); }
const state = async (u = "anthony") => (await call(u, "GET", "state")).body;
const counted = async (u) => (await state()).days[u]?.[today] || 0;
const postOk = async (u, by, extra = {}) => { const w = (await call(u, "POST", "workouts", { activity: "Push", photo, ...extra })).body.workout; await call(by, "POST", `workouts/${w.id}/vote`, { v: "up" }); return w.id; };

test("a flagged post keeps counting until someone else decides", async () => {
  const id = await postOk("ben", "anthony", { tags: ["dan"] }); await call("dan", "POST", `workouts/${id}/tag`, { yes: true });
  assert.equal(await counted("ben"), 1); assert.equal(await counted("dan"), 1);
  assert.equal((await call("ben", "POST", `workouts/${id}/flag`, {})).status, 400); // not your own
  assert.equal((await call("dan", "POST", `workouts/${id}/flag`, {})).status, 400); // you said you were there
  assert.equal((await call("cal", "POST", `workouts/${id}/flag`, {})).status, 200);
  assert.equal(await counted("ben"), 1);
  for (const u of ["cal", "ben", "dan"]) assert.equal((await call(u, "POST", `workouts/${id}/check`, { real: false })).status, 403);
  assert.equal((await call("anthony", "POST", `workouts/${id}/vote`, { v: "down" })).status, 400); // no voting around a flag
  const w = (await call("anthony", "POST", `workouts/${id}/check`, { real: false })).body.workout;
  assert.equal(w.status, "denied"); assert.equal(await counted("ben"), 0); assert.equal(await counted("dan"), 0);
  assert.equal((await call("anthony", "POST", `workouts/${id}/vote`, { v: "up" })).status, 400);
});
test("a post that's checked stands, and flags are limited", async () => {
  const id = await postOk("ben", "anthony"); await call("cal", "POST", `workouts/${id}/flag`, {});
  assert.equal((await call("anthony", "POST", `workouts/${id}/check`, { real: true })).body.workout.kept.by, "anthony");
  assert.equal(await counted("ben"), 1); assert.equal((await call("dan", "POST", `workouts/${id}/flag`, {})).status, 400);
  await call("cal", "POST", `workouts/${await postOk("ben", "anthony")}/flag`, {});
  assert.equal((await call("cal", "POST", `workouts/${await postOk("ben", "anthony")}/flag`, {})).status, 429);
  assert.equal(flagOpen({ status: "approved", flag: { at: Date.now() - 25 * 3600e3 } }), false);
});
test("freezes are earned, used once, and refunded if you train", async () => {
  assert.equal((await call("cal", "POST", "freeze", {})).status, 400); // no streak
  await call("anthony", "POST", "admin/settings", { freezeEvery: 3 });
  for (let k = 1; k <= 3; k++) await core.setDayCount("cal", core0(k), 1);
  assert.equal((await call("cal", "POST", "freeze", {})).status, 200); assert.equal((await call("cal", "POST", "freeze", {})).status, 400);
  let s = await state(); const mine = () => s.holidays.filter((h) => h.user === "cal");
  assert.equal(freezes(s.days.cal, mine(), 3).left, 0);
  assert.equal((await call("cal", "POST", "holidays", { kind: "other", from: today, to: today })).status, 200); // a freeze doesn't block time off
  await postOk("cal", "anthony"); s = await state(); assert.equal(freezes(s.days.cal, mine(), 3).left, 1);
});
test("rest today, bio and dual photos", async () => {
  assert.equal((await call("dan", "POST", "rest", { on: true })).body.user.rest, today);
  assert.equal((await call("ben", "POST", "rest", { on: true })).status, 400); // already trained
  await call("dan", "POST", "account", { bio: "Leg day" }); assert.equal((await state()).members.find((m) => m.username === "dan").bio, "Leg day");
  const w = (await call("dan", "POST", "workouts", { photo, photo2: photo })).body.workout; assert.ok(w.photo2); assert.equal((await call("ben", "GET", "photo/" + w.photo2)).status, 200);
  await call("dan", "DELETE", "workouts/" + w.id); assert.equal((await call("ben", "GET", "photo/" + w.photo2)).status, 404);
});
test("reset codes work once and can't be guessed", async () => {
  const { code } = (await call("anthony", "POST", "admin/users/dan/code", {})).body;
  assert.equal((await call("x", "POST", "reset", { username: "dan", code: "WRONG123", password: "newpass123" })).status, 400);
  assert.equal((await call("dan2", "POST", "reset", { username: "dan", code: code.toLowerCase(), password: "newpass123" })).status, 200);
  assert.equal((await call("dan", "GET", "state")).status, 401); // old sessions end
  assert.equal((await call("x", "POST", "reset", { username: "dan", code, password: "another123" })).status, 400);
  const again = (await call("anthony", "POST", "admin/users/dan/code", {})).body.code;
  for (let i = 0; i < 6; i++) await call("x", "POST", "reset", { username: "dan", code: "WRONG" + i, password: "newpass123" });
  assert.equal((await call("x", "POST", "reset", { username: "dan", code: again, password: "newpass123" })).status, 400);
  assert.ok(!JSON.stringify(await state()).includes("hash"));
});
test("co-admins can help but not take over", async () => {
  assert.equal((await call("ben", "POST", "admin/users/dan/code", {})).status, 403);
  await call("anthony", "POST", "admin/users/ben", { role: "co" });
  assert.equal((await call("ben", "GET", "admin/users")).status, 200); assert.equal((await call("ben", "POST", "admin/invites", {})).status, 200); assert.equal((await call("ben", "POST", "admin/users/dan/code", {})).status, 200);
  for (const [m, p, b] of [["POST", "admin/users/anthony/code", {}], ["DELETE", "admin/users/anthony"], ["POST", "admin/users/ben", { role: "admin" }], ["POST", "admin/users/dan", { role: "admin" }], ["POST", "admin/users/dan", { password: "hacked123" }], ["POST", "admin/users/dan/handover", {}], ["POST", "admin/settings", { need: 0 }], ["POST", "admin/users", { username: "eve", password: "evepass123" }]]) assert.equal((await call("ben", m, p, b)).status, 403, p);
  assert.equal((await call("ben", "DELETE", "admin/users/dan")).status, 200);
});
test("weekly recap card, switched-off features and handing over", async () => {
  const c = (await call("ben", "POST", "recap", {})).body.card; assert.equal(c.days, 1);
  await call("ben", "POST", "recap", {}); assert.equal((await state()).cards.filter((x) => x.kind === "myweek").length, 1);
  await call("anthony", "POST", "admin/settings", { off: ["recap", "flag", "nonsense"] }); assert.deepEqual((await state()).cfg.off, ["flag", "recap"]);
  assert.equal((await call("ben", "POST", "recap", {})).status, 400);
  assert.equal((await call("anthony", "POST", "admin/users/ben/handover", {})).status, 200);
  assert.equal((await state()).me.role, "member"); assert.equal((await state("ben")).me.role, "admin");
});
test("monthly awards", () => {
  const days = { a: { "2026-10-05": 1, "2026-10-06": 1, "2026-11-02": 1, "2026-11-03": 1, "2026-11-04": 1 }, b: { "2026-11-02": 1, "2026-11-12": 1, "2026-11-20": 1, "2026-11-28": 1 }, c: {} };
  const r = monthlyAwards({ month: "2026-11", today: "2026-12-01", users: ["a", "b", "c"], days, holidays: [], restDays: 2, posts: [{ user: "a", reactions: { c: "🔥", a: "🔥" }, comments: [{ user: "c" }] }] });
  assert.deepEqual(r.map((x) => [x.k, x.user, x.stat]), [["mvp", "b", "4 sessions"], ["con", "a", "3-day streak"], ["cb", "b", "+4 sessions"], ["hype", "c", "2 given"]]);
  assert.deepEqual(monthlyAwards({ month: "2026-11", today: "2026-12-01", users: ["c"], days, holidays: [], restDays: 2, posts: [] }), []);
});
