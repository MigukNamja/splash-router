#!/usr/bin/env node
import assert from "node:assert/strict";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { detectLoop, detectRepetition, detectStreamLoop, LOOP_DEFAULTS } from "../../src/loopdetect.mjs";
import { harvestTurns, sampleTurns, splitTrainHoldout, SAMPLE_PER_FILE } from "./harvest.mjs";
import { describe, renderHeader, renderRepro, renderSampleTable, renderIntentional, renderAggregates } from "./replay-report.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const DEFAULT_CORPUS = resolve(HERE, "../../test/loopdetect-corpus/fixtures");
const FIRST_BRANCHES = ["loop", "ngram", "combined"];

const FLAG_HANDLERS = {
  "--corpus": (opts, value) => { opts.corpus = resolve(value); },
  "--sessions": (opts, value) => { opts.sessions = resolve(value); },
  "--branch": (opts, value) => { opts.branch = value; },
  "--thresholds": (opts, value) => { opts.thresholds = JSON.parse(value); },
  "--chunk": (opts, value) => { opts.chunk = Number(value); },
  "--sample-per-file": (opts, value) => { opts.samplePerFile = Number(value); },
  "--all": (opts) => { opts.all = true; },
  "--stop-on-target": (opts) => { opts.all = false; },
  "--max-files": (opts, value) => { opts.maxFiles = Number(value); },
  "--out": (opts, value) => { opts.out = resolve(value); },
  "--json": (opts) => { opts.json = true; },
};

function parseArgs(argv) {
  assert(Array.isArray(argv), `parseArgs expects an argument list, received ${typeof argv}`);
  const opts = { corpus: DEFAULT_CORPUS, sessions: null, branch: "both", thresholds: {}, chunk: 32, samplePerFile: SAMPLE_PER_FILE, all: true, maxFiles: Infinity, out: null, json: false };
  for (let i = 0; i < argv.length; i++) {
    const handler = FLAG_HANDLERS[argv[i]];
    if (!handler) throw new Error(`unknown argument: ${argv[i]}`);
    handler(opts, argv[++i]);
  }
  if (!["loop", "ngram", "both"].includes(opts.branch)) throw new Error(`--branch must be loop, ngram, or both`);
  assert(Number.isInteger(opts.chunk) && opts.chunk > 0, `--chunk must be a positive integer, received ${opts.chunk}`);
  assert(Number.isFinite(opts.samplePerFile) && opts.samplePerFile >= 0, `--sample-per-file must be a finite count of at least 0, received ${opts.samplePerFile}`);
  return opts;
}

function scan(text, branches, opts) {
  assert(typeof text === "string", `scan expects response text, received ${typeof text}`);
  assert(Array.isArray(branches) && branches.length > 0, `scan expects a non-empty branch list, received ${JSON.stringify(branches)}`);
  assert(typeof opts === "object" && opts !== null, `scan expects detector options, received ${typeof opts}`);
  const windowed = text.slice(-LOOP_DEFAULTS.window);
  return {
    loop: branches.includes("loop") ? detectLoop(windowed, opts) : null,
    ngram: branches.includes("ngram") ? detectRepetition(windowed, opts) : null,
    combined: detectStreamLoop(windowed, opts),
  };
}

function chunkedScan(text, chunkSize, branches, opts) {
  assert(typeof text === "string", `chunkedScan expects response text, received ${typeof text}`);
  assert(Number.isInteger(chunkSize), `chunkedScan expects an integer chunk size, received ${chunkSize}`);
  assert(chunkSize > 0, `chunkedScan expects a positive chunk size, received ${chunkSize}`);
  let tail = [];
  let chunk = 0;
  const first = { loop: null, ngram: null, combined: null };
  for (let i = 0; i < text.length; i += chunkSize) {
    const stop = Math.min(text.length, i + chunkSize);
    for (let j = i; j < stop; j++) tail.push(text[j]);
    while (tail.length > LOOP_DEFAULTS.window) tail.shift();
    chunk++;
    const chars = stop;
    const view = tail.join("");
    const hits = {
      loop: branches.includes("loop") ? detectLoop(view, opts) : null,
      ngram: branches.includes("ngram") ? detectRepetition(view, opts) : null,
      combined: detectStreamLoop(view, opts),
    };
    for (const branch of FIRST_BRANCHES) {
      const hit = hits[branch];
      if (hit && !first[branch]) first[branch] = { chunk, chars };
    }
  }
  assert(tail.length <= LOOP_DEFAULTS.window, `the tail buffer held ${tail.length} chars, over the ${LOOP_DEFAULTS.window}-char window`);
  return first;
}

