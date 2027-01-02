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
  splitCleanLines,
  findHeadingRange,
  insertAtSectionTop,
  ensureHeadingSection,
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

function sameReports(a, b) {
  if (a === b) return true;
  if (!a || !b || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    const x = a[i];
    const y = b[i];
    if (
      x.path !== y.path ||
      x.name !== y.name ||
      x.qualified !== y.qualified ||
      x.conditional !== y.conditional ||
      x.runMode !== y.runMode
    ) {
      return false;
    }
  }
  return true;
}

function sameCourses(a, b) {
  if (a === b) return true;
  if (!a || !b || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    const x = a[i];
    const y = b[i];
    if (
      x.course !== y.course ||
      x.displayName !== y.displayName ||
      x.archivePath !== y.archivePath ||
      x.examDate !== y.examDate ||
      x.examTime !== y.examTime ||
      x.examRoom !== y.examRoom ||
      x.examType !== y.examType ||
      x.textbookPath !== y.textbookPath ||
      x.summaryPath !== y.summaryPath ||
      x.questionBankPath !== y.questionBankPath ||
      x.mockExamPath !== y.mockExamPath ||
      x.pendingHwCount !== y.pendingHwCount ||
      x.examPassed !== y.examPassed ||
      x.canArchive !== y.canArchive ||
      x.qStats.total !== y.qStats.total ||
      x.qStats.must !== y.qStats.must ||
      x.qStats.mastered !== y.qStats.mastered ||
      x.qStats.fuzzy !== y.qStats.fuzzy ||
      x.qStats.wrong !== y.qStats.wrong
    ) {
      return false;
    }
  }
  return true;
}

