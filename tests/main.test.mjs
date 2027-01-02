import test from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";

const notices = [];
globalThis.__studyHubTestNotices = notices;

function createClassList() {
  const set = new Set();
  return {
    add(...names) {
      for (const n of names) if (n) set.add(n);
    },
    remove(...names) {
      for (const n of names) set.delete(n);
    },
    contains(name) {
      return set.has(name);
    },
    toggle(name, force) {
      if (force === undefined) {
        if (set.has(name)) {
          set.delete(name);
          return false;
        }
        set.add(name);
        return true;
      }
      if (force) set.add(name);
      else set.delete(name);
      return Boolean(force);
    },
  };
}

function createMockElement(tag = "div") {
  const children = [];
  const listeners = new Map();
  const attrs = new Map();
  const el = {
    nodeType: 1,
    tagName: String(tag).toUpperCase(),
    className: "",
    classList: createClassList(),
    style: {},
    children,
    scrollTop: 0,
    clientWidth: 960,
    innerHTML: "",
    textContent: "",
    isConnected: true,
    offsetParent: {},
    parentElement: null,
    empty() {
      children.length = 0;
      el.innerHTML = "";
      el.textContent = "";
    },
    addClass(...names) {
      el.classList.add(...names);
    },
    removeClass(...names) {
      el.classList.remove(...names);
    },
    setText(text) {
      el.textContent = String(text ?? "");
    },
    setAttribute(k, v) {
      attrs.set(k, String(v));
    },
    getAttribute(k) {
      return attrs.get(k) ?? null;
    },
    appendChild(child) {
      child.parentElement = el;
      children.push(child);
      return child;
    },
    contains(target) {
      if (target === el) return true;
      return children.some((c) => c === target || (c.contains && c.contains(target)));
    },
    closest() {
      return null;
    },
    querySelector() {
      return null;
    },
    querySelectorAll() {
      return [];
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      listeners.get(type)?.delete(fn);
    },
  };
  return el;
}

function installDomMock() {
  const body = createMockElement("body");
  const windowListeners = new Map();
  const doc = {
    body,
    activeElement: null,
    createElement: (tag) => createMockElement(tag),
    querySelectorAll: () => [],
    addEventListener: () => {},
    removeEventListener: () => {},
  };
  const win = {
    innerWidth: 1024,
    addEventListener(type, fn) {
      if (!windowListeners.has(type)) windowListeners.set(type, new Set());
      windowListeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      windowListeners.get(type)?.delete(fn);
    },
  };
  globalThis.document = doc;
  globalThis.window = win;
  return { doc, win };
}

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "obsidian") {
      return { url: "obsidian-mock://obsidian", shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url === "obsidian-mock://obsidian") {
      return {
        format: "module",
        shortCircuit: true,
        source: `
          export class Plugin {
            constructor(app, manifest) {
              this.app = app;
              this.manifest = manifest;
              this._registeredViews = new Map();
              this._codeBlockProcessors = new Map();
              this._events = [];
              this._domEvents = [];
            }
            async loadData() { return null; }
            async saveData() {}
            registerView(type, creator) { this._registeredViews.set(type, creator); }
            registerMarkdownCodeBlockProcessor(lang, handler) { this._codeBlockProcessors.set(lang, handler); }
            registerDomEvent(el, type, fn) { this._domEvents.push({ el, type, fn }); }
            registerEvent(ref) { this._events.push(ref); }
            addRibbonIcon() {}
            addCommand() {}
            addStatusBarItem() { return null; }
          }
          export class ItemView {
            constructor(leaf) {
              this.leaf = leaf;
              this.containerEl = { children: [null, null] };
            }
            async setState() {}
          }
          export class MarkdownRenderChild {
            constructor(containerEl) {
              this.containerEl = containerEl;
            }
            onload() {}
            onunload() {}
          }
          export class Component {}
          export const MarkdownRenderer = { render: async () => {} };
          export class Notice {
            constructor(message, timeout) {
              globalThis.__studyHubTestNotices?.push({ message: String(message), timeout });
            }
          }
        `,
      };
    }
    return nextLoad(url, context);
  },
});

