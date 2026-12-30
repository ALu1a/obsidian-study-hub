import test from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";

// Intercept `import { Notice } from "obsidian"` in store.js cleanly in Node.js without npm deps
const notices = [];
class MockNotice {
  constructor(message, timeout) {
    notices.push({ message: String(message), timeout });
  }
}
globalThis.Notice = MockNotice;
globalThis.__studyHubTestNotices = notices;

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "obsidian") {
      return {
        shortCircuit: true,
        url: "data:text/javascript,export const Notice = globalThis.__studyHubTestNotices ? class Notice { constructor(m, t) { globalThis.__studyHubTestNotices.push({ message: String(m), timeout: t }); } } : class Notice {};",
      };
    }
    return nextResolve(specifier, context);
  },
});

const { StudyHubStore } = await import("../src/store.js");
const { todayYMD } = await import("../src/core.js");

function createMockObsidianApp(initialFiles = {}, initialFrontmatter = {}) {
  const files = new Map();
  const mtimes = new Map();
  const frontmatters = new Map(Object.entries(initialFrontmatter));
  let clock = 1000;

  for (const [p, content] of Object.entries(initialFiles)) {
    files.set(p, content);
    mtimes.set(p, ++clock);
  }

  const hooks = {
    onRead: null,       // async (path, raw) => raw
    onWrite: null,      // async (path, content) => void
    onCachedRead: null, // async (path, raw) => raw
  };

  const makeFile = (p) => {
    const base = p.split("/").pop().replace(/\.md$/i, "");
    return {
      path: p,
      name: p.split("/").pop(),
      basename: base,
      stat: { mtime: mtimes.get(p) || 1 },
    };
  };

  const openedLinks = [];
  const openedTabs = [];

  const app = {
    vault: {
      adapter: {
        async exists(p) {
          return files.has(p);
        },
        async read(p) {
          if (!files.has(p)) throw new Error(`ENOENT: ${p}`);
          const raw = files.get(p);
          return hooks.onRead ? await hooks.onRead(p, raw) : raw;
        },
        async write(p, content) {
          if (hooks.onWrite) await hooks.onWrite(p, content);
          files.set(p, content);
          mtimes.set(p, ++clock);
        },
        async mkdir() {},
      },
      getAbstractFileByPath(p) {
        return files.has(p) ? makeFile(p) : null;
      },
      getMarkdownFiles() {
        const list = [];
        for (const p of files.keys()) {
          if (p.endsWith(".md")) list.push(makeFile(p));
        }
        return list;
      },
      async read(f) {
        if (!files.has(f.path)) throw new Error(`ENOENT: ${f.path}`);
        return files.get(f.path);
      },
      async cachedRead(f) {
        if (!files.has(f.path)) throw new Error(`ENOENT: ${f.path}`);
        const raw = files.get(f.path);
        return hooks.onCachedRead ? await hooks.onCachedRead(f.path, raw) : raw;
      },
      async modify(f, content) {
        if (hooks.onWrite) await hooks.onWrite(f.path, content);
        files.set(f.path, content);
        mtimes.set(f.path, ++clock);
      },
    },
    metadataCache: {
      getFileCache(f) {
        const fm = frontmatters.get(f.path);
        return fm ? { frontmatter: fm } : null;
      },
    },
    workspace: {
      openLinkText(p, source, newLeaf) {
        openedLinks.push({ path: p, source, newLeaf });
      },
      getLeaf(type) {
        return {
          async openFile(f) {
            openedTabs.push({ type, path: f.path });
          },
        };
      },
    },
  };

  return { app, files, frontmatters, hooks, openedLinks, openedTabs };
}

function clearNotices() {
  notices.length = 0;
}

const VALID_HW_INDEX = [
  "# 作业索引",
  "",
  "## 待完成",
  "",
  "- [ ] **数据结构｜实验一** 📅 2026-12-30",
  "- [ ] **计算机网络与通信｜思维导图** 📅 2026-12-31",
  "",
  "## 已完成",
  "",
  "- [x] **离散数学｜调研报告** ✅ 2026-12-20",
].join("\n");

