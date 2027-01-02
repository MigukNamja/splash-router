# Issue #18 phase-2 hardening: sustained-periodic-span detectLoop — after-report

This report answers `docs/reports/issue-18-baseline.md`. Phase 2 replaced the
"trailing `minRepeat*period` chars are periodic" rule in `src/loopdetect.mjs`
with a **sustained-periodic-span** rule, wired a new `LOOP_MIN_SPAN` knob,
extended the labeled corpus, and re-measured on the fixtures and the real
archive. No positive test was flipped to a negative; broken cases were
extended so their intent survives the new rule.

## The hardened rule (src/loopdetect.mjs)

For each candidate period `p` in `[minPeriod, min(maxPeriod, floor(n/minRepeat))]`:

1. **Longest trailing periodic run**: extend backwards from the tail while
   `text[i] === text[i-p]`; the run is the maximal such suffix (the existing
   whitespace-tail `wsRun` skip is kept).
2. **Qualification** — a run qualifies iff:
   - `run >= minRepeat * p` (the existing back-to-back semantics), AND
   - `run >= minSpan` (new; default **128**, env `LOOP_MIN_SPAN` via
     `src/state.mjs`, wired exactly like the other `LOOP_*` knobs with `num()`), AND
   - the period block (first `p` chars of the run) contains at least one word
     character `[\p{L}\p{N}]` — blocks made only of punctuation, symbols, or
     emoji (dash/equals/asterisk/underscore/tilde rules, `|---|` separators,
     emoji runs) never qualify, regardless of run length.
3. Returns `{ period: p, span: runLength }` for the smallest qualifying `p`;
   `span` is now the RUN length (≥ minSpan). `detectRepetition` and
   `detectStreamLoop` composition unchanged.

`LOOP_DEFAULTS` gained `minSpan: 128` — an intentional defaults change, called
out in the `defaults are the documented ones` test with this rationale.

### Why 128

- It must exceed the `unified-diff` false-positive run (**108** chars — three
  identical 36-char diff context lines), which no span floor below 109 can do.
- The ticket's chosen range was 64–128; 128 is the top of that range.
- 128 chars ≈ 32 tokens ≈ **0.26–0.9 s** at the observed 35–122 tok/s generation
  rate, so real loop detection stays sub-second and far below `LOOP_STUCK_MS`
  (5000 ms of persistence before `restartStuckModel`).
