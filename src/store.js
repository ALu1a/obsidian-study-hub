// Study Hub 跨端数据层（100% 纯 Obsidian Vault API，零 Node fs 依赖，桌面+移动端通吃）

import {
  todayYMD,
  localIsoNow,
  normalizeDateStr,
  isExamFinished,
  parseQuestionBank,
  parseMockExamMeta,
  parseHomeworkIndex,
  matchHomeworkCourse,
  detectEolAndBom,
  restoreEolAndBom,
  toggleHomeworkInMd,
  tidyCompletedInMd,
  addHomeworkToMd,
  updateHomeworkDueInMd,
  computeActiveWeeklyHours,
  applyOpportunityAction,
  normalizeKaoyanState,
  toggleKaoyanChecklistItemInState,
  setKaoyanWeekModeInState,
  setKaoyanPaperMarksInState,
} from "./core.js";

const PATHS = {
  hwIndex: "作业/00-作业索引.md",
  oppFile: "日报/data/opportunities.json",
  prefFile: "日报/data/preferences.json",
  snapFile: "日报/data/profile-snapshot.json",
  insightFile: "日报/data/insights.json",
  studyProgressFile: "复习/data/study-progress.json",
  kaoyanStateFile: "考研/data/kaoyan-state.json",
};

const DEFAULT_PREFS = {
  schema_version: 3,
  weekly_hours_cap: 6.0,
  max_cost_cny: 1000,
  blocked_keywords: [],
  boost_tags: ["跨专业友好", "单人可报", "纯线上", "目标方向加分"],
  skill_milestones: [],
  kaoyan_focus: "",
  next_run_note: "",
  approved_profile_patches: [],
  dismissed_proposals: [],
};

function createEmptyProgress() {
  return { schema_version: 1, questions: {}, mockRuns: [] };
}

function normalizeStudyProgress(data) {
  const base = data && typeof data === "object" ? data : {};
  const questions =
    base.questions && typeof base.questions === "object" && !Array.isArray(base.questions)
      ? { ...base.questions }
      : {};
  const mockRuns = Array.isArray(base.mockRuns) ? [...base.mockRuns] : [];
  return { schema_version: 1, ...base, questions, mockRuns };
}

