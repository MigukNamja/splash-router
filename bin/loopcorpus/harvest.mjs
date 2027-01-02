#!/usr/bin/env node
import assert from "node:assert/strict";
import { readFileSync, readdirSync, realpathSync, statSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

export const HARVEST_TARGETS = { minTurns: 500, minBytes: 1000000 };
export const SAMPLE_PER_FILE = 3;

const MAX_WALK_DEPTH = 64;

function walkJsonl(root, out) {
  assert(typeof root === "string" && root.length > 0, `walkJsonl expects a sessions root, received ${JSON.stringify(root)}`);
  assert(Array.isArray(out), `walkJsonl expects an array accumulator, received ${typeof out}`);
  const stack = [[root, 0]];
  while (stack.length > 0) {
    const item = stack.pop();
    const dir = item[0];
    const depth = item[1];
    assert(depth <= MAX_WALK_DEPTH, `walkJsonl refused to walk deeper than ${MAX_WALK_DEPTH} levels below ${root}`);
    for (const name of readdirSync(dir).sort()) {
      const full = join(dir, name);
      if (statSync(full).isDirectory()) stack.push([full, depth + 1]);
      else if (name.endsWith(".jsonl")) out.push(full);
    }
  }
  return out;
}

export function listSessionFiles(sessionsDir) {
  assert(typeof sessionsDir === "string" && sessionsDir.length > 0, `listSessionFiles expects a sessions directory, received ${JSON.stringify(sessionsDir)}`);
  const root = resolve(sessionsDir);
  const fulls = walkJsonl(root, []);
  const files = fulls
    .map(full => ({ full, rel: relative(root, full) }))
    .sort((a, b) => (a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : 0));
  assert(files.every(entry => entry.rel.length > 0), `listSessionFiles walked ${files.length} files and one had no usable relative path`);
  return files;
}

function thinkingTexts(entry) {
  assert(entry === null || entry === undefined || typeof entry === "object", `thinkingTexts expects a parsed entry or null, received ${typeof entry}`);
  const message = entry?.message;
  if (entry?.type !== "message" || message?.role !== "assistant") return [];
  const blocks = Array.isArray(message.content) ? message.content : [];
  const texts = blocks
    .filter(block => block?.type === "thinking")
    .map(block => block.thinking)
    .filter(text => typeof text === "string" && text.trim());
  assert(texts.every(text => typeof text === "string" && text.trim().length > 0), `thinkingTexts returned ${texts.length} texts and one was blank or not a string`);
  return texts;
}

function turnsFromFile(root, relPath) {
  assert(typeof relPath === "string" && relPath.length > 0, `turnsFromFile expects a relative session path, received ${JSON.stringify(relPath)}`);
  assert(relPath.endsWith(".jsonl"), `turnsFromFile only reads .jsonl session logs, received ${relPath}`);
  assert(!isAbsolute(relPath) && !relPath.split(/[\\/]/).includes(".."), `turnsFromFile refuses paths outside the sessions root: ${relPath}`);
  const fullPath = resolve(root, relPath);
  const realRoot = realpathSync(root);
  const real = realpathSync(fullPath);
  assert(real === realRoot || real.startsWith(realRoot + sep), `turnsFromFile refuses a symlink escape: ${relPath}`);
  const turns = [];
  let index = 0;
  for (const line of readFileSync(fullPath, "utf8").split("\n")) {
    if (!line.trim()) continue;
    let entry;
    try { entry = JSON.parse(line); } catch { continue; }
    for (const text of thinkingTexts(entry)) {
      turns.push({ source: relPath, turnId: `${relPath}#${index}`, text });
      index++;
    }
  }
  assert(turns.every(turn => turn.turnId.startsWith(`${relPath}#`)), `every turn from ${relPath} must name its source file`);
  return turns;
}

export function harvestTurns(sessionsDir, opts = {}) {
  assert(typeof sessionsDir === "string" && sessionsDir.length > 0, `harvestTurns expects a sessions directory, received ${JSON.stringify(sessionsDir)}`);
  assert(typeof opts === "object" && opts !== null, `harvestTurns expects an options object, received ${typeof opts}`);
  const { all = true, maxFiles = Infinity, minTurns = HARVEST_TARGETS.minTurns, minBytes = HARVEST_TARGETS.minBytes } = opts;
  const root = resolve(sessionsDir);
  const files = listSessionFiles(root).slice(0, maxFiles);
  const records = [];
  let bytes = 0;
  let scanned = 0;
  for (const file of files) {
    const turns = turnsFromFile(root, file.rel);
    records.push(...turns);
    for (const turn of turns) {
      const text = turn.text;
      bytes += text.length;
    }
    scanned++;
    if (!all && records.length >= minTurns && bytes >= minBytes) break;
  }
  assert(records.every(record => typeof record.text === "string" && record.text.length > 0), `harvestTurns collected ${records.length} turns and one had no text`);
  return { records, bytes, files: scanned, fileCount: files.length, targetsMet: records.length >= minTurns && bytes >= minBytes };
}

export function sampleTurns(records, perFile = SAMPLE_PER_FILE) {
  assert(Array.isArray(records), `sampleTurns expects a record list, received ${typeof records}`);
  assert(Number.isFinite(perFile) && perFile >= 0, `sampleTurns expects a finite per-file count of at least 0, received ${perFile}`);
  const byFile = new Map();
  for (const record of records) {
    if (!byFile.has(record.source)) byFile.set(record.source, []);
    byFile.get(record.source).push(record);
  }
  const out = [];
  for (const source of [...byFile.keys()].sort()) {
    const turns = byFile.get(source);
    const k = Math.max(1, Math.min(perFile, turns.length));
    for (let i = 0; i < k; i++) out.push(turns[Math.floor((i * turns.length) / k)]);
  }
  assert(out.length <= records.length, `sampleTurns returned ${out.length} turns from ${records.length} input turns`);
  return out;
}

export function splitTrainHoldout(records) {
  assert(Array.isArray(records), `splitTrainHoldout expects a record list, received ${typeof records}`);
  const files = [...new Set(records.map(record => record.source))].sort();
  const holdoutFiles = new Set(files.filter((_, index) => index % 2 === 1));
  const train = records.filter(record => !holdoutFiles.has(record.source));
  const holdout = records.filter(record => holdoutFiles.has(record.source));
  assert(train.length + holdout.length === records.length, `the split covered ${train.length + holdout.length} of ${records.length} records`);
  return { train, holdout };
}

function parseArgs(argv) {
  assert(Array.isArray(argv), `parseArgs expects an argument list, received ${typeof argv}`);
  const opts = { sessions: null, out: null, all: true, maxFiles: Infinity, minTurns: HARVEST_TARGETS.minTurns, minBytes: HARVEST_TARGETS.minBytes, samplePerFile: SAMPLE_PER_FILE };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--sessions") opts.sessions = argv[++i];
    else if (arg === "--out") opts.out = argv[++i];
    else if (arg === "--all") opts.all = true;
    else if (arg === "--stop-on-target") opts.all = false;
    else if (arg === "--max-files") opts.maxFiles = Number(argv[++i]);
    else if (arg === "--min-turns") opts.minTurns = Number(argv[++i]);
    else if (arg === "--min-bytes") opts.minBytes = Number(argv[++i]);
    else if (arg === "--sample-per-file") opts.samplePerFile = Number(argv[++i]);
    else throw new Error(`unknown argument: ${arg}`);
  }
  assert(opts.minTurns > 0, `parseArgs expects a positive --min-turns target, received ${opts.minTurns}`);
  assert(opts.minBytes > 0, `parseArgs expects a positive --min-bytes target, received ${opts.minBytes}`);
  return opts;
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (!opts.sessions) throw new Error("usage: harvest.mjs --sessions <sessions-dir> [--out <file.jsonl>] [--all|--stop-on-target] [--max-files N] [--sample-per-file N]");
  const result = harvestTurns(opts.sessions, opts);
  const sampled = sampleTurns(result.records, opts.samplePerFile);
  assert(sampled.length <= result.records.length, `sampling kept ${sampled.length} of ${result.records.length} turns`);
  const { train, holdout } = splitTrainHoldout(sampled);
  assert(train.length + holdout.length === sampled.length, `the split covered ${train.length + holdout.length} of ${sampled.length} sampled turns`);
  const lines = [
    `sessions: ${opts.sessions}`,
    `files scanned: ${result.files}/${result.fileCount}`,
    `turns: ${result.records.length} (${result.bytes} chars)`,
    `targets (${HARVEST_TARGETS.minTurns} turns / ${HARVEST_TARGETS.minBytes} chars): ${result.targetsMet ? "met" : "NOT met"}`,
    `sampled (perFile=${opts.samplePerFile}): ${sampled.length} (train ${train.length} / holdout ${holdout.length})`,
  ];
  if (opts.out) {
    mkdirSync(dirname(resolve(opts.out)), { recursive: true });
    writeFileSync(opts.out, result.records.map(record => JSON.stringify(record)).join("\n") + "\n");
    lines.push(`wrote: ${opts.out}`);
  }
  process.stdout.write(lines.join("\n") + "\n");
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();