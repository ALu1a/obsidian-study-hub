import test from "node:test";
import assert from "node:assert/strict";

const notices = [];
class MockNotice {
  constructor(message, timeout) {
    notices.push({ message: String(message), timeout });
  }
}
globalThis.Notice = MockNotice;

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
    onRead: null,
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
        return files.get(f.path);
      },
      async modify(f, content) {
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
  };

  return { app, files, frontmatters, hooks };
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
    "日报/data/preferences.json": JSON.stringify({ weekly_hours_cap: 6 }),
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
  const undoBefore = undoEmits;
  await store.addHomework({ course: "离散数学", title: "新待办", due: "2027-01-02" });
  assert.equal(store.state.undoEntry, null, "intervening write must clear stale Undo");
  // clearUndo itself should notify undo channel rather than forcing extra full renders
  assert.equal(mainEmits, emitsBeforeClear + 1, "addHomework must emit exactly one state change");
  assert.equal(undoEmits, undoBefore + 1, "clearUndo must notify the undo channel once");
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
  assert.equal(persistedBlob.otherSetting, "keep");

  await store.updateMockTimer({ running: false, pausedElapsed: 360 });
  assert.equal(store.state.mockTimer.running, false);
  assert.equal(store.state.mockTimer.pausedElapsed, 360);
  assert.equal(persistedBlob.mockTimer.pausedElapsed, 360);
  assert.equal(persistedBlob.otherSetting, "keep");

  await store.clearMockTimer();
  assert.ok(!store.state.mockTimer?.active);
  assert.ok(!persistedBlob.mockTimer?.active);
  assert.equal(persistedBlob.otherSetting, "keep");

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

test("Issue #10: stale overlapping refresh() neither sets new readFailedPaths nor clears newer errors", async (t) => {
  // Case A: slow failing refresh #1 finishes after fast healthy refresh #2
  clearNotices();
  const mockA = createMockObsidianApp({
    "作业/00-作业索引.md": VALID_HW_INDEX,
    "日报/data/opportunities.json": "{broken",
  });
  let releaseSlowFail;
  let gateFailOnce = true;
  mockA.hooks.onRead = async (p, raw) => {
    if (p === "日报/data/opportunities.json" && gateFailOnce) {
      gateFailOnce = false;
      await new Promise(resolve => { releaseSlowFail = resolve; });
    }
    return raw;
  };

  const storeA = new StudyHubStore(mockA.app);
  t.after(() => storeA.dispose());

  const slowFailP = storeA.refresh();
  await new Promise(r => setTimeout(r, 10));

  mockA.files.set("日报/data/opportunities.json", JSON.stringify({ opportunities: [{ id: "ok", status: "inbox" }] }));
  const ok2 = await storeA.refresh();
  assert.equal(ok2, true);
  assert.deepEqual(storeA.state.readFailedPaths, {});

  releaseSlowFail();
  const res1 = await slowFailP;
  assert.equal(res1, false);
  assert.deepEqual(storeA.state.readFailedPaths, {}, "stale slow failure must not pollute readFailedPaths");
  assert.equal(notices.length, 0, "stale slow failure must not emit read-error Notice");

  // Case B: slow succeeding refresh #1 finishes after fast failing refresh #2
  clearNotices();
  const mockB = createMockObsidianApp({
    "作业/00-作业索引.md": VALID_HW_INDEX,
    "日报/data/opportunities.json": JSON.stringify({ opportunities: [{ id: "ok", status: "inbox" }] }),
  });
  let releaseSlowOk;
  let gateOkOnce = true;
  mockB.hooks.onRead = async (p, raw) => {
    if (p === "日报/data/opportunities.json" && gateOkOnce) {
      gateOkOnce = false;
      await new Promise(resolve => { releaseSlowOk = resolve; });
    }
    return raw;
  };

  const storeB = new StudyHubStore(mockB.app);
  t.after(() => storeB.dispose());

  const slowOkP = storeB.refresh();
  await new Promise(r => setTimeout(r, 10));

  mockB.files.set("日报/data/opportunities.json", "{still broken");
  const okB2 = await storeB.refresh();
  assert.equal(okB2, true);
  assert.ok(storeB.state.readFailedPaths["日报/data/opportunities.json"], "newer error must be recorded");

  releaseSlowOk();
  const resB1 = await slowOkP;
  assert.equal(resB1, false);
  assert.ok(storeB.state.readFailedPaths["日报/data/opportunities.json"], "stale slow success must not clear newer write lock");
});

