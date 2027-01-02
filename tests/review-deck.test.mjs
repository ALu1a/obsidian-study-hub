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

function createQuizHarness({ ids, initialStates, index, filter = "wrong", markQuestionState }) {
  const questions = createQuestions(ids);
  const progressQuestions = {};
  for (const [id, state] of Object.entries(initialStates)) {
    progressQuestions[id] = { state, attempts: 1 };
  }

  const store = {
    app: {},
    questionCache: new Map(),
    state: {
      today: "2026-12-30",
      clozeMode: false,
      courses: [],
      mockTimer: { active: false },
      studyProgress: {
        questions: progressQuestions,
        mockRuns: [],
      },
    },
    async markQuestionState(id, st, opts) {
      return markQuestionState(id, st, opts, store);
    },
  };

  const uiState = {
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
      revealed: true,
      ratingPending: false,
    },
  };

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
  const store = {
    app: {},
    questionCache: new Map(),
    state: {
      today: "2026-12-30",
      clozeMode: false,
      courses: [],
      mockTimer: { active: false },
      studyProgress: { questions: progressQuestions, mockRuns: [] },
    },
    markQuestionState: async () => true,
  };
  const uiState = {
    quiz: {
      active: true,
      course: "测试课程",
      displayName: "测试课程",
      sourcePath: "复习/测试课程/questions/刷题总汇.md",
      allQuestions: questions,
      filter: "all",
      section: "全部",
      shuffledOrder: null,
      index: 0,
      revealed: false,
      ratingPending: false,
    },
  };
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
  const store = {
    app: {},
    questionCache: new Map(),
    state: {
      today: "2026-12-30",
      clozeMode: false,
      courses: [],
      mockTimer: { active: false },
      studyProgress: { questions: {}, mockRuns: [] },
    },
    markQuestionState: async () => true,
  };
  const uiState = {
    quiz: {
      active: true,
      course: "测试课程",
      displayName: "测试课程",
      sourcePath: "复习/测试课程/questions/刷题总汇.md",
      allQuestions: questions,
      filter: "all",
      section: "全部",
      shuffledOrder: null,
      index: 0,
      revealed,
      ratingPending: false,
    },
  };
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

test("PR5: morphed mock timer bar pause -> resume toggles running using fresh store state", async () => {
  const { patchChildren } = await import("../src/domPatch.js");

  class MorphNode {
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
      this.min = "";
      this.max = "";
      this.step = "";
      this.disabled = false;
      this._text = "";
      this._innerHTML = "";
      this._listeners = new Map();
    }
    get className() { return this._attrs.get("class") || ""; }
    set className(v) { if (v) this._attrs.set("class", String(v)); else this._attrs.delete("class"); }
    get innerHTML() { return this._innerHTML; }
    set innerHTML(v) {
      const s = String(v ?? "");
      this._innerHTML = s;
      this.children = [];
      this.childNodes = [];
      this._text = s.includes("<") ? "" : s;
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
      for (const fn of fns) await fn({ target: this, currentTarget: this });
    }
    findAll(pred, out = []) {
      if (pred(this)) out.push(this);
      for (const ch of this.children) ch.findAll?.(pred, out);
      return out;
    }
    closest(sel) {
      let cur = this;
      while (cur) {
        if (sel.startsWith(".") && cur.className.split(/\s+/).includes(sel.slice(1))) return cur;
        cur = cur.parentNode;
      }
      return null;
    }
  }

  const origCreate = globalThis.document.createElement;
  globalThis.document.createElement = (tag) => new MorphNode(tag);
  try {
    const patches = [];
    const store = {
      app: {},
      state: {
        today: "2026-12-30",
        clozeMode: false,
        courses: [],
        studyProgress: { questions: {}, mockRuns: [] },
        mockTimer: {
          active: true,
          running: true,
          course: "math",
          displayName: "高数",
          path: "mock.md",
          durationSec: 7200,
          fullScore: 100,
          startedAt: Date.now() - 10_000,
          pausedElapsed: 0,
        },
      },
      async updateMockTimer(patch) {
        patches.push(patch);
        this.state.mockTimer = { ...this.state.mockTimer, ...patch };
      },
      openFile() {},
    };
    const uiState = { quiz: { active: false } };
    const host = new MorphNode("div");
    const callbacks = { rerender() {}, toggleCloze() {}, startQuiz() {} };

    const morphRender = () => {
      const scratch = new MorphNode("div");
      renderReviewDeck(scratch, store, uiState, callbacks, obsidianApi);
      patchChildren(host, Array.from(scratch.children));
    };

    morphRender();
    const pauseBtn = host.findAll(n => n.tagName === "BUTTON" && n.textContent.includes("暂停"))[0];
    assert.ok(pauseBtn);
    assert.equal(pauseBtn._listeners.get("click").length, 1);

    await pauseBtn.trigger("click");
    assert.equal(patches.length, 1);
    assert.equal(patches[0].running, false);

    // Morph in place: same button node is reused and now displays "继续"
    morphRender();
    const resumeBtn = host.findAll(n => n.tagName === "BUTTON" && n.textContent.includes("继续"))[0];
    assert.equal(resumeBtn, pauseBtn, "morphed button node should be reused in place");
    assert.equal(resumeBtn._listeners.get("click").length, 1, "must not stack duplicate listeners");

    await resumeBtn.trigger("click");
    assert.equal(patches.length, 2);
    assert.equal(patches[1].running, true, "clicking 继续 after morph must resume (not re-pause with stale closure)");
  } finally {
    globalThis.document.createElement = origCreate;
  }
});
