import { test } from "node:test";
import assert from "node:assert";
import {
  inputHash, ngramSet, jaccard, nearDuplicate, createLineage, noteCompletion, strikesWithin,
} from "../src/lineage.mjs";

const paragraph = "the quick brown fox jumps over the lazy dog while the engine reclaims cached state pages under memory pressure and resumes generation from a stale prefix ";
const longOutput = paragraph.repeat(8);
const variedOutput = paragraph.repeat(4) + "a completely different passage about unrelated tooling and repository gates that shares almost no vocabulary with the first half ";

test("inputHash is stable and differs for different bodies", () => {
  const a = inputHash(Buffer.from("request-one"));
  const b = inputHash(Buffer.from("request-one"));
  const c = inputHash(Buffer.from("request-two"));
  assert.equal(a, b);
  assert.notEqual(a, c);
  assert.equal(a.length, 16);
});

test("jaccard measures set overlap", () => {
  assert.equal(jaccard(new Set(["a", "b"]), new Set(["a", "b"])), 1);
  assert.equal(jaccard(new Set(["a", "b"]), new Set(["c", "d"])), 0);
  assert.equal(jaccard(new Set(), new Set()), 1);
});

test("nearDuplicate flags identical long outputs", () => {
  const match = nearDuplicate(longOutput, longOutput, { minWords: 100 });
  assert.ok(match.dup);
  assert.equal(match.jaccard, 1);
});

test("nearDuplicate ignores varied outputs", () => {
  const match = nearDuplicate(longOutput, variedOutput, { minWords: 100 });
  assert.ok(!match.dup, `varied output should not be a near-duplicate (jaccard ${match.jaccard})`);
});

test("nearDuplicate ignores outputs below the word floor", () => {
  const match = nearDuplicate("OK", "OK", { minWords: 300 });
  assert.ok(!match.dup);
  assert.equal(match.words, 1);
});

test("noteCompletion strikes near-duplicates across differing inputs", () => {
  const lineage = createLineage({ minWords: 50 });
  const first = noteCompletion(lineage, "m", { inputHash: "aaa", output: longOutput }, 1000);
  assert.equal(first.kind, "fresh");
  const second = noteCompletion(lineage, "m", { inputHash: "bbb", output: longOutput }, 2000);
  assert.equal(second.kind, "strike");
  assert.equal(second.strikes, 1);
  const third = noteCompletion(lineage, "m", { inputHash: "ccc", output: longOutput }, 3000);
  assert.equal(third.strikes, 2);
});

test("noteCompletion treats identical input plus output as a client retry", () => {
  const lineage = createLineage({ minWords: 50 });
  noteCompletion(lineage, "m", { inputHash: "aaa", output: longOutput }, 1000);
  const retry = noteCompletion(lineage, "m", { inputHash: "aaa", output: longOutput }, 2000);
  assert.equal(retry.kind, "retry");
  assert.equal(retry.strikes, 0);
});

test("noteCompletion does not strike varied outputs", () => {
  const lineage = createLineage({ minWords: 50 });
  noteCompletion(lineage, "m", { inputHash: "aaa", output: longOutput }, 1000);
  const fresh = noteCompletion(lineage, "m", { inputHash: "bbb", output: variedOutput }, 2000);
  assert.equal(fresh.kind, "fresh");
  assert.equal(fresh.strikes, 0);
});

test("strikes expire outside the window", () => {
  const lineage = createLineage({ minWords: 50, windowMs: 5000 });
  noteCompletion(lineage, "m", { inputHash: "aaa", output: longOutput }, 1000);
  noteCompletion(lineage, "m", { inputHash: "bbb", output: longOutput }, 2000);
  assert.equal(strikesWithin(lineage, "m", 3000), 1);
  assert.equal(strikesWithin(lineage, "m", 9000), 0);
});

test("ring keeps only the most recent completions", () => {
  const lineage = createLineage({ minWords: 50, ring: 2 });
  noteCompletion(lineage, "m", { inputHash: "a", output: longOutput }, 1000);
  noteCompletion(lineage, "m", { inputHash: "b", output: variedOutput }, 2000);
  noteCompletion(lineage, "m", { inputHash: "c", output: longOutput }, 3000);
  assert.equal(lineage.models.get("m").ring.length, 2);
  assert.equal(lineage.models.get("m").ring[0].inputHash, "c");
});

test("disabled lineage tracks nothing", () => {
  const lineage = createLineage({ enabled: false });
  const result = noteCompletion(lineage, "m", { inputHash: "a", output: longOutput }, 1000);
  assert.equal(result.kind, "disabled");
  assert.equal(lineage.models.get("m"), undefined);
});