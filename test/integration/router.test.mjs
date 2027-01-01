import { test, before, after } from "node:test";
import assert from "node:assert";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { freePort } from "../helpers/net.mjs";
import { closeStub, makeStub } from "../helpers/stub.mjs";
import { wait } from "../helpers/wait.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROUTER = path.join(HERE, "..", "..", "src", "router.mjs");
const KEY = "testkey";

let routerProc;
let routerPort;
let qwenStub;
let m5Stub;

before(async () => {
  qwenStub = await makeStub("qwen4-35b");
  m5Stub = await makeStub("m5-nano-q4");
  routerPort = await freePort();
  routerProc = spawn(process.execPath, [ROUTER], {
    env: {
      ...process.env,
      PORT: String(routerPort),
      QWEN_PORT: String(qwenStub.port),
      M5_PORT: String(m5Stub.port),
      SPLASH_API_KEY: KEY,
      HEARTBEAT: "0",
      RECOVERY_WAIT_MS: "100",
    },
    stdio: "ignore",
  });
  for (let i = 0; i < 50; i++) {
    try {
      const response = await fetch(`http://127.0.0.1:${routerPort}/admin/state`, {
        headers: { authorization: `Bearer ${KEY}` },
      });
      if (response.ok) break;
    } catch (error) {
      console.debug(`router readiness probe failed: ${error.message}`);
    }
    await wait(100);
  }
});

after(async () => {
  try { routerProc.kill("SIGKILL"); }
  catch (error) { console.error(`router cleanup failed: ${error.message}`); }
  await closeStub(qwenStub);
  await closeStub(m5Stub);
});

const auth = { authorization: `Bearer ${KEY}` };
const url = p => `http://127.0.0.1:${routerPort}${p}`;
const post = (p, body, headers = {}) => fetch(url(p), {
  method: "POST",
  headers: { ...auth, "content-type": "application/json", ...headers },
  body: typeof body === "string" ? body : JSON.stringify(body),
});

test("rejects missing auth", async () => {
  const response = await fetch(url("/v1/models"));
  assert.equal(response.status, 401);
});

test("rejects bad auth", async () => {
  const response = await fetch(url("/v1/models"), { headers: { authorization: "Bearer wrong" } });
  assert.equal(response.status, 401);
});

test("aggregates both model lists", async () => {
  const response = await fetch(url("/v1/models"), { headers: auth });
  assert.equal(response.status, 200);
  const body = await response.json();
  const ids = body.data.map(model => model.id);
  assert.ok(ids.includes("qwen4-35b"), `qwen4-35b missing from ${ids}`);
  assert.ok(ids.includes("m5-nano-q4"), `m5-nano-q4 missing from ${ids}`);
});

test("routes completion to the right backend", async () => {
  const response = await post("/v1/chat/completions", {
    model: "qwen4-35b", messages: [{ role: "user", content: "hi" }],
  });
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.choices[0].message.content, "OK from qwen4-35b-stub");
});

test("canonicalizes the mlx alias to qwen4-35b", async () => {
  const response = await post("/v1/chat/completions", {
    model: "mlx-community/Qwen4-35B-A3B-4bit", messages: [],
  });
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.model, "qwen4-35b");
});

test("passes streaming through", async () => {
  const response = await post("/v1/chat/completions", {
    model: "m5-nano-q4", messages: [], stream: true,
  });
  assert.equal(response.status, 200);
  const text = await response.text();
  assert.ok(text.includes("data:"), "no SSE chunk found");
  assert.ok(text.includes("[DONE]"), "no [DONE] terminator");
});

test("rejects unknown model", async () => {
  const response = await post("/v1/chat/completions", { model: "nope", messages: [] });
  assert.equal(response.status, 400);
});

test("rejects malformed JSON", async () => {
  const response = await post("/v1/chat/completions", "{{{not json");
  assert.equal(response.status, 400);
});

test("rejects non-POST on the chat endpoint", async () => {
  const response = await fetch(url("/v1/chat/completions"), { headers: auth });
  assert.equal(response.status, 405);
});

test("admin state shape", async () => {
  const response = await fetch(url("/admin/state"), { headers: auth });
  assert.equal(response.status, 200);
  const body = await response.json();
  for (const model of ["qwen4-35b", "m5-nano-q4"]) {
    assert.equal(typeof body[model].state, "string", `${model}.state`);
    assert.equal(typeof body[model].active, "number", `${model}.active`);
    assert.equal(typeof body[model].queued, "number", `${model}.queued`);
  }
});

test("admin restart requires simulate:true", async () => {
  const response = await post("/admin/restart", { model: "qwen4-35b" });
  assert.equal(response.status, 400);
});

test("aggregate models reports partial availability", async () => {
  m5Stub.state.modelsDown = true;
  const response = await fetch(url("/v1/models"), { headers: auth });
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.healthy, false);
  assert.deepEqual(body.unavailable, ["m5-nano-q4"]);
  assert.equal(body.data.some(model => model.id === "qwen4-35b"), true);
  m5Stub.state.modelsDown = false;
});

test("returns 502 when the backend is down", async () => {
  await closeStub(qwenStub);
  await wait(200);
  const response = await post("/v1/chat/completions", { model: "qwen4-35b", messages: [] });
  assert.equal(response.status, 502);
  const body = await response.json();
  assert.match(body.error, /upstream unavailable/);
});
