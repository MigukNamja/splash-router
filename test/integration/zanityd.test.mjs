import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { makeHarness } from "../helpers/zanityd-harness.mjs";
import { waitFor } from "../helpers/wait.mjs";

const execFileAsync = promisify(execFile);

test("start uses the PWD repository and a persistent store", async () => {
  const h = makeHarness();
  try {
    const started = h.run("start", h.otherRepo);
    assert.equal(started.status, 0, started.stderr);
    await waitFor(() => fs.existsSync(h.log), 5000, "the stub Zanity process did not start");
    const status = h.run("status", h.otherRepo);
    assert.ok(status.status === 0 && /state: running/.test(status.stdout), status.stderr);
    const log = fs.readFileSync(h.log, "utf8");
    assert.match(log, /cwd=.*repo-two/);
    assert.match(log, new RegExp(`store=${h.store.replaceAll("\\", "\\\\")}`));
    assert.match(log, /args=check \. --infer --plain/);
    const plists = fs.readdirSync(h.launchAgents);
    assert.equal(plists.length, 1);
    const plist = fs.readFileSync(`${h.launchAgents}/${plists[0]}`, "utf8");
    assert.match(plist, /<key>WorkingDirectory<\/key>/);
    assert.match(plist, /repo-two &amp; &lt;two&gt;/);
    if (process.platform === "darwin") {
      await execFileAsync("plutil", ["-lint", `${h.launchAgents}/${plists[0]}`]);
    }
    assert.match(plist, /<key>KeepAlive<\/key>\s*<false\/>/);
    assert.match(plist, /<key>RunAtLoad<\/key>\s*<false\/>/);
  } finally {
    h.cleanup();
  }
});

test("pause and resume preserve the running process", async () => {
  const h = makeHarness();
  try {
    assert.equal(h.run("start").status, 0);
    await waitFor(() => fs.existsSync(h.log), 5000, "the stub Zanity process did not start");
    const before = h.run("status");
    assert.equal(before.status, 0, before.stderr);
    const pid = before.stdout.match(/^pid: (\d+)$/m)?.[1];
    assert.ok(pid);
    const paused = h.run("pause");
    assert.equal(paused.status, 0, paused.stderr);
    const pausedStatus = h.run("status");
    assert.ok(pausedStatus.status === 0
      && new RegExp(`state: paused[\\s\\S]*^pid: ${pid}$`, "m").test(pausedStatus.stdout), pausedStatus.stderr);
    const resumed = h.run("resume");
    assert.equal(resumed.status, 0, resumed.stderr);
    const resumedStatus = h.run("status");
    assert.ok(resumedStatus.status === 0
      && new RegExp(`state: running[\\s\\S]*^pid: ${pid}$`, "m").test(resumedStatus.stdout), resumedStatus.stderr);
  } finally {
    h.cleanup();
  }
});

test("restart and stop terminate a paused job", async () => {
  const h = makeHarness();
  try {
    assert.equal(h.run("start").status, 0);
    await waitFor(() => fs.existsSync(h.log), 5000, "the stub Zanity process did not start");
    const first = h.run("status");
    const firstPid = first.stdout.match(/^pid: (\d+)$/m)?.[1];
    assert.ok(firstPid);
    assert.equal(h.run("pause").status, 0);
    const restarted = h.run("restart");
    assert.equal(restarted.status, 0, restarted.stderr);
    await waitFor(() => {
      const status = h.run("status");
      const pid = status.stdout.match(/^pid: (\d+)$/m)?.[1];
      return status.status === 0 && pid && pid !== firstPid;
    }, 5000, "restart did not replace the paused process");
    assert.equal(h.run("pause").status, 0);
    const stopped = h.run("stop");
    assert.equal(stopped.status, 0, stopped.stderr);
    const down = h.run("status");
    assert.equal(down.status, 1, down.stderr);
    assert.match(down.stdout, /state: down/);
  } finally {
    h.cleanup();
  }
});

