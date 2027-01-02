import { test } from "node:test";
import assert from "node:assert";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { freePort } from "./helpers/net.mjs";
import { makeEscalationStub } from "./helpers/escalation-stub.mjs";
import { wait, waitFor } from "./helpers/wait.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROUTER = path.join(HERE, "..", "src", "router.mjs");
const KEY = "testkey";
const auth = { authorization: `Bearer ${KEY}` };

function routerEnv(port, stub, bin, overrides) {
  return {
    ...process.env,
    PORT: String(port),
    QWEN_PORT: String(stub.port),
    M5_PORT: String(stub.port),
    SPLASH_API_KEY: KEY,
    HEARTBEAT: "0",
    LOOP_DETECT: "0",
    LOOP_SWEEP_MS: "250",
    LOOP_CHECK_MS: "50",
    NOPROGRESS_CHARS: "300",
    NOPROGRESS_WINDOW_MS: "60000",
    NOPROGRESS_BREACHES: "2",
    LINEAGE_MIN_WORDS: "20",
    LINEAGE_WINDOW_MS: "60000",
    LINEAGE_STRIKES: "2",
    METRICS_MS: "100",
    RESTART_COOLDOWN_MS: "1",
    RESTART_FIRST_POLL_MS: "100",
    RESTART_POLL_MS: "100",
    SPLASH_LAUNCHCTL: bin,
    ...overrides,
  };
}

async function spawnRouter(overrides = {}, stubConfig = {}) {
  const stub = await makeEscalationStub("qwen4-35b");
  Object.assign(stub.config, stubConfig);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "splash-escalation-test-"));
  const callsFile = path.join(dir, "launchctl-calls.log");
  const logFile = path.join(dir, "router.log");
  const bin = path.join(dir, "launchctl");
  fs.writeFileSync(bin, `#!/bin/bash\necho "$@" >> "${callsFile}"\nexit 0\n`);
  fs.chmodSync(bin, 0o755);
  const logFd = fs.openSync(logFile, "w");
  const port = await freePort();
  const proc = spawn(process.execPath, [ROUTER], {
    env: routerEnv(port, stub, bin, overrides),
    stdio: ["ignore", logFd, logFd],
  });
  const url = p => `http://127.0.0.1:${port}${p}`;
  const api = {
    stub,
    post: (p, body) => fetch(url(p), {
      method: "POST", headers: { ...auth, "content-type": "application/json" }, body: JSON.stringify(body),
    }),
    state: async () => (await fetch(url("/admin/state"), { headers: auth })).json(),
    calls: () => { try { return fs.readFileSync(callsFile, "utf8"); } catch { return ""; } },
    log: () => { try { return fs.readFileSync(logFile, "utf8"); } catch { return ""; } },
    kill: async () => {
      try { proc.kill("SIGKILL"); } catch (error) { console.error(`escalation router cleanup failed: ${error.message}`); }
      try { fs.closeSync(logFd); } catch (error) { console.error(`escalation test log close failed: ${error.message}`); }
      await new Promise(resolve => stub.server.close(resolve));
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
  await waitFor(async () => {
    try { return (await fetch(url("/admin/state"), { headers: auth })).ok; }
    catch { return false; }
  }, 5000, "escalation router");
  return api;
}

const completion = (api, content) => api.post("/v1/chat/completions", {
  model: "qwen4-35b", messages: [{ role: "user", content }], stream: true,
});

test("cancels a thinking-only stream past the no-progress budget", async () => {
  const api = await spawnRouter({}, { mode: "spiral", chunks: 40 });
  try {
    const response = await completion(api, "spiral one");
    assert.equal(response.status, 200);
    const text = await response.text().catch(() => "");
    assert.ok(!text.includes("[DONE]"), "the thinking-only stream must be cancelled before completion");
    assert.match(text, /stream_cancelled_no_progress/, "the cancelled stream must end with a terminal stream_cancelled_no_progress SSE error frame");
    await wait(600);
    assert.equal(api.calls(), "", "a single breach must not restart the engine");
    const state = await api.state();
    assert.equal(state["qwen4-35b"].breaches, 1);
    assert.equal(state["qwen4-35b"].state, "ready");
    assert.match(api.log(), /exceeded the no-progress budget/);
  } finally {
    await api.kill();
  }
});

test("escalates to a restart on a second breach with telemetry evidence", async () => {
  const api = await spawnRouter({}, { mode: "spiral", chunks: 40 });
  try {
    for (let i = 0; i < 3 && !api.calls(); i++) {
      const text = await (await completion(api, `spiral ${i}`)).text().catch(() => "");
      assert.ok(!text.includes("[DONE]"), "each thinking-only stream must be cancelled");
    }
    const calls = await waitFor(() => api.calls(), 8000, "an escalation kickstart after repeated breaches");
    assert.match(calls, /kickstart -k/);
    assert.match(calls, new RegExp(`gui/${process.getuid()}/com\\.splash\\.qwen4-35b`));
    assert.match(api.log(), /no-progress breaches x\d+ with engine telemetry evidence \(memory pressure warning\); force-restarting/);
  } finally {
    await api.kill();
  }
});

test("escalates to a restart on lineage strikes with telemetry evidence", async () => {
  const api = await spawnRouter();
  try {
    for (let i = 0; i < 3; i++) {
      const text = await (await completion(api, `question ${i}`)).text().catch(() => "");
      assert.ok(text.includes("[DONE]"), "parrot responses are not cancelled");
    }
    const calls = await waitFor(() => api.calls(), 8000, "an escalation kickstart after lineage strikes");
    assert.match(calls, /kickstart -k/);
    assert.match(api.log(), /near-duplicate outputs x2 with engine telemetry evidence/);
  } finally {
    await api.kill();
  }
});

test("escalates to a restart on a recent kv_without_state increase", async () => {
  const api = await spawnRouter({}, { pressure: "normal", kvWithoutState: 5 });
  try {
    for (let i = 0; i < 3; i++) {
      const text = await (await completion(api, `question ${i}`)).text().catch(() => "");
      assert.ok(text.includes("[DONE]"), "parrot responses are not cancelled");
    }
    const calls = await waitFor(() => api.calls(), 8000, "an escalation kickstart with kv_without_state evidence");
    assert.match(calls, /kickstart -k/);
    assert.match(api.log(), /near-duplicate outputs x2 with engine telemetry evidence \(kv_without_state 5/);
  } finally {
    await api.kill();
  }
});

test("holds escalation when engine telemetry shows no evidence", async () => {
  const api = await spawnRouter({}, { pressure: "normal", kvWithoutState: 0 });
  try {
    for (let i = 0; i < 3; i++) await (await completion(api, `question ${i}`)).text().catch(() => "");
    await wait(1500);
    assert.equal(api.calls(), "", "escalation without telemetry evidence must be held");
    assert.match(api.log(), /without engine telemetry evidence; held/);
  } finally {
    await api.kill();
  }
});

test("fingerprints lineage when only lineage detection is enabled", async () => {
  const api = await spawnRouter({ NOPROGRESS: "0" });
  try {
    for (let i = 0; i < 2; i++) {
      const text = await (await completion(api, `question ${i}`)).text().catch(() => "");
      assert.ok(text.includes("[DONE]"), "parrot responses complete");
    }
    await waitFor(() => /near-duplicate output across differing inputs/.test(api.log()), 5000, "a lineage strike with only lineage enabled");
  } finally {
    await api.kill();
  }
});