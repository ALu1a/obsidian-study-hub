import test from "node:test";
import assert from "node:assert/strict";
import {
  on,
  setKey,
  patchChildren,
  flipMove,
  updateTabIndicator,
  withViewTransition,
  withScratch,
} from "../src/domPatch.js";
import { el } from "../src/views/shared.js";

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

test("PR4 domPatch: withScratch defers addEventListener on scratch nodes, binds newly inserted trees, and restores depth on throw", () => {
  const parent = new MiniNode("div");
  const hits = [];

  // 1) Initial mount via withScratch: 0 addEventListener during build, bound on insert
  let a1;
  let b1;
  let c1;
  withScratch(() => {
    a1 = setKey(new MiniNode("button"), "a");
    on(a1, "click", () => hits.push("a@v1"));
    b1 = setKey(new MiniNode("div"), "b");
    c1 = new MiniNode("button");
    on(c1, "click", () => hits.push("c@v1"));
    b1.appendChild(c1);
    assert.equal(a1.listenerAddCount, 0, "scratch node must not register native listener during build");
    assert.equal(c1.listenerAddCount, 0, "nested scratch node must not register native listener during build");
  });

  patchChildren(parent, [a1, b1]);
  assert.equal(a1.listenerAddCount, 1, "inserted scratch node must bind listener on insert");
  assert.equal(c1.listenerAddCount, 1, "inserted nested scratch child must bind listener on insert");

  // 2) Reused morph via withScratch: 0 addEventListener on discarded scratch nodes, live closures updated
  let a2;
  let b2;
  let c2;
  let d2;
  withScratch(() => {
    a2 = setKey(new MiniNode("button"), "a");
    on(a2, "click", () => hits.push("a@v2"));
    b2 = setKey(new MiniNode("div"), "b");
    c2 = new MiniNode("button");
    on(c2, "click", () => hits.push("c@v2"));
    b2.appendChild(c2);
    // Brand-new node d2 added on second frame
    d2 = setKey(new MiniNode("button"), "d");
    on(d2, "click", () => hits.push("d@v2"));
  });

  assert.equal(a2.listenerAddCount, 0);
  assert.equal(c2.listenerAddCount, 0);
  assert.equal(d2.listenerAddCount, 0);

  patchChildren(parent, [a2, b2, d2]);
  assert.equal(parent.children[0], a1);
  assert.equal(a2.listenerAddCount, 0, "discarded scratch node a2 must never call addEventListener");
  assert.equal(c2.listenerAddCount, 0, "discarded scratch node c2 must never call addEventListener");
  assert.equal(a1.listenerAddCount, 1, "reused node a1 keeps single native listener");
  assert.equal(c1.listenerAddCount, 1, "reused nested node c1 keeps single native listener");
  assert.equal(d2.listenerAddCount, 1, "brand-new inserted node d2 binds listener");

  a1.dispatch("click");
  c1.dispatch("click");
  d2.dispatch("click");
  assert.deepEqual(hits, ["a@v2", "c@v2", "d@v2"]);

  // 3) Handler removed on morph then re-added later: old handler must not fire, no duplicate listener
  let a3;
  withScratch(() => {
    a3 = setKey(new MiniNode("button"), "a");
  });
  patchChildren(parent, [a3]);
  a1.dispatch("click");
  assert.deepEqual(hits, ["a@v2", "c@v2", "d@v2"], "cleared handler must not fire");

  let a4;
  withScratch(() => {
    a4 = setKey(new MiniNode("button"), "a");
    on(a4, "click", () => hits.push("a@v4"));
  });
  patchChildren(parent, [a4]);
  assert.equal(a1.listenerAddCount, 1, "re-added handler reuses existing bound listener");
  a1.dispatch("click");
  assert.deepEqual(hits, ["a@v2", "c@v2", "d@v2", "a@v4"]);

  // 4) Nested withScratch + exception still restores eager mode
  assert.throws(() => {
    withScratch(() => {
      withScratch(() => {
        throw new Error("boom");
      });
    });
  }, /boom/);
  const eager = new MiniNode("button");
  on(eager, "click", () => {});
  assert.equal(eager.listenerAddCount, 1, "eager binding restored after exception in nested withScratch");
});

