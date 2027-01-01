import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { makeEngine } from "../helpers/recovery-engine.mjs";
import { freePort } from "../helpers/net.mjs";
import { wait } from "../helpers/wait.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROUTER = path.join(HERE, "..", "..", "src", "router.mjs");
const KEY = "testkey";
let engine;
let routerProc;
let routerPort;
let temp;

beforeEach(async () => {
  engine = await makeEngine();
  temp = fs.mkdtempSync(path.join(os.tmpdir(), "splash-restart-test-"));
  const launchctl = path.join(temp, "launchctl");
  fs.writeFileSync(launchctl, "#!/bin/bash\nprintf kicked > \"$SPLASH_TEST_KICKSTART_MARKER\"\n");
  fs.chmodSync(launchctl, 0o755);
  routerPort = await freePort();
  routerProc = spawn(process.execPath, [ROUTER], {
    env: {
      ...process.env,
      PORT: String(routerPort), QWEN_PORT: String(engine.port), M5_PORT: String(engine.port),
      SPLASH_API_KEY: KEY, LOOP_DETECT: "0", HEARTBEAT: "1", SPLASH_LAUNCHCTL: launchctl,
      SPLASH_TEST_KICKSTART_MARKER: path.join(temp, "kickstart"), HEARTBEAT_MS: "50", LOOP_SWEEP_MS: "50",
      RECOVERY_KICKSTART_DELAY_MS: "100", HEALTH_TIMEOUT_MS: "100", RECOVERY_WAIT_MS: "2000",
      RESTART_FIRST_POLL_MS: "50", RESTART_POLL_MS: "50", RESTART_TIMEOUT_MS: "2000",
    },
    stdio: "ignore",
  });
  for (let i = 0; i < 50; i++) {
    try {
      const response = await fetch(`http://127.0.0.1:${routerPort}/admin/state`, {
        headers: { authorization: `Bearer ${KEY}` },
      });
      if (response.ok) return;
    } catch (error) {
      console.debug(`router readiness probe failed: ${error.message}`);
    }
    await wait(100);
  }
  throw new Error("router did not start");
});

afterEach(async () => {
  if (routerProc) routerProc.kill("SIGKILL");
  if (engine) await new Promise(resolve => engine.server.close(resolve));
  if (temp) fs.rmSync(temp, { recursive: true, force: true });
});

const post = (route, body) => fetch(`http://127.0.0.1:${routerPort}${route}`, {
  method: "POST",
  headers: { authorization: `Bearer ${KEY}`, "content-type": "application/json" },
  body: JSON.stringify(body),
});
const completion = () => post("/v1/chat/completions", { model: "qwen4-35b", messages: [] });

test("passes through a non-recovery upstream 503", async () => {
  engine.state.chatError = "frontend_overloaded";
  const response = await completion();
  assert.equal(response.status, 503);
  assert.equal((await response.json()).error.code, "frontend_overloaded");
  assert.equal(fs.existsSync(path.join(temp, "kickstart")), false);
  engine.state.chatError = null;
});

test("heartbeat treats an overdue engine as down", async () => {
  engine.state.overdue = true;
  const responsePromise = completion();
  const marker = path.join(temp, "kickstart");
  for (let i = 0; i < 40 && !fs.existsSync(marker); i++) await wait(50);
  assert.equal(fs.existsSync(marker), true);
  engine.state.overdue = false;
  const response = await responsePromise;
  assert.equal(response.status, 200);
});

test("heartbeat kickstarts a down engine and retries queued requests", async () => {
  engine.state.down = true;
  const responsePromise = completion();
  const marker = path.join(temp, "kickstart");
  for (let i = 0; i < 40 && !fs.existsSync(marker); i++) await wait(50);
  assert.equal(fs.existsSync(marker), true, "heartbeat should request a kickstart after the grace period");
  engine.state.down = false;
  engine.state.modelsReady = true;
  engine.state.chatReady = true;
  const response = await responsePromise;
  assert.equal(response.status, 200, "the queued request must retry after heartbeat recovery");
  assert.equal((await response.json()).choices[0].message.content, "OK");
});

test("waits for completions to be ready, not just the model list", async () => {
  engine.state.modelsReady = false;
  engine.state.chatReady = false;
  const restart = await post("/admin/restart", { model: "qwen4-35b", real: true });
  assert.equal(restart.status, 202);
  const responsePromise = completion();
  await wait(100);
  engine.state.modelsReady = true;
  engine.state.destroyChat = true;
  await wait(400);
  engine.state.chatReady = true;
  engine.state.destroyChat = false;
  const response = await responsePromise;
  assert.equal(response.status, 200, "a short restart must not return an upstream error");
  assert.equal((await response.json()).choices[0].message.content, "OK");
});

test("requeues an upstream failure when no restart was requested", async () => {
  engine.state.modelsReady = false;
  engine.state.chatReady = false;
  engine.state.destroyChat = true;
  const responsePromise = completion();
  await wait(300);
  engine.state.modelsReady = true;
  engine.state.chatReady = true;
  engine.state.destroyChat = false;
  const response = await responsePromise;
  assert.equal(response.status, 200, "an external short outage must be retried");
  assert.equal((await response.json()).choices[0].message.content, "OK");
});
