import test from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "obsidian") {
      return { url: "virtual:obsidian-mock", shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url === "virtual:obsidian-mock") {
      return {
        format: "module",
        shortCircuit: true,
        source: `
          export class Notice { constructor(msg) { this.msg = msg; } }
          export class Component { onload() {} onunload() {} addChild(c) { return c; } }
          export class Plugin extends Component {}
          export class ItemView extends Component {}
          export class MarkdownRenderChild extends Component { constructor(el) { super(); this.containerEl = el; } }
          export const MarkdownRenderer = { render: async () => {} };
        `,
      };
    }
    return nextLoad(url, context);
  },
});

function createMockElement(tagName) {
  const node = {
    tagName: String(tagName || "div").toUpperCase(),
    className: "",
    innerHTML: "",
    textContent: "",
    type: "",
    title: "",
    disabled: false,
    style: {},
    attrs: {},
    children: [],
    listeners: {},
    classList: {
      _set: () => new Set(String(node.className || "").split(/\s+/).filter(Boolean)),
      contains(cls) {
        return this._set().has(cls);
      },
      add(...clsList) {
        const s = this._set();
        for (const c of clsList) s.add(c);
        node.className = [...s].join(" ");
      },
      remove(...clsList) {
        const s = this._set();
        for (const c of clsList) s.delete(c);
        node.className = [...s].join(" ");
      },
    },
    appendChild(child) {
      node.children.push(child);
      return child;
    },
    setAttribute(k, v) {
      node.attrs[k] = String(v);
    },
    addEventListener(type, fn) {
      if (!node.listeners[type]) node.listeners[type] = [];
      node.listeners[type].push(fn);
    },
    setText(txt) {
      node.textContent = String(txt);
    },
    empty() {
      node.children = [];
      node.innerHTML = "";
      node.textContent = "";
    },
    querySelectorAll(selector) {
      const wantClass = selector.startsWith(".") ? selector.slice(1) : null;
      const results = [];
      const walk = (cur) => {
        for (const ch of cur.children || []) {
          if (wantClass ? ch.classList.contains(wantClass) : ch.tagName === selector.toUpperCase()) {
            results.push(ch);
          }
          walk(ch);
        }
      };
      walk(node);
      return results;
    },
    querySelector(selector) {
      return node.querySelectorAll(selector)[0] || null;
    },
  };
  return node;
}

function collectMarkup(node) {
  let out = `${node.innerHTML || ""}${node.textContent || ""}`;
  for (const ch of node.children || []) {
    out += `\n${collectMarkup(ch)}`;
  }
  return out;
}

globalThis.window = { innerWidth: 1200 };
globalThis.document = {
  body: createMockElement("body"),
  createElement: (tag) => createMockElement(tag),
};

const { buildCalendarEvents, normalizeKaoyanState } = await import("../src/core.js");
const { renderReviewDeck } = await import("../src/views/ReviewDeck.js");
const { renderCommandCenter } = await import("../src/views/CommandCenter.js");
const { default: StudyHubPlugin } = await import("../src/main.js");

function makeStore({ courses = [], homeworks = [], opportunities = [], today = "2026-06-15", kaoyanState = null } = {}) {
  return {
    state: {
      loaded: true,
      today,
      clozeMode: false,
      courses,
      homeworks: { todo: homeworks, done: [] },
      opportunities,
      preferences: { weekly_hours_cap: 6 },
      studyProgress: { mockRuns: [], questions: {} },
      mockTimer: { active: false },
      kaoyanState,
    },
    getActiveWeeklyHours: () => 0,
    getMockMeta: async () => ({}),
    openFile: () => {},
    refresh: () => {},
  };
}

const noopCallbacks = {
  switchTab: () => {},
  rerender: () => {},
  toggleCloze: () => {},
  startQuiz: () => {},
};

// ============================================================================
// Issue #16: 无考期课程不再被界面显示为“已考完”或“考:完”
// ============================================================================

