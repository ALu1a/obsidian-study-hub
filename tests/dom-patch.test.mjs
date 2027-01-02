import test from "node:test";
import assert from "node:assert/strict";
import {
  on,
  setKey,
  patchChildren,
  flipMove,
  updateTabIndicator,
  withViewTransition,
} from "../src/domPatch.js";

// 轻量迷你 DOM 实现，支持 insertBefore / remove / attributes / isEqualNode / activeElement
class MiniNode {
  constructor(tag) {
    this.nodeType = 1;
    this.tagName = String(tag).toUpperCase();
    this.parentNode = null;
    this.children = [];
    this.childNodes = [];
    this._attrs = new Map();
    this.dataset = {};
    this.style = {};
    this.value = "";
    this.checked = false;
    this.disabled = false;
    this.open = false;
    this.type = "";
    this._text = "";
    this._listeners = new Map();
    this.listenerAddCount = 0;
    this.rectCalls = 0;
    this.qsaCalls = 0;
    this.animations = [];
  }

  get className() {
    return this._attrs.get("class") || "";
  }
  set className(v) {
    if (v) this._attrs.set("class", String(v));
    else this._attrs.delete("class");
  }

  get textContent() {
    if (this.children.length === 0) return this._text;
    return this.children.map(c => c.textContent).join("");
  }
  set textContent(v) {
    this._text = String(v ?? "");
    this.children = [];
    this.childNodes = [];
  }

  get attributes() {
    return Array.from(this._attrs.entries()).map(([name, value]) => ({ name, value }));
  }

  get firstElementChild() {
    return this.children[0] || null;
  }

  get nextElementSibling() {
    if (!this.parentNode) return null;
    const idx = this.parentNode.children.indexOf(this);
    return idx >= 0 ? (this.parentNode.children[idx + 1] || null) : null;
  }

  setAttribute(name, val) {
    this._attrs.set(name, String(val));
    if (name === "data-key") this.dataset.key = String(val);
  }
  getAttribute(name) {
    return this._attrs.has(name) ? this._attrs.get(name) : null;
  }
  hasAttribute(name) {
    return this._attrs.has(name);
  }
  removeAttribute(name) {
    this._attrs.delete(name);
    if (name === "data-key") delete this.dataset.key;
  }

  _detach(node) {
    if (node.parentNode) {
      const p = node.parentNode;
      p.children = p.children.filter(c => c !== node);
      p.childNodes = p.childNodes.filter(c => c !== node);
      node.parentNode = null;
    }
  }

  appendChild(child) {
    this._detach(child);
    child.parentNode = this;
    this.children.push(child);
    this.childNodes.push(child);
    return child;
  }

  insertBefore(child, refNode) {
    this._detach(child);
    child.parentNode = this;
    if (!refNode) {
      this.children.push(child);
      this.childNodes.push(child);
      return child;
    }
    const idx = this.children.indexOf(refNode);
    if (idx === -1) {
      this.children.push(child);
      this.childNodes.push(child);
    } else {
      this.children.splice(idx, 0, child);
      this.childNodes.splice(idx, 0, child);
    }
    return child;
  }

  remove() {
    this._detach(this);
  }

  isEqualNode(other) {
    if (!other || this.tagName !== other.tagName) return false;
    if (this._attrs.size !== other._attrs.size) return false;
    for (const [k, v] of this._attrs.entries()) {
      if (other._attrs.get(k) !== v) return false;
    }
    if (this.children.length !== other.children.length) return false;
    if (this.children.length === 0) return this._text === other._text;
    for (let i = 0; i < this.children.length; i++) {
      if (!this.children[i].isEqualNode(other.children[i])) return false;
    }
    return true;
  }

  querySelectorAll(selector) {
    this.qsaCalls++;
    const out = [];
    const classes = [];
    let needsKey = false;
    const clsRe = /\.([A-Za-z0-9_-]+)/g;
    let m;
    while ((m = clsRe.exec(selector))) classes.push(m[1]);
    if (selector.includes("[data-key]")) needsKey = true;
    const rest = selector.replace(clsRe, "").replace("[data-key]", "").trim();
    if (rest || (!classes.length && !needsKey)) return out;
    const matches = (node) => {
      if (needsKey && !node.getAttribute("data-key")) return false;
      if (classes.length) {
        const nodeClasses = new Set((node.className || "").split(/\s+/).filter(Boolean));
        for (const c of classes) {
          if (!nodeClasses.has(c)) return false;
        }
      }
      return true;
    };
    const walk = (node) => {
      for (const child of node.children) {
        if (matches(child)) out.push(child);
        walk(child);
      }
    };
    walk(this);
    return out;
  }

