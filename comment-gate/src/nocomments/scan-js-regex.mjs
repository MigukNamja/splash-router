import assert from "node:assert/strict";

export const JS_REGEX_KEYWORDS = new Set([
  "return", "typeof", "instanceof", "in", "of", "new", "delete", "void",
  "throw", "case", "do", "else", "yield", "await",
]);

export const JS_BLOCKED_TAIL = /[0-9)\]'"`}.]/;

export function scanJsRegexEnd(s, from) {
  assert(s.text[from] === "/", `the regex body was scanned from offset ${from}, which reads ${JSON.stringify(s.text[from])}, not the "/" that opens a regex — jsRegex and the brace walker route a body here only at the slash`);
  assert(Number.isInteger(from) && from >= 0 && from < s.n, `the regex body was scanned from offset ${from} of the ${s.n}-unit text — the body walk steps it inside the text`);
  let inClass = false;
  let i = from + 1;
  while (i < s.n && s.text[i] !== "\n") {
    if (s.text[i] === "\\") {
      i += 2;
      if (s.text[i - 1] === "\n") return -1;
      continue;
    }
    inClass = jsRegexClass(s.text[i], inClass);
    if (s.text[i] === "/" && !inClass) return jsRegexFlagsEnd(s.text, i);
    i++;
  }
  return -1;
}

function jsRegexClass(c, inClass) {
  assert(typeof c === "string" && c.length <= 1, `the regex body classified ${JSON.stringify(c)}, not one code unit — the body walk hands it the character it is standing on`);
  assert(typeof inClass === "boolean", `the regex body carried a class flag of ${typeof inClass} — the walk flips it on "[" and off "]" and carries it forward`);
  if (c === "[") return true;
  if (c === "]") return false;
  return inClass;
}

function jsRegexFlagsEnd(text, i) {
  assert(text[i] === "/", `the flags were read from offset ${i}, which reads ${JSON.stringify(text[i])}, not the closing slash — scanJsRegexEnd routes a regex here only at the slash that ends the body`);
  assert(Number.isInteger(i) && i >= 0 && i < text.length, `the flags were read from offset ${i} of the ${text.length}-unit text — the flag walk steps it inside the text`);
  let j = i + 1;
  while (j < text.length && /[a-z]/.test(text[j])) j++;
  return j;
}

export function jsRegex(s, i) {
  assert(s.text[i] === "/", `the regex was scanned from offset ${i}, which reads ${JSON.stringify(s.text[i])}, not the slash that opens a regex — jsSlash routes a body here only at a slash the heuristic allowed`);
  assert(Number.isInteger(i) && i >= 0 && i < s.n, `the regex was scanned from offset ${i} of the ${s.n}-unit text — the body walk steps it inside the text`);
  const j = scanJsRegexEnd(s, i);
  if (j < 0) {
    s.prevSig = "/";
    s.prevWord = "";
    return i + 1;
  }
  s.prevSig = "regex";
  s.prevWord = "";
  return j;
}