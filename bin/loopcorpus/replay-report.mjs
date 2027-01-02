import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { detectLoop, detectRepetition, LOOP_DEFAULTS } from "../../src/loopdetect.mjs";

const TOK_PER_S_LOW = 35;
const TOK_PER_S_HIGH = 122;
const CHARS_PER_TOK = 4;

function fixtureLength(corpus, name) {
  assert(typeof corpus === "string" && corpus.length > 0, `fixtureLength expects a corpus directory, received ${JSON.stringify(corpus)}`);
  assert(typeof name === "string" && name.length > 0 && !name.includes("/") && !name.includes(".."), `fixtureLength expects a bare fixture name, received ${JSON.stringify(name)}`);
  const text = readFileSync(join(corpus, `${name}.txt`), "utf8");
  assert(text.length > 0, `fixture ${name} is empty`);
  return text.length;
}

export function describe(hit) {
  assert(hit === null || hit === undefined || typeof hit === "object", `describe expects a hit or null, received ${typeof hit}`);
  if (!hit) return "miss";
  let line;
  if (hit.kind === "ngram") {
    assert(Number.isFinite(hit.repeatedFraction) && hit.repeatedFraction >= 0 && hit.repeatedFraction <= 1, `ngram hit reported fraction ${hit.repeatedFraction}, outside 0-1`);
    line = `HIT ngram n=${hit.n} fraction=${hit.repeatedFraction.toFixed(3)}`;
  } else {
    assert(Number.isInteger(hit.period) && hit.period > 0, `loop hit reported period ${hit.period}, not a positive integer`);
    line = `HIT period=${hit.period} span=${hit.span}`;
  }
  return line;
}

function fmtFirst(first, totalChars) {
  assert(first === null || typeof first === "object", `fmtFirst expects a first-hit record or null, received ${typeof first}`);
  assert(Number.isFinite(totalChars) && totalChars >= 0, `fmtFirst expects a non-negative char total, received ${totalChars}`);
  if (!first) return "never";
  const toks = Math.ceil(first.chars / CHARS_PER_TOK);
  assert(Number.isInteger(toks) && toks >= 0, `fmtFirst computed ${toks} tokens from ${first.chars} chars`);
  const lowSecs = (toks / TOK_PER_S_LOW).toFixed(1);
  const highSecs = (toks / TOK_PER_S_HIGH).toFixed(1);
  return `chunk=${first.chunk} chars=${first.chars}/${totalChars} ~${toks}tok (${lowSecs}s @${TOK_PER_S_LOW}tok/s, ${highSecs}s @${TOK_PER_S_HIGH}tok/s)`;
}

function fmtRate(hits, total) {
  assert(Number.isInteger(hits) && hits >= 0, `fmtRate expects a non-negative integer hit count, received ${hits}`);
  assert(Number.isInteger(total) && total >= 0, `fmtRate expects a non-negative integer total, received ${total}`);
  const percent = total ? Math.round((hits / total) * 1000) / 10 : 0;
  assert(percent >= 0 && percent <= 100, `fmtRate rendered ${percent}% from ${hits}/${total}, outside 0-100`);
  return `${hits}/${total} (${percent}%)`;
}

export function renderHeader(opts, branches, counts, harvested) {
  assert(typeof opts === "object" && opts !== null, `renderHeader expects options, received ${typeof opts}`);
  assert(Array.isArray(branches) && branches.length > 0, `renderHeader expects a non-empty branch list, received ${JSON.stringify(branches)}`);
  assert(Number.isInteger(counts.bait) && counts.bait >= 0 && Number.isInteger(counts.loops) && counts.loops >= 0, `renderHeader got invalid fixture counts: ${counts.bait} bait / ${counts.loops} loops`);
  const lines = ["# Issue #18 replay", ""];
  lines.push(`- branch filter: ${opts.branch} (per-branch runs: ${branches.join(", ")})`);
  lines.push(`- detector thresholds: ${JSON.stringify({ ...LOOP_DEFAULTS, ...opts.thresholds })}`);
  lines.push(`- streaming chunk size: ${opts.chunk} chars; tail windowed to the last ${LOOP_DEFAULTS.window} chars like src/stream.mjs`);
  lines.push(`- corpus: ${opts.corpus} (${counts.bait} class-b, ${counts.loops} class-c fixtures, ${counts.intentional} intentional-miss snapshots)`);
  lines.push(`- loop-branch hits report span = the trailing periodic RUN length (>= minSpan when the minSpan floor applies)`);
  if (harvested) lines.push(`- harvested class a: ${harvested.harvest.turns} turns / ${harvested.harvest.bytes} chars from ${harvested.harvest.files}/${harvested.harvest.fileCount} files; sample rule: ${harvested.samplePerFile} evenly strided turns per file; split by file-index parity`);
  lines.push("");
  return lines;
}

