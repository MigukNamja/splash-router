import assert from "node:assert/strict";

export const LOOP_DEFAULTS = {
  window: 8192,
  minPeriod: 4,
  maxPeriod: 1024,
  minRepeat: 3,
  minSpan: 128,
  minWords: 120,
  ngram: 3,
  minRepeatedFraction: 0.65,
};

function wordCharWidths(text) {
  assert(typeof text === "string", `wordCharWidths expects response text, received ${typeof text}`);
  const n = text.length;
  const widths = new Uint8Array(n);
  for (let i = 0; i < n; ) {
    const code = text.codePointAt(i);
    const width = code > 0xffff ? 2 : 1;
    if (/[\p{L}\p{N}]/u.test(String.fromCodePoint(code))) widths[i] = width;
    i += width;
  }
  assert(widths.length === n, `the word table must hold one entry per code unit of ${n}, holds ${widths.length}`);
  return widths;
}

function blockHasWordChar(widths, start, stop) {
  assert(start >= 0 && start < stop, `the word block [${start}, ${stop}) must be a non-empty range inside the text`);
  assert(stop <= widths.length, `the word table must cover the block end ${stop}, covers ${widths.length} code units`);
  for (let i = start; i < stop; i++) {
    if (widths[i] > 0 && i + widths[i] <= stop) return true;
  }
  return false;
}

function longestTrailingRun(text, n, p) {
  let i = n - 1;
  while (i >= p && text[i] === text[i - p]) i--;
  const run = n - 1 - i + p;
  assert(run >= p, `a suffix periodic with period ${p} holds at least one period, measured ${run} units of ${n}`);
  assert(run <= Math.max(n, p), `a suffix of ${n} units cannot run past the text, measured ${run} for period ${p}`);
  return run;
}

export function detectLoop(text, opts = {}) {
  assert(typeof text === "string", "detectLoop expects response text");
  assert(typeof opts === "object", "detectLoop expects an options object");
  const { minPeriod, maxPeriod, minRepeat, minSpan } = { ...LOOP_DEFAULTS, ...opts };
  const n = text.length;
  const maxP = Math.min(maxPeriod, Math.floor(n / minRepeat));
  if (maxP < minPeriod) return null;
  let wsRun = 0;
  for (let i = n - 1; i >= 0 && /\s/.test(text[i]); i--) wsRun++;
  const widths = wordCharWidths(text);
  if (!widths.some((width) => width > 0)) return null;
  for (let p = minPeriod; p <= maxP; p++) {
    const span = minRepeat * p;
    if (span <= wsRun) continue;
    const run = longestTrailingRun(text, n, p);
    if (run < span || run < minSpan) continue;
    if (!blockHasWordChar(widths, n - run, n - run + p)) continue;
    return { period: p, span: run };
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
