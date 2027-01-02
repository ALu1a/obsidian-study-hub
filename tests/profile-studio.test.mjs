import test from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";

const notices = [];
globalThis.__studyHubTestNotices = notices;

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "obsidian") {
      return { url: "data:text/javascript," + encodeURIComponent(`
        export class Notice {
          constructor(message, timeout) {
            globalThis.__studyHubTestNotices.push({ message: String(message), timeout });
          }
        }
      `), shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
});

class FakeElement {
  constructor(tagName) {
    this.tagName = String(tagName).toUpperCase();
    this.className = "";
    this._innerHTML = "";
    this.value = "";
    this.type = "";
    this.placeholder = "";
    this.disabled = false;
    this.open = false;
    this.children = [];
    this._listeners = new Map();
    this.classList = {
      contains: (cls) => this.className.split(/\s+/).includes(cls),
    };
  }

  get innerHTML() {
    return this._innerHTML;
  }

  set innerHTML(val) {
    this._innerHTML = String(val || "");
    this.children = [];
    if (this._innerHTML.includes("<button")) {
      const m = this._innerHTML.match(/<button[^>]*class="([^"]*)"[^>]*>/);
      const btn = new FakeElement("button");
      btn.className = m ? m[1] : "";
      this.children.push(btn);
    }
  }

  appendChild(child) {
    this.children.push(child);
    return child;
  }

  addEventListener(type, fn) {
    if (!this._listeners.has(type)) this._listeners.set(type, []);
    this._listeners.get(type).push(fn);
  }

  async trigger(type, event = {}) {
    const list = this._listeners.get(type) || [];
    const results = [];
    for (const fn of list) {
      results.push(await fn({ preventDefault() {}, ...event }));
    }
    return results;
  }

  querySelectorAll(selector) {
    const out = [];
    const match = (node) => {
      if (selector.startsWith(".")) {
        return node.classList.contains(selector.slice(1));
      }
      return node.tagName === selector.toUpperCase();
    };
    const walk = (node) => {
      for (const ch of node.children) {
        if (match(ch)) out.push(ch);
        walk(ch);
      }
    };
    walk(this);
    return out;
  }

  querySelector(selector) {
    return this.querySelectorAll(selector)[0] || null;
  }
}

globalThis.document = {
  createElement: (tag) => new FakeElement(tag),
  body: new FakeElement("body"),
};
globalThis.window = { innerWidth: 1280 };

const { renderProfileStudio } = await import("../src/views/ProfileStudio.js");

function clearNotices() {
  notices.length = 0;
}

function createDeferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function createMockStore(prefOverrides = {}, options = {}) {
  const store = {
    state: {
      preferences: {
        weekly_hours_cap: 6,
        max_cost_cny: 1000,
        next_run_note: "保持节奏",
        blocked_keywords: ["线下"],
        boost_tags: ["纯线上"],
        skill_milestones: ["Python 基础语法入门"],
        approved_profile_patches: [],
        dismissed_proposals: [],
        ...prefOverrides,
      },
      profileSnapshot: null,
      insights: {
        updated_at: "2026-12-30",
        proposals: options.proposals ?? [
          { id: "prop-1", title: "排除线下活动", content: "屏蔽线下类", rationale: "多次去除" },
        ],
      },
      opportunities: [],
      readFailedPaths: { ...(options.readFailedPaths || {}) },
    },
    async approveProposal() {
      return true;
    },
    async dismissProposal() {
      return true;
    },
    async savePreferences(patch) {
      this.state.preferences = { ...this.state.preferences, ...patch };
      return true;
    },
  };
  return store;
}

function findTagBlocks(root) {
  return root.querySelectorAll(".sh-tag-block");
}

