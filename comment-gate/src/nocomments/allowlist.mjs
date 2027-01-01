import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { normText } from "./spans.mjs";

const ALLOWLIST = [];

const ALLOWLIST_BY_FILE = new Map();
for (const r of ALLOWLIST) {
  if (!ALLOWLIST_BY_FILE.has(r.file)) ALLOWLIST_BY_FILE.set(r.file, []);
  ALLOWLIST_BY_FILE.get(r.file).push(r);
}

function hashLinesOf(content, lines) {
  assert(typeof content === "string", `the header rule hashed ${typeof content}, not the file text`);
  assert(Number.isInteger(lines) && lines > 0, `the header rule pinned ${lines} line(s), which is not a positive line count`);
  const digest = createHash("sha256").update(content.split("\n").slice(0, lines).join("\n"), "utf8").digest("hex");
  assert(/^[0-9a-f]{64}$/.test(digest), `the header hashed to ${digest}, which is not sha256 hex`);
  return digest;
}

export function spanAllowlisted(file, content, span) {
  assert(typeof file === "string" && file !== "", `the allowlist was consulted for ${JSON.stringify(file)}`);
  assert(typeof content === "string", `the allowlist received ${typeof content} instead of file text`);
  assert(Number.isInteger(span.start) && Number.isInteger(span.end) && span.end >= span.start, `the span [${span.start}, ${span.end}) is not ordered`);
  const rules = ALLOWLIST_BY_FILE.get(file);
  if (!rules) return false;
  const full = normText(content.slice(span.start, span.end));
  return rules.some((r) => {
    if (r.kind === "text") return full === r.text;
    return span.line <= r.lines && hashLinesOf(content, r.lines) === r.sha256;
  });
}

export function allowlistFilter(findings, contentByFile) {
  assert(Array.isArray(findings), `the veto was asked over ${typeof findings}, not a list`);
  assert(contentByFile instanceof Map, `the veto received ${typeof contentByFile}, not a content map`);
  return findings.filter((f) => {
    const rules = ALLOWLIST_BY_FILE.get(f.file);
    if (!rules) return true;
    const content = contentByFile.get(f.file);
    if (content === undefined) return true;
    return !rules.some((r) => {
      if (r.kind === "text") return f.normLen === r.text.length && f.text === (r.text.length <= 80 ? r.text : `${r.text.slice(0, 79)}…`);
      return f.line <= r.lines && hashLinesOf(content, r.lines) === r.sha256;
    });
  });
}
