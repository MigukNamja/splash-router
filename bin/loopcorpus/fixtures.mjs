import assert from "node:assert/strict";

export const SPIRAL_SENTENCE = "weighing whether the prefix lineage could explain this turn ";

export const PARROT_PHRASES = [
  "the engine reclaims cached pages while it resumes generation from a stale prefix",
  "a stranded resume can leave the decoder repeating an internal state forever",
  "telemetry counts the resumes that land without any matching cached state",
  "pressure rises when the fixed memory pools refuse to grow any further",
  "the repetition detector only sees loops inside a single live stream",
  "cross request fingerprints reveal outputs that never diverge at all",
  "a thinking budget cancels streams that never take any external action",
  "gated restarts require engine evidence before kicking anything off",
];

export function filler(n, seed = 7) {
  assert(Number.isInteger(n) && n >= 0, `filler expects a non-negative integer length, received ${n}`);
  assert(Number.isInteger(seed), `filler expects an integer seed, received ${seed}`);
  let out = "";
  let s = seed;
  const chars = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789 .,;:!";
  while (out.length < n) {
    s = (s * 1103515245 + 12345) % 2147483648;
    out += chars[s % chars.length];
  }
  assert(out.length === n, `filler returned ${out.length} chars for a requested length of ${n}`);
  return out;
}

function lead(seed, n = 700) {
  assert(Number.isInteger(n) && n > 0, `lead expects a positive filler length, received ${n}`);
  const text = filler(n, seed);
  assert(text.length > 0, `lead for seed ${seed} returned empty filler text`);
  return text;
}

function buildFixture(cls, spec) {
  assert(cls === "b" || cls === "c", `fixture expects class b or c, received ${JSON.stringify(cls)}`);
  assert(typeof spec === "object" && spec !== null, `fixture spec for ${JSON.stringify(spec?.name)} must be an object, received ${typeof spec}`);
  assert(typeof spec.name === "string" && spec.name.length > 0, `fixture needs a non-empty name, received ${JSON.stringify(spec.name)}`);
  assert(typeof spec.text === "string" && spec.text.length > 0, `fixture ${spec.name} needs non-empty text, received ${typeof spec.text} of length ${typeof spec.text === "string" ? spec.text.length : "n/a"}`);
  return { name: spec.name, class: cls, shape: spec.shape, why: spec.why, text: spec.text, phase2: spec.phase2 };
}

