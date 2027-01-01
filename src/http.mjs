import assert from "node:assert/strict";
import http from "node:http";

export function send(res, status, body, headers = {}) {
  assert(typeof res?.writeHead === "function", "send expects a response writer");
  assert(Number.isInteger(status), `send expects an integer status, received ${status}`);
  res.writeHead(status, { "content-type": "application/json", ...headers });
  res.end(JSON.stringify(body));
}

export function bodyOf(req) {
  assert(typeof req?.on === "function", "bodyOf expects a request stream");
  assert(typeof req?.headers === "object", "bodyOf expects request headers");
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on("data", chunk => chunks.push(chunk));
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

export function authorized(ctx, req) {
  assert(ctx?.apiKey, "authorized expects an API key");
  assert(typeof req?.headers === "object", "authorized expects request headers");
  return req.headers.authorization === `Bearer ${ctx.apiKey}`;
}

export function probeJson(ctx, port, path) {
  assert(ctx?.apiKey, "probeJson expects an API key");
  assert(Number.isInteger(port), `probeJson expects an integer port, received ${port}`);
  return new Promise((resolve, reject) => {
    const request = http.request({
      hostname: "127.0.0.1", port, path, method: "GET",
      headers: { authorization: `Bearer ${ctx.apiKey}` },
    }, res => {
      const chunks = [];
      res.on("data", chunk => chunks.push(chunk));
      res.on("end", () => {
        try { resolve({ status: res.statusCode, data: JSON.parse(Buffer.concat(chunks).toString() || "{}") }); }
        catch (error) { reject(error); }
      });
      res.on("error", reject);
    });
    request.setTimeout(ctx.healthTimeoutMs, () => request.destroy(new Error("health probe timeout")));
    request.on("error", reject);
    request.end();
  });
}

export function probeText(ctx, port, path) {
  assert(ctx?.apiKey, "probeText expects an API key");
  assert(Number.isInteger(port), `probeText expects an integer port, received ${port}`);
  assert(typeof path === "string", "probeText expects a path");
  return new Promise((resolve, reject) => {
    const request = http.request({
      hostname: "127.0.0.1", port, path, method: "GET",
      headers: { authorization: `Bearer ${ctx.apiKey}` },
    }, res => {
      const chunks = [];
      res.on("data", chunk => chunks.push(chunk));
      res.on("end", () => resolve({ status: res.statusCode, text: Buffer.concat(chunks).toString() }));
      res.on("error", reject);
    });
    request.setTimeout(ctx.healthTimeoutMs, () => request.destroy(new Error("metrics probe timeout")));
    request.on("error", reject);
    request.end();
  });
}

export async function upstreamModels(ctx, port) {
  assert(ctx?.apiKey, "upstreamModels expects an API key");
  assert(Number.isInteger(port), `upstreamModels expects an integer port, received ${port}`);
  const { status, data } = await probeJson(ctx, port, "/v1/models");
  if (status !== 200 || !Array.isArray(data.data)) throw new Error("invalid model list");
  return data.data;
}

export function servesModel(ctx, list, name) {
  assert(ctx?.canonical, "servesModel expects model aliases");
  assert(Array.isArray(list), `servesModel expects a model list, received ${typeof list}`);
  return list.some(model => model.id === name || ctx.canonical[model.id] === name);
}

async function modelListStatus(ctx, name) {
  assert(ctx?.models[name], "modelListStatus expects a known model");
  assert(typeof name === "string", "modelListStatus expects a model name");
  try {
    const list = await upstreamModels(ctx, ctx.models[name].port);
    return servesModel(ctx, list, name) ? "ready" : "loading";
  } catch {
    return "down";
  }
}

async function healthResponse(ctx, model) {
  assert(ctx?.apiKey, "healthResponse expects an API key");
  assert(model && Number.isInteger(model.port), `healthResponse expects an integer model port, received ${model?.port}`);
  try {
    return await probeJson(ctx, model.port, "/health");
  } catch {
    return null;
  }
}

async function healthFallback(ctx, model, name, response) {
  assert(ctx?.models[name], "healthFallback expects a known model");
  assert(response && Number.isInteger(response.status), `healthFallback expects an integer response status, received ${response?.status}`);
  if (response.status === 404) {
    const health = await healthResponse(ctx, model);
    if (!health) return "down";
    if (health.status === 404) return modelListStatus(ctx, name);
    if (health.status === 503) return "loading";
    if (health.status !== 200 || health.data?.status !== "ok") return "down";
  }
  return modelListStatus(ctx, name);
}

async function readyLoading(ctx, model) {
  assert(ctx?.apiKey, "readyLoading expects an API key");
  assert(model && Number.isInteger(model.port), `readyLoading expects an integer model port, received ${model?.port}`);
  const health = await healthResponse(ctx, model);
  if (!health) return "down";
  if (health.status === 503 && health.data?.status === "engine_exit_overdue") return "down";
  if (health.status >= 500 && health.status !== 503) return "down";
  return "loading";
}

async function classifyReady(ctx, model, name, response) {
  assert(ctx?.models[name], "classifyReady expects a known model");
  assert(response && Number.isInteger(response.status), `classifyReady expects an integer response status, received ${response?.status}`);
  if (response.status === 404) return healthFallback(ctx, model, name, response);
  if (response.status === 503) return readyLoading(ctx, model);
  if (response.status !== 200 || response.data?.status !== "ready") return "down";
  return modelListStatus(ctx, name);
}

export async function probeModel(ctx, name) {
  assert(ctx?.models[name], "probeModel expects a known model");
  assert(typeof name === "string", "probeModel expects a model name");
  const model = ctx.models[name];
  let response;
  try {
    response = await probeJson(ctx, model.port, "/ready");
  } catch {
    return "down";
  }
  return classifyReady(ctx, model, name, response);
}

async function fetchModel(ctx, name) {
  assert(ctx?.models[name], "fetchModel expects a known model");
  assert(typeof name === "string", "fetchModel expects a model name");
  try {
    return { name, list: await upstreamModels(ctx, ctx.models[name].port), ok: true };
  } catch {
    return { name, list: [], ok: false };
  }
}

export async function listModels(ctx, res) {
  assert(ctx?.models, "listModels expects router state");
  assert(typeof res?.writeHead === "function", "listModels expects a response writer");
  const results = await Promise.all(ctx.modelNames.map(name => fetchModel(ctx, name)));
  const unavailable = results.filter(result => !result.ok).map(result => result.name);
  send(res, 200, {
    object: "list",
    data: results.flatMap(result => result.list),
    healthy: unavailable.length === 0,
    unavailable,
  });
}
