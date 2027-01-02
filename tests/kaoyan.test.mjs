import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { registerHooks } from "node:module";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "obsidian") {
      return { url: "virtual:obsidian-mock-ky", shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url === "virtual:obsidian-mock-ky") {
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
    checked: false,
    disabled: false,
    open: false,
    value: "",
    style: {},
    attrs: {},
    children: [],
    parent: null,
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
      toggle(cls, force) {
        const s = this._set();
        const shouldAdd = force === undefined ? !s.has(cls) : Boolean(force);
        if (shouldAdd) s.add(cls);
        else s.delete(cls);
        node.className = [...s].join(" ");
        return shouldAdd;
      },
    },
    appendChild(child) {
      child.parent = node;
      node.children.push(child);
      return child;
    },
    remove() {
      if (node.parent) {
        const i = node.parent.children.indexOf(node);
        if (i !== -1) node.parent.children.splice(i, 1);
        node.parent = null;
      }
    },
    select() {
      node._selected = true;
    },
    setSelectionRange(start, end) {
      node._selRange = [start, end];
    },
    setAttribute(k, v) {
      node.attrs[k] = String(v);
    },
    addEventListener(type, fn) {
      if (!node.listeners[type]) node.listeners[type] = [];
      node.listeners[type].push(fn);
    },
    dispatch(type, event = {}) {
      for (const fn of node.listeners[type] || []) {
        fn(event);
      }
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
    closest(selector) {
      const wantClass = selector.startsWith(".") ? selector.slice(1) : null;
      let cur = node;
      while (cur) {
        if (wantClass ? cur.classList.contains(wantClass) : cur.tagName === selector.toUpperCase()) {
          return cur;
        }
        cur = cur.parent || null;
      }
      return null;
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

const {
  buildCalendarEvents,
  normalizeKaoyanState,
  computeKaoyanSummary,
  toggleKaoyanChecklistItemInState,
  setKaoyanWeekModeInState,
  setKaoyanPaperMarksInState,
  buildKaoyanContextText,
} = await import("../src/core.js");
const { StudyHubStore } = await import("../src/store.js");
const { renderCommandCenter } = await import("../src/views/CommandCenter.js");
const { renderKaoyanHub } = await import("../src/views/KaoyanHub.js");
const { default: StudyHubPlugin } = await import("../src/main.js");

const SAMPLE_STATE = normalizeKaoyanState({
  schema_version: 2,
  enabled: true,
  title: "28 考研 · 跨考工科",
  subtitle: "寒假周期 2027.1.6 – 2027.2.21 · 周度过程分闭环",
  target_exam_date: "2027-12-25",
  target_exam_label: "28 考研初试（参考暂拟）",
  wip_limit: 2,
  links: {
    index: "考研/00-考研索引.md",
    school: "考研/planning/01_择校与考纲档案.md",
    roadmap: "考研/planning/02_阶段规划与复盘.md",
  },
  schedule_notes: [
    { id: "n-xigai", title: "习概开卷期末考", start: "2027-01-04", end: "2027-01-04", note: "09:00–11:00 考试" },
    { id: "n-itu", title: "ITU 太空计算挑战赛", start: "2027-02-05", end: "2027-03-20", note: "非编码方案撰写并行" },
  ],
  current_week: {
    week_id: "W03",
    week_num: 3,
    label: "寒假 W03",
    start: "2027-01-20",
    end: "2027-01-26",
    mode: "full",
    exam_path: "考研/weekly/W03_Exam.md",
    report_path: "考研/weekly/W03_Report.md",
    paper_marks: "2.1× 分段点未用定义；2.3☆ 隐函数漏 y'",
    checklist: [
      { id: "t1", subject: "数学", text: "高数第 2 章 2.1–2.2 导数定义与求导法则", done: true },
      { id: "t2", subject: "数学", text: "高数第 2 章 2.3 高阶导数与隐函数求导", done: false },
      { id: "t3", subject: "英语", text: "核心词 2 个 List + 3 句真题长难句拆解", done: false },
    ],
  },
  syllabus: [
    {
      id: "ch01",
      subject: "数学",
      title: "第 1 章 函数、极限与连续",
      points: [
        {
          id: "M01-01",
          name: "等价无穷小替换与泰勒展开",
          status: "green",
          leitner_box: 3,
          last_tested_week: 1,
          next_due_week: 5,
          last_error: "",
          paper_ref: "",
        },
        {
          id: "M01-02",
          name: "变限积分极限与洛必达适用条件",
          status: "yellow",
          leitner_box: 2,
          last_tested_week: 2,
          next_due_week: 4,
          last_error: "CBM=1 蒙对，未检查 0/0 条件",
          paper_ref: "",
        },
      ],
    },
    {
      id: "ch02",
      subject: "数学",
      title: "第 2 章 一元函数微分学",
      points: [
        {
          id: "M02-01",
          name: "分段函数在分界点的可导性判定",
          status: "deep_red",
          leitner_box: 1,
          last_tested_week: 3,
          next_due_week: 4,
          last_error: "CBM=3 笃定错：直接套导数公式未用定义",
          paper_ref: "W03-B2",
        },
        {
          id: "M02-02",
          name: "参数方程二阶导数计算",
          status: "red",
          leitner_box: 1,
          last_tested_week: 3,
          next_due_week: 4,
          last_error: "漏乘 dt/dx 因子",
          paper_ref: "W03-B1",
        },
        {
          id: "M02-03",
          name: "隐函数求导与切线方程",
          status: "red",
          leitner_box: 1,
          last_tested_week: 3,
          next_due_week: 4,
          last_error: "链式求导遗漏 y'",
          paper_ref: "",
        },
        {
          id: "M02-04",
          name: "微分中值定理构造辅助函数",
          status: "untested",
          leitner_box: 0,
          last_tested_week: null,
          next_due_week: null,
          last_error: "",
          paper_ref: "",
        },
      ],
    },
  ],
});

test("Kaoyan core: buildCalendarEvents merges lightweight schedule events without gate terminology", () => {
  const kyEvents = [
    { id: "n-itu", date: "2027-02-05", title: "ITU 太空计算挑战赛", badge: "考研日程", done: false },
    { id: "target-exam", date: "2027-12-25", title: "28 考研初试（参考暂拟）", badge: "考研初试", kind: "exam", done: false },
  ];
  const exams = [{ course: "习概", examDate: "2027-01-04", examType: "开卷", examPassed: false }];
  const hws = [{ id: "h1", completed: false, due: "2027-01-03", course: "种苗", title: "实验一" }];
  const opps = [{ id: "o1", status: "active", name: "ITU", next_deadline: "2027-03-20", direction: "竞赛" }];

  const all = buildCalendarEvents(exams, hws, opps, { today: "2027-01-01", mode: "all", kaoyanEvents: kyEvents });
  assert.equal(all.length, 5);
  assert.ok(all.some(e => e.kind === "kaoyan" && e.badge === "考研日程"));
  assert.ok(all.some(e => e.kind === "kaoyan" && e.badge === "考研初试"));
  assert.ok(all.every(e => !e.badge.includes("门禁")));

  const onlyKy = buildCalendarEvents(exams, hws, opps, { today: "2027-01-01", mode: "kaoyan", kaoyanEvents: kyEvents });
  assert.equal(onlyKy.length, 2);
  assert.ok(onlyKy.every(e => e.kind.startsWith("kaoyan")));

  const onlyOpp = buildCalendarEvents(exams, hws, opps, { today: "2027-01-01", mode: "active-opp", kaoyanEvents: kyEvents });
  assert.equal(onlyOpp.length, 1);
  assert.equal(onlyOpp[0].kind, "opportunity");
});

test("Kaoyan core: normalizeKaoyanState handles edge inputs and defaults safely", () => {
  assert.equal(normalizeKaoyanState(null), null);
  assert.equal(normalizeKaoyanState([]), null);

  const empty = normalizeKaoyanState({});
  assert.equal(empty.schema_version, 2);
  assert.equal(empty.wip_limit, 2);
  assert.equal(empty.current_week.mode, "full");

  const weird = normalizeKaoyanState({
    wip_limit: 99,
    current_week: { week_id: "W02", mode: "invalid-mode", checklist: [{ text: "高数第1章" }, { text: "  " }] },
    syllabus: [
      {
        title: "第 1 章",
        points: [{ name: "极限", status: "bogus", leitner_box: 99 }],
      },
    ],
  });
  assert.equal(weird.wip_limit, 2);
  assert.equal(weird.current_week.week_num, 2);
  assert.equal(weird.current_week.mode, "full");
  assert.equal(weird.current_week.checklist.length, 1);
  assert.equal(weird.syllabus[0].points[0].status, "untested");
  assert.equal(weird.syllabus[0].points[0].leitner_box, 0);
});

test("Kaoyan core: computeKaoyanSummary orders deep_red first, enforces WIP<=2 guardrail, and collects due Leitner reviews", () => {
  const summary = computeKaoyanSummary(SAMPLE_STATE, "2027-01-22");
  assert.equal(summary.currentWeek.checklistDone, 1);
  assert.equal(summary.currentWeek.checklistTotal, 3);
  assert.equal(summary.currentWeek.checklistPct, 33);

  // Totals: 1 green, 1 yellow, 1 deep_red, 2 red, 1 untested = 6 total
  assert.deepEqual(
    {
      total: summary.totals.total,
      tested: summary.totals.tested,
      deep_red: summary.totals.deep_red,
      red: summary.totals.red,
      yellow: summary.totals.yellow,
      green: summary.totals.green,
      untested: summary.totals.untested,
    },
    { total: 6, tested: 5, deep_red: 1, red: 2, yellow: 1, green: 1, untested: 1 }
  );

  // Repair queue for W04: 3 urgent red/deep_red -> WIP exceeded (limit 2), deep_red MUST be first
  const rq = summary.repairQueue;
  assert.equal(rq.nextWeekId, "W04");
  assert.equal(rq.redCount, 3);
  assert.equal(rq.wipExceeded, true);
  assert.equal(rq.wipPriority.length, 2);
  assert.equal(rq.wipPriority[0].id, "M02-01"); // deep_red highest priority
  assert.equal(rq.wipPriority[1].id, "M02-02");
  assert.equal(rq.wipDeferred.length, 1);
  assert.equal(rq.wipDeferred[0].id, "M02-03");

  // Due review: M01-02 (yellow, next_due_week=4 <= 4) is included; M01-01 (green, next_due_week=5 > 4) is NOT included
  assert.equal(rq.dueReview.length, 1);
  assert.equal(rq.dueReview[0].id, "M01-02");
});

test("Kaoyan core: checklist/mode/paper-marks transitions and context export", () => {
  const toggled = toggleKaoyanChecklistItemInState(SAMPLE_STATE, "t2", true);
  assert.equal(toggled.changed, true);
  assert.equal(toggled.state.current_week.checklist[1].done, true);

  const modeChg = setKaoyanWeekModeInState(SAMPLE_STATE, "micro");
  assert.equal(modeChg.changed, true);
  assert.equal(modeChg.state.current_week.mode, "micro");

  const marksChg = setKaoyanPaperMarksInState(SAMPLE_STATE, "  1.4× 泰勒阶数不够  ");
  assert.equal(marksChg.changed, true);
  assert.equal(marksChg.state.current_week.paper_marks, "1.4× 泰勒阶数不够");

  const ctx = buildKaoyanContextText(SAMPLE_STATE, "2027-01-22");
  assert.match(ctx, /W03/);
  assert.match(ctx, /Full \(60m\)/);
  assert.match(ctx, /W03-B2/);
  assert.match(ctx, /WIP ≤ 2/);
  assert.match(ctx, /本周纸面三符提示（×\/△\/☆）：2\.1× 分段点未用定义/);
});

test("Kaoyan store: loads single SSOT kaoyan-state.json, supports checklist/mode mutations + undo, and guards corrupted JSON", async () => {
  const files = new Map([
    ["考研/data/kaoyan-state.json", JSON.stringify(SAMPLE_STATE)],
  ]);
  const app = {
    vault: {
      adapter: {
        exists: async (p) => files.has(p),
        read: async (p) => files.get(p),
        write: async (p, content) => { files.set(p, content); },
        mkdir: async () => {},
      },
      getAbstractFileByPath: (p) => (files.has(p) ? { path: p } : null),
      getMarkdownFiles: () => [],
    },
    metadataCache: { getFileCache: () => null },
    workspace: { openLinkText: () => {} },
  };

  const store = new StudyHubStore(app);
  await store.refresh();
  assert.equal(store.state.kaoyanState.current_week.week_id, "W03");
  assert.equal(store.hasFile("考研/data/kaoyan-state.json"), true);
  assert.equal(store.hasFile("考研/weekly/W03_Exam.md"), false);

  // Toggle checklist item + single-step undo
  assert.equal(await store.toggleKaoyanChecklistItem("t2", true), true);
  assert.equal(store.state.kaoyanState.current_week.checklist[1].done, true);
  assert.equal(await store.triggerUndo(), true);
  assert.equal(store.state.kaoyanState.current_week.checklist[1].done, false);

  // Switch week mode Full -> Skip + undo
  assert.equal(await store.setKaoyanWeekMode("skip"), true);
  assert.equal(store.state.kaoyanState.current_week.mode, "skip");
  assert.equal(await store.triggerUndo(), true);
  assert.equal(store.state.kaoyanState.current_week.mode, "full");

  // Save paper marks + undo
  assert.equal(await store.saveKaoyanPaperMarks("880-1.9☆ 洛必达条件"), true);
  assert.equal(store.state.kaoyanState.current_week.paper_marks, "880-1.9☆ 洛必达条件");
  assert.equal(await store.triggerUndo(), true);
  assert.equal(store.state.kaoyanState.current_week.paper_marks, "2.1× 分段点未用定义；2.3☆ 隐函数漏 y'");

  // Corrupted JSON enters read-only guard
  files.set("考研/data/kaoyan-state.json", "{corrupted");
  await store.refresh();
  assert.ok(store.state.readFailedPaths["考研/data/kaoyan-state.json"]);
  assert.equal(await store.setKaoyanWeekMode("micro"), false);
  store.dispose();
});

function makeViewStore({ state: stateOverrides = {}, ...otherOverrides } = {}) {
  return {
    state: {
      loaded: true,
      today: "2027-01-22",
      clozeMode: false,
      courses: [],
      homeworks: { todo: [], done: [] },
      opportunities: [],
      preferences: { weekly_hours_cap: 6 },
      studyProgress: { mockRuns: [], questions: {} },
      mockTimer: { active: false },
      kaoyanState: SAMPLE_STATE,
      readFailedPaths: {},
      ...stateOverrides,
    },
    getActiveWeeklyHours: () => 0,
    openFile: () => {},
    hasFile: () => true,
    refresh: () => {},
    toggleKaoyanChecklistItem: async () => true,
    setKaoyanWeekMode: async () => true,
    saveKaoyanPaperMarks: async () => true,
    _notify: () => {},
    ...otherOverrides,
  };
}

test("CommandCenter & KaoyanHub & main: render 3-card lightweight board, purge legacy gate UI, guard cloze scope, and update status bar", () => {
  const store = makeViewStore();
  const callbacks = { switchTab: () => {}, rerender: () => {}, toggleCloze: () => {}, startQuiz: () => {} };

  // CommandCenter: single-source weekly focus card (no 3x repetition, no legacy gate terminology)
  const ccEl = createMockElement("div");
  renderCommandCenter(ccEl, store, { calLayout: "compact" }, callbacks);
  const ccMarkup = collectMarkup(ccEl);
  assert.match(ccMarkup, /28 考研.*W03/);
  assert.match(ccMarkup, /本周考研推进/);
  assert.match(ccMarkup, /考纲灯树与待修/);
  assert.equal(ccEl.querySelectorAll(".sh-cc-primary").length, 1, "CommandCenter must render exactly 1 Kaoyan weekly focus section");
  assert.equal(ccEl.querySelectorAll("input").filter(i => i.type !== "checkbox").length, 0, "CommandCenter default state must have 0 text/number inputs");
  assert.doesNotMatch(ccMarkup, /考研门禁|下一考研门禁|禁止推进下一章|待清账轻错题|每日配额/);

  // KaoyanHub: unified week card + double-line lamp tree + WIP<=2 slot guardrails (default 0 permanent text inputs)
  const kyEl = createMockElement("div");
  const kyUi = {};
  renderKaoyanHub(kyEl, store, kyUi, callbacks);
  const kyMarkup = collectMarkup(kyEl);
  assert.match(kyMarkup, /28 考研.*W03/);
  assert.match(kyMarkup, /Full \(60m\)/);
  assert.match(kyMarkup, /Micro \(25m\)/);
  assert.match(kyMarkup, /Skip \(免测\)/);
  assert.match(kyMarkup, /W03 周测卷/);
  assert.match(kyMarkup, /W03 归档报告/);
  assert.match(kyMarkup, /复制上下文/);
  assert.match(kyMarkup, /考纲灯树/);
  assert.match(kyMarkup, /W03-B2/);
  assert.match(kyMarkup, /下周待修队列/);
  assert.match(kyMarkup, /WIP ≤ 2/);
  assert.equal(kyEl.querySelectorAll(".sh-wip-slot").length, 2, "KaoyanHub right column must display <=2 WIP slots");
  assert.equal(kyEl.querySelectorAll("input").filter(i => i.type === "text").length, 0, "paper_marks must be read-only by default");
  assert.match(kyMarkup, /2\.1× 分段点未用定义；2\.3☆ 隐函数漏 y'/);

  // Clicking read-only marks row opens inline editor prefilled with existing value
  const marksReadBtn = kyEl.querySelector(".sh-ky-marks-readonly");
  assert.ok(marksReadBtn, "expected read-only paper marks trigger");
  marksReadBtn.dispatch("click");
  assert.equal(kyUi.kyMarksEditing, true);
  const kyEditEl = createMockElement("div");
  renderKaoyanHub(kyEditEl, store, kyUi, callbacks);
  const marksInput = kyEditEl.querySelectorAll("input").find(i => i.type === "text");
  assert.ok(marksInput, "expected paper marks input after clicking edit");
  assert.equal(marksInput.value, "2.1× 分段点未用定义；2.3☆ 隐函数漏 y'");
  assert.match(collectMarkup(kyEditEl), /保存备注/);
  assert.doesNotMatch(kyMarkup, /硬门禁|防伪勤奋红线|禁止推进下一章|双赛道试水对比|周日清账|倒计时/);

  // Empty checklist & zero red lights edge case
  const cleanStore = {
    ...store,
    state: {
      ...store.state,
      kaoyanState: normalizeKaoyanState({}),
    },
  };
  const cleanKyEl = createMockElement("div");
  renderKaoyanHub(cleanKyEl, cleanStore, {}, callbacks);
  const cleanMarkup = collectMarkup(cleanKyEl);
  assert.match(cleanMarkup, /本周 3–5 条章节任务待周初确定/);
  assert.match(cleanMarkup, /暂无红\/深红灯待修项与到期复测考点/);

  // Main plugin cloze scope + lightweight status bar
  const plugin = Object.create(StudyHubPlugin.prototype);
  plugin.store = store;
  plugin.statusBarEl = createMockElement("div");
  assert.equal(plugin._isClozeEligiblePath("考研/数学/notes/01_极限.md"), true);
  assert.equal(plugin._isClozeEligiblePath("考研/weekly/W03_Exam.md"), false);
  assert.equal(plugin._isClozeEligiblePath("考研/planning/02_阶段规划与复盘.md"), false);
  assert.equal(plugin._isClozeEligiblePath("考研/raw/books/a.md"), false);

  plugin._updateStatusBar();
  assert.equal(plugin.statusBarEl.textContent, "28研 W03 · 待修:3 · 作业:0 · 机会:0/0");
  assert.doesNotMatch(plugin.statusBarEl.textContent, /门禁|错题/);
});

test("Kaoyan regressions: preserve unknown JSON fields, week_num=0 fallback, and no-op undo guard", async () => {
  const richDisk = {
    ...SAMPLE_STATE,
    custom_root_meta: { owner: "ai" },
    current_week: {
      ...SAMPLE_STATE.current_week,
      week_num: 0,
      week_id: "W04",
      rubric_frozen: true,
    },
    syllabus: [
      {
        ...SAMPLE_STATE.syllabus[0],
        chapter_note: "keep-chapter-meta",
        points: [
          {
            ...SAMPLE_STATE.syllabus[0].points[0],
            cbm_last: 3,
          },
        ],
      },
    ],
  };

  const normalized = normalizeKaoyanState(richDisk);
  assert.equal(normalized.current_week.week_num, 4);
  assert.deepEqual(normalized.custom_root_meta, { owner: "ai" });
  assert.equal(normalized.current_week.rubric_frozen, true);
  assert.equal(normalized.syllabus[0].chapter_note, "keep-chapter-meta");
  assert.equal(normalized.syllabus[0].points[0].cbm_last, 3);

  const files = new Map([["考研/data/kaoyan-state.json", JSON.stringify(richDisk)]]);
  const app = {
    vault: {
      adapter: {
        exists: async (p) => files.has(p),
        read: async (p) => files.get(p),
        write: async (p, content) => { files.set(p, content); },
        mkdir: async () => {},
      },
      getAbstractFileByPath: (p) => (files.has(p) ? { path: p } : null),
      getMarkdownFiles: () => [],
    },
    metadataCache: { getFileCache: () => null },
    workspace: { openLinkText: () => {} },
  };
  const store = new StudyHubStore(app);
  await store.refresh();

  // Mutating checklist preserves unknown fields on disk
  assert.equal(await store.toggleKaoyanChecklistItem("t2", true), true);
  const written = JSON.parse(files.get("考研/data/kaoyan-state.json"));
  assert.deepEqual(written.custom_root_meta, { owner: "ai" });
  assert.equal(written.current_week.rubric_frozen, true);
  assert.equal(written.syllabus[0].chapter_note, "keep-chapter-meta");
  assert.equal(written.syllabus[0].points[0].cbm_last, 3);
  assert.ok(store.state.undoEntry, "expected active undo after checklist toggle");

  // No-op mode write must NOT wipe active undo bar
  assert.equal(await store.setKaoyanWeekMode("full"), false);
  assert.ok(store.state.undoEntry, "no-op mode click must preserve existing undo entry");
  store.dispose();
});

test("Kaoyan regressions: paper_marks draft survives rerender, copy uses live draft & cleans textarea, lamp filter resets & auto-expands, CSS cascade", () => {
  const savedMarksCalls = [];
  let copiedText = "";
  const store = makeViewStore({
    state: { kaoyanState: { ...SAMPLE_STATE, title: "28 考研 <信号 & 自控>" } },
    saveKaoyanPaperMarks: async (val) => {
      savedMarksCalls.push(val);
      return true;
    },
  });
  const uiState = { kyChOpen_ch01: false };
  const callbacks = { switchTab: () => {}, rerender: () => {}, toggleCloze: () => {}, startQuiz: () => {} };

  // 1) Title HTML escaping in both KaoyanHub and CommandCenter
  const ccEl = createMockElement("div");
  renderCommandCenter(ccEl, store, { calLayout: "compact" }, callbacks);
  const ccMarkup = collectMarkup(ccEl);
  assert.match(ccMarkup, /28 考研 &lt;信号 &amp; 自控&gt;/);
  assert.doesNotMatch(ccMarkup, /<信号/);

  const kyEl = createMockElement("div");
  renderKaoyanHub(kyEl, store, uiState, callbacks);
  const kyMarkup = collectMarkup(kyEl);
  assert.match(kyMarkup, /28 考研 &lt;信号 &amp; 自控&gt;/);
  assert.doesNotMatch(kyMarkup, /<信号/);

  // 2) Entering edit mode for paper_marks: unsaved draft survives rerender AND Copy Context includes live text + triggers save
  const marksReadBtn = kyEl.querySelector(".sh-ky-marks-readonly");
  assert.ok(marksReadBtn);
  marksReadBtn.dispatch("click");
  const kyEdit1 = createMockElement("div");
  renderKaoyanHub(kyEdit1, store, uiState, callbacks);
  const marksInput = kyEdit1.querySelectorAll("input").find(i => i.type === "text");
  marksInput.value = "2.4× 泰勒余项阶数错";
  marksInput.dispatch("input");

  // Re-render (simulating filter click or checkbox update) keeps draft intact
  const kyEl2 = createMockElement("div");
  renderKaoyanHub(kyEl2, store, uiState, callbacks);
  const marksInput2 = kyEl2.querySelectorAll("input").find(i => i.type === "text");
  assert.equal(marksInput2.value, "2.4× 泰勒余项阶数错");

  // Test execCommand fallback: sets readonly, offscreen, setSelectionRange, and removes textarea even on throw
  const origExec = globalThis.document.execCommand;
  globalThis.document.execCommand = (cmd) => {
    const ta = globalThis.document.body.children[globalThis.document.body.children.length - 1];
    assert.equal(cmd, "copy");
    assert.equal(ta.attrs.readonly, "");
    assert.equal(ta.style.left, "-9999px");
    assert.deepEqual(ta._selRange, [0, ta.value.length]);
    copiedText = ta.value;
    return true;
  };
  try {
    const copyBtn = kyEl2.querySelectorAll("button").find(b => (b.innerHTML || "").includes("复制上下文"));
    assert.ok(copyBtn);
    copyBtn.dispatch("click");
    assert.match(copiedText, /2\.4× 泰勒余项阶数错/);
    assert.deepEqual(savedMarksCalls, ["2.4× 泰勒余项阶数错"]);
    assert.equal(globalThis.document.body.children.length, 0, "temp textarea must be removed");

    // Throw path still removes textarea
    globalThis.document.execCommand = () => {
      throw new Error("clipboard denied");
    };
    copyBtn.dispatch("click");
    assert.equal(globalThis.document.body.children.length, 0, "temp textarea must be removed even on throw");
  } finally {
    globalThis.document.execCommand = origExec;
  }

  // 3) Manually collapsed ch01 still expands when filtering to "yellow"
  uiState.kyLampFilter = "yellow";
  const kyYellow = createMockElement("div");
  renderKaoyanHub(kyYellow, store, uiState, callbacks);
  const chDetails = kyYellow.querySelectorAll("details").filter(d => (d.className || "").includes("sh-ky-chapter"));
  assert.equal(chDetails.length, 1);
  assert.equal(chDetails[0].open, true, "filtered chapter must expand even if manually collapsed under all");

  // 4) Stale lamp filter whose count became 0 resets automatically to "all" (both non-empty & empty syllabus)
  const allGreenStore = {
    ...store,
    state: {
      ...store.state,
      kaoyanState: {
        ...SAMPLE_STATE,
        syllabus: [
          {
            id: "ch01",
            subject: "数学",
            title: "第 1 章",
            points: [{ id: "M01-01", name: "极限", status: "green", leitner_box: 3, last_tested_week: 1, next_due_week: 5 }],
          },
        ],
      },
    },
  };
  const staleUi = { kyLampFilter: "deep_red" };
  const kyGreenReset = createMockElement("div");
  renderKaoyanHub(kyGreenReset, allGreenStore, staleUi, callbacks);
  assert.equal(staleUi.kyLampFilter, "all");
  assert.match(collectMarkup(kyGreenReset), /极限/);

  const cleanStore = {
    ...store,
    state: { ...store.state, kaoyanState: normalizeKaoyanState({}) },
  };
  const cleanUi = { kyLampFilter: "deep_red" };
  const kyReset = createMockElement("div");
  renderKaoyanHub(kyReset, cleanStore, cleanUi, callbacks);
  assert.equal(cleanUi.kyLampFilter, "all");

  // 5) Corrupted read-only & disabled states render distinct messages
  const corruptStore = {
    ...store,
    state: {
      ...store.state,
      kaoyanState: null,
      readFailedPaths: { "考研/data/kaoyan-state.json": "Unexpected token" },
    },
  };
  const kyCorrupt = createMockElement("div");
  renderKaoyanHub(kyCorrupt, corruptStore, {}, callbacks);
  assert.match(collectMarkup(kyCorrupt), /读取损坏或受阻/);

  const disabledStore = {
    ...store,
    state: {
      ...store.state,
      kaoyanState: { ...SAMPLE_STATE, enabled: false },
      readFailedPaths: {},
    },
  };
  const kyDisabled = createMockElement("div");
  renderKaoyanHub(kyDisabled, disabledStore, {}, callbacks);
  assert.match(collectMarkup(kyDisabled), /当前已停用/);

  // 6) CSS cascade guard: .sh-bar-fill-kaoyan must appear AFTER .sh-bar-fill
  const css = fs.readFileSync(path.resolve(__dirname, "..", "styles.css"), "utf8");
  const baseIdx = css.indexOf(".sh-bar-fill {");
  const kaoyanIdx = css.indexOf(".sh-bar-fill-kaoyan");
  assert.ok(baseIdx !== -1 && kaoyanIdx !== -1 && kaoyanIdx > baseIdx, ".sh-bar-fill-kaoyan must come after .sh-bar-fill");
});

test("KaoyanHub lazy/batched point rows: delegated micro-actions and deferred repair-accordion rows", () => {
  let rerenderCount = 0;
  const opened = [];
  const store = {
    state: {
      loaded: true,
      today: "2027-01-22",
      clozeMode: false,
      courses: [],
      homeworks: { todo: [], done: [] },
      opportunities: [],
      preferences: { weekly_hours_cap: 6 },
      studyProgress: { mockRuns: [], questions: {} },
      mockTimer: { active: false },
      kaoyanState: SAMPLE_STATE,
      readFailedPaths: {},
    },
    getActiveWeeklyHours: () => 0,
    openFile: (p) => opened.push(p),
    hasFile: () => true,
    refresh: () => {},
    toggleKaoyanChecklistItem: async () => true,
    setKaoyanWeekMode: async () => true,
    saveKaoyanPaperMarks: async () => true,
    _notify: () => {},
  };
  const callbacks = {
    switchTab: () => {},
    rerender: () => { rerenderCount++; },
    toggleCloze: () => {},
    startQuiz: () => {},
  };
  const fakeAction = (action, pointId = "") => {
    const attrs = { "data-ky-action": action };
    if (pointId) attrs["data-ky-point"] = pointId;
    const btn = {
      getAttribute: (k) => (k in attrs ? attrs[k] : null),
      closest: (sel) => (sel === "button[data-ky-action]" ? btn : null),
    };
    return btn;
  };

  const uiState = {};
  const kyEl = createMockElement("div");
  renderKaoyanHub(kyEl, store, uiState, callbacks);

  const treeLists = kyEl.querySelectorAll(".sh-ky-points");
  const ch02List = treeLists.find(l => (l.innerHTML || "").includes('data-key="ky-pt-M02-01"'));
  assert.ok(ch02List, "expected chapter 2 point list markup");
  assert.match(ch02List.innerHTML, /data-ky-action="toggle-point"/);
  assert.match(ch02List.innerHTML, /data-key="ky-pt-M02-01"/);
  assert.match(ch02List.innerHTML, /分段函数在分界点的可导性判定/);

  const accs = kyEl.querySelectorAll(".sh-ky-accordion");
  assert.equal(accs.length, 2);
  for (const acc of accs) {
    const list = acc.querySelector(".sh-ky-points");
    assert.ok(list);
    assert.equal(list.children.length, 0, "collapsed accordion must not construct point rows");
  }

  const deferredAcc = accs[0];
  deferredAcc.open = true;
  deferredAcc.dispatch("toggle", { currentTarget: deferredAcc });
  assert.equal(uiState.kyDeferredOpen, true);
  assert.match(deferredAcc.querySelector(".sh-ky-points").innerHTML, /隐函数求导与切线方程/);

  const triggerClick = { target: fakeAction("toggle-point", "M02-01") };
  ch02List.dispatch("click", triggerClick);
  assert.equal(uiState.kyActivePointId, "M02-01");
  assert.equal(rerenderCount, 1);
  ch02List.dispatch("click", triggerClick);
  assert.equal(uiState.kyActivePointId, null);

  uiState.kyActivePointId = "M02-01";
  const activeEl = createMockElement("div");
  renderKaoyanHub(activeEl, store, uiState, callbacks);
  const activeList = activeEl.querySelectorAll(".sh-ky-points").find(l => (l.innerHTML || "").includes('data-key="ky-pt-M02-01"'));
  assert.match(activeList.innerHTML, /sh-collapse is-open/);
  assert.match(activeList.innerHTML, /data-ky-action="copy-ref"/);
  assert.match(activeList.innerHTML, /data-ky-action="open-exam"/);
  assert.match(activeList.innerHTML, /data-ky-action="copy-summary"/);

  activeList.dispatch("click", { target: fakeAction("open-exam") });
  assert.deepEqual(opened, ["考研/weekly/W03_Exam.md"]);

  let copied = "";
  const origExec = globalThis.document.execCommand;
  globalThis.document.execCommand = () => {
    const ta = globalThis.document.body.children[globalThis.document.body.children.length - 1];
    copied = ta.value;
    return true;
  };
  try {
    activeList.dispatch("click", { target: fakeAction("copy-ref", "M02-01") });
  } finally {
    globalThis.document.execCommand = origExec;
  }
  assert.equal(copied, "W03-B2");

  const openUi = { kyDueReviewOpen: true };
  const openEl = createMockElement("div");
  renderKaoyanHub(openEl, store, openUi, callbacks);
  const dueAcc = openEl.querySelectorAll(".sh-ky-accordion")[1];
  assert.equal(dueAcc.open, true);
  assert.match(dueAcc.querySelector(".sh-ky-points").innerHTML, /变限积分极限与洛必达适用条件/);
});

test("#62 KaoyanHub copy context saves the exact live DOM input value when stale closure input differs", () => {
  const basePaperMarks = SAMPLE_STATE.current_week.paper_marks;
  const savedMarksCalls = [];
  let copiedText = "";
  const store = makeViewStore({
    saveKaoyanPaperMarks: async (val) => {
      savedMarksCalls.push(val);
      return true;
    },
  });
  const callbacks = { switchTab: () => {}, rerender: () => {}, toggleCloze: () => {}, startQuiz: () => {} };

  const origExec = globalThis.document.execCommand;
  globalThis.document.execCommand = () => {
    const ta = globalThis.document.body.children[globalThis.document.body.children.length - 1];
    copiedText = ta.value;
    return true;
  };

  try {
    // Case A: 旧闭包 marksIn 为中间旧值，活 DOM input 已改为新值
    const uiA = { kyMarksEditing: true, kyMarksDraft: { weekId: SAMPLE_STATE.current_week.week_id, base: basePaperMarks, value: "旧闭包值" } };
    const elA = createMockElement("div");
    renderKaoyanHub(elA, store, uiA, callbacks);
    const marksRowA = elA.querySelector(".sh-ky-marks-row");
    const staleInA = marksRowA.querySelector("input");
    const freshInA = createMockElement("input");
    freshInA.type = "text";
    freshInA.value = "活DOM新值 3.1×";
    const idxA = marksRowA.children.indexOf(staleInA);
    freshInA.parent = marksRowA;
    marksRowA.children[idxA] = freshInA;
    const copyBtnA = elA.querySelectorAll("button").find(b => (b.innerHTML || "").includes("复制上下文"));
    assert.ok(copyBtnA);
    assert.ok(copyBtnA.closest(".sh-ky-hero"));
    copyBtnA.dispatch("click", { currentTarget: copyBtnA });
    assert.match(copiedText, /活DOM新值 3\.1×/);
    assert.deepEqual(savedMarksCalls, ["活DOM新值 3.1×"]);

    // Case B: 旧闭包 marksIn 等于 basePaperMarks，活 DOM input 已改为另一值
    const uiB = { kyMarksEditing: true };
    const elB = createMockElement("div");
    renderKaoyanHub(elB, store, uiB, callbacks);
    const marksRowB = elB.querySelector(".sh-ky-marks-row");
    const staleInB = marksRowB.querySelector("input");
    assert.equal(staleInB.value, basePaperMarks);
    const freshInB = createMockElement("input");
    freshInB.type = "text";
    freshInB.value = "活DOM新值 3.2×";
    const idxB = marksRowB.children.indexOf(staleInB);
    freshInB.parent = marksRowB;
    marksRowB.children[idxB] = freshInB;
    const copyBtnB = elB.querySelectorAll("button").find(b => (b.innerHTML || "").includes("复制上下文"));
    copyBtnB.dispatch("click", { currentTarget: copyBtnB });
    assert.match(copiedText, /活DOM新值 3\.2×/);
    assert.deepEqual(savedMarksCalls, ["活DOM新值 3.1×", "活DOM新值 3.2×"]);

    // Case C: 旧闭包 marksIn 为脏值，活 DOM input 等于 basePaperMarks（不应误存旧值）
    const uiC = { kyMarksEditing: true, kyMarksDraft: { weekId: SAMPLE_STATE.current_week.week_id, base: basePaperMarks, value: "不应保存的旧脏值" } };
    const elC = createMockElement("div");
    renderKaoyanHub(elC, store, uiC, callbacks);
    const marksRowC = elC.querySelector(".sh-ky-marks-row");
    const staleInC = marksRowC.querySelector("input");
    const freshInC = createMockElement("input");
    freshInC.type = "text";
    freshInC.value = basePaperMarks;
    const idxC = marksRowC.children.indexOf(staleInC);
    freshInC.parent = marksRowC;
    marksRowC.children[idxC] = freshInC;
    const copyBtnC = elC.querySelectorAll("button").find(b => (b.innerHTML || "").includes("复制上下文"));
    copyBtnC.dispatch("click", { currentTarget: copyBtnC });
    assert.ok(copiedText.includes(basePaperMarks));
    assert.doesNotMatch(copiedText, /不应保存的旧脏值/);
    assert.deepEqual(savedMarksCalls, ["活DOM新值 3.1×", "活DOM新值 3.2×"]);
  } finally {
    globalThis.document.execCommand = origExec;
  }
});

test("#63 KaoyanHub exits paper_marks editing mode after save succeeds even when store.emit() fires before return true", async () => {
  const listeners = new Set();
  let saveOk = false;
  const store = makeViewStore({
    saveKaoyanPaperMarks: async () => {
      if (!saveOk) return false;
      // 模拟 emit() 在 return true 之前同步触发
      for (const fn of listeners) fn(store.state);
      return true;
    },
  });
  const uiState = {
    kyMarksEditing: true,
    kyMarksDraft: { weekId: SAMPLE_STATE.current_week.week_id, base: SAMPLE_STATE.current_week.paper_marks, value: "待保存备注" },
  };
  let rerenderCount = 0;
  const container = createMockElement("div");
  const rerender = () => {
    rerenderCount += 1;
    container.empty();
    renderKaoyanHub(container, store, uiState, { switchTab: () => {}, rerender, toggleCloze: () => {}, startQuiz: () => {} });
  };
  listeners.add(rerender);
  rerender();

  // 1. 保存失败：留在编辑态且不丢草稿
  let saveBtn = container.querySelectorAll("button").find(b => b.attrs["data-role"] === "ky-marks-save");
  assert.ok(saveBtn);
  const fnsFail = saveBtn.listeners.click || [];
  for (const fn of fnsFail) await fn({ currentTarget: saveBtn, preventDefault() {} });
  assert.equal(uiState.kyMarksEditing, true);
  assert.equal(uiState.kyMarksDraft?.value, "待保存备注");
  assert.equal(container.querySelector(".sh-ky-marks-readonly"), null);

  // 2. 保存成功（emit 先于 return true）：清空草稿、退出编辑态、补调 rerender 并回到只读行
  saveOk = true;
  const beforeOkRerender = rerenderCount;
  saveBtn = container.querySelectorAll("button").find(b => b.attrs["data-role"] === "ky-marks-save");
  const fnsOk = saveBtn.listeners.click || [];
  for (const fn of fnsOk) await fn({ currentTarget: saveBtn, preventDefault() {} });
  assert.equal(uiState.kyMarksEditing, false);
  assert.equal(uiState.kyMarksDraft, null);
  assert.ok(rerenderCount > beforeOkRerender);
  assert.ok(container.querySelector(".sh-ky-marks-readonly"));
});
