import test from "node:test";
import assert from "node:assert/strict";

// 轻量 DOM 桩（仅覆盖 shared.js / CommandCenter.js / OpportunityExplorer.js 使用的最小接口）
class FakeClassList {
  constructor(el) {
    this._el = el;
  }
  _set() {
    return new Set(String(this._el.className || "").split(/\s+/).filter(Boolean));
  }
  contains(cls) {
    return this._set().has(cls);
  }
  add(...clss) {
    const s = this._set();
    for (const c of clss) s.add(c);
    this._el.className = [...s].join(" ");
  }
  remove(...clss) {
    const s = this._set();
    for (const c of clss) s.delete(c);
    this._el.className = [...s].join(" ");
  }
}

class FakeElement {
  constructor(tagName) {
    this.tagName = String(tagName || "div").toUpperCase();
    this.className = "";
    this.classList = new FakeClassList(this);
    this.children = [];
    this._attrs = new Map();
    this.listeners = new Map();
    this.parentNode = null;
    this.nodeType = 1;
    this.style = {};
    this.validity = { badInput: false };
    this._innerHTML = "";
    this._textContent = "";
    this.value = "";
    this.checked = false;
    this.disabled = false;
    this.open = false;
    this.type = "";
    this.title = "";
    this.placeholder = "";
    this.href = "";
    this.target = "";
    this.rel = "";
    this.min = "";
    this.max = "";
    this.step = "";
  }
  get innerHTML() {
    return this._innerHTML;
  }
  set innerHTML(v) {
    this._innerHTML = String(v ?? "");
  }
  get textContent() {
    if (this._textContent) return this._textContent;
    const childText = this.children.map(c => c.textContent).join(" ");
    const htmlText = this._innerHTML.replace(/<[^>]+>/g, " ");
    return `${htmlText} ${childText}`.replace(/\s+/g, " ").trim();
  }
  set textContent(v) {
    this._textContent = String(v ?? "");
    this.children = [];
    this._innerHTML = "";
  }
  get attributes() {
    return Array.from(this._attrs, ([name, value]) => ({ name, value }));
  }
  get childNodes() {
    return this.children;
  }
  get firstElementChild() {
    return this.children[0] || null;
  }
  get nextElementSibling() {
    if (!this.parentNode) return null;
    const i = this.parentNode.children.indexOf(this);
    return i >= 0 ? (this.parentNode.children[i + 1] || null) : null;
  }
  appendChild(child) {
    if (child.parentNode) child.remove();
    child.parentNode = this;
    this.children.push(child);
    return child;
  }
  insertBefore(child, ref) {
    if (child.parentNode) child.remove();
    child.parentNode = this;
    const idx = ref ? this.children.indexOf(ref) : -1;
    if (idx >= 0) this.children.splice(idx, 0, child);
    else this.children.push(child);
    return child;
  }
  remove() {
    if (!this.parentNode) return;
    const i = this.parentNode.children.indexOf(this);
    if (i >= 0) this.parentNode.children.splice(i, 1);
    this.parentNode = null;
  }
  isEqualNode() {
    return false;
  }
  empty() {
    this.children = [];
    this._innerHTML = "";
    this._textContent = "";
  }
  setAttribute(k, v) {
    this._attrs.set(k, String(v));
  }
  getAttribute(k) {
    return this._attrs.get(k) ?? null;
  }
  hasAttribute(k) {
    return this._attrs.has(k);
  }
  removeAttribute(k) {
    this._attrs.delete(k);
  }
  addEventListener(type, fn) {
    if (!this.listeners.has(type)) this.listeners.set(type, []);
    this.listeners.get(type).push(fn);
  }
  async dispatch(type, event = {}) {
    const fns = this.listeners.get(type) || [];
    for (const fn of fns) {
      await fn({ preventDefault() {}, target: this, currentTarget: this, ...event });
    }
  }
  findAll(pred, out = []) {
    if (pred(this)) out.push(this);
    for (const c of this.children) c.findAll(pred, out);
    return out;
  }
  find(pred) {
    return this.findAll(pred)[0] || null;
  }
}

