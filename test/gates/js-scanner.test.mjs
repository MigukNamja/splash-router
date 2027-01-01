import { test } from "node:test";
import assert from "node:assert/strict";
import { scanJs } from "../../comment-gate/src/nocomments/scan-js.mjs";
import { charKind } from "../../comment-gate/src/nocomments/spans.mjs";

const commentCount = (src) => scanJs(src).filter((sp) => sp.kind === "comment").length;

test("scanJs finds line, block and in-frame comments and leaves plain code alone", () => {
  assert.equal(commentCount("// only"), 1, "a line comment was not found, and a file whose only comment is a line comment would pass the gate unreviewed");
  assert.equal(commentCount("/* only */"), 1, "a block comment was not found, and the gate would miss a comment that spans lines");
  assert.equal(commentCount("if (x) { /* mid */ y++; }"), 1, "a comment inside a brace frame was not found, and the frame walk would swallow it");
  assert.equal(commentCount("const x = 1;"), 0, "plain code produced a comment span, and the gate would refuse a file with no comments in it");
});

test("a regex is not a comment and a division is not a regex", () => {
  assert.equal(commentCount("return /re/g; // c"), 1, "the only comment after a regex was not found, and the regex walk ate the rest of the line");
  assert.equal(commentCount("return /\\/\\/*;/"), 0, "a regex whose body holds slash-star sequences was read as a block comment, and the span would run past the regex");
  assert.equal(commentCount("const q = (a) / (b);"), 0, "a division between two parenthesised operands was read as a comment opener");
  assert.equal(commentCount("return /re[/]g/; // c"), 1, "a regex with a character class confused the flags walk and the trailing comment was lost");
});

test("templates and strings are walked without inventing comments inside them", () => {
  assert.equal(commentCount("`a // b`"), 0, "a line-comment sequence inside template text was read as a comment, and template literals would lose their bodies");
  assert.equal(commentCount("`a ${ x } // b`"), 0, "a line-comment sequence in template text after an interpolation was read as a comment");
  assert.equal(commentCount("`a ${ /* c */ x } b`"), 1, "a block comment inside a template interpolation was not found, and the frame walk missed it");
  assert.equal(commentCount("`outer ${ `inner` } end` // after"), 1, "a nested template confused the frame stack and the trailing comment was lost");
  assert.equal(commentCount("const s = \"esc \\\" quote\"; // c"), 1, "an escaped quote ended the string early and the comment after it was misattributed");
});

test("charKind classifies the five token kinds the two dispatchers share", () => {
  assert.equal(charKind("/"), "slash", "a slash was classified as something else, and the two token walks would disagree about which handler opens");
  assert.equal(charKind("'"), "quote", "a single quote was not classified as a quote opener");
  assert.equal(charKind('"'), "quote", "a double quote was not classified as a quote opener");
  assert.equal(charKind("`"), "tick", "a backtick was not classified as a tick, and template opening would fall through to punctuation");
  assert.equal(charKind("a"), "word", "a letter was not classified as a word character");
  assert.equal(charKind("_"), "word", "an underscore was not classified as a word character, though the word pattern admits it");
  assert.equal(charKind("$"), "word", "a dollar sign was not classified as a word character, though the word pattern admits it");
  assert.equal(charKind("("), "punct", "an open paren was not classified as punctuation");
  assert.throws(() => charKind("ab"), /wider than one code unit/, "a multi-character string was accepted by the kind test, and the walks would classify a whole token instead of a character");
});