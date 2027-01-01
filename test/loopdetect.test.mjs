import { test } from "node:test";
import assert from "node:assert";
import { detectLoop, detectRepetition, detectStreamLoop, LOOP_DEFAULTS } from "../src/loopdetect.mjs";

const filler = (n, seed = 7) => {
  let out = "";
  let s = seed;
  const chars = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789 .,;:!";
  while (out.length < n) {
    s = (s * 1103515245 + 12345) % 2147483648;
    out += chars[s % chars.length];
  }
  return out;
};

test("detects a repeated block at the tail", () => {
  const block = "repeating-block-0123456789";
  const hit = detectLoop(filler(3000) + block.repeat(5));
  assert.ok(hit, "loop not detected");
  assert.equal(hit.period, block.length);
});

test("detects a loop cut mid-block (rotation alignment)", () => {
  const block = "abcdefgh";
  const hit = detectLoop(filler(200) + block.repeat(4) + "abc");
  assert.ok(hit, "mid-block cutoff should still be detected");
  assert.ok(hit.period <= block.length);
});

test("detects single-token loops", () => {
  const hit = detectLoop("prefix text " + "the ".repeat(10));
  assert.ok(hit);
  assert.ok(hit.period <= 4);
});

test("ignores unique text", () => {
  assert.equal(detectLoop(filler(8000)), null);
});

test("ignores whitespace-only repetition (trailing blank lines)", () => {
  assert.equal(detectLoop("done.\n\n\n\n\n\n\n\n\n\n\n\n\n\n\n\n\n\n\n\n"), null);
  assert.equal(detectLoop(filler(100) + " ".repeat(3000)), null);
});

test("requires minRepeat blocks back-to-back", () => {
  const block = "abcd1234";
  assert.equal(detectLoop("prefix " + block.repeat(2)), null, "2 repeats must not trigger");
  assert.ok(detectLoop("prefix " + block.repeat(3)), "3 repeats must trigger");
});

test("respects maxPeriod", () => {
  const block = filler(1500, 99);
  const text = block.repeat(4);
  assert.equal(detectLoop(text, { maxPeriod: 1024 }), null, "period beyond maxPeriod must not trigger");
  const hit = detectLoop(text, { maxPeriod: 2000 });
  assert.ok(hit, "period within maxPeriod must trigger");
  assert.ok(hit.period <= 1500);
});

test("minPeriod skips short candidates without losing the loop", () => {
  const text = "ab".repeat(20);
  const hit = detectLoop(text, { minPeriod: 4 });
  assert.ok(hit, "a period-2 loop is also 4-periodic and must still be found");
  assert.equal(hit.period, 4);
});

test("detects varied wording through word n-gram repetition", () => {
  const phrases = [
    "I'll make the call.", "Emitting.", "Let me write it.", "Go.", "Now.",
    "Executing.", "Here.", "Let me emit the tool call.", "I'll run the investigation.",
  ];
  const text = Array.from({ length: 8 }, () => phrases.join(" ")).join(" ");
  const hit = detectRepetition(text);
  assert.ok(hit, "varied but highly repetitive reasoning should be detected");
  assert.equal(hit.kind, "ngram");
  assert.ok(hit.repeatedFraction >= 0.65);
});

test("does not classify ordinary prose as a loop", () => {
  const paragraph = "The router proxies requests to two local model engines. A health check verifies that each engine is serving before new requests are queued. When an engine restarts, the router waits for it to become ready and then releases the queue. This keeps the other model available while one engine reloads.";
  assert.equal(detectRepetition(paragraph.repeat(2), { minWords: 20 }), null);
});

test("requires enough words before using the n-gram heuristic", () => {
  assert.equal(detectRepetition("Let me write it. Go. Now.", { minWords: 120 }), null);
});

test("combined stream detector preserves exact block detection", () => {
  const hit = detectStreamLoop("prefix " + "abcdefgh".repeat(4));
  assert.ok(hit);
  assert.equal(hit.period, 8);
});

test("defaults are the documented ones", () => {
  assert.deepEqual(LOOP_DEFAULTS, {
    window: 8192, minPeriod: 4, maxPeriod: 1024, minRepeat: 3,
    minWords: 120, ngram: 3, minRepeatedFraction: 0.65,
  });
});

test("loop inside the last 8k window of a long stream", () => {
  const block = "STUCK-LOOP-PATTERN ";
  const text = filler(100000) + block.repeat(6);
  const hit = detectLoop(text.slice(-LOOP_DEFAULTS.window));
  assert.ok(hit, "loop within the window must be found");
  assert.equal(hit.period, block.length);
});