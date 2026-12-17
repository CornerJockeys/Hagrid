import assert from "node:assert/strict";
import test from "node:test";
import {
  assessLock, buildLockSnapshot, canCaptureLock, easternEventTimestamp,
  eligibilityLockPassed, getEligibilityLockState, lockPoints, lockResult,
  lockedStatus, runScheduledEligibilityLock,
} from "../src/eligibility-lock.ts";

const event = (playerId, timestamp, points) => ({
  playerId, createdDate: timestamp.slice(0, 10),
  createdAt: easternEventTimestamp(timestamp), points,
});
const requirements = {FL: 30, AL: 40, CL: 40, ML: 50};
const captureTime = new Date("2027-01-05T17:00:00Z");
const ledger = [
  event("1", "2026-12-04 23:59:59", 100), // expired before lock
  event("1", "2026-12-05 00:00:00", 20),  // still active on lock date
  event("1", "2027-01-04 11:59:59.999999", 5),
  event("1", "2027-01-04 12:00:00.000000", 5),
  event("1", "2027-01-04 12:00:00.000001", 100), // too late
  event("2", "2027-01-05 09:00:00", 50), // too late
];

test("eligibility lock is noon ET inclusive; publication delay and rolling-window bounds are separate", () => {
  assert.equal(eligibilityLockPassed(new Date("2027-01-04T16:59:59Z")), false);
  assert.equal(eligibilityLockPassed(new Date("2027-01-04T17:00:00Z")), true);
  assert.equal(canCaptureLock(new Date("2027-01-05T16:59:59Z")), false);
  assert.equal(canCaptureLock(captureTime), true);
  assert.equal(canCaptureLock(new Date("2027-01-11T05:00:00Z")), false);
});

test("projection retains points through day 30 but excludes scrims even one microsecond after noon", () => {
  const points = lockPoints(ledger);
  assert.deepEqual({...points}, {"1": 30});
  assert.deepEqual(assessLock(points, requirements, "1", "FL"), {points: 30, requirement: 30, eligible: true});
  assert.deepEqual(assessLock(points, requirements, "1", "AL"), {points: 30, requirement: 40, eligible: false});
  assert.deepEqual(assessLock(points, requirements, "2", "FL"), {points: 0, requirement: 30, eligible: false});
  assert.equal(assessLock(points, requirements, "1", null).eligible, null);
});

test("lock capture cannot silently freeze stale or imprecise input", () => {
  assert.throws(() => buildLockSnapshot(ledger.slice(0, 4), requirements, captureTime), /not advanced/);
  assert.throws(() => buildLockSnapshot([...ledger, {playerId:"3", createdDate:"2027-01-04", points: 40}], requirements, captureTime), /timestamp/);
  assert.throws(() => buildLockSnapshot(ledger, {FL:30}, captureTime), /requirements/);
  assert.throws(() => buildLockSnapshot(ledger.slice(2), requirements, captureTime), /active window/);
  assert.throws(() => buildLockSnapshot(ledger, requirements, new Date("2027-01-11T05:00:00Z")), /window/);
});

test("locked snapshot is read once per state request and remains independent of later point decay", async () => {
  const snapshot = buildLockSnapshot(ledger, requirements, captureTime);
  let reads = 0;
  const env = {DB:{prepare(sql) {
    assert.match(sql, /SELECT snapshot_json/);
    reads++;
    return {bind(season) {assert.equal(season, 20); return {first: async () => ({snapshot_json:JSON.stringify(snapshot)})};}};
  }}};
  assert.equal((await getEligibilityLockState(env, new Date("2027-01-04T16:59:59Z"))).phase, "live");
  assert.equal(reads, 0);
  const locked = await getEligibilityLockState(env, new Date("2027-01-18T18:00:00Z"));
  assert.equal(locked.phase, "locked");
  assert.equal(lockedStatus(lockResult(locked, "1", "FL")), "Eligible — Locked");
  assert.equal(lockedStatus(lockResult(locked, "2", "FL")), "Not Eligible — Locked");
  await runScheduledEligibilityLock(env, {scheduledTime:captureTime.getTime()});
  assert.equal(reads, 2); // scheduler reads existing snapshot, then skips fetch/write
});

test("missing snapshot is pending rather than falsely declaring a player ineligible", async () => {
  const env = {DB:{prepare: () => ({bind: () => ({first: async () => null})})}};
  const state = await getEligibilityLockState(env, new Date("2027-01-04T17:00:00Z"));
  assert.equal(state.phase, "pending");
  assert.deepEqual(lockResult(state, "1", "FL"), {points:null, requirement:null, eligible:null});
});
