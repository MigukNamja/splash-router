import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isNodeTestArgv, renderSuiteArgv, deadlineFlag } from "../../.github/scripts/suite-guard.mjs";
import { contractArgv } from "../../.github/scripts/domainslib/manifest.mjs";
import { childEnv } from "../../.github/scripts/domainslib/child.mjs";
import { plan } from "../../.github/scripts/domainslib/plan.mjs";
import { assertRunnableArgv, runCommand } from "../../.github/scripts/domainslib/runone.mjs";
import { runVerdictOutcome } from "../../.github/scripts/domainslib/outcomes.mjs";

const ROOT = join(import.meta.dirname, "..", "..");

test("a suite argv is recognized as node --test and anything else is not", () => {
  assert.equal(isNodeTestArgv(["node", "--test", "test/**/*.test.mjs"]), true, "the domains suite argv was not recognized as a node --test row, so its child would run without the egress guard and a reporter");
  assert.equal(isNodeTestArgv(["node", "--test", "test/loopdetect.test.mjs"]), true, "the contract argv was not recognized as a node --test row, so the always-run group would run unguarded");
  assert.equal(isNodeTestArgv(["bash", "-c", "echo hi"]), false, "a non-node argv was recognized as a suite row, so it would be handed the node test guards it cannot use");
  assert.equal(isNodeTestArgv(["node", "--test-reporter=tap", "test/x.test.mjs"]), false, "a node argv without a --test token was recognized as a suite row, so it would carry guards for a runner shape the seam never wrote");
  assert.throws(() => isNodeTestArgv("node --test x"), /is asked about/, "a command string was accepted by the argv classifier, so a leftover string row would classify by accident instead of failing at the seam");
});

test("the seam splices exactly one deadline into a suite argv and leaves other argvs alone", () => {
  const rendered = renderSuiteArgv(["node", "--test", "test/**/*.test.mjs"], { SUITE_TEST_TIMEOUT_MS: "60000" });
  assert.deepEqual(rendered, ["node", "--test", "--test-timeout=60000", "test/**/*.test.mjs"], "the deadline was not spliced in right after node --test, so the shard would run under node's default deadline or a doubled one");
  assert.equal(rendered.filter((a) => a.startsWith("--test-timeout")).length, 1, "the rendered argv carried more than one deadline, and node would run the shard under whichever it reads last");
  assert.equal(renderSuiteArgv(["node", "--test", "x"], { SUITE_TEST_TIMEOUT_MS: "60000" }).length, 4, "the rendered argv did not grow by exactly the deadline argument, so the seam dropped or duplicated something");
  assert.deepEqual(renderSuiteArgv(["bash", "-c", "echo hi"]), ["bash", "-c", "echo hi"], "a non-suite argv was rewritten by the seam, so a command row would gain a deadline flag it never asked for");
  assert.throws(() => renderSuiteArgv(["node", "--test", "--test-timeout=10", "x"], { SUITE_TEST_TIMEOUT_MS: "60000" }), /already carries a deadline/, "an argv that already carried a deadline was spliced with a second one, and the shard would run under a deadline nobody set");
  assert.equal(deadlineFlag({ SUITE_TEST_TIMEOUT_MS: "60000" }), "--test-timeout=60000", "the deadline flag did not carry the set deadline into the token the argv splice hands node");
});

test("the contract group is built as an argv of node --test plus every contract path", () => {
  const manifest = { contractSuites: [{ path: "test/a.test.mjs" }, { path: "test/b.test.mjs" }] };
  assert.deepEqual(contractArgv(manifest), ["node", "--test", "test/a.test.mjs", "test/b.test.mjs"], "the contract argv did not carry node --test plus every contract path, so the always-run group would run the wrong files");
  assert.throws(() => contractArgv({ contractSuites: [] }), /empty map/, "an empty contractSuites map was accepted, so the always-run group would be an empty argv that reports a run that checked nothing");
  assert.throws(() => contractArgv({ contractSuites: [{ path: "" }] }), /no path/, "a contract suite with an empty path was accepted, so the group would run a literal empty string as a test file");
});

