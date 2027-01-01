import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(new URL("../../.github/scripts/zanityledger.mjs", import.meta.url));

const makeRepo = (baseRows, headRows, url) => {
  const dir = mkdtempSync(join(tmpdir(), "splash-zanityledger-"));
  const git = (args) => spawnSync("git", args, { cwd: dir, encoding: "utf8" });
  assert.equal(git(["init", "-q", "-b", "main"]).status, 0);
  const ledger = join(dir, ".zanity-confirmed.json");
  const config = join(dir, "zanity.toml");
  writeFileSync(ledger, `${JSON.stringify(baseRows)}\n`);
  writeFileSync(config, `[infer]\nurl = ${JSON.stringify(url)}\n[semantic]\nurl = ${JSON.stringify(url)}\n`);
  assert.equal(git(["add", "."]).status, 0);
  assert.equal(git(["-c", "user.email=gate@invalid", "-c", "user.name=gate", "commit", "-qm", "base"]).status, 0);
  const base = git(["rev-parse", "HEAD"]).stdout.trim();
  writeFileSync(ledger, `${JSON.stringify(headRows)}\n`);
  writeFileSync(join(dir, "head.txt"), "head\n");
  assert.equal(git(["add", "."]).status, 0);
  assert.equal(git(["-c", "user.email=gate@invalid", "-c", "user.name=gate", "commit", "-qm", "head"]).status, 0);
  return { dir, base };
};

const run = (dir, base) => {
  const env = { ...process.env, VERIFY_BASE: base };
  delete env.GIT_DIR;
  delete env.GIT_WORK_TREE;
  delete env.GIT_INDEX_FILE;
  return spawnSync(process.execPath, [script], { cwd: dir, env, encoding: "utf8" });
};

test("zanityledger does not probe optional models when there is no ledger work", (t) => {
  const { dir, base } = makeRepo([], [], "://not-a-url");
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const result = run(dir, base);
  assert.equal(result.status, 0, result.stderr || result.stdout);
  assert.ok(!result.stderr.includes("SKIP"), result.stderr);
  assert.ok(!result.stderr.includes("FAIL"), result.stderr);
});

test("zanityledger still reports unavailable models for a real removal", (t) => {
  const entry = { rule: "example", path: "src/example.mjs", unit_name: "example" };
  const { dir, base } = makeRepo([entry], [], "");
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const result = run(dir, base);
  assert.equal(result.status, 0, result.stderr || result.stdout);
  assert.match(result.stderr, /SKIP infer/);
  assert.match(result.stderr, /SKIP semantic/);
  assert.match(result.stderr, /gate-verdict/);
});
