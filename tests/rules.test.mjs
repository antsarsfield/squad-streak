import { test } from "node:test";
import assert from "node:assert/strict";
import { decideTimeOff, majority, VOTE_WINDOW } from "../netlify/lib/core.mjs";
import { streak } from "../public/streak.js";

const up = (n) => Object.fromEntries(Array.from({ length: n }, (_, i) => ["u" + i, { v: "up" }]));
const down = (n) => Object.fromEntries(Array.from({ length: n }, (_, i) => ["d" + i, { v: "down" }]));
const now = Date.now();

test("majority of the rest of the group", () => {
  assert.equal(majority(1), 1); assert.equal(majority(2), 2); assert.equal(majority(3), 2); assert.equal(majority(4), 3);
});
test("time off approves on a majority yes", () => {
  assert.equal(decideTimeOff({ created: now, votes: up(2) }, 3, now), "approved");
  assert.equal(decideTimeOff({ created: now, votes: up(1) }, 3, now), "pending");
});
test("time off is turned down once a majority can't be reached", () => {
  assert.equal(decideTimeOff({ created: now, votes: down(2) }, 3, now), "denied");
  assert.equal(decideTimeOff({ created: now, votes: down(1) }, 3, now), "pending");
});
test("voting closes after 48 hours", () => {
  assert.equal(decideTimeOff({ created: now - VOTE_WINDOW, votes: up(1) }, 3, now), "denied");
  assert.equal(decideTimeOff({ created: now - VOTE_WINDOW + 60e3, votes: up(1) }, 3, now), "pending");
});
test("two rest days a week, a third missed day breaks the streak", () => {
  const d = (...ds) => Object.fromEntries(ds.map((x) => [x, 1]));
  // Mon 14 to Sat 19 Dec 2026: rest Tue and Thu, train the rest
  assert.equal(streak(d("2026-12-14", "2026-12-16", "2026-12-18", "2026-12-19"), [], "2026-12-20", 2).current, 6);
  // three missed days in one week (Tue, Thu, Fri) breaks it
  assert.equal(streak(d("2026-12-14", "2026-12-16", "2026-12-19"), [], "2026-12-20", 2).current, 1);
});
test("time off doesn't use rest days", () => {
  const r = streak({ "2026-12-14": 1 }, [{ from: "2026-12-15", to: "2026-12-19", status: "approved" }], "2026-12-20", 2);
  assert.equal(r.current, 6); assert.equal(r.restLeft, 2);
});