  contains(other) {
    let cur = other;
    while (cur) {
      if (cur === this) return true;
      cur = cur.parentNode;
    }
    return false;
  }

  getBoundingClientRect() {
    this.rectCalls++;
    const idx = this.parentNode ? this.parentNode.children.indexOf(this) : 0;
    const top = idx * 20;
    return { left: 0, top, width: 100, height: 20, right: 100, bottom: top + 20, x: 0, y: top };
  }

  animate(frames, options) {
    this.animations.push({ frames, options });
    return { cancel() {}, finish() {}, addEventListener() {}, finished: Promise.resolve() };
  }

  addEventListener(type, fn) {
    this.listenerAddCount++;
    if (!this._listeners.has(type)) this._listeners.set(type, []);
    this._listeners.get(type).push(fn);
  }

  dispatch(type, ev = {}) {
    for (const fn of this._listeners.get(type) || []) {
      fn({ target: this, ...ev });
    }
  }
}

test("P2 domPatch: preserves keyed DOM node identity, reorders in place, and refreshes managed handlers without stale closures", () => {
  const parent = new MiniNode("div");
  const clicks = [];

  const mkBtn = (id, label, version) => {
    const b = setKey(new MiniNode("button"), id);
    b.textContent = label;
    on(b, "click", () => clicks.push(`${id}@v${version}`));
    return b;
  };

  const a1 = mkBtn("a", "项目 A", 1);
  const b1 = mkBtn("b", "项目 B", 1);
  const c1 = mkBtn("c", "项目 C", 1);
  patchChildren(parent, [a1, b1, c1]);
  assert.deepEqual(parent.children, [a1, b1, c1]);
  assert.equal(a1.listenerAddCount, 1);

  // 第 2 帧：重排 [c, a]，修改 a 文本，移除 b，新增 d
  const c2 = mkBtn("c", "项目 C", 2);
  const a2 = mkBtn("a", "项目 A（已更新）", 2);
  const d2 = mkBtn("d", "项目 D", 2);
  patchChildren(parent, [c2, a2, d2]);

  assert.equal(parent.children.length, 3);
  assert.equal(parent.children[0], c1, "key=c must reuse original DOM node");
  assert.equal(parent.children[1], a1, "key=a must reuse original DOM node");
  assert.equal(parent.children[2], d2, "key=d is newly inserted");
  assert.equal(a1.textContent, "项目 A（已更新）");
  assert.equal(a1.listenerAddCount, 1, "must not attach duplicate native listeners");
  assert.equal(b1.parentNode, null, "removed node b must be detached");

  // 触发复用节点上的点击：必须执行 v2 最新闭包而非 v1 旧闭包
  c1.dispatch("click");
  a1.dispatch("click");
  d2.dispatch("click");
  assert.deepEqual(clicks, ["c@v2", "a@v2", "d@v2"]);
});

test("P2 domPatch: protects focused INPUT value (IME/typing safety) while syncing unfocused INPUT", () => {
  const prevDoc = globalThis.document;
  const parent = new MiniNode("div");

  const activeInp = setKey(new MiniNode("input"), "marks");
  activeInp.type = "text";
  activeInp.value = "用户正在输入的中文草稿";

  const idleInp = setKey(new MiniNode("input"), "hours");
  idleInp.type = "number";
  idleInp.value = "2";

  patchChildren(parent, [activeInp, idleInp]);

  globalThis.document = { activeElement: activeInp };
  try {
    const nextActive = setKey(new MiniNode("input"), "marks");
    nextActive.type = "text";
    nextActive.value = "后台旧值不应覆盖";

    const nextIdle = setKey(new MiniNode("input"), "hours");
    nextIdle.type = "number";
    nextIdle.value = "3.5";

    patchChildren(parent, [nextActive, nextIdle]);

    assert.equal(parent.children[0], activeInp, "focused input node identity preserved");
    assert.equal(activeInp.value, "用户正在输入的中文草稿", "focused input value must NOT be clobbered");
    assert.equal(parent.children[1], idleInp, "unfocused input node identity preserved");
    assert.equal(idleInp.value, "3.5", "unfocused input syncs new value");
  } finally {
    globalThis.document = prevDoc;
  }
});