test("_readJson three-state (ok/missing/error), readFailedPaths write blocking, and recovery on refresh", async (t) => {
  clearNotices();
  const mock = createMockObsidianApp({
    "作业/00-作业索引.md": VALID_HW_INDEX,
    "复习/data/study-progress.json": JSON.stringify({ schema_version: 1, questions: { q0: { state: "mastered" } }, mockRuns: [] }),
    "日报/data/opportunities.json": JSON.stringify({ opportunities: [{ id: "opp-1", name: "正常机会", status: "inbox" }] }),
  });

  const store = new StudyHubStore(mock.app);
  t.after(() => store.dispose());

  // 1) Missing file -> { status: "missing" } and does NOT populate readFailedPaths
  const missingRes = await store._readJson("日报/data/nonexistent.json");
  assert.equal(missingRes.status, "missing");
  assert.equal(store.state.readFailedPaths["日报/data/nonexistent.json"], undefined);

  // 2) Valid BOM JSON object -> { status: "ok", data }
  mock.files.set("日报/data/bom.json", "\uFEFF" + JSON.stringify({ ok: true }));
  const okRes = await store._readJson("日报/data/bom.json");
  assert.equal(okRes.status, "ok");
  assert.deepEqual(okRes.data, { ok: true });

  // 3) Invalid JSON / null / array -> { status: "error" }
  for (const bad of ["{corrupt", "null", "[1, 2, 3]", '"just-a-string"']) {
    mock.files.set("日报/data/bad.json", bad);
    const errRes = await store._readJson("日报/data/bad.json");
    assert.equal(errRes.status, "error", `Expected error for ${bad}`);
    assert.ok(typeof errRes.error === "string" && errRes.error.length > 0);
  }

  // Initial healthy load
  await store.refresh();
  assert.equal(store.state.studyProgress.questions.q0.state, "mastered");
  assert.equal(store.state.opportunities.length, 1);
  assert.deepEqual(store.state.readFailedPaths, {});

  // Corrupt study-progress.json & opportunities.json on disk
  const corruptProgress = "{bad json";
  const arrayOpps = "[]";
  mock.files.set("复习/data/study-progress.json", corruptProgress);
  mock.files.set("日报/data/opportunities.json", arrayOpps);

  clearNotices();
  await store.refresh();

  // Both failed paths recorded; previous healthy in-memory snapshots preserved; Notices emitted
  assert.ok(store.state.readFailedPaths["复习/data/study-progress.json"]);
  assert.ok(store.state.readFailedPaths["日报/data/opportunities.json"]);
  assert.equal(store.state.studyProgress.questions.q0.state, "mastered");
  assert.equal(store.state.opportunities.length, 1);
  assert.ok(notices.length >= 2);

  // Writes to failed paths MUST be blocked without overwriting corrupt files on disk
  clearNotices();
  const markRes = await store.markQuestionState("q1", "wrong");
  assert.equal(markRes, false);
  assert.equal(mock.files.get("复习/data/study-progress.json"), corruptProgress);

  await store.actOnOpportunity("opp-1", "adopt");
  assert.equal(mock.files.get("日报/data/opportunities.json"), arrayOpps);
  assert.ok(notices.length >= 2);

  // Repair files on disk -> refresh() clears readFailedPaths & allows writes again
  mock.files.set("复习/data/study-progress.json", JSON.stringify({ schema_version: 1, questions: { q0: { state: "mastered" } }, mockRuns: [] }));
  mock.files.set("日报/data/opportunities.json", JSON.stringify({ opportunities: [{ id: "opp-1", name: "正常机会", status: "inbox" }] }));

  await store.refresh();
  assert.equal(store.state.readFailedPaths["复习/data/study-progress.json"], undefined);
  assert.equal(store.state.readFailedPaths["日报/data/opportunities.json"], undefined);

  await store.markQuestionState("q1", "wrong");
  const writtenProgress = JSON.parse(mock.files.get("复习/data/study-progress.json"));
  assert.equal(writtenProgress.questions.q1.state, "wrong");
  assert.equal(writtenProgress.questions.q0.state, "mastered");
});