installDomMock();

const { default: StudyHubPlugin } = await import("../src/main.js");

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function flushMicrotasks(turns = 5) {
  let p = Promise.resolve();
  for (let i = 0; i < turns; i++) {
    p = p.then(() => {});
  }
  return p;
}

function createMockApp() {
  const layoutReadyCallbacks = [];
  const existingLeaves = [];
  const workspace = {
    on: () => ({}),
    onLayoutReady(cb) {
      layoutReadyCallbacks.push(cb);
    },
    iterateAllLeaves() {},
    getLeavesOfType() {
      return existingLeaves;
    },
    getLeaf() {
      throw new Error("getLeaf not configured");
    },
    revealLeaf: async () => {},
  };
  const vault = {
    on: () => ({}),
    adapter: {
      exists: async () => false,
      read: async () => "",
      write: async () => {},
      mkdir: async () => {},
    },
    getAbstractFileByPath: () => null,
    getMarkdownFiles: () => [],
  };
  const metadataCache = {
    on: () => ({}),
    getFileCache: () => null,
  };
  return {
    app: { workspace, vault, metadataCache },
    layoutReadyCallbacks,
    existingLeaves,
  };
}

function createLoadedPlugin(t) {
  const ctx = createMockApp();
  const plugin = new StudyHubPlugin(ctx.app, { id: "study-hub", version: "1.1.0" });
  t.after(() => plugin.onunload());
  return { plugin, ...ctx };
}

async function mountTestShell(plugin, initialTab = "command-center") {
  const viewFactory = plugin._registeredViews.get("study-hub-view");
  assert.equal(typeof viewFactory, "function", "study-hub-view must be registered");
  const contentEl = createMockElement("div");
  const view = viewFactory({});
  view.containerEl = { children: [createMockElement("div"), contentEl] };
  await view.onOpen();
  view.shell.activeTab = initialTab;
  return { view, shell: view.shell };
}

test("Issue #23: openHubTab awaits revealLeaf and loadIfDeferred before calling view.setTab", async (t) => {
  const { plugin, existingLeaves } = createLoadedPlugin(t);
  await plugin.onload();

  const order = [];
  const revealGate = deferred();
  const loadGate = deferred();
  const calledTabs = [];

  const leaf = {
    view: null,
    async loadIfDeferred() {
      order.push("loadIfDeferred:start");
      await loadGate.promise;
      leaf.view = {
        setTab(tabId) {
          order.push(`setTab:${tabId}`);
          calledTabs.push(tabId);
        },
      };
      order.push("loadIfDeferred:end");
    },
  };
  existingLeaves.push(leaf);

  plugin.app.workspace.revealLeaf = async (targetLeaf) => {
    assert.equal(targetLeaf, leaf);
    order.push("revealLeaf:start");
    await revealGate.promise;
    order.push("revealLeaf:end");
  };

  const pending = plugin.openHubTab("review");
  await flushMicrotasks();
  assert.deepEqual(order, ["revealLeaf:start"]);
  assert.deepEqual(calledTabs, []);

  revealGate.resolve();
  await flushMicrotasks();
  assert.deepEqual(order, ["revealLeaf:start", "revealLeaf:end", "loadIfDeferred:start"]);
  assert.deepEqual(calledTabs, []);

  loadGate.resolve();
  await pending;
  assert.deepEqual(order, [
    "revealLeaf:start",
    "revealLeaf:end",
    "loadIfDeferred:start",
    "loadIfDeferred:end",
    "setTab:review",
  ]);
  assert.deepEqual(calledTabs, ["review"]);
});