test("P2 domPatch: updateTabIndicator sets exact width + translateX without scaleX distortion, and reduced-motion bypasses FLIP/ViewTransition", () => {
  const nav = new MiniNode("nav");
  const navClasses = new Set();
  nav.classList = {
    add: (name) => navClasses.add(name),
    contains: (name) => navClasses.has(name),
  };
  const indicator = new MiniNode("span");
  const activeTab = new MiniNode("button");
  activeTab.offsetLeft = 120;
  activeTab.offsetWidth = 64;

  updateTabIndicator(nav, indicator, activeTab);
  assert.equal(indicator.style.transform, "translateX(120px)");
  assert.equal(indicator.style.width, "64px");
  assert.equal(indicator.style.opacity, "1");
  assert.equal(navClasses.has("sh-has-indicator"), true);

  const prevWin = globalThis.window;
  const prevDoc = globalThis.document;
  let vtCalls = 0;
  let ran = 0;
  globalThis.window = { matchMedia: () => ({ matches: true }) };
  globalThis.document = {
    startViewTransition(cb) {
      vtCalls++;
      cb();
    },
  };
  try {
    withViewTransition(() => { ran++; });
    assert.equal(ran, 1);
    assert.equal(vtCalls, 0, "startViewTransition must be bypassed when prefers-reduced-motion is active");

    let flipMutated = false;
    flipMove(nav, "[data-key]", () => { flipMutated = true; });
    assert.equal(flipMutated, true);
  } finally {
    globalThis.window = prevWin;
    globalThis.document = prevDoc;
  }
});

test("perf domPatch: lazy FLIP skips layout reads and keyed scans when keyed order is unchanged", () => {
  const prevWin = globalThis.window;
  const prevDoc = globalThis.document;
  globalThis.window = { matchMedia: () => ({ matches: false }) };
  globalThis.document = { activeElement: null };
  try {
    const container = new MiniNode("div");
    const mkRow = (key, text) => {
      const row = setKey(new MiniNode("div"), key);
      row.textContent = text;
      return row;
    };
    const a = mkRow("a", "A");
    const b = mkRow("b", "B");
    const c = mkRow("c", "C");
    patchChildren(container, [a, b, c]);
    container.qsaCalls = 0;
    a.rectCalls = b.rectCalls = c.rectCalls = 0;

    // Same keys in the same order, only one row's text changes.
    const next = [mkRow("a", "A2"), mkRow("b", "B"), mkRow("c", "C")];
    let mutated = 0;
    flipMove(container, "[data-key]", (captureLayout) => {
      mutated++;
      patchChildren(container, next, captureLayout);
    }, { lazy: true });

    assert.equal(mutated, 1, "mutate callback still runs");
    assert.deepEqual(container.children, [a, b, c], "keyed node identity preserved");
    assert.equal(a.textContent, "A2", "changed text still applied");
    assert.equal(container.qsaCalls, 0, "unchanged order must not scan keyed nodes");
    assert.equal(a.rectCalls + b.rectCalls + c.rectCalls, 0, "unchanged order must not read layout");
    assert.equal(a.animations.length + b.animations.length + c.animations.length, 0, "unchanged order must not animate");
  } finally {
    globalThis.window = prevWin;
    globalThis.document = prevDoc;
  }
});

