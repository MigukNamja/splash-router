import assert from "node:assert/strict";
import { StringDecoder } from "node:string_decoder";
import { detectStreamLoop } from "./loopdetect.mjs";
import { budgetBreach, noteBreach } from "./noprogress.mjs";
import { replyCancelled } from "./http.mjs";

export function appendTail(ctx, tail, text) {
  assert(ctx?.loopOpts, "appendTail expects loop options");
  assert(typeof tail === "string", "appendTail expects a string tail");
  return (tail + text).slice(-ctx.loopOpts.window);
}

function eventData(event) {
  assert(typeof event === "string", "eventData expects event text");
  assert(!event.includes("\0"), "eventData rejects NUL bytes");
  return event.split(/\r?\n/)
    .filter(line => line.startsWith("data:"))
    .map(line => line.slice(5).replace(/^ /, ""))
    .join("\n");
}

function appendDelta(ctx, entry, key, value) {
  assert(ctx?.loopOpts, "appendDelta expects loop options");
  assert(typeof key === "string", "appendDelta expects a tail key");
  if (typeof value !== "string" || !value) return;
  entry[key] = appendTail(ctx, entry[key], value);
  if (key === "contentTail") entry.contentChars += value.length;
  else if (key === "reasoningTail") entry.thinkingChars += value.length;
}

function consumeChoice(ctx, entry, choice) {
  assert(ctx?.loopOpts, "consumeChoice expects loop options");
  assert(choice && typeof choice === "object", "consumeChoice expects a choice object");
  const delta = choice.delta || {};
  appendDelta(ctx, entry, "contentTail", delta.content);
  appendDelta(ctx, entry, "reasoningTail", delta.reasoning_content || delta.reasoning || delta.thinking);
  if (Array.isArray(delta.tool_calls)) entry.toolCalls += delta.tool_calls.length;
  else if (delta.tool_calls) entry.toolCalls += 1;
  if (choice.message) appendDelta(ctx, entry, "contentTail", choice.message.content);
}

function consumeEvent(ctx, entry, event) {
  assert(ctx?.loopOpts, "consumeEvent expects loop options");
  assert(typeof event === "string", "consumeEvent expects event text");
  const data = eventData(event);
  if (!data || data === "[DONE]") return;
  let payload;
  try { payload = JSON.parse(data); } catch { return; }
  if (!Array.isArray(payload.choices)) return;
  for (const choice of payload.choices) {
    if (choice) consumeChoice(ctx, entry, choice);
  }
}

function drainEvents(ctx, entry) {
  assert(ctx?.loopOpts, "drainEvents expects loop options");
  assert(typeof entry?.pending === "string", "drainEvents expects pending text");
  const events = entry.pending.split(/\r?\n\r?\n/);
  entry.pending = events.pop();
  for (const event of events) consumeEvent(ctx, entry, event);
  if (entry.pending.length > 1048576) entry.pending = entry.pending.slice(-ctx.loopOpts.window);
}

function detectTails(ctx, entry, isSse) {
  assert(ctx?.loopOpts, "detectTails expects loop options");
  assert(entry && typeof entry === "object", "detectTails expects a stream entry");
  const tails = isSse ? [entry.contentTail, entry.reasoningTail] : [entry.rawTail];
  let hit = null;
  for (const tail of tails) {
    hit = detectStreamLoop(tail, ctx.loopOpts);
    if (hit) break;
  }
  return hit;
}

function noteLoop(ctx, entry, hit, now) {
  assert(ctx?.stuckMs > 0, `noteLoop expects a positive stuck threshold, received ${ctx?.stuckMs}`);
  assert(entry && typeof entry === "object", "noteLoop expects a stream entry");
  entry.loopMisses = 0;
  if (entry.loopSince) return;
  entry.loopSince = now;
  const detail = hit.kind === "ngram"
    ? `${hit.n}-word n-grams (${Math.round(hit.repeatedFraction * 100)}% repeated)`
    : `period ~${hit.period} chars`;
  console.log(`[router] ${entry.name}: repeating pattern detected on a live stream (${detail}); restart follows after ${ctx.stuckMs}ms of persistence`);
}