globalThis.window = { innerWidth: 1280 };
globalThis.document = {
  body: new FakeElement("body"),
  createElement(tag) {
    return new FakeElement(tag);
  },
};

const { computeActiveWeeklyHours } = await import("../src/core.js");
const { patchChildren } = await import("../src/domPatch.js");
const { formatOppWeeklyHours, runOpportunityAction } = await import("../src/views/shared.js");
const { renderCommandCenter } = await import("../src/views/CommandCenter.js");
const { renderOpportunityExplorer } = await import("../src/views/OpportunityExplorer.js");

function makeStore(opps, { cap = 6, actImpl = null } = {}) {
  const notices = [];
  const listeners = new Set();
  const store = {
    state: {
      today: "2026-12-30",
      courses: [],
      homeworks: { todo: [], done: [] },
      opportunities: opps,
      preferences: { weekly_hours_cap: cap },
      reports: [],
      archivedReports: [],
      readFailedPaths: {},
      studyProgress: { questions: {}, mockRuns: [] },
    },
    questionCache: new Map(),
    listeners,
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    emit() {
      for (const fn of listeners) fn(store.state);
    },
    getActiveWeeklyHours() {
      return computeActiveWeeklyHours(store.state.opportunities);
    },
    _notify(msg, timeout) {
      notices.push({ msg: String(msg), timeout });
    },
    async actOnOpportunity(oppId, action, extra) {
      if (actImpl) return await actImpl(oppId, action, extra, store);
      return true;
    },
    openFile() {},
    refresh() {},
    notices,
  };
  return store;
}

function makeOpp(id, overrides = {}) {
  return {
    id,
    name: `机会-${id}`,
    org: "测试主办方",
    direction: "竞赛奖项",
    status: "inbox",
    fit_level: "direct",
    weekly_hours: [1, 3],
    max_cny: 0,
    next_deadline: "2027-01-15",
    value: "复试加分",
    zero_base_gap: "低",
    first_seen: "2026-12-20",
    user: {},
    ...overrides,
  };
}

// ============================================================================
// Issue #18: formatOppWeeklyHours 与两视图展示一致性
// ============================================================================

test("#18 formatOppWeeklyHours covers scalar, single-element, range, non-finite and custom hours", () => {
  assert.equal(formatOppWeeklyHours(makeOpp("a", { weekly_hours: 1.5 })), "1.5h/周");
  assert.equal(formatOppWeeklyHours(makeOpp("b", { weekly_hours: 0 })), "0h/周");
  assert.equal(formatOppWeeklyHours(makeOpp("c", { weekly_hours: [2.5] })), "2.5h/周");
  assert.equal(formatOppWeeklyHours(makeOpp("d", { weekly_hours: [2, 2] })), "2h/周");
  assert.equal(formatOppWeeklyHours(makeOpp("e", { weekly_hours: [1, 3] })), "1—3h/周");
  assert.equal(formatOppWeeklyHours(makeOpp("f", { weekly_hours: [null, 2] })), "2h/周");
  assert.equal(formatOppWeeklyHours(makeOpp("g", { weekly_hours: [1, Infinity] })), "1h/周");
  assert.equal(formatOppWeeklyHours(makeOpp("h", { weekly_hours: [NaN, Infinity] })), "工时待核");
  assert.equal(formatOppWeeklyHours(makeOpp("i", { weekly_hours: null })), "工时待核");
  assert.equal(formatOppWeeklyHours(makeOpp("j", { weekly_hours: null }), { fallback: "待核" }), "待核");
  assert.equal(formatOppWeeklyHours(makeOpp("k", { weekly_hours: -1 })), "工时待核");
  assert.equal(formatOppWeeklyHours(makeOpp("l", { weekly_hours: "2" })), "工时待核");

  // custom_weekly_hours 优先级与非有限数校验
  assert.equal(
    formatOppWeeklyHours(makeOpp("m", { weekly_hours: [1, 3], user: { custom_weekly_hours: 0 } })),
    "0h/周（自定）"
  );
  assert.equal(
    formatOppWeeklyHours(makeOpp("n", { weekly_hours: [1, 3], user: { custom_weekly_hours: 1.2 } })),
    "1.2h/周（自定）"
  );
  assert.equal(
    formatOppWeeklyHours(makeOpp("o", { weekly_hours: [1, 3], user: { custom_weekly_hours: NaN } })),
    "1—3h/周"
  );
  assert.equal(
    formatOppWeeklyHours(makeOpp("p", { weekly_hours: 1.5, user: { custom_weekly_hours: Infinity } })),
    "1.5h/周"
  );
  assert.equal(
    formatOppWeeklyHours(makeOpp("q", { weekly_hours: [2.5], user: { custom_weekly_hours: -2 } })),
    "2.5h/周"
  );
});