test("Issue #11: deleting corrupted files clears readFailedPaths on refresh (while missing hwIndex keeps hwLoadError)", async (t) => {
  clearNotices();
  const mock = createMockObsidianApp(
    {
      "作业/00-作业索引.md": VALID_HW_INDEX,
      "复习/data/study-progress.json": "{bad-sp",
      "日报/data/opportunities.json": "{bad-opp",
      "日报/data/preferences.json": "{bad-pref",
      "日报/data/profile-snapshot.json": "{bad-snap",
      "日报/data/insights.json": "{bad-ins",
      "复习/已结课/00_课程档案.md": "# 档案",
    },
    {
      "复习/已结课/00_课程档案.md": { course: "已结课", exam_date: "2020-01-01" },
    }
  );

  const origCachedRead = mock.app.vault.cachedRead.bind(mock.app.vault);
  let failHwRead = true;
  mock.app.vault.cachedRead = async (f) => {
    if (f.path === "作业/00-作业索引.md" && failHwRead) {
      throw new Error("EACCES: homework index unreadable");
    }
    return origCachedRead(f);
  };

  const store = new StudyHubStore(mock.app);
  t.after(() => store.dispose());
  await store.refresh();

  // All 6 paths locked in readFailedPaths
  const allPaths = [
    "复习/data/study-progress.json",
    "日报/data/opportunities.json",
    "日报/data/preferences.json",
    "日报/data/profile-snapshot.json",
    "日报/data/insights.json",
    "作业/00-作业索引.md",
  ];
  for (const p of allPaths) {
    assert.ok(store.state.readFailedPaths[p], `expected readFailedPaths to contain ${p}`);
  }
  assert.equal(store.state.hwLoadError, true);
  assert.equal(store.state.courses[0].canArchive, false);

  // Writes must remain blocked while corrupt files exist
  assert.equal(await store.markQuestionState("q1", "mastered"), false);
  assert.equal(await store.savePreferences({ max_cost_cny: 200 }), false);
  assert.equal(await store.addHomework({ course: "离散数学", title: "受阻任务", due: "2027-01-01" }), false);

  // Delete all 6 files on disk -> refresh() must clear readFailedPaths
  failHwRead = false;
  for (const p of allPaths) {
    mock.files.delete(p);
  }
  await store.refresh();

  for (const p of allPaths) {
    assert.equal(store.state.readFailedPaths[p], undefined, `expected ${p} cleared after deletion`);
  }
  // Missing hwIndex MUST retain hwLoadError === true and canArchive === false
  assert.equal(store.state.hwLoadError, true);
  assert.equal(store.state.courses[0].canArchive, false);

  // Recreating JSON files via writes now succeeds
  assert.equal(await store.markQuestionState("q1", "mastered"), true);
  assert.equal(JSON.parse(mock.files.get("复习/data/study-progress.json")).questions.q1.state, "mastered");

  assert.equal(await store.savePreferences({ max_cost_cny: 300 }), true);
  assert.equal(JSON.parse(mock.files.get("日报/data/preferences.json")).max_cost_cny, 300);

  // opportunities.json write path unlocked (even with empty list, add/update isn't blocked by readFailedPaths)
  mock.files.set("日报/data/opportunities.json", JSON.stringify({ opportunities: [{ id: "opp-1", name: "新机会", status: "inbox" }] }));
  await store.refresh();
  assert.equal(await store.actOnOpportunity("opp-1", "adopt"), true);
});

