import assert from "node:assert/strict";
import { pushLineComment, wordStartComment } from "./spans.mjs";
import { isShMetachar, isShSpace, isShSpecial } from "./scan-sh-chars.mjs";
import { armShHeredoc, armShHeredocToken, isShHeredocStart } from "./scan-sh-heredoc.mjs";

export function shCodeStep(s, fr, i) {
  assert(s.stack[s.stack.length - 1] === fr, `the code step ran for frame ${JSON.stringify(fr.type)}, which is no longer the top of the stack — scanSh dispatches the top frame's step with the frame it read`);
  assert(Number.isInteger(i) && i >= 0 && i < s.n, `the code step read at offset ${i} of the ${s.n}-unit text — the context walk steps it inside the text`);
  const c = s.text[i];
  if (c === "\n") return shCodeNewline(s, fr, i);
  if (isShSpace(c)) {
    fr.atWordStart = true;
    return i + 1;
  }
  const bracket = shTestBracket(s, fr, i);
  if (bracket !== null) return bracket;
  if (isShSpecial(c)) return shSpecial(s, fr, i);
  fr.atWordStart = false;
  return i + 1;
}

function shTestBracket(s, fr, i) {
  assert(typeof fr.test === "boolean", `the frame carried ${JSON.stringify(fr.test)} for its test flag, not a boolean — shHash reads it to decide whether a "#" can start a comment, and an unset flag would read as "not a test"`);
  assert(Number.isInteger(i) && i >= 0 && i < s.n, `the bracket was tested at offset ${i} of the ${s.n}-unit text — the code context steps it inside the text`);
  const two = s.text.slice(i, i + 2);
  if (two === "[[") {
    fr.test = true;
    fr.atWordStart = false;
    return i + 2;
  }
  if (two === "]]" && fr.test) {
    fr.test = false;
    fr.atWordStart = true;
    return i + 2;
  }
  return null;
}

function shCodeNewline(s, fr, i) {
  assert(Number.isInteger(i) && i >= 0 && i < s.n, `the newline was stepped at offset ${i} of the ${s.n}-unit text — the code context steps it inside the text`);
  assert(s.text[i] === "\n", `the newline handler read ${JSON.stringify(s.text[i])}, not a newline — shCodeStep routes a newline here only at the character that ends a shell line`);
  s.line++;
  fr.atWordStart = true;
  armShHeredoc(s);
  return i + 1;
}

function shSpecial(s, fr, i) {
  assert(isShSpecial(s.text[i]), `shSpecial was dispatched at offset ${i}, which reads ${JSON.stringify(s.text[i])}, not a special character — shCodeStep routes only isShSpecial characters here`);
  assert(Number.isInteger(i) && i >= 0 && i < s.n, `the special was read at offset ${i} of the ${s.n}-unit text — the code context steps it inside the text`);
  const c = s.text[i];
  if (c === "<") return shLessThan(s, fr, i);
  if (c === "#") return shHash(s, fr, i);
  if (c === "'") return shSingleQuote(s, fr, i);
  if (c === '"') return shDoubleQuote(s, fr, i);
  if (c === "$") return shDollar(s, fr, i);
  if (c === "\\") return shBackslash(s, fr, i);
  if (c === "`") return shBacktickOpen(s, fr, i);
  return shMetachar(s, fr, i);
}

function shLessThan(s, fr, i) {
  assert(s.text[i] === "<", `shLessThan was dispatched at offset ${i}, which reads ${JSON.stringify(s.text[i])}, not a "<" — shSpecial routes a "<" here only at the character that opens a redirect or a heredoc`);
  assert(Number.isInteger(i) && i >= 0 && i < s.n, `the "<" was read at offset ${i} of the ${s.n}-unit text — the code context steps it inside the text`);
  if (isShHeredocStart(s, fr, i)) return armShHeredocToken(s, fr, i);
  return shMetachar(s, fr, i);
}