test("#18 CommandCenter triage and active cards format weekly_hours consistently without undefinedh/周", () => {
  const opps = [
    // 分诊卡前 3 条
    makeOpp("t1", { status: "inbox", weekly_hours: 1.5 }),
    makeOpp("t2", { status: "inbox", weekly_hours: [2.5] }),
    makeOpp("t3", { status: "inbox", weekly_hours: [1, 3], user: { custom_weekly_hours: 1.2 } }),
    // 在研卡
    makeOpp("a1", { status: "active", weekly_hours: 1.5 }),
    makeOpp("a2", { status: "active", weekly_hours: [2.5] }),
    makeOpp("a3", { status: "active", weekly_hours: [2, 2] }),
    makeOpp("a4", { status: "active", weekly_hours: [1, 3] }),
    makeOpp("a5", { status: "active", weekly_hours: [1, 3], user: { custom_weekly_hours: NaN } }),
    makeOpp("a6", { status: "active", weekly_hours: [1, 3], user: { custom_weekly_hours: 0 } }),
  ];
  const store = makeStore(opps, { cap: 20 });
  const uiState = {};
  const container = new FakeElement("div");
  renderCommandCenter(container, store, uiState, { switchTab() {}, rerender() {}, startQuiz() {} });

  const allText = container.textContent;
  assert.ok(!allText.includes("undefinedh/周"), "must never render undefinedh/周");
  assert.ok(!allText.includes("工时待核"), "valid scalar/single-element must not fall back to 工时待核");
  assert.ok(!allText.includes("NaNh/周"), "NaN custom_weekly_hours must be ignored");

  // 单条聚焦分诊流：默认只展开当前 1 条 + 底部队列预览，切条后逐条校验工时格式
  const triageItems = container.findAll(n => n.classList.contains("sh-triage-item"));
  assert.equal(triageItems.length, 1);
  assert.ok(triageItems[0].textContent.includes("1.5h/周"));

  const c2 = new FakeElement("div");
  renderCommandCenter(c2, store, { triageIdx: 1 }, { switchTab() {}, rerender() {}, startQuiz() {} });
  assert.ok(c2.find(n => n.classList.contains("sh-triage-item")).textContent.includes("2.5h/周"));

  const c3 = new FakeElement("div");
  renderCommandCenter(c3, store, { triageIdx: 2 }, { switchTab() {}, rerender() {}, startQuiz() {} });
  assert.ok(c3.find(n => n.classList.contains("sh-triage-item")).textContent.includes("1.2h/周（自定）"));

  // 在研卡：默认 0 常驻 <input>
  const activeRows = container.findAll(n => n.classList.contains("sh-item-row"));
  assert.equal(activeRows.length, 6);
  assert.equal(container.findAll(n => n.tagName === "INPUT" && n.type !== "checkbox").length, 0);
  const metaText = (idx) => activeRows[idx].find(n => n.classList.contains("sh-item-meta")).textContent;
  assert.ok(metaText(0).includes("1.5h/周") && !metaText(0).includes("区间上限"));
  assert.ok(metaText(1).includes("2.5h/周") && !metaText(1).includes("区间上限"));
  assert.ok(metaText(2).includes("2h/周") && !metaText(2).includes("区间上限"));
  assert.ok(metaText(3).includes("3h/周（区间上限）"));
  assert.ok(metaText(4).includes("3h/周（区间上限）") && !metaText(4).includes("自定"));
  assert.ok(metaText(5).includes("0h/周（自定）"));

  // 展开 a5 的工时抽屉后，NaN custom_weekly_hours 的输入框不应填 "NaN"
  const cEdit = new FakeElement("div");
  renderCommandCenter(cEdit, store, { editingHoursOppId: "a5" }, { switchTab() {}, rerender() {}, startQuiz() {} });
  const a5Input = cEdit.find(n => n.classList.contains("sh-input-hours"));
  assert.ok(a5Input);
  assert.equal(a5Input.value, "");
});