test("Issue #12: single course question bank read error degrades gracefully without caching empty list or aborting refresh", async (t) => {
  clearNotices();
  const bankMd = [
    "## 一、名词解释",
    "",
    "**1. 🔥 必考** 概念一",
    "> [!success]- 点击查看答案",
    "> 答案一。",
  ].join("\n");

  const goodBankPath = "复习/正常课/questions/正常课_刷题总汇.md";
  const badBankPath = "复习/异常课/questions/异常课_刷题总汇.md";

  const mock = createMockObsidianApp({
    "作业/00-作业索引.md": VALID_HW_INDEX,
    "复习/正常课/00_课程档案.md": "# 正常课",
    [goodBankPath]: bankMd,
    "复习/异常课/00_课程档案.md": "# 异常课",
    [badBankPath]: bankMd,
  });

  const origCachedRead = mock.app.vault.cachedRead.bind(mock.app.vault);
  let failBadBank = true;
  mock.app.vault.cachedRead = async (f) => {
    if (f.path === badBankPath && failBadBank) {
      throw new Error("EIO: disk read error");
    }
    return origCachedRead(f);
  };

  const store = new StudyHubStore(mock.app);
  t.after(() => store.dispose());

  // refresh() must succeed instead of rejecting
  const ok = await store.refresh();
  assert.equal(ok, true);
  assert.equal(store.state.loaded, true);

  const goodCourse = store.state.courses.find(c => c.course === "正常课");
  const badCourse = store.state.courses.find(c => c.course === "异常课");
  assert.equal(goodCourse.qStats.total, 1);
  assert.equal(goodCourse.qStats.must, 1);
  assert.deepEqual(badCourse.qStats, { total: 0, must: 0, mastered: 0, fuzzy: 0, wrong: 0 });
  assert.ok(store.state.readFailedPaths[badBankPath], "failing bank path must be recorded in readFailedPaths");
  assert.equal(store.questionCache.has(badBankPath), false, "failed bank read must not populate empty cache");

  // Restore bank readability -> refresh() reloads course and clears error
  failBadBank = false;
  await store.refresh();
  const recoveredCourse = store.state.courses.find(c => c.course === "异常课");
  assert.equal(recoveredCourse.qStats.total, 1);
  assert.equal(store.state.readFailedPaths[badBankPath], undefined);
  assert.equal(store.questionCache.has(badBankPath), true);
});

test("Issue #13: _persistMockTimer aborts saveData on loadData throw or non-object, allows null/undefined", async (t) => {
  const mock = createMockObsidianApp({ "作业/00-作业索引.md": VALID_HW_INDEX });

  // 1) loadData throws / returns array / returns string -> saveData MUST NOT be called
  for (const mode of ["throw", "array", "string"]) {
    clearNotices();
    let saveCalled = 0;
    const persistence = {
      async loadData() {
        if (mode === "throw") throw new Error("disk read failure");
        if (mode === "array") return [1, 2, 3];
        return "corrupted-json";
      },
      async saveData() {
        saveCalled++;
      },
    };
    const store = new StudyHubStore(mock.app, persistence);
    t.after(() => store.dispose());
    const saved = await store._persistMockTimer();
    assert.equal(saved, false, `expected abort for mode=${mode}`);
    assert.equal(saveCalled, 0, `saveData must not be called for mode=${mode}`);
    assert.ok(notices.some(n => n.message.includes("读取插件数据失败")));
  }

  // 2) loadData returns null / undefined (first install) -> saveData succeeds
  for (const initial of [null, undefined]) {
    let savedPayload = null;
    const persistence = {
      async loadData() {
        return initial;
      },
      async saveData(data) {
        savedPayload = data;
      },
    };
    const store = new StudyHubStore(mock.app, persistence);
    t.after(() => store.dispose());
    await store.setMockTimer({ active: true, course: "数据结构" });
    assert.equal(savedPayload.mockTimer.course, "数据结构");
    assert.equal(savedPayload.mockTimer.active, true);
  }
});