function shHash(s, fr, i) {
  assert(s.text[i] === "#", `shHash was dispatched at offset ${i}, which reads ${JSON.stringify(s.text[i])}, not a "#" — shSpecial routes a hash here only at the character`);
  assert(typeof fr.atWordStart === "boolean", `the comment gate carries atWordStart ${JSON.stringify(fr.atWordStart)}, not a flag — a "#" is a comment only where the shell would read a word start`);
  const opens = fr.atWordStart && !shHashMidTest(s, fr, i);
  const comment = wordStartComment(s, i, opens);
  if (comment >= 0) return comment;
  fr.atWordStart = false;
  return i + 1;
}

function shHashMidTest(s, fr, i) {
  assert(typeof fr.test === "boolean", `the hash read ${JSON.stringify(fr.test)} for the frame's test flag, not a boolean — a "#" inside a [[ test is judged by the character before it, and that judgement needs the flag`);
  assert(Number.isInteger(i) && i >= 0 && i < s.n, `the hash was tested at offset ${i} of the ${s.n}-unit text — shHash routes the character it dispatched here`);
  if (!fr.test) return false;
  const before = i > 0 ? s.text[i - 1] : "";
  return !isShSpace(before) && before !== "\n";
}

function shSingleQuote(s, fr, i) {
  assert(s.text[i] === "'", `the single-quoted body was scanned from offset ${i}, which reads ${JSON.stringify(s.text[i])}, not the "'" that opens the string — shSpecial routes a quote here only at the opener`);
  assert(Number.isInteger(i) && i >= 0 && i < s.n, `the string was opened at offset ${i} of the ${s.n}-unit text — the body walk steps it inside the text`);
  let j = i + 1;
  while (j < s.n && s.text[j] !== "'") {
    if (s.text[j] === "\n") s.line++;
    j++;
  }
  fr.atWordStart = false;
  return j < s.n ? j + 1 : s.n;
}

function shBackslash(s, fr, i) {
  assert(s.text[i] === "\\", `shBackslash was dispatched at offset ${i}, which reads ${JSON.stringify(s.text[i])}, not a backslash — shSpecial routes an escape here only at the character`);
  assert(Number.isInteger(i) && i >= 0 && i < s.n, `the escape was read at offset ${i} of the ${s.n}-unit text — the code context steps it inside the text`);
  if (s.text[i + 1] === "\n") s.line++;
  fr.atWordStart = false;
  return i + 2;
}

function shMetachar(s, fr, i) {
  assert(Number.isInteger(i) && i >= 0 && i < s.n, `the metacharacter was read at offset ${i} of the ${s.n}-unit text — the code context steps it inside the text`);
  assert(typeof fr.paren === "number" && fr.paren >= 0, `the frame carried a paren depth of ${JSON.stringify(fr.paren)} — shMetachar counts the open parens the frame tracks`);
  const c = s.text[i];
  if (c === "(" && s.text[i + 1] === "(") {
    s.stack.push({ type: "arith", depth: 2 });
    return i + 2;
  }
  if (c === "(") fr.paren++;
  if (c === ")") return shCloseParen(s, fr, i);
  fr.atWordStart = true;
  return i + 1;
}

function shCloseParen(s, fr, i) {
  assert(s.text[i] === ")", `shCloseParen was dispatched at offset ${i}, which reads ${JSON.stringify(s.text[i])}, not a ")" — shMetachar routes a ")" here only at the character that closes a group`);
  assert(typeof fr.paren === "number" && fr.paren >= 0, `the frame carried a paren depth of ${JSON.stringify(fr.paren)} — the step lowers it and never below zero`);
  fr.paren = Math.max(0, fr.paren - 1);
  if (fr.subshell && fr.paren === 0 && s.stack.length > 1) s.stack.pop();
  fr.atWordStart = true;
  return i + 1;
}

export function shDoubleQuote(s, fr, i) {
  assert(s.text[i] === '"', `the dq frame was pushed at offset ${i}, which reads ${JSON.stringify(s.text[i])}, not the double quote that opens the string — shSpecial routes a quote here only at the opener`);
  assert(Number.isInteger(i) && i >= 0 && i < s.n, `the quote was read at offset ${i} of the ${s.n}-unit text — the code context steps it inside the text`);
  s.stack.push({ type: "dq" });
  fr.atWordStart = false;
  return i + 1;
}

