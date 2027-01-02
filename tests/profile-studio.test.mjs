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
const { patchChildren } = await import("../src/domPatch.js");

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

function setupProposal({ readFailedPaths, approve, dismiss } = {}) {
  clearNotices();
  const store = createMockStore({}, { readFailedPaths });
  if (approve) store.approveProposal = approve;
  if (dismiss) store.dismissProposal = dismiss;
  const container = new FakeElement("div");
  renderProfileStudio(container, store, { shellWidth: 1280 });
  const propBtns = container.querySelector(".sh-proposal").querySelectorAll("button");
  return { store, container, propBtns };
}

test("Issue #7: proposal approve/dismiss handle false, reject, readFailedPaths, and success", async () => {
  const unhandled = [];
  const onUnhandled = (err) => unhandled.push(err);
  process.on("unhandledRejection", onUnhandled);
  try {
    // 1) approveProposal returns false
    let { propBtns } = setupProposal({ approve: async () => false });
    await propBtns[0].trigger("click");
    assert.equal(propBtns[0].disabled, false);
    assert.equal(propBtns[1].disabled, false);
    assert.equal(notices.some(n => n.message.includes("已批准提案")), false);
    assert.equal(notices.some(n => n.message.includes("失败")), true);

    // 2) approveProposal rejects
    ({ propBtns } = setupProposal({ approve: async () => { throw new Error("disk error"); } }));
    await propBtns[0].trigger("click");
    assert.equal(propBtns[0].disabled, false);
    assert.equal(propBtns[1].disabled, false);
    assert.equal(notices.some(n => n.message.includes("已批准提案")), false);
    assert.equal(notices.some(n => n.message.includes("失败")), true);

    // 3) approveProposal returns true
    ({ propBtns } = setupProposal());
    await propBtns[0].trigger("click");
    assert.equal(notices.some(n => n.message === "已批准提案，将于下次日报运行写入主画像"), true);

    // 4) dismissProposal returns false (no readFailedPaths)
    ({ propBtns } = setupProposal({ dismiss: async () => false }));
    await propBtns[1].trigger("click");
    assert.equal(propBtns[0].disabled, false);
    assert.equal(propBtns[1].disabled, false);
    assert.equal(notices.some(n => n.message.includes("失败")), true);

    // 5) dismissProposal returns false when preferences.json already in readFailedPaths -> no duplicate notice
    ({ propBtns } = setupProposal({
      readFailedPaths: { "日报/data/preferences.json": "bad json" },
      dismiss: async () => false,
    }));
    await propBtns[1].trigger("click");
    assert.equal(notices.length, 0);

    // 6) dismissProposal rejects (even if readFailedPaths set, threw still notifies)
    ({ propBtns } = setupProposal({
      readFailedPaths: { "日报/data/preferences.json": "bad json" },
      dismiss: async () => { throw new Error("write boom"); },
    }));
    await propBtns[1].trigger("click");
    assert.equal(notices.some(n => n.message.includes("失败")), true);

    // 7) dismissProposal returns true
    ({ propBtns } = setupProposal());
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

function createMorphDom() {
  function makeText(str) {
    const t = {
      nodeType: 3,
      textContent: String(str ?? ""),
      parentNode: null,
      remove() {
        if (t.parentNode) t.parentNode.removeChild(t);
      },
      isEqualNode(other) {
        return Boolean(other && other.nodeType === 3 && other.textContent === t.textContent);
      },
    };
    return t;
  }

  function makeEl(tag) {
    const attrs = new Map();
    const listeners = new Map();
    let innerHtml = "";
    let idVal = "";

    const el = {
      nodeType: 1,
      tagName: String(tag).toUpperCase(),
      className: "",
      type: "",
      value: "",
      placeholder: "",
      disabled: false,
      open: false,
      parentNode: null,
      childNodes: [],
      classList: {
        contains: (cls) => el.className.split(/\s+/).filter(Boolean).includes(cls),
      },
      get id() {
        return idVal;
      },
      set id(v) {
        idVal = String(v ?? "");
        attrs.set("id", idVal);
      },
      get children() {
        return el.childNodes.filter((n) => n.nodeType === 1);
      },
      get firstChild() {
        return el.childNodes[0] || null;
      },
      get lastChild() {
        return el.childNodes[el.childNodes.length - 1] || null;
      },
      get firstElementChild() {
        return el.childNodes.find((n) => n.nodeType === 1) || null;
      },
      get nextElementSibling() {
        if (!el.parentNode) return null;
        const sibs = el.parentNode.childNodes;
        let idx = sibs.indexOf(el);
        if (idx < 0) return null;
        for (idx += 1; idx < sibs.length; idx++) {
          if (sibs[idx].nodeType === 1) return sibs[idx];
        }
        return null;
      },
      get attributes() {
        const list = [];
        for (const [name, value] of attrs.entries()) {
          list.push({ name, value });
        }
        return list;
      },
      setAttribute(name, val) {
        const s = String(val);
        attrs.set(name, s);
        if (name === "class") el.className = s;
        if (name === "id") idVal = s;
      },
      getAttribute(name) {
        return attrs.has(name) ? attrs.get(name) : null;
      },
      hasAttribute(name) {
        return attrs.has(name);
      },
      removeAttribute(name) {
        attrs.delete(name);
        if (name === "class") el.className = "";
        if (name === "id") idVal = "";
      },
      get innerHTML() {
        return innerHtml;
      },
      set innerHTML(val) {
        innerHtml = String(val ?? "");
        for (const c of el.childNodes) c.parentNode = null;
        el.childNodes = [];
        const btnMatch = innerHtml.match(/^(.*?)<button([^>]*)>([\s\S]*?)<\/button>(.*)$/);
        if (btnMatch) {
          const [, before, attrStr, btnText, after] = btnMatch;
          if (before) el.appendChild(makeText(before));
          const btn = makeEl("button");
          const clsMatch = attrStr.match(/class="([^"]*)"/);
          if (clsMatch) {
            btn.className = clsMatch[1];
            btn.setAttribute("class", clsMatch[1]);
          }
          const ariaMatch = attrStr.match(/aria-label="([^"]*)"/);
          if (ariaMatch) btn.setAttribute("aria-label", ariaMatch[1]);
          btn.textContent = btnText;
          el.appendChild(btn);
          if (after) el.appendChild(makeText(after));
        } else if (innerHtml) {
          el.appendChild(makeText(innerHtml));
        }
      },
      get textContent() {
        return el.childNodes.map((n) => n.textContent).join("");
      },
      set textContent(val) {
        for (const c of el.childNodes) c.parentNode = null;
        el.childNodes = [];
        innerHtml = String(val ?? "");
        if (innerHtml) el.appendChild(makeText(innerHtml));
      },
      appendChild(child) {
        if (!child) return child;
        if (child.parentNode) child.parentNode.removeChild(child);
        child.parentNode = el;
        el.childNodes.push(child);
        return child;
      },
      insertBefore(child, ref) {
        if (!child) return child;
        if (child.parentNode) child.parentNode.removeChild(child);
        if (!ref) return el.appendChild(child);
        const idx = el.childNodes.indexOf(ref);
        if (idx === -1) return el.appendChild(child);
        child.parentNode = el;
        el.childNodes.splice(idx, 0, child);
        return child;
      },
      replaceChild(next, cur) {
        const idx = el.childNodes.indexOf(cur);
        if (idx === -1) return cur;
        if (next.parentNode) next.parentNode.removeChild(next);
        cur.parentNode = null;
        next.parentNode = el;
        el.childNodes[idx] = next;
        return cur;
      },
      removeChild(child) {
        const idx = el.childNodes.indexOf(child);
        if (idx >= 0) {
          el.childNodes.splice(idx, 1);
          child.parentNode = null;
        }
        return child;
      },
      remove() {
        if (el.parentNode) el.parentNode.removeChild(el);
      },
      isEqualNode(other) {
        if (!other || other.nodeType !== 1 || other.tagName !== el.tagName) return false;
        if (other.className !== el.className) return false;
        if (other.innerHTML !== el.innerHTML && el.childNodes.length === 0 && other.childNodes.length === 0) return false;
        const aAttrs = el.attributes.sort((x, y) => x.name.localeCompare(y.name));
        const bAttrs = other.attributes.sort((x, y) => x.name.localeCompare(y.name));
        if (aAttrs.length !== bAttrs.length) return false;
        for (let i = 0; i < aAttrs.length; i++) {
          if (aAttrs[i].name !== bAttrs[i].name || aAttrs[i].value !== bAttrs[i].value) return false;
        }
        if (el.childNodes.length !== other.childNodes.length) return false;
        for (let i = 0; i < el.childNodes.length; i++) {
          if (!el.childNodes[i].isEqualNode(other.childNodes[i])) return false;
        }
        return true;
      },
      matches(selector) {
        if (selector.startsWith(".")) return el.classList.contains(selector.slice(1));
        if (selector.startsWith("#")) return el.id === selector.slice(1);
        return el.tagName === selector.toUpperCase();
      },
      closest(selector) {
        let cur = el;
        while (cur && cur.nodeType === 1) {
          if (cur.matches(selector)) return cur;
          cur = cur.parentNode;
        }
        return null;
      },
      querySelectorAll(selector) {
        const out = [];
        const walk = (node) => {
          for (const ch of node.children) {
            if (ch.matches(selector)) out.push(ch);
            walk(ch);
          }
        };
        walk(el);
        return out;
      },
      querySelector(selector) {
        return el.querySelectorAll(selector)[0] || null;
      },
      addEventListener(type, fn) {
        if (!listeners.has(type)) listeners.set(type, []);
        listeners.get(type).push(fn);
      },
      async trigger(type, event = {}) {
        const list = listeners.get(type) || [];
        let prevented = false;
        const evObj = {
          currentTarget: el,
          preventDefault() {
            prevented = true;
          },
          ...event,
        };
        const promises = [];
        for (const fn of list) {
          promises.push(fn(evObj));
        }
        // Mirror real browser DOM: currentTarget is cleared after synchronous dispatch
        evObj.currentTarget = null;
        await Promise.all(promises);
        return { prevented };
      },
    };
    return el;
  }

  const body = makeEl("body");
  return {
    createElement: (tag) => makeEl(tag),
    getElementById: (id) => body.querySelector(`#${id}`),
    body,
    activeElement: null,
  };
}

function withMorphDom(fn) {
  const prevDoc = globalThis.document;
  const dom = createMorphDom();
  globalThis.document = dom;
  return Promise.resolve()
    .then(() => fn(dom))
    .finally(() => {
      globalThis.document = prevDoc;
    });
}

function rerenderWithMorph(container, store, uiState) {
  const scratch = globalThis.document.createElement("div");
  renderProfileStudio(scratch, store, uiState);
  patchChildren(container, scratch.children);
}

test("Issue #57: proposals stay keyed across morph and act on P2 after removing P1", async () => {
  await withMorphDom(async (dom) => {
    clearNotices();
    const calls = [];
    const store = createMockStore(
      {},
      {
        proposals: [
          { id: "P1", title: "提案一", content: "内容一", rationale: "理由一" },
          { id: "P2", title: "提案二", content: "内容二", rationale: "理由二" },
        ],
      }
    );
    store.approveProposal = async (p) => {
      calls.push(["approve", p.id]);
      store.state.preferences.approved_profile_patches = [
        ...(store.state.preferences.approved_profile_patches || []),
        p,
      ];
      return true;
    };
    store.dismissProposal = async (id) => {
      calls.push(["dismiss", id]);
      store.state.preferences.dismissed_proposals = [
        ...(store.state.preferences.dismissed_proposals || []),
        id,
      ];
      return true;
    };

    const container = dom.createElement("div");
    dom.body.appendChild(container);
    renderProfileStudio(container, store, { shellWidth: 1280 });

    const initialCards = container.querySelectorAll(".sh-proposal");
    assert.equal(initialCards.length, 2);
    assert.equal(initialCards[0].getAttribute("data-key"), "prop-P1");
    assert.equal(initialCards[1].getAttribute("data-key"), "prop-P2");

    // Approve P1 and morph
    await initialCards[0].querySelectorAll("button")[0].trigger("click");
    assert.deepEqual(calls, [["approve", "P1"]]);
    rerenderWithMorph(container, store, { shellWidth: 1280 });

    const remaining = container.querySelectorAll(".sh-proposal");
    assert.equal(remaining.length, 1);
    assert.equal(remaining[0], initialCards[1]); // P2 node reused
    assert.equal(remaining[0].getAttribute("data-key"), "prop-P2");

    // Clicking remaining card's approve/dismiss must act on P2, not P1
    await remaining[0].querySelectorAll("button")[1].trigger("click");
    assert.deepEqual(calls, [["approve", "P1"], ["dismiss", "P2"]]);
  });
});

test("Issue #57: tag deletion across morph deletes C and B accurately instead of stale A", async () => {
  await withMorphDom(async (dom) => {
    clearNotices();
    const store = createMockStore({ blocked_keywords: ["A", "B", "C"] });
    const container = dom.createElement("div");
    dom.body.appendChild(container);
    renderProfileStudio(container, store, { shellWidth: 1280 });

    const block = container.querySelectorAll(".sh-tag-block")[0];
    assert.equal(block.getAttribute("data-key"), "tag-block-blocked_keywords");
    const pillsBefore = block.querySelectorAll(".sh-pill-rem");
    assert.deepEqual(
      pillsBefore.map((p) => p.getAttribute("data-key")),
      ["tag-blocked_keywords-A", "tag-blocked_keywords-B", "tag-blocked_keywords-C"]
    );

    // Delete A -> morph
    await pillsBefore[0].querySelector("button").trigger("click");
    assert.deepEqual(store.state.preferences.blocked_keywords, ["B", "C"]);
    rerenderWithMorph(container, store, { shellWidth: 1280 });

    const pillsAfterA = block.querySelectorAll(".sh-pill-rem");
    assert.equal(pillsAfterA.length, 2);
    assert.equal(pillsAfterA[0], pillsBefore[1]); // B reused
    assert.equal(pillsAfterA[1], pillsBefore[2]); // C reused

    // Click C's × -> must delete C
    await pillsAfterA[1].querySelector("button").trigger("click");
    assert.deepEqual(store.state.preferences.blocked_keywords, ["B"]);
    rerenderWithMorph(container, store, { shellWidth: 1280 });

    // Click B's × -> must delete B
    const pillsAfterC = block.querySelectorAll(".sh-pill-rem");
    assert.equal(pillsAfterC.length, 1);
    assert.equal(pillsAfterC[0], pillsBefore[1]);
    await pillsAfterC[0].querySelector("button").trigger("click");
    assert.deepEqual(store.state.preferences.blocked_keywords, []);
  });
});

test("Issue #57: tag editor shares in-flight lock and reads/clears live input across morph", async () => {
  await withMorphDom(async (dom) => {
    clearNotices();
    const calls = [];
    const deferreds = [];
    const store = createMockStore({ blocked_keywords: ["A"] });
    store.savePreferences = async (patch) => {
      calls.push(patch);
      const d = createDeferred();
      deferreds.push(d);
      const ok = await d.promise;
      if (ok) store.state.preferences = { ...store.state.preferences, ...patch };
      return ok;
    };

    const container = dom.createElement("div");
    dom.body.appendChild(container);
    renderProfileStudio(container, store, { shellWidth: 1280 });

    const block = container.querySelectorAll(".sh-tag-block")[0];
    const inp = block.querySelector("input");
    const addBtn = block.querySelector(".sh-meta-edit").querySelector("button");

    // Add B (resolve immediately) and morph
    inp.value = "B";
    const addB = addBtn.trigger("click");
    await Promise.resolve();
    assert.deepEqual(calls[0].blocked_keywords, ["A", "B"]);
    deferreds[0].resolve(true);
    await addB;
    assert.equal(inp.value, "");
    rerenderWithMorph(container, store, { shellWidth: 1280 });

    const liveDelBtns = block.querySelectorAll(".sh-x-btn");
    assert.equal(liveDelBtns.length, 2); // delBtn_A and delBtn_B

    // Type C into live input and trigger delayed save via live addBtn
    inp.value = "C";
    const addC = addBtn.trigger("click");
    await Promise.resolve();
    assert.equal(calls.length, 2);
    assert.deepEqual(calls[1].blocked_keywords, ["A", "B", "C"]);

    // ALL live controls must be disabled while in flight
    assert.equal(inp.disabled, true);
    assert.equal(addBtn.disabled, true);
    assert.equal(liveDelBtns[0].disabled, true);
    assert.equal(liveDelBtns[1].disabled, true);

    // Concurrent clicks on BOTH old delBtn_A and new delBtn_B must be blocked
    await liveDelBtns[0].trigger("click");
    await liveDelBtns[1].trigger("click");
    assert.equal(calls.length, 2);

    deferreds[1].resolve(true);
    await addC;

    // Live input cleared and all live controls re-enabled (even after currentTarget nulled)
    assert.equal(inp.value, "");
    assert.equal(inp.disabled, false);
    assert.equal(addBtn.disabled, false);
    assert.equal(liveDelBtns[0].disabled, false);
    assert.equal(liveDelBtns[1].disabled, false);

    // Also verify delayed delete on new delBtn_B disables old delBtn_A, inp, addBtn
    const delB = liveDelBtns[1].trigger("click");
    await Promise.resolve();
    assert.equal(calls.length, 3);
    assert.deepEqual(calls[2].blocked_keywords, ["A", "C"]);
    assert.equal(inp.disabled, true);
    assert.equal(addBtn.disabled, true);
    assert.equal(liveDelBtns[0].disabled, true);
    assert.equal(liveDelBtns[1].disabled, true);
    await liveDelBtns[0].trigger("click");
    assert.equal(calls.length, 3);

    deferreds[2].resolve(true);
    await delB;
    assert.equal(inp.disabled, false);
    assert.equal(addBtn.disabled, false);
    assert.equal(liveDelBtns[0].disabled, false);
    assert.equal(liveDelBtns[1].disabled, false);
  });
});

test("Issue #60: tag input ignores Enter during IME composition (isComposing / keyCode 229)", async () => {
  await withMorphDom(async (dom) => {
    clearNotices();
    const calls = [];
    const store = createMockStore({ blocked_keywords: [] });
    store.savePreferences = async (patch) => {
      calls.push(patch);
      store.state.preferences = { ...store.state.preferences, ...patch };
      return true;
    };

    const container = dom.createElement("div");
    dom.body.appendChild(container);
    renderProfileStudio(container, store, { shellWidth: 1280 });

    const inp = container.querySelectorAll(".sh-tag-block")[0].querySelector("input");
    inp.value = "线下活动";

    // isComposing: true
    const r1 = await inp.trigger("keydown", { key: "Enter", isComposing: true });
    assert.equal(r1.prevented, false);
    assert.equal(calls.length, 0);
    assert.equal(inp.value, "线下活动");

    // keyCode: 229
    const r2 = await inp.trigger("keydown", { key: "Enter", isComposing: false, keyCode: 229 });
    assert.equal(r2.prevented, false);
    assert.equal(calls.length, 0);
    assert.equal(inp.value, "线下活动");

    // Regular Enter commits
    const r3 = await inp.trigger("keydown", { key: "Enter", isComposing: false, keyCode: 13 });
    assert.equal(r3.prevented, true);
    assert.equal(calls.length, 1);
    assert.deepEqual(calls[0].blocked_keywords, ["线下活动"]);
    assert.equal(inp.value, "");
  });
});

test("ProfileStudio TOC navBtn scrolls the live DOM section after morph", async () => {
  await withMorphDom(async (dom) => {
    clearNotices();
    const store = createMockStore();
    const container = dom.createElement("div");
    dom.body.appendChild(container);
    renderProfileStudio(container, store, { shellWidth: 1280 });

    const liveSection = container.querySelector("#sh-prof-stats");
    assert.ok(liveSection);
    let liveScrolled = 0;
    liveSection.scrollIntoView = () => {
      liveScrolled++;
    };

    // Re-render into a detached scratch tree and morph into container
    const scratch = dom.createElement("div");
    renderProfileStudio(scratch, store, { shellWidth: 1280 });
    const scratchSection = scratch.querySelector("#sh-prof-stats");
    let scratchScrolled = 0;
    scratchSection.scrollIntoView = () => {
      scratchScrolled++;
    };
    patchChildren(container, scratch.children);

    const navBtns = container.querySelectorAll(".sh-toc-item");
    assert.equal(navBtns.length, 4);
    await navBtns[3].trigger("click");
    assert.equal(liveScrolled, 1);
    assert.equal(scratchScrolled, 0);
  });
});