test("#18 OpportunityExplorer cards format weekly_hours consistently without undefinedh/周", () => {
  const opps = [
    makeOpp("e1", { weekly_hours: 1.5 }),
    makeOpp("e2", { weekly_hours: [2.5] }),
    makeOpp("e3", { weekly_hours: [2, 2] }),
    makeOpp("e4", { weekly_hours: [1, 3] }),
    makeOpp("e5", { weekly_hours: [null, 2] }),
    makeOpp("e6", { weekly_hours: [1, Infinity] }),
    makeOpp("e7", { weekly_hours: null }),
    makeOpp("e8", { weekly_hours: [1, 3], user: { custom_weekly_hours: 0 } }),
    makeOpp("e9", { weekly_hours: [1, 3], user: { custom_weekly_hours: NaN } }),
    makeOpp("e10", { weekly_hours: [1, 3], user: { custom_weekly_hours: Infinity } }),
  ];
  const store = makeStore(opps, { cap: 20 });
  const container = new FakeElement("div");
  renderOpportunityExplorer(container, store, { expStatus: "inbox" }, { switchTab() {}, rerender() {} });

  const cards = container.findAll(n => n.classList.contains("sh-opp-card"));
  assert.equal(cards.length, opps.length);
  assert.ok(!container.textContent.includes("undefinedh/周"));

  const line = (i) => cards[i].textContent;
  assert.ok(line(0).includes("1.5h/周"));
  assert.ok(line(1).includes("2.5h/周"));
  assert.ok(line(2).includes("2h/周"));
  assert.ok(line(3).includes("1—3h/周"));
  assert.ok(line(4).includes("2h/周"));
  assert.ok(line(5).includes("1h/周"));
  assert.ok(line(6).includes("· 待核 ·"));
  assert.ok(line(7).includes("0h/周（自定）"));
  assert.ok(line(8).includes("1—3h/周") && !line(8).includes("自定"));
  assert.ok(line(9).includes("1—3h/周") && !line(9).includes("自定"));
});

// ============================================================================
// Issue #19: runOpportunityAction 与两视图错误处理、确认态保持/清理
// ============================================================================

