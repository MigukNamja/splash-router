import http from "node:http";
import { sendJson } from "./http.mjs";

function handleReady(res, state) {
  const ready = state.modelsReady && state.chatReady && !state.overdue;
  sendJson(res, ready ? 200 : 503, { status: ready ? "ready" : "unavailable" });
}

function handleHealth(res, state) {
  if (state.overdue) return sendJson(res, 503, { status: "engine_exit_overdue" });
  const ready = state.modelsReady && state.chatReady;
  sendJson(res, ready ? 200 : 503, { status: ready ? "ok" : "loading" });
}

function handleModels(res, state) {
  if (state.modelsReady) return sendJson(res, 200, { object: "list", data: [{ id: "qwen4-35b" }] });
  sendJson(res, 503, { error: "loading" });
}

function finishChat(req, res, state) {
  if (state.chatError) return sendJson(res, 503, { error: { code: state.chatError } });
  if (state.destroyChat || state.down || state.overdue) return req.socket.destroy();
  if (state.chatReady) {
    return sendJson(res, 200, { model: "qwen4-35b", choices: [{ message: { content: "OK" } }] });
  }
  sendJson(res, 503, { error: "loading" });
}

function handleChat(req, res, state) {
  req.resume();
  req.on("end", () => {
    if (state.hangChat || state.sseHang) {
      state.chatArrivals += 1;
      if (state.sseHang) {
        res.writeHead(200, { "content-type": "text/event-stream" });
        res.write(`data: ${JSON.stringify({ model: "qwen4-35b", choices: [{ delta: { content: "held" } }] })}\n\n`);
      }
      return;
    }
    finishChat(req, res, state);
  });
}

function handleEngineRequest(req, res, state) {
  if (state.down) return req.socket.destroy();
  const url = new URL(req.url, "http://localhost");
  if (url.pathname === "/ready") return handleReady(res, state);
  if (url.pathname === "/health") return handleHealth(res, state);
  if (url.pathname === "/v1/models") return handleModels(res, state);
  if (url.pathname === "/v1/chat/completions" && req.method === "POST") return handleChat(req, res, state);
  res.writeHead(404);
  res.end();
}

export const makeEngine = () => new Promise(resolve => {
  const state = { modelsReady: true, chatReady: true, destroyChat: false, down: false, overdue: false, chatError: null, hangChat: false, sseHang: false, chatArrivals: 0 };
  const server = http.createServer((req, res) => handleEngineRequest(req, res, state));
  server.listen(0, "127.0.0.1", () => resolve({ server, port: server.address().port, state }));
});