test("perf domPatch: lazy FLIP still animates rows moved by a keyed reorder", () => {
  const prevWin = globalThis.window;
  const prevDoc = globalThis.document;
  globalThis.window = { matchMedia: () => ({ matches: false }) };
  globalThis.document = { activeElement: null };
  try {
    const container = new MiniNode("div");
    const mkRow = (key) => {
      const row = setKey(new MiniNode("div"), key);
      row.textContent = key.toUpperCase();
      return row;
    };
    const a = mkRow("a");
    const b = mkRow("b");
    const c = mkRow("c");
    patchChildren(container, [a, b, c]);

    // Reorder [a, b, c] -> [b, a, c]: a and b switch places, c keeps its slot.
    const next = [mkRow("b"), mkRow("a"), mkRow("c")];
    flipMove(container, "[data-key]", (captureLayout) => {
      patchChildren(container, next, captureLayout);
    }, { lazy: true });

    assert.deepEqual(container.children, [b, a, c], "keyed nodes are reused and reordered in place");
    assert.equal(b.animations.length, 1, "row b animates from its old slot to the top");
    assert.equal(a.animations.length, 1, "row a animates down to its new slot");
    assert.equal(c.animations.length, 0, "unmoved row c does not animate");
    assert.equal(b.animations[0].frames[0].transform, "translate3d(0px, 20px, 0)");
    assert.equal(a.animations[0].frames[0].transform, "translate3d(0px, -20px, 0)");
    assert.equal(b.animations[0].options.duration, 180);
  } finally {
    globalThis.window = prevWin;
    globalThis.document = prevDoc;
  }
});

test("perf domPatch: lazy FLIP honours reduced motion with no measurement or animation", () => {
  const prevWin = globalThis.window;
  const prevDoc = globalThis.document;
  globalThis.window = { matchMedia: () => ({ matches: true }) };
  globalThis.document = { activeElement: null };
  try {
    const container = new MiniNode("div");
    const mkRow = (key) => {
      const row = setKey(new MiniNode("div"), key);
      row.textContent = key.toUpperCase();
      return row;
    };
    const a = mkRow("a");
    const b = mkRow("b");
    patchChildren(container, [a, b]);
    container.qsaCalls = 0;
    a.rectCalls = b.rectCalls = 0;

    const next = [mkRow("b"), mkRow("a")];
    let mutated = 0;
    flipMove(container, "[data-key]", (captureLayout) => {
      mutated++;
      patchChildren(container, next, captureLayout);
    }, { lazy: true });

    assert.equal(mutated, 1, "mutate callback still runs with reduced motion");
    assert.deepEqual(container.children, [b, a], "reorder still applied without animation");
    assert.equal(container.qsaCalls, 0, "reduced motion must not scan keyed nodes");
    assert.equal(a.rectCalls + b.rectCalls, 0, "reduced motion must not read layout");
    assert.equal(a.animations.length + b.animations.length, 0, "reduced motion must not animate");
  } finally {
    globalThis.window = prevWin;
    globalThis.document = prevDoc;
  }
});

test("perf domPatch: lazy FLIP propagates layout capture into a nested keyed reorder", () => {
  const prevWin = globalThis.window;
  const prevDoc = globalThis.document;
  globalThis.window = { matchMedia: () => ({ matches: false }) };
  globalThis.document = { activeElement: null };
  try {
    const container = new MiniNode("div");
    const mkRow = (key) => {
      const row = setKey(new MiniNode("div"), key);
      row.textContent = key.toUpperCase();
      return row;
    };
    const section = setKey(new MiniNode("section"), "section");
    const a = mkRow("a");
    const b = mkRow("b");
    patchChildren(section, [a, b]);
    patchChildren(container, [section]);

    // Outer keyed node stays in place; only the keyed rows inside it reorder.
    const nextSection = setKey(new MiniNode("section"), "section");
    patchChildren(nextSection, [mkRow("b"), mkRow("a")]);
    flipMove(container, "[data-key]", (captureLayout) => {
      patchChildren(container, [nextSection], captureLayout);
    }, { lazy: true });

    assert.equal(container.children[0], section, "outer keyed section keeps its node identity");
    assert.deepEqual(section.children, [b, a], "nested keyed rows are reused and reordered in place");
    assert.equal(b.animations.length, 1, "nested moved row b animates");
    assert.equal(a.animations.length, 1, "nested moved row a animates");
  } finally {
    globalThis.window = prevWin;
    globalThis.document = prevDoc;
  }
});

