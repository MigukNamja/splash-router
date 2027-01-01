import assert from "node:assert/strict";
import { LOOP_DEFAULTS } from "./loopdetect.mjs";

export function num(value, fallback) {
  assert(typeof fallback === "number", `num expects a numeric fallback, received ${fallback}`);
  assert(Number.isFinite(fallback), `num expects a finite fallback, received ${fallback}`);
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

function makeModel(name, port) {
  assert(typeof name === "string", "makeModel expects a model name");
  assert(Number.isFinite(port), `makeModel expects a numeric port, received ${port}`);
  assert(port > 0, `makeModel expects a positive port, received ${port}`);
  return { port, state: "ready", active: new Set(), queue: [], lastAutoRestart: 0, suppressed: false, recovery: null, heartbeatInFlight: false };
}

export function createContext(env = process.env) {
  assert(env && typeof env === "object", "createContext expects an environment object");
  assert(env.SPLASH_API_KEY, "createContext requires SPLASH_API_KEY");
  assert(typeof env.SPLASH_API_KEY === "string", "createContext expects a string API key");
  const waitMs = num(env.WAIT_MS, 300000);
  const models = {
    "qwen4-35b": makeModel("qwen4-35b", num(env.QWEN_PORT, 8001)),
    "m5-nano-q4": makeModel("m5-nano-q4", num(env.M5_PORT, 8005)),
  };
  return {
    apiKey: env.SPLASH_API_KEY,
    port: num(env.PORT, 8010),
    restartMs: num(env.RESTART_MS, 2000),
    waitMs,
    loopDetect: env.LOOP_DETECT !== "0",
    loopOpts: {
      window: num(env.LOOP_WINDOW, LOOP_DEFAULTS.window),
      minPeriod: num(env.LOOP_MIN_PERIOD, LOOP_DEFAULTS.minPeriod),
      maxPeriod: num(env.LOOP_MAX_PERIOD, LOOP_DEFAULTS.maxPeriod),
      minRepeat: num(env.LOOP_MIN_REPEAT, LOOP_DEFAULTS.minRepeat),
      minWords: num(env.LOOP_MIN_WORDS, LOOP_DEFAULTS.minWords),
      ngram: num(env.LOOP_NGRAM, LOOP_DEFAULTS.ngram),
      minRepeatedFraction: num(env.LOOP_REPEAT_THRESHOLD, LOOP_DEFAULTS.minRepeatedFraction),
    },
    loopCheckMs: num(env.LOOP_CHECK_MS, 250),
    loopClearMisses: Math.max(1, Math.floor(num(env.LOOP_CLEAR_MISSES, 3))),
    stuckMs: num(env.LOOP_STUCK_MS, 5000),
    sweepMs: num(env.LOOP_SWEEP_MS, 1000),
    cooldownMs: num(env.RESTART_COOLDOWN_MS, 300000),
    readyTimeoutMs: num(env.RESTART_TIMEOUT_MS, 600000),
    pollMs: num(env.RESTART_POLL_MS, 2000),
    firstPollMs: num(env.RESTART_FIRST_POLL_MS, 3000),
    launchctlBin: env.SPLASH_LAUNCHCTL || "launchctl",
    jobPrefix: env.SPLASH_JOB_PREFIX || "com.splash",
    healthTimeoutMs: num(env.HEALTH_TIMEOUT_MS, 2000),
    heartbeatMs: num(env.HEARTBEAT_MS, 5000),
    heartbeatEnabled: env.HEARTBEAT !== "0",
    recoveryKickstartDelayMs: num(env.RECOVERY_KICKSTART_DELAY_MS, 10000),
    recoveryWaitMs: num(env.RECOVERY_WAIT_MS, waitMs),
    canonical: {
      "mlx-community/Qwen4-35B-A3B-4bit": "qwen4-35b",
      "mlx-community/NemoChonk-Nano-95B-A7B-Preview-oQ4e-mtp": "m5-nano-q4",
    },
    models,
    modelNames: ["qwen4-35b", "m5-nano-q4"],
    hooks: {},
  };
}

export function view(ctx) {
  assert(ctx?.models, "view expects router state");
  assert(ctx?.modelNames?.length > 0, `view expects at least one model, received ${ctx?.modelNames?.length}`);
  return Object.fromEntries(ctx.modelNames.map(name => {
    const model = ctx.models[name];
    return [name, {
      state: model.state,
      active: model.active.size,
      queued: model.queue.length,
      looping: [...model.active].some(entry => entry.loopSince),
      health: model.recovery?.status || (model.state === "ready" ? "ready" : "restarting"),
      lastAutoRestart: model.lastAutoRestart || null,
    }];
  }));
}
