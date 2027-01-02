import test from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";

// ---- Mock obsidian module BEFORE importing ReviewDeck.js ----
const notices = [];

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "obsidian") {
      return { url: "mock:obsidian", shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url === "mock:obsidian") {
      return {
        format: "module",
        shortCircuit: true,
        source: `
          export class Notice {
            constructor(message, timeout) {
              globalThis.__STUDY_HUB_TEST_NOTICES__.push({ message, timeout });
            }
          }
          export class Component {
            load() {}
            unload() {}
          }
          export const MarkdownRenderer = {
            render: async (_app, md, container) => {
              if (container) container.textContent = String(md || "");
            },
          };
        `,
      };
    }
    return nextLoad(url, context);
  },
});

globalThis.__STUDY_HUB_TEST_NOTICES__ = notices;

// ---- Lightweight DOM mock ----
class FakeElement {
  constructor(tagName) {
    this.tagName = String(tagName || "div").toUpperCase();
    this.className = "";
    this._innerHTML = "";
    this.textContent = "";
    this.value = "";
    this.type = "";
    this.placeholder = "";
    this.min = "";
    this.max = "";
    this.step = "";
    this.selected = false;
    this.disabled = false;
    this.children = [];
    this.listeners = new Map();
  }

  get innerHTML() {
    return this._innerHTML;
  }

  set innerHTML(val) {
    this._innerHTML = String(val ?? "");
  }

  appendChild(child) {
    if (child) this.children.push(child);
    return child;
  }

  addEventListener(event, handler) {
    if (!this.listeners.has(event)) {
      this.listeners.set(event, []);
    }
    this.listeners.get(event).push(handler);
  }

  trigger(event) {
    const handlers = this.listeners.get(event) || [];
    const results = handlers.map((fn) => fn({ target: this, currentTarget: this }));
    return Promise.all(results);
  }

  get label() {
    return this.textContent || this._innerHTML;
  }

  findAll(predicate, acc = []) {
    if (predicate(this)) acc.push(this);
    for (const child of this.children) {
      if (child instanceof FakeElement) {
        child.findAll(predicate, acc);
      }
    }
    return acc;
  }

  findButtonByText(text) {
    const found = this.findAll(
      (node) => node.tagName === "BUTTON" && node.label.includes(text)
    );
    assert.equal(found.length, 1, `expected exactly 1 button matching "${text}", got ${found.length}`);
    return found[0];
  }

  findInput() {
    const found = this.findAll((node) => node.tagName === "INPUT");
    assert.equal(found.length, 1, `expected exactly 1 input, got ${found.length}`);
    return found[0];
  }
}

globalThis.document = {
  createElement(tag) {
    return new FakeElement(tag);
  },
  body: {
    classList: {
      contains: () => false,
    },
  },
};

const { renderReviewDeck } = await import("../src/views/ReviewDeck.js");
const { patchChildren } = await import("../src/domPatch.js");
const obsidianApi = await import("obsidian");

function flushNotices() {
  notices.length = 0;
}

function createQuestions(ids) {
  return ids.map((id, i) => ({
    id,
    section: "第一章",
    number: String(i + 1),
    priority: "normal",
    stem: `题干 ${id}`,
    answer: `答案 ${id}`,
  }));
}

function makeQuizStore({ questions = {}, markQuestionState = async () => true } = {}) {
  const store = {
    app: {},
    questionCache: new Map(),
    state: {
      today: "2026-12-30",
      clozeMode: false,
      courses: [],
      mockTimer: { active: false },
      studyProgress: {
        questions,
        mockRuns: [],
      },
    },
    async markQuestionState(id, st, opts) {
      return markQuestionState(id, st, opts, store);
    },
  };
  return store;
}

function makeQuizUiState({ questions, filter = "all", index = 0, revealed = true }) {
  return {
    quiz: {
      active: true,
      course: "测试课程",
      displayName: "测试课程",
      sourcePath: "复习/测试课程/questions/刷题总汇.md",
      allQuestions: questions,
      filter,
      section: "全部",
      shuffledOrder: null,
      index,
      revealed,
      ratingPending: false,
    },
  };
}

function createQuizHarness({ ids, initialStates, index, filter = "wrong", markQuestionState }) {
  const questions = createQuestions(ids);
  const progressQuestions = {};
  for (const [id, state] of Object.entries(initialStates)) {
    progressQuestions[id] = { state, attempts: 1 };
  }

  const store = makeQuizStore({ questions: progressQuestions, markQuestionState });
  const uiState = makeQuizUiState({ questions, filter, index, revealed: true });

  let rerenderCount = 0;
  const callbacks = {
    rerender() {
      rerenderCount++;
    },
    toggleCloze() {},
    startQuiz() {},
  };

  const container = new FakeElement("div");
  renderReviewDeck(container, store, uiState, callbacks, obsidianApi);

  const buttons = {
    mastered: container.findButtonByText("1 会了"),
    fuzzy: container.findButtonByText("2 模糊"),
    wrong: container.findButtonByText("3 错题重练"),
    prev: container.findButtonByText("上一题"),
    next: container.findButtonByText("跳过"),
  };

  return {
    container,
    store,
    uiState,
    buttons,
    getRerenderCount: () => rerenderCount,
  };
}

