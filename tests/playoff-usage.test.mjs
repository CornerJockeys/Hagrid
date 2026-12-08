import assert from "node:assert/strict";
import test from "node:test";

import {
  assessPlayoffUsage,
  remainingFranchiseMatchWeeks,
} from "../src/playoffs/usage.ts";

test("remaining franchise match weeks include unfinished S20 weeks", () => {
  assert.deepEqual(remainingFranchiseMatchWeeks("Wizards", "2026-12-07"), [6,7,8,9,10]);
  assert.deepEqual(remainingFranchiseMatchWeeks("Wizards", "2027-01-20"), [10]);
  assert.deepEqual(remainingFranchiseMatchWeeks("Wizards", "2027-01-25"), []);
});

test("playoff usage requires two 2s slots and three 3s slots per remaining week", () => {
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

test("playoff usage detects mode and coupled combined shortages", () => {
  const doublesShort = assessPlayoffUsage([
    {slot:"A",name:"A",doublesRemaining:5,standardRemaining:5,combinedRemaining:10},
    {slot:"B",name:"B",doublesRemaining:4,standardRemaining:5,combinedRemaining:10},
    {slot:"C",name:"C",doublesRemaining:0,standardRemaining:5,combinedRemaining:10},
    {slot:"D",name:"D",doublesRemaining:0,standardRemaining:5,combinedRemaining:10},
    {slot:"E",name:"E",doublesRemaining:0,standardRemaining:5,combinedRemaining:10},
  ], [6,7,8,9,10]);
  assert.equal(doublesShort.canFinish, false);
  assert.equal(doublesShort.reason, "2s");

  const combinedShort = assessPlayoffUsage([
    {slot:"A",name:"A",doublesRemaining:5,standardRemaining:5,combinedRemaining:4},
    {slot:"B",name:"B",doublesRemaining:5,standardRemaining:5,combinedRemaining:4},
    {slot:"C",name:"C",doublesRemaining:5,standardRemaining:5,combinedRemaining:4},
    {slot:"D",name:"D",doublesRemaining:5,standardRemaining:5,combinedRemaining:4},
    {slot:"E",name:"E",doublesRemaining:5,standardRemaining:5,combinedRemaining:4},
  ], [6,7,8,9,10]);
  assert.equal(combinedShort.canFinish, false);
  assert.equal(combinedShort.reason, "combined");
});

test("exact feasibility catches a combined-cap distribution that simple totals miss", () => {
  const result = assessPlayoffUsage([
    {slot:"A",name:"A",doublesRemaining:2,standardRemaining:0,combinedRemaining:2},
    {slot:"B",name:"B",doublesRemaining:2,standardRemaining:0,combinedRemaining:2},
    {slot:"C",name:"C",doublesRemaining:0,standardRemaining:2,combinedRemaining:2},
    {slot:"D",name:"D",doublesRemaining:0,standardRemaining:2,combinedRemaining:2},
    {slot:"E",name:"E",doublesRemaining:2,standardRemaining:2,combinedRemaining:2},
  ], [9,10]);

  assert.equal(result.doublesCapacity, 6);
  assert.equal(result.standardCapacity, 6);
  assert.equal(result.combinedCapacity, 10);
  assert.equal(result.requiredCombined, 10);
  assert.equal(result.canFinish, true);
});
