import test from "node:test";
import assert from "node:assert/strict";
import { compactModuleSource } from "../build.mjs";

const evalModule = (source, tail = "") => new Function(`${source}\n${tail}`)();

test("strips comments and indentation while preserving string, template and regex literals", () => {
  const source = [
    "// header comment",
    "function build() {",
    "  // inner comment",
    '  const url = "https://example.com/a//b"; /* block comment */',
    "  const text = `line1",
    "  // template text, not a comment",
    '  ${ "x" /* inline comment */ }`;',
    "  const re = /a\\/\\/b`c/; // trailing comment",
    "  return [url, text, re.source];",
    "}",
  ].join("\n");

  const min = compactModuleSource(source);
  assert.ok(!min.includes("header comment"));
  assert.ok(!min.includes("inner comment"));
  assert.ok(!min.includes("block comment"));
  assert.ok(!min.includes("inline comment"));
  assert.ok(!min.includes("trailing comment"));
  assert.match(min, /^function build\(\) \{$/m, "indented code lines start at column 0");
  assert.match(min, /^const url = /m);

  const [url, text, reSource] = evalModule(min, "return build();");
  assert.equal(url, "https://example.com/a//b");
  assert.equal(text, "line1\n  // template text, not a comment\n  x");
  assert.equal(reSource, "a\\/\\/b`c");
});

test("keeps division and regex apart after closing parens and postfix increments", () => {
  const source = [
    "function f(a, b) {",
    "  let i = 1;",
    "  let j = 3;",
    "  const q = (a + b) / 2; // drop trailing",
    "  const r = i++ / 2; // drop postfix",
    "  const s = j-- / 2; // drop decrement",
    "  return [q, r, s];",
    "}",
  ].join("\n");

  const min = compactModuleSource(source);
  assert.ok(!min.includes("drop trailing"));
  assert.ok(!min.includes("drop postfix"));
  assert.ok(!min.includes("drop decrement"));
  assert.deepEqual(evalModule(min, "return f(4, 2);"), [3, 0.5, 1.5]);
});

test("keeps a regex after a control-statement paren intact", () => {
  const source = String.raw`function f(flag, y) {
  let n = 0;
  const half = (1 + 2) / 3;
  if (flag) /\//.test(y) && (n += 1);
  if (flag) /[//]/.test(y) && (n += 2);
  if
  /* suspended */
  ((flag) && (1)) /\//.test(y) && (n += 8);
  for (let i = 0; i < 1; i++) /\//.test(y) && (n += 4);
  return [n, half];
}
`;
  const min = compactModuleSource(source);
  const f = evalModule(min, "return f;");
  assert.deepEqual(f(true, "/"), [15, 1]);
  assert.deepEqual(f(true, "x"), [0, 1]);
  assert.deepEqual(f(false, "/"), [4, 1]);
});

test("preserves line breaks so automatic semicolon insertion does not change behavior", () => {
  const source = [
    "function f() {",
    "  return",
    "  // comment between return and value",
    "  42",
    "}",
    "function g() {",
    "  return 7",
    "}",
  ].join("\n");

  const min = compactModuleSource(source);
  assert.deepEqual(evalModule(min, "return [f(), g()];"), [undefined, 7]);
});

test("removes block comments and handles nested template expressions", () => {
  const source = [
    "function f() {",
    "  /* multi-line",
    "     block comment */",
    '  const name = "q";',
    "  return `outer ${`inner ${name}`}`;",
    "}",
  ].join("\n");

  const min = compactModuleSource(source);
  assert.ok(!min.includes("block comment"));
  assert.equal(evalModule(min, "return f();"), "outer inner q");
});

test("resets and restores lexer state across template interpolations", () => {
  const source = [
    "function f() {",
    "  const obj = { if: (_strings, v) => Number(v) };",
    "  const raw = String.raw`${/a\\/\\/b/.source}`; // trailing comment",
    "  const tagged = obj.if`${(1) / 2}` / 2;",
    "  const nested = String.raw`${`inner-${/c\\/\\/d/.source}`}`;",
    "  return [raw, tagged, nested];",
    "}",
  ].join("\n");

  const min = compactModuleSource(source);
  assert.ok(!min.includes("trailing comment"));
  assert.deepEqual(evalModule(min, "return f();"), ["a\\/\\/b", 0.25, "inner-c\\/\\/d"]);
});

test("treats keywords after member access dots as property names without breaking decimals or spread", () => {
  const source = String.raw`function f(flag) {
  const obj = { return: 8, if: (x) => x * 4 };
  const stats = { in: 6 };
  const total = 3;
  const foo = 10;
  const promise = { catch: (fn) => fn() };
  const fn = () => 12;
  const a = obj.return / 2 + foo / 2; // drop comment
  const b = stats.in / total;
  const c = promise.catch(fn) / 2;
  const d = obj.if(2) / 2;
  const e = obj?.return / 2 + obj?.if(1) / 2;
  const g = obj.
    /* gap comment */
    return / 2;
  const h = (flag ? 1.5 : 0.5) + (flag?.5 : 2);
  const spread = [...[1, 2]].length;
  const re = (() => { return /a\/\/b/.source; })();
  return [a, b, c, d, e, g, h, spread, re];
}
`;

  const min = compactModuleSource(source);
  assert.ok(!min.includes("drop comment"));
  assert.ok(!min.includes("gap comment"));
  assert.deepEqual(evalModule(min, "return f(true);"), [9, 2, 6, 4, 6, 4, 2, 2, "a\\/\\/b"]);
  assert.deepEqual(evalModule(min, "return f(false);"), [9, 2, 6, 4, 6, 4, 2.5, 2, "a\\/\\/b"]);
});
