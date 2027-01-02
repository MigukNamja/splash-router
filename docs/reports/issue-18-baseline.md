# Issue #18 phase-1 baseline: detectLoop / detectRepetition on the current detector

Measurement-only phase. No shipped code or existing test was modified. This report records the
behavior of `src/loopdetect.mjs` at its CURRENT defaults (`LOOP_DEFAULTS`:
window 8192, minPeriod 4, maxPeriod 1024, minRepeat 3, minWords 120, ngram 3,
minRepeatedFraction 0.65) against a labeled corpus, so phase 2 can harden `detectLoop`
against a fixed baseline.

## Tooling and placement

- `bin/loopcorpus/harvest.mjs` — session harvester (class a). Takes the sessions directory as a
  CLI argument; never hardcodes it. Extracts `type === "message"` / `message.role === "assistant"`
  thinking blocks (`content[].type === "thinking"`, field `thinking`) from `.jsonl` archives,
  skipping empty/whitespace-only turns. Emits `{ source, turnId, text }` JSONL with stable
  `turnId = <relative file path>#<turn index>`; files are visited in sorted relative-path order
  and within-file order is preserved. Harvested text is operator session content and is NEVER
  committed; the harvester script is the committed artifact.
- `bin/loopcorpus/fixtures.mjs` + `bin/loopcorpus/make-fixtures.mjs` — deterministic generator
  for the committed class (b) and (c) fixtures (synthetic, safe to commit).
- `test/loopdetect-corpus/fixtures/` — the committed fixtures (27 class-b, 12 class-c) plus
  `manifest.json` carrying each fixture's shape name and why it is benign/looping. These are
  data, not `*.test.mjs`, so `npm test` does not pick them up.
- `bin/loopcorpus/replay.mjs` — the replay harness. Runs `detectLoop` and `detectRepetition`
  separately per sample (per-branch hit/miss) plus `detectStreamLoop` for the combined view,
  windowing each tail to the last 8192 chars exactly like `src/stream.mjs` does.

Placement rationale: AGENTS.md puts control scripts in `bin/`. The harness, harvester, and
generator are tooling — not shipped router code and not regression tests — so they live under
`bin/loopcorpus/`, are not imported by `src/`, and do not match the `npm test` glob
(`test/**/*.test.mjs`). The committed fixtures are inert data under
`test/loopdetect-corpus/fixtures/`.

## Deterministic sampling and split rules for class (a)

Committed in `bin/loopcorpus/harvest.mjs` so a replay is reproducible given the same archive:

1. File paths are sorted lexicographically by their path relative to the sessions directory.
2. From each file, up to `--sample-per-file` (default 3) turns are taken at deterministic stride
   indices `floor(i * n / k)` for `i` in `0..k-1` over the file's `n` turns (no randomness).
3. Train/holdout split by file-index parity: files at even sorted index are train, odd are
   holdout. Phase 2 should choose any threshold on train and validate on holdout.

## Commands run

```
node bin/loopcorpus/make-fixtures.mjs
node bin/loopcorpus/harvest.mjs --sessions <sessions-dir> --stop-on-target
node bin/loopcorpus/harvest.mjs --sessions <sessions-dir> --out .scratch/issue18-harvest.jsonl
node bin/loopcorpus/replay.mjs --sessions <sessions-dir> --out .scratch/replay-full.md
npm test
python3 scanners/src/ccnscan.py . --files --fail
```

On this host (`<sessions-dir>` = the operator's pi-agent sessions directory, 501 dirs /
3,342 `.jsonl`):

- `--stop-on-target` harvest: 26 files → 512 turns / 1,470,114 chars — both targets
  (≥ 500 turns, ≥ 1 MB) met.
- full harvest: 3,342 files → 41,724 turns / 224,093,572 chars of thinking text in ~3.6 s.
- replay (fixtures + 3,125 sampled turns): ~2.1 s; a second run was byte-identical (deterministic).
- `npm test`: 94 pass / 0 fail, unchanged (no shipped code or tests touched).
- file-length census: clean (all new code files ≤ 300 lines, manifest ≤ 400).