test("#19 runOpportunityAction handles true, false, readFailedPaths dedupe, and rejection", async () => {
  // 1. success
  {
    const store = makeStore([], { actImpl: async () => true });
    let okCalled = false;
    let failCalled = false;
    const res = await runOpportunityAction(store, "o1", "adopt", {}, {
      onSuccess: () => { okCalled = true; },
      onFailure: () => { failCalled = true; },
    });
    assert.equal(res, true);
    assert.equal(okCalled, true);
    assert.equal(failCalled, false);
    assert.equal(store.notices.length, 0);
  }

  // 2. return false without readFailedPaths -> notifies once
  {
    const store = makeStore([], { actImpl: async () => false });
    let okCalled = false;
    let failInfo = null;
    const res = await runOpportunityAction(store, "o1", "adopt", {}, {
      onSuccess: () => { okCalled = true; },
      onFailure: (info) => { failInfo = info; },
    });
    assert.equal(res, false);
    assert.equal(okCalled, false);
    assert.equal(failInfo?.alreadyNotified, false);
    assert.equal(store.notices.length, 1);
  }

  // 3. return false with readFailedPaths already recorded -> does not double notify
  {
    const store = makeStore([], {
      actImpl: async (_id, _a, _e, s) => {
        s.state.readFailedPaths["日报/data/opportunities.json"] = "JSON broken";
        return false;
      },
    });
    let failInfo = null;
    const res = await runOpportunityAction(store, "o1", "adopt", {}, {
      onFailure: (info) => { failInfo = info; },
    });
    assert.equal(res, false);
    assert.equal(failInfo?.alreadyNotified, true);
    assert.equal(store.notices.length, 0);
  }

  // 4. rejection -> caught, notifies even if readFailedPaths set, no unhandled rejection
  {
    const store = makeStore([], {
      actImpl: async (_id, _a, _e, s) => {
        s.state.readFailedPaths["日报/data/opportunities.json"] = "stale";
        throw new Error("disk full");
      },
    });
    let failInfo = null;
    const res = await runOpportunityAction(store, "o1", "adopt", {}, {
      onFailure: (info) => { failInfo = info; },
    });
    assert.equal(res, false);
    assert.equal(failInfo?.threw, true);
    assert.equal(failInfo?.alreadyNotified, false);
    assert.equal(store.notices.length, 1);
    assert.ok(store.notices[0].msg.includes("disk full"));
  }
});

test("#19 CommandCenter preserves confirmAdoptId/dismissingId on failure and clears them on success after emit()", async () => {
  const opps = [
    makeOpp("c1", { status: "inbox", weekly_hours: [4, 5] }),
    makeOpp("a1", { status: "active", weekly_hours: [1, 2], user: { custom_weekly_hours: 1 } }),
  ];

  let mode = "false";
  const store = makeStore(opps, {
    cap: 4,
    actImpl: async (oppId, action, _extra, s) => {
      if (mode === "false") return false;
      if (mode === "reject") throw new Error("write failed");
      // 模拟真实 store.actOnOpportunity：在 return true 之前同步调用 emit()
      if (action === "adopt") {
        s.state.opportunities = s.state.opportunities.map(o =>
          o.id === oppId ? { ...o, status: "active" } : o
        );
      }
      s.emit();
      return true;
    },
  });

  const uiState = { confirmAdoptId: "c1", dismissingId: "c1", editingHoursOppId: "a1" };
  const container = new FakeElement("div");
  const rerender = () => {
    container.empty();
    renderCommandCenter(container, store, uiState, { switchTab() {}, rerender, startQuiz() {} });
  };
  store.subscribe(rerender);
  rerender();

  // 1. confirmAdoptId 失败（return false）时保留
  const yesBtn1 = container.find(n => n.tagName === "BUTTON" && n.textContent.includes("仍要采纳"));
  assert.ok(yesBtn1);
  await yesBtn1.dispatch("click");
  assert.equal(uiState.confirmAdoptId, "c1");
  assert.equal(store.notices.length, 1);

  // 2. dismissingId 失败（reject）时保留，无 unhandled rejection
  mode = "reject";
  const chip1 = container.find(n => n.classList.contains("sh-chip-btn"));
  assert.ok(chip1);
  await chip1.dispatch("click");
  assert.equal(uiState.dismissingId, "c1");
  assert.equal(store.notices.length, 2);

  // 3. saveHours 失败时显示 inline errEl
  const whIn = container.find(n => n.classList.contains("sh-input-hours"));
  whIn.value = "2";
  const saveWhBtn = container.find(n => n.tagName === "BUTTON" && n.textContent.includes("保存工时"));
  await saveWhBtn.dispatch("click");
  const errEl = container.find(n => n.classList.contains("sh-inline-error"));
  assert.equal(errEl.style.display, "");
  assert.ok(errEl.textContent.includes("write failed"));

  // 4. resetWhBtn 失败时显示 inline errEl
  errEl.style.display = "none";
  errEl.textContent = "";
  const resetWhBtn = container.find(n => n.tagName === "BUTTON" && n.textContent.includes("恢复默认"));
  await resetWhBtn.dispatch("click");
  assert.equal(errEl.style.display, "");
  assert.ok(errEl.textContent.includes("write failed"));

  // 5. 成功时（emit 在 return true 之前触发）confirmAdoptId 与 dismissingId 均正确清理
  mode = "ok";
  const yesBtn2 = container.find(n => n.tagName === "BUTTON" && n.textContent.includes("仍要采纳"));
  await yesBtn2.dispatch("click");
  assert.equal(uiState.confirmAdoptId, null);

  // 恢复一条 inbox 测试 dismiss 成功（即使 emit 未移除条目也应清理确认态）
  store.state.opportunities = [makeOpp("c2", { status: "inbox", weekly_hours: [1, 2] })];
  uiState.dismissingId = "c2";
  store.actOnOpportunity = async () => {
    store.emit(); // 模拟 emit 触发重绘时 uiState.dismissingId 仍为 "c2"
    return true;
  };
  rerender();
  const chip2 = container.find(n => n.classList.contains("sh-chip-btn"));
  await chip2.dispatch("click");
  assert.equal(uiState.dismissingId, null);
  assert.equal(container.find(n => n.classList.contains("sh-reason-chips")), null);
});

