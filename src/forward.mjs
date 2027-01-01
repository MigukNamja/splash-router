import assert from "node:assert/strict";
import http from "node:http";
import { send } from "./http.mjs";
import { createStreamEntry, observe } from "./stream.mjs";
import { noteCompletion, inputHash } from "./lineage.mjs";

export function enqueue(ctx, name, request) {
  assert(ctx?.models[name], `enqueue expects a known model, received ${name}`);
  assert(request && typeof request === "object", `enqueue expects a request object, received ${typeof request}`);
  const { req, res, body, timeoutMs = ctx.waitMs, timeoutStatus = 503 } = request;
  assert(Number.isFinite(timeoutMs), `enqueue expects a finite timeout, received ${timeoutMs}`);
  const model = ctx.models[name];
  const item = { req, res, body, timer: null };
  item.timer = setTimeout(() => {
    model.queue = model.queue.filter(entry => entry !== item);
    if (!res.destroyed) {
      const payload = timeoutStatus === 502 ? { error: "upstream unavailable" } : { error: "model recovery timed out" };
      send(res, timeoutStatus, payload, { "retry-after": "5" });
    }
  }, timeoutMs);
  model.queue.push(item);
  res.on("close", () => {
    if (!res.writableEnded) {
      clearTimeout(item.timer);
      model.queue = model.queue.filter(entry => entry !== item);
    }
  });
}

export function handleUpstreamFailure(ctx, name, entry) {
  assert(ctx?.models[name], `handleUpstreamFailure expects a known model, received ${name}`);
  assert(entry?.res, "handleUpstreamFailure expects a stream entry with a response");
  const model = ctx.models[name];
  if (entry.failed) return;
  entry.failed = true;
  model.active.delete(entry);
  if (entry.aborted || entry.res.destroyed) return;
  if (entry.res.headersSent) {
    entry.res.destroy();
    return;
  }
  try { entry.request.destroy(); }
  catch (error) { console.error(`[router] could not close upstream request for ${name}: ${error.message}`); }
  if (model.state === "ready" || !model.recovery) ctx.hooks.beginRecovery(name);
  enqueue(ctx, name, {
    req: entry.req, res: entry.res, body: entry.body,
    timeoutMs: ctx.recoveryWaitMs, timeoutStatus: 502,
  });
}

export function isRecoveryError(payload) {
  assert(payload === undefined || typeof payload === "object", `isRecoveryError expects JSON or no payload, received ${typeof payload}`);
  assert(payload?.error === undefined || typeof payload.error !== "number", `isRecoveryError received invalid error value ${JSON.stringify(payload?.error)}`);
  const code = payload?.error?.code;
  const message = payload?.error?.message || payload?.error || "";
  return code === "engine_recovering" || code === "runtime_unavailable" ||
    payload?.error === "loading" || /recover|loading|unavailable/i.test(message);
}

function finish503(ctx, name, entry, response) {
  assert(ctx?.models[name], `finish503 expects a known model, received ${name}`);
  assert(response && typeof response === "object", `finish503 expects a response object, received ${typeof response}`);
  const { upstream, chunks } = response;
  assert(Array.isArray(chunks), `finish503 expects response chunks, received ${typeof chunks}`);
  const body = Buffer.concat(chunks);
  let payload;
  try { payload = JSON.parse(body.toString()); }
  catch (error) { console.error(`[router] could not parse upstream 503 for ${name}: ${error.message}`); }
  if (isRecoveryError(payload)) handleUpstreamFailure(ctx, name, entry);
  else {
    const res = entry.res;
    res.writeHead(503, upstream.headers);
    res.end(body);
  }
}

function handle503(ctx, name, entry, upstream) {
  assert(ctx?.models[name], `handle503 expects a known model, received ${name}`);
  assert(upstream?.statusCode === 503, `handle503 expects status 503, received ${upstream?.statusCode}`);
  const chunks = [];
  upstream.on("data", chunk => chunks.push(chunk));
  upstream.on("end", () => finish503(ctx, name, entry, { upstream, chunks }));
}

