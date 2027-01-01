import assert from "node:assert/strict";

export const LOOP_DEFAULTS = {
  window: 8192,
  minPeriod: 4,
  maxPeriod: 1024,
  minRepeat: 3,
  minWords: 120,
  ngram: 3,
  minRepeatedFraction: 0.65,
};

export function detectLoop(text, opts = {}) {
  assert(typeof text === "string", "detectLoop expects response text");
  assert(typeof opts === "object", "detectLoop expects an options object");
  const { minPeriod, maxPeriod, minRepeat } = { ...LOOP_DEFAULTS, ...opts };
  const n = text.length;
  const maxP = Math.min(maxPeriod, Math.floor(n / minRepeat));
  if (maxP < minPeriod) return null;
  let wsRun = 0;
  for (let i = n - 1; i >= 0 && /\s/.test(text[i]); i--) wsRun++;
  for (let p = minPeriod; p <= maxP; p++) {
    const span = minRepeat * p;
    if (span <= wsRun) continue;
    let periodic = true;
    for (let i = n - span + p; i < n; i++) {
      if (text[i] !== text[i - p]) { periodic = false; break; }
    }
    if (periodic) return { period: p, span };
  }
  return null;
}

function sortedNgramIndices(words, size) {
  assert(Array.isArray(words), `sortedNgramIndices expects words, received ${typeof words}`);
  assert(Number.isInteger(size) && size > 0, `sortedNgramIndices expects a positive integer size, received ${size}`);
  const indices = Array.from({ length: words.length - size + 1 }, (_, index) => index);
  indices.sort((left, right) => {
    for (let offset = 0; offset < size; offset++) {
      const a = words[left + offset];
      const b = words[right + offset];
      if (a !== b) return a < b ? -1 : 1;
    }
    return left - right;
  });
  return indices;
}

function uniqueNgramCount(words, indices, size) {
  assert(Array.isArray(words), `uniqueNgramCount expects words, received ${typeof words}`);
  assert(Array.isArray(indices), `uniqueNgramCount expects indices, received ${typeof indices}`);
  let unique = 0;
  for (let index = 0; index < indices.length; index++) {
    let same = index > 0;
    for (let offset = 0; same && offset < size; offset++) {
      if (words[indices[index - 1] + offset] !== words[indices[index] + offset]) same = false;
    }
    if (!same) unique++;
  }
  return unique;
}

export function wordList(text) {
  assert(typeof text === "string", `wordList expects response text, received ${typeof text}`);
  const words = String(text).toLowerCase().match(/[\p{L}\p{N}]+(?:['’][\p{L}\p{N}]+)?/gu) || [];
  assert(Array.isArray(words), `wordList returns a word list, received ${words.length} words`);
  return words;
}

export function detectRepetition(text, opts = {}) {
  assert(typeof text === "string", "detectRepetition expects response text");
  assert(typeof opts === "object", "detectRepetition expects an options object");
  const { minWords, ngram, minRepeatedFraction } = { ...LOOP_DEFAULTS, ...opts };
  const words = wordList(text);
  const size = Math.max(1, Math.floor(ngram));
  if (words.length < minWords || words.length < size * 2) return null;
  const total = words.length - size + 1;
  const indices = sortedNgramIndices(words, size);
  const unique = uniqueNgramCount(words, indices, size);
  const repeatedFraction = (total - unique) / total;
  if (repeatedFraction < minRepeatedFraction) return null;
  return { kind: "ngram", n: size, repeatedFraction, unique, words: words.length };
}

export function detectStreamLoop(text, opts = {}) {
  assert(typeof text === "string", "detectStreamLoop expects response text");
  assert(typeof opts === "object", "detectStreamLoop expects an options object");
  return detectLoop(text, opts) || detectRepetition(text, opts);
}