test("Issue #41: pending refresh defers past 450ms while vault write is active and fires after write ends", async (t) => {
  const mock = createMockObsidianApp({ "作业/00-作业索引.md": VALID_HW_INDEX });
  const store = new StudyHubStore(mock.app);
  t.after(() => store.dispose());

  let refreshCalls = 0;
  store.refresh = async () => {
    refreshCalls++;
    return true;
  };

  const targetPath = "复习/data/study-progress.json";
  let releaseWrite;
  let markWriteStarted;
  const writeStarted = new Promise(resolve => { markWriteStarted = resolve; });

  const writePromise = store._enqueueWrite(targetPath, async () => {
    markWriteStarted();
    await new Promise(resolve => { releaseWrite = resolve; });
  });

  await writeStarted;
  store.scheduleRefresh(220, targetPath);
  assert.equal(store._pendingExternalRefresh, true);
  assert.ok(store._pendingRefreshTimer);

  // Wait past the initial 450ms timer firing while the write is still active
  await new Promise(r => setTimeout(r, 550));
  assert.equal(refreshCalls, 0, "must not call refresh() while vault write is still active");
  assert.equal(store._pendingExternalRefresh, true, "pending refresh flag must stay armed");
  assert.ok(store._pendingRefreshTimer, "pending timer must be rescheduled while write is active");

  // Finish the slow write; _markWriteEnd must reschedule a fresh 450ms echo-window timer
  releaseWrite();
  await writePromise;
  assert.equal(refreshCalls, 0, "must wait for echo window after write ends");
  assert.ok(store._pendingRefreshTimer, "pending timer must be armed after write ends");

  // Poll up to 800ms for the rescheduled 450ms timer to flush
  const deadline = Date.now() + 800;
  while (refreshCalls === 0 && Date.now() < deadline) {
    await new Promise(r => setTimeout(r, 25));
  }
  assert.equal(refreshCalls, 1, "must trigger catch-up refresh once after write ends and echo window passes");
  assert.equal(store._pendingExternalRefresh, false);
  assert.equal(store._pendingRefreshTimer, null);
});

test("Issue #41: dispose() prevents in-flight write completion and later scheduleRefresh from scheduling refresh", async (t) => {
  const mock = createMockObsidianApp({ "作业/00-作业索引.md": VALID_HW_INDEX });
  const store = new StudyHubStore(mock.app);
  t.after(() => store.dispose());

  let refreshCalls = 0;
  store.refresh = async () => {
    refreshCalls++;
    return true;
  };

  const targetPath = "日报/data/opportunities.json";
  let releaseWrite;
  let markWriteStarted;
  const writeStarted = new Promise(resolve => { markWriteStarted = resolve; });

  const writePromise = store._enqueueWrite(targetPath, async () => {
    markWriteStarted();
    await new Promise(resolve => { releaseWrite = resolve; });
  });

  await writeStarted;
  store.scheduleRefresh(220, targetPath);
  assert.ok(store._pendingRefreshTimer);

  store.dispose();
  assert.equal(store._disposed, true);
  assert.equal(store._pendingExternalRefresh, false);
  assert.equal(store._pendingRefreshTimer, null);
  assert.equal(store._refreshTimer, null);

  releaseWrite();
  await writePromise;
  assert.equal(store._pendingRefreshTimer, null, "_markWriteEnd must not reschedule after dispose()");
  assert.equal(store._refreshTimer, null);

  // Calling scheduleRefresh after dispose must be a no-op
  store.scheduleRefresh(10, targetPath);
  store.scheduleRefresh(10, null);
  assert.equal(store._pendingRefreshTimer, null);
  assert.equal(store._refreshTimer, null);

  await new Promise(r => setTimeout(r, 50));
  assert.equal(refreshCalls, 0);
});

