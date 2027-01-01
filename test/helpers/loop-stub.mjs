import http from "node:http";
import { readBodyText, sendJson } from "./http.mjs";

export const loopDefaults = {
  intervalMs: 100, chunks: 100, content: "REPEAT-ME-LONG-PATTERN-0123456789 ",
  reasoning: false, varyMetadata: false, cycle: null,
};

function loopPayload(config, model, sent) {
  const value = config.cycle ? config.cycle[sent % config.cycle.length] : config.content;
  const delta = config.reasoning ? { reasoning_content: value } : { content: value };
  return {
    id: config.varyMetadata ? `chatcmpl-${sent}` : model,
    created: config.varyMetadata ? 1798761240 + sent : 0,
    model,
    choices: [{ delta }],
  };
}

function streamLoop(res, config, model) {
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
    res.write(`data: ${JSON.stringify(loopPayload(config, model, sent))}\n\n`);
    sent++;
  }, config.intervalMs);
}

function handleLoopRequest(req, res, model, config) {
  const url = new URL(req.url, "http://localhost");
  if (url.pathname === "/v1/models") {
    return sendJson(res, 200, { object: "list", data: [{ id: model }] });
  }
  if (url.pathname === "/v1/chat/completions" && req.method === "POST") {
    readBodyText(req).then(text => {
      const body = JSON.parse(text);
      if (!body.stream) {
        return sendJson(res, 200, { model, choices: [{ message: { content: "OK" } }] });
      }
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.on("error", () => {});
      streamLoop(res, config, model);
    });
    return;
  }
  sendJson(res, 404, {});
}

export const makeLoopStub = model => {
  const config = { ...loopDefaults };
  const server = http.createServer((req, res) => handleLoopRequest(req, res, model, config));
  return new Promise(resolve => {
    server.listen(0, "127.0.0.1", () => resolve({ server, port: server.address().port, config, closed: false }));
  });
};
