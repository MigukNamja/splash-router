import { test } from "node:test";
import assert from "node:assert";
import { createStreamEntry, observe } from "../src/stream.mjs";

const ctx = {
  loopDetect: false,
  loopOpts: { window: 8192, minPeriod: 4, maxPeriod: 1024, minRepeat: 3, minWords: 120, ngram: 3, minRepeatedFraction: 0.65 },
  loopCheckMs: 1,
  loopClearMisses: 3,
  stuckMs: 5000,
  noProgress: { enabled: true, chars: 50, ms: 180000, breaches: 2, windowMs: 300000 },
  models: { "qwen4-35b": { breaches: [] } },
};

function mockResponse() {
  return {
    status: 0,
    headers: {},
    body: "",
    destroyed: false,
    writableEnded: false,
    headersSent: false,
    writeHead(status, headers) {
      this.status = status;
      this.headers = headers;
      this.headersSent = true;
    },
    getHeader(name) {
      return this.headers[name];
    },
    on() {
      return this;
    },
    write(chunk) {
      this.body += chunk;
    },
    end(payload) {
      this.writableEnded = true;
      if (payload) this.body += payload;
    },
    destroy() {
      this.destroyed = true;
    },
  };
}

function breachChunk() {
  return `data: ${JSON.stringify({ choices: [{ delta: { reasoning_content: "weighing the turn".repeat(10) } }] })}\n\n`;
}

test("a no-progress breach before response headers replies 503 with retry-after and closes cleanly", () => {
  const res = mockResponse();
  const entry = createStreamEntry(ctx, "qwen4-35b", { req: {}, res, body: Buffer.from("{}") });
  observe(ctx, entry, breachChunk(), true);
  assert.equal(entry.breached, true);
  assert.equal(entry.aborted, true);
  assert.equal(res.status, 503);
  assert.equal(res.headers["retry-after"], "5");
  assert.equal(res.writableEnded, true);
  assert.equal(res.destroyed, false);
});

test("the pre-headers cancellation payload is the no-progress code, never a restart claim", () => {
  const res = mockResponse();
  const entry = createStreamEntry(ctx, "qwen4-35b", { req: {}, res, body: Buffer.from("{}") });
  observe(ctx, entry, breachChunk(), true);
  const payload = JSON.parse(res.body);
  assert.equal(payload.error.code, "stream_cancelled_no_progress");
  assert.match(payload.error.message, /stream cancelled/);
  assert.ok(payload.error.message.includes("qwen4-35b"), "the cancellation message must name the model");
  assert.match(payload.error.message, /retry/, "the cancellation message must carry retry guidance");
  assert.doesNotMatch(payload.error.message, /restarting/i, "a healthy cancelled stream must not claim a restart");
  assert.ok(payload.error.message.includes(`${entry.thinkingChars} thinking chars over the 50 budget`), `the cancellation message must carry the breach detail, got "${payload.error.message}"`);
});

test("a no-progress breach mid-stream writes a terminal SSE stream_cancelled_no_progress error frame", () => {
  const res = mockResponse();
  res.writeHead(200, { "content-type": "text/event-stream" });
  const entry = createStreamEntry(ctx, "qwen4-35b", { req: {}, res, body: Buffer.from("{}") });
  observe(ctx, entry, breachChunk(), true);
  assert.equal(entry.breached, true);
  assert.equal(entry.aborted, true);
  assert.match(res.body, /^data: /);
  assert.match(res.body, /stream_cancelled_no_progress/);
  assert.doesNotMatch(res.body, /engine_recovering|restarting/i, "the cancelled frame must not reuse the restart payload");
  assert.equal(res.writableEnded, true);
  assert.equal(res.destroyed, false);
});