test("#19 OpportunityExplorer preserves expConfirmAdoptId/expDismissId on failure and clears them on success after emit()", async () => {
  const opps = [makeOpp("x1", { status: "inbox", weekly_hours: [4, 5] })];
  let mode = "false";
  const store = makeStore(opps, {
    cap: 4,
    actImpl: async (_id, _action, _extra, s) => {
      if (mode === "false") return false;
      if (mode === "reject") throw new Error("io error");
      // 模拟 emit() 在 return true 之前同步触发，且条目尚未移出视图
      s.emit();
      return true;
    },
  });

  const uiState = {
    expStatus: "inbox",
    expConfirmAdoptId: "x1",
    expDismissId: "x1",
    expandedOppId: "x1",
  };
  const container = new FakeElement("div");
  const rerender = () => {
    container.empty();
    renderOpportunityExplorer(container, store, uiState, { switchTab() {}, rerender });
  };
  store.subscribe(rerender);
  rerender();

  // 1. expConfirmAdoptId 失败（false）时保留
  const yesBtn = container.find(n => n.tagName === "BUTTON" && n.textContent.includes("仍要采纳"));
  assert.ok(yesBtn);
  await yesBtn.dispatch("click");
  assert.equal(uiState.expConfirmAdoptId, "x1");
  assert.equal(store.notices.length, 1);

  // 2. expDismissId 失败（reject）时保留
  mode = "reject";
  const chip = container.find(n => n.classList.contains("sh-reason-chips"))
    .find(n => n.classList.contains("sh-chip-btn"));
  assert.ok(chip);
  await chip.dispatch("click");
  assert.equal(uiState.expDismissId, "x1");
  assert.equal(store.notices.length, 2);

  // 3. saveMeta 失败时显示 inline errEl
  const saveMetaBtn = container.find(n => n.tagName === "BUTTON" && n.textContent.includes("保存备注"));
  await saveMetaBtn.dispatch("click");
  const errEl = container.find(n => n.classList.contains("sh-inline-error"));
  assert.equal(errEl.style.display, "");
  assert.ok(errEl.textContent.includes("io error"));

  // 4. 成功（emit 先于 return true）后 expConfirmAdoptId 和 expDismissId 清理并刷新视图
  mode = "ok";
  const yesBtnOk = container.find(n => n.tagName === "BUTTON" && n.textContent.includes("仍要采纳"));
  await yesBtnOk.dispatch("click");
  assert.equal(uiState.expConfirmAdoptId, null);
  assert.equal(container.find(n => n.classList.contains("sh-confirm-bar")), null);

  const chipOk = container.find(n => n.classList.contains("sh-reason-chips"))
    .find(n => n.classList.contains("sh-chip-btn"));
  await chipOk.dispatch("click");
  assert.equal(uiState.expDismissId, null);
  assert.equal(container.find(n => n.classList.contains("sh-reason-chips")), null);
});

