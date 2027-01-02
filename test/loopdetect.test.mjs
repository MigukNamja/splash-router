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
  const hit = detectLoop(filler(200) + block.repeat(16) + "abc");
  assert.ok(hit, "mid-block cutoff should still be detected");
  assert.ok(hit.period <= block.length);
});

test("detects single-token loops", () => {
  const hit = detectLoop("prefix text " + "the ".repeat(35));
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
  const block = "abcd1234".repeat(6);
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
  const text = "ab".repeat(70);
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
  const hit = detectStreamLoop("prefix " + "abcdefgh".repeat(17));
  assert.ok(hit);
  assert.equal(hit.period, 8);
});

test("defaults are the documented ones", () => {
  assert.deepEqual(LOOP_DEFAULTS, {
    window: 8192, minPeriod: 4, maxPeriod: 1024, minRepeat: 3, minSpan: 128,
    minWords: 120, ngram: 3, minRepeatedFraction: 0.65,
  });
});

test("loop inside the last 8k window of a long stream", () => {
  const block = "STUCK-LOOP-PATTERN ";
  const text = filler(100000) + block.repeat(7);
  const hit = detectLoop(text.slice(-LOOP_DEFAULTS.window));
  assert.ok(hit, "loop within the window must be found");
  assert.equal(hit.period, block.length);
});

test("symbol, emoji, and punctuation-only long runs never qualify regardless of length", () => {
  assert.equal(detectLoop(filler(300) + "-".repeat(500)), null, "a 500-char dash rule must not hit");
  assert.equal(detectLoop(filler(300) + "=".repeat(200)), null, "a 200-char equals rule must not hit");
  assert.equal(detectLoop(filler(300) + "*".repeat(250)), null, "a 250-char asterisk rule must not hit");
  assert.equal(detectLoop(filler(300) + "~".repeat(300)), null, "a 300-char tilde rule must not hit");
  assert.equal(detectLoop(filler(300) + "\u{2192}".repeat(200)), null, "a 200-char arrow-symbol rule must not hit");
  assert.equal(detectLoop(filler(300) + "\u{1F501}".repeat(150)), null, "a 300-code-unit astral emoji rule must not hit");
  assert.equal(detectLoop(filler(300) + "\uD800".repeat(200)), null, "a 200-unit lone-surrogate run must not hit");
});

test("astral word characters qualify through the width table", () => {
  const hit = detectLoop("\u{1D44E}bcd".repeat(40));
  assert.ok(hit, "an astral-letter periodic tail should be detected");
  assert.equal(hit.period, 5);
  assert.equal(hit.span, 200);
});

test("table separator tails never qualify", () => {
  assert.equal(detectLoop(filler(300) + "\n| Card | Front | Back |\n|---|---|---|"), null);
  assert.equal(detectLoop(filler(300) + "\n|---|---|---|".repeat(20)), null, "20 repeated separator rows must not hit");
});

test("minSpan boundary: a 127-char word run does not qualify, 128 does", () => {
  const lead = filler(200);
  assert.equal(detectLoop(lead + "abcd".repeat(31) + "abc"), null, "127-char run must not hit");
  const hit = detectLoop(lead + "abcd".repeat(32));
  assert.ok(hit, "128-char run must hit");
  assert.equal(hit.period, 4);
  assert.equal(hit.span, 128);
});

test("minSpan option overrides the default floor", () => {
  const lead = filler(200);
  const text = lead + "abcd".repeat(31) + "abc";
  assert.equal(detectLoop(text), null, "127 chars miss under the default 128 floor");
  const hit = detectLoop(text, { minSpan: 100 });
  assert.ok(hit, "a 127-char run must hit when minSpan is lowered to 100");
  assert.equal(hit.span, 127);
});

test("whitespace-only runs are still ignored under the new rule", () => {
  assert.equal(detectLoop(filler(100) + "\n".repeat(200)), null);
  assert.equal(detectLoop(filler(100) + " ".repeat(5000)), null);
});