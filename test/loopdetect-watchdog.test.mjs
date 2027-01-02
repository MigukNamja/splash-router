import { test } from "node:test";
import assert from "node:assert";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createStreamEntry, observe } from "../src/stream.mjs";
import { LOOP_DEFAULTS } from "../src/loopdetect.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const FIXTURES = join(HERE, "loopdetect-corpus", "fixtures");

function makeCtx() {
  return {
    loopDetect: true,
    loopOpts: { ...LOOP_DEFAULTS },
    loopCheckMs: 0,
    loopClearMisses: 3,
    stuckMs: 5000,
    noProgress: { enabled: false, chars: 50, breaches: 2, windowMs: 300000 },
    models: { "qwen4-35b": { breaches: [] } },
  };
}

function readManifest() {
  return JSON.parse(readFileSync(join(FIXTURES, "manifest.json"), "utf8")).fixtures;
}

function readFixture(name) {
  return readFileSync(join(FIXTURES, `${name}.txt`), "utf8");
}

function feedChunked(ctx, name, chunkSize = 32) {
  const entry = createStreamEntry(ctx, "qwen4-35b", { req: {}, res: {}, body: Buffer.from("{}") });
  const text = readFixture(name);
  let firstHitChunk = null;
  let chunk = 0;
  for (let i = 0; i < text.length; i += chunkSize) {
    observe(ctx, entry, Buffer.from(text.slice(i, i + chunkSize)), false);
    chunk++;
    if (firstHitChunk === null && entry.loopSince !== null) firstHitChunk = chunk;
  }
  return { entry, firstHitChunk };
}

test("no class-b fixture ever earns loopSince through the stream path", () => {
  const ctx = makeCtx();
  const bait = readManifest().filter(f => f.class === "b");
  assert.ok(bait.length >= 27, "expected the full class-b corpus");
  const hits = [];
  for (const fixture of bait) {
    const { entry, firstHitChunk } = feedChunked(ctx, fixture.name);
    if (entry.loopSince !== null || firstHitChunk !== null) hits.push(fixture.name);
    assert.equal(entry.loopSince, null, `${fixture.name} must never earn loopSince`);
  }
  assert.deepEqual(hits, [], `class-b false positives through the stream path: ${hits.join(", ")}`);
});

test("the sustained production signature earns loopSince and it persists", () => {
  const ctx = makeCtx();
  const { entry, firstHitChunk } = feedChunked(ctx, "c-prod-signature-sustained");
  assert.ok(entry.loopSince !== null, "the sustained signature must earn loopSince");
  assert.ok(firstHitChunk !== null && firstHitChunk >= 1, "first-hit chunk must be reported");
  const earnedAt = entry.loopSince;
  const tail = " the the the".repeat(40);
  for (let i = 0; i < tail.length; i += 32) observe(ctx, entry, Buffer.from(tail.slice(i, i + 32)), false);
  assert.equal(entry.loopSince, earnedAt, "loopSince must persist while the loop continues");
  console.log(`[watchdog-test] c-prod-signature-sustained first hit at chunk ${firstHitChunk}`);
});

test("a varied-wording loop earns loopSince through the stream path", () => {
  const ctx = makeCtx();
  const { entry, firstHitChunk } = feedChunked(ctx, "c-parrot-phrases");
  assert.ok(entry.loopSince !== null, "the varied-wording loop must earn loopSince");
  assert.ok(firstHitChunk !== null, "first-hit chunk must be reported");
  console.log(`[watchdog-test] c-parrot-phrases first hit at chunk ${firstHitChunk}`);
});

test("the short-evidence signature stays clean through the stream path (miss by design)", () => {
  const ctx = makeCtx();
  const { entry } = feedChunked(ctx, "c-prod-signature-12");
  assert.equal(entry.loopSince, null, "the 12-char snapshot must miss by design");
});