function watchStream(ctx, entry, upstream, isSse) {
  assert(ctx?.models[entry.name], `watchStream expects a known model, received ${entry.name}`);
  assert(typeof isSse === "boolean", `watchStream expects a boolean SSE flag, received ${typeof isSse}`);
  if (ctx.loopDetect || ctx.noProgress?.enabled || ctx.lineage?.enabled) upstream.on("data", chunk => {
    try { observe(ctx, entry, chunk, isSse); }
    catch (error) { console.error(`[router] stream observation failed for ${entry.name}: ${error.message}`); }
  });
}

function handleUpstreamResponse(ctx, name, entry, upstream) {
  assert(ctx?.models[name], `handleUpstreamResponse expects a known model, received ${name}`);
  assert(upstream && typeof upstream.pipe === "function", "handleUpstreamResponse expects a response stream");
  const res = entry.res;
  if (upstream.statusCode === 502 || upstream.statusCode === 504) {
    upstream.resume();
    handleUpstreamFailure(ctx, name, entry);
    return;
  }
  if (upstream.statusCode === 503) {
    handle503(ctx, name, entry, upstream);
    return;
  }
  res.writeHead(upstream.statusCode, upstream.headers);
  const isSse = /text\/event-stream/i.test((upstream.headers || {})["content-type"] || "");
  entry.sse = isSse;
  watchStream(ctx, entry, upstream, isSse);
  upstream.pipe(res);
}

function noteLineage(ctx, name, entry) {
  assert(ctx?.models?.[name], "noteLineage expects a known model");
  assert(entry?.body, "noteLineage expects a stream entry with a body");
  if (!ctx.lineage?.enabled) return;
  const output = entry.contentTail || entry.reasoningTail || entry.rawTail || "";
  if (!output) return;
  try {
    noteCompletion(ctx.lineage, name, { inputHash: inputHash(entry.body), output }, Date.now());
  } catch (error) {
    console.error(`[router] lineage note failed for ${name}: ${error.message}`);
  }
}

export function forward(ctx, name, request) {
  assert(ctx?.models[name], `forward expects a known model, received ${name}`);
  assert(request?.body instanceof Buffer, `forward expects a buffered body, received ${typeof request?.body}`);
  const { req, res, body } = request;
  const model = ctx.models[name];
  const entry = createStreamEntry(ctx, name, request);
  const headers = { ...req.headers, host: `127.0.0.1:${model.port}`, "content-length": body.length };
  delete headers.connection;
  const requestUpstream = http.request({
    hostname: "127.0.0.1", port: model.port, path: req.url, method: req.method, headers,
  }, upstream => {
    upstream.on("error", () => handleUpstreamFailure(ctx, name, entry));
    upstream.on("end", () => { model.active.delete(entry); noteLineage(ctx, name, entry); });
    handleUpstreamResponse(ctx, name, entry, upstream);
  });
  entry.request = requestUpstream;
  model.active.add(entry);
  requestUpstream.on("error", () => handleUpstreamFailure(ctx, name, entry));
  requestUpstream.on("close", () => model.active.delete(entry));
  res.on("close", () => {
    model.active.delete(entry);
    if (!res.writableEnded) requestUpstream.destroy();
  });
  requestUpstream.end(body);
}

export function dispatch(ctx, name, request) {
  assert(ctx?.models[name], `dispatch expects a known model, received ${name}`);
  assert(request?.req?.method === "POST", `dispatch expects a POST request, received ${request?.req?.method}`);
  if (ctx.models[name].state === "ready") return forward(ctx, name, request);
  enqueue(ctx, name, { ...request, timeoutMs: ctx.waitMs, timeoutStatus: 503 });
}

export function flush(ctx, name) {
  assert(ctx?.models[name], `flush expects a known model, received ${name}`);
  assert(Array.isArray(ctx.models[name].queue), `flush expects a queue for ${name}, received ${typeof ctx.models[name].queue}`);
  const model = ctx.models[name];
  for (const { req, res, body, timer } of model.queue.splice(0)) {
    clearTimeout(timer);
    if (!res.destroyed) forward(ctx, name, { req, res, body });
  }
}