test("restart and stop preserve the store and allow a later start", async () => {
  const h = makeHarness();
  try {
    fs.writeFileSync(h.store, "sentinel: keep this store\n");
    assert.equal(h.run("start").status, 0);
    await waitFor(() => fs.existsSync(h.log), 5000, "the first stub Zanity process did not start");
    const first = h.run("status");
    const firstPid = first.stdout.match(/^pid: (\d+)$/m)?.[1];
    assert.ok(firstPid);
    const restarted = h.run("restart");
    assert.equal(restarted.status, 0, restarted.stderr);
    await waitFor(() => {
      const status = h.run("status");
      const pid = status.stdout.match(/^pid: (\d+)$/m)?.[1];
      return status.status === 0 && pid && pid !== firstPid;
    }, 5000, "restart did not replace the process");
    assert.equal(fs.readFileSync(h.store, "utf8"), "sentinel: keep this store\n");
    const stopped = h.run("stop");
    assert.equal(stopped.status, 0, stopped.stderr);
    const down = h.run("status");
    assert.equal(down.status, 1, down.stderr);
    assert.match(down.stdout, /state: down/);
    assert.equal(fs.readFileSync(h.store, "utf8"), "sentinel: keep this store\n");
    const startedAgain = h.run("start");
    assert.equal(startedAgain.status, 0, startedAgain.stderr);
    await waitFor(() => fs.existsSync(h.log), 5000, "the restarted stub did not start");
    assert.equal(fs.readFileSync(h.store, "utf8"), "sentinel: keep this store\n");
  } finally {
    h.cleanup();
  }
});

test("start resumes a completed one-shot without replacing the job", async () => {
  const h = makeHarness();
  try {
    h.env.ZANITYD_TEST_EXIT = "1";
    fs.writeFileSync(h.store, "sentinel: completed cache\n");
    assert.equal(h.run("start").status, 0);
    const invocations = () => fs.existsSync(h.log)
      ? fs.readFileSync(h.log, "utf8").split("cwd=").length - 1 : 0;
    await waitFor(() => invocations() === 1, 5000, "the first one-shot did not finish");
    await waitFor(() => h.run("status").stdout.includes("state: loaded-stopped"), 5000,
      "the completed job did not become loaded-stopped");
    const resumed = h.run("start");
    assert.equal(resumed.status, 0, resumed.stderr);
    await waitFor(() => invocations() === 2, 5000, "the completed job was not restarted");
    assert.equal(fs.readdirSync(h.launchAgents).length, 1);
    assert.equal(fs.readFileSync(h.store, "utf8"), "sentinel: completed cache\n");
  } finally {
    h.cleanup();
  }
});

test("two PWD repositories have independent jobs and duplicate start is refused", async () => {
  const h = makeHarness();
  try {
    const storeA = path.join(h.temp, "store-a.db");
    const storeB = path.join(h.temp, "store-b.db");
    h.env.ZANITYD_STORE = storeA;
    assert.equal(h.run("start", h.repo).status, 0);
    h.env.ZANITYD_STORE = storeB;
    assert.equal(h.run("start", h.otherRepo).status, 0);
    await waitFor(() => {
      if (!fs.existsSync(h.log)) return false;
      const log = fs.readFileSync(h.log, "utf8");
      return log.includes("repo-one") && log.includes("repo-two");
    }, 5000, "both repository processes did not start");
    h.env.ZANITYD_STORE = storeA;
    const statusA = h.run("status", h.repo);
    assert.ok(statusA.status === 0
      && new RegExp(`state: running[\\s\\S]*store: ${storeA}`).test(statusA.stdout), statusA.stderr);
    const duplicate = h.run("start", h.repo);
    assert.ok(duplicate.status !== 0 && /already running/.test(duplicate.stderr));
    assert.equal(h.run("pause", h.repo).status, 0);
    const duplicatePaused = h.run("start", h.repo);
    assert.ok(duplicatePaused.status !== 0 && /already running/.test(duplicatePaused.stderr));
    h.env.ZANITYD_STORE = storeB;
    const statusB = h.run("status", h.otherRepo);
    assert.ok(statusB.status === 0
      && new RegExp(`state: running[\\s\\S]*store: ${storeB}`).test(statusB.stdout), statusB.stderr);
    assert.notEqual(statusA.stdout.match(/^label: (.*)$/m)?.[1],
      statusB.stdout.match(/^label: (.*)$/m)?.[1]);
    assert.equal(fs.readdirSync(h.launchAgents).length, 2);
  } finally {
    h.cleanup();
  }
});

test("status reports the PWD repository as down without creating a store", () => {
  const h = makeHarness();
  try {
    const result = h.run("status");
    assert.equal(result.status, 1, result.stderr);
    assert.match(result.stdout, /repo: .*repo-one/);
    assert.match(result.stdout, /state: down/);
    assert.equal(fs.existsSync(h.store), false);
  } finally {
    h.cleanup();
  }
});