test("Issue #16: ReviewDeck distinguishes unscheduled courses from finished exams", () => {
  const courses = [
    {
      course: "Seminar",
      displayName: "无考期归档课",
      examDate: "",
      examType: "考查",
      examPassed: true,
      canArchive: true,
      pendingHwCount: 0,
      qStats: { total: 0, must: 0, high: 0, mastered: 0, fuzzy: 0, wrong: 0 },
    },
    {
      course: "Project",
      displayName: "无考期有作业课",
      examDate: null,
      examType: "大作业",
      examPassed: true,
      canArchive: false,
      pendingHwCount: 2,
      qStats: { total: 0, must: 0, high: 0, mastered: 0, fuzzy: 0, wrong: 0 },
    },
    {
      course: "NoExamHwErr",
      displayName: "无考期无待交不可归档课",
      examDate: "",
      examType: "考查",
      examPassed: true,
      canArchive: false,
      pendingHwCount: 0,
      qStats: { total: 0, must: 0, high: 0, mastered: 0, fuzzy: 0, wrong: 0 },
    },
    {
      course: "FinishedExam",
      displayName: "已考完排考课",
      examDate: "2026-06-10",
      examType: "闭卷",
      examPassed: true,
      canArchive: true,
      pendingHwCount: 0,
      qStats: { total: 10, must: 2, high: 3, mastered: 10, fuzzy: 0, wrong: 0 },
    },
  ];

  const container = createMockElement("div");
  renderReviewDeck(container, makeStore({ courses }), {}, noopCallbacks, {});

  const cards = container.querySelectorAll(".sh-course-card");
  assert.equal(cards.length, 4);

  const [noExamArchiveCard, noExamHwCard, noExamPlainCard, passedCard] = cards;

  assert.equal(noExamArchiveCard.classList.contains("is-passed"), false);
  assert.match(noExamArchiveCard.innerHTML, /无考期 · 可封存归档/);
  assert.doesNotMatch(noExamArchiveCard.innerHTML, /已考完/);

  assert.equal(noExamHwCard.classList.contains("is-passed"), false);
  assert.match(noExamHwCard.innerHTML, /无考期 · 尚有 2 项作业待交/);
  assert.doesNotMatch(noExamHwCard.innerHTML, /已考完/);

  assert.equal(noExamPlainCard.classList.contains("is-passed"), false);
  assert.match(noExamPlainCard.innerHTML, /<span class="sh-pill sh-pill-muted">无考期<\/span>/);
  assert.doesNotMatch(noExamPlainCard.innerHTML, /已考完/);

  assert.equal(passedCard.classList.contains("is-passed"), true);
  assert.match(passedCard.innerHTML, /已考完 · 作业清零（可封存归档）/);
});

test("Issue #16: CommandCenter KPI distinguishes all-unscheduled vs all-finished exams", () => {
  const unscheduledStore = makeStore({
    courses: [
      { course: "C1", displayName: "课程一", examDate: "", examPassed: true, canArchive: true, pendingHwCount: 0 },
    ],
  });
  const c1 = createMockElement("div");
  renderCommandCenter(c1, unscheduledStore, { calLayout: "compact" }, noopCallbacks);
  const kpi1 = c1.querySelectorAll(".sh-kpi")[0];
  assert.match(kpi1.innerHTML, /暂无已排考期/);
  assert.match(kpi1.innerHTML, /当前课程均未设置考期/);
  assert.doesNotMatch(kpi1.innerHTML, /本季已考完/);

  const emptyStore = makeStore({ courses: [] });
  const cEmpty = createMockElement("div");
  renderCommandCenter(cEmpty, emptyStore, { calLayout: "compact" }, noopCallbacks);
  const kpiEmpty = cEmpty.querySelectorAll(".sh-kpi")[0];
  assert.match(kpiEmpty.innerHTML, /暂无已排考期/);
  assert.doesNotMatch(kpiEmpty.innerHTML, /本季已考完/);

  const finishedStore = makeStore({
    courses: [
      { course: "C2", displayName: "课程二", examDate: "2026-06-10", examPassed: true, canArchive: true, pendingHwCount: 0 },
    ],
  });
  const c2 = createMockElement("div");
  renderCommandCenter(c2, finishedStore, { calLayout: "compact" }, noopCallbacks);
  const kpi2 = c2.querySelectorAll(".sh-kpi")[0];
  assert.match(kpi2.innerHTML, /本季已考完/);
  assert.match(kpi2.innerHTML, /可前往复习室封存课程/);
});