test("Issue #7: proposal approve/dismiss handle false, reject, readFailedPaths, and success", async () => {
  const unhandled = [];
  const onUnhandled = (err) => unhandled.push(err);
  process.on("unhandledRejection", onUnhandled);
  try {
    // 1) approveProposal returns false
    clearNotices();
    let store = createMockStore();
    store.approveProposal = async () => false;
    let container = new FakeElement("div");
    renderProfileStudio(container, store, { shellWidth: 1280 });
    let propBtns = container.querySelector(".sh-proposal").querySelectorAll("button");
    await propBtns[0].trigger("click");
    assert.equal(propBtns[0].disabled, false);
    assert.equal(propBtns[1].disabled, false);
    assert.equal(notices.some(n => n.message.includes("已批准提案")), false);
    assert.equal(notices.some(n => n.message.includes("失败")), true);

    // 2) approveProposal rejects
    clearNotices();
    store = createMockStore();
    store.approveProposal = async () => { throw new Error("disk error"); };
    container = new FakeElement("div");
    renderProfileStudio(container, store, { shellWidth: 1280 });
    propBtns = container.querySelector(".sh-proposal").querySelectorAll("button");
    await propBtns[0].trigger("click");
    assert.equal(propBtns[0].disabled, false);
    assert.equal(propBtns[1].disabled, false);
    assert.equal(notices.some(n => n.message.includes("已批准提案")), false);
    assert.equal(notices.some(n => n.message.includes("失败")), true);

    // 3) approveProposal returns true
    clearNotices();
    store = createMockStore();
    container = new FakeElement("div");
    renderProfileStudio(container, store, { shellWidth: 1280 });
    propBtns = container.querySelector(".sh-proposal").querySelectorAll("button");
    await propBtns[0].trigger("click");
    assert.equal(notices.some(n => n.message === "已批准提案，将于下次日报运行写入主画像"), true);

    // 4) dismissProposal returns false (no readFailedPaths)
    clearNotices();
    store = createMockStore();
    store.dismissProposal = async () => false;
    container = new FakeElement("div");
    renderProfileStudio(container, store, { shellWidth: 1280 });
    propBtns = container.querySelector(".sh-proposal").querySelectorAll("button");
    await propBtns[1].trigger("click");
    assert.equal(propBtns[0].disabled, false);
    assert.equal(propBtns[1].disabled, false);
    assert.equal(notices.some(n => n.message.includes("失败")), true);

    // 5) dismissProposal returns false when preferences.json already in readFailedPaths -> no duplicate notice
    clearNotices();
    store = createMockStore({}, { readFailedPaths: { "日报/data/preferences.json": "bad json" } });
    store.dismissProposal = async () => false;
    container = new FakeElement("div");
    renderProfileStudio(container, store, { shellWidth: 1280 });
    propBtns = container.querySelector(".sh-proposal").querySelectorAll("button");
    await propBtns[1].trigger("click");
    assert.equal(notices.length, 0);

    // 6) dismissProposal rejects (even if readFailedPaths set, threw still notifies)
    clearNotices();
    store = createMockStore({}, { readFailedPaths: { "日报/data/preferences.json": "bad json" } });
    store.dismissProposal = async () => { throw new Error("write boom"); };
    container = new FakeElement("div");
    renderProfileStudio(container, store, { shellWidth: 1280 });
    propBtns = container.querySelector(".sh-proposal").querySelectorAll("button");
    await propBtns[1].trigger("click");
    assert.equal(notices.some(n => n.message.includes("失败")), true);

    // 7) dismissProposal returns true
    clearNotices();
    store = createMockStore();
    container = new FakeElement("div");
    renderProfileStudio(container, store, { shellWidth: 1280 });
    propBtns = container.querySelector(".sh-proposal").querySelectorAll("button");
    await propBtns[1].trigger("click");
    assert.equal(notices.length, 0);

    assert.equal(unhandled.length, 0);
  } finally {
    process.off("unhandledRejection", onUnhandled);
  }
});

