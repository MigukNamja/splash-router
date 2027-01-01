import assert from "node:assert/strict";
import { pushShebang } from "./spans.mjs";
import { shHeredocLine } from "./scan-sh-heredoc.mjs";
import { shAnsiCStep, shArithStep, shBacktickScan, shCodeStep, shDqStep, shParamDepthStep } from "./scan-sh-contexts.mjs";

const SH_CONTEXTS = {
  code: shCodeStep,
  dq: shDqStep,
  ansi: shAnsiCStep,
  backtick: shBacktickScan,
  param: shParamDepthStep,
  arith: shArithStep,
};

export function scanSh(text) {
  assert(typeof text === "string", `scanSh reads ${typeof text}, not the file text — the registry hands it the content it read off the entry`);
  const s = {
    text,
    n: text.length,
    line: 1,
    spans: [],
    stack: [{ type: "code", atWordStart: true, paren: 0, test: false }],
    heredocQueue: [],
    heredocActive: null,
  };
  let i = text.startsWith("#!") ? pushShebang(s, 0) : 0;
  while (i < s.n) {
    if (s.heredocActive) {
      i = shHeredocLine(s, i);
      continue;
    }
    const fr = s.stack[s.stack.length - 1];
    i = SH_CONTEXTS[fr.type](s, fr, i);
  }
  assert(s.spans.every((sp) => sp.start >= 0 && sp.end >= sp.start), `a shell span runs backwards — the context walk built it from an offset past the end of the text it scanned`);
  return s.spans;
}