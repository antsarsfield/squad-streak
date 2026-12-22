import { test } from "node:test";
import assert from "node:assert/strict";
import { streak, runs, _test } from "../public/streak.js";

const days = (...ds) => Object.fromEntries(ds.map((d) => [d, 1]));
// 2026-12-14 is a Monday
test("weeks start on Monday", () => {
  assert.equal(_test.weekOf(_test.toN("2026-12-14")), _test.weekOf(_test.toN("2026-12-20")));
  assert.notEqual(_test.weekOf(_test.toN("2026-12-20")), _test.weekOf(_test.toN("2026-12-21")));
});
test("no workouts gives zero", () => {
  assert.deepEqual(streak({}, [], "2026-12-20", 1), { current: 0, best: 0, restLeft: 1, todayDone: false });
});
test("consecutive days count, today open does not break", () => {
  const r = streak(days("2026-12-17", "2026-12-18", "2026-12-19"), [], "2026-12-20", 0);
  assert.equal(r.current, 3); assert.equal(r.todayDone, false);
});
test("a missed day with no rest allowance breaks the streak", () => {
  const r = streak(days("2026-12-16", "2026-12-18", "2026-12-19"), [], "2026-12-20", 0);
  assert.equal(r.current, 2); assert.equal(r.best, 2);
});
test("one rest day per week keeps the streak", () => {
  const r = streak(days("2026-12-16", "2026-12-18", "2026-12-19", "2026-12-20"), [], "2026-12-20", 1);
  assert.equal(r.current, 5); assert.equal(r.restLeft, 0); assert.equal(r.todayDone, true);
});
test("second rest day in the same week breaks it", () => {
  const r = streak(days("2026-12-14", "2026-12-16", "2026-12-18"), [], "2026-12-19", 1);
  assert.equal(r.current, 1); assert.equal(r.best, 3);
});
test("rest allowance resets on Monday", () => {
  // Sun 13th rest (week 1), Tue 15th rest (week 2)
  const r = streak(days("2026-12-12", "2026-12-14", "2026-12-16"), [], "2026-12-16", 1);
  assert.equal(r.current, 5);
});
test("approved holiday covers days, pending does not", () => {
  const hol = [{ from: "2026-12-10", to: "2026-12-18", status: "approved" }];
  assert.equal(streak(days("2026-12-09", "2026-12-19"), hol, "2026-12-20", 0).current, 11);
  const pend = [{ from: "2026-12-10", to: "2026-12-18", status: "pending" }];
  assert.equal(streak(days("2026-12-09", "2026-12-19"), pend, "2026-12-20", 0).current, 1);
});
test("rest days before the first workout are not counted", () => {
  assert.equal(streak(days("2026-12-19"), [], "2026-12-20", 3).current, 1);
});
test("old streak then gap shows zero current but keeps best", () => {
  const r = streak(days("2026-11-01", "2026-11-02", "2026-11-03"), [], "2026-12-20", 1);
  assert.equal(r.current, 0); assert.equal(r.best, 4);
});

test("runs lists past streaks and marks the live one", () => {
  const r = runs(days("2026-12-01", "2026-12-02", "2026-12-03", "2026-12-10", "2026-12-11", "2026-12-12"), [], "2026-12-13", 0);
  assert.equal(r.length, 2);
  assert.deepEqual([r[0].from, r[0].to, r[0].len, !!r[0].live], ["2026-12-01", "2026-12-03", 3, false]);
  assert.deepEqual([r[1].from, r[1].len, r[1].live], ["2026-12-10", 3, true]);
});

test("time off protects a streak but can't start one", async () => {
  const { streak, runs } = await import("../public/streak.js");
  const off = [{ status: "approved", from: "2026-12-01", to: "2026-12-14" }];
  const none = streak({}, off, "2026-12-14", 2);
  assert.equal(none.current, 0); assert.equal(none.best, 0); assert.equal(none.todayDone, false);
  const kept = streak({ "2026-11-30": 1 }, off, "2026-12-14", 2);
  assert.equal(kept.current, 15); assert.equal(kept.todayDone, false, "on time off is not the same as trained today");
  assert.equal(runs({ "2026-11-30": 1 }, off, "2026-12-14", 2).at(-1).len, 15);
  assert.deepEqual(runs({}, off, "2026-12-14", 2), []);
});

test("a post waiting for votes holds the streak, today's doesn't count early", async () => {
  const { streak, withPending } = await import("../public/streak.js");
  const days = { "2026-12-14": 1, "2026-12-15": 1 }, post = (date, status) => ({ date, status });
  assert.equal(streak(days, [], "2026-12-17", 0).current, 0);
  assert.equal(streak(withPending(days, [post("2026-12-16", "pending")], "2026-12-17"), [], "2026-12-17", 0).current, 3);
  assert.equal(streak(withPending(days, [post("2026-12-16", "denied")], "2026-12-17"), [], "2026-12-17", 0).current, 0);
  assert.deepEqual(withPending(days, [post("2026-12-17", "pending")], "2026-12-17"), days);
});

test("squad streak: new people don't reset it, breaking a streak does", async () => {
  const { groupStreak } = await import("../public/streak.js");
  const run = (from, to) => Object.fromEntries(Array.from({ length: to - from + 1 }, (_, i) => [`2026-12-${String(from + i).padStart(2, "0")}`, 1]));
  const T = "2026-12-20";
  assert.equal(groupStreak(["a", "b"], { a: run(1, 20), b: run(18, 20) }, [], T, 0), 20, "b joined on the 18th");
  assert.equal(groupStreak(["a", "b"], { a: run(1, 20) }, [], T, 0), 20, "b hasn't posted yet");
  assert.equal(groupStreak(["a", "b"], { a: run(1, 20), b: { ...run(2, 5), ...run(15, 20) } }, [], T, 0), 6, "b broke theirs");
  assert.equal(groupStreak(["a", "b"], { a: run(1, 20), b: run(2, 5) }, [], T, 0), 0);
  assert.equal(groupStreak(["a"], {}, [], T, 0), 0);
});