test("#59 OpportunityExplorer report and archive links stay bound to the right path after prepended morph", async () => {
  const opened = [];
  const store = makeStore([]);
  store.openFile = (p) => opened.push(p);
  store.state.reports = [
    { name: "速报-1229", path: "reports/1229.md", qualified: 1, conditional: 0 },
  ];
  store.state.archivedReports = [
    { name: "归档-1201", path: "reports/arch/1201.md" },
  ];

  const uiState = { expStatus: "inbox", expRepOpen: false };
  const liveContainer = new FakeElement("div");
  const renderOnce = () => {
    const stage = new FakeElement("div");
    renderOpportunityExplorer(stage, store, uiState, { switchTab() {}, rerender() {} });
    patchChildren(liveContainer, stage.children);
  };

  renderOnce();
  const origRepSec = liveContainer.find(n => n.getAttribute("data-key") === "exp-rep-sec");
  const orig1229Btn = liveContainer.find(n => n.getAttribute("data-key") === "rep-btn-reports/1229.md");
  const orig1201Btn = liveContainer.find(n => n.getAttribute("data-key") === "rep-arch-reports/arch/1201.md");
  assert.ok(origRepSec);
  assert.ok(orig1229Btn);
  assert.ok(orig1201Btn);

  // 将新一期速报与新归档插到 index 0 后执行 morph
  store.state.reports = [
    { name: "速报-1230", path: "reports/1230.md", qualified: 2, conditional: 1 },
    { name: "速报-1229", path: "reports/1229.md", qualified: 1, conditional: 0 },
  ];
  store.state.archivedReports = [
    { name: "归档-1202", path: "reports/arch/1202.md" },
    { name: "归档-1201", path: "reports/arch/1201.md" },
  ];
  renderOnce();

  const morphedRepSec = liveContainer.find(n => n.getAttribute("data-key") === "exp-rep-sec");
  const morphed1229Btn = liveContainer.find(n => n.getAttribute("data-key") === "rep-btn-reports/1229.md");
  const morphed1201Btn = liveContainer.find(n => n.getAttribute("data-key") === "rep-arch-reports/arch/1201.md");
  assert.equal(morphedRepSec, origRepSec, "details section should be reused by key");
  assert.equal(morphed1229Btn, orig1229Btn, "existing report button should be reused by key");
  assert.equal(morphed1201Btn, orig1201Btn, "existing archive button should be reused by key");

  morphedRepSec.open = true;
  await morphedRepSec.dispatch("toggle", { currentTarget: morphedRepSec });
  assert.equal(uiState.expRepOpen, true);

  const repBtns = liveContainer.findAll(n => (n.getAttribute("data-key") || "").startsWith("rep-btn-"));
  const archBtns = liveContainer.findAll(n => (n.getAttribute("data-key") || "").startsWith("rep-arch-"));
  for (const btn of repBtns) await btn.dispatch("click");
  for (const btn of archBtns) await btn.dispatch("click");

  assert.deepEqual(opened, [
    "reports/1230.md",
    "reports/1229.md",
    "reports/arch/1202.md",
    "reports/arch/1201.md",
  ]);
});