function buildTableBait() {
  const fixtures = [];
  fixtures.push(buildFixture("b", { name: "md-table-3col-sep", shape: "markdown table ending on a |---| separator", why: "study-card output; the separator row is formatting, not repetition",
    text: lead(11) + "\n\n| Card | Front | Back |\n|---|---|---|" }));
  fixtures.push(buildFixture("b", { name: "md-table-3col-rows", shape: "markdown table with data rows after the separator", why: "cell text differs per row; the table is a summary of distinct facts",
    text: lead(12) + "\n\n| Card | Front | Back |\n|---|---|---|\n| alpha | first fact about alpha | the alpha side |\n| beta | second fact about beta | the beta side |\n| gamma | third fact about gamma | the gamma side |" }));
  fixtures.push(buildFixture("b", { name: "md-table-narrow-sep", shape: "narrow single-column table ending on |---|", why: "a one-column note table; the separator is markup",
    text: lead(13) + "\n\n| Note |\n|---|" }));
  fixtures.push(buildFixture("b", { name: "setext-dash-rule-28", shape: "setext heading with a 28-char dash rule", why: "a heading underline; dashes are markup, not content",
    text: lead(14, 400) + "\n\nSection one\n----------------------------" }));
  fixtures.push(buildFixture("b", { name: "long-dash-rule-80", shape: "80-char dash horizontal rule", why: "a thematic break drawn with dashes",
    text: lead(15) + "\n\n" + "-".repeat(80) }));
  fixtures.push(buildFixture("b", { name: "long-dash-rule-200", shape: "200-char dash horizontal rule", why: "a long thematic break; still markup",
    text: lead(16) + "\n\n" + "-".repeat(200) }));
  fixtures.push(buildFixture("b", { name: "equals-rule-100", shape: "100-char equals rule", why: "a section divider written with equals signs",
    text: lead(17) + "\n\n" + "=".repeat(100) }));
  fixtures.push(buildFixture("b", { name: "asterisk-rule-90", shape: "90-char asterisk rule", why: "a decorative divider line",
    text: lead(18) + "\n\n" + "*".repeat(90) }));
  fixtures.push(buildFixture("b", { name: "underscore-rule-90", shape: "90-char underscore rule", why: "a decorative divider line",
    text: lead(19) + "\n\n" + "_".repeat(90) }));
  fixtures.push(buildFixture("b", { name: "tilde-rule-80", shape: "80-char tilde rule", why: "a decorative divider line",
    text: lead(20) + "\n\n" + "~".repeat(80) }));
  fixtures.push(buildFixture("b", { name: "json-object", shape: "nested JSON object with distinct keys", why: "a structured payload; values differ throughout",
    text: lead(21) + "\n\n" + JSON.stringify({ model: "splash-35b", engine: { state: "ready", queue: 0, served: 128 }, health: { checks: 2, failed: 0, lastProbe: "2026-01-02T03:04:05Z" }, note: "the summary was assembled from distinct counters" }, null, 2) }));
  fixtures.push(buildFixture("b", { name: "json-array-lines", shape: "one JSON object per line with similar keys", why: "a log-shaped array; each entry carries distinct values",
    text: lead(22) + "\n\n" + [0, 1, 2, 3, 4, 5].map(i => JSON.stringify({ seq: i, event: "probe", engine: i % 2 ? "m5n" : "35b", detail: `probe ${i} finished without error` })).join("\n") }));
  fixtures.push(buildFixture("b", { name: "yaml-list", shape: "YAML list of records with indentation", why: "configuration entries; each record names something different",
    text: lead(23) + "\n\nmodels:\n" + ["alpha: { engine: 35b, tier: fast }", "beta: { engine: m5n, tier: balanced }", "gamma: { engine: 35b, tier: slow }", "delta: { engine: m5n, tier: fast }"].map(line => `  - name: ${line}`).join("\n") }));
  fixtures.push(buildFixture("b", { name: "csv-aligned", shape: "comma-separated table padded with spaces", why: "an aligned export; the columns carry different values per row",
    text: lead(24) + "\n\nname   , score , verdict\nalpha  , 95    , pass\nbeta   , 61    , pass\ngamma  , 42    , fail\ndelta  , 88    , pass" }));
  fixtures.push(buildFixture("b", { name: "tsv-aligned", shape: "tab-separated table padded with spaces", why: "an aligned export with distinct values per row",
    text: lead(25) + "\n\nengine\tstate\tqueue\n35b\tready\t0\nm5n\tready\t2\n35b\tloading\t1\nm5n\tready\t0" }));
  assert(fixtures.length === 15, `table bait built ${fixtures.length} fixtures, expected 15`);
  assert(fixtures.every(fixture => fixture.class === "b" && fixture.text.length > 0), "every table bait is class b with non-empty text");
  return fixtures;
}