test("perf domPatch: lazy FLIP animates shifted ancestor sibling chapters and avoids read/write interleaving across multiple nested lists", () => {
  const prevWin = globalThis.window;
  const prevDoc = globalThis.document;
  globalThis.window = { matchMedia: () => ({ matches: false }) };
  globalThis.document = { activeElement: null };
  try {
    const container = new MiniNode("div");
    const timeline = [];
    const allNodes = [];

    const subtreeHeight = (node) => {
      if (!node.children.length) return 20;
      return node.children.reduce((sum, ch) => sum + subtreeHeight(ch), 0);
    };
    const docTop = (target) => {
      let y = 0;
      const walk = (parent) => {
        for (const ch of parent.children) {
          if (ch === target) return true;
          if (ch.contains(target)) {
            if (walk(ch)) return true;
          }
          y += subtreeHeight(ch);
        }
        return false;
      };
      walk(container);
      return y;
    };
    const instrument = (node) => {
      allNodes.push(node);
      const origInsertBefore = node.insertBefore.bind(node);
      node.insertBefore = (child, ref) => {
        timeline.push({ op: "write", kind: "insertBefore", key: node.getAttribute("data-key") || node.tagName });
        return origInsertBefore(child, ref);
      };
      const origRemove = node.remove.bind(node);
      node.remove = () => {
        timeline.push({ op: "write", kind: "remove", key: node.getAttribute("data-key") || node.tagName });
        return origRemove();
      };
      const origSetAttr = node.setAttribute.bind(node);
      node.setAttribute = (name, val) => {
        timeline.push({ op: "write", kind: "setAttribute", key: node.getAttribute("data-key") || node.tagName });
        return origSetAttr(name, val);
      };
      node.getBoundingClientRect = () => {
        node.rectCalls++;
        const top = docTop(node);
        const height = subtreeHeight(node);
        timeline.push({ op: "read", key: node.getAttribute("data-key") || node.tagName, top });
        return { left: 0, top, width: 100, height, right: 100, bottom: top + height, x: 0, y: top };
      };
      return node;
    };

    const mkRow = (key, cls = "") => {
      const row = setKey(new MiniNode("div"), key);
      if (cls) row.className = cls;
      row.textContent = key;
      return row;
    };

    const ch1 = instrument(setKey(new MiniNode("section"), "ch-1"));
    const p1 = instrument(mkRow("p1"));
    const p2 = instrument(mkRow("p2"));
    patchChildren(ch1, [p1, p2]);

    const ch2 = instrument(setKey(new MiniNode("section"), "ch-2"));
    const q1 = instrument(mkRow("q1"));
    const q2 = instrument(mkRow("q2"));
    patchChildren(ch2, [q1, q2]);

    patchChildren(container, [ch1, ch2]);
    instrument(container);

    // Clear setup logs before measured morph.
    timeline.length = 0;
    container.qsaCalls = 0;
    for (const n of allNodes) n.rectCalls = 0;

    // ch1 deletes p1 (chapter height shrinks 40 -> 20, pulling ch2 UP from y=40 to y=20);
    // ch2 simultaneously reorders [q1, q2] -> [q2, q1].
    const nextCh1 = setKey(new MiniNode("section"), "ch-1");
    patchChildren(nextCh1, [mkRow("p2")]);
    const nextCh2 = setKey(new MiniNode("section"), "ch-2");
    patchChildren(nextCh2, [mkRow("q2"), mkRow("q1")]);

    flipMove(container, "[data-key]", (captureLayout) => {
      patchChildren(container, [nextCh1, nextCh2], captureLayout);
    }, { lazy: true });

    // 1. Single upfront querySelectorAll snapshot.
    assert.equal(container.qsaCalls, 1, "lazy mode takes one upfront snapshot across the container");

    // 2. Sibling chapter ch2 (whose own key order relative to ch1 did not change) animates upward.
    assert.equal(ch2.animations.length, 1, "unchanged-order sibling chapter ch2 must animate when ch1 shrinks");
    assert.equal(ch2.animations[0].frames[0].transform, "translate3d(0px, 20px, 0)");

    // 3. Nested rows in both chapters animate with accurate unpolluted coordinates.
    assert.equal(p2.animations.length, 1, "remaining row p2 in ch1 animates up to y=0");
    assert.equal(p2.animations[0].frames[0].transform, "translate3d(0px, 20px, 0)");
    assert.equal(q2.animations.length, 1, "row q2 in ch2 animates from y=60 to y=20");
    assert.equal(q2.animations[0].frames[0].transform, "translate3d(0px, 40px, 0)");
    assert.equal(q1.animations.length, 0, "row q1 stays at y=40 (ch1 shrank by 20, q1 shifted down by 20)");
    assert.equal(p1.animations.length, 0, "removed row p1 must not animate");

    // 4. Zero read/write interleaving: all initial reads precede the first write,
    //    and all final reads follow the last write.
    const firstWriteIdx = timeline.findIndex(e => e.op === "write");
    const lastWriteIdx = timeline.reduce((acc, e, idx) => (e.op === "write" ? idx : acc), -1);
    assert.ok(firstWriteIdx > 0, "initial layout reads must run before the first DOM write");
    assert.ok(lastWriteIdx >= firstWriteIdx, "DOM writes were recorded");
    const writesBetweenReads = timeline.slice(firstWriteIdx, lastWriteIdx + 1).filter(e => e.op === "read");
    assert.equal(writesBetweenReads.length, 0, "no layout reads may occur between DOM writes");
    assert.ok(timeline.slice(lastWriteIdx + 1).some(e => e.op === "read"), "final layout reads run after writes");
  } finally {
    globalThis.window = prevWin;
    globalThis.document = prevDoc;
  }
});