test("#63 CommandCenter exits custom hours editing mode on saveHours (number/empty) and resetWhBtn success after emit()", async () => {
  const calls = [];
  const opp = makeOpp("h1", { status: "active", weekly_hours: [2, 3], user: { custom_weekly_hours: 4 } });
  let shouldSucceed = true;
  const store = makeStore([opp], {
    actImpl: async (id, action, extra, s) => {
      calls.push({ id, action, extra });
      if (!shouldSucceed) return false;
      // 模拟 emit() 在 return true 之前同步触发
      s.emit();
      return true;
    },
  });

  const uiState = { calLayout: "compact", editingHoursOppId: "h1" };
  let rerenderCount = 0;
  const container = new FakeElement("div");
  const rerender = () => {
    rerenderCount += 1;
    container.empty();
    renderCommandCenter(container, store, uiState, { switchTab() {}, rerender });
  };
  store.subscribe(rerender);
  rerender();

  // 1. 失败时保留编辑态
  shouldSucceed = false;
  let whIn = container.find(n => n.classList.contains("sh-input-hours"));
  let saveBtn = container.find(n => n.tagName === "BUTTON" && n.textContent.includes("保存工时"));
  assert.ok(whIn && saveBtn);
  whIn.value = "2.5";
  await saveBtn.dispatch("click");
  assert.equal(uiState.editingHoursOppId, "h1");
  assert.ok(container.find(n => n.classList.contains("sh-input-hours")));

  // 2. 数字保存成功（emit 先于 return true）后退出编辑态并触发 rerender
  shouldSucceed = true;
  const beforeNumRerender = rerenderCount;
  whIn = container.find(n => n.classList.contains("sh-input-hours"));
  saveBtn = container.find(n => n.tagName === "BUTTON" && n.textContent.includes("保存工时"));
  whIn.value = "2.5";
  await saveBtn.dispatch("click");
  assert.equal(uiState.editingHoursOppId, null);
  assert.ok(rerenderCount > beforeNumRerender);
  assert.equal(container.find(n => n.classList.contains("sh-input-hours")), null);
  assert.deepEqual(calls[calls.length - 1], { id: "h1", action: "update-meta", extra: { custom_weekly_hours: 2.5 } });

  // 3. 空值清空保存成功后退出编辑态并触发 rerender
  uiState.editingHoursOppId = "h1";
  rerender();
  const beforeEmptyRerender = rerenderCount;
  whIn = container.find(n => n.classList.contains("sh-input-hours"));
  saveBtn = container.find(n => n.tagName === "BUTTON" && n.textContent.includes("保存工时"));
  whIn.value = "   ";
  await saveBtn.dispatch("click");
  assert.equal(uiState.editingHoursOppId, null);
  assert.ok(rerenderCount > beforeEmptyRerender);
  assert.equal(container.find(n => n.classList.contains("sh-input-hours")), null);
  assert.deepEqual(calls[calls.length - 1], { id: "h1", action: "update-meta", extra: { custom_weekly_hours: null } });

  // 4. resetWhBtn 恢复默认成功后退出编辑态并触发 rerender
  uiState.editingHoursOppId = "h1";
  rerender();
  const beforeResetRerender = rerenderCount;
  const resetBtn = container.find(n => n.tagName === "BUTTON" && n.textContent.includes("恢复默认"));
  assert.ok(resetBtn);
  await resetBtn.dispatch("click");
  assert.equal(uiState.editingHoursOppId, null);
  assert.ok(rerenderCount > beforeResetRerender);
  assert.equal(container.find(n => n.classList.contains("sh-input-hours")), null);
  assert.deepEqual(calls[calls.length - 1], { id: "h1", action: "update-meta", extra: { custom_weekly_hours: null } });
});