export function shDollar(s, fr, i) {
  assert(s.text[i] === "$", `the expansion was scanned from offset ${i}, which reads ${JSON.stringify(s.text[i])}, not the "$" that opens one — shSpecial routes a dollar here only at the character`);
  assert(Number.isInteger(i) && i >= 0 && i < s.n, `the dollar was read at offset ${i} of the ${s.n}-unit text — the code context steps it inside the text`);
  const t = s.text;
  if (t[i + 1] === "'") {
    shPush(s, fr, { type: "ansi" });
    return i + 2;
  }
  if (t[i + 1] === '"') {
    shPush(s, fr, { type: "dq" });
    return i + 2;
  }
  if (t[i + 1] === "(" && t[i + 2] === "(") {
    shPush(s, fr, { type: "arith", depth: 2 });
    return i + 3;
  }
  if (t[i + 1] === "(") {
    shPush(s, fr, { type: "code", atWordStart: true, paren: 1, fromDollar: true, subshell: true, test: false });
    return i + 2;
  }
  if (t[i + 1] === "{") {
    shPush(s, fr, { type: "param", depth: 1 });
    return i + 2;
  }
  fr.atWordStart = false;
  return i + 1;
}

function shPush(s, fr, frame) {
  assert(Array.isArray(s.stack), `the frame was pushed onto ${typeof s.stack}, not the context stack — the shell lexers carry the open contexts there`);
  assert(typeof frame === "object" && frame !== null && typeof frame.type === "string", `the pushed frame is ${JSON.stringify(frame)}, not a context frame — shDollar and its peers push a frame the SH_CONTEXTS map dispatches on by type`);
  s.stack.push(frame);
  fr.atWordStart = false;
}

export function shBacktickOpen(s, fr, i) {
  assert(s.text[i] === "`", `the backtick frame was pushed at offset ${i}, which reads ${JSON.stringify(s.text[i])}, not the backtick that opens the substitution — shSpecial routes a backtick here only at the opener`);
  assert(Number.isInteger(i) && i >= 0 && i < s.n, `the backtick was read at offset ${i} of the ${s.n}-unit text — the code context steps it inside the text`);
  s.stack.push({ type: "backtick", atWordStart: true });
  fr.atWordStart = false;
  return i + 1;
}

export function shDqStep(s, fr, i) {
  assert(s.stack[s.stack.length - 1] === fr, `the dq step ran for frame ${JSON.stringify(fr.type)}, which is no longer the top of the stack — scanSh dispatches the top frame's step with the frame it read`);
  assert(fr.type === "dq", `the dq step ran while the dispatched frame is ${JSON.stringify(fr.type)}, not a dq frame — scanSh dispatches the step of the frame on top of the stack`);
  assert(Number.isInteger(i) && i >= 0 && i < s.n, `the dq step read at offset ${i} of the ${s.n}-unit text — the context walk steps it inside the text`);
  const c = s.text[i];
  if (c === "\\") return shQuotedEscape(s, i);
  if (c === '"') {
    s.stack.pop();
    return i + 1;
  }
  if (c === "$") return shDqDollar(s, i);
  if (c === "`") {
    s.stack.push({ type: "backtick", atWordStart: true });
    return i + 1;
  }
  if (c === "\n") s.line++;
  return i + 1;
}

function shQuotedEscape(s, i) {
  assert(s.text[i] === "\\", `the dq escape was read at offset ${i}, which reads ${JSON.stringify(s.text[i])}, not a backslash — shDqStep and shAnsiCStep route an escape here only at the character`);
  assert(Number.isInteger(i) && i >= 0 && i < s.n, `the escape was read at offset ${i} of the ${s.n}-unit text — the context walk steps it inside the text`);
  if (s.text[i + 1] === "\n") s.line++;
  return i + 2;
}