function loadFixtures(corpus) {
  assert(typeof corpus === "string" && corpus.length > 0, `loadFixtures expects a corpus directory, received ${JSON.stringify(corpus)}`);
  const manifest = JSON.parse(readFileSync(join(corpus, "manifest.json"), "utf8"));
  assert(manifest !== null && typeof manifest === "object" && Array.isArray(manifest.fixtures), `the corpus manifest must carry a fixture list, received manifest ${manifest === null ? "null" : typeof manifest} with fixtures ${Array.isArray(manifest?.fixtures) ? manifest.fixtures.length : typeof manifest?.fixtures}`);
  const fixtures = manifest.fixtures.map(entry => ({ ...entry, text: readFileSync(join(corpus, `${entry.name}.txt`), "utf8") }));
  assert(fixtures.every(fixture => typeof fixture.text === "string" && fixture.text.length > 0), "every manifest fixture must load non-empty text");
  return fixtures;
}

function isIntentional(fixture) {
  assert(typeof fixture === "object" && fixture !== null, `isIntentional expects a fixture, received ${typeof fixture}`);
  assert(fixture.class === "b" || fixture.class === "c", `isIntentional got a fixture of class ${fixture.class}, not b or c`);
  return fixture.class === "c" && fixture.phase2?.expect === "miss-by-design";
}

function scanFixtures(fixtures, branches, opts) {
  assert(Array.isArray(fixtures), `scanFixtures expects a fixture list, received ${typeof fixtures}`);
  assert(Array.isArray(branches) && branches.length > 0, `scanFixtures expects a non-empty branch list, received ${JSON.stringify(branches)}`);
  assert(typeof opts === "object" && opts !== null, `scanFixtures expects options, received ${typeof opts}`);
  const rows = [];
  const fp = { b: { loop: 0, ngram: 0, combined: 0 }, bChunk: { loop: 0, ngram: 0, combined: 0 } };
  const fn = { loop: 0, ngram: 0, combined: 0 };
  for (const fixture of fixtures) {
    const whole = scan(fixture.text, branches, opts.thresholds);
    const streamed = chunkedScan(fixture.text, opts.chunk, branches, opts.thresholds);
    rows.push({ name: fixture.name, class: fixture.class, shape: fixture.shape, whole, streamed });
    if (isIntentional(fixture)) continue;
    if (fixture.class === "b") countBait(fp, whole, streamed, branches);
    else countLoopFn(fn, whole, branches);
  }
  assert(rows.length === fixtures.length, `scanFixtures produced ${rows.length} rows for ${fixtures.length} fixtures`);
  return { rows, fp, fn };
}

function countBait(fp, whole, streamed, branches) {
  assert(typeof fp === "object" && fp !== null, `countBait expects the class-b counters object, received ${typeof fp}`);
  assert(Array.isArray(branches) && branches.length > 0, `countBait expects a non-empty branch list, received ${JSON.stringify(branches)}`);
  const chunk = fp.bChunk;
  for (const branch of branches) {
    if (whole[branch]) fp[branch]++;
    if (streamed[branch]) chunk[branch]++;
  }
  if (whole.combined) fp.combined++;
  if (streamed.combined) chunk.combined++;
}

function countLoopFn(fn, whole, branches) {
  assert(typeof fn === "object" && fn !== null, `countLoopFn expects the class-c counter object, received ${typeof fn}`);
  assert(Array.isArray(branches) && branches.length > 0, `countLoopFn expects a non-empty branch list, received ${JSON.stringify(branches)}`);
  for (const branch of branches) if (!whole[branch]) fn[branch]++;
  if (!whole.combined) fn.combined++;
}

