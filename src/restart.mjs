import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { probeModel, replyAborted } from "./http.mjs";

export function sleep(ms) {
  assert(Number.isFinite(ms), `sleep expects a finite delay, received ${ms}`);
  assert(ms >= 0, `sleep expects a non-negative delay, received ${ms}`);
  return new Promise(resolve => setTimeout(resolve, ms));
}

export function kickstart(ctx, name) {
  assert(typeof ctx?.launchctlBin === "string", "kickstart expects a launchctl binary");
  assert(typeof name === "string", "kickstart expects a model name");
  assert(name.length > 0, `kickstart expects a non-empty model name, received ${name.length}`);
  return new Promise(resolve => {
    let child;
    try {
      child = spawn(ctx.launchctlBin, ["kickstart", "-k", `gui/${process.getuid()}/${ctx.jobPrefix}.${name}`], { stdio: "ignore" });
    } catch {
      return resolve(false);
    }
    child.on("error", () => resolve(false));
    child.on("close", code => resolve(code === 0));
  });
}

function abortEntry(entry) {
  assert(entry && typeof entry === "object", "abortEntry expects a stream entry");
  assert(entry?.res, "abortEntry expects a stream entry with a response");
  const { request, res } = entry;
  entry.aborted = true;
  if (request) request.destroy();
  let replied = null;
  try {
    replied = replyAborted(res, entry.name, entry.sse);
  } catch (error) {
    console.error(`[router] could not reply to the aborted request for ${entry.name}: ${error.message}`);
  }
  if (!replied && !res.destroyed && !res.writableEnded) res.destroy();
  return replied;
}

export function abortActive(ctx, model, name) {
  assert(ctx?.models, "abortActive expects router state");
  assert(model?.active instanceof Set, "abortActive expects active requests");
  assert(typeof name === "string", "abortActive expects a model name");
  const replies = [...model.active].map(abortEntry);
  model.active.clear();
  if (replies.length > 0) {
    const recovering = replies.filter(replied => replied === "503").length;
    const frames = replies.filter(replied => replied === "sse").length;
    console.log(`[router] ${name}: aborted ${replies.length} in-flight request(s) with ${recovering} 503 engine_recovering and ${frames} terminal SSE error frame(s)`);
  }
}

export function landKickstart(model, recovery, ok) {
  assert(model && typeof model === "object", "landKickstart expects the model record the recovery guard compares against");
  assert(typeof ok === "boolean", "landKickstart expects a boolean launch result");
  if (model.recovery !== recovery) return null;
  if (!ok) recovery.kickstartIssued = false;
  return model;
}

function onKickstart(ctx, name, recovery, auto, ok) {
  assert(ctx?.models[name], "onKickstart expects a known model");
  assert(typeof ok === "boolean", "onKickstart expects a launch result");
  const model = landKickstart(ctx.models[name], recovery, ok);
  if (model === null) return;
  if (!ok) {
    if (auto) model.lastAutoRestart = 0;
    console.error(`[router] kickstart failed for ${name}; recovery will retry`);
  } else {
    console.log(`[router] kickstart issued for ${name}; waiting for the engine to serve again`);
  }
}

function issueKickstart(ctx, name, recovery, auto) {
  assert(ctx?.models[name], "issueKickstart expects a known model");
  assert(recovery && typeof recovery === "object", "issueKickstart expects recovery state");
  recovery.kickstartIssued = true;
  kickstart(ctx, name).then(onKickstart.bind(null, ctx, name, recovery, auto));
}

function onReady(ctx, name, recovery, ok) {
  assert(ctx?.models[name], "onReady expects a known model");
  assert(typeof ok === "boolean", "onReady expects a readiness result");
  const model = ctx.models[name];
  if (model.recovery !== recovery) return;
  recovery.wait = null;
  if (ok) {
    model.state = "ready";
    model.recovery = null;
    ctx.hooks.flush(name);
    console.log(`[router] ${name} is serving again`);
  } else {
    console.error(`[router] ${name} did not become ready within ${ctx.readyTimeoutMs}ms; requests remain queued`);
  }
}

function startReadinessWait(ctx, name, recovery) {
  assert(ctx?.models[name], "startReadinessWait expects a known model");
  assert(recovery && typeof recovery === "object", "startReadinessWait expects recovery state");
  recovery.wait = waitForReady(ctx, name).then(onReady.bind(null, ctx, name, recovery));
}

export function beginRecovery(ctx, name, options = {}) {
  assert(ctx?.models[name], "beginRecovery expects a known model");
  assert(typeof options === "object", "beginRecovery expects an options object");
  const model = ctx.models[name];
  const shouldKickstart = options.kickstart === true;
  const abort = options.abort === true;
  const auto = options.auto === true;
  if (model.state === "ready" || !model.recovery) {
    model.state = "restarting";
    model.suppressed = false;
    model.recovery = { startedAt: Date.now(), status: "down", kickstartIssued: false, wait: null };
  }
  const recovery = model.recovery;
  if (abort) abortActive(ctx, model, name);
  if (shouldKickstart && !recovery.kickstartIssued) issueKickstart(ctx, name, recovery, auto);
  if (!recovery.wait) startReadinessWait(ctx, name, recovery);
  return recovery;
}

export async function waitForReady(ctx, name) {
  assert(ctx?.models[name], "waitForReady expects a known model");
  assert(typeof name === "string", "waitForReady expects a model name");
  await sleep(ctx.firstPollMs);
  const deadline = Date.now() + ctx.readyTimeoutMs;
  while (Date.now() < deadline) {
    const status = await probeModel(ctx, name);
    if (ctx.models[name].recovery) ctx.models[name].recovery.status = status;
    if (status === "ready") return true;
    await sleep(ctx.pollMs);
  }
  return false;
}

function completeSimulatedRestart(ctx, name) {
  assert(ctx?.models[name], "completeSimulatedRestart expects a known model");
  assert(typeof name === "string", `completeSimulatedRestart expects a model name, received ${name}`);
  const model = ctx.models[name];
  model.state = "ready";
  ctx.hooks.flush(name);
  console.log(`[router] restart simulated complete for ${name}`);
}

export async function doRestart(ctx, name, options = {}) {
  assert(ctx?.models[name], "doRestart expects a known model");
  assert(typeof options === "object", "doRestart expects an options object");
  const model = ctx.models[name];
  const simulate = options.simulate === true;
  const auto = options.auto === true;
  const recovering = auto && !simulate && model.state === "restarting" && model.recovery;
  if (model.state !== "ready" && !recovering) return { ok: false, error: "restart already in progress" };
  model.suppressed = false;
  if (auto) model.lastAutoRestart = Date.now();
  if (simulate) {
    model.state = "restarting";
    abortActive(ctx, model, name);
    console.log(`[router] forced restart simulated for ${name}`);
    setTimeout(completeSimulatedRestart.bind(null, ctx, name), ctx.restartMs);
    return { ok: true };
  }
  beginRecovery(ctx, name, { kickstart: true, abort: true, auto });
  return { ok: true };
}
