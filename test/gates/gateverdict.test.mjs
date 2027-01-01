import { test } from "node:test";
import assert from "node:assert/strict";
import { zanityProdVerdict } from "../../.github/scripts/gateverdict.mjs";

const finding = (severity) => ({ path: "src/example.mjs", line: 1, column: 1, severity, rule: "example-rule", message: "example message", fix: "example fix" });

test("zanity production verdict refuses an error finding", () => {
  const v = zanityProdVerdict({ findings: [finding("error")] }, 1);
  assert.equal(v.status, "fail");
  assert.equal(v.failureClass, "code");
  assert.equal(v.items.length, 1);
});

test("zanity production verdict refuses a warning finding because the repo baselines none", () => {
  const v = zanityProdVerdict({ findings: [finding("warning")] }, 1);
  assert.equal(v.status, "fail");
  assert.equal(v.failureClass, "code");
  assert.match(v.reason, /tolerance is zero/);
  assert.equal(v.items.length, 1);
});

test("zanity production verdict passes a clean report", () => {
  const v = zanityProdVerdict({ findings: [] }, 0);
  assert.equal(v.status, "pass");
});

test("zanity production verdict refuses an exit the report cannot explain", () => {
  const v = zanityProdVerdict({ findings: [] }, 1);
  assert.equal(v.status, "infra-error");
  assert.equal(v.failureClass, "infra");
});