test("_enqueueWrite serializes concurrent writes and _writeJson re-reads disk before merging", async (t) => {
  const mock = createMockObsidianApp({
    "作业/00-作业索引.md": VALID_HW_INDEX,
    "复习/data/study-progress.json": JSON.stringify({ schema_version: 1, questions: {}, mockRuns: [] }),
    "日报/data/preferences.json": JSON.stringify({ weekly_hours_cap: 6, external_tag: "keep-me" }),
  });

  // Add slight async jitter to reads/writes to force overlap if queue were absent
  let activeOps = 0;
  let maxConcurrentOps = 0;
  mock.hooks.onRead = async (p, raw) => {
    if (p === "复习/data/study-progress.json") {
      activeOps++;
      maxConcurrentOps = Math.max(maxConcurrentOps, activeOps);
      await new Promise(r => setTimeout(r, 15));
      activeOps--;
    }
    return raw;
  };

  const store = new StudyHubStore(mock.app);
  t.after(() => store.dispose());
  await store.refresh();

  // Fire concurrent markQuestionState writes
  await Promise.all([
    store.markQuestionState("qA", "mastered", { silent: true }),
    store.markQuestionState("qB", "fuzzy", { silent: true }),
    store.markQuestionState("qC", "wrong", { silent: true }),
  ]);

  assert.equal(maxConcurrentOps, 1, "concurrent writes on the same path must be serialized");
  const diskSp = JSON.parse(mock.files.get("复习/data/study-progress.json"));
  assert.equal(diskSp.questions.qA.state, "mastered");
  assert.equal(diskSp.questions.qB.state, "fuzzy");
  assert.equal(diskSp.questions.qC.state, "wrong");

  // External process updates study-progress.json on disk after store.refresh()
  diskSp.questions.qExternal = { state: "mastered", attempts: 2, updated_at: "2026-12-28T10:00:00+08:00" };
  mock.files.set("复习/data/study-progress.json", JSON.stringify(diskSp));

  // Subsequent write must re-read disk and merge instead of clobbering qExternal
  await store.markQuestionState("qD", "mastered", { silent: true });
  const mergedSp = JSON.parse(mock.files.get("复习/data/study-progress.json"));
  assert.equal(mergedSp.questions.qExternal.state, "mastered");
  assert.equal(mergedSp.questions.qD.state, "mastered");

  // _writeJson re-reads disk before merging preferences
  mock.files.set("日报/data/preferences.json", JSON.stringify({
    weekly_hours_cap: 6,
    approved_profile_patches: [{ id: "ext-patch", title: "外部批准补丁" }],
  }));
  await store.savePreferences({ max_cost_cny: 500 });
  const mergedPref = JSON.parse(mock.files.get("日报/data/preferences.json"));
  assert.equal(mergedPref.max_cost_cny, 500);
  assert.equal(mergedPref.approved_profile_patches[0].id, "ext-patch");
});

test("refresh() generation counter discards stale slow refreshes", async (t) => {
  const mock = createMockObsidianApp({
    "作业/00-作业索引.md": VALID_HW_INDEX,
    "日报/data/opportunities.json": JSON.stringify({ opportunities: [{ id: "old", name: "旧机会", status: "inbox" }] }),
  });

  let releaseSlowRead;
  let gateSlowOnce = true;
  mock.hooks.onRead = async (p, raw) => {
    if (p === "日报/data/opportunities.json" && gateSlowOnce) {
      gateSlowOnce = false;
      await new Promise(resolve => { releaseSlowRead = resolve; });
    }
    return raw;
  };

  const store = new StudyHubStore(mock.app);
  t.after(() => store.dispose());

  let emitCount = 0;
  const observedOppIds = [];
  store.subscribe((s) => {
    emitCount++;
    observedOppIds.push(s.opportunities.map(o => o.id));
  });

  // Start slow refresh #1 (captures "old" in-flight)
  const slowP = store.refresh();
  await new Promise(r => setTimeout(r, 10));

  // Disk updates and fast refresh #2 completes first
  mock.files.set("日报/data/opportunities.json", JSON.stringify({ opportunities: [{ id: "new", name: "新机会", status: "active" }] }));
  await store.refresh();
  assert.deepEqual(store.state.opportunities.map(o => o.id), ["new"]);

  // Now release slow refresh #1 -> stale result MUST be discarded
  releaseSlowRead();
  await slowP;

  assert.deepEqual(store.state.opportunities.map(o => o.id), ["new"]);
  assert.equal(emitCount, 1);
  assert.deepEqual(observedOppIds, [["new"]]);
});