function undoTidyInMd(markdown, movedItems) {
  if (!Array.isArray(movedItems) || !movedItems.length) return { changed: false, content: markdown };
  const { meta, lines } = splitCleanLines(markdown);
  const doneRange = findHeadingRange(lines, /^##\s+已完成/);
  if (!doneRange) return { changed: false, content: markdown };

  // Count how many times each newLine appears in movedItems vs in ## 已完成
  const expectedCounts = new Map();
  for (const m of movedItems) {
    expectedCounts.set(m.newLine, (expectedCounts.get(m.newLine) || 0) + 1);
  }
  const actualCounts = new Map();
  for (let i = doneRange.start + 1; i < doneRange.end; i++) {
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
  for (let i = doneRange.start + 1; i < doneRange.end; i++) {
    const cnt = remaining.get(lines[i]) || 0;
    if (cnt > 0) {
      removeIndices.push(i);
      remaining.set(lines[i], cnt - 1);
    }
  }
  for (let k = removeIndices.length - 1; k >= 0; k--) {
    lines.splice(removeIndices[k], 1);
  }

  ensureHeadingSection(lines, /^##\s+待完成/, "## 待完成");
  insertAtSectionTop(lines, /^##\s+待完成/, movedItems.map(m => m.oldLine));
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
    this._vaultWriteSeq = 0;        // bumped when a non-plugin-data write finishes
    this._refreshGen = 0;
    this._disposed = false;
    this._pendingExternalRefresh = false;
    this._pendingRefreshTimer = null;
    this._notifiedReadErrors = new Set();
    this._questionCacheVersion = 0;      // bumped on every getQuestionsForCourse cache fill
    this._committedQuestionVersion = 0;  // last version published by a committed refresh()
    this._jsonCache = new Map();       // path -> { raw, data }
    this._sourceSnapshots = new Map(); // source id -> { key, value }
    this._coursesSnapshot = null;      // { courses }
    this._reportsSnapshot = null;      // { reports, archivedReports }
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
    const message = errMsg || "读取失败";
    if (this.state.readFailedPaths[path] === message) return;
    this.state.readFailedPaths = {
      ...this.state.readFailedPaths,
      [path]: message,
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

  _hasActiveVaultWrites() {
    for (const [p, rec] of this._writingPaths.entries()) {
      if (p === "__plugin_data__") continue;
      if (rec && rec.count > 0) return true;
    }
    return false;
  }

  _schedulePendingRefresh(delay = 450) {
    if (this._disposed || this._pendingRefreshTimer) return;
    this._pendingRefreshTimer = setTimeout(() => {
      this._pendingRefreshTimer = null;
      if (this._disposed || !this._pendingExternalRefresh) return;
      if (this._hasActiveVaultWrites()) {
        this._schedulePendingRefresh(450);
        return;
      }
      this._pendingExternalRefresh = false;
      this.refresh();
    }, delay);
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
    if (path !== "__plugin_data__") this._vaultWriteSeq++;
    if (
      path !== "__plugin_data__" &&
      !this._disposed &&
      this._pendingExternalRefresh &&
      !this._hasActiveVaultWrites()
    ) {
      if (this._pendingRefreshTimer) {
        clearTimeout(this._pendingRefreshTimer);
        this._pendingRefreshTimer = null;
      }
      this._schedulePendingRefresh(450);
    }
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
    if (this._disposed) return;
    if (changedPath) {
      const rec = this._writingPaths.get(changedPath);
      const isSelf = Boolean(rec && (rec.count > 0 || Date.now() - rec.lastWriteAt < 400));
      if (isSelf) {
        this._pendingExternalRefresh = true;
        this._schedulePendingRefresh(450);
        return;
      }
    }
    if (this._refreshTimer) clearTimeout(this._refreshTimer);
    this._refreshTimer = setTimeout(() => {
      this._refreshTimer = null;
      if (this._disposed) return;
      this._pendingExternalRefresh = false;
      this.refresh();
    }, delay);
  }

  async _readJson(path) {
    try {
      const adapter = this.app.vault.adapter;
      if (!(await adapter.exists(path))) {
        this._jsonCache.delete(path);
        return { status: "missing" };
      }
      const raw = String((await adapter.read(path)) || "").replace(/^\uFEFF/, "");
      const cached = this._jsonCache.get(path);
      if (cached && cached.raw === raw) {
        return { status: "ok", data: cached.data, raw };
      }
      const data = JSON.parse(raw);
      if (data === null || typeof data !== "object" || Array.isArray(data)) {
        this._jsonCache.delete(path);
        return { status: "error", error: "JSON 顶层必须为对象" };
      }
      this._jsonCache.set(path, { raw, data });
      return { status: "ok", data, raw };
    } catch (e) {
      console.warn("[study-hub] readJson failed:", path, e);
      return { status: "error", error: e?.message || String(e) };
    }
  }

  _stableValue(id, key, build) {
    // Same source key (raw content or missing) -> rebuild nothing, return the parsed snapshot.
    const cached = this._sourceSnapshots.get(id);
    if (cached && cached.key === key) return cached.value;
    const value = build();
    this._sourceSnapshots.set(id, { key, value });
    return value;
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
    const writeSeq = this._vaultWriteSeq;
    const today = todayYMD();
    const prev = {
      loaded: this.state.loaded,
      today: this.state.today,
      homeworks: this.state.homeworks,
      hwLoadError: this.state.hwLoadError,
      studyProgress: this.state.studyProgress,
      opportunities: this.state.opportunities,
      preferences: this.state.preferences,
      profileSnapshot: this.state.profileSnapshot,
      insights: this.state.insights,
      kaoyanState: this.state.kaoyanState,
      courses: this.state.courses,
      reports: this.state.reports,
      archivedReports: this.state.archivedReports,
      readFailedPaths: this.state.readFailedPaths,
    };
    const [hwRes, spRes, oppRes, kyRes] = await Promise.all([
      this._loadHomeworks(false),
      this._loadStudyProgress(false),
      this._loadOpportunityData(false),
      this._loadKaoyanData(false),
    ]);
    if (gen !== this._refreshGen || writeSeq !== this._vaultWriteSeq) return false;

    const courseRes = await this._computeCourses({
      homeworks: hwRes.homeworks,
      studyProgress: spRes.studyProgress,
      hwLoadError: hwRes.hwLoadError,
    });
    if (gen !== this._refreshGen || writeSeq !== this._vaultWriteSeq) return false;

    this._applyReadErrorChanges(hwRes);
    this._applyReadErrorChanges(spRes);
    this._applyReadErrorChanges(oppRes);
    this._applyReadErrorChanges(kyRes);
    this._applyReadErrorChanges(courseRes);

    this.state.today = today;
    this.state.homeworks = hwRes.homeworks;
    this.state.hwLoadError = hwRes.hwLoadError;
    this.state.studyProgress = spRes.studyProgress;
    this.state.opportunities = oppRes.opportunities;
    this.state.preferences = oppRes.preferences;
    this.state.profileSnapshot = oppRes.profileSnapshot;
    this.state.insights = oppRes.insights;
    this.state.kaoyanState = kyRes.kaoyanState;
    this.state.courses = courseRes.courses;
    this._loadReportsList();
    this.state.loaded = true;
    const questionCacheChanged = this._questionCacheVersion !== this._committedQuestionVersion;
    this._committedQuestionVersion = this._questionCacheVersion;
    // Unchanged sources reuse their previous snapshots, so reference equality means
    // no tracked state changed and mounted views need no re-render.
    const changed =
      !prev.loaded ||
      prev.today !== this.state.today ||
      prev.homeworks !== this.state.homeworks ||
      prev.hwLoadError !== this.state.hwLoadError ||
      prev.studyProgress !== this.state.studyProgress ||
      prev.opportunities !== this.state.opportunities ||
      prev.preferences !== this.state.preferences ||
      prev.profileSnapshot !== this.state.profileSnapshot ||
      prev.insights !== this.state.insights ||
      prev.kaoyanState !== this.state.kaoyanState ||
      prev.courses !== this.state.courses ||
      prev.reports !== this.state.reports ||
      prev.archivedReports !== this.state.archivedReports ||
      prev.readFailedPaths !== this.state.readFailedPaths ||
      questionCacheChanged;
    if (changed) this.emit();
    return true;
  }

  async _loadKaoyanData(commit = true) {
    const res = await this._readJson(PATHS.kaoyanStateFile);
    const cleared = [];
    const errors = [];

    let kaoyanState = this.state.kaoyanState;
    if (res.status === "ok" || res.status === "missing") {
      cleared.push(PATHS.kaoyanStateFile);
      kaoyanState = this._stableValue("kaoyanState", res.status === "ok" ? res.raw : null, () =>
        res.status === "ok" ? normalizeKaoyanState(res.data) : null
      );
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
      const snap = this._stableValue("homeworks", null, () => ({
        homeworks: { todo: [], done: [] },
        hwLoadError: true,
      }));
      const cleared = [PATHS.hwIndex];
      const errors = [];
      if (commit) {
        this._clearReadError(PATHS.hwIndex);
        this.state.homeworks = snap.homeworks;
        this.state.hwLoadError = true;
      }
      return { homeworks: snap.homeworks, hwLoadError: true, cleared, errors };
    }
    try {
      const md = await this.app.vault.cachedRead(f);
      const snap = this._stableValue("homeworks", md, () => ({
        homeworks: parseHomeworkIndex(md),
        hwLoadError: false,
      }));
      const cleared = [PATHS.hwIndex];
      const errors = [];
      if (commit) {
        this._clearReadError(PATHS.hwIndex);
        this.state.homeworks = snap.homeworks;
        this.state.hwLoadError = false;
      }
      return { homeworks: snap.homeworks, hwLoadError: false, cleared, errors };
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
    if (res.status === "ok" || res.status === "missing") {
      const data = this._stableValue("studyProgress", res.status === "ok" ? res.raw : null, () =>
        res.status === "ok" ? normalizeStudyProgress(res.data) : createEmptyProgress()
      );
      const cleared = [PATHS.studyProgressFile];
      const errors = [];
      if (commit) {
        this._clearReadError(PATHS.studyProgressFile);
        this.state.studyProgress = data;
      }
      return { studyProgress: data, cleared, errors };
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
    const resolveRead = (res, filePath, currentVal, onOk, onMissing) => {
      if (res.status === "error") {
        errors.push({ path: filePath, error: res.error });
        return currentVal;
      }
      cleared.push(filePath);
      return this._stableValue(`read:${filePath}`, res.status === "ok" ? res.raw : null, () =>
        res.status === "ok" ? onOk(res.data) : onMissing()
      );
    };

    const opportunities = resolveRead(
      oppRes, PATHS.oppFile, this.state.opportunities,
      d => (Array.isArray(d.opportunities) ? d.opportunities : []), () => []
    );
    const preferences = resolveRead(
      prefRes, PATHS.prefFile, this.state.preferences,
      d => ({ ...DEFAULT_PREFS, ...d }), () => ({ ...DEFAULT_PREFS })
    );
    const profileSnapshot = resolveRead(
      snapRes, PATHS.snapFile, this.state.profileSnapshot,
      d => d, () => null
    );
    const insights = resolveRead(
      insRes, PATHS.insightFile, this.state.insights,
      d => d, () => null
    );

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
    const snapshot = this._reportsSnapshot;
    if (
      snapshot &&
      sameReports(snapshot.reports, recent) &&
      sameReports(snapshot.archivedReports, archived)
    ) {
      this.state.reports = snapshot.reports;
      this.state.archivedReports = snapshot.archivedReports;
      return;
    }
    this._reportsSnapshot = { reports: recent, archivedReports: archived };
    this.state.reports = recent;
    this.state.archivedReports = archived;
  }

  async _computeCourses({
    homeworks = this.state.homeworks,
    studyProgress = this.state.studyProgress,
    hwLoadError = this.state.hwLoadError,
  } = {}) {
    const files = this.app.vault.getMarkdownFiles();
    const courseFiles = files.filter(
      f => /^复习\/[^/]+\/00_课程档案\.md$/.test(f.path) && !f.path.startsWith("复习/归档/")
    );
    const hwTodo = homeworks.todo || [];
    const progressMap = studyProgress.questions || {};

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
      const canArchive = !hwLoadError && examPassed && pendingHwCount === 0;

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
    const snapshot = this._coursesSnapshot;
    if (snapshot && sameCourses(snapshot.courses, courses)) {
      return { courses: snapshot.courses, cleared, errors };
    }
    this._coursesSnapshot = { courses };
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
    this._questionCacheVersion++;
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
        ...(diskData || {}),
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
            ...(diskData || {}),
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

  async _mutatePreferences(buildPatch) {
    this.clearUndo();
    let nextPrefs = null;
    const res = await this._writeJson(PATHS.prefFile, (diskData) => {
      const base = diskData || this.state.preferences;
      nextPrefs = {
        ...DEFAULT_PREFS,
        ...base,
        ...buildPatch(base),
        updated_at: localIsoNow(),
      };
      return nextPrefs;
    });
    if (!res.ok) return false;
    this.state.preferences = nextPrefs;
    this.emit();
    return true;
  }

  async savePreferences(patch) {
    return this._mutatePreferences(() => patch);
  }

  async approveProposal(proposal) {
    return this._mutatePreferences((base) => {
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
      return { approved_profile_patches: patches };
    });
  }

  async dismissProposal(proposalId) {
    return this._mutatePreferences((base) => {
      const cur = Array.isArray(base.dismissed_proposals)
        ? [...base.dismissed_proposals]
        : [];
      if (!cur.includes(proposalId)) cur.push(proposalId);
      return { dismissed_proposals: cur };
    });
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
    this._disposed = true;
    this._pendingExternalRefresh = false;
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
