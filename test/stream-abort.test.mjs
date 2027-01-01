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

test("a no-progress breach before response headers replies 503 engine_recovering with retry-after", () => {
  const res = mockResponse();
  const entry = createStreamEntry(ctx, "qwen4-35b", { req: {}, res, body: Buffer.from("{}") });
  observe(ctx, entry, breachChunk(), true);
  assert.equal(entry.breached, true);
  assert.equal(entry.aborted, true);
  assert.equal(res.status, 503);
  assert.equal(res.headers["retry-after"], "5");
  assert.equal(JSON.parse(res.body).error.code, "engine_recovering");
  assert.equal(res.writableEnded, true);
  assert.equal(res.destroyed, false);
});

test("a no-progress breach mid-stream writes a terminal SSE error frame", () => {
  const res = mockResponse();
  res.writeHead(200, { "content-type": "text/event-stream" });
  const entry = createStreamEntry(ctx, "qwen4-35b", { req: {}, res, body: Buffer.from("{}") });
  observe(ctx, entry, breachChunk(), true);
  assert.equal(entry.breached, true);
  assert.equal(entry.aborted, true);
  assert.match(res.body, /^data: /);
  assert.match(res.body, /engine_recovering/);
  assert.equal(res.writableEnded, true);
  assert.equal(res.destroyed, false);
});