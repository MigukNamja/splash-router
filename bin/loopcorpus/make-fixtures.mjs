#!/usr/bin/env node
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { buildFixtures } from "./fixtures.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const DEFAULT_OUT = resolve(HERE, "../../test/loopdetect-corpus/fixtures");

function main() {
  const outDir = process.argv[2] ? resolve(process.argv[2]) : DEFAULT_OUT;
  const fixtures = buildFixtures();
  assert(fixtures.length > 0, `the fixture corpus must not be empty, buildFixtures returned ${fixtures.length} fixtures`);
  const counts = { b: 0, c: 0 };
  for (const fixture of fixtures) counts[fixture.class]++;
  assert(counts.b + counts.c === fixtures.length, `fixture classes counted ${counts.b + counts.c} of ${fixtures.length} fixtures`);
  mkdirSync(outDir, { recursive: true });
  for (const fixture of fixtures) {
    writeFileSync(join(outDir, `${fixture.name}.txt`), fixture.text);
  }
  const manifest = {
    note: "Issue #18 phase-1 labeled corpus. Class b = structured-output false-positive bait (benign, synthetic); class c = true loops (synthetic, safe to commit). Class a (real reasoning) is harvested at runtime by bin/loopcorpus/harvest.mjs and never committed. Regenerate with: node bin/loopcorpus/make-fixtures.mjs",
    generatedBy: "bin/loopcorpus/make-fixtures.mjs",
    fixtures: fixtures.map(({ name, class: cls, shape, why, phase2 }) => (phase2 ? { name, class: cls, shape, why, phase2 } : { name, class: cls, shape, why })),
  };
  writeFileSync(join(outDir, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
  process.stdout.write(`wrote ${fixtures.length} fixtures (b=${counts.b}, c=${counts.c}) to ${outDir}\n`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();