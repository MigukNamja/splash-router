import assert from "node:assert/strict";
import http from "node:http";
import { authorized, bodyOf, listModels, send } from "./http.mjs";
import { view } from "./state.mjs";
import { dispatch } from "./forward.mjs";
import { restart } from "./admin.mjs";
import { heartbeat, sweep } from "./heartbeat.mjs";
import { pollTelemetry } from "./telemetry.mjs";

function onListening(ctx) {
  assert(Number.isInteger(ctx?.port), `onListening expects an integer router port, received ${ctx?.port}`);
  assert(typeof ctx?.launchctlBin === "string", "onListening expects a launchctl binary");
  console.log(`[router] listening on http://127.0.0.1:${ctx.port}/v1`);
  const lineage = ctx.lineage;
  console.log(ctx.loopDetect
    ? `[router] loop detection on (window ${ctx.loopOpts.window} chars, stuck ${ctx.stuckMs}ms, cooldown ${ctx.cooldownMs}ms); restarts kickstart the engine via ${ctx.launchctlBin}`
    : "[router] loop detection off; heartbeat and admin recovery remain active");
  console.log(`[router] telemetry ${ctx.telemetry?.enabled ? `on (poll ${ctx.telemetry.ms}ms)` : "off"}; lineage fingerprinting ${lineage?.enabled ? `on (strike at jaccard ${lineage.opts.jaccard} over ${lineage.opts.minWords} words)` : "off"}; no-progress budget ${ctx.noProgress?.enabled ? `on (${ctx.noProgress.chars} chars / ${ctx.noProgress.ms}ms thinking-only)` : "off"}`);
}

async function handleCompletion(ctx, req, res) {
  assert(ctx?.models, "handleCompletion expects router state");
  assert(req?.method === "POST", "handleCompletion expects a POST request");
  const body = await bodyOf(req);
  let requested;
  try { requested = JSON.parse(body.toString()).model; }
  catch { return send(res, 400, { error: "invalid JSON" }); }
  const name = ctx.canonical[requested] || requested;
  if (!ctx.models[name]) return send(res, 400, { error: `unknown model: ${requested}` });
  dispatch(ctx, name, { req, res, body });
}

async function routeRequest(ctx, req, res, url) {
  assert(ctx?.models, "routeRequest expects router state");
  assert(url && typeof url.pathname === "string", "routeRequest expects a parsed URL");
  if (url.pathname === "/admin/state") return send(res, 200, view(ctx));
  if (url.pathname === "/admin/restart" && req.method === "POST") return restart(ctx, req, res);
  if (url.pathname === "/v1/models" && req.method === "GET") return listModels(ctx, res);
  if (req.method !== "POST") return send(res, 405, { error: "method not allowed" });
  return handleCompletion(ctx, req, res);
}

async function handleRequest(ctx, req, res) {
  assert(ctx?.apiKey, "handleRequest expects an API key");
  assert(typeof req?.url === "string", "handleRequest expects a request URL");
  try {
    if (!authorized(ctx, req)) return send(res, 401, { error: "invalid or missing API key" });
    const url = new URL(req.url, "http://localhost");
    await routeRequest(ctx, req, res, url);
  } catch (error) {
    if (!res.headersSent && !res.destroyed) send(res, 400, { error: error.message });
    else if (!res.destroyed) res.destroy();
  }
}

export function startServer(ctx) {
  assert(ctx?.models, "startServer expects router state");
  assert(ctx?.modelNames?.length > 0, `startServer expects at least one model, received ${ctx?.modelNames?.length}`);
  const server = http.createServer(handleRequest.bind(null, ctx));
  setInterval(sweep.bind(null, ctx), ctx.sweepMs);
  if (ctx.heartbeatEnabled) setInterval(heartbeat.bind(null, ctx), ctx.heartbeatMs);
  if (ctx.telemetry?.enabled) setInterval(() => {
    pollTelemetry(ctx).catch(error => console.error(`[router] telemetry poll failed: ${error.message}`));
  }, ctx.telemetry.ms);
  server.listen(ctx.port, "127.0.0.1", onListening.bind(null, ctx));
  return server;
}