test("Issue #23: openHubTab supports legacy leaves without loadIfDeferred", async (t) => {
  const { plugin, existingLeaves } = createLoadedPlugin(t);
  await plugin.onload();

  const calledTabs = [];
  const leaf = {
    view: {
      setTab(tabId) {
        calledTabs.push(tabId);
      },
    },
  };
  existingLeaves.push(leaf);
  plugin.app.workspace.revealLeaf = () => undefined;

  await plugin.openHubTab("homework");
  assert.deepEqual(calledTabs, ["homework"]);
});

test("Issue #23: openHubTab skips loadIfDeferred and setTab after plugin unload", async (t) => {
  // Case 1: unloaded during setViewState
  {
    const { plugin } = createLoadedPlugin(t);
    await plugin.onload();

    const setStateGate = deferred();
    let revealCalled = false;
    let loadCalled = false;
    let setTabCalled = false;

    plugin.app.workspace.getLeaf = () => ({
      view: { setTab: () => { setTabCalled = true; } },
      setViewState: async () => setStateGate.promise,
      loadIfDeferred: async () => { loadCalled = true; },
    });
    plugin.app.workspace.revealLeaf = async () => { revealCalled = true; };

    const pending = plugin.openHubTab("explorer");
    await flushMicrotasks();
    plugin.onunload();
    setStateGate.resolve();
    await pending;

    assert.equal(revealCalled, false);
    assert.equal(loadCalled, false);
    assert.equal(setTabCalled, false);
  }

  // Case 2: unloaded during revealLeaf
  {
    const { plugin, existingLeaves } = createLoadedPlugin(t);
    await plugin.onload();

    const revealGate = deferred();
    let loadCalled = false;
    let setTabCalled = false;

    existingLeaves.push({
      view: { setTab: () => { setTabCalled = true; } },
      loadIfDeferred: async () => { loadCalled = true; },
    });
    plugin.app.workspace.revealLeaf = async () => revealGate.promise;

    const pending = plugin.openHubTab("profile");
    await flushMicrotasks();
    plugin.onunload();
    revealGate.resolve();
    await pending;

    assert.equal(loadCalled, false);
    assert.equal(setTabCalled, false);
  }

  // Case 3: unloaded during loadIfDeferred
  {
    const { plugin, existingLeaves } = createLoadedPlugin(t);
    await plugin.onload();

    const loadGate = deferred();
    let setTabCalled = false;

    existingLeaves.push({
      view: { setTab: () => { setTabCalled = true; } },
      loadIfDeferred: async () => loadGate.promise,
    });

    const pending = plugin.openHubTab("review");
    await flushMicrotasks();
    plugin.onunload();
    loadGate.resolve();
    await pending;

    assert.equal(setTabCalled, false);
  }
});

test("Issue #24: startQuiz aborts when user switches away (even if switching back)", async (t) => {
  notices.length = 0;
  const { plugin } = createLoadedPlugin(t);
  await plugin.onload();
  plugin.store.refresh = async () => true;
  plugin.store.state.courses = [
    { course: "math", displayName: "高等数学", questionBankPath: "复习/math/questions/刷题总汇.md" },
  ];

  // Switch away and stay away
  {
    const { shell } = await mountTestShell(plugin, "command-center");
    const gate = deferred();
    plugin.store.getQuestionsForCourse = () => gate.promise;

    const p = shell.startQuiz("math");
    shell.switchTab("homework");
    gate.resolve([{ id: "q1", priority: "must" }]);
    await p;

    assert.equal(shell.activeTab, "homework");
    assert.equal(shell.uiState.quiz.active, false);
    shell.destroy();
  }

  // Switch away and switch back to origin tab
  {
    const { shell } = await mountTestShell(plugin, "command-center");
    const gate = deferred();
    plugin.store.getQuestionsForCourse = () => gate.promise;

    const p = shell.startQuiz("math");
    shell.switchTab("homework");
    shell.switchTab("command-center");
    gate.resolve([{ id: "q1", priority: "must" }]);
    await p;

    assert.equal(shell.activeTab, "command-center");
    assert.equal(shell.uiState.quiz.active, false);
    shell.destroy();
  }
});

