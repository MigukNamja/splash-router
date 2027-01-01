import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";

const GUARD = join(import.meta.dirname, "..", "..", ".github", "scripts", "netguard.cjs");
const NON_LOOPBACK = "192.0.2.1";

function runGuarded(script) {
  assert(existsSync(GUARD), `${GUARD} is the preload under test, and a missing guard would let this suite read a pass from a child that installed nothing`);
  const out = execFileSync(process.execPath, ["--require", GUARD, "-e", script], { encoding: "utf8", timeout: 15000 });
  const parsed = JSON.parse(out);
  assert(parsed && typeof parsed === "object", `the guarded child reported ${JSON.stringify(out)}, which is not a result object, so a probe that printed nothing reads as every check passing`);
  return parsed;
}

test("the guard refuses non-loopback egress at every wrapped call site", () => {
  const script = `
    const net = require("node:net");
    const tls = require("node:tls");
    const http = require("node:http");
    const https = require("node:https");
    const dns = require("node:dns");
    const dgram = require("node:dgram");
    const refused = {};
    const attempt = (name, run) => {
      try { run(); refused[name] = "not-refused"; }
      catch (e) { refused[name] = e && e.code === "ERR_TEST_EGRESS_DENIED" ? "refused" : String(e && e.code); }
    };
    attempt("net.connect", () => net.connect(9, "${NON_LOOPBACK}"));
    attempt("tls.connect", () => tls.connect(443, "${NON_LOOPBACK}"));
    attempt("http.request", () => http.request({ host: "${NON_LOOPBACK}", port: 80 }));
    attempt("https.request", () => https.request({ host: "${NON_LOOPBACK}", port: 443 }));
    attempt("fetch", () => globalThis.fetch("http://${NON_LOOPBACK}/"));
    attempt("dns.lookup", () => dns.lookup("${NON_LOOPBACK}", () => {}));
    attempt("dgram.send", () => dgram.createSocket("udp4").send("x", 53, "${NON_LOOPBACK}"));
    attempt("dgram.connect", () => dgram.createSocket("udp4").connect(53, "${NON_LOOPBACK}"));
    process.stdout.write(JSON.stringify(refused));
  `;
  const refused = runGuarded(script);
  for (const site of ["net.connect", "tls.connect", "http.request", "https.request", "fetch", "dns.lookup", "dgram.send", "dgram.connect"]) {
    assert.equal(refused[site], "refused", `${site} answered ${JSON.stringify(refused[site])} for a non-loopback target, and a site that does not refuse at the call site lets the dial reach the network`);
  }
});

test("the wrappers forward every argument and the receiver to the original they replaced", () => {
  const script = `
    const net = require("node:net");
    const dns = require("node:dns");
    const http = require("node:http");
    const results = {};
    let pending = 3;
    let reported = false;
    const report = (obj) => { if (!reported) { reported = true; process.stdout.write(JSON.stringify(obj)); process.exit(0); } };
    const settle = () => { if (--pending === 0) report(results); };
    dns.lookup("localhost", { family: 4 }, (err, address, family) => {
      results.lookup = { ok: err === null && address === "127.0.0.1" && family === 4 };
      settle();
    });
    const socket = new net.Socket();
    socket.on("error", (e) => { results.socket = { ok: e.code === "ECONNREFUSED" }; settle(); });
    socket.connect(1, "127.0.0.1");
    const req = http.request({ host: "127.0.0.1", port: 1, method: "GET" }, () => { results.http = { ok: false }; settle(); });
    req.on("error", (e) => { results.http = { ok: e.code === "ECONNREFUSED" }; settle(); });
    req.end();
    setTimeout(() => report(Object.assign(results, { timeout: true })), 8000);
  `;
  const results = runGuarded(script);
  assert.equal(results.timeout, undefined, `the guarded child timed out before the three forwarded calls answered, so a wrapper that dropped its arguments would hang here instead of refusing`);
  assert.equal(results.lookup.ok, true, `dns.lookup did not reach the original with its options and callback — family and address came back ${JSON.stringify(results.lookup)}, and a wrapper that forwarded only the name would answer without a family`);
  assert.equal(results.socket.ok, true, `Socket.prototype.connect did not reach the original with port and host — the socket reported ${JSON.stringify(results.socket)}, and a connection that never dialled 127.0.0.1:1 reads as a wrapper that ate the arguments`);
  assert.equal(results.http.ok, true, `http.request did not reach the original with its options object — the request reported ${JSON.stringify(results.http)}, and a dial that never left for 127.0.0.1:1 reads as a wrapper that dropped the options`);
});