function shDqDollar(s, i) {
  assert(s.text[i] === "$", `the in-string expansion was scanned from offset ${i}, which reads ${JSON.stringify(s.text[i])}, not the "$" that opens one — shDqStep routes a dollar here only at the character`);
  assert(Number.isInteger(i) && i >= 0 && i < s.n, `the dollar was read at offset ${i} of the ${s.n}-unit text — the context walk steps it inside the text`);
  if (s.text[i + 1] === "(") {
    s.stack.push({ type: "code", atWordStart: true, paren: 1, subshell: true, test: false });
    return i + 2;
  }
  if (s.text[i + 1] === "{") {
    s.stack.push({ type: "param", depth: 1 });
    return i + 2;
  }
  return i + 1;
}

export function shAnsiCStep(s, fr, i) {
  assert(s.stack[s.stack.length - 1] === fr, `the ansi step ran for frame ${JSON.stringify(fr.type)}, which is no longer the top of the stack — scanSh dispatches the top frame's step with the frame it read`);
  assert(fr.type === "ansi", `the ansi step ran while the dispatched frame is ${JSON.stringify(fr.type)}, not an ansi frame — scanSh dispatches the step of the frame on top of the stack`);
  assert(Number.isInteger(i) && i >= 0 && i < s.n, `the ansi step read at offset ${i} of the ${s.n}-unit text — the context walk steps it inside the text`);
  const c = s.text[i];
  if (c === "\\") return shQuotedEscape(s, i);
  if (c === "'") {
    s.stack.pop();
    return i + 1;
  }
  if (c === "\n") s.line++;
  return i + 1;
}

export function shBacktickScan(s, fr, i) {
  const top = s.stack[s.stack.length - 1];
  assert(top.type === "backtick", `the backtick step ran while the top frame is ${JSON.stringify(top.type)}, not a backtick frame — scanSh dispatches the step of the frame on top of the stack`);
  assert(Number.isInteger(i) && i >= 0 && i < s.n, `the backtick step read at offset ${i} of the ${s.n}-unit text — the context walk steps it inside the text`);
  const c = s.text[i];
  if (c === "\\") return i + 2;
  if (c === "`") {
    s.stack.pop();
    return i + 1;
  }
  if (c === "\n") {
    s.line++;
    fr.atWordStart = true;
    return i + 1;
  }
  if (isShSpace(c) || isShMetachar(c)) {
    fr.atWordStart = true;
    return i + 1;
  }
  if (c === "#" && fr.atWordStart) return pushLineComment(s, i);
  fr.atWordStart = false;
  return i + 1;
}

export function shParamDepthStep(s, fr, i) {
  assert(s.stack[s.stack.length - 1] === fr, `the param step ran for frame ${JSON.stringify(fr)}, which is no longer the top of the stack — scanSh dispatches the top frame's step with the frame it read`);
  assert(Number.isInteger(i) && i >= 0 && i < s.n, `the param step read at offset ${i} of the ${s.n}-unit text — the context walk steps it inside the text`);
  const c = s.text[i];
  if (c === "{") {
    fr.depth++;
    return i + 1;
  }
  if (c === "}") {
    fr.depth--;
    if (fr.depth <= 0) s.stack.pop();
    return i + 1;
  }
  return i + 1;
}

export function shArithStep(s, fr, i) {
  assert(s.stack[s.stack.length - 1] === fr, `the arith step ran for frame ${JSON.stringify(fr)}, which is no longer the top of the stack — scanSh dispatches the top frame's step with the frame it read`);
  assert(Number.isInteger(i) && i >= 0 && i < s.n, `the arith step read at offset ${i} of the ${s.n}-unit text — the context walk steps it inside the text`);
  const c = s.text[i];
  if (c === "(") {
    fr.depth++;
    return i + 1;
  }
  if (c === ")") {
    fr.depth--;
    if (fr.depth <= 0) s.stack.pop();
    return i + 1;
  }
  if (c === "\n") s.line++;
  return i + 1;
}