test("Issue #24: rapid startQuiz calls keep only the latest course (slow A vs fast B)", async (t) => {
  notices.length = 0;
  const { plugin } = createLoadedPlugin(t);
  await plugin.onload();
  plugin.store.refresh = async () => true;
  plugin.store.state.courses = [
    { course: "courseA", displayName: "课程A", questionBankPath: "复习/courseA/questions/刷题总汇.md" },
    { course: "courseB", displayName: "课程B", questionBankPath: "复习/courseB/questions/刷题总汇.md" },
  ];

  const { shell } = await mountTestShell(plugin, "command-center");
  const gateA = deferred();
  const gateB = deferred();
  const calls = [];

  plugin.store.getQuestionsForCourse = (courseName, path) => {
    calls.push([courseName, path]);
    return courseName === "courseA" ? gateA.promise : gateB.promise;
  };

  const pA = shell.startQuiz("courseA");
  const pB = shell.startQuiz("courseB");

  gateB.resolve([{ id: "b1", priority: "must" }]);
  await pB;
  assert.equal(shell.activeTab, "review");
  assert.equal(shell.uiState.quiz.active, true);
  assert.equal(shell.uiState.quiz.course, "courseB");

  gateA.resolve([{ id: "a1", priority: "must" }]);
  await pA;
  assert.equal(shell.activeTab, "review");
  assert.equal(shell.uiState.quiz.active, true);
  assert.equal(shell.uiState.quiz.course, "courseB");
  assert.deepEqual(calls, [
    ["courseA", "复习/courseA/questions/刷题总汇.md"],
    ["courseB", "复习/courseB/questions/刷题总汇.md"],
  ]);

  shell.destroy();
});

test("Issue #24 & #12: startQuiz ignores resolve/reject after destroy and notifies on active read failure", async (t) => {
  notices.length = 0;
  const { plugin } = createLoadedPlugin(t);
  await plugin.onload();
  plugin.store.refresh = async () => true;
  plugin.store.state.courses = [
    { course: "algo", displayName: "算法导论", questionBankPath: "复习/algo/questions/刷题总汇.md" },
  ];

  // Resolve after destroy -> no side effect
  {
    const { shell } = await mountTestShell(plugin, "command-center");
    const gate = deferred();
    plugin.store.getQuestionsForCourse = () => gate.promise;

    const p = shell.startQuiz("algo");
    shell.destroy();
    gate.resolve([{ id: "q1", priority: "must" }]);
    await p;

    assert.equal(shell.activeTab, "command-center");
    assert.equal(shell.uiState.quiz.active, false);
    assert.equal(notices.length, 0);
  }

  // Reject after destroy -> silent
  {
    const { shell } = await mountTestShell(plugin, "command-center");
    const gate = deferred();
    plugin.store.getQuestionsForCourse = () => gate.promise;

    const p = shell.startQuiz("algo");
    shell.destroy();
    gate.reject(new Error("boom"));
    await p;

    assert.equal(notices.length, 0);
  }

  // Reject after switching tab -> silent
  {
    const { shell } = await mountTestShell(plugin, "command-center");
    const gate = deferred();
    plugin.store.getQuestionsForCourse = () => gate.promise;

    const p = shell.startQuiz("algo");
    shell.switchTab("explorer");
    gate.reject(new Error("read failed"));
    await p;

    assert.equal(shell.activeTab, "explorer");
    assert.equal(notices.length, 0);
    shell.destroy();
  }

  // Reject while still active -> catches error and shows Notice
  {
    const { shell } = await mountTestShell(plugin, "command-center");
    const origWarn = console.warn;
    console.warn = () => {};
    t.after(() => { console.warn = origWarn; });

    plugin.store.getQuestionsForCourse = async () => {
      throw new Error("disk error");
    };

    await shell.startQuiz("algo");
    assert.equal(shell.activeTab, "command-center");
    assert.equal(shell.uiState.quiz.active, false);
    assert.equal(notices.length, 1);
    assert.equal(notices[0].message, "读取「算法导论」题库失败");
    assert.equal(notices[0].timeout, 5000);
    shell.destroy();
  }
});