test("the child environment carries the suite guards only for a node --test argv", () => {
  const guarded = childEnv(false, ["node", "--test", "test/**/*.test.mjs"], {});
  assert.equal(typeof guarded.NODE_OPTIONS, "string", "a suite argv's child ran without NODE_OPTIONS, so the egress guard and stall dump never loaded");
  assert.ok(guarded.NODE_OPTIONS.includes("netguard.cjs"), "the suite child's NODE_OPTIONS did not carry the egress guard, so a domain could reach the network unguarded");
  const plain = childEnv(false, ["bash", "-c", "echo hi"], {});
  assert.equal(plain.NODE_OPTIONS, undefined, "a non-suite argv's child was handed the node test guards, so it would load a reporter for a runner shape it does not use");
  assert.throws(() => childEnv(false, "node --test x", {}), /non-empty list/, "a command string was accepted by childEnv, so a leftover string row would decide the guard question by accident");
});

test("runCommand and runVerdictOutcome each refuse a malformed argv at their own entry", async () => {
  const root = mkdtempSync(join(tmpdir(), "splash-argv-"));
  try {
    await assert.rejects(
      () => runCommand(root, { name: "d", entry: { argv: "node --test x", tap: true }, index: 0 }, `${root}/log`),
      /not a list/,
      "runCommand accepted a command string, and the domains runner would spawn node with no arguments and report a pass",
    );
    assert.ok(!existsSync(`${root}/log.d-0.log`), "runCommand opened a suite log before the validator threw, so a rejected row still wrote into the log tree");
    await assert.rejects(
      () => runCommand(root, { name: "d", entry: { argv: [""], tap: true }, index: 0 }, `${root}/log`),
      /no test/,
      "runCommand accepted a blank argument, and node would read it as a test path that matches nothing",
    );
    assert.throws(
      () => runVerdictOutcome(root, "d", { argv: "node --test x" }, { status: 0, logPath: `${root}/d-0.log` }),
      /not a list/,
      "runVerdictOutcome accepted a command string, and a verdict line would name a row no validator ever checked",
    );
    assert.throws(
      () => runVerdictOutcome(root, "d", { argv: [] }, { status: 0, logPath: `${root}/d-0.log` }),
      /no test/,
      "runVerdictOutcome accepted an empty argv, and the verdict would name a suite that ran nothing",
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("the shared argv validator refuses every shape the manifest must not carry", () => {
  assertRunnableArgv(["node", "--test", "test/**/*.test.mjs"], "the row");
  assert.throws(() => assertRunnableArgv("node --test x", "the row"), /not a list/, "a command string was accepted by the shared validator, and a leftover string row would reach spawn as if it were an argv");
  assert.throws(() => assertRunnableArgv([], "the row"), /no test/, "an empty argv was accepted, and the domain would be reported as passing without running anything");
  assert.throws(() => assertRunnableArgv([""], "the row"), /no test/, "a blank argument was accepted, and node would read it as a test path that matches nothing");
  assert.throws(() => assertRunnableArgv(["node", "--test", 7], "the row"), /no test/, "a non-string argument was accepted, and spawn would receive a number where a path belongs");
});

test("the manifest and the plan carry argv arrays where the command strings used to be", () => {
  const manifest = JSON.parse(readFileSync(join(ROOT, "domains.json"), "utf8"));
  assert.ok(Array.isArray(manifest.domains) && manifest.domains.length > 0, "domains.json declared no domains, so there is no suite schema to check");
  for (const domain of manifest.domains) {
    assert.ok(Array.isArray(domain.suite) && domain.suite.length > 0, `domain ${domain.name} declared no suite entries, so the schema check covered nothing`);
    for (const entry of domain.suite) {
      assert.ok(Array.isArray(entry.argv) && entry.argv.length > 0, `domain ${domain.name} suite entry carries ${JSON.stringify(entry.argv)} as its argv, and a row without one runs nothing`);
      assert.ok(entry.argv.every((a) => typeof a === "string" && a !== ""), `domain ${domain.name} suite argv carries a blank argument, and node reads a blank as a test path that matches nothing`);
      assert.equal(entry.command, undefined, `domain ${domain.name} suite entry still carries a command string, and a shell-interpreted row is exactly what the argv schema removed`);
    }
  }
  const result = plan(ROOT, { all: true, base: "origin/main" });
  assert.ok(Array.isArray(result.contract.argv) && result.contract.argv.length > 0, `the plan's contract carries ${JSON.stringify(result.contract.argv)} as its argv, and a group without one reports a run that checked nothing`);
  assert.equal(result.contract.command, undefined, "the plan's contract still carries a command string, so a consumer would run it through a shell");
  for (const { domain } of result.selected) {
    for (const entry of domain.suite) {
      assert.ok(Array.isArray(entry.argv), `planned domain ${domain.name} suite entry carries ${JSON.stringify(entry.argv)} as its argv, and the runner would spawn nothing`);
    }
  }
});