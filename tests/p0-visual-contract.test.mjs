import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const css = fs.readFileSync(path.join(ROOT, "styles.css"), "utf8");
const stripped = css
  .replace(/\/\*[\s\S]*?\*\//g, "")
  .replace(/"(?:\\.|[^"\\])*"/g, '""')
  .replace(/'(?:\\.|[^'\\])*'/g, "''");

function assertHoverRulesAreDesktopOnly(cssText) {
  const stack = [];
  let prelude = "";
  const allowedHoverContext = () => stack.some(s => s.type === "media" && ((/hover\s*:\s*hover/.test(s.prelude) && /pointer\s*:\s*fine/.test(s.prelude)) || /prefers-reduced-motion\s*:\s*reduce/.test(s.prelude)));
  for (const ch of cssText) {
    if (ch === "{") {
      const text = prelude.trim();
      prelude = "";
      if (text.startsWith("@")) {
        stack.push({ type: text.startsWith("@media") ? "media" : "at", prelude: text });
      } else {
        assert.ok(!/:hover/.test(text) || allowedHoverContext(), `hover rule must be isolated to hover-capable media or reduced-motion reset: ${text.slice(0, 100)}`);
        stack.push({ type: "rule", prelude: text });
      }
    } else if (ch === "}") {
      stack.pop();
      prelude = "";
    } else if (ch === ";" && stack[stack.length - 1]?.type === "rule") {
      prelude = "";
    } else {
      prelude += ch;
    }
  }
}

test("P0 visual refresh keeps the Paper + Ink token contract and removes legacy palette colors", () => {
  for (const hex of ["#B85433", "#6D3B5E", "#1F6FC7"]) {
    assert.ok(!css.toUpperCase().includes(hex), `styles.css must not contain ${hex}`);
  }
  assert.doesNotMatch(css, /rgba\(\s*184\s*,\s*84\s*,\s*51/i);
  for (const token of [
    "--sh-bg-canvas", "--sh-bg-surface", "--sh-bg-subtle", "--sh-bg-elevated",
    "--sh-border-hairline", "--sh-border-subtle",
    "--sh-ink-1", "--sh-ink-2", "--sh-ink-3", "--sh-ink-4",
    "--sh-fs-display", "--sh-fs-title", "--sh-fs-section", "--sh-fs-body", "--sh-fs-meta",
    "--sh-dur-fast", "--sh-dur-base", "--sh-dur-slow", "--sh-ease-out",
  ]) {
    assert.match(css, new RegExp(`${token}\s*:`), `styles.css must define ${token}`);
  }
  assert.match(css, /--sh-fs-display:\s*26px/);
  assert.match(css, /--sh-fs-title:\s*20px/);
  assert.match(css, /--sh-fs-section:\s*16px/);
  assert.match(css, /--sh-fs-body:\s*14px/);
  assert.match(css, /--sh-fs-meta:\s*12px/);
});

test("P0 visual refresh limits font sizes, motion values, and hover activation", () => {
  const allowedSizes = new Set(["12px", "14px", "16px", "20px", "26px"]);
  const allowedTokens = /^var\(--sh-fs-(display|title|section|body|meta)\)$/;
  for (const match of stripped.matchAll(/font-size\s*:\s*([^;]+)/g)) {
    const value = match[1].trim().replace(/\s*!important\s*$/, "");
    assert.ok(value === "inherit" || allowedTokens.test(value) || allowedSizes.has(value), `unexpected font-size: ${value}`);
  }
  for (const forbidden of ["0.15s ease", "translateY(0.5px)", "brightness("]) {
    assert.ok(!css.includes(forbidden), `styles.css must not contain ${forbidden}`);
  }
  assert.match(css, /\.sh-date-chip\s*\{/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)/);
  assert.match(css, /scale\(0\.97\)/);
  assertHoverRulesAreDesktopOnly(stripped);
});

test("P0 compact touch controls use 30px visual height instead of global 44px", () => {
  const blocks = [];
  for (const marker of ["@media (pointer: coarse) {", "body.is-mobile .sh-root {"]) {
    let at = stripped.indexOf(marker);
    while (at !== -1) {
      const open = stripped.indexOf("{", at);
      let depth = 0;
      let end = open;
      for (; end < stripped.length; end++) {
        if (stripped[end] === "{") depth++;
        else if (stripped[end] === "}" && --depth === 0) break;
      }
      blocks.push(stripped.slice(open + 1, end));
      at = stripped.indexOf(marker, end + 1);
    }
  }
  assert.ok(blocks.length >= 2, "expected coarse and mobile style blocks");
  for (const block of blocks) {
    for (const rule of block.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      if (/(sh-chip-btn|sh-seg-btn|sh-ev-pill)/.test(rule[1])) {
        assert.doesNotMatch(rule[2], /min-height\s*:\s*44px/, `compact control must not keep 44px min-height: ${rule[1].trim().slice(0, 80)}`);
      }
    }
  }
  const coarse = blocks[0] || "";
  assert.match(coarse, /min-height:\s*30px/);
  assert.match(coarse, /::after/);
});

test("P0 date chip keeps the native input as an invisible full-cover target", () => {
  assert.match(css, /\.sh-date-chip input\[type="date"\]\.sh-date-native\s*\{[\s\S]*?position:\s*absolute;[\s\S]*?opacity:\s*0;/);
  assert.match(css, /\.sh-date-chip input\[type="date"\]\.sh-date-native[\s\S]*?::-webkit-calendar-picker-indicator/);
  const js = fs.readFileSync(path.join(ROOT, "src", "views", "HomeworkBoard.js"), "utf8");
  assert.match(js, /sh-date-chip/);
  assert.match(js, /sh-date-native/);
  assert.match(js, /sh-date-inline/);
});
