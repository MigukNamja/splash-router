import assert from "node:assert/strict";

export const NOPROGRESS_DEFAULTS = {
  chars: 32000,
  ms: 180000,
  breaches: 2,
  windowMs: 300000,
};

export function budgetBreach(entry, opts = {}, now = Date.now()) {
  assert(entry && typeof entry === "object", "budgetBreach expects a stream entry");
  assert(Number.isFinite(entry.thinkingChars), `budgetBreach expects a thinking character count, received ${entry.thinkingChars}`);
  assert(Number.isFinite(entry.contentChars), `budgetBreach expects a content character count, received ${entry.contentChars}`);
  assert(Number.isInteger(entry.toolCalls), `budgetBreach expects an integer tool call count, received ${entry.toolCalls}`);
  assert(opts && typeof opts === "object", "budgetBreach expects an options object");
  assert(Number.isFinite(now), `budgetBreach expects a finite timestamp, received ${now}`);
  const { chars, ms } = { ...NOPROGRESS_DEFAULTS, ...opts };
  if (entry.toolCalls > 0 || entry.contentChars > 0) return null;
  if (entry.thinkingChars >= chars) {
    return { kind: "chars", detail: `${entry.thinkingChars} thinking chars over the ${chars} budget` };
  }
  if (entry.thinkingSince && now - entry.thinkingSince >= ms && entry.thinkingChars > 0) {
    return { kind: "time", detail: `${Math.round((now - entry.thinkingSince) / 1000)}s thinking-only with no tool calls` };
  }
  return null;
}

export function noteBreach(model, now) {
  assert(model && typeof model === "object", "noteBreach expects a model record");
  assert(Number.isFinite(now), `noteBreach expects a finite timestamp, received ${now}`);
  if (!Array.isArray(model.breaches)) model.breaches = [];
  model.breaches.push(now);
  return model.breaches;
}

export function breachesWithin(model, opts = {}, now = Date.now()) {
  assert(model && typeof model === "object", "breachesWithin expects a model record");
  assert(opts && typeof opts === "object", "breachesWithin expects an options object");
  assert(Number.isFinite(now), `breachesWithin expects a finite timestamp, received ${now}`);
  const { windowMs } = { ...NOPROGRESS_DEFAULTS, ...opts };
  if (!Array.isArray(model.breaches)) return 0;
  model.breaches = model.breaches.filter(at => now - at < windowMs);
  return model.breaches.length;
}