function scanSplit(records, branches, opts) {
  assert(Array.isArray(records), `scanSplit expects a record list, received ${typeof records}`);
  assert(Array.isArray(branches) && branches.length > 0, `scanSplit expects a non-empty branch list, received ${JSON.stringify(branches)}`);
  assert(typeof opts === "object" && opts !== null, `scanSplit expects options, received ${typeof opts}`);
  const split = { turns: records.length, files: new Set(records.map(record => record.source)).size, fp: { loop: 0, ngram: 0, combined: 0 }, hits: [] };
  for (const record of records) {
    const whole = scan(record.text, branches, opts.thresholds);
    for (const branch of branches) {
      if (whole[branch]) { split.fp[branch]++; split.hits.push({ turnId: record.turnId, branch, detail: describe(whole[branch]) }); }
    }
    if (whole.combined) {
      split.fp.combined++;
      if (!split.hits.some(h => h.turnId === record.turnId)) split.hits.push({ turnId: record.turnId, branch: "combined", detail: describe(whole.combined) });
    }
  }
  assert(split.fp.loop <= split.turns && split.fp.ngram <= split.turns, `scanSplit counted ${split.fp.loop} loop and ${split.fp.ngram} ngram hits across ${split.turns} turns`);
  return split;
}

function harvestSplits(opts, branches) {
  assert(typeof opts === "object" && opts !== null, `harvestSplits expects options, received ${typeof opts}`);
  assert(Array.isArray(branches) && branches.length > 0, `harvestSplits expects a non-empty branch list, received ${JSON.stringify(branches)}`);
  if (!opts.sessions) return null;
  const result = harvestTurns(opts.sessions, { all: opts.all, maxFiles: opts.maxFiles });
  const sampled = sampleTurns(result.records, opts.samplePerFile);
  const { train, holdout } = splitTrainHoldout(sampled);
  const splits = { train: scanSplit(train, branches, opts), holdout: scanSplit(holdout, branches, opts) };
  assert(splits.train.turns + splits.holdout.turns === sampled.length, `the splits covered ${splits.train.turns + splits.holdout.turns} of ${sampled.length} sampled turns`);
  return {
    harvest: { files: result.files, fileCount: result.fileCount, turns: result.records.length, bytes: result.bytes, targetsMet: result.targetsMet },
    samplePerFile: opts.samplePerFile,
    splits,
  };
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  const branches = opts.branch === "both" ? ["loop", "ngram"] : [opts.branch];
  const fixtures = loadFixtures(opts.corpus);
  assert(fixtures.length > 0, `the replay corpus must not be empty, loadFixtures returned ${fixtures.length} fixtures`);
  const bait = fixtures.filter(fixture => fixture.class === "b");
  const loops = fixtures.filter(fixture => fixture.class === "c" && !isIntentional(fixture));
  const intentional = fixtures.filter(isIntentional);
  const counts = { bait: bait.length, loops: loops.length, intentional: intentional.length };
  assert(counts.bait + counts.loops + counts.intentional === fixtures.length, `the classes counted ${counts.bait + counts.loops + counts.intentional} of ${fixtures.length} fixtures`);
  const { rows, fp, fn } = scanFixtures(fixtures, branches, opts);
  const harvested = harvestSplits(opts, branches);
  const lines = [
    ...renderHeader(opts, branches, counts, harvested),
    ...renderRepro(opts, bait),
    ...renderSampleTable(opts, rows, intentional),
    ...renderIntentional(rows, intentional),
    ...renderAggregates({ branches, counts, fp, fn, harvested }),
  ];
  const report = lines.join("\n") + "\n";
  if (opts.out) {
    mkdirSync(dirname(opts.out), { recursive: true });
    writeFileSync(opts.out, report);
  }
  if (opts.json) process.stdout.write(JSON.stringify({ rows, fp, fn, harvested }, null, 2) + "\n");
  else process.stdout.write(report);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();