function undoTidyInMd(markdown, movedItems) {
  if (!Array.isArray(movedItems) || !movedItems.length) return { changed: false, content: markdown };
  const meta = detectEolAndBom(markdown);
  const raw = String(markdown || "");
  const clean = meta.bom ? raw.slice(1) : raw;
  const lines = clean.replace(/\r\n/g, "\n").split("\n");

  const doneStart = lines.findIndex(l => /^##\s+已完成/.test(l));
  if (doneStart === -1) return { changed: false, content: markdown };
  let doneEnd = lines.length;
  for (let i = doneStart + 1; i < lines.length; i++) {
    if (/^##\s+/.test(lines[i])) {
      doneEnd = i;
      break;
    }
  }

  // Count how many times each newLine appears in movedItems vs in ## 已完成
  const expectedCounts = new Map();
  for (const m of movedItems) {
    expectedCounts.set(m.newLine, (expectedCounts.get(m.newLine) || 0) + 1);
  }
  const actualCounts = new Map();
  for (let i = doneStart + 1; i < doneEnd; i++) {
    if (expectedCounts.has(lines[i])) {
      actualCounts.set(lines[i], (actualCounts.get(lines[i]) || 0) + 1);
    }
  }
  for (const [ln, cnt] of expectedCounts.entries()) {
    if (actualCounts.get(ln) !== cnt) {
      return { changed: false, content: markdown };
    }
  }

  const removeIndices = [];
  const remaining = new Map(expectedCounts);
  for (let i = doneStart + 1; i < doneEnd; i++) {
    const cnt = remaining.get(lines[i]) || 0;
    if (cnt > 0) {
      removeIndices.push(i);
      remaining.set(lines[i], cnt - 1);
    }
  }
  for (let k = removeIndices.length - 1; k >= 0; k--) {
    lines.splice(removeIndices[k], 1);
  }

  let todoStart = lines.findIndex(l => /^##\s+待完成/.test(l));
  if (todoStart === -1) {
    if (lines.length && lines[lines.length - 1].trim() !== "") lines.push("");
    lines.push("## 待完成");
    todoStart = lines.length - 1;
  }
  let todoEnd = lines.length;
  for (let i = todoStart + 1; i < lines.length; i++) {
    if (/^##\s+/.test(lines[i])) {
      todoEnd = i;
      break;
    }
  }
  let insertIdx = todoStart + 1;
  while (insertIdx < todoEnd && lines[insertIdx].trim() === "") {
    insertIdx++;
  }
  const restoreLines = movedItems.map(m => m.oldLine);
  if (insertIdx === todoStart + 1) {
    lines.splice(insertIdx, 0, "", ...restoreLines);
  } else {
    lines.splice(insertIdx, 0, ...restoreLines);
  }
  return { changed: true, content: restoreEolAndBom(lines.join("\n"), meta) };
}

export class StudyHubStore {
  constructor(app, persistence = null) {
    this.app = app;
    this.persistence = persistence;
    this.listeners = new Set();
    this.undoListeners = new Set();
    this.questionCache = new Map(); // path -> { mtime, questions }
    this.mockCache = new Map();     // path -> { mtime, meta }
    this._writeQueues = new Map();  // path -> Promise
    this._writingPaths = new Map(); // path -> { count, lastWriteAt }
    this._refreshGen = 0;
    this._pendingExternalRefresh = false;
    this._pendingRefreshTimer = null;
    this._notifiedReadErrors = new Set();
    this.state = {
      loaded: false,
      today: todayYMD(),
      courses: [],
      studyProgress: createEmptyProgress(),
      homeworks: { todo: [], done: [] },
      hwLoadError: false,
      opportunities: [],
      preferences: { ...DEFAULT_PREFS },
      profileSnapshot: null,
      insights: null,
      reports: [],
      archivedReports: [],
      kaoyanState: null,
      undoEntry: null,
      clozeMode: false,
      mockTimer: { active: false },
      readFailedPaths: {},
    };
    this._undoTimer = null;
    this._refreshTimer = null;
  }

  _notify(message, timeout = 4500) {
    try {
      if (typeof __require === "function") {
        const obs = __require("obsidian");
        if (obs && typeof obs.Notice === "function") {
          new obs.Notice(message, timeout);
          return;
        }
      }
    } catch (_) {
      // ignore outside bundle
    }
    if (typeof globalThis.Notice === "function") {
      new globalThis.Notice(message, timeout);
      return;
    }
    console.warn("[study-hub notice]", message);
  }

  _recordReadError(path, errMsg) {
    this.state.readFailedPaths = {
      ...this.state.readFailedPaths,
      [path]: errMsg || "读取失败",
    };
    if (!this._notifiedReadErrors.has(path)) {
      this._notifiedReadErrors.add(path);
      this._notify(`读取损坏或受阻，已进入只读保护：${path}`, 6000);
    }
  }

  _applyReadErrorChanges({ cleared = [], errors = [] } = {}) {
    for (const path of cleared) {
      this._clearReadError(path);
    }
    for (const { path, error } of errors) {
      this._recordReadError(path, error);
    }
  }

  _clearReadError(path) {
    if (this.state.readFailedPaths && path in this.state.readFailedPaths) {
      const next = { ...this.state.readFailedPaths };
      delete next[path];
      this.state.readFailedPaths = next;
    }
    this._notifiedReadErrors.delete(path);
  }

  subscribe(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  emit() {
    for (const fn of this.listeners) {
      try {
        fn(this.state);
      } catch (e) {
        console.error("[study-hub] listener error", e);
      }
    }
  }

  subscribeUndo(fn) {
    this.undoListeners.add(fn);
    return () => this.undoListeners.delete(fn);
  }

  emitUndo() {
    for (const fn of this.undoListeners) {
      try {
        fn(this.state.undoEntry);
      } catch (e) {
        console.error("[study-hub] undo listener error", e);
      }
    }
  }

  clearUndo() {
    if (this._undoTimer) {
      clearTimeout(this._undoTimer);
      this._undoTimer = null;
    }
    if (this.state.undoEntry) {
      this.state.undoEntry = null;
      this.emitUndo();
    }
  }

  setUndo(label, undoFn) {
    if (this._undoTimer) clearTimeout(this._undoTimer);
    this.state.undoEntry = { label, undoFn };
    this._undoTimer = setTimeout(() => {
      this.state.undoEntry = null;
      this._undoTimer = null;
      this.emitUndo();
    }, 5500);
    this.emitUndo();
  }

  async triggerUndo() {
    const entry = this.state.undoEntry;
    if (!entry) return false;
    if (this._undoTimer) {
      clearTimeout(this._undoTimer);
      this._undoTimer = null;
    }
    this.state.undoEntry = null;
    this.emitUndo();
    return await entry.undoFn();
  }

  _markWriteStart(path) {
    const prev = this._writingPaths.get(path) || { count: 0, lastWriteAt: 0 };
    this._writingPaths.set(path, { count: prev.count + 1, lastWriteAt: prev.lastWriteAt });
  }

  _markWriteEnd(path) {
    const prev = this._writingPaths.get(path) || { count: 1, lastWriteAt: 0 };
    this._writingPaths.set(path, {
      count: Math.max(0, prev.count - 1),
      lastWriteAt: Date.now(),
    });
  }

  _enqueueWrite(path, taskFn) {
    const prevChain = this._writeQueues.get(path) || Promise.resolve();
    const run = prevChain
      .catch(() => {})
      .then(async () => {
        this._markWriteStart(path);
        try {
          return await taskFn();
        } finally {
          this._markWriteEnd(path);
        }
      });
    const settled = run.then(
      () => {},
      () => {}
    ).then(() => {
      if (this._writeQueues.get(path) === settled) {
        this._writeQueues.delete(path);
      }
    });
    this._writeQueues.set(path, settled);
    return run;
  }

  scheduleRefresh(delay = 220, changedPath = null) {
    if (changedPath) {
      const rec = this._writingPaths.get(changedPath);
      const isSelf = Boolean(rec && (rec.count > 0 || Date.now() - rec.lastWriteAt < 400));
      if (isSelf) {
        this._pendingExternalRefresh = true;
        if (!this._pendingRefreshTimer) {
          this._pendingRefreshTimer = setTimeout(() => {
            this._pendingRefreshTimer = null;
            if (this._pendingExternalRefresh) {
              this._pendingExternalRefresh = false;
              this.refresh();
            }
          }, 450);
        }
        return;
      }
    }
    if (this._refreshTimer) clearTimeout(this._refreshTimer);
    this._refreshTimer = setTimeout(() => {
      this._refreshTimer = null;
      this._pendingExternalRefresh = false;
      this.refresh();
    }, delay);
  }

  async _readJson(path) {
    try {
      const adapter = this.app.vault.adapter;
      if (!(await adapter.exists(path))) {
        return { status: "missing" };
      }
      const raw = await adapter.read(path);
      const data = JSON.parse(String(raw || "").replace(/^\uFEFF/, ""));
      if (data === null || typeof data !== "object" || Array.isArray(data)) {
        return { status: "error", error: "JSON 顶层必须为对象" };
      }
      return { status: "ok", data };
    } catch (e) {
      console.warn("[study-hub] readJson failed:", path, e);
      return { status: "error", error: e?.message || String(e) };
    }
  }

  async _ensureParentDir(path) {
    const adapter = this.app.vault.adapter;
    const parts = path.split("/");
    parts.pop();
    let cur = "";
    for (const seg of parts) {
      cur = cur ? `${cur}/${seg}` : seg;
      if (!(await adapter.exists(cur))) {
        try {
          await adapter.mkdir(cur);
        } catch (_) {
          // ignore race
        }
      }
    }
  }

  async _writeJson(path, mergeCallback) {
    return this._enqueueWrite(path, async () => {
      if (this.state.readFailedPaths[path]) {
        this._notify(`读取损坏或受阻，已禁止写入：${path}`, 6000);
        return { ok: false, blocked: true };
      }
      const diskRes = await this._readJson(path);
      if (diskRes.status === "error") {
        this._recordReadError(path, diskRes.error);
        return { ok: false, blocked: true, error: diskRes.error };
      }
      const diskData = diskRes.status === "ok" ? diskRes.data : null;
      const merged = await mergeCallback(diskData);
      if (!merged) {
        return { ok: false, aborted: true };
      }
      await this._ensureParentDir(path);
      await this.app.vault.adapter.write(path, JSON.stringify(merged, null, 2) + "\n");
      return { ok: true, data: merged };
    });
  }

  async loadPersistedState() {
    if (!this.persistence || typeof this.persistence.loadData !== "function") return;
    try {
      const saved = await this.persistence.loadData();
      if (saved && typeof saved === "object" && saved.mockTimer && typeof saved.mockTimer === "object") {
        this.state.mockTimer = { active: false, ...saved.mockTimer };
      }
    } catch (e) {
      console.warn("[study-hub] loadData failed:", e);
    }
  }

  async _persistMockTimer() {
    if (!this.persistence || typeof this.persistence.saveData !== "function") return false;
    const snapshot = { ...this.state.mockTimer };
    return await this._enqueueWrite("__plugin_data__", async () => {
      let prev = {};
      if (typeof this.persistence.loadData === "function") {
        let loaded;
        try {
          loaded = await this.persistence.loadData();
        } catch (e) {
          console.warn("[study-hub] loadData failed before saving mockTimer:", e);
          this._notify("读取插件数据失败，已取消保存计时状态", 5000);
          return false;
        }
        if (loaded !== null && loaded !== undefined) {
          if (typeof loaded !== "object" || Array.isArray(loaded)) {
            console.warn("[study-hub] loadData returned non-object before saving mockTimer:", loaded);
            this._notify("读取插件数据失败，已取消保存计时状态", 5000);
            return false;
          }
          prev = loaded;
        }
      }
      await this.persistence.saveData({
        ...prev,
        mockTimer: snapshot,
      });
      return true;
    });
  }

  async setMockTimer(mt) {
    this.state.mockTimer = mt && typeof mt === "object" ? { ...mt } : { active: false };
    await this._persistMockTimer();
    this.emit();
  }

  async updateMockTimer(patch) {
    this.state.mockTimer = { ...(this.state.mockTimer || { active: false }), ...(patch || {}) };
    await this._persistMockTimer();
    this.emit();
  }

  async clearMockTimer() {
    this.state.mockTimer = { active: false };
    await this._persistMockTimer();
    this.emit();
  }

  async refresh() {
    const gen = ++this._refreshGen;
    const today = todayYMD();
    const [hwRes, spRes, oppRes, kyRes] = await Promise.all([
      this._loadHomeworks(false),
      this._loadStudyProgress(false),
      this._loadOpportunityData(false),
      this._loadKaoyanData(false),
    ]);
    if (gen !== this._refreshGen) return false;

    this._applyReadErrorChanges(hwRes);
    this._applyReadErrorChanges(spRes);
    this._applyReadErrorChanges(oppRes);
    this._applyReadErrorChanges(kyRes);

    this.state.today = today;
    this.state.homeworks = hwRes.homeworks;
    this.state.hwLoadError = hwRes.hwLoadError;
    this.state.studyProgress = spRes.studyProgress;
    this.state.opportunities = oppRes.opportunities;
    this.state.preferences = oppRes.preferences;
    this.state.profileSnapshot = oppRes.profileSnapshot;
    this.state.insights = oppRes.insights;
    this.state.kaoyanState = kyRes.kaoyanState;

    const courseRes = await this._computeCourses();
    if (gen !== this._refreshGen) return false;

    this._applyReadErrorChanges(courseRes);
    this.state.courses = courseRes.courses;
    this._loadReportsList();
    this.state.loaded = true;
    this.emit();
    return true;
  }

  async _loadKaoyanData(commit = true) {
    const res = await this._readJson(PATHS.kaoyanStateFile);
    const cleared = [];
    const errors = [];

    let kaoyanState = this.state.kaoyanState;
    if (res.status === "ok") {
      cleared.push(PATHS.kaoyanStateFile);
      kaoyanState = normalizeKaoyanState(res.data);
    } else if (res.status === "missing") {
      cleared.push(PATHS.kaoyanStateFile);
      kaoyanState = null;
    } else {
      errors.push({ path: PATHS.kaoyanStateFile, error: res.error });
    }

    if (commit) {
      this._applyReadErrorChanges({ cleared, errors });
      this.state.kaoyanState = kaoyanState;
    }
    return { kaoyanState, cleared, errors };
  }

  async _loadHomeworks(commit = true) {
    const f = this.app.vault.getAbstractFileByPath(PATHS.hwIndex);
    if (!f || typeof f.stat === "undefined") {
      const empty = { todo: [], done: [] };
      const cleared = [PATHS.hwIndex];
      const errors = [];
      if (commit) {
        this._clearReadError(PATHS.hwIndex);
        this.state.homeworks = empty;
        this.state.hwLoadError = true;
      }
      return { homeworks: empty, hwLoadError: true, cleared, errors };
    }
    try {
      const md = await this.app.vault.cachedRead(f);
      const parsed = parseHomeworkIndex(md);
      const cleared = [PATHS.hwIndex];
      const errors = [];
      if (commit) {
        this._clearReadError(PATHS.hwIndex);
        this.state.homeworks = parsed;
        this.state.hwLoadError = false;
      }
      return { homeworks: parsed, hwLoadError: false, cleared, errors };
    } catch (e) {
      console.warn("[study-hub] loadHomeworks failed:", e);
      const errMsg = e?.message || String(e);
      const cleared = [];
      const errors = [{ path: PATHS.hwIndex, error: errMsg }];
      if (commit) {
        this._recordReadError(PATHS.hwIndex, errMsg);
        this.state.hwLoadError = true;
      }
      return { homeworks: this.state.homeworks, hwLoadError: true, cleared, errors };
    }
  }

  async _loadStudyProgress(commit = true) {
    const res = await this._readJson(PATHS.studyProgressFile);
    if (res.status === "ok") {
      const data = normalizeStudyProgress(res.data);
      const cleared = [PATHS.studyProgressFile];
      const errors = [];
      if (commit) {
        this._clearReadError(PATHS.studyProgressFile);
        this.state.studyProgress = data;
      }
      return { studyProgress: data, cleared, errors };
    }
    if (res.status === "missing") {
      const empty = createEmptyProgress();
      const cleared = [PATHS.studyProgressFile];
      const errors = [];
      if (commit) {
        this._clearReadError(PATHS.studyProgressFile);
        this.state.studyProgress = empty;
      }
      return { studyProgress: empty, cleared, errors };
    }
    const cleared = [];
    const errors = [{ path: PATHS.studyProgressFile, error: res.error }];
    if (commit) {
      this._recordReadError(PATHS.studyProgressFile, res.error);
    }
    return { studyProgress: this.state.studyProgress, cleared, errors };
  }

  async _loadOpportunityData(commit = true) {
    const [oppRes, prefRes, snapRes, insRes] = await Promise.all([
      this._readJson(PATHS.oppFile),
      this._readJson(PATHS.prefFile),
      this._readJson(PATHS.snapFile),
      this._readJson(PATHS.insightFile),
    ]);

    const cleared = [];
    const errors = [];

    let opportunities = this.state.opportunities;
    if (oppRes.status === "ok") {
      cleared.push(PATHS.oppFile);
      opportunities = Array.isArray(oppRes.data.opportunities) ? oppRes.data.opportunities : [];
    } else if (oppRes.status === "missing") {
      cleared.push(PATHS.oppFile);
      opportunities = [];
    } else {
      errors.push({ path: PATHS.oppFile, error: oppRes.error });
    }

    let preferences = this.state.preferences;
    if (prefRes.status === "ok") {
      cleared.push(PATHS.prefFile);
      preferences = { ...DEFAULT_PREFS, ...prefRes.data };
    } else if (prefRes.status === "missing") {
      cleared.push(PATHS.prefFile);
      preferences = { ...DEFAULT_PREFS };
    } else {
      errors.push({ path: PATHS.prefFile, error: prefRes.error });
    }

    let profileSnapshot = this.state.profileSnapshot;
    if (snapRes.status === "ok") {
      cleared.push(PATHS.snapFile);
      profileSnapshot = snapRes.data;
    } else if (snapRes.status === "missing") {
      cleared.push(PATHS.snapFile);
      profileSnapshot = null;
    } else {
      errors.push({ path: PATHS.snapFile, error: snapRes.error });
    }

    let insights = this.state.insights;
    if (insRes.status === "ok") {
      cleared.push(PATHS.insightFile);
      insights = insRes.data;
    } else if (insRes.status === "missing") {
      cleared.push(PATHS.insightFile);
      insights = null;
    } else {
      errors.push({ path: PATHS.insightFile, error: insRes.error });
    }

    if (commit) {
      this._applyReadErrorChanges({ cleared, errors });
      this.state.opportunities = opportunities;
      this.state.preferences = preferences;
      this.state.profileSnapshot = profileSnapshot;
      this.state.insights = insights;
    }
    return { opportunities, preferences, profileSnapshot, insights, cleared, errors };
  }

  _loadReportsList() {
    const files = this.app.vault.getMarkdownFiles();
    const recent = [];
    const archived = [];
    for (const f of files) {
      if (/^日报\/\d{4}-\d{2}-\d{2}_每日简报.*\.md$/.test(f.path)) {
        const fm = this.app.metadataCache.getFileCache(f)?.frontmatter || {};
        recent.push({
          path: f.path,
          name: f.basename,
          qualified: Number(fm.qualified_items || 0),
          conditional: Number(fm.conditional_items || 0),
          runMode: fm.run_mode || "production",
        });
      } else if (/^日报\/归档\/\d{4}-\d{2}-\d{2}_每日简报.*\.md$/.test(f.path)) {
        archived.push({ path: f.path, name: f.basename });
      }
    }
    recent.sort((a, b) => b.name.localeCompare(a.name));
    archived.sort((a, b) => b.name.localeCompare(a.name));
    this.state.reports = recent;
    this.state.archivedReports = archived;
  }

  async _computeCourses() {
    const files = this.app.vault.getMarkdownFiles();
    const courseFiles = files.filter(
      f => /^复习\/[^/]+\/00_课程档案\.md$/.test(f.path) && !f.path.startsWith("复习/归档/")
    );
    const hwTodo = this.state.homeworks.todo || [];
    const progressMap = this.state.studyProgress.questions || {};

    const courses = [];
    const cleared = [];
    const errors = [];
    for (const f of courseFiles) {
      const folder = f.path.slice(0, f.path.lastIndexOf("/"));
      const folderName = folder.split("/")[1];
      const courseKey = folderName;
      const fm = this.app.metadataCache.getFileCache(f)?.frontmatter || {};
      const displayName = String(fm.exam_name || fm.course || fm.title || folderName).trim();
      const examDate = normalizeDateStr(fm.exam_date);
      const examTime = fm.exam_time ? String(fm.exam_time) : "";
      const examRoom = fm.exam_room ? String(fm.exam_room) : "";
      const examType = fm.exam_type ? String(fm.exam_type) : "闭卷";

      // Discover linked notes & question files inside this course folder
      const subFiles = files.filter(sf => sf.path.startsWith(`${folder}/`));
      const textbookNote = subFiles.find(sf => sf.path.includes("/notes/") && sf.basename.includes("教材"));
      const summaryNote = subFiles.find(sf => sf.path.includes("/notes/") && sf.basename.includes("复习资料总整理"));
      const questionBank = subFiles.find(sf => sf.path.includes("/questions/") && sf.basename.includes("刷题总汇"));
      const mockExam = subFiles.find(sf => sf.path.includes("/questions/") && sf.basename.includes("全真模拟卷"));

      let qStats = { total: 0, must: 0, mastered: 0, fuzzy: 0, wrong: 0 };
      if (questionBank) {
        try {
          const qs = await this.getQuestionsForCourse(courseKey, questionBank.path);
          cleared.push(questionBank.path);
          qStats.total = qs.length;
          for (const q of qs) {
            if (q.priority === "must") qStats.must++;
            const st = progressMap[q.id]?.state;
            if (st === "mastered") qStats.mastered++;
            else if (st === "fuzzy") qStats.fuzzy++;
            else if (st === "wrong") qStats.wrong++;
          }
        } catch (e) {
          console.warn("[study-hub] load question bank failed:", questionBank.path, e);
          errors.push({ path: questionBank.path, error: e?.message || String(e) });
        }
      }

      // Detect archive readiness: no-exam courses treat examPassed as true; missing/failed hwIndex blocks archive
      const examPassed = !examDate ? true : isExamFinished(examDate, examTime, new Date());
      const pendingHwCount = hwTodo.filter(
        h => !h.completed && matchHomeworkCourse(h.course, { courseKey, displayName })
      ).length;
      const canArchive = !this.state.hwLoadError && examPassed && pendingHwCount === 0;

      courses.push({
        course: courseKey,
        displayName,
        archivePath: f.path,
        examDate,
        examTime,
        examRoom,
        examType,
        textbookPath: textbookNote ? textbookNote.path : null,
        summaryPath: summaryNote ? summaryNote.path : null,
        questionBankPath: questionBank ? questionBank.path : null,
        mockExamPath: mockExam ? mockExam.path : null,
        qStats,
        pendingHwCount,
        examPassed,
        canArchive,
      });
    }

    courses.sort(
      (a, b) =>
        (a.examDate || "9999-99-99").localeCompare(b.examDate || "9999-99-99") ||
        a.course.localeCompare(b.course)
    );
    return { courses, cleared, errors };
  }

  async _loadCourses() {
    const courseRes = await this._computeCourses();
    this._applyReadErrorChanges(courseRes);
    this.state.courses = courseRes.courses;
  }

  async getQuestionsForCourse(courseName, path) {
    const f = this.app.vault.getAbstractFileByPath(path);
    if (!f) return [];
    const mtime = f.stat ? f.stat.mtime : 0;
    const cached = this.questionCache.get(path);
    if (cached && cached.mtime === mtime) return cached.questions;
    const md = await this.app.vault.cachedRead(f);
    const questions = parseQuestionBank(md, courseName);
    this.questionCache.set(path, { mtime, questions });
    return questions;
  }

  async getMockMeta(path) {
    const f = this.app.vault.getAbstractFileByPath(path);
    if (!f) return { durationMinutes: 120, fullScore: 100, sections: [] };
    const mtime = f.stat ? f.stat.mtime : 0;
    const cached = this.mockCache.get(path);
    if (cached && cached.mtime === mtime) return cached.meta;
    const md = await this.app.vault.cachedRead(f);
    const meta = parseMockExamMeta(md);
    this.mockCache.set(path, { mtime, meta });
    return meta;
  }

  // ---- Study Progress Mutations ----

  async markQuestionState(questionId, state, { silent = false } = {}) {
    let mergedProgress = null;
    const res = await this._writeJson(PATHS.studyProgressFile, (diskData) => {
      const progress = normalizeStudyProgress(diskData);
      const questions = progress.questions;
      const prev = questions[questionId] || { attempts: 0 };
      questions[questionId] = {
        state, // "mastered" | "fuzzy" | "wrong"
        attempts: (prev.attempts || 0) + 1,
        updated_at: localIsoNow(),
      };
      mergedProgress = progress;
      return mergedProgress;
    });
    if (!res.ok) return false;
    this.state.studyProgress = mergedProgress;
    await this._loadCourses();
    if (!silent) {
      this.emit();
    }
    return true;
  }

  async recordMockRun(course, elapsedSec, score, fullScore = 100) {
    let mergedProgress = null;
    const res = await this._writeJson(PATHS.studyProgressFile, (diskData) => {
      const progress = normalizeStudyProgress(diskData);
      progress.mockRuns.unshift({
        course,
        date: todayYMD(),
        elapsedSec,
        score,
        fullScore,
        recorded_at: localIsoNow(),
      });
      progress.mockRuns = progress.mockRuns.slice(0, 30);
      mergedProgress = progress;
      return mergedProgress;
    });
    if (!res.ok) return false;
    this.state.studyProgress = mergedProgress;
    this.emit();
    return true;
  }

  // ---- Homework Mutations (SSOT: 作业/00-作业索引.md) ----

  async toggleHomework(item, markDone) {
    this.clearUndo();
    const doneDate = todayYMD();
    const res = await this._enqueueWrite(PATHS.hwIndex, async () => {
      if (this.state.readFailedPaths[PATHS.hwIndex]) {
        this._notify(`读取损坏或受阻，已禁止写入：${PATHS.hwIndex}`, 6000);
        return { changed: false, blocked: true };
      }
      const f = this.app.vault.getAbstractFileByPath(PATHS.hwIndex);
      if (!f) return { changed: false, error: "未找到作业索引文件" };
      const currentMd = await this.app.vault.read(f);
      const parsed = toggleHomeworkInMd(
        currentMd,
        { lineIndex: item.lineIndex, rawLine: item.rawLine },
        markDone,
        doneDate
      );
      if (!parsed.changed) return parsed;
      await this.app.vault.modify(f, parsed.content);
      return parsed;
    });

    if (!res?.changed) {
      if (res?.error && !res?.blocked) {
        this._notify(res.error === "ambiguous" ? "存在完全相同的重名任务行，已中止修改" : res.error);
      }
      return false;
    }

    await this._loadHomeworks();
    await this._loadCourses();
    this.emit();

    const newRawLine = res.newLine;
    const newLineIndex = res.newLineIndex;
    const origDoneDate = item.doneDate || null;
    this.setUndo(markDone ? `已归档「${item.title}」` : `已恢复待办「${item.title}」`, async () => {
      const undoRes = await this._enqueueWrite(PATHS.hwIndex, async () => {
        if (this.state.readFailedPaths[PATHS.hwIndex]) {
          this._notify(`读取损坏或受阻，已禁止写入：${PATHS.hwIndex}`, 6000);
          return { changed: false, blocked: true };
        }
        const f = this.app.vault.getAbstractFileByPath(PATHS.hwIndex);
        if (!f) return { changed: false };
        const latestMd = await this.app.vault.read(f);
        const parsed = toggleHomeworkInMd(
          latestMd,
          { lineIndex: newLineIndex, rawLine: newRawLine },
          !markDone,
          doneDate,
          markDone ? null : origDoneDate
        );
        if (!parsed.changed) return { changed: false };
        await this.app.vault.modify(f, parsed.content);
        return parsed;
      });
      if (!undoRes?.changed) {
        if (!undoRes?.blocked) this._notify("文件已被外部修改，取消撤销");
        return false;
      }
      await this.refresh();
      return true;
    });
    return true;
  }

  async tidyCompletedHomeworks() {
    this.clearUndo();
    const doneDate = todayYMD();
    const res = await this._enqueueWrite(PATHS.hwIndex, async () => {
      if (this.state.readFailedPaths[PATHS.hwIndex]) {
        this._notify(`读取损坏或受阻，已禁止写入：${PATHS.hwIndex}`, 6000);
        return { movedCount: 0, blocked: true };
      }
      const f = this.app.vault.getAbstractFileByPath(PATHS.hwIndex);
      if (!f) return { movedCount: 0 };
      const currentMd = await this.app.vault.read(f);
      const parsed = tidyCompletedInMd(currentMd, doneDate);
      if (!parsed.movedCount) return parsed;
      await this.app.vault.modify(f, parsed.content);
      return parsed;
    });

    if (!res?.movedCount) return 0;
    await this._loadHomeworks();
    await this._loadCourses();
    this.emit();

    const movedItems = res.moved || [];
    this.setUndo(`已将 ${res.movedCount} 项已勾选作业归入「已完成」`, async () => {
      const undoRes = await this._enqueueWrite(PATHS.hwIndex, async () => {
        if (this.state.readFailedPaths[PATHS.hwIndex]) {
          this._notify(`读取损坏或受阻，已禁止写入：${PATHS.hwIndex}`, 6000);
          return { changed: false, blocked: true };
        }
        const f = this.app.vault.getAbstractFileByPath(PATHS.hwIndex);
        if (!f) return { changed: false };
        const latestMd = await this.app.vault.read(f);
        const reverted = undoTidyInMd(latestMd, movedItems);
        if (!reverted.changed) return { changed: false };
        await this.app.vault.modify(f, reverted.content);
        return reverted;
      });
      if (!undoRes?.changed) {
        if (!undoRes?.blocked) this._notify("文件已被外部修改，取消撤销");
        return false;
      }
      await this.refresh();
      return true;
    });
    return res.movedCount;
  }

  async addHomework(payload) {
    this.clearUndo();
    const res = await this._enqueueWrite(PATHS.hwIndex, async () => {
      if (this.state.readFailedPaths[PATHS.hwIndex]) {
        this._notify(`读取损坏或受阻，已禁止写入：${PATHS.hwIndex}`, 6000);
        return { changed: false, blocked: true };
      }
      const f = this.app.vault.getAbstractFileByPath(PATHS.hwIndex);
      if (!f) return { changed: false, error: "未找到作业索引文件" };
      const currentMd = await this.app.vault.read(f);
      const parsed = addHomeworkToMd(currentMd, payload);
      if (!parsed.changed) return parsed;
      await this.app.vault.modify(f, parsed.content);
      return parsed;
    });

    if (!res?.changed) {
      if (res?.error && !res?.blocked) {
        this._notify(res.error === "ambiguous" ? "存在完全相同的重名任务行，已中止修改" : res.error);
      }
      return false;
    }
    await this._loadHomeworks();
    await this._loadCourses();
    this.emit();
    return true;
  }

  async updateHomeworkDue(item, newDue) {
    this.clearUndo();
    const res = await this._enqueueWrite(PATHS.hwIndex, async () => {
      if (this.state.readFailedPaths[PATHS.hwIndex]) {
        this._notify(`读取损坏或受阻，已禁止写入：${PATHS.hwIndex}`, 6000);
        return { changed: false, blocked: true };
      }
      const f = this.app.vault.getAbstractFileByPath(PATHS.hwIndex);
      if (!f) return { changed: false, error: "未找到作业索引文件" };
      const currentMd = await this.app.vault.read(f);
      const parsed = updateHomeworkDueInMd(
        currentMd,
        { lineIndex: item.lineIndex, rawLine: item.rawLine },
        newDue
      );
      if (!parsed.changed) return parsed;
      await this.app.vault.modify(f, parsed.content);
      return parsed;
    });

    if (!res?.changed) {
      if (res?.error && !res?.blocked) {
        this._notify(res.error === "ambiguous" ? "存在完全相同的重名任务行，已中止修改" : res.error);
      }
      return false;
    }
    await this._loadHomeworks();
    this.emit();
    return true;
  }

  // ---- Opportunity & Preferences Mutations ----

  async actOnOpportunity(oppId, action, extra = {}) {
    this.clearUndo();
    let actionResult = null;
    let mergedOpps = null;
    const writeRes = await this._writeJson(PATHS.oppFile, (diskData) => {
      const currentOpps = Array.isArray(diskData?.opportunities)
        ? diskData.opportunities
        : this.state.opportunities;
      const nowIso = localIsoNow();
      const res = applyOpportunityAction(currentOpps, oppId, action, extra, nowIso);
      if (!res.changed) return null;
      actionResult = res;
      mergedOpps = res.opportunities;
      return {
        schema_version: 3,
        ...(diskData && typeof diskData === "object" ? diskData : {}),
        updated_at: nowIso,
        opportunities: res.opportunities,
      };
    });

    if (!writeRes.ok || !actionResult) return false;
    this.state.opportunities = mergedOpps;
    this.emit();

    const labelMap = {
      adopt: "已采纳机会",
      save: "已收藏机会",
      complete: "已标记完成",
      dismiss: "已去除机会",
      restore: "已恢复至待分诊",
    };

    if (action !== "update-meta") {
      const prevSnapshot = actionResult.prevSnapshot;
      const expectedStatus = mergedOpps.find(o => o.id === oppId)?.status;
      this.setUndo(`${labelMap[action] || "已更新"}：${prevSnapshot.name}`, async () => {
        let undoAborted = false;
        let restoredList = null;
        const uRes = await this._writeJson(PATHS.oppFile, (diskData) => {
          const diskOpps = Array.isArray(diskData?.opportunities) ? diskData.opportunities : null;
          if (!diskOpps) {
            undoAborted = true;
            return null;
          }
          const curTarget = diskOpps.find(o => o.id === oppId);
          if (!curTarget || curTarget.status !== expectedStatus) {
            undoAborted = true;
            return null;
          }
          restoredList = diskOpps.map(o => {
            if (o.id !== oppId) return o;
            return {
              ...o,
              status: prevSnapshot.status,
              user: JSON.parse(JSON.stringify(prevSnapshot.user || {})),
            };
          });
          return {
            schema_version: 3,
            ...(diskData && typeof diskData === "object" ? diskData : {}),
            updated_at: localIsoNow(),
            opportunities: restoredList,
          };
        });
        if (undoAborted) {
          this._notify("文件已被外部修改，取消撤销");
          return false;
        }
        if (uRes.ok && restoredList) {
          this.state.opportunities = restoredList;
          this.emit();
          return true;
        }
        return false;
      });
    }
    return true;
  }

  async savePreferences(patch) {
    this.clearUndo();
    let nextPrefs = null;
    const res = await this._writeJson(PATHS.prefFile, (diskData) => {
      const base = diskData && typeof diskData === "object" ? diskData : this.state.preferences;
      nextPrefs = {
        ...DEFAULT_PREFS,
        ...base,
        ...patch,
        updated_at: localIsoNow(),
      };
      return nextPrefs;
    });
    if (!res.ok) return false;
    this.state.preferences = nextPrefs;
    this.emit();
    return true;
  }

  async approveProposal(proposal) {
    this.clearUndo();
    let nextPrefs = null;
    const res = await this._writeJson(PATHS.prefFile, (diskData) => {
      const base = diskData && typeof diskData === "object" ? diskData : this.state.preferences;
      const patches = Array.isArray(base.approved_profile_patches)
        ? [...base.approved_profile_patches]
        : [];
      if (!patches.some(p => p.id === proposal.id)) {
        patches.push({
          id: proposal.id,
          category: proposal.category || "preference",
          title: proposal.title,
          content: proposal.content,
          approved_at: localIsoNow(),
          applied_at: null,
        });
      }
      nextPrefs = {
        ...DEFAULT_PREFS,
        ...base,
        approved_profile_patches: patches,
        updated_at: localIsoNow(),
      };
      return nextPrefs;
    });
    if (!res.ok) return false;
    this.state.preferences = nextPrefs;
    this.emit();
    return true;
  }

  async dismissProposal(proposalId) {
    this.clearUndo();
    let nextPrefs = null;
    const res = await this._writeJson(PATHS.prefFile, (diskData) => {
      const base = diskData && typeof diskData === "object" ? diskData : this.state.preferences;
      const cur = Array.isArray(base.dismissed_proposals)
        ? [...base.dismissed_proposals]
        : [];
      if (!cur.includes(proposalId)) cur.push(proposalId);
      nextPrefs = {
        ...DEFAULT_PREFS,
        ...base,
        dismissed_proposals: cur,
        updated_at: localIsoNow(),
      };
      return nextPrefs;
    });
    if (!res.ok) return false;
    this.state.preferences = nextPrefs;
    this.emit();
    return true;
  }

  // ---- Kaoyan Mutations (SSOT: 考研/data/kaoyan-state.json) ----

  async toggleKaoyanChecklistItem(itemId, done) {
    let result = null;
    let nextState = null;
    const res = await this._writeJson(PATHS.kaoyanStateFile, (diskData) => {
      const base = diskData ? normalizeKaoyanState(diskData) : this.state.kaoyanState;
      if (!base) return null;
      result = toggleKaoyanChecklistItemInState(base, itemId, done, localIsoNow());
      if (!result.changed) return null;
      nextState = result.state;
      return nextState;
    });
    if (!res.ok || !result?.changed || !nextState) return false;
    this.state.kaoyanState = nextState;
    this.emit();

    const prevDone = result.prevDone;
    const labelText = result.item?.text || "本周任务";
    this.setUndo(done ? `已勾选「${labelText}」` : `已取消勾选「${labelText}」`, async () => {
      let undoneState = null;
      const uRes = await this._writeJson(PATHS.kaoyanStateFile, (diskData) => {
        const base = diskData ? normalizeKaoyanState(diskData) : this.state.kaoyanState;
        if (!base) return null;
        const rev = toggleKaoyanChecklistItemInState(base, itemId, prevDone, localIsoNow());
        if (!rev.changed) return null;
        undoneState = rev.state;
        return undoneState;
      });
      if (!uRes.ok || !undoneState) return false;
      this.state.kaoyanState = undoneState;
      this.emit();
      return true;
    });
    return true;
  }

  async setKaoyanWeekMode(mode) {
    let result = null;
    let nextState = null;
    const res = await this._writeJson(PATHS.kaoyanStateFile, (diskData) => {
      const base = diskData ? normalizeKaoyanState(diskData) : this.state.kaoyanState;
      if (!base) return null;
      result = setKaoyanWeekModeInState(base, mode, localIsoNow());
      if (!result.changed) return null;
      nextState = result.state;
      return nextState;
    });
    if (!res.ok || !result?.changed || !nextState) return false;
    this.state.kaoyanState = nextState;
    this.emit();

    const prevMode = result.prevMode;
    this.setUndo(`周测模式已切换为 ${mode.toUpperCase()}`, async () => {
      let undoneState = null;
      const uRes = await this._writeJson(PATHS.kaoyanStateFile, (diskData) => {
        const base = diskData ? normalizeKaoyanState(diskData) : this.state.kaoyanState;
        if (!base) return null;
        const rev = setKaoyanWeekModeInState(base, prevMode, localIsoNow());
        if (!rev.changed) return null;
        undoneState = rev.state;
        return undoneState;
      });
      if (!uRes.ok || !undoneState) return false;
      this.state.kaoyanState = undoneState;
      this.emit();
      return true;
    });
    return true;
  }

  async saveKaoyanPaperMarks(paperMarks) {
    let result = null;
    let nextState = null;
    const res = await this._writeJson(PATHS.kaoyanStateFile, (diskData) => {
      const base = diskData ? normalizeKaoyanState(diskData) : this.state.kaoyanState;
      if (!base) return null;
      result = setKaoyanPaperMarksInState(base, paperMarks, localIsoNow());
      if (!result.changed) return null;
      nextState = result.state;
      return nextState;
    });
    if (!res.ok || !result?.changed || !nextState) return false;
    this.state.kaoyanState = nextState;
    this.emit();

    const prevMarks = result.prevMarks;
    this.setUndo(result.paperMarks ? "已保存本周纸面三符提示" : "已清空本周纸面三符提示", async () => {
      let undoneState = null;
      const uRes = await this._writeJson(PATHS.kaoyanStateFile, (diskData) => {
        const base = diskData ? normalizeKaoyanState(diskData) : this.state.kaoyanState;
        if (!base) return null;
        const rev = setKaoyanPaperMarksInState(base, prevMarks, localIsoNow());
        if (!rev.changed) return null;
        undoneState = rev.state;
        return undoneState;
      });
      if (!uRes.ok || !undoneState) return false;
      this.state.kaoyanState = undoneState;
      this.emit();
      return true;
    });
    return true;
  }

  hasFile(path) {
    if (!path) return false;
    return Boolean(this.app.vault.getAbstractFileByPath(path));
  }

  getActiveWeeklyHours() {
    return computeActiveWeeklyHours(this.state.opportunities);
  }

  openFile(path, { newTab = false } = {}) {
    if (!path) return;
    if (newTab) {
      const f = this.app.vault.getAbstractFileByPath(path);
      if (f && typeof this.app.workspace.getLeaf === "function") {
        const leaf = this.app.workspace.getLeaf("tab");
        if (leaf && typeof leaf.openFile === "function") {
          leaf.openFile(f);
          return;
        }
      }
      this.app.workspace.openLinkText(path, "", "tab");
      return;
    }
    this.app.workspace.openLinkText(path, "", false);
  }

  dispose() {
    if (this._undoTimer) {
      clearTimeout(this._undoTimer);
      this._undoTimer = null;
    }
    if (this._refreshTimer) {
      clearTimeout(this._refreshTimer);
      this._refreshTimer = null;
    }
    if (this._pendingRefreshTimer) {
      clearTimeout(this._pendingRefreshTimer);
      this._pendingRefreshTimer = null;
    }
    this.listeners.clear();
    this.undoListeners.clear();
  }
}