test("Issue #16: main status bar distinguishes 考:待定 vs 考:完", () => {
  const makePlugin = (courses) => {
    const plugin = Object.create(StudyHubPlugin.prototype);
    plugin.store = makeStore({ courses });
    plugin.statusBarEl = createMockElement("div");
    return plugin;
  };

  const pUnscheduled = makePlugin([
    { course: "C1", examDate: "", examPassed: true },
  ]);
  pUnscheduled._updateStatusBar();
  assert.match(pUnscheduled.statusBarEl.textContent, /^考:待定 · /);

  const pEmpty = makePlugin([]);
  pEmpty._updateStatusBar();
  assert.match(pEmpty.statusBarEl.textContent, /^考:待定 · /);

  const pFinished = makePlugin([
    { course: "C2", examDate: "2026-06-10", examPassed: true },
  ]);
  pFinished._updateStatusBar();
  assert.match(pFinished.statusBarEl.textContent, /^考:完 · /);
});

// ============================================================================
// Issue #17: 非法 next_deadline 过滤与议程时间线非日期防御
// ============================================================================

test("Issue #17: buildCalendarEvents filters invalid opportunity next_deadline values", () => {
  const opps = [
    { id: "bad-long", status: "active", name: "长期机会", next_deadline: "长期" },
    { id: "bad-ym-past", status: "active", name: "年月1", next_deadline: "2026-09" },
    { id: "bad-ym-future", status: "saved", name: "年月2", next_deadline: "2027-01" },
    { id: "bad-cal", status: "active", name: "非法日历日", next_deadline: "2026-02-30" },
    { id: "bad-null", status: "active", name: "空值", next_deadline: null },
    { id: "bad-num", status: "saved", name: "数字", next_deadline: 123 },
    { id: "bad-past", status: "active", name: "已过去合法日", next_deadline: "2026-06-14" },
    { id: "ok-active", status: "active", name: "合法在研", next_deadline: "2026-06-20" },
    { id: "ok-saved", status: "saved", name: "合法收藏", next_deadline: "2026-06-25" },
  ];

  const events = buildCalendarEvents([], [], opps, { today: "2026-06-15", mode: "all" });
  const ids = events.map(e => e.oppId);
  assert.deepEqual(ids, ["ok-active", "ok-saved"]);
});

test("Issue #17: renderAgendaTimeline guards against non-date strings without rendering 逾期0天 or empty 周 ·", () => {
  const store = makeStore({
    homeworks: [
      { id: "hw-bad-1", completed: false, due: "长期", course: "通识", title: "滚动提交", badges: [] },
      { id: "hw-bad-2", completed: false, due: "2027-01", course: "实验", title: "月度节点", badges: [] },
      { id: "hw-ok", completed: false, due: "2026-06-16", course: "高数", title: "正常作业", badges: [] },
    ],
  });

  const container = createMockElement("div");
  renderCommandCenter(container, store, { calLayout: "compact", calMode: "all" }, noopCallbacks);

  const agenda = container.querySelector(".sh-agenda");
  assert.ok(agenda, "expected agenda container");
  const html = collectMarkup(agenda);

  assert.doesNotMatch(html, /逾期0天/);
  assert.doesNotMatch(html, /周\s*·/);
  assert.match(html, /长期/);
  assert.match(html, /2027-01/);
  assert.match(html, /日期待核/);
  assert.match(html, /06-16/);
  assert.match(html, /明天/);
});