test("PR4 domPatch: withScratch binds newly inserted nodes inside patchChildNodes (mixed text + elements)", () => {
  const parent = new MiniNode("div");
  const hits = [];

  const mkText = (s) => ({ nodeType: 3, textContent: s, parentNode: null, remove() {} });
  parent.replaceChild = (next, cur) => {
    const idx = parent.childNodes.indexOf(cur);
    if (idx !== -1) {
      parent.childNodes[idx] = next;
      next.parentNode = parent;
      cur.parentNode = null;
    }
    const cIdx = parent.children.indexOf(cur);
    if (cIdx !== -1) parent.children.splice(cIdx, 1, next);
    else if (next.nodeType === 1) parent.children.push(next);
  };

  parent.appendChild(mkText("前缀 "));
  const liveSpan = new MiniNode("span");
  liveSpan.textContent = "初始";
  parent.appendChild(liveSpan);

  let nextWrapper;
  let btn;
  let appendedBtn;
  withScratch(() => {
    nextWrapper = new MiniNode("div");
    nextWrapper.appendChild(mkText("前缀 "));
    btn = new MiniNode("button");
    btn.textContent = "替换";
    on(btn, "click", () => hits.push("replaced"));
    nextWrapper.appendChild(btn);
    appendedBtn = new MiniNode("button");
    appendedBtn.textContent = "新增";
    on(appendedBtn, "click", () => hits.push("appended"));
    nextWrapper.appendChild(appendedBtn);
  });

  // Morph parent against nextWrapper (mixed text nodes trigger patchChildNodes)
  const host = new MiniNode("div");
  host.appendChild(parent);
  const nextHost = new MiniNode("div");
  nextHost.appendChild(nextWrapper);
  patchChildren(host, [nextWrapper]);

  assert.equal(btn.listenerAddCount, 1, "replaced element in patchChildNodes binds listener");
  assert.equal(appendedBtn.listenerAddCount, 1, "appended element in patchChildNodes binds listener");
  btn.dispatch("click");
  appendedBtn.dispatch("click");
  assert.deepEqual(hits, ["replaced", "appended"]);
});

test("PR4 domPatch: withScratch binds handlers in patchChildren fallback path (no insertBefore)", () => {
  const clicks = [];
  const children = [];
  const fallbackParent = {
    empty() { children.length = 0; },
    appendChild(n) { children.push(n); },
  };
  let btn;
  withScratch(() => {
    btn = new MiniNode("button");
    on(btn, "click", () => clicks.push("ok"));
    assert.equal(btn.listenerAddCount, 0);
  });
  patchChildren(fallbackParent, [btn]);
  assert.equal(btn.listenerAddCount, 1);
  btn.dispatch("click");
  assert.deepEqual(clicks, ["ok"]);
});

test("PR4 domPatch: flipMove skips getBoundingClientRect when selector matches > 60 nodes (before or after mutate)", () => {
  const prevWin = globalThis.window;
  globalThis.window = { matchMedia: () => ({ matches: false }) };
  try {
    let rectReads = 0;
    let animations = 0;
    const mkKeyed = (k) => {
      const n = setKey(new MiniNode("div"), k);
      n.getBoundingClientRect = () => {
        rectReads++;
        return { left: 0, top: 0 };
      };
      n.animate = () => { animations++; };
      return n;
    };

    // Case 1: 61 nodes before mutate -> immediate bailout
    const list61 = Array.from({ length: 61 }, (_, i) => mkKeyed(`k${i}`));
    const container61 = {
      querySelectorAll: () => list61,
    };
    let mutated = false;
    flipMove(container61, "[data-key]", () => { mutated = true; });
    assert.equal(mutated, true);
    assert.equal(rectReads, 0, "flipMove must skip all layout reads when > 60 nodes match");
    assert.equal(animations, 0);

    // Case 2: 2 nodes before mutate, expands to 61 after mutate -> skips post-mutate reads
    let expanded = false;
    const small = [mkKeyed("a"), mkKeyed("b")];
    const containerExpand = {
      querySelectorAll: () => (expanded ? list61 : small),
    };
    flipMove(containerExpand, "[data-key]", () => { expanded = true; });
    assert.equal(expanded, true);
    assert.equal(rectReads, 2, "must not read rects for > 60 post-mutate nodes");
    assert.equal(animations, 0);

    // Case 3: <= 60 nodes works normally
    let moved = false;
    const n1 = mkKeyed("x");
    n1.getBoundingClientRect = () => {
      rectReads++;
      return { left: 0, top: moved ? 40 : 0 };
    };
    const containerSmall = { querySelectorAll: () => [n1] };
    rectReads = 0;
    flipMove(containerSmall, "[data-key]", () => { moved = true; });
    assert.equal(rectReads, 2);
    assert.equal(animations, 1);
  } finally {
    globalThis.window = prevWin;
  }
});