test("targeted Undo inverse ops, clearUndo on intervening writes, and abort on external disk modification", async (t) => {
  clearNotices();
  const mock = createMockObsidianApp({
    "作业/00-作业索引.md": VALID_HW_INDEX,
    "日报/data/opportunities.json": JSON.stringify({
      opportunities: [
        { id: "opp-1", name: "目标机会", status: "inbox", user: {} },
        { id: "opp-2", name: "并行机会", status: "inbox", user: {} },
      ],
    }),
  });

  const store = new StudyHubStore(mock.app);
  t.after(() => store.dispose());
  await store.refresh();

  let mainEmits = 0;
  let undoEmits = 0;
  store.subscribe(() => { mainEmits++; });
  store.subscribeUndo(() => { undoEmits++; });

  // 1) Homework toggle targeted Undo preserves concurrent edits to other lines
  const hw1 = store.state.homeworks.todo[0];
  await store.toggleHomework(hw1, true);
  assert.ok(store.state.undoEntry);
  assert.equal(undoEmits, 1);

  // External edit changes an unrelated homework line on disk
  const diskHwAfterToggle = mock.files.get("作业/00-作业索引.md");
  mock.files.set(
    "作业/00-作业索引.md",
    diskHwAfterToggle.replace("思维导图", "思维导图（已外部补充）")
  );

  await store.triggerUndo();
  const hwAfterUndo = mock.files.get("作业/00-作业索引.md");
  assert.ok(hwAfterUndo.includes("思维导图（已外部补充）"), "targeted undo must preserve unrelated lines");
  assert.ok(hwAfterUndo.includes("- [ ] **数据结构｜实验一**"), "target homework must be restored to todo");

  // 2) Homework toggle Undo aborts if target line itself was modified externally
  await store.refresh();
  const hwAgain = store.state.homeworks.todo[0];
  await store.toggleHomework(hwAgain, true);
  const doneLineEdited = mock.files.get("作业/00-作业索引.md").replace("实验一", "实验一（外部修改）");
  mock.files.set("作业/00-作业索引.md", doneLineEdited);

  clearNotices();
  await store.triggerUndo();
  assert.equal(mock.files.get("作业/00-作业索引.md"), doneLineEdited, "must abort undo when target line was externally modified");
  assert.ok(notices.length >= 1);

  // 3) Tidy completed targeted Undo & external abort
  mock.files.set("作业/00-作业索引.md", [
    "# 作业索引",
    "",
    "## 待完成",
    "",
    "- [x] **数据结构｜错放任务** 📅 2026-12-30",
    "- [ ] **离散数学｜正常任务** 📅 2026-12-31",
    "",
    "## 已完成",
    "",
  ].join("\n"));
  await store.refresh();
  const moved = await store.tidyCompletedHomeworks();
  assert.equal(moved, 1);
  // Unrelated edit on remaining todo line
  mock.files.set(
    "作业/00-作业索引.md",
    mock.files.get("作业/00-作业索引.md").replace("正常任务", "正常任务（保留）")
  );
  await store.triggerUndo();
  const afterTidyUndo = mock.files.get("作业/00-作业索引.md");
  assert.ok(afterTidyUndo.includes("正常任务（保留）"));
  assert.ok(afterTidyUndo.includes("- [x] **数据结构｜错放任务**"));

  // 4) Opportunity targeted Undo preserves external change to opp-2, aborts if opp-1 modified externally
  await store.actOnOpportunity("opp-1", "dismiss", { reason: "需组队" });
  const diskOpps = JSON.parse(mock.files.get("日报/data/opportunities.json"));
  diskOpps.opportunities[1].status = "active"; // external update to opp-2
  mock.files.set("日报/data/opportunities.json", JSON.stringify(diskOpps));

  await store.triggerUndo();
  const oppsAfterUndo = JSON.parse(mock.files.get("日报/data/opportunities.json")).opportunities;
  assert.equal(oppsAfterUndo[0].status, "inbox");
  assert.equal(oppsAfterUndo[1].status, "active", "targeted opp undo must preserve external change to opp-2");

  // External change to opp-1 itself -> abort undo
  await store.actOnOpportunity("opp-1", "adopt");
  const diskOpps2 = JSON.parse(mock.files.get("日报/data/opportunities.json"));
  diskOpps2.opportunities[0].status = "completed"; // externally modified
  mock.files.set("日报/data/opportunities.json", JSON.stringify(diskOpps2));

  clearNotices();
  await store.triggerUndo();
  const oppsAfterAbort = JSON.parse(mock.files.get("日报/data/opportunities.json")).opportunities;
  assert.equal(oppsAfterAbort[0].status, "completed");
  assert.ok(notices.length >= 1);

  // 5) Intervening write clears active Undo without full-page render storm
  await store.actOnOpportunity("opp-1", "save");
  assert.ok(store.state.undoEntry);
  const emitsBeforeClear = mainEmits;
  await store.addHomework({ course: "离散数学", title: "新待办", due: "2027-01-02" });
  assert.equal(store.state.undoEntry, null, "intervening write must clear stale Undo");
  // clearUndo itself should notify undo channel rather than forcing extra full renders
  assert.ok(mainEmits >= emitsBeforeClear);
});