test("perf domPatch: lazy FLIP strictly honours a narrow selector contract", () => {
  const prevWin = globalThis.window;
  const prevDoc = globalThis.document;
  globalThis.window = { matchMedia: () => ({ matches: false }) };
  globalThis.document = { activeElement: null };
  try {
    const container = new MiniNode("div");
    const mkRow = (key, cls) => {
      const row = setKey(new MiniNode("div"), key);
      if (cls) row.className = cls;
      row.textContent = key;
      return row;
    };

    const matchA = mkRow("m-a", "custom-item");
    const matchB = mkRow("m-b", "custom-item");
    const nonMatchA = mkRow("n-a", "plain-item");
    const nonMatchB = mkRow("n-b", "plain-item");
    patchChildren(container, [matchA, nonMatchA, matchB, nonMatchB]);
    container.qsaCalls = 0;
    matchA.rectCalls = matchB.rectCalls = nonMatchA.rectCalls = nonMatchB.rectCalls = 0;

    // Both matching and non-matching keyed rows reorder.
    const next = [
      mkRow("m-b", "custom-item"),
      mkRow("n-b", "plain-item"),
      mkRow("m-a", "custom-item"),
      mkRow("n-a", "plain-item"),
    ];
    flipMove(container, ".custom-item[data-key]", (captureLayout) => {
      patchChildren(container, next, captureLayout);
    }, { lazy: true });

    assert.equal(container.qsaCalls, 1, "selector scanned once");
    assert.equal(matchA.animations.length, 1, "matching row m-a animates");
    assert.equal(matchB.animations.length, 1, "matching row m-b animates");
    assert.equal(nonMatchA.rectCalls, 0, "non-matching keyed row n-a must not be measured");
    assert.equal(nonMatchB.rectCalls, 0, "non-matching keyed row n-b must not be measured");
    assert.equal(nonMatchA.animations.length, 0, "non-matching keyed row n-a must not animate");
    assert.equal(nonMatchB.animations.length, 0, "non-matching keyed row n-b must not animate");
  } finally {
    globalThis.window = prevWin;
    globalThis.document = prevDoc;
  }
});