test("PR4 domPatch: patchChildren handles reverse reorder, unkeyed+keyed mix, empty next/existing, and duplicate keys", () => {
  const parent = new MiniNode("div");
  const k = (id, tag = "div") => setKey(new MiniNode(tag), id);
  const u = (txt, tag = "span") => { const n = new MiniNode(tag); n.textContent = txt; return n; };

  // Reverse reorder of keyed items
  const a = k("a"), b = k("b"), c = k("c");
  patchChildren(parent, [a, b, c]);
  patchChildren(parent, [k("c"), k("b"), k("a")]);
  assert.deepEqual(parent.children, [c, b, a]);

  // Empty next removes all
  patchChildren(parent, []);
  assert.equal(parent.children.length, 0);

  // Empty existing inserts all
  const x = k("x"), p1 = u("p1", "p"), d1 = u("d1", "div");
  patchChildren(parent, [x, p1, d1]);
  assert.deepEqual(parent.children, [x, p1, d1]);

  // Mixed keyed + unkeyed reorder & drop
  patchChildren(parent, [u("d1-new", "div"), k("x")]);
  assert.deepEqual(parent.children, [d1, x]);
  assert.equal(d1.textContent, "d1-new");
  assert.equal(p1.parentNode, null);

  // Duplicate keys in nextList keeps first reused and inserts second as fresh node
  const xDup1 = k("x");
  const xDup2 = k("x");
  patchChildren(parent, [xDup1, xDup2]);
  assert.equal(parent.children.length, 2);
  assert.equal(parent.children[0], x);
  assert.equal(parent.children[1], xDup2);
});

test("PR4 domPatch: syncHandlersTree skips recursing into SVG children while syncing SVG root handler", () => {
  const parent = new MiniNode("div");
  const hits = [];
  let inEqualCheck = false;
  let pathChildrenReadsOutsideEqual = 0;

  const mkSvg = (version) => {
    const svg = setKey(new MiniNode("svg"), "icon");
    on(svg, "click", () => hits.push(`svg@v${version}`));
    const path = new MiniNode("path");
    const rawChildren = [];
    Object.defineProperty(path, "children", {
      get() {
        if (!inEqualCheck) pathChildrenReadsOutsideEqual++;
        return rawChildren;
      },
    });
    const origEq = svg.isEqualNode.bind(svg);
    svg.isEqualNode = (other) => {
      inEqualCheck = true;
      try {
        return origEq(other);
      } finally {
        inEqualCheck = false;
      }
    };
    svg.appendChild(path);
    return svg;
  };
  const s1 = mkSvg(1);
  patchChildren(parent, [s1]);
  pathChildrenReadsOutsideEqual = 0;
  const s2 = mkSvg(2);
  patchChildren(parent, [s2]);
  assert.equal(pathChildrenReadsOutsideEqual, 0, "syncHandlersTree must not descend into SVG children");
  s1.dispatch("click");
  assert.deepEqual(hits, ["svg@v2"]);
});

test("PR4 shared.el(): plain text uses textContent fast-path; HTML tags and entities use innerHTML", () => {
  const prevDoc = globalThis.document;
  const writes = [];
  globalThis.document = {
    createElement(tag) {
      const rec = { tag, className: "", innerHTMLWrites: 0, textContentWrites: 0, _innerHTML: "", _text: "" };
      writes.push(rec);
      return {
        get className() { return rec.className; },
        set className(v) { rec.className = v; },
        get innerHTML() { return rec._innerHTML; },
        set innerHTML(v) { rec.innerHTMLWrites++; rec._innerHTML = v; },
        get textContent() { return rec._text; },
        set textContent(v) { rec.textContentWrites++; rec._text = v; },
      };
    },
  };
  try {
    el("span", "sh-badge", "待分诊 3");
    assert.equal(writes[0].textContentWrites, 1);
    assert.equal(writes[0].innerHTMLWrites, 0);
    assert.equal(writes[0]._text, "待分诊 3");

    el("span", "sh-badge", "A > B");
    assert.equal(writes[1].textContentWrites, 1);
    assert.equal(writes[1].innerHTMLWrites, 0);

    el("span", "sh-badge", "<b>粗体</b>");
    assert.equal(writes[2].textContentWrites, 0);
    assert.equal(writes[2].innerHTMLWrites, 1);

    el("span", "sh-badge", "A &amp; B");
    assert.equal(writes[3].textContentWrites, 0);
    assert.equal(writes[3].innerHTMLWrites, 1);

    el("div", "empty", "");
    assert.equal(writes[4].textContentWrites, 0);
    assert.equal(writes[4].innerHTMLWrites, 0);
  } finally {
    globalThis.document = prevDoc;
  }
});