function createMockTimerHarness({ mockTimer, recordMockRun, clearMockTimer, mockConfirmCancel = true }) {
  const store = {
    app: {},
    questionCache: new Map(),
    state: {
      today: "2026-12-30",
      clozeMode: false,
      courses: [],
      mockTimer: {
        active: true,
        course: "高数",
        displayName: "高等数学",
        path: "复习/高数/questions/全真模拟卷.md",
        durationSec: 7200,
        fullScore: 100,
        startedAt: Date.now() - 600_000,
        pausedElapsed: 0,
        running: true,
        alertedZero: false,
        ...mockTimer,
      },
      studyProgress: {
        questions: {},
        mockRuns: [],
      },
    },
    openFile() {},
    updateMockTimer: async () => {},
    recordMockRun: async (...args) => recordMockRun(...args),
    clearMockTimer: async (...args) => clearMockTimer(...args),
  };

  const uiState = {
    mockConfirmCancel,
    mockOverwriteCourse: null,
    quiz: null,
  };

  const callbacks = {
    rerender() {},
    toggleCloze() {},
    startQuiz() {},
  };

  const container = new FakeElement("div");
  renderReviewDeck(container, store, uiState, callbacks, obsidianApi);

  return {
    container,
    store,
    uiState,
    scoreInput: container.findInput(),
    finishBtn: container.findButtonByText("交卷记录"),
  };
}

// ---- Issue #8: rating write failures ----

test("ReviewDeck #8: keeps question, revealed state, and re-enables all 5 buttons when markQuestionState returns false", async () => {
  flushNotices();
  let disabledSnapshot = null;

  const h = createQuizHarness({
    ids: ["A", "B", "C"],
    initialStates: { A: "wrong", B: "wrong", C: "wrong" },
    index: 1,
    filter: "all",
    markQuestionState: async () => {
      disabledSnapshot = Object.values(h.buttons).map((b) => b.disabled);
      return false;
    },
  });

  await h.buttons.mastered.trigger("click");

  assert.deepEqual(disabledSnapshot, [true, true, true, true, true], "all 5 buttons should disable while saving");
  assert.equal(h.uiState.quiz.index, 1, "index must stay unchanged on false");
  assert.equal(h.uiState.quiz.revealed, true, "revealed must stay true on false");
  assert.equal(h.uiState.quiz.ratingPending, false, "ratingPending must reset in finally");
  assert.equal(h.getRerenderCount(), 0, "must not rerender on failure");
  for (const [name, btn] of Object.entries(h.buttons)) {
    assert.equal(btn.disabled, false, `button "${name}" must be re-enabled`);
  }
});

test("ReviewDeck #8: shows Notice, keeps state, and re-enables all 5 buttons when markQuestionState rejects", async () => {
  flushNotices();

  const h = createQuizHarness({
    ids: ["A", "B", "C"],
    initialStates: { A: "wrong", B: "wrong", C: "wrong" },
    index: 0,
    filter: "all",
    markQuestionState: async () => {
      throw new Error("disk write failed");
    },
  });

  await h.buttons.fuzzy.trigger("click");

  assert.equal(notices.length, 1);
  assert.equal(notices[0].message, "保存刷题进度失败，请稍后重试");
  assert.equal(notices[0].timeout, 5000);
  assert.equal(h.uiState.quiz.index, 0);
  assert.equal(h.uiState.quiz.revealed, true);
  assert.equal(h.uiState.quiz.ratingPending, false);
  assert.equal(h.getRerenderCount(), 0);
  for (const [name, btn] of Object.entries(h.buttons)) {
    assert.equal(btn.disabled, false, `button "${name}" must be re-enabled`);
  }
});

test("ReviewDeck #8: advances question and rerenders when markQuestionState returns true", async () => {
  flushNotices();

  const h = createQuizHarness({
    ids: ["A", "B", "C"],
    initialStates: { A: "wrong", B: "wrong", C: "wrong" },
    index: 0,
    filter: "all",
    markQuestionState: recordQuestionState,
  });

  await h.buttons.mastered.trigger("click");

  assert.equal(h.uiState.quiz.index, 1);
  assert.equal(h.uiState.quiz.revealed, false);
  assert.equal(h.uiState.quiz.ratingPending, false);
  assert.equal(h.getRerenderCount(), 1);
  assert.equal(notices.length, 0);
});

