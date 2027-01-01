import assert from "node:assert/strict";
import { probeModel } from "./http.mjs";
import { beginRecovery, doRestart, kickstart } from "./restart.mjs";

function hasStuckEntry(ctx, model, now) {
  assert(ctx?.stuckMs > 0, `hasStuckEntry expects a positive stuck threshold, received ${ctx?.stuckMs}`);
  assert(model?.active instanceof Set, "hasStuckEntry expects active requests");
  return [...model.active].some(entry => entry.loopSince && now - entry.loopSince >= ctx.stuckMs);
}

function restartStuckModel(ctx, name, model, now) {
  assert(ctx?.models[name], "restartStuckModel expects a known model");
  assert(Number.isFinite(now), `restartStuckModel expects a finite timestamp, received ${now}`);
  if (model.lastAutoRestart && now - model.lastAutoRestart < ctx.cooldownMs) {
    if (!model.suppressed) {
      model.suppressed = true;
      console.warn(`[router] ${name}: loop persists, but a restart happened less than ${ctx.cooldownMs}ms ago; suppressed`);
    }
    return;
  }
  console.warn(`[router] ${name}: repeating pattern persisted ${ctx.stuckMs}ms; force-restarting the engine`);
  doRestart(ctx, name, { auto: true }).catch(error => console.error(`[router] auto-restart error for ${name}:`, error));
}

function onDelayedKickstart(ctx, name, recovery, now, ok) {
  assert(ctx?.models[name], "onDelayedKickstart expects a known model");
  assert(typeof ok === "boolean", "onDelayedKickstart expects a launch result");
  const model = ctx.models[name];
  if (model.recovery !== recovery) return;
  if (!ok) {
    recovery.kickstartIssued = false;
    recovery.startedAt = now;
    console.error(`[router] recovery kickstart failed for ${name}; will retry`);
  } else {
    model.lastAutoRestart = Date.now();
    console.log(`[router] recovery kickstart issued for ${name}`);
  }
}

function issueDelayedKickstart(ctx, name, recovery, now) {
  assert(ctx?.models[name], "issueDelayedKickstart expects a known model");
  assert(Number.isFinite(now), `issueDelayedKickstart expects a finite timestamp, received ${now}`);
  recovery.kickstartIssued = true;
  kickstart(ctx, name).then(onDelayedKickstart.bind(null, ctx, name, recovery, now));
}

export function maybeKickstartRecovery(ctx, name) {
  assert(ctx?.models[name], "maybeKickstartRecovery expects a known model");
  assert(ctx.models[name].recovery === null || typeof ctx.models[name].recovery === "object", "maybeKickstartRecovery expects recovery state");
  const model = ctx.models[name];
  const recovery = model.recovery;
  if (model.state !== "restarting" || !recovery || recovery.kickstartIssued || recovery.status !== "down") return;
  const now = Date.now();
  if (now - recovery.startedAt < ctx.recoveryKickstartDelayMs) return;
  if (model.lastAutoRestart && now - model.lastAutoRestart < ctx.cooldownMs) {
    if (!model.suppressed) {
      model.suppressed = true;
      console.warn(`[router] ${name}: recovery restart suppressed by cooldown`);
    }
    return;
  }
  issueDelayedKickstart(ctx, name, recovery, now);
}

async function heartbeatModel(ctx, name, model) {
  assert(ctx?.models[name], "heartbeatModel expects a known model");
  assert(model && typeof model === "object", "heartbeatModel expects model state");
  try {
    const status = await probeModel(ctx, name);
    if (model.recovery) model.recovery.status = status;
    if (status !== "ready" && model.state === "ready") {
      const recovery = beginRecovery(ctx, name);
      recovery.status = status;
      console.warn(`[router] ${name}: heartbeat reports ${status}; requests will queue during recovery`);
    } else if (status === "ready" && model.state === "restarting" && model.recovery && !model.recovery.wait) {
      beginRecovery(ctx, name);
    }
  } catch (error) {
    console.error(`[router] heartbeat error for ${name}:`, error);
  } finally {
    model.heartbeatInFlight = false;
  }
}

export async function heartbeat(ctx) {
  assert(ctx?.models, "heartbeat expects router state");
  assert(ctx?.modelNames?.length > 0, `heartbeat expects at least one model, received ${ctx?.modelNames?.length}`);
  for (const name of ctx.modelNames) {
    const model = ctx.models[name];
    if (model.heartbeatInFlight || (model.state === "restarting" && !model.recovery)) continue;
    model.heartbeatInFlight = true;
    await heartbeatModel(ctx, name, model);
  }
}

export function sweep(ctx) {
  assert(ctx?.models, "sweep expects router state");
  assert(ctx?.modelNames?.length > 0, `sweep expects at least one model, received ${ctx?.modelNames?.length}`);
  const now = Date.now();
  for (const name of ctx.modelNames) {
    const model = ctx.models[name];
    const stuck = ctx.loopDetect && hasStuckEntry(ctx, model, now);
    if (stuck) {
      restartStuckModel(ctx, name, model, now);
      continue;
    }
    if (model.state === "restarting") maybeKickstartRecovery(ctx, name);
  }
}
