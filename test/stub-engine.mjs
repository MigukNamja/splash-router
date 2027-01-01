import http from "node:http";

const args = process.argv.slice(2);
const getArg = (name, def) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] ? args[i + 1] : def;
};
const port = Number(getArg("port", 0));
const model = getArg("model", "stub-model");
const servedName = getArg("served-name", model);
const readyDelay = Number(getArg("ready-delay", 0));
const marker = getArg("marker", `stub-${model}`);
const start = performance.now();
const ready = () => performance.now() - start >= readyDelay * 1000;

const server = http.createServer((req, res) => {
  const url = new URL(req.url, "http://localhost");
  if (!ready()) {
    res.writeHead(503, { "content-type": "application/json" });
    return res.end(JSON.stringify({ error: "loading" }));
  }
  if (url.pathname === "/v1/models") {
    res.writeHead(200, { "content-type": "application/json" });
    return res.end(JSON.stringify({ object: "list", data: [{ id: servedName }] }));
  }
  if (url.pathname === "/v1/chat/completions" && req.method === "POST") {
    const chunks = [];
    req.on("data", c => chunks.push(c));
    req.on("end", () => {
      let body = {};
      try { body = JSON.parse(Buffer.concat(chunks).toString() || "{}"); }
      catch (error) { console.error(`stub engine received invalid JSON: ${error.message}`); }
      if (body.stream) {
        res.writeHead(200, { "content-type": "text/event-stream" });
        res.write(`data: ${JSON.stringify({ model: servedName, choices: [{ delta: { content: "OK" } }] })}\n\n`);
        res.write("data: [DONE]\n\n");
        return res.end();
      }
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ model: servedName, choices: [{ message: { content: `OK from ${marker}` } }] }));
    });
    return;
  }
  res.writeHead(404, { "content-type": "application/json" });
  res.end(JSON.stringify({ error: "not found" }));
});

server.listen(port, "127.0.0.1", () => {
  console.log(`stub-engine ${model} listening on ${server.address().port}`);
});