test("Issue #41: active __plugin_data__ write does not block external vault refresh or reset pending timer", async (t) => {
  const mock = createMockObsidianApp({ "作业/00-作业索引.md": VALID_HW_INDEX });
  let releasePluginSave;
  let markPluginSaveStarted;
  const pluginSaveStarted = new Promise(resolve => { markPluginSaveStarted = resolve; });

  const persistence = {
    async loadData() {
      return { mockTimer: null };
    },
    async saveData() {
      markPluginSaveStarted();
      await new Promise(resolve => { releasePluginSave = resolve; });
    },
  };

  const store = new StudyHubStore(mock.app, persistence);
  t.after(() => {
    if (releasePluginSave) releasePluginSave();
    store.dispose();
  });

  let refreshCalls = 0;
  store.refresh = async () => {
    refreshCalls++;
    return true;
  };

  const pluginWritePromise = store.setMockTimer({ active: true, course: "数据结构" });
  await pluginSaveStarted;
  assert.equal(store._writingPaths.get("__plugin_data__")?.count, 1);
  assert.equal(store._hasActiveVaultWrites(), false, "__plugin_data__ must be excluded from active vault writes");

  // Simulate a vault write finishing recently while __plugin_data__ is still in-flight
  const vaultPath = "复习/data/study-progress.json";
  await store._enqueueWrite(vaultPath, async () => {});
  store.scheduleRefresh(220, vaultPath);
  const timerBeforePluginEnd = store._pendingRefreshTimer;
  assert.ok(timerBeforePluginEnd);

  // Wait for the 450ms pending refresh while __plugin_data__ is STILL active
  const deadline = Date.now() + 800;
  while (refreshCalls === 0 && Date.now() < deadline) {
    await new Promise(r => setTimeout(r, 25));
  }
  assert.equal(refreshCalls, 1, "active __plugin_data__ write must not block vault refresh");
  assert.equal(store._writingPaths.get("__plugin_data__")?.count, 1, "__plugin_data__ should still be in-flight");

  // Also ensure _markWriteEnd("__plugin_data__") does not replace an armed pending timer
  await store._enqueueWrite(vaultPath, async () => {});
  store.scheduleRefresh(220, vaultPath);
  const armedTimer = store._pendingRefreshTimer;
  assert.ok(armedTimer);
  releasePluginSave();
  releasePluginSave = null;
  await pluginWritePromise;
  assert.equal(store._pendingRefreshTimer, armedTimer, "__plugin_data__ write end must not reset pending vault refresh timer");
});