async function recordQuestionState(id, st, _opts, store) {
  store.state.studyProgress.questions[id] = { state: st, attempts: 2 };
  return true;
}

// ---- Issue #20: filtered deck wrap-around on removal ----

test("ReviewDeck #20: removing last item C in filtered deck [A, B, C] wraps index to 0", async () => {
  const h = createQuizHarness({
    ids: ["A", "B", "C"],
    initialStates: { A: "wrong", B: "wrong", C: "wrong" },
    index: 2,
    filter: "wrong",
    markQuestionState: recordQuestionState,
  });

  await h.buttons.mastered.trigger("click");

  assert.equal(h.uiState.quiz.index, 0);
  assert.equal(h.uiState.quiz.revealed, false);
  assert.equal(h.getRerenderCount(), 1);
});

test("ReviewDeck #20: removing middle item B in filtered deck [A, B, C] keeps index at 1", async () => {
  const h = createQuizHarness({
    ids: ["A", "B", "C"],
    initialStates: { A: "wrong", B: "wrong", C: "wrong" },
    index: 1,
    filter: "wrong",
    markQuestionState: recordQuestionState,
  });

  await h.buttons.mastered.trigger("click");

  assert.equal(h.uiState.quiz.index, 1);
  assert.equal(h.uiState.quiz.revealed, false);
  assert.equal(h.getRerenderCount(), 1);
});

test("ReviewDeck #20: removing first item A in filtered deck [A, B, C] keeps index at 0", async () => {
  const h = createQuizHarness({
    ids: ["A", "B", "C"],
    initialStates: { A: "wrong", B: "wrong", C: "wrong" },
    index: 0,
    filter: "wrong",
    markQuestionState: recordQuestionState,
  });

  await h.buttons.mastered.trigger("click");

  assert.equal(h.uiState.quiz.index, 0);
  assert.equal(h.uiState.quiz.revealed, false);
  assert.equal(h.getRerenderCount(), 1);
});

test("ReviewDeck #20: removing single item [A] sets index to 0", async () => {
  const h = createQuizHarness({
    ids: ["A"],
    initialStates: { A: "wrong" },
    index: 0,
    filter: "wrong",
    markQuestionState: recordQuestionState,
  });

  await h.buttons.mastered.trigger("click");

  assert.equal(h.uiState.quiz.index, 0);
  assert.equal(h.uiState.quiz.revealed, false);
  assert.equal(h.getRerenderCount(), 1);
});

test("ReviewDeck #20: rating last item C while keeping it in filtered deck also wraps to 0", async () => {
  const h = createQuizHarness({
    ids: ["A", "B", "C"],
    initialStates: { A: "wrong", B: "wrong", C: "wrong" },
    index: 2,
    filter: "wrong",
    markQuestionState: recordQuestionState,
  });

  await h.buttons.fuzzy.trigger("click");

  assert.equal(h.uiState.quiz.index, 0);
  assert.equal(h.uiState.quiz.revealed, false);
  assert.equal(h.getRerenderCount(), 1);
});

// ---- Issue #9: mock exam finish ordering & failure handling ----

test("ReviewDeck #9: does not clear timer or confirm flag when recordMockRun returns false", async () => {
  flushNotices();
  let clearCalls = 0;

  const h = createMockTimerHarness({
    recordMockRun: async () => false,
    clearMockTimer: async () => {
      clearCalls++;
    },
    mockConfirmCancel: true,
  });

  h.scoreInput.value = "88";
  await h.finishBtn.trigger("click");

  assert.equal(clearCalls, 0);
  assert.equal(h.finishBtn.disabled, false);
  assert.equal(h.uiState.mockConfirmCancel, true);
});

test("ReviewDeck #9: notifies, re-enables button, and keeps timer when recordMockRun rejects", async () => {
  flushNotices();
  let clearCalls = 0;

  const h = createMockTimerHarness({
    recordMockRun: async () => {
      throw new Error("adapter write error");
    },
    clearMockTimer: async () => {
      clearCalls++;
    },
    mockConfirmCancel: true,
  });

  h.scoreInput.value = "90";
  await h.finishBtn.trigger("click");

  assert.equal(notices.length, 1);
  assert.equal(notices[0].message, "保存模考记录失败，请稍后重试");
  assert.equal(notices[0].timeout, 5000);
  assert.equal(clearCalls, 0);
  assert.equal(h.finishBtn.disabled, false);
  assert.equal(h.uiState.mockConfirmCancel, true);
});

