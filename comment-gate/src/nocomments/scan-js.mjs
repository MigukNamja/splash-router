import assert from "node:assert/strict";
import { charKind, isLexWordChar, pushBlockComment, pushLineComment, regexAllowedAfter, tokenScan } from "./spans.mjs";
import { jsTemplate, scanJsStringBody, jsWordEnd } from "./scan-js-nested.mjs";
import { JS_BLOCKED_TAIL, JS_REGEX_KEYWORDS, jsRegex } from "./scan-js-regex.mjs";

export function scanJs(text) {
  assert(typeof text === "string", `scanJs reads ${typeof text}, not the file text — the registry hands it the content it read off the entry`);
  const spans = tokenScan(text, {}, jsToken);
  assert(spans.every((sp) => sp.start >= 0 && sp.end >= sp.start), `a JS span runs backwards — the token walk built it from an offset past the end of the text it scanned`);
  return spans;
}

function jsToken(s, i) {
  assert(typeof s.text === "string", `the token walk dispatched on ${typeof s.text}, not the file text — tokenScan builds the state around the source it scans`);
  assert(Number.isInteger(i) && i >= 0 && i < s.n, `the token walk stepped to offset ${i} of the ${s.n}-unit text — every token reads its first character inside the text`);
  const c = s.text[i];
  const kind = charKind(c);
  if (kind === "slash") return jsSlash(s, i);
  if (kind === "quote") return jsQuoted(s, i, c);
  if (kind === "tick") return jsTemplate(s, i);
  if (kind === "word") return jsWord(s, i);
  s.prevWord = "";
  s.prevSig = c;
  return i + 1;
}

function jsQuoted(s, i, quote) {
  assert(quote === "'" || quote === '"', `the string body was scanned for a ${JSON.stringify(quote)} quote — jsQuoted carries the opening quote jsToken matched, one of the two string delimiters`);
  assert(s.text[i] === quote, `the string body was scanned from offset ${i}, which reads ${JSON.stringify(s.text[i])}, not the ${JSON.stringify(quote)} that opened the string — the body walk starts at the opener`);
  const j = scanJsStringBody(s, i, quote);
  s.prevSig = quote;
  s.prevWord = "";
  return j;
}

function jsWord(s, i) {
  assert(isLexWordChar(s.text[i]), `the js walk opened a word at offset ${i}, which reads ${JSON.stringify(s.text[i])}, not a word character — jsToken routes a word here only where isLexWordChar matches`);
  assert(Number.isInteger(i) && i >= 0 && i < s.n, `the word end was read at offset ${i} of the ${s.n}-unit text — jsWordEnd walks the run from there inside the text`);
  const j = jsWordEnd(s.text, i);
  s.prevWord = s.text.slice(i, j);
  s.prevSig = "word";
  return j;
}

function jsSlash(s, i) {
  assert(s.text[i] === "/", `jsSlash was dispatched at offset ${i}, which reads ${JSON.stringify(s.text[i])}, not a slash — jsToken routes a slash here only at "/"`);
  assert(Number.isInteger(i) && i >= 0 && i < s.n, `the slash was read at offset ${i} of the ${s.n}-unit text — the token walk steps it inside the text`);
  const next = s.text[i + 1];
  if (next === "/") return pushLineComment(s, i);
  if (next === "*") return pushBlockComment(s, i);
  if (regexAllowedAfter(s.prevSig, s.prevWord, JS_REGEX_KEYWORDS, JS_BLOCKED_TAIL)) return jsRegex(s, i);
  s.prevWord = "";
  s.prevSig = "/";
  return i + 1;
}