test("perf domPatch: lazy FLIP keeps duplicate data-key nodes isolated in firstRects", () => {
  const prevWin = globalThis.window;
  const prevDoc = globalThis.document;
  globalThis.window = { matchMedia: () => ({ matches: false }) };
  globalThis.document = { activeElement: null };
  try {
    const container = new MiniNode("div");
    const mkRow = (key, text) => {
      const row = setKey(new MiniNode("div"), key);
      row.textContent = text;
      return row;
    };
    const sec1 = setKey(new MiniNode("section"), "sec-1");
    const s1Dup = mkRow("dup", "S1-dup");
    const s1Other = mkRow("other-1", "S1-other");
    patchChildren(sec1, [s1Dup, s1Other]);

    const sec2 = setKey(new MiniNode("section"), "sec-2");
    const s2Other = mkRow("other-2", "S2-other");
    const s2Dup = mkRow("dup", "S2-dup");
    patchChildren(sec2, [s2Other, s2Dup]);

    patchChildren(container, [sec1, sec2]);

    // Both sections reorder their children; both contain a distinct node with data-key="dup".
    const nextSec1 = setKey(new MiniNode("section"), "sec-1");
    patchChildren(nextSec1, [mkRow("other-1", "S1-other"), mkRow("dup", "S1-dup")]);
    const nextSec2 = setKey(new MiniNode("section"), "sec-2");
    patchChildren(nextSec2, [mkRow("dup", "S2-dup"), mkRow("other-2", "S2-other")]);

    flipMove(container, "[data-key]", (captureLayout) => {
      patchChildren(container, [nextSec1, nextSec2], captureLayout);
    }, { lazy: true });

    // s1Dup moved down 0 -> 20 (dy = -20); s2Dup moved up 20 -> 0 (dy = +20).
    assert.equal(s1Dup.animations.length, 1, "first dup node animates independently");
    assert.equal(s1Dup.animations[0].frames[0].transform, "translate3d(0px, -20px, 0)");
    assert.equal(s2Dup.animations.length, 1, "second dup node animates independently");
    assert.equal(s2Dup.animations[0].frames[0].transform, "translate3d(0px, 20px, 0)");
  } finally {
    globalThis.window = prevWin;
    globalThis.document = prevDoc;
  }
});

test("P2 domPatch: focused checkbox still syncs checked state and delivers live currentTarget on morph", () => {
  const prevDoc = globalThis.document;
  const parent = new MiniNode("div");
  const seen = [];

  const mkRow = (done) => {
    const cb = setKey(new MiniNode("input"), "cb-1");
    cb.type = "checkbox";
    cb.checked = done;
    on(cb, "change", function (ev) {
      const live = ev?.currentTarget || this;
      seen.push({ liveIsFirst: live === firstCb, checked: live.checked });
    });
    return cb;
  };

  const firstCb = mkRow(false);
  patchChildren(parent, [firstCb]);

  globalThis.document = { activeElement: firstCb };
  try {
    // 1st click: check -> morph with done=true (while focused!)
    firstCb.checked = true;
    firstCb.dispatch("change", { currentTarget: firstCb });
    patchChildren(parent, [mkRow(true)]);
    assert.equal(firstCb.checked, true);

    // Morph back to done=false while checkbox still holds focus
    patchChildren(parent, [mkRow(false)]);
    assert.equal(firstCb.checked, false, "focused checkbox must NOT skip checked sync");

    // 2nd click after morph: handler must read live DOM node, not discarded draft
    firstCb.checked = true;
    firstCb.dispatch("change", { currentTarget: firstCb });
    assert.deepEqual(seen, [
      { liveIsFirst: true, checked: true },
      { liveIsFirst: true, checked: true },
    ]);
  } finally {
    globalThis.document = prevDoc;
  }
});

test("P2 domPatch: unchanged nested siblings refresh their managed handlers after a morph", () => {
  const parent = new MiniNode("div");
  const clicks = [];
  const mkSection = (version) => {
    const section = setKey(new MiniNode("section"), "sec");
    for (const id of ["a", "b", "c"]) {
      const row = setKey(new MiniNode("div"), `row-${id}`);
      const btn = new MiniNode("button");
      btn.textContent = id;
      on(btn, "click", () => clicks.push(`${id}@v${version}`));
      row.appendChild(btn);
      section.appendChild(row);
    }
    return section;
  };

  const firstSection = mkSection(1);
  patchChildren(parent, [firstSection]);
  patchChildren(parent, [mkSection(2)]);

  assert.equal(parent.children[0], firstSection, "unchanged section keeps node identity");
  for (const row of parent.children[0].children) {
    row.children[0].dispatch("click");
  }
  assert.deepEqual(clicks, ["a@v2", "b@v2", "c@v2"]);
});
