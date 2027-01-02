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
