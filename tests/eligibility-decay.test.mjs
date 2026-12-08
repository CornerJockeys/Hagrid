import assert from "node:assert/strict";
import test from "node:test";

import {buildEligibilityDecay, eligibilityReachedDuringWeek} from "../src/eligibility-decay.ts";

test("eligibility points remain active through 30 days after the scrim", () => {
  const points = buildEligibilityDecay(
    [{playerId: "1", createdDate: "2026-09-01", points: 30}],
    30,
    "2026-09-28",
  );
  const byDate = new Map(points.map(point => [point.date, point]));
  assert.equal(byDate.get("2026-10-01")?.points, 30);
  assert.equal(byDate.get("2026-10-02")?.points, 0);
});

test("Monday eligibility remains locked for the entire league week", () => {
  const points = buildEligibilityDecay(
    [{playerId: "1", createdDate: "2026-09-01", points: 30}],
    30,
    "2026-09-30",
  );
  const byDate = new Map(points.map(point => [point.date, point]));

  assert.equal(byDate.get("2026-09-28")?.eligible, true);
  assert.equal(byDate.get("2026-10-02")?.points, 0);
  assert.equal(byDate.get("2026-10-02")?.eligible, true);
  assert.equal(byDate.get("2026-10-04")?.eligible, true);
  assert.equal(byDate.get("2026-10-05")?.eligible, false);
});

test("reaching the requirement midweek unlocks the rest of that week", () => {
  const points = buildEligibilityDecay(
    [{playerId: "1", createdDate: "2026-09-29", points: 30}],
    30,
    "2026-09-30",
  );
  const byDate = new Map(points.map(point => [point.date, point]));

  assert.equal(byDate.get("2026-09-28")?.eligible, false);
  assert.equal(byDate.get("2026-09-29")?.points, 30);
  assert.equal(byDate.get("2026-09-29")?.eligible, true);
  assert.equal(byDate.get("2026-10-04")?.eligible, true);
  assert.equal(byDate.get("2026-10-05")?.eligible, true);
});


test("historical Match Week eligibility latches if threshold is reached any time Monday through Sunday", () => {
  const events = [
    {playerId:"1", createdDate:"2026-12-09", points:30},
  ];
  const result = eligibilityReachedDuringWeek(events, 30, "2026-12-07", "2026-12-13");
  assert.deepEqual(result, {
    eligible:true,
    firstEligibleDate:"2026-12-09",
    pointsAtFirstEligibility:30,
  });
});

test("historical Match Week eligibility does not look beyond the requested week", () => {
  const events = [
    {playerId:"1", createdDate:"2026-12-14", points:30},
  ];
  const result = eligibilityReachedDuringWeek(events, 30, "2026-12-07", "2026-12-20");
  assert.equal(result.eligible, false);
});
