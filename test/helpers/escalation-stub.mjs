import http from "node:http";
import { readBodyText, sendJson } from "./http.mjs";

export const escalationDefaults = {
  mode: "parrot", chunks: 8, intervalMs: 20, pressure: "warning", kvWithoutState: 0,
  phrases: [
    "the engine reclaims cached pages while it resumes generation from a stale prefix",
    "a stranded resume can leave the decoder repeating an internal state forever",
    "telemetry counts the resumes that land without any matching cached state",
    "pressure rises when the fixed memory pools refuse to grow any further",
    "the repetition detector only sees loops inside a single live stream",
    "cross request fingerprints reveal outputs that never diverge at all",
    "a thinking budget cancels streams that never take any external action",
    "gated restarts require engine evidence before kicking anything off",
  ],
};

function metricsText(config) {
  const level = name => (config.pressure === name ? 1 : 0);
  return [
    `splash_memory_pressure{state="normal"} ${level("normal")}`,
    `splash_memory_pressure{state="warning"} ${level("warning")}`,
    `splash_memory_pressure{state="critical"} ${level("critical")}`,
    `splash_cache_reuse_ends_total{reason="kv_without_state"} ${config.kvWithoutState}`,
    "splash_state_evictions_total 0",
  ].join("\n");
}

function sse(model, delta, sent) {
  return `data: ${JSON.stringify({ id: `chatcmpl-${sent}`, model, choices: [{ delta }] })}\n\n`;
}

function streamDeltas(res, config, model, delta) {
  let sent = 0;
  const timer = setInterval(() => {
    if (res.destroyed || res.writableEnded || sent >= config.chunks) {
      clearInterval(timer);
      if (!res.destroyed && !res.writableEnded) {
        res.write("data: [DONE]\n\n");
        res.end();
      }
      return;
    }
    res.write(sse(model, delta(sent), sent));
    sent++;
  }, config.intervalMs);
}

function handleRequest(req, res, model, config) {
  const url = new URL(req.url, "http://localhost");
  if (url.pathname === "/v1/models") return sendJson(res, 200, { object: "list", data: [{ id: model }] });
  if (url.pathname === "/metrics") {
    res.writeHead(200, { "content-type": "text/plain" });
    return res.end(metricsText(config));
  }
  if (url.pathname === "/v1/chat/completions" && req.method === "POST") {
    return readBodyText(req).then(text => {
      const body = JSON.parse(text);
      if (!body.stream) return sendJson(res, 200, { model, choices: [{ message: { content: "OK" } }] });
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.on("error", () => {});
      if (config.mode === "spiral") {
        streamDeltas(res, config, model, () => ({ reasoning_content: "weighing whether the prefix lineage could explain this turn " }));
      } else {
        streamDeltas(res, config, model, sent => ({ content: `${config.phrases[sent % config.phrases.length]} ` }));
      }
    });
  }
  return sendJson(res, 404, {});
}

export const makeEscalationStub = model => {
  const config = { ...escalationDefaults };
  const server = http.createServer((req, res) => handleRequest(req, res, model, config));
  return new Promise(resolve => {
    server.listen(0, "127.0.0.1", () => resolve({ server, port: server.address().port, config }));
  });
};