import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

test("#119: gitleaks rejects a secret-shaped dummy outside the allowlist", (t) => {
  const probe = spawnSync("gitleaks", ["version"], { encoding: "utf8" });
  if (probe.status !== 0) {
    t.skip("gitleaks is not installed");
    return;
  }
  const dir = mkdtempSync(join(tmpdir(), "splash-gitleaks-"));
  try {
    const git = (args) => spawnSync("git", args, { cwd: dir, encoding: "utf8" });
    assert.equal(git(["init", "-q", "-b", "main"]).status, 0);
    writeFileSync(join(dir, "fixture.txt"), `token: "${"ghp_0123456789abcdef"}XYZ"\n`);
    assert.equal(git(["add", "fixture.txt"]).status, 0);
    assert.equal(git(["-c", "user.email=gate@invalid", "-c", "user.name=gate", "commit", "-qm", "fixture"]).status, 0);
    const scan = spawnSync("gitleaks", ["git", "--redact", "."], { cwd: dir, encoding: "utf8" });
    assert.equal(scan.status, 1, scan.stderr || scan.stdout);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
