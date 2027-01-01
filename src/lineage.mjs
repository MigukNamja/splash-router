import assert from "node:assert/strict";
import crypto from "node:crypto";
import { wordList } from "./loopdetect.mjs";

export const LINEAGE_DEFAULTS = {
  minWords: 300,
  jaccard: 0.98,
  ngram: 3,
  strikes: 2,
  windowMs: 120000,
  ring: 8,
};

export function inputHash(body) {
  assert(body instanceof Buffer || typeof body === "string", `inputHash expects a buffer or string, received ${typeof body}`);
  const hash = crypto.createHash("sha256").update(body).digest("hex").slice(0, 16);
  assert(hash.length === 16, "inputHash returns a 16-character digest");
  return hash;
}

export function ngramSet(words, size) {
  assert(Array.isArray(words), `ngramSet expects a word list, received ${words?.length} words`);
  assert(Number.isInteger(size) && size > 0, `ngramSet expects a positive integer size, received ${size}`);
  const set = new Set();
  const window = new Array(size);
  for (let i = 0; i + size <= words.length; i++) {
    for (let j = 0; j < size; j++) window[j] = words[i + j];
    set.add(window.join(" "));
  }
  return set;
}

export function jaccard(a, b) {
  assert(a instanceof Set, `jaccard expects a Set, received ${typeof a}`);
  assert(b instanceof Set, `jaccard expects a Set, received ${typeof b}`);
  if (a.size === 0 && b.size === 0) return 1;
  let shared = 0;
  const [small, large] = a.size <= b.size ? [a, b] : [b, a];
  for (const item of small) if (large.has(item)) shared++;
  return shared / (a.size + b.size - shared);
}

export function nearDuplicate(prev, next, opts = {}) {
  assert(typeof prev === "string", "nearDuplicate expects previous output text");
  assert(typeof next === "string", "nearDuplicate expects next output text");
  const { minWords, jaccard: threshold, ngram } = { ...LINEAGE_DEFAULTS, ...opts };
  const prevWords = wordList(prev);
  const nextWords = wordList(next);
  if (prevWords.length < minWords || nextWords.length < minWords) {
    return { dup: false, jaccard: 0, words: Math.min(prevWords.length, nextWords.length) };
  }
  const score = jaccard(ngramSet(prevWords, ngram), ngramSet(nextWords, ngram));
  return { dup: score >= threshold, jaccard: score, words: Math.min(prevWords.length, nextWords.length) };
}

function modelState(lineage, name) {
  assert(lineage?.models instanceof Map, "modelState expects a lineage tracker");
  assert(typeof name === "string", "modelState expects a model name");
  if (!lineage.models.has(name)) lineage.models.set(name, { ring: [], strikes: [] });
  return lineage.models.get(name);
}

export function createLineage(opts = {}) {
  assert(opts && typeof opts === "object", "createLineage expects an options object");
  const lineage = {
    enabled: opts.enabled !== false,
    opts: { ...LINEAGE_DEFAULTS, ...opts },
    models: new Map(),
  };
  assert(lineage.models instanceof Map, "createLineage returns a models map");
  return lineage;
}

export function strikesWithin(lineage, name, now) {
  assert(lineage?.models instanceof Map, "strikesWithin expects a lineage tracker");
  assert(Number.isFinite(now), `strikesWithin expects a finite timestamp, received ${now}`);
  const state = modelState(lineage, name);
  state.strikes = state.strikes.filter(at => now - at < lineage.opts.windowMs);
  return state.strikes.length;
}

export function noteCompletion(lineage, name, data, now) {
  assert(lineage?.models instanceof Map, "noteCompletion expects a lineage tracker");
  assert(typeof name === "string", "noteCompletion expects a model name");
  assert(data && typeof data === "object", "noteCompletion expects completion data");
  assert(typeof data.inputHash === "string", "noteCompletion expects an input hash");
  assert(typeof data.output === "string", "noteCompletion expects output text");
  assert(Number.isFinite(now), `noteCompletion expects a finite timestamp, received ${now}`);
  if (!lineage.enabled) return { kind: "disabled" };
  const state = modelState(lineage, name);
  const prev = state.ring[0];
  let kind = "fresh";
  if (prev) {
    const match = nearDuplicate(prev.output, data.output, lineage.opts);
    if (match.dup && prev.inputHash === data.inputHash) kind = "retry";
    else if (match.dup) {
      kind = "strike";
      state.strikes.push(now);
      const count = strikesWithin(lineage, name, now);
      console.log(`[router] ${name}: near-duplicate output across differing inputs (jaccard ${match.jaccard.toFixed(2)}, ${match.words} words); strike ${count}/${lineage.opts.strikes} within window`);
    }
  }
  state.ring.unshift({ inputHash: data.inputHash, output: data.output, at: now });
  if (state.ring.length > lineage.opts.ring) state.ring.length = lineage.opts.ring;
  return { kind, strikes: strikesWithin(lineage, name, now) };
}