test("Issue #25: onLayoutReady skips sync and refresh after onunload, runs normally otherwise", async (t) => {
  // Unloaded before onLayoutReady fires
  {
    const { plugin, layoutReadyCallbacks } = createLoadedPlugin(t);
    await plugin.onload();
    assert.equal(layoutReadyCallbacks.length, 1);

    let syncCalls = 0;
    let refreshCalls = 0;
    plugin._syncClozeLeafClasses = () => { syncCalls++; };
    plugin.store.refresh = async () => { refreshCalls++; };

    plugin.onunload();
    layoutReadyCallbacks[0]();

    assert.equal(syncCalls, 0);
    assert.equal(refreshCalls, 0);
  }

  // Normal lifecycle (not unloaded)
  {
    const { plugin, layoutReadyCallbacks } = createLoadedPlugin(t);
    await plugin.onload();
    assert.equal(layoutReadyCallbacks.length, 1);

    let syncCalls = 0;
    let refreshCalls = 0;
    plugin._syncClozeLeafClasses = () => { syncCalls++; };
    plugin.store.refresh = async () => { refreshCalls++; };

    layoutReadyCallbacks[0]();

    assert.equal(syncCalls, 1);
    assert.equal(refreshCalls, 1);
  }
});

test("P2: shell keeps the same topbar, navigation, and tab nodes across render and tab switches", async (t) => {
  const { plugin } = createLoadedPlugin(t);
  await plugin.onload();
  plugin.store.refresh = async () => true;
  const { shell } = await mountTestShell(plugin, "command-center");
  const topbar = shell._topbarEl;
  const nav = shell._navEl;
  const kaoyanEntry = shell._tabNodes.get("kaoyan");
  shell.render();
  assert.equal(shell._topbarEl, topbar);
  assert.equal(shell._navEl, nav);
  assert.equal(shell._tabNodes.get("kaoyan"), kaoyanEntry);
  shell.switchTab("kaoyan");
  assert.equal(shell._topbarEl, topbar, "topbar survives tab switch");
  assert.equal(shell._navEl, nav, "navigation survives tab switch");
  assert.equal(shell._tabNodes.get("kaoyan").btn, kaoyanEntry.btn, "tab button node reused");
  assert.equal(kaoyanEntry.btn.classList.contains("is-active"), true);
  shell.destroy();
});

function createEventTrackingMockApp() {
  const vaultHandlers = new Map();
  const metaHandlers = new Map();
  const files = new Map();
  const fmCache = new Map();

  const onMap = (map, ev, fn) => {
    if (!map.has(ev)) map.set(ev, new Set());
    map.get(ev).add(fn);
    return { map, ev, fn };
  };
  const emitMap = (map, ev, ...args) => {
    for (const fn of map.get(ev) || []) fn(...args);
  };

  const makeFile = (p) => ({
    path: p,
    name: p.split("/").pop(),
    basename: p.split("/").pop().replace(/\.md$/i, ""),
    stat: { mtime: 1 },
  });

  const app = {
    workspace: {
      on: () => ({}),
      onLayoutReady() {},
      iterateAllLeaves() {},
      getLeavesOfType: () => [],
      revealLeaf: async () => {},
    },
    vault: {
      on: (ev, fn) => onMap(vaultHandlers, ev, fn),
      adapter: {
        exists: async (p) => files.has(p),
        read: async (p) => files.get(p) ?? "",
        write: async (p, c) => { files.set(p, c); },
        mkdir: async () => {},
      },
      getAbstractFileByPath: (p) => (files.has(p) ? makeFile(p) : null),
      getMarkdownFiles: () => Array.from(files.keys()).filter(p => p.endsWith(".md")).map(makeFile),
      cachedRead: async (f) => files.get(f.path) ?? "",
    },
    metadataCache: {
      on: (ev, fn) => onMap(metaHandlers, ev, fn),
      getFileCache: (f) => fmCache.get(f.path) ?? null,
    },
  };

  return {
    app,
    files,
    fmCache,
    makeFile,
    emitVault: (ev, ...args) => emitMap(vaultHandlers, ev, ...args),
    emitMeta: (ev, ...args) => emitMap(metaHandlers, ev, ...args),
  };
}