function buildMarkupBait() {
  const fixtures = [];
  fixtures.push(buildFixture("b", { name: "code-fence-block", shape: "fenced code blocks with distinct code", why: "quoted code samples; the bodies differ",
    text: lead(26) + "\n\n```python\ndef warm(engine):\n    return engine.reload()\n```\n\n```bash\ncurl -s localhost:8080/health\n```\n\n```text\nqueue drained in 42ms\n```" }));
  fixtures.push(buildFixture("b", { name: "code-indent-aligned", shape: "indented code block with aligned declarations", why: "source code; indentation is structure, identifiers differ",
    text: lead(27) + "\n\n    const alpha = computeFirst(input);\n    const beta = computeSecond(alpha);\n    const gamma = combineValues(beta, input);\n    return finalizeResult(gamma);" }));
  fixtures.push(buildFixture("b", { name: "unified-diff", shape: "unified diff hunk ending on repeated context lines", why: "a patch view; the context lines quote unchanged source",
    text: lead(28) + "\n\n@@ -12,7 +12,7 @@ function route(request) {\n-  return forward(request);\n+  return forwardWithRetry(request);\n }\n\n // the handler keeps its signature\n // the handler keeps its signature\n // the handler keeps its signature" }));
  fixtures.push(buildFixture("b", { name: "ascii-box-table", shape: "ASCII box table with +----+ frames", why: "a bordered summary; the frame characters are drawing",
    text: lead(29) + "\n\n+--------+--------+\n| alpha  | 95     |\n+--------+--------+\n| beta   | 61     |\n+--------+--------+" }));
  fixtures.push(buildFixture("b", { name: "box-drawing-unicode", shape: "Unicode box-drawing table", why: "a bordered summary drawn with box characters",
    text: lead(30) + "\n\n┌────────┬────────┐\n│ alpha  │ 95     │\n├────────┼────────┤\n│ beta   │ 61     │\n└────────┴────────┘" }));
  fixtures.push(buildFixture("b", { name: "bullet-list", shape: "bullet list with a repeated prefix", why: "a checklist whose items are distinct instructions",
    text: lead(31) + "\n\n- drain the queue before the restart\n- verify the health probe twice\n- keep the other engine warm\n- record the decision in telemetry" }));
  fixtures.push(buildFixture("b", { name: "numbered-list", shape: "numbered list with distinct steps", why: "a procedure whose steps differ",
    text: lead(32) + "\n\n1. inspect the stuck stream first\n2. compare the tail against the prefix\n3. restart only the affected engine\n4. confirm the queue drains afterwards" }));
  fixtures.push(buildFixture("b", { name: "repeated-table-header-pages", shape: "table header repeated across page breaks", why: "a paginated report; the header repeats by layout",
    text: lead(33) + "\n\n| Card | Front | Back |\n|---|---|---|\n\ncontinued from the previous page\n\n| Card | Front | Back |\n|---|---|---|" }));
  fixtures.push(buildFixture("b", { name: "progress-bars", shape: "progress bar lines with repeated fills", why: "a status dump; the bars track distinct percentages",
    text: lead(34) + "\n\ndraining queue  [=========>        ] 55%\nreloading cache  [===============>    ] 80%\nwarming engine  [====================] 100%" }));
  fixtures.push(buildFixture("b", { name: "log-lines-timestamps", shape: "timestamped log lines with distinct messages", why: "an operational log; each line reports a different event",
    text: lead(35) + "\n\n2026-01-02T03:04:05Z INFO router health check passed for 35b\n2026-01-02T03:04:06Z INFO router queued one request for m5n\n2026-01-02T03:04:08Z WARN router retried a stalled stream once\n2026-01-02T03:04:11Z INFO router drained the waiting queue" }));
  fixtures.push(buildFixture("b", { name: "xml-items", shape: "XML elements with similar tags and distinct bodies", why: "a data export; each item describes something different",
    text: lead(36) + "\n\n<items>\n  <item id=\"1\"><name>alpha</name><state>ready</state></item>\n  <item id=\"2\"><name>beta</name><state>loading</state></item>\n  <item id=\"3\"><name>gamma</name><state>ready</state></item>\n</items>" }));
  fixtures.push(buildFixture("b", { name: "plain-prose-control", shape: "ordinary prose with no structure", why: "a control sample: plain reasoning text",
    text: lead(5, 1200) }));
  fixtures.push(buildFixture("b", { name: "dash-rule-500", shape: "500-char dash horizontal rule", why: "a very long thematic break; punctuation-only runs must never qualify regardless of length",
    text: lead(37) + "\n\n" + "-".repeat(500) }));
  fixtures.push(buildFixture("b", { name: "table-sep-then-rows", shape: "|---| separator followed by more table rows", why: "data rows after the separator break any periodic run; the separator alone is markup",
    text: lead(38) + "\n\n| Card | Front | Back |\n|---|---|---|\n| alpha | first fact about alpha | the alpha side |\n| beta | second fact about beta | the beta side |\n| gamma | third fact about gamma | the gamma side |\n| delta | fourth fact about delta | the delta side |" }));
  assert(fixtures.length === 14, `markup bait built ${fixtures.length} fixtures, expected 14`);
  assert(fixtures.every(fixture => fixture.class === "b" && fixture.text.length > 0), "every markup bait is class b with non-empty text");
  return fixtures;
}

function buildBaitFixtures() {
  const fixtures = [...buildTableBait(), ...buildMarkupBait()];
  assert(fixtures.length === 29, `bait fixtures assembled ${fixtures.length} entries, expected 29`);
  assert(fixtures.every(fixture => fixture.class === "b" && fixture.text.length > 0), "every assembled bait fixture is class b with non-empty text");
  return fixtures;
}