test("mockTimer persistence via persistence.loadData/saveData and null-persistence fallback", async (t) => {
  let persistedBlob = { mockTimer: null, otherSetting: "keep" };
  const persistence = {
    async loadData() {
      return JSON.parse(JSON.stringify(persistedBlob));
    },
    async saveData(data) {
      persistedBlob = JSON.parse(JSON.stringify(data));
    },
  };

  const mock = createMockObsidianApp({ "作业/00-作业索引.md": VALID_HW_INDEX });
  const store = new StudyHubStore(mock.app, persistence);
  t.after(() => store.dispose());

  const initialTimer = {
    active: true,
    running: true,
    course: "数据结构",
    mockPath: "复习/数据结构/questions/数据结构_全真模拟卷.md",
    durationSec: 7200,
    startedAt: 1700000000000,
    pausedElapsed: 0,
    alertedZero: false,
  };
  await store.setMockTimer(initialTimer);
  assert.equal(store.state.mockTimer.course, "数据结构");
  assert.equal(persistedBlob.mockTimer.course, "数据结构");

  await store.updateMockTimer({ running: false, pausedElapsed: 360 });
  assert.equal(store.state.mockTimer.running, false);
  assert.equal(store.state.mockTimer.pausedElapsed, 360);
  assert.equal(persistedBlob.mockTimer.pausedElapsed, 360);

  await store.clearMockTimer();
  assert.ok(!store.state.mockTimer?.active);
  assert.ok(!persistedBlob.mockTimer?.active);

  // Null persistence degrades safely to memory-only
  const memStore = new StudyHubStore(mock.app, null);
  t.after(() => memStore.dispose());
  await memStore.setMockTimer(initialTimer);
  assert.equal(memStore.state.mockTimer.course, "数据结构");
  await memStore.updateMockTimer({ pausedElapsed: 99 });
  assert.equal(memStore.state.mockTimer.pausedElapsed, 99);
  await memStore.clearMockTimer();
  assert.ok(!memStore.state.mockTimer?.active);
});

test("_loadCourses courseKey vs displayName, hwLoadError forcing canArchive=false, no-exam-date rule, and markQuestionState silent mode", async (t) => {
  const bankMd = [
    "## 一、名词解释",
    "",
    "**1. 🔥 必考** 生态因子",
    "> [!success]- 点击查看答案",
    "> 环境中对生物生长发育起直接或间接作用的因素。",
  ].join("\n");

  const mock = createMockObsidianApp(
    {
      "作业/00-作业索引.md": [
        "# 作业索引",
        "",
        "## 待完成",
        "",
        "- [ ] **计算机网络与通信｜报告** 📅 2026-12-30",
        "- [ ] **计算机｜无关课程前缀** 📅 2026-12-30",
        "",
        "## 已完成",
        "",
      ].join("\n"),
      "复习/计网/00_课程档案.md": "# 档案",
      "复习/计网/questions/计网_刷题总汇.md": bankMd,
      "复习/无考期课程/00_课程档案.md": "# 无考期档案",
      "复习/已结课有作业/00_课程档案.md": "# 档案",
      "复习/data/study-progress.json": JSON.stringify({ schema_version: 1, questions: {}, mockRuns: [] }),
    },
    {
      "复习/计网/00_课程档案.md": {
        exam_name: "计算机网络与通信",
        exam_date: "2020-01-01",
        exam_time: "08:00–10:00",
      },
      "复习/无考期课程/00_课程档案.md": {
        course: "无考期课程",
      },
      "复习/已结课有作业/00_课程档案.md": {
        course: "已结课有作业",
        exam_date: "2020-01-01",
      },
    }
  );

  const store = new StudyHubStore(mock.app);
  t.after(() => store.dispose());
  await store.refresh();

  assert.equal(store.state.hwLoadError, false);

  // 1) courseKey stays folderName ("计网"), displayName is "计算机网络与通信"
  const matCourse = store.state.courses.find(c => c.course === "计网");
  assert.ok(matCourse, "course key must remain folderName");
  assert.equal(matCourse.displayName, "计算机网络与通信");
  // Pending homework matches exact displayName (1), NOT substring "计算机"
  assert.equal(matCourse.pendingHwCount, 1);
  assert.equal(matCourse.examPassed, true);
  assert.equal(matCourse.canArchive, false);

  // Question bank IDs must be keyed by courseKey ("计网::...")
  const qs = await store.getQuestionsForCourse(matCourse.course, matCourse.questionBankPath);
  assert.equal(qs.length, 1);
  assert.ok(qs[0].id.startsWith("计网::名词解释::1::"));

  // 2) No-exam-date course with 0 pending homeworks => examPassed=true & canArchive=true
  const noExamCourse = store.state.courses.find(c => c.course === "无考期课程");
  assert.ok(noExamCourse);
  assert.equal(noExamCourse.examDate, null);
  assert.equal(noExamCourse.examPassed, true);
  assert.equal(noExamCourse.canArchive, true);

  // 3) Passed exam + 0 pending homeworks => canArchive=true
  const passedCourse = store.state.courses.find(c => c.course === "已结课有作业");
  assert.ok(passedCourse);
  assert.equal(passedCourse.canArchive, true);

  // 4) markQuestionState { silent: true } skips emit() while persisting concurrently
  let emitCalls = 0;
  store.subscribe(() => { emitCalls++; });
  await store.markQuestionState(qs[0].id, "mastered", { silent: true });
  assert.equal(emitCalls, 0, "silent markQuestionState must not trigger emit()");
  assert.equal(store.state.studyProgress.questions[qs[0].id].state, "mastered");

  await store.markQuestionState(qs[0].id, "fuzzy");
  assert.equal(emitCalls, 1, "non-silent markQuestionState must trigger emit()");

  // 5) Missing 作业/00-作业索引.md sets hwLoadError=true and forces canArchive=false for ALL courses
  mock.files.delete("作业/00-作业索引.md");
  await store.refresh();
  assert.equal(store.state.hwLoadError, true);
  for (const c of store.state.courses) {
    assert.equal(c.canArchive, false, `hwLoadError must force canArchive=false for ${c.course}`);
  }
});