export function renderRepro(opts, bait) {
  assert(Array.isArray(bait) && bait.length > 0, `renderRepro expects the class-b bait fixtures, received ${bait === null ? "null" : typeof bait}`);
  assert(typeof opts === "object" && opts !== null, `renderRepro expects options, received ${typeof opts}`);
  const prose = bait.find(fixture => fixture.name === "plain-prose-control");
  assert(prose !== undefined, "the corpus must contain the plain-prose-control fixture");
  const repro = [
    ["markdown table", "…\n| Card | Front | Back |\n|---|---|---|"],
    ["dash rule", "Section one\n----------------------------"],
    ["ordinary prose", prose.text],
  ];
  const windows = repro.map(([, text]) => text.slice(-LOOP_DEFAULTS.window));
  const lines = ["## Reproduction (current detector)", ""];
  for (let i = 0; i < repro.length; i++) {
    const entry = repro[i];
    const label = entry[0];
    const windowed = windows[i];
    lines.push(`- ${label}: detectLoop → ${describe(detectLoop(windowed, opts.thresholds))}; detectRepetition → ${describe(detectRepetition(windowed, opts.thresholds))}`);
  }
  lines.push("");
  return lines;
}

export function renderSampleTable(opts, rows, intentional) {
  assert(Array.isArray(rows), `renderSampleTable expects result rows, received ${typeof rows}`);
  assert(Array.isArray(intentional), `renderSampleTable expects the intentional-miss list, received ${typeof intentional}`);
  const lines = ["## Per-sample results", "", "| sample | class | whole loop | whole ngram | whole combined | streamed loop | streamed ngram | streamed combined |", "|---|---|---|---|---|---|---|---|"];
  for (const row of rows) {
    const whole = row.whole;
    const streamed = row.streamed;
    const total = fixtureLength(opts.corpus, row.name);
    const tag = intentional.some(fixture => fixture.name === row.name) ? " (intentional miss)" : "";
    lines.push(`| ${row.name}${tag} | ${row.class} | ${describe(whole.loop)} | ${describe(whole.ngram)} | ${describe(whole.combined)} | ${fmtFirst(streamed.loop, total)} | ${fmtFirst(streamed.ngram, total)} | ${fmtFirst(streamed.combined, total)} |`);
  }
  lines.push("");
  return lines;
}

export function renderIntentional(rows, intentional) {
  assert(Array.isArray(rows) && Array.isArray(intentional), `renderIntentional expects result rows and the intentional-miss list, received rows ${Array.isArray(rows) ? rows.length : typeof rows} and intentional ${Array.isArray(intentional) ? intentional.length : typeof intentional}`);
  if (intentional.length === 0) return [];
  const lines = ["## Intentional misses (true loops at insufficient evidence — not FN)", ""];
  for (const fixture of intentional) {
    const row = rows.find(entry => entry.name === fixture.name);
    assert(row !== undefined, `no result row for intentional miss ${fixture.name}`);
    const whole = row.whole;
    const phase2 = fixture.phase2;
    lines.push(`- ${fixture.name}: ${phase2.why}`);
    lines.push(`  - whole-text: loop ${describe(whole.loop)}, combined ${describe(whole.combined)}`);
  }
  lines.push("");
  return lines;
}

export function renderAggregates({ branches, counts, fp, fn, harvested }) {
  assert(Array.isArray(branches) && branches.length > 0, `renderAggregates expects a non-empty branch list, received ${JSON.stringify(branches)}`);
  assert(Number.isInteger(counts.bait) && Number.isInteger(counts.loops), `renderAggregates got invalid fixture counts: ${counts.bait} bait / ${counts.loops} loops`);
  const loopRate = (rate) => {
    assert(typeof rate === "string", `loopRate expects a rendered rate string, received ${typeof rate} ${JSON.stringify(rate)}`);
    assert(rate.endsWith("%)"), `loopRate expects a fmtRate-shaped rate ending in %), received ${rate}`);
    return branches.includes("loop") ? rate : "not scanned";
  };
  const ngramRate = (rate) => {
    assert(typeof rate === "string", `ngramRate expects a rendered rate string, received ${typeof rate} ${JSON.stringify(rate)}`);
    assert(rate.endsWith("%)"), `ngramRate expects a fmtRate-shaped rate ending in %), received ${rate}`);
    return branches.includes("ngram") ? rate : "not scanned";
  };
  const lines = ["## Aggregates", ""];
  lines.push(`- FP on class (b), whole text — loop: ${loopRate(fmtRate(fp.b.loop, counts.bait))}, ngram: ${ngramRate(fmtRate(fp.b.ngram, counts.bait))}, combined: ${fmtRate(fp.b.combined, counts.bait)}`);
  lines.push(`- FP on class (b), chunk-fed — loop: ${loopRate(fmtRate(fp.bChunk.loop, counts.bait))}, ngram: ${ngramRate(fmtRate(fp.bChunk.ngram, counts.bait))}, combined: ${fmtRate(fp.bChunk.combined, counts.bait)}`);
  lines.push(`- FN on class (c), whole text — loop: ${loopRate(fmtRate(fn.loop, counts.loops))}, ngram: ${ngramRate(fmtRate(fn.ngram, counts.loops))}, combined: ${fmtRate(fn.combined, counts.loops)}`);
  if (harvested) {
    for (const [name, split] of Object.entries(harvested.splits)) {
      const totals = split.fp;
      lines.push(`- FP on class (a) ${name} (${split.turns} turns, ${split.files} files) — loop: ${loopRate(fmtRate(totals.loop, split.turns))}, ngram: ${ngramRate(fmtRate(totals.ngram, split.turns))}, combined: ${fmtRate(totals.combined, split.turns)}`);
      for (const hit of split.hits) lines.push(`  - ${hit.turnId} [${hit.branch}] ${hit.detail}`);
    }
  }
  return lines;
}