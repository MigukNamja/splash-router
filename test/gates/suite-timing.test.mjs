import { test } from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_TEST_TIMEOUT_MS, suiteTestTimeoutMs } from "../../.github/scripts/suite-timing.mjs";
import * as guard from "../../.github/scripts/suite-guard.mjs";

test("the suite deadline resolves to the whole positive milliseconds it was set to, and to the default otherwise", () => {
  assert.equal(suiteTestTimeoutMs({}), DEFAULT_TEST_TIMEOUT_MS, "an empty environment resolved the deadline to something other than the default, and every run would budget its timers against a deadline nobody set");
  assert.equal(suiteTestTimeoutMs({ SUITE_TEST_TIMEOUT_MS: "60000" }), 60000, "a deadline set to 60000 resolved to something else, and the run would budget timers against a deadline that is not the one the caller asked for");
  assert.equal(suiteTestTimeoutMs({ SUITE_TEST_TIMEOUT_MS: "6e2" }), 600, "a deadline set as the numeric string 6e2 resolved to something other than 600, and the run would budget timers against a deadline that is not the number the caller wrote");
  for (const value of ["abc", "", "0", "-5", "1.5"]) {
    assert.equal(suiteTestTimeoutMs({ SUITE_TEST_TIMEOUT_MS: value }), DEFAULT_TEST_TIMEOUT_MS, `SUITE_TEST_TIMEOUT_MS=${JSON.stringify(value)} resolved to something other than the default, and a deadline that is not a positive whole number of milliseconds reaches node inside --test-timeout`);
  }
});

test("suite-guard and the timing module hand out the same deadline resolver and the same flag", () => {
  assert.equal(guard.suiteTestTimeoutMs, suiteTestTimeoutMs, "suite-guard hands out a suiteTestTimeoutMs that is not the timing module's, so the guard and the stall dump would resolve deadlines by different code");
  assert.equal(guard.TEST_TIMEOUT_ENV, "SUITE_TEST_TIMEOUT_MS", `suite-guard exports ${JSON.stringify(guard.TEST_TIMEOUT_ENV)} as the deadline's environment name, and a child spawned under a different name reads the default instead of the set deadline`);
  assert.equal(guard.DEFAULT_TEST_TIMEOUT_MS, DEFAULT_TEST_TIMEOUT_MS, "suite-guard re-exports a default deadline that is not the timing module's, so its flags and its budget math disagree about what the default is");
  assert.equal(guard.deadlineFlag({}), "--test-timeout=300000", `deadlineFlag under an empty environment rendered ${JSON.stringify(guard.deadlineFlag({}))} instead of the default deadline's flag, and a solo re-run would carry a deadline that is not the one the run budgeted`);
  assert.equal(guard.deadlineFlag({ SUITE_TEST_TIMEOUT_MS: "60000" }), "--test-timeout=60000", "deadlineFlag did not carry the set deadline into the flag it hands node");
});