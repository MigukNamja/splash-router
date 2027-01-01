import assert from "node:assert/strict";
import { bodyOf, send } from "./http.mjs";
import { doRestart } from "./restart.mjs";

export async function restart(ctx, req, res) {
  assert(typeof req?.on === "function", "restart expects a request stream");
  assert(typeof res?.writeHead === "function", "restart expects a response writer");
  const input = JSON.parse((await bodyOf(req)).toString() || "{}");
  const name = ctx.canonical[input.model] || input.model;
  const simulate = input.simulate === true;
  const real = input.real === true;
  if (!ctx.models[name] || simulate === real) {
    return send(res, 400, { error: "provide a known model and exactly one of simulate:true or real:true" });
  }
  const result = await doRestart(ctx, name, { simulate });
  if (!result.ok) return send(res, 409, { error: result.error });
  send(res, 202, { model: name, state: "restarting", simulated: simulate });
}