test("Issue #7: budget, tag editors, and milestones handle false/reject/success without clearing drafts", async () => {
  const unhandled = [];
  const onUnhandled = (err) => unhandled.push(err);
  process.on("unhandledRejection", onUnhandled);
  try {
    // Budget save returns false
    clearNotices();
    let store = createMockStore();
    store.savePreferences = async () => false;
    let container = new FakeElement("div");
    renderProfileStudio(container, store, { shellWidth: 1280 });
    const inputs = container.querySelector(".sh-form-grid").querySelectorAll("input");
    const saveBtn = container.querySelector(".sh-ctrl-body").children[1];
    inputs[2].value = "下周只看零成本";
    await saveBtn.trigger("click");
    assert.equal(saveBtn.disabled, false);
    assert.equal(inputs[2].value, "下周只看零成本");
    assert.equal(notices.some(n => n.message.includes("已保存预算")), false);
    assert.equal(notices.some(n => n.message.includes("失败")), true);

    // Budget save rejects
    clearNotices();
    store.savePreferences = async () => { throw new Error("io fail"); };
    await saveBtn.trigger("click");
    assert.equal(saveBtn.disabled, false);
    assert.equal(inputs[2].value, "下周只看零成本");
    assert.equal(notices.some(n => n.message.includes("已保存预算")), false);
    assert.equal(notices.some(n => n.message.includes("失败")), true);

    // Budget save succeeds
    clearNotices();
    store.savePreferences = async () => true;
    await saveBtn.trigger("click");
    assert.equal(notices.some(n => n.message === "已保存预算与下期临时指令（下次日报生效）"), true);

    // Both tag editors (blocked_keywords & boost_tags)
    const tagBlocks = findTagBlocks(container);
    const blockedBlock = tagBlocks[0];
    const boostBlock = tagBlocks[1];
    const msBlock = tagBlocks[2];

    for (const block of [blockedBlock, boostBlock]) {
      const inp = block.querySelector("input");
      const addBtn = block.querySelector(".sh-meta-edit").querySelector("button");
      const delBtn = block.querySelector(".sh-pill-rem").querySelector("button");

      // add fails with false -> input preserved
      clearNotices();
      store.savePreferences = async () => false;
      inp.value = "需组队";
      await addBtn.trigger("click");
      assert.equal(inp.value, "需组队");
      assert.equal(inp.disabled, false);
      assert.equal(addBtn.disabled, false);
      assert.equal(delBtn.disabled, false);
      assert.equal(notices.some(n => n.message.includes("失败")), true);

      // add rejects -> input preserved, no unhandled rejection
      clearNotices();
      store.savePreferences = async () => { throw new Error("reject"); };
      await addBtn.trigger("click");
      assert.equal(inp.value, "需组队");
      assert.equal(inp.disabled, false);
      assert.equal(addBtn.disabled, false);
      assert.equal(delBtn.disabled, false);
      assert.equal(notices.some(n => n.message.includes("失败")), true);

      // add succeeds -> input cleared
      clearNotices();
      store.savePreferences = async () => true;
      await addBtn.trigger("click");
      assert.equal(inp.value, "");
      assert.equal(notices.length, 0);

      // delete fails with false
      clearNotices();
      store.savePreferences = async () => false;
      await delBtn.trigger("click");
      assert.equal(delBtn.disabled, false);
      assert.equal(notices.some(n => n.message.includes("失败")), true);

      // delete rejects
      clearNotices();
      store.savePreferences = async () => { throw new Error("del reject"); };
      await delBtn.trigger("click");
      assert.equal(delBtn.disabled, false);
      assert.equal(notices.some(n => n.message.includes("失败")), true);
    }

    // Milestone toggle returns false & rejects
    const msBtns = msBlock.querySelectorAll("button");
    clearNotices();
    store.savePreferences = async () => false;
    await msBtns[1].trigger("click");
    assert.equal(msBtns.every(b => !b.disabled), true);
    assert.equal(notices.some(n => n.message.includes("失败")), true);

    clearNotices();
    store.savePreferences = async () => { throw new Error("ms reject"); };
    await msBtns[1].trigger("click");
    assert.equal(msBtns.every(b => !b.disabled), true);
    assert.equal(notices.some(n => n.message.includes("失败")), true);

    // Milestone returns false under readFailedPaths -> no duplicate notice
    clearNotices();
    store.state.readFailedPaths["日报/data/preferences.json"] = "corrupt";
    store.savePreferences = async () => false;
    await msBtns[1].trigger("click");
    assert.equal(notices.length, 0);

    assert.equal(unhandled.length, 0);
  } finally {
    process.off("unhandledRejection", onUnhandled);
  }
});

