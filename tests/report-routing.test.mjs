import assert from "node:assert/strict";
import test from "node:test";

import {reportPostTarget} from "../src/commands/report.ts";
import {reportDivisions} from "../src/dumps/format.ts";

test("division reports target only the selected division", () => {
  assert.deepEqual(reportDivisions("FL"), ["FL"]);
  assert.deepEqual(reportDivisions("ML"), ["ML"]);
  assert.deepEqual(reportDivisions(null), ["FL", "AL", "CL", "ML"]);
});

test("division reports post in the invoking channel while full reports use report threads", () => {
  assert.deepEqual(
    reportPostTarget("CL", "channel-123", "thread-999"),
    {kind:"channel", id:"channel-123"},
  );
  assert.equal(reportPostTarget("CL", undefined, "thread-999"), null);
  assert.deepEqual(
    reportPostTarget(null, "channel-123", "thread-999"),
    {kind:"thread", id:"thread-999"},
  );
});
