import { test } from "node:test";
import assert from "node:assert";
import { budgetBreach, noteBreach, breachesWithin, NOPROGRESS_DEFAULTS } from "../src/noprogress.mjs";

const entry = over => ({
  thinkingChars: 0, contentChars: 0, toolCalls: 0, thinkingSince: 0, ...over,
});

test("breaches on the thinking character budget", () => {
  const hit = budgetBreach(entry({ thinkingChars: 33000 }), { chars: 32000 }, 1000);
  assert.ok(hit);
  assert.equal(hit.kind, "chars");
});

test("spares legitimate long reasoning below the budget", () => {
  assert.equal(budgetBreach(entry({ thinkingChars: 18300 }), { chars: 32000 }, 1000), null);
});

test("breaches on sustained thinking-only time", () => {
  const hit = budgetBreach(entry({ thinkingChars: 500, thinkingSince: 0 }), { ms: 180000 }, 200000);
  assert.equal(hit, null, "thinkingSince 0 means thinking never started");
  const started = budgetBreach(entry({ thinkingChars: 500, thinkingSince: 1000 }), { ms: 180000 }, 200000);
  assert.ok(started);
  assert.equal(started.kind, "time");
});

test("never breaches while the stream takes external action", () => {
  assert.equal(budgetBreach(entry({ thinkingChars: 99000, toolCalls: 1 })), null);
});

test("never breaches while the stream produces visible content", () => {
  assert.equal(budgetBreach(entry({ thinkingChars: 99000, contentChars: 50 })), null);
});

test("noteBreach and breachesWithin track a window", () => {
  const model = {};
  noteBreach(model, 1000);
  noteBreach(model, 2000);
  assert.equal(breachesWithin(model, { windowMs: 5000 }, 3000), 2);
  assert.equal(breachesWithin(model, { windowMs: 500 }, 3000), 0);
  assert.equal(breachesWithin({}, {}, 1000), 0);
});

test("defaults keep the budget above observed legitimate reasoning", () => {
  assert.ok(NOPROGRESS_DEFAULTS.chars > 18300, "budget must exceed the largest legitimate thinking turn seen");
  assert.ok(NOPROGRESS_DEFAULTS.ms >= 120000);
});