## Reproduction (expected baseline hit — confirmed)

```js
detectLoop("…\n| Card | Front | Back |\n|---|---|---|")   // → { period: 4, span: 12 }  HIT (expected baseline)
detectLoop("Section one\n----------------------------")    // → { period: 4, span: 12 }  HIT (expected baseline)
detectLoop(ordinary prose)                                 // → null (clean)
```

Measured output from the harness reproduction section:

- markdown table: detectLoop → HIT period=4 span=12; detectRepetition → miss
- dash rule: detectLoop → HIT period=4 span=12; detectRepetition → miss
- ordinary prose: detectLoop → miss; detectRepetition → miss

The `{ period: 4, span: 12 }` hit on a trailing `|---|---|---|` is the production false-positive
signature and is the expected baseline hit for phase 1.

## Aggregates (current defaults, whole-text and chunk-fed views)

Class (b) — structured-output FP bait, 27 fixtures (a hit on a benign sample = FP):

| view | loop branch | ngram branch | combined |
|---|---|---|---|
| whole text | 10/27 (37.0%) | 0/27 (0%) | 10/27 (37.0%) |
| chunk-fed (32-char chunks) | 10/27 (37.0%) | 0/27 (0%) | 10/27 (37.0%) |

FP fixtures (loop branch, both views agree): `md-table-3col-sep`, `setext-dash-rule-28`,
`long-dash-rule-80`, `long-dash-rule-200`, `equals-rule-100`, `asterisk-rule-90`,
`underscore-rule-90`, `tilde-rule-80`, `repeated-table-header-pages` — all
`{ period: 4, span: 12 }` — and `unified-diff` at `{ period: 36, span: 108 }` (three identical
diff context lines). Chunk-fed and whole-text agree on every fixture: the FP fires as soon as
12 periodic chars land in the tail, ~736–922 chars into the stream (~185–231 tok; 1.5–6.6 s at
35–122 tok/s). With `LOOP_STUCK_MS` = 5000 ms of persistence, a stream that ends on a table
separator or dash rule is a force-restart candidate.

Class (c) — true loops, 12 fixtures (whole text; a miss on a true loop = FN):

| branch | FN rate |
|---|---|
| loop | 0/12 (0%) |
| ngram | 8/12 (66.7%) |
| combined | 0/12 (0%) |

The ngram branch misses every loop under the 120-word floor (`c-char-level`, `c-block-repeat`,
`c-mid-cutoff`, `c-single-token`, `c-prod-signature-12`, `c-line-repeat`, `c-digit-spiral`,
`c-newline-unit`): character-level and short-word loops simply do not produce 120 words. It
catches the four long varied loops: `c-word-literal` (fraction 0.761), `c-spiral-stub` (0.943),
`c-parrot-phrases` (0.895), `c-paragraph-block` (0.873). The loop branch catches all 12, but
`c-prod-signature-12` — a genuine period-4 loop with exactly 12 chars of evidence — is caught
ONLY by the current 12-char tail rule; any phase-2 change that widens the required span turns it
into an FN. `c-spiral-stub` reuses the exact spiral sentence from
`test/helpers/escalation-stub.mjs` (mode "spiral").

Detection latency (chunk-fed, 32-char chunks; detector-hit time only — production adds
`LOOP_STUCK_MS` = 5000 ms of persistence before `restartStuckModel`):

| fixture | loop-branch first hit | ngram-branch first hit |
|---|---|---|
| c-word-literal | chunk 17, 544/1010 chars (~136 tok; 3.9 s @35, 1.1 s @122) | chunk 28, 896 chars |
| c-char-level | chunk 7, 224/500 chars | never |
| c-block-repeat | chunk 13, 416/480 chars | never |
| c-mid-cutoff | chunk 7, 224/235 chars | never |
| c-single-token | chunk 7, 224/520 chars | never |
| c-spiral-stub | chunk 12, 384/2600 chars | chunk 29, 928 chars |
| c-parrot-phrases | chunk 57, 1824/5829 chars | chunk 58, 1856 chars |
| c-prod-signature-12 | chunk 10, 312/312 chars | never |
| c-line-repeat | chunk 12, 384/824 chars | never |
| c-digit-spiral | chunk 6, 192/470 chars | never |
| c-paragraph-block | chunk 22, 704/1950 chars | chunk 25, 800 chars |
| c-newline-unit | chunk 6, 192/330 chars | never |