test("Issue #14: delayed saves guard re-entry and read latest preferences instead of stale closures", async () => {
  const calls = [];
  const deferreds = [];
  const store = createMockStore({
    blocked_keywords: ["线下"],
    skill_milestones: ["Python 基础语法入门"],
  });
  store.savePreferences = async (patch) => {
    calls.push(patch);
    const d = createDeferred();
    deferreds.push(d);
    const ok = await d.promise;
    if (ok) {
      store.state.preferences = { ...store.state.preferences, ...patch };
    }
    return ok;
  };

  const container = new FakeElement("div");
  renderProfileStudio(container, store, { shellWidth: 1280 });
  const tagBlocks = findTagBlocks(container);

  // --- A. Milestones: guard re-entry + incremental merge without re-render ---
  const msBtns = tagBlocks[2].querySelectorAll("button");
  const p1 = msBtns[1].trigger("click"); // C 语言基础入门
  await Promise.resolve();
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].skill_milestones, ["Python 基础语法入门", "C 语言基础入门"]);
  assert.equal(msBtns.every(b => b.disabled), true);

  // Re-entrant click while save 1 is in flight must be ignored
  await msBtns[2].trigger("click"); // 数据结构与算法基础
  assert.equal(calls.length, 1);

  deferreds[0].resolve(true);
  await p1;
  assert.equal(msBtns.every(b => !b.disabled), true);

  // Second click without re-render must read updated store.state.preferences
  const p2 = msBtns[2].trigger("click");
  await Promise.resolve();
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[1].skill_milestones, [
    "Python 基础语法入门",
    "C 语言基础入门",
    "数据结构与算法基础",
  ]);
  deferreds[1].resolve(true);
  await p2;

  // --- B. Tag editor: guard re-entry, preserve draft until success, no stale overwrite ---
  const blockedBlock = tagBlocks[0];
  const inp = blockedBlock.querySelector("input");
  const addBtn = blockedBlock.querySelector(".sh-meta-edit").querySelector("button");
  const delBtn = blockedBlock.querySelector(".sh-pill-rem").querySelector("button");

  inp.value = "长周期";
  const t1 = addBtn.trigger("click");
  await Promise.resolve();
  assert.equal(calls.length, 3);
  assert.deepEqual(calls[2].blocked_keywords, ["线下", "长周期"]);
  assert.equal(inp.disabled, true);
  assert.equal(addBtn.disabled, true);
  assert.equal(delBtn.disabled, true);
  assert.equal(inp.value, "长周期"); // NOT cleared before write completes

  // Re-entrant Enter & delete must be ignored while in flight
  await inp.trigger("keydown", { key: "Enter" });
  await delBtn.trigger("click");
  assert.equal(calls.length, 3);

  deferreds[2].resolve(true);
  await t1;
  assert.equal(inp.value, "");
  assert.equal(inp.disabled, false);
  assert.equal(addBtn.disabled, false);
  assert.equal(delBtn.disabled, false);

  // Add second tag without re-render -> must keep "长周期"
  inp.value = "需组队";
  const t2 = addBtn.trigger("click");
  await Promise.resolve();
  assert.equal(calls.length, 4);
  assert.deepEqual(calls[3].blocked_keywords, ["线下", "长周期", "需组队"]);
  deferreds[3].resolve(true);
  await t2;

  // Duplicate tag check reads latest state -> no-op
  inp.value = "需组队";
  await addBtn.trigger("click");
  assert.equal(calls.length, 4);

  // Delete initial tag "线下" without re-render -> must keep "长周期" and "需组队"
  const t3 = delBtn.trigger("click");
  await Promise.resolve();
  assert.equal(calls.length, 5);
  assert.deepEqual(calls[4].blocked_keywords, ["长周期", "需组队"]);
  deferreds[4].resolve(true);
  await t3;

  // --- C. Proposal buttons: approve disables dismiss while in flight ---
  const propDeferred = createDeferred();
  let propCalls = 0;
  store.approveProposal = async () => {
    propCalls++;
    return propDeferred.promise;
  };
  store.dismissProposal = async () => {
    propCalls++;
    return true;
  };
  const propBtns = container.querySelector(".sh-proposal").querySelectorAll("button");
  const pr1 = propBtns[0].trigger("click");
  await Promise.resolve();
  assert.equal(propCalls, 1);
  assert.equal(propBtns[0].disabled, true);
  assert.equal(propBtns[1].disabled, true);
  await propBtns[1].trigger("click");
  assert.equal(propCalls, 1);
  propDeferred.resolve(true);
  await pr1;
  assert.equal(propBtns[0].disabled, false);
  assert.equal(propBtns[1].disabled, false);
});