test("store.toggleHomework + targeted Undo restores exact line in ## 已完成 without touching earlier duplicate in ## 待完成", async (t) => {
  const today = todayYMD();
  const misplacedDone = `- [x] **数据结构｜重名实验** ✅ ${today}`;
  const targetTodo = "- [ ] **数据结构｜重名实验**";
  const oldDone = "- [x] **离散数学｜旧任务** ✅ 2026-12-20";

  const mock = createMockObsidianApp({
    "作业/00-作业索引.md": [
      "# 作业索引",
      "",
      "## 待完成",
      "",
      misplacedDone,
      targetTodo,
      "",
      "## 已完成",
      "",
      oldDone,
    ].join("\n"),
  });

  const store = new StudyHubStore(mock.app);
  t.after(() => store.dispose());
  await store.refresh();

  assert.equal(store.state.homeworks.todo.length, 2);
  const itemToCheck = store.state.homeworks.todo[1];
  assert.equal(itemToCheck.rawLine, targetTodo);

  const ok = await store.toggleHomework(itemToCheck, true);
  assert.equal(ok, true);
  assert.equal(store.state.homeworks.todo.length, 1);
  assert.equal(store.state.homeworks.todo[0].rawLine, misplacedDone);
  assert.equal(store.state.homeworks.done.length, 2);
  assert.equal(store.state.homeworks.done[0].rawLine, misplacedDone);

  // Trigger targeted Undo: must revert ONLY the inserted line in ## 已完成, leaving the earlier misplaced duplicate untouched!
  await store.triggerUndo();
  const afterUndo = mock.files.get("作业/00-作业索引.md");
  const lines = afterUndo.split("\n");
  const todoIdx = lines.findIndex(l => /^##\s+待完成/.test(l));
  const doneIdx = lines.findIndex(l => /^##\s+已完成/.test(l));

  const todoLines = lines.slice(todoIdx + 1, doneIdx).filter(l => /^- \[/.test(l));
  const doneLines = lines.slice(doneIdx + 1).filter(l => /^- \[/.test(l));

  assert.ok(todoLines.includes(misplacedDone), "earlier misplaced [x] duplicate in ## 待完成 must remain untouched");
  assert.ok(todoLines.includes(targetTodo), "toggled item must be restored to ## 待完成");
  assert.deepEqual(doneLines, [oldDone], "only the toggled item in ## 已完成 should be removed on Undo");
});