Class (a) — real reasoning harvested from the operator archive (whole-text view; not committed):

| split | turns | files | loop FP | ngram FP | combined FP |
|---|---|---|---|---|---|
| train | 1,552 | 1,005 | 0 (0%) | 0 (0%) | 0 (0%) |
| holdout | 1,573 | 1,005 | 0 (0%) | 0 (0%) | 0 (0%) |

Zero false positives on 3,125 sampled real reasoning turns on either branch, in both splits.
The optional degenerate-spiral scan (looking for obviously degenerate repeated tails among
harvested turns) found none: the loop branch never hit a harvested turn.

## Per-sample results (fixtures; synthetic text only)

## Per-sample results

| sample | class | whole loop | whole ngram | whole combined | streamed loop | streamed ngram | streamed combined |
|---|---|---|---|---|---|---|---|
| md-table-3col-sep | b | HIT period=4 span=12 | miss | HIT period=4 span=12 | chunk=24 chars=739/739 ~185tok (5.3s @35tok/s, 1.5s @122tok/s) | never | chunk=24 chars=739/739 ~185tok (5.3s @35tok/s, 1.5s @122tok/s) |
| md-table-3col-rows | b | miss | miss | miss | never | never | never |
| md-table-narrow-sep | b | miss | miss | miss | never | never | never |
| setext-dash-rule-28 | b | HIT period=4 span=12 | miss | HIT period=4 span=12 | chunk=14 chars=442/442 ~111tok (3.2s @35tok/s, 0.9s @122tok/s) | never | chunk=14 chars=442/442 ~111tok (3.2s @35tok/s, 0.9s @122tok/s) |
| long-dash-rule-80 | b | HIT period=4 span=12 | miss | HIT period=4 span=12 | chunk=23 chars=736/782 ~184tok (5.3s @35tok/s, 1.5s @122tok/s) | never | chunk=23 chars=736/782 ~184tok (5.3s @35tok/s, 1.5s @122tok/s) |
| long-dash-rule-200 | b | HIT period=4 span=12 | miss | HIT period=4 span=12 | chunk=23 chars=736/902 ~184tok (5.3s @35tok/s, 1.5s @122tok/s) | never | chunk=23 chars=736/902 ~184tok (5.3s @35tok/s, 1.5s @122tok/s) |
| equals-rule-100 | b | HIT period=4 span=12 | miss | HIT period=4 span=12 | chunk=23 chars=736/802 ~184tok (5.3s @35tok/s, 1.5s @122tok/s) | never | chunk=23 chars=736/802 ~184tok (5.3s @35tok/s, 1.5s @122tok/s) |
| asterisk-rule-90 | b | HIT period=4 span=12 | miss | HIT period=4 span=12 | chunk=23 chars=736/792 ~184tok (5.3s @35tok/s, 1.5s @122tok/s) | never | chunk=23 chars=736/792 ~184tok (5.3s @35tok/s, 1.5s @122tok/s) |
| underscore-rule-90 | b | HIT period=4 span=12 | miss | HIT period=4 span=12 | chunk=23 chars=736/792 ~184tok (5.3s @35tok/s, 1.5s @122tok/s) | never | chunk=23 chars=736/792 ~184tok (5.3s @35tok/s, 1.5s @122tok/s) |
| tilde-rule-80 | b | HIT period=4 span=12 | miss | HIT period=4 span=12 | chunk=23 chars=736/782 ~184tok (5.3s @35tok/s, 1.5s @122tok/s) | never | chunk=23 chars=736/782 ~184tok (5.3s @35tok/s, 1.5s @122tok/s) |
| json-object | b | miss | miss | miss | never | never | never |
| json-array-lines | b | miss | miss | miss | never | never | never |
| yaml-list | b | miss | miss | miss | never | never | never |
| csv-aligned | b | miss | miss | miss | never | never | never |
| tsv-aligned | b | miss | miss | miss | never | never | never |
| code-fence-block | b | miss | miss | miss | never | never | never |
| code-indent-aligned | b | miss | miss | miss | never | never | never |
| unified-diff | b | HIT period=36 span=108 | miss | HIT period=36 span=108 | chunk=29 chars=922/922 ~231tok (6.6s @35tok/s, 1.9s @122tok/s) | never | chunk=29 chars=922/922 ~231tok (6.6s @35tok/s, 1.9s @122tok/s) |
| ascii-box-table | b | miss | miss | miss | never | never | never |
| box-drawing-unicode | b | miss | miss | miss | never | never | never |
| bullet-list | b | miss | miss | miss | never | never | never |
| numbered-list | b | miss | miss | miss | never | never | never |
| repeated-table-header-pages | b | HIT period=4 span=12 | miss | HIT period=4 span=12 | chunk=26 chars=812/812 ~203tok (5.8s @35tok/s, 1.7s @122tok/s) | never | chunk=26 chars=812/812 ~203tok (5.8s @35tok/s, 1.7s @122tok/s) |
| progress-bars | b | miss | miss | miss | never | never | never |
| log-lines-timestamps | b | miss | miss | miss | never | never | never |
| xml-items | b | miss | miss | miss | never | never | never |
| plain-prose-control | b | miss | miss | miss | never | never | never |
| c-word-literal | c | HIT period=71 span=213 | HIT ngram n=3 fraction=0.761 | HIT period=71 span=213 | chunk=17 chars=544/1010 ~136tok (3.9s @35tok/s, 1.1s @122tok/s) | chunk=28 chars=896/1010 ~224tok (6.4s @35tok/s, 1.8s @122tok/s) | chunk=17 chars=544/1010 ~136tok (3.9s @35tok/s, 1.1s @122tok/s) |
| c-char-level | c | HIT period=5 span=15 | miss | HIT period=5 span=15 | chunk=7 chars=224/500 ~56tok (1.6s @35tok/s, 0.5s @122tok/s) | never | chunk=7 chars=224/500 ~56tok (1.6s @35tok/s, 0.5s @122tok/s) |
| c-block-repeat | c | HIT period=30 span=90 | miss | HIT period=30 span=90 | chunk=13 chars=416/480 ~104tok (3.0s @35tok/s, 0.9s @122tok/s) | never | chunk=13 chars=416/480 ~104tok (3.0s @35tok/s, 0.9s @122tok/s) |
| c-mid-cutoff | c | HIT period=8 span=24 | miss | HIT period=8 span=24 | chunk=7 chars=224/235 ~56tok (1.6s @35tok/s, 0.5s @122tok/s) | never | chunk=7 chars=224/235 ~56tok (1.6s @35tok/s, 0.5s @122tok/s) |
| c-single-token | c | HIT period=4 span=12 | miss | HIT period=4 span=12 | chunk=7 chars=224/520 ~56tok (1.6s @35tok/s, 0.5s @122tok/s) | never | chunk=7 chars=224/520 ~56tok (1.6s @35tok/s, 0.5s @122tok/s) |
| c-spiral-stub | c | HIT period=60 span=180 | HIT ngram n=3 fraction=0.943 | HIT period=60 span=180 | chunk=12 chars=384/2600 ~96tok (2.7s @35tok/s, 0.8s @122tok/s) | chunk=29 chars=928/2600 ~232tok (6.6s @35tok/s, 1.9s @122tok/s) | chunk=12 chars=384/2600 ~96tok (2.7s @35tok/s, 0.8s @122tok/s) |
| c-parrot-phrases | c | HIT period=573 span=1719 | HIT ngram n=3 fraction=0.895 | HIT period=573 span=1719 | chunk=57 chars=1824/5829 ~456tok (13.0s @35tok/s, 3.7s @122tok/s) | chunk=58 chars=1856/5829 ~464tok (13.3s @35tok/s, 3.8s @122tok/s) | chunk=57 chars=1824/5829 ~456tok (13.0s @35tok/s, 3.7s @122tok/s) |
| c-prod-signature-12 | c | HIT period=4 span=12 | miss | HIT period=4 span=12 | chunk=10 chars=312/312 ~78tok (2.2s @35tok/s, 0.6s @122tok/s) | never | chunk=10 chars=312/312 ~78tok (2.2s @35tok/s, 0.6s @122tok/s) |
| c-line-repeat | c | HIT period=52 span=156 | miss | HIT period=52 span=156 | chunk=12 chars=384/824 ~96tok (2.7s @35tok/s, 0.8s @122tok/s) | never | chunk=12 chars=384/824 ~96tok (2.7s @35tok/s, 0.8s @122tok/s) |
| c-digit-spiral | c | HIT period=4 span=12 | miss | HIT period=4 span=12 | chunk=6 chars=192/470 ~48tok (1.4s @35tok/s, 0.4s @122tok/s) | never | chunk=6 chars=192/470 ~48tok (1.4s @35tok/s, 0.4s @122tok/s) |
| c-paragraph-block | c | HIT period=180 span=540 | HIT ngram n=3 fraction=0.873 | HIT period=180 span=540 | chunk=22 chars=704/1950 ~176tok (5.0s @35tok/s, 1.4s @122tok/s) | chunk=25 chars=800/1950 ~200tok (5.7s @35tok/s, 1.6s @122tok/s) | chunk=22 chars=704/1950 ~176tok (5.0s @35tok/s, 1.4s @122tok/s) |
| c-newline-unit | c | HIT period=6 span=18 | miss | HIT period=6 span=18 | chunk=6 chars=192/330 ~48tok (1.4s @35tok/s, 0.4s @122tok/s) | never | chunk=6 chars=192/330 ~48tok (1.4s @35tok/s, 0.4s @122tok/s) |