test("PR1: single-pass refresh(), O(C+H) pendingHwCount deduplication, cache pruning, size invalidation, and dispose() cleanup", async (t) => {
  clearNotices();
  const bankA = "复习/计网/questions/计网_刷题总汇.md";
  const mockA = "复习/计网/questions/计网_全真模拟卷.md";
  const bankB = "复习/离散/questions/离散_刷题总汇.md";
  const mockB = "复习/离散/questions/离散_全真模拟卷.md";
  const bankC = "复习/高数/questions/高数_刷题总汇.md";

  const makeBank = (label) => [
    "## 一、名词解释",
    "",
    `**1. 🔥 必考** ${label}`,
    "> [!success]- 点击查看答案",
    "> 答案。",
  ].join("\n");

  const mock = createMockObsidianApp(
    {
      "作业/00-作业索引.md": [
        "# 作业索引",
        "",
        "## 待完成",
        "",
        "- [ ] **计网｜实验一** 📅 2026-12-30",
        "- [ ] **计算机网络与通信｜实验二** 📅 2026-12-31",
        "- [ ] **离散｜作业一** 📅 2026-12-30",
        "",
        "## 已完成",
        "",
      ].join("\n"),
      "复习/计网/00_课程档案.md": "# 计网",
      [bankA]: makeBank("A1"),
      [mockA]: "# 模拟卷\n考试时长 90 分钟，**100 分**\n",
      "复习/离散/00_课程档案.md": "# 离散",
      [bankB]: makeBank("B1"),
      [mockB]: "# 模拟卷\n考试时长 120 分钟，**100 分**\n",
      "复习/高数/00_课程档案.md": "# 高数",
      [bankC]: makeBank("C1"),
    },
    {
      "复习/计网/00_课程档案.md": { exam_name: "计算机网络与通信", exam_date: "2020-01-01" },
      // displayName === courseKey -> must NOT double-count!
      "复习/离散/00_课程档案.md": { exam_name: "离散", exam_date: "2020-01-01" },
      "复习/高数/00_课程档案.md": { exam_name: "高等数学", exam_date: "2020-01-01" },
    }
  );

  // Track sizes per path and expose stat.size
  const sizes = new Map();
  for (const [p, content] of mock.files.entries()) {
    sizes.set(p, content.length);
  }
  const withSize = (f) => (f ? { ...f, stat: { ...f.stat, size: sizes.get(f.path) ?? 0 } } : null);
  const origGetFile = mock.app.vault.getAbstractFileByPath;
  const origGetMd = mock.app.vault.getMarkdownFiles;
  let mdScans = 0;
  mock.app.vault.getAbstractFileByPath = (p) => withSize(origGetFile(p));
  mock.app.vault.getMarkdownFiles = () => {
    mdScans++;
    return origGetMd().map(withSize);
  };

  let failBankC = true;
  const origCachedRead = mock.app.vault.cachedRead;
  mock.app.vault.cachedRead = async (f) => {
    if (f.path === bankC && failBankC) throw new Error("EIO");
    return origCachedRead(f);
  };

  const store = new StudyHubStore(mock.app);
  t.after(() => store.dispose());

  await store.refresh();
  assert.equal(mdScans, 1, "refresh() must call getMarkdownFiles() exactly once");

  const cA = store.state.courses.find(c => c.course === "计网");
  const cB = store.state.courses.find(c => c.course === "离散");
  assert.equal(cA.pendingHwCount, 2, "distinct courseKey and displayName sum both counts");
  assert.equal(cB.pendingHwCount, 1, "equal courseKey and displayName must not double-count");
  assert.ok(store.state.readFailedPaths[bankC], "active failing bank recorded");

  // Populate mockCache
  const metaA = await store.getMockMeta(mockA);
  assert.equal(metaA.durationMinutes, 90);
  await store.getMockMeta(mockB);
  assert.equal(store.mockCache.size, 2);
  assert.equal(store.questionCache.size, 2);
  assert.equal(store._qStatsCache.size, 2);

  // Size-based cache invalidation when mtime stays identical
  const updatedBankA = [
    "## 一、名词解释",
    "",
    "**1. 🔥 必考** A1-modified-longer",
    "> [!success]- 点击查看答案",
    "> 答案。",
    "",
    "**2. ⭐ 高频** A2",
    "> [!success]- 点击查看答案",
    "> 答案二。",
  ].join("\n");
  mock.files.set(bankA, updatedBankA);
  sizes.set(bankA, updatedBankA.length);
  const qsA = await store.getQuestionsForCourse("计网", bankA);
  assert.equal(qsA.length, 2, "size change with identical mtime must invalidate questionCache");
  assert.equal(store.questionCache.get(bankA).mustCount, 1);

  const updatedMockA = "# 模拟卷\n考试时长 150 分钟，**120 分**\n";
  mock.files.set(mockA, updatedMockA);
  sizes.set(mockA, updatedMockA.length);
  const metaA2 = await store.getMockMeta(mockA);
  assert.equal(metaA2.durationMinutes, 150, "size change with identical mtime must invalidate mockCache");

  // Delete course B's question bank & mock exam + course C's failing question bank
  mock.files.delete(bankB);
  mock.files.delete(mockB);
  mock.files.delete(bankC);
  await store.refresh();

  assert.equal(store.questionCache.has(bankB), false, "deleted question bank must be pruned from questionCache");
  assert.equal(store._qStatsCache.has(bankB), false, "deleted question bank must be pruned from _qStatsCache");
  assert.equal(store.mockCache.has(mockB), false, "deleted mock exam must be pruned from mockCache");
  assert.equal(store.state.readFailedPaths[bankC], undefined, "deleted failing question bank error must be cleared");
  assert.equal(store.questionCache.has(bankA), true);
  assert.equal(store.mockCache.has(mockA), true);

  // dispose() clears all caches & internal tracking sets
  store._verifiedDirs.add("复习");
  store._notifiedReadErrors.add("dummy");
  store._writingPaths.set("dummy", { count: 0, lastWriteAt: 0 });
  store.dispose();
  assert.equal(store.questionCache.size, 0);
  assert.equal(store._qStatsCache.size, 0);
  assert.equal(store.mockCache.size, 0);
  assert.equal(store._verifiedDirs.size, 0);
  assert.equal(store._notifiedReadErrors.size, 0);
  assert.equal(store._writingPaths.size, 0);
});

