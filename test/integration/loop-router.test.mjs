import { test, before, after, describe } from "node:test";
import assert from "node:assert";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { freePort } from "../helpers/net.mjs";
import { loopDefaults, makeLoopStub } from "../helpers/loop-stub.mjs";
import { wait, waitFor } from "../helpers/wait.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROUTER = path.join(HERE, "..", "..", "src", "router.mjs");
const KEY = "testkey";
const auth = { authorization: `Bearer ${KEY}` };

let routerProc;
let routerPort;
let loopStub;
let callsFile;

const localUrl = p => `http://127.0.0.1:${routerPort}${p}`;
const localPost = (p, body) => fetch(localUrl(p), {
  method: "POST",
  headers: { ...auth, "content-type": "application/json" },
  body: JSON.stringify(body),
});
const localState = async () => (await fetch(localUrl("/admin/state"), { headers: auth })).json();
const readCalls = () => {
  try { return fs.readFileSync(callsFile, "utf8"); } catch { return ""; }
};
const reset = () => {
  Object.assign(loopStub.config, loopDefaults);
  fs.writeFileSync(callsFile, "");
};

async function start() {
  loopStub = await makeLoopStub("qwen4-35b");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "splash-loop-test-"));
  callsFile = path.join(dir, "launchctl-calls.log");
  const stub = path.join(dir, "launchctl");
  fs.writeFileSync(stub, `#!/bin/bash\necho "$@" >> "${callsFile}"\nexit 0\n`);
  fs.chmodSync(stub, 0o755);
  routerPort = await freePort();
  routerProc = spawn(process.execPath, [ROUTER], {
    env: {
      ...process.env,
      PORT: String(routerPort),
      QWEN_PORT: String(loopStub.port),
      M5_PORT: String(loopStub.port),
      SPLASH_API_KEY: KEY,
      HEARTBEAT: "0",
      LOOP_STUCK_MS: "500",
      LOOP_SWEEP_MS: "250",
      RESTART_COOLDOWN_MS: "1",
      RESTART_FIRST_POLL_MS: "100",
      RESTART_POLL_MS: "100",
      SPLASH_LAUNCHCTL: stub,
    },
    stdio: "ignore",
  });
  await waitFor(async () => {
    try { return (await fetch(localUrl("/admin/state"), { headers: auth })).ok; }
    catch (error) {
      console.debug(`loop router readiness probe failed: ${error.message}`);
      return false;
    }
  }, 5000, "loop-test router");
}

async function stop() {
  try { routerProc.kill("SIGKILL"); }
  catch (error) { console.error(`loop router cleanup failed: ${error.message}`); }
  if (loopStub) await new Promise(resolve => loopStub.server.close(resolve));
}

async function shortLoop() {
  reset();
  loopStub.config.chunks = 5;
  const response = await localPost("/v1/chat/completions", { model: "qwen4-35b", messages: [], stream: true });
  assert.equal(response.status, 200);
  const text = await response.text();
  assert.ok(text.includes("[DONE]"), "short loop should stream to completion");
  await wait(700);
  assert.equal(readCalls(), "", "launchctl must not have been called");
  const state = await localState();
  assert.equal(state["qwen4-35b"].state, "ready");
  assert.equal(state["qwen4-35b"].lastAutoRestart, null);
}

async function autoRestart() {
  reset();
  loopStub.config.chunks = 100;
  const response = await localPost("/v1/chat/completions", { model: "qwen4-35b", messages: [], stream: true });
  assert.equal(response.status, 200);
  const calls = await waitFor(() => readCalls(), 8000, "a launchctl kickstart call");
  assert.match(calls, /kickstart -k/);
  assert.match(calls, new RegExp(`gui/${process.getuid()}/com\\.splash\\.qwen4-35b`));
  const text = await response.text().catch(() => "");
  assert.ok(!text.includes("[DONE]"), "the looping stream must be cut off, not completed");
  const state = await waitFor(async () => {
    const body = await localState();
    return body["qwen4-35b"].state === "ready" && body["qwen4-35b"].lastAutoRestart ? body : null;
  }, 8000, "the router to return to ready after the restart");
  assert.ok(state["qwen4-35b"].lastAutoRestart > 0);
}

async function variedReasoning() {
  reset();
  Object.assign(loopStub.config, {
    chunks: 200,
    reasoning: true,
    varyMetadata: true,
    cycle: [
      "I'll make the call.", "Emitting.", "Let me write it.", "Go.", "Now.",
      "Executing.", "Here.", "Let me emit the tool call.", "I'll run the investigation.",
    ],
  });
  const response = await localPost("/v1/chat/completions", { model: "qwen4-35b", messages: [], stream: true });
  assert.equal(response.status, 200);
  const calls = await waitFor(() => readCalls(), 12000, "a restart for varied reasoning output");
  assert.match(calls, /kickstart -k/);
  assert.match(calls, new RegExp(`gui/${process.getuid()}/com\\.splash\\.qwen4-35b`));
  const text = await response.text().catch(() => "");
  assert.ok(!text.includes("[DONE]"), "the reasoning loop must be cut off");
}

describe("loop detection", () => {
  before(start);
  after(stop);
  test("does not restart when the repetition ends before the stuck threshold", async () => shortLoop());
  test("auto-restarts the model when a stream loops past the stuck threshold", async () => autoRestart());
  test("detects varied reasoning loops despite changing SSE metadata", async () => variedReasoning());
});