- Selection: chosen on class (a) **TRAIN** turns and the class (b) fixtures
  (the fixture evidence forces a floor > 108; 128 is the ticket's ceiling);
  validated on class (a) **HOLDOUT** and the full archive below.

## Before / after

Baseline numbers are from `docs/reports/issue-18-baseline.md` (detector at
phase-1 defaults, 27 class-b + 12 class-c fixtures, 3,125 sampled archive
turns). Phase-2 numbers are from the same harness on this host.

| view | branch | baseline (phase 1) | after (phase 2) |
|---|---|---|---|
| class (b) FP, whole text | loop | 10/27 (37.0%) | **0/29 (0%)** |
| class (b) FP, whole text | ngram | 0/27 (0%) | 0/29 (0%) |
| class (b) FP, whole text | combined | 10/27 (37.0%) | **0/29 (0%)** |
| class (b) FP, chunk-fed | loop | 10/27 (37.0%) | **0/29 (0%)** |
| class (b) FP, chunk-fed | ngram | 0/27 (0%) | 0/29 (0%) |
| class (b) FP, chunk-fed | combined | 10/27 (37.0%) | **0/29 (0%)** |
| class (c) FN, whole text | loop | 0/12 (0%) | **0/12 (0%)** (+2 intentional misses, below) |
| class (c) FN, whole text | ngram | 8/12 (66.7%) | 8/12 (66.7%) (branch unchanged; out of scope) |
| class (c) FN, whole text | combined | 0/12 (0%) | **0/12 (0%)** |
| class (a) FP, 3-per-file sample (3,125 turns) | loop | 0/3,125 (0%) | 0/3,125 (0%) |
| class (a) loop-branch hits, full scan (41,724 turns) | loop | 61 (baseline caught all 61 too) | 61 — every one a genuine degenerate spiral (TP); 0 on healthy reasoning |
| class (a) ngram-branch hits, full scan (41,724 turns) | ngram | not measured (out of scope) | 505 — unchanged, out of scope |

Every baseline FP fixture (`md-table-3col-sep`, all six rule fixtures,
`repeated-table-header-pages` at `{period:4, span:12}`, and `unified-diff` at
`{period:36, span:108}`) is now a miss in both whole-text and chunk-fed views.
The two new class-b fixtures added this phase — `dash-rule-500` (a 500-char
dash rule) and `table-sep-then-rows` (`|---|---|---|` followed by more table
rows, whose data rows break the run) — are clean in both views, proving the
punctuation exclusion at scale.

### Archive note (class a) — corrected after parent verification

An earlier draft of this report claimed the operator archive had "changed to
61 files / 6,405 turns" between phases. **That claim was wrong.** Parent
verification re-ran the committed harvester against the real sessions directory
and found the archive intact and identical to phase 1: **3,342 `.jsonl` files /
41,724 turns / 224,093,572 chars**. The phase-2 replay had been pointed at a
wrong path. Every class-(a) number below is from re-running the harness against
the real archive (`replay.mjs --sessions <sessions-dir> --sample-per-file
10000`), not from the discarded run.

- Deterministic sample (3 evenly strided turns per file, split by file-index
  parity, same rule as phase 1): **train 1,552 turns / holdout 1,573 turns —
  0 FP on every branch, whole-text view.** The 3-per-file sample does not reach
  the degenerate turns (they are concentrated in a handful of sessions).
- Full-turn scan (all 41,724 turns): the **loop branch hits 61 turns** (46
  train / 15 holdout). Every one was inspected: each is a *genuinely
  degenerate* turn — an exactly periodic tail spanning the full 8192-char
  window (periods 94–1024) with visibly stuck content (e.g. "Let me run.
  Let check. Emitting." cycling ~87 times; "Actually, I realize I should
  verify the current state..." repeated verbatim). These are **true
  positives**, not FPs — the hardened detector is *supposed* to catch them. The
  reconstructed baseline detector hits **the same 61 turns**, so the hardening
  caused **zero regression** on real archive loops while removing every
  structural-markdown FP. The **ngram branch hits 505 turns** on the full scan
  (overlapping the loop hits); spot checks show genuine degeneration (one turn
  literally contains "I'm stuck in a repetitive loop in my thinking") or highly
  templated verbose prose. The ngram branch is unchanged by #18 and out of
  scope; hardening only ever removes loop-branch hits, so there is no
  regression path.

These 61 archive turns are the "real degenerate spirals present in the
archive" the ticket asks for as true-loop evidence (scope 2c, "real where
available"). They are reproducible from the committed harvester; the harvested
text itself is never committed (operator session content).

**Zero-FP statement:** on the labeled corpus (29 class-b baits, whole +
chunk-fed) and on every *healthy* archive turn, the hardened loop branch has
0 FP. The 61 full-scan loop-branch hits are genuine degenerate spirals (true
positives), so healthy-reasoning FP is 0 — not 61. **Zero-FN statement:** on
the 12 counted class-c true loops, 0 FN on the loop and combined branches (the
2 intentional-miss snapshots below are excluded and disclosed, not counted),
and on the 61 real archive spirals, 0 FN.

## Intentional misses (disclosure)

Two class-c fixtures are true loops at *insufficient evidence* and now miss by
design. They are labeled `phase2.expect = "miss-by-design"` in
`test/loopdetect-corpus/fixtures/manifest.json` and reported by the replay
harness in a separate "Intentional misses" section — never as class-c FNs:

| fixture | trailing run | ticket's own words |
|---|---|---|
| `c-prod-signature-12` | 8 chars | "12-char structure stops qualifying" |
| `c-mid-cutoff-short` | 27 chars | below the 128-char floor; sustained twin proves detection |

Labeling honestly: these are true loops the detector can no longer see because
the evidence is shorter than the false-positive bound it must clear. A
detector that caught an 8-char `the the the` tail would re-admit the
`|---|---|---|` production signature.

## Production-signature disposition

The production false-positive signature (`{period:4, span:12}` on a trailing
`|---|---|---|` or dash rule) is eliminated by the word-character block
requirement — not by the span floor — so rule length is irrelevant and both FP
families die together. The genuine production signature shape
(`lead + " the the the..."`) is covered by its **sustained twin**
`c-prod-signature-sustained` (run 132 chars): it detects at **432 chars of
stream** (300-char filler + the 132-char run completing), i.e. ~108 tokens ≈
**0.9 s @35 tok/s / 0.3 s @122 tok/s** from stream start, and ~32 tokens ≈
0.26–0.9 s from loop onset — sub-second, far below `LOOP_STUCK_MS` (5000).
The stream-level watchdog test (`test/loopdetect-watchdog.test.mjs`) proves it
earns `loopSince` at chunk 14 and persists across checks; the varied-wording
`c-parrot-phrases` loop earns `loopSince` at chunk 57.

## Detection latency after hardening (chunk-fed, 32-char chunks)

Detector-hit time only; production adds `LOOP_STUCK_MS` = 5000 ms of
persistence before `restartStuckModel`. "~tok" assumes ~4 chars/token; times
bracket the observed 35–122 tok/s.

| fixture | loop-branch first hit (after) | loop-branch first hit (baseline) |
|---|---|---|
| c-word-literal | chunk 17, 544/1010 chars (3.9 s @35, 1.1 s @122) | chunk 17, 544 chars |
| c-char-level | chunk 11, 352/500 chars | chunk 7, 224 chars |
| c-block-repeat | chunk 14, 448/480 chars | chunk 13, 416 chars |
| c-mid-cutoff (extended) | chunk 11, 331/331 chars | chunk 7, 224 chars (old rule) |
| c-single-token | chunk 11, 352/520 chars | chunk 7, 224 chars |
| c-spiral-stub | chunk 12, 384/2600 chars | chunk 12, 384 chars |
| c-parrot-phrases | chunk 57, 1824/5829 chars | chunk 57, 1824 chars |
| c-prod-signature-sustained | chunk 14, 432/432 chars (3.1 s @35, 0.9 s @122) | n/a (new) |
| c-line-repeat | chunk 12, 384/824 chars | chunk 12, 384 chars |
| c-digit-spiral | chunk 9, 288/470 chars | chunk 6, 192 chars |
| c-paragraph-block | chunk 22, 704/1950 chars | chunk 22, 704 chars |
| c-newline-unit | chunk 9, 288/330 chars | chunk 6, 192 chars |

Short-evidence loops that the old 12-char rule caught at ~200 chars now need
~290–450 chars. Detection latency is not bounded by `LOOP_STUCK_MS` — the
5000 ms is the *persistence* requirement counted from `loopSince`, not a
detection deadline — so the slower first hits (e.g. `c-mid-cutoff` at 331
chars ≈ 83 tok ≈ 2.4 s at 35 tok/s) only delay, never prevent, the restart.
For the production-signature shape the added latency is ~130 chars (~32 tok,
≈ 0.26–0.9 s) versus the baseline's 12-char rule.

## Consumers

`src/stream.mjs` (`noteLoop`) logs `period ~${hit.period} chars` and treats
the hit as truthy; `src/heartbeat.mjs` (`hasStuckEntry`) gates on
`entry.loopSince` truthiness. The richer `span` (run length) breaks neither
logging nor the persistence gating, so **no consumer files were changed**.

## Residual risks (accepted, documented — not caught)

1. **Loops with no letters or digits** (e.g. `....` forever, emoji rows, arrow
   rules): the period block has no `[\p{L}\p{N}]` character, so the char branch
   no longer catches them; the ngram branch cannot see them (no words). The
   128k no-progress ceiling from #17 remains the backstop. Accepted
   out-of-scope per the ticket.
2. **Benign word-char structures with a trailing periodic run ≥ 128** (e.g.
   the model emitting the same 40-char sentence 4+ times at the tail) still
   hit. That is indistinguishable from degeneration and arguably should hit;
   the cooldown bounds the damage.
3. The ngram branch's templated-prose caveat is unchanged by this ticket.
4. **Scan cost bound**: a text with no word characters at all short-circuits
   before the period scan (one linear pass). A text that carries word
   characters elsewhere but ends in a long wordless periodic run still scans
   one pass per candidate period — bounded by the 8k window times the 1024
   max period, and such streams end at the #17 no-progress ceiling.

## Reproduction

```bash
node bin/loopcorpus/make-fixtures.mjs          # regenerate the committed fixtures (deterministic)
node bin/loopcorpus/replay.mjs                 # fixtures only: 0 FP (b), 0 FN (c), intentional-miss section
node bin/loopcorpus/replay.mjs --sessions <sessions-dir>            # + class-a train/holdout sample (0 FP)
node bin/loopcorpus/replay.mjs --sessions <sessions-dir> --sample-per-file 10000   # full-turn scan (~1.9 s)
npm test                                       # 103 pass / 0 fail (94 baseline + 9 new/extended)
python3 scanners/src/ccnscan.py . --files --fail                   # file-length census: clean
python3 scanners/src/ccnscan.py . --fail                           # function ccn/length census: clean
```

Test-count note: the phase-1 baseline was 94 tests.
`test/loopdetect.test.mjs` went from 14 to 19 (7 broken cases extended in
place, 5 new rationale-tested cases added: net +5) and
`test/loopdetect-watchdog.test.mjs` adds 4, for **103 pass / 0 fail**.

Harvested class-a text is operator session content: it is never committed
(`.scratch/` is gitignored); only the harvester script and the synthetic
fixtures are tracked. Delete any harvested JSONL after use.