test("PR1: incremental markQuestionState & toggleHomework avoid full vault scans and skip redundant _ensureParentDir", async (t) => {
  const bankPath = "复习/数据结构/questions/数据结构_刷题总汇.md";
  const bankMd = [
    "## 一、名词解释",
    "",
    "**1. 🔥 必考** 栈",
    "> [!success]- 点击查看答案",
    "> 后进先出。",
    "",
    "**2. ⭐ 高频** 队列",
    "> [!success]- 点击查看答案",
    "> 先进先出。",
  ].join("\n");

  const mock = createMockObsidianApp(
    {
      "作业/00-作业索引.md": [
        "# 作业索引",
        "",
        "## 待完成",
        "",
        "- [ ] **数据结构｜实验一** 📅 2026-12-30",
        "- [x] **数据结构｜已勾选待归档** 📅 2026-12-28",
        "",
        "## 已完成",
        "",
      ].join("\n"),
      "复习/数据结构/00_课程档案.md": "# 数据结构",
      [bankPath]: bankMd,
      "复习/data/study-progress.json": JSON.stringify({ schema_version: 1, questions: {}, mockRuns: [] }),
    },
    {
      "复习/数据结构/00_课程档案.md": { exam_name: "数据结构", exam_date: "2020-01-01" },
    }
  );

  const io = { md: 0, byPath: 0, meta: 0, cachedRead: 0, exists: 0, mkdir: 0 };
  const origMd = mock.app.vault.getMarkdownFiles;
  const origByPath = mock.app.vault.getAbstractFileByPath;
  const origMeta = mock.app.metadataCache.getFileCache;
  const origCachedRead = mock.app.vault.cachedRead;
  const origExists = mock.app.vault.adapter.exists;
  const origMkdir = mock.app.vault.adapter.mkdir;
  mock.app.vault.getMarkdownFiles = () => { io.md++; return origMd(); };
  mock.app.vault.getAbstractFileByPath = (p) => { io.byPath++; return origByPath(p); };
  mock.app.metadataCache.getFileCache = (f) => { io.meta++; return origMeta(f); };
  mock.app.vault.cachedRead = async (f) => { io.cachedRead++; return origCachedRead(f); };
  mock.app.vault.adapter.exists = async (p) => { io.exists++; return origExists(p); };
  mock.app.vault.adapter.mkdir = async (p) => { io.mkdir++; return origMkdir(p); };

  const store = new StudyHubStore(mock.app);
  t.after(() => store.dispose());
  await store.refresh();

  const qs = await store.getQuestionsForCourse("数据结构", bankPath);
  assert.equal(qs.length, 2);

  // Inject an external update to qs[1] before marking qs[0]
  const diskSp = JSON.parse(mock.files.get("复习/data/study-progress.json"));
  diskSp.questions[qs[1].id] = { state: "wrong", attempts: 1, updated_at: "2027-01-01T00:00:00+08:00" };
  mock.files.set("复习/data/study-progress.json", JSON.stringify(diskSp));

  Object.assign(io, { md: 0, byPath: 0, meta: 0, cachedRead: 0, exists: 0, mkdir: 0 });
  const okMark = await store.markQuestionState(qs[0].id, "mastered");
  assert.equal(okMark, true);
  assert.equal(io.md, 0, "markQuestionState must not call getMarkdownFiles");
  assert.equal(io.byPath, 0, "markQuestionState must not call getAbstractFileByPath");
  assert.equal(io.meta, 0, "markQuestionState must not call getFileCache");
  assert.equal(io.exists, 1, "existing JSON file write must skip _ensureParentDir exists() checks");
  assert.equal(io.mkdir, 0);

  const courseAfterMark = store.state.courses[0];
  assert.deepEqual(courseAfterMark.qStats, { total: 2, must: 1, mastered: 1, fuzzy: 0, wrong: 1 });

  // Also test _writeJson retry if directory vanished between _readJson and write
  let failWriteOnce = true;
  const origWrite = mock.app.vault.adapter.write;
  mock.app.vault.adapter.write = async (p, content) => {
    if (failWriteOnce) {
      failWriteOnce = false;
      throw new Error("ENOENT: parent dir missing");
    }
    return origWrite(p, content);
  };
  Object.assign(io, { exists: 0, mkdir: 0 });
  const okRetry = await store.markQuestionState(qs[0].id, "fuzzy");
  assert.equal(okRetry, true);
  assert.equal(io.exists, 3, "retry after write error must verify parent dirs once");
  assert.equal(store.state.courses[0].qStats.fuzzy, 1);

  // Incremental toggleHomework + Undo + tidyCompletedHomeworks + Undo + addHomework
  Object.assign(io, { md: 0, byPath: 0, meta: 0, cachedRead: 0 });
  const hw1 = store.state.homeworks.todo.find(h => !h.completed);
  assert.equal(courseAfterMark.pendingHwCount, 1);
  assert.equal(courseAfterMark.canArchive, false);

  await store.toggleHomework(hw1, true);
  assert.equal(io.md, 0, "toggleHomework must not scan vault");
  assert.equal(io.meta, 0, "toggleHomework must not read metadataCache");
  assert.equal(io.cachedRead, 0, "toggleHomework must update from modified content instead of cachedRead");
  assert.equal(store.state.courses[0].pendingHwCount, 0);
  assert.equal(store.state.courses[0].canArchive, true);

  await store.triggerUndo();
  assert.equal(io.md, 0, "toggleHomework undo must not trigger full refresh");
  assert.equal(io.meta, 0);
  assert.equal(io.cachedRead, 0);
  assert.equal(store.state.courses[0].pendingHwCount, 1);
  assert.equal(store.state.courses[0].canArchive, false);

  const moved = await store.tidyCompletedHomeworks();
  assert.equal(moved, 1);
  assert.equal(io.md, 0);
  assert.equal(io.cachedRead, 0);

  await store.triggerUndo();
  assert.equal(io.md, 0, "tidyCompletedHomeworks undo must not trigger full refresh");
  assert.equal(io.cachedRead, 0);

  await store.addHomework({ course: "数据结构", title: "新增实验", due: "2027-01-05" });
  assert.equal(io.md, 0);
  assert.equal(io.cachedRead, 0);
  assert.equal(store.state.courses[0].pendingHwCount, 2);
});

