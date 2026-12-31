import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const css = fs.readFileSync(path.join(ROOT, "styles.css"), "utf8");
const noComments = css.replace(/\/\*[\s\S]*?\*\//g, "");
const stripped = noComments
  .replace(/"(?:\\.|[^"\\])*"/g, '""')
  .replace(/'(?:\\.|[^'\\])*'/g, "''");

function isDesktopHoverMedia(prelude) {
  const queryList = prelude.replace(/^@media\s+/i, "").split(",");
  return queryList.length > 0 && queryList.every((q) => (
    !/\bnot\b/i.test(q)
    && /\(\s*hover\s*:\s*hover\s*\)/i.test(q)
    && /\(\s*pointer\s*:\s*fine\s*\)/i.test(q)
  ));
}

function isReducedMotionMedia(prelude) {
  const queryList = prelude.replace(/^@media\s+/i, "").split(",");
  return queryList.length > 0 && queryList.every((q) => (
    !/\bnot\b/i.test(q)
    && /\(\s*prefers-reduced-motion\s*:\s*reduce\s*\)/i.test(q)
  ));
}

function isMotionResetOnly(body) {
  const decls = body.split(";").map(d => d.trim()).filter(Boolean);
  return decls.length > 0 && decls.every(d => /^(?:transform|transition|animation)\s*:\s*none(?:\s*!important)?$/i.test(d));
}

function assertHoverRulesAreDesktopOnly(cssText) {
  const stack = [];
  let prelude = "";
  const inDesktopHover = () => stack.some(s => s.type === "media" && isDesktopHoverMedia(s.prelude));
  const inReducedMotion = () => stack.some(s => s.type === "media" && isReducedMotionMedia(s.prelude));
  for (let i = 0; i < cssText.length; i++) {
    const ch = cssText[i];
    if (ch === "{") {
      const text = prelude.trim();
      prelude = "";
      if (text.startsWith("@")) {
        stack.push({ type: text.startsWith("@media") ? "media" : "at", prelude: text });
      } else {
        stack.push({ type: "rule", prelude: text, bodyStart: i + 1 });
      }
    } else if (ch === "}") {
      const closed = stack.pop();
      if (closed?.type === "rule" && /:hover/.test(closed.prelude)) {
        const body = cssText.slice(closed.bodyStart, i);
        const ok = inDesktopHover() || (inReducedMotion() && isMotionResetOnly(body));
        assert.ok(ok, `hover rule must be isolated to hover-capable fine-pointer media or pure reduced-motion reset: ${closed.prelude.slice(0, 100)}`);
      }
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
    assert.ok(!stripped.toUpperCase().includes(hex), `styles.css must not contain ${hex}`);
  }
  assert.doesNotMatch(stripped, /rgba\(\s*184\s*,\s*84\s*,\s*51/i);
  for (const token of [
    "--sh-bg-canvas", "--sh-bg-surface", "--sh-bg-subtle", "--sh-bg-elevated",
    "--sh-border-hairline", "--sh-border-subtle",
    "--sh-ink-1", "--sh-ink-2", "--sh-ink-3", "--sh-ink-4",
    "--sh-fs-display", "--sh-fs-title", "--sh-fs-section", "--sh-fs-body", "--sh-fs-meta",
    "--sh-dur-fast", "--sh-dur-base", "--sh-dur-slow", "--sh-ease-out",
  ]) {
    assert.match(stripped, new RegExp(`${token}\\s*:`), `styles.css must define ${token}`);
  }
  assert.match(stripped, /--sh-fs-display:\s*26px/);
  assert.match(stripped, /--sh-fs-title:\s*20px/);
  assert.match(stripped, /--sh-fs-section:\s*16px/);
  assert.match(stripped, /--sh-fs-body:\s*14px/);
  assert.match(stripped, /--sh-fs-meta:\s*12px/);
});

test("P0 visual refresh limits font sizes, motion values, and hover activation", () => {
  const allowedSizes = new Set(["12px", "14px", "16px", "20px", "26px"]);
  const allowedTokens = /^var\(--sh-fs-(display|title|section|body|meta)\)$/;
  for (const match of stripped.matchAll(/font-size\s*:\s*([^;]+)/g)) {
    const value = match[1].trim().replace(/\s*!important\s*$/, "");
    assert.ok(value === "inherit" || allowedTokens.test(value) || allowedSizes.has(value), `unexpected font-size: ${value}`);
  }
  for (const forbidden of ["0.15s ease", "translateY(0.5px)", "brightness("]) {
    assert.ok(!stripped.includes(forbidden), `styles.css must not contain ${forbidden}`);
  }
  assert.match(stripped, /\.sh-date-chip\s*\{/);
  assert.match(stripped, /@media\s*\(\s*prefers-reduced-motion\s*:\s*reduce\s*\)/);
  assert.match(stripped, /scale\(0\.97\)/);
  assertHoverRulesAreDesktopOnly(stripped);
});

test("P0 compact touch controls use 30px visual height instead of global 44px", () => {
  const coarseBlocks = [];
  for (const m of stripped.matchAll(/@media\s*\(\s*pointer\s*:\s*coarse\s*\)\s*\{/g)) {
    const open = m.index + m[0].length - 1;
    let depth = 0;
    let end = open;
    for (; end < stripped.length; end++) {
      if (stripped[end] === "{") depth++;
      else if (stripped[end] === "}" && --depth === 0) break;
    }
    coarseBlocks.push(stripped.slice(open + 1, end));
  }
  assert.ok(coarseBlocks.length >= 1, "expected @media (pointer: coarse) block");

  const coarseRules = coarseBlocks.flatMap(block => [...block.matchAll(/([^{}]+)\{([^{}]*)\}/g)]);
  const mobileRules = [...stripped.matchAll(/(?:^|[}\s])(body\.is-mobile[^{}]*)\{([^{}]*)\}/g)];
  assert.ok(mobileRules.length >= 1, "expected body.is-mobile rules");

  for (const [label, rules] of [["coarse", coarseRules], ["body.is-mobile", mobileRules]]) {
    let matchedCompact = 0;
    let hasCompact30 = false;
    let hasCompactAfter = false;
    for (const rule of rules) {
      const sel = rule[1];
      const body = rule[2];
      if (/(sh-chip-btn|sh-seg-btn|sh-ev-pill)/.test(sel)) {
        matchedCompact++;
        assert.doesNotMatch(body, /min-height\s*:\s*44px/, `${label} compact control must not keep 44px min-height: ${sel.trim().slice(0, 80)}`);
        if (/min-height\s*:\s*30px/.test(body)) hasCompact30 = true;
        if (/::after/.test(sel)) hasCompactAfter = true;
      }
    }
    assert.ok(matchedCompact > 0, `expected ${label} compact control rules`);
    assert.ok(hasCompact30, `expected ${label} compact control min-height: 30px`);
    assert.ok(hasCompactAfter, `expected ${label} compact control ::after hit-area`);
  }
});

test("P0 date chip keeps the native input as an invisible full-cover target", () => {
  assert.match(noComments, /\.sh-date-chip\s+input\[type="date"\]\.sh-date-native\s*\{[^{}]*position:\s*absolute;[^{}]*opacity:\s*0;[^{}]*\}/);
  assert.match(noComments, /\.sh-date-chip\s+input\[type="date"\]\.sh-date-native::-webkit-calendar-picker-indicator\s*\{/);
  const js = fs.readFileSync(path.join(ROOT, "src", "views", "HomeworkBoard.js"), "utf8");
  assert.match(js, /sh-date-chip/);
  assert.match(js, /sh-date-native/);
  assert.match(js, /sh-date-inline/);
});
