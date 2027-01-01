import { test } from "node:test";
import assert from "node:assert";
import {
  parseMetrics, seriesValue, pressureState, createTelemetry, modelTelemetry,
  applyMetrics, telemetryEvidence,
} from "../src/telemetry.mjs";

const SAMPLE = [
  "# HELP splash_memory_pressure Splash memory pressure.",
  "# TYPE splash_memory_pressure gauge",
  'splash_memory_pressure{state="normal"} 1',
  'splash_memory_pressure{state="warning"} 0',
  'splash_memory_pressure{state="critical"} 0',
  'splash_cache_reuse_ends_total{reason="kv_without_state"} 5',
  'splash_cache_reuse_ends_total{reason="nothing_matched"} 3',
  "splash_state_evictions_total 156",
  'splash_disk_writes_gated{state="no"} 1',
  'splash_disk_writes_gated{state="budget"} 0',
  'splash_disk_writes_gated{state="closed"} 0',
].join("\n");

const WARNING_SAMPLE = SAMPLE.replace('splash_memory_pressure{state="normal"} 1', 'splash_memory_pressure{state="normal"} 0')
  .replace('splash_memory_pressure{state="warning"} 0', 'splash_memory_pressure{state="warning"} 1');

test("parseMetrics reads gauge and counter lines and skips comments", () => {
  const series = parseMetrics(SAMPLE);
  assert.equal(seriesValue(series, 'splash_memory_pressure{state="normal"}'), 1);
  assert.equal(seriesValue(series, 'splash_cache_reuse_ends_total{reason="kv_without_state"}'), 5);
  assert.equal(seriesValue(series, "splash_state_evictions_total"), 156);
  assert.equal(seriesValue(series, "splash_missing"), null);
});

test("pressureState picks the active pressure level", () => {
  assert.equal(pressureState(parseMetrics(SAMPLE)), "normal");
  assert.equal(pressureState(parseMetrics(WARNING_SAMPLE)), "warning");
  assert.equal(pressureState(parseMetrics("# nothing")), null);
});

test("applyMetrics reports the first pressure transition from unknown", () => {
  const state = modelTelemetry(createTelemetry(), "qwen4-35b");
  const events = applyMetrics(state, parseMetrics(SAMPLE), 1000);
  assert.ok(events.some(event => event.includes("memory pressure unknown -> normal")));
  assert.equal(state.pressure, "normal");
});

test("applyMetrics reports a kv_without_state increase", () => {
  const state = modelTelemetry(createTelemetry(), "qwen4-35b");
  state.kvWithoutState = 3;
  const bumped = SAMPLE.replace('splash_cache_reuse_ends_total{reason="kv_without_state"} 5', 'splash_cache_reuse_ends_total{reason="kv_without_state"} 7');
  const events = applyMetrics(state, parseMetrics(bumped), 2000);
  assert.ok(events.some(event => event.includes("kv_without_state +4 (total 7)")));
  assert.equal(state.kvWithoutState, 7);
  assert.equal(state.kvIncreasedAt, 2000);
});

test("applyMetrics detects an engine restart by a counter decrease", () => {
  const state = modelTelemetry(createTelemetry(), "qwen4-35b");
  state.kvWithoutState = 9;
  state.kvIncreasedAt = 2500;
  const events = applyMetrics(state, parseMetrics(SAMPLE), 3000);
  assert.ok(events.some(event => event.includes("reuse counters reset")));
  assert.equal(state.kvWithoutState, 5);
  assert.equal(state.kvIncreasedAt, 0);
});

test("applyMetrics rate-limits eviction logging but keeps the total", () => {
  const state = modelTelemetry(createTelemetry(), "qwen4-35b");
  state.evictions = 10;
  const bumped = SAMPLE.replace("splash_state_evictions_total 156", "splash_state_evictions_total 120");
  const first = applyMetrics(state, parseMetrics(bumped), 4000);
  assert.ok(first.some(event => event.includes("state evictions +110")));
  const second = applyMetrics(state, parseMetrics(bumped.replace("120", "130")), 5000);
  assert.ok(!second.some(event => event.includes("state evictions")));
  assert.equal(state.evictions, 130);
});

test("telemetryEvidence requires pressure or a recent kv_without_state increase", () => {
  const now = 100000;
  assert.match(telemetryEvidence({ pressure: "warning", kvWithoutState: 0, kvIncreasedAt: 0 }, now), /memory pressure warning/);
  assert.match(telemetryEvidence({ pressure: "normal", kvWithoutState: 2, kvIncreasedAt: now - 1000 }, now), /kv_without_state 2/);
  assert.equal(telemetryEvidence({ pressure: "normal", kvWithoutState: 0, kvIncreasedAt: 0 }, now), null);
  assert.equal(telemetryEvidence(null, now), null);
  assert.equal(telemetryEvidence(undefined, now), null);
});

test("telemetryEvidence ignores a stale cumulative kv_without_state counter", () => {
  const now = 500000;
  assert.equal(telemetryEvidence({ pressure: "normal", kvWithoutState: 50, kvIncreasedAt: now - 300000 }, now), null);
  assert.equal(telemetryEvidence({ pressure: "normal", kvWithoutState: 50, kvIncreasedAt: 0 }, now), null);
  assert.match(telemetryEvidence({ pressure: "normal", kvWithoutState: 50, kvIncreasedAt: now - 30000 }, now), /kv_without_state 50/);
});