test("PR2: unrelated note edits and metadataCache.resolved trigger 0 refreshes after initial load", async (t) => {
  const ctx = createEventTrackingMockApp();
  ctx.files.set("复习/高数/00_课程档案.md", "---\nexam_name: 高等数学\n---\n");
  ctx.fmCache.set("复习/高数/00_课程档案.md", { frontmatter: { exam_name: "高等数学" } });
  ctx.files.set("日报/2027-01-01_每日简报.md", "# 日报\n");
  ctx.fmCache.set("日报/2027-01-01_每日简报.md", { frontmatter: { qualified_items: 2 } });

  const plugin = new StudyHubPlugin(ctx.app, { id: "study-hub", version: "1.2.0" });
  t.after(() => plugin.onunload());
  await plugin.onload();

  const scheduled = [];
  plugin.store.scheduleRefresh = (delay, changedPath, domains, opts) => {
    scheduled.push({ delay, changedPath: changedPath ?? null, domains: domains ?? null, opts: opts ?? null });
  };

  // Before first load: resolved triggers a boot refresh
  ctx.emitMeta("resolved");
  assert.equal(scheduled.length, 1);
  scheduled.length = 0;

  // Complete initial load with all watched files indexed
  await plugin.store.refresh();
  assert.equal(plugin.store.state.loaded, true);
  assert.equal(plugin.store._needsResolvedRefresh, false);

  // Burst of unrelated edits + resolved events -> 0 refreshes
  const unrelated = ctx.makeFile("日常笔记/note_0000.md");
  for (let i = 0; i < 20; i++) {
    ctx.emitVault("modify", unrelated);
    ctx.emitVault("create", unrelated);
    ctx.emitVault("delete", unrelated);
    ctx.emitVault("rename", ctx.makeFile("日常笔记/note_0001.md"), unrelated.path);
    ctx.emitMeta("changed", unrelated);
    ctx.emitMeta("resolved");
  }
  assert.equal(scheduled.length, 0);

  // Archived course archive should also be ignored
  const archivedCourse = ctx.makeFile("复习/归档/旧课/00_课程档案.md");
  ctx.emitVault("modify", archivedCourse);
  ctx.emitVault("create", archivedCourse);
  ctx.emitMeta("changed", archivedCourse);
  assert.equal(scheduled.length, 0);
});

test("PR2: resolved refreshes once when a watched file lacked cache and does not loop forever", async (t) => {
  const ctx = createEventTrackingMockApp();
  ctx.files.set("复习/线代/00_课程档案.md", "---\nexam_name: 线性代数\n---\n");
  // Deliberately omit fmCache entry initially so getFileCache returns null

  const plugin = new StudyHubPlugin(ctx.app, { id: "study-hub", version: "1.2.0" });
  t.after(() => plugin.onunload());
  await plugin.onload();

  await plugin.store.refresh();
  assert.equal(plugin.store.state.loaded, true);
  assert.equal(plugin.store._needsResolvedRefresh, true);

  const calls = [];
  const origRefresh = plugin.store.refresh.bind(plugin.store);
  plugin.store.refresh = async (domains, opts) => {
    calls.push({ domains: domains ?? null, opts: opts ?? null });
    return await origRefresh(domains, opts);
  };

  // First resolved schedules a scoped refresh for courses with fromResolved: true
  ctx.emitMeta("resolved");
  await new Promise(r => setTimeout(r, 270));
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].domains, ["courses"]);
  assert.equal(calls[0].opts?.fromResolved, true);
  assert.equal(plugin.store._needsResolvedRefresh, false);

  // Subsequent resolved events do zero work even though getFileCache still returns null
  ctx.emitMeta("resolved");
  ctx.emitMeta("resolved");
  await new Promise(r => setTimeout(r, 270));
  assert.equal(calls.length, 1);
});

