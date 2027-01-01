import assert from "node:assert/strict";
import { probeText } from "./http.mjs";

export const TELEMETRY_DEFAULTS = { ms: 5000 };
const KV_EVIDENCE_WINDOW_MS = 120000;

const SERIES = /^([A-Za-z_:][A-Za-z0-9_:]*(?:\{[^}]*\})?)\s+([-+0-9.eE]+)\s*$/;

export function parseMetrics(text) {
  assert(typeof text === "string", "parseMetrics expects metrics text");
  const series = new Map();
  for (const line of text.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const match = SERIES.exec(trimmed);
    if (!match) continue;
    const value = Number(match[2]);
    if (Number.isFinite(value)) series.set(match[1], value);
  }
  assert(series instanceof Map, "parseMetrics returns a metrics map");
  return series;
}

export function seriesValue(series, name) {
  assert(series instanceof Map, "seriesValue expects a parsed metrics map");
  assert(typeof name === "string", "seriesValue expects a series name");
  const value = series.get(name);
  return Number.isFinite(value) ? value : null;
}

export function pressureState(series) {
  assert(series instanceof Map, "pressureState expects a parsed metrics map");
  let found = null;
  for (const state of ["critical", "warning", "normal"]) {
    if (seriesValue(series, `splash_memory_pressure{state="${state}"}`) === 1) { found = state; break; }
  }
  assert(found === null || typeof found === "string", "pressureState returns a level or null");
  return found;
}

export function createTelemetry(opts = {}) {
  assert(opts && typeof opts === "object", "createTelemetry expects an options object");
  const telemetry = {
    enabled: opts.enabled !== false,
    ms: Number.isFinite(opts.ms) && opts.ms > 0 ? opts.ms : TELEMETRY_DEFAULTS.ms,
    models: new Map(),
  };
  assert(telemetry.models instanceof Map, "createTelemetry returns a models map");
  return telemetry;
}

export function modelTelemetry(telemetry, name) {
  assert(telemetry?.models instanceof Map, "modelTelemetry expects telemetry state");
  assert(typeof name === "string", "modelTelemetry expects a model name");
  if (!telemetry.models.has(name)) {
    telemetry.models.set(name, {
      pressure: null, kvWithoutState: 0, kvIncreasedAt: 0, evictions: 0,
      gated: false, lastPoll: 0, lastEvictionLog: 0,
    });
  }
  return telemetry.models.get(name);
}

function pressureEvent(state, pressure) {
  assert(state && typeof state === "object", "pressureEvent expects telemetry model state");
  assert(pressure === null || typeof pressure === "string", "pressureEvent expects a pressure level or null");
  if (!pressure || pressure === state.pressure) return null;
  const event = `memory pressure ${state.pressure ?? "unknown"} -> ${pressure}`;
  state.pressure = pressure;
  return event;
}

function kvEvent(state, kv, now) {
  assert(state && typeof state === "object", "kvEvent expects telemetry model state");
  assert(kv === null || Number.isFinite(kv), `kvEvent expects a counter value or null, received ${kv}`);
  assert(Number.isFinite(now), `kvEvent expects a finite timestamp, received ${now}`);
  if (kv === null) return null;
  let event = null;
  if (kv < state.kvWithoutState) { event = `reuse counters reset (engine restart); kv_without_state now ${kv}`; state.kvIncreasedAt = 0; }
  else if (kv > state.kvWithoutState) { event = `kv_without_state +${kv - state.kvWithoutState} (total ${kv})`; state.kvIncreasedAt = now; }
  state.kvWithoutState = kv;
  return event;
}

function evictionEvent(state, evictions, now) {
  assert(state && typeof state === "object", "evictionEvent expects telemetry model state");
  assert(evictions === null || Number.isFinite(evictions), `evictionEvent expects a counter value or null, received ${evictions}`);
  assert(Number.isFinite(now), `evictionEvent expects a finite timestamp, received ${now}`);
  if (evictions === null) return null;
  let event = null;
  if (evictions > state.evictions && (state.lastEvictionLog === 0 || now - state.lastEvictionLog > 30000)) {
    event = `state evictions +${evictions - state.evictions} (total ${evictions})`;
    state.lastEvictionLog = now;
  }
  state.evictions = evictions;
  return event;
}

function gatedEvent(state, series) {
  assert(state && typeof state === "object", "gatedEvent expects telemetry model state");
  assert(series instanceof Map, "gatedEvent expects a parsed metrics map");
  const gated = seriesValue(series, 'splash_disk_writes_gated{state="budget"}') === 1 ||
    seriesValue(series, 'splash_disk_writes_gated{state="closed"}') === 1;
  if (gated === state.gated) return null;
  state.gated = gated;
  return `disk writes gated: ${gated}`;
}

export function applyMetrics(state, series, now) {
  assert(state && typeof state === "object", "applyMetrics expects telemetry model state");
  assert(series instanceof Map, "applyMetrics expects a parsed metrics map");
  assert(Number.isFinite(now), `applyMetrics expects a finite timestamp, received ${now}`);
  const events = [];
  for (const event of [
    pressureEvent(state, pressureState(series)),
    kvEvent(state, seriesValue(series, 'splash_cache_reuse_ends_total{reason="kv_without_state"}'), now),
    evictionEvent(state, seriesValue(series, "splash_state_evictions_total"), now),
    gatedEvent(state, series),
  ]) {
    if (event) events.push(event);
  }
  state.lastPoll = now;
  return events;
}

export function telemetryEvidence(state, now) {
  assert(state === undefined || state === null || typeof state === "object", "telemetryEvidence expects model telemetry");
  if (!state) return null;
  assert(Number.isFinite(now), `telemetryEvidence expects a finite timestamp, received ${now}`);
  let evidence = null;
  if (state.pressure === "warning" || state.pressure === "critical") evidence = `memory pressure ${state.pressure}`;
  else if (state.kvIncreasedAt > 0 && now - state.kvIncreasedAt < KV_EVIDENCE_WINDOW_MS) evidence = `kv_without_state ${state.kvWithoutState}`;
  assert(evidence === null || typeof evidence === "string", "telemetryEvidence returns a string or null");
  return evidence;
}

export async function pollTelemetry(ctx) {
  assert(ctx?.models, "pollTelemetry expects router state");
  assert(ctx?.telemetry?.models instanceof Map, "pollTelemetry expects telemetry state");
  for (const name of ctx.modelNames) {
    const model = ctx.models[name];
    assert(model, `pollTelemetry expects a known model, received ${name}`);
    try {
      const { status, text } = await probeText(ctx, model.port, "/metrics");
      if (status !== 200) continue;
      const events = applyMetrics(modelTelemetry(ctx.telemetry, name), parseMetrics(text), Date.now());
      for (const event of events) console.log(`[router] ${name} telemetry: ${event}`);
    } catch (error) {
      console.error(`[router] telemetry probe failed for ${name}: ${error.message}`);
    }
  }
}