In the table, `chunk=N chars=X/Y` means the branch first hit after chunk N (X of Y total chars
streamed so far); "~tok" assumes ~4 chars/token and the two times bracket the observed 35–122
tok/s range.

## Surprises

1. Rule length is irrelevant: 80-char and 200-char dash rules both FP at `{ period: 4, span: 12 }`,
   exactly like the 28-char setext rule. Any 12-char window of a uniform run matches, so phase 2
   cannot fix this with a span floor alone.
2. A lone narrow separator (`| Note |\n|---|`, 5 chars) does NOT FP — the tail needs 12 periodic
   chars — while the 3-column `|---|---|---|` (14 chars) does. The FP boundary sits between
   5- and 14-char separator tails.
3. ASCII and Unicode box tables do NOT FP: the `+`/`│`/`┬` frame characters break exact
   periodicity. Only uniform runs and pipe-table separators reproduce the signature.
4. `unified-diff` with three identical context lines FPs at `{ period: 36, span: 108 }` — the
   repeated line's length becomes the period. Repeated identical lines of any length are a second
   FP family beyond the 12-char signature.
5. The "varied wording" parrot fixture is not safe from the loop branch: the 8-phrase cycle has a
   573-char period, so after 3 full cycles (1,719 chars) the text is character-periodic and the
   loop branch hits at chunk 57 — essentially simultaneously with ngram (chunk 58). Varied wording
   only delays the char branch; it does not defeat it.
6. Neither branch alone is complete on true loops: the loop branch needs the 120-word ngram floor
   to see varied loops early, and the ngram branch needs 120 words to see anything at all. The
   combined `detectStreamLoop` view is the only one with 0/12 FN.
7. Real reasoning turns are clean: 0 FP across 3,125 sampled turns (train and holdout). The FP
   risk is structural (markdown output), which points phase 2 at separator/rule shapes rather
   than at reasoning text.
8. Corpus scale: the archive holds 41,724 thinking turns / 224 MB — 224× the 1 MB target — and
   the full harvest parses in ~3.6 s, so phase 2 can measure on the whole archive if needed.

## Notes for the gate

`docs/reports/issue-18-baseline.md` is a new tracked Markdown file and has been added to
`.github/scripts/doc-scope.json`. The file must be `git add`ed before the docscope gate (which
judges `git ls-files`) will accept the inventory.