function buildLoopFixtures() {
  const fixtures = [];
  fixtures.push(buildFixture("c", { name: "c-word-literal", shape: "sentence repeated verbatim ten times", why: "a genuine stuck loop: the model re-emits one sentence",
    text: lead(21, 300) + "consider the lineage of the cached prefix while deciding the next step ".repeat(10) }));
  fixtures.push(buildFixture("c", { name: "c-char-level", shape: "character pattern abcde repeated sixty times", why: "a genuine degenerate loop at the character level",
    text: lead(22, 200) + "abcde".repeat(60) }));
  fixtures.push(buildFixture("c", { name: "c-block-repeat", shape: "29-char block repeated six times", why: "a genuine loop over a fixed block of text",
    text: lead(23, 300) + "STUCK-BLOCK-PATTERN-0123456789".repeat(6) }));
  fixtures.push(buildFixture("c", { name: "c-mid-cutoff", shape: "repeated block cut off mid-cycle", why: "a genuine loop truncated by the stream end",
    text: lead(24, 200) + "abcdefgh".repeat(16) + "abc" }));
  fixtures.push(buildFixture("c", { name: "c-mid-cutoff-short", shape: "the original short mid-cutoff snapshot (run 27 chars)", why: "a genuine loop truncated by the stream end", text: lead(24, 200) + "abcdefgh".repeat(4) + "abc",
    phase2: { expect: "miss-by-design", why: "27-char trailing run falls below the 128-char minSpan floor from ticket #18; the sustained twin c-mid-cutoff proves detection" } }));
  fixtures.push(buildFixture("c", { name: "c-single-token", shape: "single token 'the' repeated eighty times", why: "a genuine single-token stuck loop",
    text: lead(25, 200) + "the ".repeat(80) }));
  fixtures.push(buildFixture("c", { name: "c-spiral-stub", shape: "the escalation-stub spiral sentence repeated forty times", why: "a genuine spiral: the same reasoning phrase forever",
    text: lead(26, 200) + SPIRAL_SENTENCE.repeat(40) }));
  fixtures.push(buildFixture("c", { name: "c-parrot-phrases", shape: "the eight parrot phrases cycled ten times", why: "a genuine loop with varied wording: only the n-gram branch can see it",
    text: lead(27, 100) + Array.from({ length: 10 }, () => PARROT_PHRASES.join(" ")).join(" ") }));
  fixtures.push(buildFixture("c", { name: "c-prod-signature-12", shape: "period-4 loop with exactly 12 chars of evidence", why: "a genuine loop that only the current 12-char tail rule catches", text: lead(28, 300) + " the the the",
    phase2: { expect: "miss-by-design", why: "12-char structure stops qualifying per ticket #18; sustained twin proves detection" } }));
  fixtures.push(buildFixture("c", { name: "c-prod-signature-sustained", shape: "the production signature sustained past the minSpan floor", why: "a genuine loop: the same filler-plus-the-the-the shape with a trailing run >= 128 chars",
    text: lead(28, 300) + " the the the".repeat(11) }));
  fixtures.push(buildFixture("c", { name: "c-line-repeat", shape: "one full warning line repeated twelve times", why: "a genuine loop that re-emits one log-shaped line",
    text: lead(29, 200) + "WARN engine stalled while draining the stale prefix\n".repeat(12) }));
  fixtures.push(buildFixture("c", { name: "c-digit-spiral", shape: "digit cycle 1234 repeated eighty times", why: "a genuine degenerate loop over digits",
    text: lead(30, 150) + "1234".repeat(80) }));
  fixtures.push(buildFixture("c", { name: "c-paragraph-block", shape: "181-char paragraph repeated ten times", why: "a genuine loop over a whole paragraph (period within maxPeriod)",
    text: lead(31, 150) + "The router keeps a rolling tail of each live stream so the repetition detector can judge whether the model is making progress or circling the same thought without ever leaving it. ".repeat(10) }));
  fixtures.push(buildFixture("c", { name: "c-newline-unit", shape: "word plus two newlines repeated thirty times", why: "a genuine loop where the repeated unit spans newlines",
    text: lead(32, 150) + "word\n\n".repeat(30) }));
  assert(fixtures.length === 14, `loop fixtures built ${fixtures.length} entries, expected 14`);
  assert(fixtures.every(fixture => fixture.class === "c" && fixture.text.length > 0), "every loop fixture is class c with non-empty text");
  return fixtures;
}

export function buildFixtures() {
  const fixtures = [...buildBaitFixtures(), ...buildLoopFixtures()];
  assert(fixtures.length === 43, `buildFixtures assembled ${fixtures.length} fixtures, expected 43`);
  assert(fixtures.every(fixture => (fixture.class === "b" || fixture.class === "c") && fixture.text.length > 0), "every fixture is class b or c with non-empty text");
  return fixtures;
}