test("PR2: modifying course notes triggers 0 refreshes while create/delete/rename triggers courses refresh", async (t) => {
  const ctx = createEventTrackingMockApp();
  const plugin = new StudyHubPlugin(ctx.app, { id: "study-hub", version: "1.2.0" });
  t.after(() => plugin.onunload());
  await plugin.onload();

  const scheduled = [];
  plugin.store.scheduleRefresh = (delay, changedPath) => {
    scheduled.push({ delay, changedPath: changedPath ?? null });
  };

  const courseNote = ctx.makeFile("复习/课程_01/notes/课程_01_教材整理.md");
  ctx.emitVault("modify", courseNote);
  ctx.emitMeta("changed", courseNote);
  assert.equal(scheduled.length, 0, "editing course notes must not trigger refresh");

  // Structural events on course notes MUST trigger refresh
  ctx.emitVault("create", courseNote);
  ctx.emitVault("delete", courseNote);
  ctx.emitVault("rename", ctx.makeFile("复习/课程_01/notes/教材整理_v2.md"), courseNote.path);
  assert.equal(scheduled.length, 4);
  assert.deepEqual(scheduled.map(s => s.changedPath), [
    courseNote.path,
    courseNote.path,
    "复习/课程_01/notes/教材整理_v2.md",
    courseNote.path,
  ]);
  scheduled.length = 0;

  // Data-watched files still trigger on modify / metadataCache.changed
  const dataFiles = [
    "作业/00-作业索引.md",
    "复习/data/study-progress.json",
    "考研/data/kaoyan-state.json",
    "日报/data/opportunities.json",
    "日报/data/preferences.json",
    "日报/data/profile-snapshot.json",
    "日报/data/insights.json",
    "复习/课程_01/00_课程档案.md",
    "复习/课程_01/questions/课程_01_刷题总汇.md",
    "复习/课程_01/questions/课程_01_全真模拟卷.md",
    "日报/2027-01-01_每日简报.md",
    "日报/归档/2026-12-31_每日简报.md",
  ];
  for (const p of dataFiles) {
    ctx.emitVault("modify", ctx.makeFile(p));
  }
  assert.equal(scheduled.length, dataFiles.length);
  scheduled.length = 0;

  // Unrelated JSON under 日报/data/ or arbitrary markdown under 复习/ or 考研/
  ctx.emitVault("modify", ctx.makeFile("日报/data/temp.json"));
  ctx.emitVault("modify", ctx.makeFile("考研/weekly/w01.md"));
  ctx.emitVault("create", ctx.makeFile("考研/weekly/w01.md"));
  assert.equal(scheduled.length, 1);
  assert.equal(scheduled[0].changedPath, "考研/weekly/w01.md");
});

test("PR2: StudyHubShell.mount skips competing refresh when store._refreshing is already true", async (t) => {
  const { plugin } = createLoadedPlugin(t);
  await plugin.onload();

  let refreshCalls = 0;
  let releaseRefresh;
  const gate = new Promise(resolve => { releaseRefresh = resolve; });
  const origRefresh = plugin.store.refresh.bind(plugin.store);
  plugin.store.refresh = async (...args) => {
    refreshCalls++;
    plugin.store._activeRefreshes++;
    try {
      await gate;
      return true;
    } finally {
      plugin.store._activeRefreshes--;
    }
  };

  const firstRefresh = plugin.store.refresh();
  assert.equal(plugin.store._refreshing, true);
  assert.equal(refreshCalls, 1);

  const { shell } = await mountTestShell(plugin, "command-center");
  assert.equal(refreshCalls, 1, "mount() must not start a competing refresh while gen 1 is active");

  releaseRefresh();
  await firstRefresh;
  assert.equal(plugin.store._refreshing, false);
  plugin.store.refresh = origRefresh;
  shell.destroy();
});