// ============================================================================
// Issue #64: 非法作业截止日期不计入 CommandCenter 3 天内紧急作业 KPI，但时间线保留“日期待核”
// ============================================================================

test("Issue #64: invalid homework due dates are excluded from 3-day urgent KPI in normal and kaoyan primary modes", () => {
  const sampleKaoyan = normalizeKaoyanState({
    schema_version: 1,
    enabled: true,
    title: "28 考研测试",
    exam_date: "2027-12-19",
    current_week: {
      week_id: "W01",
      week_num: 1,
      mode: "full",
      label: "起步周",
      checklist: [],
    },
    syllabus: [],
  });

  const invalidOnlyHws = [
    { id: "hw-inv-cal", completed: false, due: "2026-02-30", course: "高数", title: "非法日历日", badges: [] },
    { id: "hw-inv-long", completed: false, due: "长期", course: "通识", title: "滚动提交", badges: [] },
  ];
  const withValidUrgentHws = [
    ...invalidOnlyHws,
    { id: "hw-ok-urgent", completed: false, due: "2026-06-17", course: "线代", title: "两天后截止", badges: [] },
  ];

  // 1. 常规模式
  const normalInvalidEl = createMockElement("div");
  renderCommandCenter(normalInvalidEl, makeStore({ homeworks: invalidOnlyHws }), { calLayout: "compact", calMode: "all" }, noopCallbacks);
  const normalHwKpi1 = normalInvalidEl.querySelectorAll(".sh-kpi")[1];
  assert.doesNotMatch(normalHwKpi1.innerHTML, /3 日内截止/);
  assert.match(normalHwKpi1.innerHTML, /暂无 3 日内紧急项/);
  assert.equal(normalHwKpi1.classList.contains("sh-tone-ochre"), false);
  assert.match(collectMarkup(normalInvalidEl.querySelector(".sh-agenda")), /日期待核/);

  const normalValidEl = createMockElement("div");
  renderCommandCenter(normalValidEl, makeStore({ homeworks: withValidUrgentHws }), { calLayout: "compact", calMode: "all" }, noopCallbacks);
  const normalHwKpi2 = normalValidEl.querySelectorAll(".sh-kpi")[1];
  assert.match(normalHwKpi2.innerHTML, /1 项 3 日内截止/);
  assert.equal(normalHwKpi2.classList.contains("sh-tone-ochre"), true);
  assert.match(collectMarkup(normalValidEl.querySelector(".sh-agenda")), /日期待核/);

  // 2. 考研主模式
  const kyInvalidEl = createMockElement("div");
  renderCommandCenter(kyInvalidEl, makeStore({ homeworks: invalidOnlyHws, kaoyanState: sampleKaoyan }), { calLayout: "compact", calMode: "all" }, noopCallbacks);
  const kyGuardKpi1 = kyInvalidEl.querySelectorAll(".sh-kpi")[2];
  assert.doesNotMatch(kyGuardKpi1.innerHTML, /3 日内截止/);
  assert.equal(kyGuardKpi1.classList.contains("sh-tone-ochre"), false);
  assert.match(collectMarkup(kyInvalidEl.querySelector(".sh-agenda")), /日期待核/);

  const kyValidEl = createMockElement("div");
  renderCommandCenter(kyValidEl, makeStore({ homeworks: withValidUrgentHws, kaoyanState: sampleKaoyan }), { calLayout: "compact", calMode: "all" }, noopCallbacks);
  const kyGuardKpi2 = kyValidEl.querySelectorAll(".sh-kpi")[2];
  assert.match(kyGuardKpi2.innerHTML, /1 项 3 日内截止/);
  assert.equal(kyGuardKpi2.classList.contains("sh-tone-ochre"), true);
  assert.match(collectMarkup(kyValidEl.querySelector(".sh-agenda")), /日期待核/);
});