test("ReviewDeck #9: calls recordMockRun BEFORE clearMockTimer on success", async () => {
  flushNotices();
  const order = [];
  let recordedArgs = null;

  const h = createMockTimerHarness({
    recordMockRun: async (...args) => {
      order.push("record");
      recordedArgs = args;
      return true;
    },
    clearMockTimer: async () => {
      order.push("clear");
    },
    mockConfirmCancel: true,
  });

  h.scoreInput.value = "92.5";
  await h.finishBtn.trigger("click");

  assert.deepEqual(order, ["record", "clear"]);
  assert.equal(recordedArgs[0], "高数");
  assert.equal(typeof recordedArgs[1], "number");
  assert.equal(recordedArgs[2], 92.5);
  assert.equal(recordedArgs[3], 100);
  assert.equal(h.uiState.mockConfirmCancel, false);
});

test("ReviewDeck #9: handles clearMockTimer rejection without leaving finishBtn stuck", async () => {
  flushNotices();

  const h = createMockTimerHarness({
    recordMockRun: async () => true,
    clearMockTimer: async () => {
      throw new Error("saveData failed");
    },
    mockConfirmCancel: true,
  });

  h.scoreInput.value = "85";
  await h.finishBtn.trigger("click");

  assert.equal(h.uiState.mockConfirmCancel, false);
  assert.equal(h.finishBtn.disabled, false);
  assert.equal(notices.length, 1);
  assert.match(notices[0].message, /清除模考计时器失败/);
});

test("ReviewDeck #9: ignores invalid score without disabling button or writing", async () => {
  flushNotices();
  let recordCalls = 0;
  let clearCalls = 0;

  const h = createMockTimerHarness({
    recordMockRun: async () => {
      recordCalls++;
      return true;
    },
    clearMockTimer: async () => {
      clearCalls++;
    },
  });

  h.scoreInput.value = "120";
  await h.finishBtn.trigger("click");

  assert.equal(recordCalls, 0);
  assert.equal(clearCalls, 0);
  assert.equal(h.finishBtn.disabled, false);
  assert.equal(notices.length, 1);
});

test("ReviewDeck #9: rapid double-click does not record duplicate mock runs", async () => {
  flushNotices();
  let recordCalls = 0;
  let clearCalls = 0;
  let resolveRecord = null;

  const h = createMockTimerHarness({
    recordMockRun: () =>
      new Promise((resolve) => {
        recordCalls++;
        resolveRecord = resolve;
      }),
    clearMockTimer: async () => {
      clearCalls++;
    },
  });

  h.scoreInput.value = "95";
  const p1 = h.finishBtn.trigger("click");
  const p2 = h.finishBtn.trigger("click");

  assert.equal(h.finishBtn.disabled, true);
  assert.equal(recordCalls, 1);
  assert.equal(clearCalls, 0);

  resolveRecord(true);
  await Promise.all([p1, p2]);

  assert.equal(recordCalls, 1);
  assert.equal(clearCalls, 1);
});

// ---- Issue #43: unknown / prototype-key / non-string question state fallback ----

function renderQuizMetaHtml(stateValue, { hasEntry = true } = {}) {
  const questions = createQuestions(["Q1"]);
  const progressQuestions = hasEntry ? { Q1: { state: stateValue, attempts: 1 } } : {};
  const store = makeQuizStore({ questions: progressQuestions });
  const uiState = makeQuizUiState({ questions, revealed: false });
  const container = new FakeElement("div");
  renderReviewDeck(
    container,
    store,
    uiState,
    { rerender() {}, toggleCloze() {}, startQuiz() {} },
    obsidianApi
  );
  const metaEls = container.findAll((node) => node.className === "sh-quiz-meta");
  assert.equal(metaEls.length, 1, "expected exactly 1 sh-quiz-meta element");
  return metaEls[0].innerHTML;
}