test("PR5: morphed tag deletion and proposal approval never fire stale #0 closures for item #1", async () => {
  const { patchChildren } = await import("../src/domPatch.js");

  class MorphEl {
    constructor(tag) {
      this.nodeType = 1;
      this.tagName = String(tag).toUpperCase();
      this.parentNode = null;
      this.children = [];
      this.childNodes = [];
      this._attrs = new Map();
      this.dataset = {};
      this.style = {};
      this.type = "";
      this.value = "";
      this.placeholder = "";
      this.disabled = false;
      this.open = false;
      this._text = "";
      this._innerHTML = "";
      this._listeners = new Map();
      this.classList = {
        contains: (cls) => this.className.split(/\s+/).includes(cls),
      };
    }
    get className() { return this._attrs.get("class") || ""; }
    set className(v) { if (v) this._attrs.set("class", String(v)); else this._attrs.delete("class"); }
    get innerHTML() { return this._innerHTML; }
    set innerHTML(v) {
      this._innerHTML = String(v ?? "");
      this.children = [];
      this.childNodes = [];
      if (this._innerHTML.includes("<button")) {
        const m = this._innerHTML.match(/<button[^>]*class="([^"]*)"[^>]*>/);
        const btn = new MorphEl("button");
        btn.className = m ? m[1] : "";
        btn.parentNode = this;
        this.children.push(btn);
        this.childNodes.push(btn);
      }
    }
    get textContent() { return this.children.length ? this.children.map(c => c.textContent).join("") : this._text; }
    set textContent(v) { this._text = String(v ?? ""); this.children = []; this.childNodes = []; }
    get attributes() { return Array.from(this._attrs.entries()).map(([name, value]) => ({ name, value })); }
    get firstElementChild() { return this.children[0] || null; }
    get nextElementSibling() {
      if (!this.parentNode) return null;
      const idx = this.parentNode.children.indexOf(this);
      return idx >= 0 ? (this.parentNode.children[idx + 1] || null) : null;
    }
    setAttribute(k, v) { this._attrs.set(k, String(v)); if (k === "data-key") this.dataset.key = String(v); }
    getAttribute(k) { return this._attrs.has(k) ? this._attrs.get(k) : null; }
    hasAttribute(k) { return this._attrs.has(k); }
    removeAttribute(k) { this._attrs.delete(k); if (k === "data-key") delete this.dataset.key; }
    _detach(n) {
      if (n.parentNode) {
        n.parentNode.children = n.parentNode.children.filter(c => c !== n);
        n.parentNode.childNodes = n.parentNode.childNodes.filter(c => c !== n);
        n.parentNode = null;
      }
    }
    appendChild(c) { this._detach(c); c.parentNode = this; this.children.push(c); this.childNodes.push(c); return c; }
    insertBefore(c, ref) {
      this._detach(c);
      c.parentNode = this;
      const idx = ref ? this.children.indexOf(ref) : -1;
      if (idx === -1) { this.children.push(c); this.childNodes.push(c); }
      else { this.children.splice(idx, 0, c); this.childNodes.splice(idx, 0, c); }
      return c;
    }
    remove() { this._detach(this); }
    isEqualNode() { return false; }
    addEventListener(type, fn) {
      if (!this._listeners.has(type)) this._listeners.set(type, []);
      this._listeners.get(type).push(fn);
    }
    async trigger(type) {
      const fns = this._listeners.get(type) || [];
      for (const fn of fns) await fn({ preventDefault() {}, target: this, currentTarget: this });
    }
    closest(sel) {
      let cur = this;
      while (cur) {
        if (sel.startsWith(".") && cur.classList.contains(sel.slice(1))) return cur;
        cur = cur.parentNode;
      }
      return null;
    }
    querySelectorAll(sel) {
      const out = [];
      const match = (n) => sel.startsWith(".") ? n.classList.contains(sel.slice(1)) : n.tagName === sel.toUpperCase();
      const walk = (n) => {
        for (const ch of n.children) {
          if (match(ch)) out.push(ch);
          walk(ch);
        }
      };
      walk(this);
      return out;
    }
    querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
  }

  const origCreate = globalThis.document.createElement;
  globalThis.document.createElement = (tag) => new MorphEl(tag);
  try {
    clearNotices();
    const approved = [];
    const store = createMockStore(
      { blocked_keywords: ["tag-0", "tag-1"] },
      {
        proposals: [
          { id: "p-0", title: "提案0", content: "内容0", rationale: "理由0" },
          { id: "p-1", title: "提案1", content: "内容1", rationale: "理由1" },
        ],
      }
    );
    store.approveProposal = async (p) => {
      approved.push(p.id);
      store.state.preferences = {
        ...store.state.preferences,
        approved_profile_patches: [...store.state.preferences.approved_profile_patches, { id: p.id }],
      };
      return true;
    };

    const host = new MorphEl("div");
    const morphRender = () => {
      const scratch = new MorphEl("div");
      renderProfileStudio(scratch, store, { shellWidth: 1280 });
      patchChildren(host, Array.from(scratch.children));
    };

    morphRender();

    // 1) Tag deletion: delete tag-0 -> morph -> delete remaining tag-1
    let tagBlock = host.querySelectorAll(".sh-tag-block")[0];
    let delBtns = tagBlock.querySelectorAll(".sh-x-btn");
    assert.equal(delBtns.length, 2);
    await delBtns[0].trigger("click");
    assert.deepEqual(store.state.preferences.blocked_keywords, ["tag-1"]);

    morphRender();
    tagBlock = host.querySelectorAll(".sh-tag-block")[0];
    delBtns = tagBlock.querySelectorAll(".sh-x-btn");
    assert.equal(delBtns.length, 1);
    await delBtns[0].trigger("click");
    assert.deepEqual(store.state.preferences.blocked_keywords, [], "deleting remaining tag-1 after morph must delete tag-1, not stale tag-0");

    // 2) Proposal approval: approve p-0 -> morph -> approve remaining p-1
    let propItems = host.querySelectorAll(".sh-proposal");
    assert.equal(propItems.length, 2);
    await propItems[0].querySelectorAll("button")[0].trigger("click");
    assert.deepEqual(approved, ["p-0"]);

    morphRender();
    propItems = host.querySelectorAll(".sh-proposal");
    assert.equal(propItems.length, 1);
    await propItems[0].querySelectorAll("button")[0].trigger("click");
    assert.deepEqual(approved, ["p-0", "p-1"], "approving remaining p-1 after morph must approve p-1, not stale p-0");
  } finally {
    globalThis.document.createElement = origCreate;
  }
});
