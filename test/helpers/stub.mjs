import http from "node:http";
import { readBodyText, sendJson } from "./http.mjs";

function handleStubRequest(req, res, model, state) {
  const url = new URL(req.url, "http://localhost");
  if (url.pathname === "/v1/models") {
    if (state.modelsDown) return sendJson(res, 503, { error: { code: "engine_recovering" } });
    return sendJson(res, 200, { object: "list", data: [{ id: model }] });
  }
  if (url.pathname === "/v1/chat/completions" && req.method === "POST") {
    readBodyText(req).then(text => {
      const body = JSON.parse(text);
      if (body.stream) {
        res.writeHead(200, { "content-type": "text/event-stream" });
        res.write(`data: ${JSON.stringify({ model, choices: [{ delta: { content: "OK" } }] })}\n\n`);
        res.write("data: [DONE]\n\n");
        return res.end();
      }
      sendJson(res, 200, { model, choices: [{ message: { content: `OK from ${model}-stub` } }] });
    });
    return;
  }
  sendJson(res, 404, {});
}

export const makeStub = model => new Promise(resolve => {
  const state = { modelsDown: false };
  const server = http.createServer((req, res) => handleStubRequest(req, res, model, state));
  server.listen(0, "127.0.0.1", () => resolve({ server, port: server.address().port, closed: false, state }));
});

export const closeStub = stub => new Promise(resolve => {
  if (stub.closed) return resolve();
  stub.closed = true;
  stub.server.close(() => resolve());
});
