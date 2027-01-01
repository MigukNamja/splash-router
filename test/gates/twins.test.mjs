import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";

test("tracked shipped copies match their sources and launchd templates are portable", () => {
  const copies = execFileSync("git", ["ls-files", "-z", "--", ".sandcastle/**"], { encoding: "utf8" })
    .split("\0")
    .filter(Boolean);
  for (const copy of copies) {
    const source = copy.slice(".sandcastle/".length);
    assert.ok(existsSync(source), `${copy} has no source at ${source}`);
    assert.deepEqual(readFileSync(copy), readFileSync(source), `${copy} differs from ${source}`);
  }
  const plists = execFileSync("git", ["ls-files", "-z", "--", "bin/launchd/*.plist"], { encoding: "utf8" })
    .split("\0")
    .filter(Boolean);
  assert.ok(plists.length > 0, "the launchd template set is empty");
  for (const plist of plists) {
    const text = readFileSync(plist, "utf8");
    assert.ok(!text.includes("/Users/"), `${plist} contains a host-specific path`);
    assert.match(text, /@SPLASHD_HOME@/, `${plist} lacks the home placeholder`);
    assert.match(text, /@SPLASHD_VAR@/, `${plist} lacks the var placeholder`);
  }
});
