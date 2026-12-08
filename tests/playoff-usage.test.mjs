import assert from "node:assert/strict";
import test from "node:test";

import {
  assessPlayoffUsage,
  remainingFranchiseMatchWeeks,
} from "../src/league/playoff-usage.ts";

test("remaining franchise match weeks include all unfinished S20 weeks", () => {
  assert.deepEqual(
    remainingFranchiseMatchWeeks("Wizards", "2026-12-07"),
    [6, 7, 8, 9, 10],
  );
  assert.deepEqual(
    remainingFranchiseMatchWeeks("Wizards", "2027-01-20"),
    [10],
  );
});

test("playoff usage requires 2 doubles and 3 standard slot uses per remaining week", () => {
  const result = assessPlayoffUsage([
    {slot:"A",name:"A",doublesRemaining:5,standardRemaining:5,combinedRemaining:10},
    {slot:"B",name:"B",doublesRemaining:5,standardRemaining:5,combinedRemaining:10},
    {slot:"C",name:"C",doublesRemaining:5,standardRemaining:5,combinedRemaining:10},
    {slot:"D",name:"D",doublesRemaining:5,standardRemaining:5,combinedRemaining:10},
    {slot:"E",name:"E",doublesRemaining:5,standardRemaining:5,combinedRemaining:10},
  ], [6,7,8,9,10]);

  assert.equal(result.requiredDoubles, 10);
  assert.equal(result.requiredStandard, 15);
  assert.equal(result.requiredCombined, 25);
  assert.equal(result.canFinish, true);
});

test("playoff usage catches mode-specific and combined shortages", () => {
  const modeShort = assessPlayoffUsage([
    {slot:"A",name:"A",doublesRemaining:5,standardRemaining:5,combinedRemaining:10},
    {slot:"B",name:"B",doublesRemaining:4,standardRemaining:5,combinedRemaining:10},
    {slot:"C",name:"C",doublesRemaining:0,standardRemaining:5,combinedRemaining:10},
    {slot:"D",name:"D",doublesRemaining:0,standardRemaining:5,combinedRemaining:10},
    {slot:"E",name:"E",doublesRemaining:0,standardRemaining:5,combinedRemaining:10},
  ], [6,7,8,9,10]);
  assert.equal(modeShort.availableDoubles, 9);
  assert.equal(modeShort.canFinish, false);

  const combinedShort = assessPlayoffUsage([
    {slot:"A",name:"A",doublesRemaining:5,standardRemaining:5,combinedRemaining:4},
    {slot:"B",name:"B",doublesRemaining:5,standardRemaining:5,combinedRemaining:4},
    {slot:"C",name:"C",doublesRemaining:5,standardRemaining:5,combinedRemaining:4},
    {slot:"D",name:"D",doublesRemaining:5,standardRemaining:5,combinedRemaining:4},
    {slot:"E",name:"E",doublesRemaining:5,standardRemaining:5,combinedRemaining:4},
  ], [6,7,8,9,10]);
  assert.equal(combinedShort.availableCombined, 20);
  assert.equal(combinedShort.canFinish, false);
});