test("PR1: _computeCourses reads question banks concurrently with bounded pool", async (t) => {
  const bankMd = "## 一、名词解释\n\n**1.** 题\n> [!success]- 答案\n> 答\n";
  const initialFiles = { "作业/00-作业索引.md": VALID_HW_INDEX };
  for (let i = 1; i <= 16; i++) {
    const name = `课${String(i).padStart(2, "0")}`;
    initialFiles[`复习/${name}/00_课程档案.md`] = `# ${name}`;
    initialFiles[`复习/${name}/questions/${name}_刷题总汇.md`] = bankMd;
  }
  const mock = createMockObsidianApp(initialFiles);
  let active = 0;
  let maxActive = 0;
  let bankByPathCalls = 0;
  const origByPath = mock.app.vault.getAbstractFileByPath;
  mock.app.vault.getAbstractFileByPath = (p) => {
    if (p.includes("刷题总汇")) bankByPathCalls++;
    return origByPath(p);
  };
  const origCachedRead = mock.app.vault.cachedRead;
  mock.app.vault.cachedRead = async (f) => {
    if (f.path.includes("刷题总汇")) {
      active++;
      maxActive = Math.max(maxActive, active);
      await new Promise(r => setTimeout(r, 12));
      active--;
    }
    return origCachedRead(f);
  };

  const store = new StudyHubStore(mock.app);
  t.after(() => store.dispose());
  await store.refresh();

  assert.equal(bankByPathCalls, 0, "_computeCourses must pass TFile directly without getAbstractFileByPath");
  assert.ok(maxActive > 1 && maxActive <= 8, `expected concurrency in (1, 8], got ${maxActive}`);
  assert.equal(store.state.courses.length, 16);
});