test("ReviewDeck #43: falls back to sh-pill-muted and 未刷 for unknown, prototype, and non-string states", () => {
  const invalidStates = [
    "unknown",
    "",
    "MASTERED",
    "toString",
    "constructor",
    "__proto__",
    "valueOf",
    null,
    undefined,
    0,
    123,
    false,
    {},
    ["mastered"],
  ];

  for (const badState of invalidStates) {
    const html = renderQuizMetaHtml(badState);
    assert.match(
      html,
      /<span class="sh-pill sh-pill-muted">未刷<\/span>/,
      `state ${String(badState)} should render muted 未刷 badge, got: ${html}`
    );
    assert.ok(!html.includes("undefined"), `state ${String(badState)} must not render undefined: ${html}`);
    assert.ok(!html.includes("sh-pill-undefined"), `state ${String(badState)} must not render sh-pill-undefined: ${html}`);
    assert.ok(!/function\s*\(/i.test(html), `state ${String(badState)} must not leak function source: ${html}`);
  }

  const missingHtml = renderQuizMetaHtml(undefined, { hasEntry: false });
  assert.match(missingHtml, /<span class="sh-pill sh-pill-muted">未刷<\/span>/);
  assert.ok(!missingHtml.includes("undefined"));
});

test("ReviewDeck #43: preserves expected pill tone and label for all valid question states", () => {
  const expected = [
    ["mastered", "pine", "已掌握"],
    ["fuzzy", "ochre", "模糊"],
    ["wrong", "cinnabar", "错题"],
    ["unseen", "muted", "未刷"],
  ];
  for (const [state, tone, label] of expected) {
    const html = renderQuizMetaHtml(state);
    assert.match(
      html,
      new RegExp(`<span class="sh-pill sh-pill-${tone}">${label}</span>`),
      `state "${state}" should render sh-pill-${tone} ${label}, got: ${html}`
    );
  }
});

// ---- Issue #44: MarkdownRenderer.render sync throw / async rejection / undefined return ----

async function flushAsyncRejections() {
  await new Promise((resolve) => setImmediate(resolve));
  await new Promise((resolve) => setImmediate(resolve));
}

function createMarkdownRenderHarness(renderFn, { revealed = true } = {}) {
  const questions = createQuestions(["Q1"]);
  const store = makeQuizStore();
  const uiState = makeQuizUiState({ questions, revealed });
  const customObsidianApi = {
    Component: obsidianApi.Component,
    MarkdownRenderer: { render: renderFn },
  };
  const container = new FakeElement("div");
  renderReviewDeck(
    container,
    store,
    uiState,
    { rerender() {}, toggleCloze() {}, startQuiz() {} },
    customObsidianApi
  );
  return container;
}

function trackWarningsAndRejections(t) {
  const warnings = [];
  const unhandled = [];
  const origWarn = console.warn;
  console.warn = (...args) => {
    warnings.push(args);
  };
  const onUnhandled = (reason) => {
    unhandled.push(reason);
  };
  process.on("unhandledRejection", onUnhandled);
  t.after(() => {
    console.warn = origWarn;
    process.off("unhandledRejection", onUnhandled);
  });
  return { warnings, unhandled };
}

test("ReviewDeck #44: catches async rejection from MarkdownRenderer.render for stem and revealed answer", async (t) => {
  const { warnings, unhandled } = trackWarningsAndRejections(t);
  let calls = 0;

  const container = createMarkdownRenderHarness(
    async (_app, md) => {
      calls++;
      throw new Error(`async fail: ${md}`);
    },
    { revealed: true }
  );

  await flushAsyncRejections();

  assert.equal(calls, 2, "render should be called for both stem and answer");
  assert.equal(unhandled.length, 0, "must not produce unhandledRejection");
  assert.equal(warnings.length, 2, "both rejections should be logged via console.warn");
  for (const args of warnings) {
    assert.equal(args[0], "[study-hub] MarkdownRenderer.render failed:");
    assert.ok(args[1] instanceof Error);
  }
  assert.ok(container.findButtonByText("1 会了"));
  assert.ok(container.findButtonByText("2 模糊"));
  assert.ok(container.findButtonByText("3 错题重练"));
  assert.ok(container.findButtonByText("上一题"));
  assert.ok(container.findButtonByText("跳过"));
});

test("ReviewDeck #44: catches async rejection when answer is hidden and still renders reveal button", async (t) => {
  const { warnings, unhandled } = trackWarningsAndRejections(t);

  const container = createMarkdownRenderHarness(
    () => Promise.reject(new Error("stem async fail")),
    { revealed: false }
  );

  await flushAsyncRejections();

  assert.equal(unhandled.length, 0);
  assert.equal(warnings.length, 1);
  assert.equal(warnings[0][0], "[study-hub] MarkdownRenderer.render failed:");
  assert.ok(container.findButtonByText("展开答案（空格 Space）"));
  assert.ok(container.findButtonByText("上一题"));
  assert.ok(container.findButtonByText("跳过"));
});

test("ReviewDeck #44: catches synchronous throw from MarkdownRenderer.render without aborting dock render", async (t) => {
  const { warnings, unhandled } = trackWarningsAndRejections(t);
  let calls = 0;

  const container = createMarkdownRenderHarness(
    (_app, md) => {
      calls++;
      throw new Error(`sync throw: ${md}`);
    },
    { revealed: true }
  );

  await flushAsyncRejections();

  assert.equal(calls, 2);
  assert.equal(unhandled.length, 0);
  assert.equal(warnings.length, 2);
  for (const args of warnings) {
    assert.equal(args[0], "[study-hub] MarkdownRenderer.render failed:");
    assert.match(args[1].message, /^sync throw:/);
  }
  assert.ok(container.findButtonByText("1 会了"));
  assert.ok(container.findButtonByText("2 模糊"));
  assert.ok(container.findButtonByText("3 错题重练"));
  assert.ok(container.findButtonByText("上一题"));
  assert.ok(container.findButtonByText("跳过"));
});

test("ReviewDeck #44: handles undefined return from MarkdownRenderer.render cleanly", async (t) => {
  const { warnings, unhandled } = trackWarningsAndRejections(t);
  let calls = 0;

  const container = createMarkdownRenderHarness(
    () => {
      calls++;
      return undefined;
    },
    { revealed: true }
  );

  await flushAsyncRejections();

  assert.equal(calls, 2);
  assert.equal(unhandled.length, 0);
  assert.equal(warnings.length, 0);
  assert.ok(container.findButtonByText("1 会了"));
  assert.ok(container.findButtonByText("2 模糊"));
  assert.ok(container.findButtonByText("3 错题重练"));
  assert.ok(container.findButtonByText("上一题"));
  assert.ok(container.findButtonByText("跳过"));
});

// ---- Issue #58: mock timer bar morph reuse & live state / live DOM reads ----

class MorphElement {
  constructor(tag) {
    this.nodeType = 1;
    this.tagName = String(tag || "div").toUpperCase();
    this.parentNode = null;
    this.children = [];
    this.childNodes = [];
    this._attrs = new Map();
    this.dataset = {};
    this._text = "";
    this._innerHTML = "";
    this.type = "";
    this.value = "";
    this.checked = false;
    this.disabled = false;
    this.open = false;
    this.placeholder = "";
    this.min = "";
    this.max = "";
    this.step = "";
    this._listeners = new Map();
    this.listenerAddCount = 0;
  }

  get parentElement() {
    return this.parentNode && this.parentNode.nodeType === 1 ? this.parentNode : null;
  }

  get className() {
    return this._attrs.get("class") || "";
  }
  set className(v) {
    if (v) this._attrs.set("class", String(v));
    else this._attrs.delete("class");
  }

  get innerHTML() {
    return this._innerHTML || this._text;
  }
  set innerHTML(v) {
    const s = String(v ?? "");
    this._innerHTML = s;
    this._text = s;
    this.children = [];
    this.childNodes = [];
  }

  get textContent() {
    if (this.children.length === 0) return this._text;
    return this.children.map((c) => c.textContent).join("");
  }
  set textContent(v) {
    const s = String(v ?? "");
    this._text = s;
    this._innerHTML = "";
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

  get lastChild() {
    return this.childNodes[this.childNodes.length - 1] || null;
  }

  setAttribute(name, val) {
    const s = String(val);
    this._attrs.set(name, s);
    if (name === "data-key") this.dataset.key = s;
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
      p.children = p.children.filter((c) => c !== node);
      p.childNodes = p.childNodes.filter((c) => c !== node);
      node.parentNode = null;
    }
  }

  appendChild(child) {
    if (!child) return child;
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

  replaceChild(next, cur) {
    const idx = this.childNodes.indexOf(cur);
    if (idx === -1) return this.appendChild(next);
    this._detach(next);
    cur.parentNode = null;
    next.parentNode = this;
    this.childNodes[idx] = next;
    this.children = this.childNodes.filter((n) => n.nodeType === 1);
    return cur;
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
    if (this._innerHTML !== other._innerHTML) return false;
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

  trigger(type) {
    const handlers = this._listeners.get(type) || [];
    return Promise.all(handlers.map((fn) => fn({ target: this, currentTarget: this })));
  }

  findAll(predicate, acc = []) {
    if (predicate(this)) acc.push(this);
    for (const child of this.children) {
      child.findAll(predicate, acc);
    }
    return acc;
  }

  querySelector(selector) {
    const tag = String(selector || "").trim().toUpperCase();
    for (const child of this.children) {
      if (child.tagName === tag) return child;
      const nested = child.querySelector(selector);
      if (nested) return nested;
    }
    return null;
  }

  findButtonByText(text) {
    const found = this.findAll(
      (node) => node.tagName === "BUTTON" && node.textContent.includes(text)
    );
    assert.equal(found.length, 1, `expected exactly 1 button matching "${text}", got ${found.length}`);
    return found[0];
  }

  findInput() {
    const found = this.findAll((node) => node.tagName === "INPUT");
    assert.equal(found.length, 1, `expected exactly 1 input, got ${found.length}`);
    return found[0];
  }
}

function createMorphReviewHarness(t, { mockTimer, courses = [], mockRuns = [], recordMockRun, clearMockTimer, openFile } = {}) {
  const prevDoc = globalThis.document;
  globalThis.document = {
    activeElement: null,
    createElement: (tag) => new MorphElement(tag),
    body: { classList: { contains: () => false } },
  };
  t.after(() => {
    globalThis.document = prevDoc;
  });

  const liveContainer = new MorphElement("div");
  const openedFiles = [];
  const timerUpdates = [];
  const recordedRuns = [];
  let clearCalls = 0;

  const store = {
    app: {},
    questionCache: new Map(),
    state: {
      today: "2026-12-30",
      clozeMode: false,
      courses,
      mockTimer: {
        active: true,
        course: "高数",
        displayName: "高等数学",
        path: "复习/高数/questions/全真模拟卷.md",
        durationSec: 7200,
        fullScore: 100,
        startedAt: Date.now() - 300_000,
        pausedElapsed: 0,
        running: true,
        alertedZero: false,
        ...mockTimer,
      },
      studyProgress: {
        questions: {},
        mockRuns,
      },
    },
    async getMockMeta() {
      return { durationMinutes: 120, fullScore: 100 };
    },
    openFile(path, opts) {
      openedFiles.push({ path, opts });
      if (openFile) openFile(path, opts);
    },
    async setMockTimer(next) {
      store.state.mockTimer = { ...next };
      rerender();
    },
    async updateMockTimer(patch) {
      timerUpdates.push(patch);
      store.state.mockTimer = { ...store.state.mockTimer, ...patch };
      rerender();
    },
    async recordMockRun(...args) {
      recordedRuns.push(args);
      if (recordMockRun) return recordMockRun(...args);
      return true;
    },
    async clearMockTimer() {
      clearCalls++;
      if (clearMockTimer) return clearMockTimer();
      store.state.mockTimer = { active: false };
      rerender();
    },
  };

  const uiState = {
    mockConfirmCancel: false,
    mockOverwriteCourse: null,
    quiz: null,
  };

  const callbacks = {
    rerender,
    toggleCloze() {},
    startQuiz() {},
  };

  function rerender() {
    const scratch = new MorphElement("div");
    renderReviewDeck(scratch, store, uiState, callbacks, obsidianApi);
    patchChildren(liveContainer, scratch.children);
  }

  rerender();

  return {
    liveContainer,
    store,
    uiState,
    openedFiles,
    timerUpdates,
    recordedRuns,
    getClearCalls: () => clearCalls,
    rerender,
  };
}

test("ReviewDeck #58: pause -> morph -> resume toggles button label and restores running without clobbering pausedElapsed", async (t) => {
  const realNow = Date.now;
  let nowMs = 1_700_000_000_000;
  Date.now = () => nowMs;
  t.after(() => {
    Date.now = realNow;
  });

  const h = createMorphReviewHarness(t, {
    mockTimer: {
      startedAt: nowMs - 125_000,
      pausedElapsed: 0,
      running: true,
    },
    mockRuns: [{ course: "高数", date: "2026-12-20", elapsedSec: 3600, score: 88, fullScore: 100 }],
  });

  const initialBar = h.liveContainer.findAll((n) => n.tagName === "SECTION" && n.getAttribute("data-key") === "mock-timer-bar")[0];
  const initialHist = h.liveContainer.findAll((n) => n.tagName === "SECTION" && n.getAttribute("data-key") === "mock-history")[0];
  assert.ok(initialBar, "mock timer bar must carry data-key=mock-timer-bar");
  assert.ok(initialHist, "mock history card must carry data-key=mock-history");

  const pauseBtn = h.liveContainer.findButtonByText("暂停");
  assert.equal(pauseBtn.listenerAddCount, 1, "managed handler should register a single native listener");

  // Advance 5s and click Pause -> triggers updateMockTimer -> morph
  nowMs += 5_000;
  await pauseBtn.trigger("click");

  assert.equal(h.timerUpdates.length, 1);
  assert.deepEqual(h.timerUpdates[0], { pausedElapsed: 130, running: false });
  assert.equal(h.store.state.mockTimer.running, false);
  assert.equal(h.store.state.mockTimer.pausedElapsed, 130);

  const barAfterPause = h.liveContainer.findAll((n) => n.tagName === "SECTION" && n.getAttribute("data-key") === "mock-timer-bar")[0];
  assert.equal(barAfterPause, initialBar, "keyed mock timer bar DOM node must be reused on morph");

  const resumeBtn = h.liveContainer.findButtonByText("继续");
  assert.equal(resumeBtn, pauseBtn, "pause/resume button node is reused via morph");
  assert.equal(resumeBtn.listenerAddCount, 1, "morph must not stack duplicate listeners");

  // Wait 60s while paused, then click Resume -> must take resume branch and preserve pausedElapsed
  nowMs += 60_000;
  await resumeBtn.trigger("click");

  assert.equal(h.timerUpdates.length, 2);
  assert.deepEqual(h.timerUpdates[1], { startedAt: nowMs, running: true });
  assert.equal(h.store.state.mockTimer.running, true);
  assert.equal(h.store.state.mockTimer.pausedElapsed, 130, "resume must not overwrite pausedElapsed");
  assert.equal(h.liveContainer.findButtonByText("暂停"), pauseBtn);

  // Clearing mockTimer with mockRuns present must drop only mock-timer-bar and keep mock-history intact
  await h.store.clearMockTimer();
  const sectionsAfterClear = h.liveContainer.findAll((n) => n.tagName === "SECTION");
  assert.equal(sectionsAfterClear.length, 1);
  assert.equal(sectionsAfterClear[0], initialHist);
  assert.equal(sectionsAfterClear[0].getAttribute("data-key"), "mock-history");
});

test("ReviewDeck #58: finishing after pause + morph reads live scoreInput, uses paused elapsedSec, and disables live finish button", async (t) => {
  flushNotices();
  const realNow = Date.now;
  let nowMs = 1_700_000_000_000;
  Date.now = () => nowMs;
  t.after(() => {
    Date.now = realNow;
  });

  let liveDisabledDuringSave = null;
  let resolveRecord = null;

  const h = createMorphReviewHarness(t, {
    mockTimer: {
      startedAt: nowMs - 200_000,
      pausedElapsed: 0,
      running: true,
    },
    recordMockRun: () =>
      new Promise((resolve) => {
        liveDisabledDuringSave = finishBtn.disabled;
        resolveRecord = resolve;
      }),
  });

  const pauseBtn = h.liveContainer.findButtonByText("暂停");
  const liveScoreInput = h.liveContainer.findInput();
  const finishBtn = h.liveContainer.findButtonByText("交卷记录");

  // Pause at 200s
  await pauseBtn.trigger("click");
  assert.equal(h.store.state.mockTimer.pausedElapsed, 200);
  assert.equal(h.store.state.mockTimer.running, false);

  // Wait 90s while paused, type score into live input, click Finish
  nowMs += 90_000;
  liveScoreInput.value = "91.5";
  const finishPromise = finishBtn.trigger("click");

  assert.equal(liveDisabledDuringSave, true, "live finish button must be disabled while saving");
  assert.equal(finishBtn.disabled, true);
  assert.equal(h.recordedRuns.length, 1);
  assert.deepEqual(h.recordedRuns[0], ["高数", 200, 91.5, 100]);

  resolveRecord(true);
  await finishPromise;

  assert.equal(h.getClearCalls(), 1);
  assert.equal(h.store.state.mockTimer.active, false);
});

test("ReviewDeck #58: overwriting active mock exam with another course updates openFile path after morph", async (t) => {
  const courseA = {
    course: "高数",
    displayName: "高等数学",
    examDate: "2027-01-10",
    examType: "闭卷",
    mockExamPath: "复习/高数/questions/全真模拟卷.md",
    qStats: { total: 10, must: 3, high: 2, mastered: 4, fuzzy: 1, wrong: 1 },
  };
  const courseB = {
    course: "线代",
    displayName: "线性代数",
    examDate: "2027-01-12",
    examType: "闭卷",
    mockExamPath: "复习/线代/questions/模拟卷B.md",
    qStats: { total: 8, must: 2, high: 2, mastered: 3, fuzzy: 1, wrong: 0 },
  };

  const h = createMorphReviewHarness(t, {
    courses: [courseA, courseB],
    mockTimer: {
      course: courseA.course,
      displayName: courseA.displayName,
      path: courseA.mockExamPath,
      running: true,
    },
  });

  const openBtn = h.liveContainer.findButtonByText("打开试卷");
  await openBtn.trigger("click");
  assert.deepEqual(h.openedFiles[0], { path: courseA.mockExamPath, opts: { newTab: true } });

  // Switch active mock exam to course B via overwrite confirm box -> morph
  const lineAlgCard = h.liveContainer.findAll((n) => n.getAttribute("data-key") === "course-线代")[0];
  assert.ok(lineAlgCard, "expected course-线代 card");
  const mockBtn = lineAlgCard.findButtonByText("模考");
  await mockBtn.trigger("click");
  assert.equal(h.uiState.mockOverwriteCourse, "线代");

  const confirmBtn = h.liveContainer.findButtonByText("确认新开");
  await confirmBtn.trigger("click");

  assert.equal(h.store.state.mockTimer.course, "线代");
  assert.equal(h.store.state.mockTimer.path, courseB.mockExamPath);
  assert.equal(h.uiState.mockOverwriteCourse, null);

  // Clicking the reused "打开试卷" button must open the NEW course B path
  const openBtnAfterMorph = h.liveContainer.findButtonByText("打开试卷");
  assert.equal(openBtnAfterMorph, openBtn, "open button node should be reused across morph");
  await openBtnAfterMorph.trigger("click");
  assert.deepEqual(h.openedFiles[h.openedFiles.length - 1], {
    path: courseB.mockExamPath,
    opts: { newTab: true },
  });
});