function clearLoop(entry) {
  assert(entry && typeof entry === "object", "clearLoop expects a stream entry");
  assert(Number.isInteger(entry.loopMisses), `clearLoop expects an integer miss count, received ${entry.loopMisses}`);
  if (!entry.loopSince || ++entry.loopMisses < entry.clearMisses) return;
  entry.loopSince = null;
  entry.loopMisses = 0;
}

function cancelStream(entry, hit) {
  assert(entry?.res, "cancelStream expects a stream entry with a response");
  assert(typeof entry?.name === "string", "cancelStream expects a named stream entry");
  assert(hit && typeof hit === "object", "cancelStream expects a budget breach hit");
  assert(typeof hit?.detail === "string" && hit.detail.length > 0, `cancelStream expects a breach hit with a detail string, received ${hit?.detail}`);
  entry.aborted = true;
  try { entry.request?.destroy(); }
  catch (error) { console.error(`[router] could not close upstream request for ${entry.name}: ${error.message}`); }
  let replied = null;
  try {
    replied = replyCancelled(entry.res, entry.name, hit.detail, entry.sse);
  } catch (error) {
    console.error(`[router] could not reply to the cancelled request for ${entry.name}: ${error.message}`);
  }
  if (!replied && !entry.res.destroyed && !entry.res.writableEnded) entry.res.destroy();
  const detail = replied === "503" ? "503 stream_cancelled_no_progress" : replied === "sse" ? "a terminal SSE error frame" : "no terminal reply";
  console.log(`[router] ${entry.name}: cancelled stream answered with ${detail}`);
}

function checkNoProgress(ctx, entry, now) {
  assert(ctx?.noProgress, "checkNoProgress expects no-progress options");
  assert(entry && typeof entry === "object", "checkNoProgress expects a stream entry");
  if (!ctx.noProgress.enabled || entry.breached) return;
  if (entry.thinkingChars > 0 && !entry.thinkingSince) entry.thinkingSince = now;
  const hit = budgetBreach(entry, ctx.noProgress, now);
  if (!hit) return;
  entry.breached = true;
  noteBreach(ctx.models[entry.name], now);
  console.warn(`[router] ${entry.name}: thinking-only stream exceeded the no-progress budget (${hit.detail}); cancelling the request so the client can retry`);
  cancelStream(entry, hit);
}

function checkLoop(ctx, entry, isSse, now) {
  assert(ctx?.loopOpts, "checkLoop expects loop options");
  assert(entry?.decoder, "checkLoop expects a decoder");
  if (now - entry.lastCheck < ctx.loopCheckMs) return;
  entry.lastCheck = now;
  if (ctx.loopDetect) {
    const hit = detectTails(ctx, entry, isSse);
    if (hit) noteLoop(ctx, entry, hit, now);
    else clearLoop(entry);
  }
  checkNoProgress(ctx, entry, now);
}

export function createStreamEntry(ctx, name, request) {
  assert(ctx?.models[name], `createStreamEntry expects a known model, received ${name}`);
  assert(request?.body instanceof Buffer, `createStreamEntry expects a buffered body, received ${typeof request?.body}`);
  const { req, res, body } = request;
  return {
    res, name, req, body, request: null, aborted: false, failed: false, sse: false,
    loopSince: null, loopMisses: 0, clearMisses: ctx.loopClearMisses,
    rawTail: "", contentTail: "", reasoningTail: "", pending: "", lastCheck: 0,
    thinkingChars: 0, contentChars: 0, toolCalls: 0, thinkingSince: 0, breached: false,
    decoder: new StringDecoder("utf8"),
  };
}

export function observe(ctx, entry, chunk, isSse) {
  assert(ctx?.loopOpts, "observe expects loop options");
  assert(entry?.decoder, "observe expects a decoder");
  const text = entry.decoder.write(chunk);
  if (isSse) {
    entry.pending += text;
    drainEvents(ctx, entry);
  } else {
    entry.rawTail = appendTail(ctx, entry.rawTail, text);
  }
  checkLoop(ctx, entry, isSse, Date.now());
}
