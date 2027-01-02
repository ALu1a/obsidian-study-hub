import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const DIST_DIR = path.join(ROOT, "dist");

let distBuilt = false;

function ensureDistBuilt() {
  if (distBuilt) return;
  // Run build in isolated env so STUDY_HUB_DEPLOY_DIR never writes outside dist/ during tests
  execFileSync(process.execPath, [path.join(ROOT, "build.mjs")], {
    cwd: ROOT,
    env: { ...process.env, STUDY_HUB_DEPLOY_DIR: "" },
    stdio: "pipe",
  });
  distBuilt = true;
}

function listFilesRecursive(dir, ext = null) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const abs = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...listFilesRecursive(abs, ext));
    } else if (!ext || entry.name.endsWith(ext)) {
      out.push(abs);
    }
  }
  return out;
}

function stripCssCommentsAndStrings(css) {
  return css
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/"(?:\\.|[^"\\])*"/g, '""')
    .replace(/'(?:\\.|[^'\\])*'/g, "''");
}

test("build.mjs produces valid dist artifacts and dist/main.js loads cleanly with mocked obsidian module", () => {
  ensureDistBuilt();

  const distMainPath = path.join(DIST_DIR, "main.js");
  const distManifestPath = path.join(DIST_DIR, "manifest.json");
  const distCssPath = path.join(DIST_DIR, "styles.css");

  assert.ok(fs.existsSync(distMainPath), "dist/main.js must exist");
  assert.ok(fs.existsSync(distManifestPath), "dist/manifest.json must exist");
  assert.ok(fs.existsSync(distCssPath), "dist/styles.css must exist");

  assert.equal(
    fs.readFileSync(distManifestPath, "utf8"),
    fs.readFileSync(path.join(ROOT, "manifest.json"), "utf8"),
    "dist/manifest.json must match root manifest.json"
  );
  assert.equal(
    fs.readFileSync(distCssPath, "utf8"),
    fs.readFileSync(path.join(ROOT, "styles.css"), "utf8"),
    "dist/styles.css must match root styles.css"
  );

  const bundleCode = fs.readFileSync(distMainPath, "utf8");

  const sourceBytes = listFilesRecursive(path.join(ROOT, "src"), ".js")
    .reduce((sum, file) => sum + fs.statSync(file).size, 0);
  assert.ok(
    Buffer.byteLength(bundleCode, "utf8") < sourceBytes,
    "dist/main.js must be smaller than the concatenated src files after compaction"
  );

  // Ensure no untransformed top-level ES import/export leaked into the CJS bundle
  assert.doesNotMatch(
    bundleCode,
    /^\s*import\s+[\s\S]*?\s+from\s+["'][^"']+["']/m,
    "dist/main.js must not contain untransformed ES import statements"
  );
  assert.doesNotMatch(
    bundleCode,
    /^\s*export\s+(default\s+)?(async\s+)?(function|class|const|let|var)\s+/m,
    "dist/main.js must not contain untransformed ES export statements"
  );

  // Execute bundled CommonJS module in an isolated VM with a minimal Obsidian mock
  class MockPlugin {
    constructor(app, manifest) {
      this.app = app;
      this.manifest = manifest;
    }
  }
  class MockItemView {}
  class MockMarkdownRenderChild {}
  class MockComponent {}
  class MockNotice {}

  const mockObsidian = {
    Plugin: MockPlugin,
    ItemView: MockItemView,
    MarkdownRenderChild: MockMarkdownRenderChild,
    MarkdownRenderer: { render: async () => {} },
    Notice: MockNotice,
    Component: MockComponent,
  };

  const sandboxModule = { exports: {} };
  const context = vm.createContext({
    require: (id) => {
      if (id === "obsidian") return mockObsidian;
      throw new Error(`Unexpected runtime require in bundle: ${id}`);
    },
    module: sandboxModule,
    exports: sandboxModule.exports,
    console,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
  });

  vm.runInContext(bundleCode, context, { filename: "dist/main.js" });

  const PluginClass = sandboxModule.exports;
  assert.equal(typeof PluginClass, "function", "dist/main.js must export default plugin class");
  assert.equal(PluginClass.prototype instanceof MockPlugin, true, "exported class must extend obsidian.Plugin");
  assert.equal(typeof PluginClass.prototype.onload, "function");
  assert.equal(typeof PluginClass.prototype.onunload, "function");
  assert.equal(typeof PluginClass.prototype.openHubTab, "function");
  assert.equal(typeof PluginClass.prototype.toggleClozeMode, "function");
});

test("manifest.json and package.json metadata are valid and versions match", () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, "manifest.json"), "utf8"));
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8"));

  for (const field of ["id", "name", "version", "minAppVersion", "description", "author"]) {
    assert.equal(typeof manifest[field], "string", `manifest.${field} must be a string`);
    assert.ok(manifest[field].trim().length > 0, `manifest.${field} must be non-empty`);
  }
  assert.equal(typeof manifest.isDesktopOnly, "boolean");
  assert.equal(manifest.isDesktopOnly, false, "plugin targets both desktop and mobile");
  assert.match(manifest.version, /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/, "manifest.version must be SemVer");
  assert.equal(manifest.version, pkg.version, "manifest.json and package.json versions must stay in sync");
});

test("styles.css and CSS snippets have balanced braces", () => {
  const cssFiles = [
    path.join(ROOT, "styles.css"),
    ...listFilesRecursive(path.join(ROOT, "snippets"), ".css"),
  ];
  assert.ok(cssFiles.length >= 2, "expected styles.css and snippet css files");

  for (const file of cssFiles) {
    const raw = fs.readFileSync(file, "utf8");
    assert.ok(raw.trim().length > 0, `${path.relative(ROOT, file)} must not be empty`);
    const cleaned = stripCssCommentsAndStrings(raw);
    let depth = 0;
    for (const ch of cleaned) {
      if (ch === "{") depth++;
      else if (ch === "}") depth--;
      assert.ok(depth >= 0, `unexpected closing brace in ${path.relative(ROOT, file)}`);
    }
    assert.equal(depth, 0, `unclosed brace(s) in ${path.relative(ROOT, file)}`);
  }
});

test("src/ remains mobile-compatible (no Node built-ins) and repo has no hardcoded local drive paths", () => {
  const srcFiles = listFilesRecursive(path.join(ROOT, "src"), ".js");
  assert.ok(srcFiles.length >= 5);

  const nodeImportPattern = /(?:from\s+["']node:|require\(\s*["'](?:node:)?(?:fs|path|child_process|os|crypto)["']\s*\))/;
  const localDrivePathPattern = /(?:[A-Z]:\\\\|\/Users\/[^/\s]+|C:\/Users\/)/i;

  for (const file of srcFiles) {
    const rel = path.relative(ROOT, file);
    const content = fs.readFileSync(file, "utf8");
    assert.doesNotMatch(content, nodeImportPattern, `${rel} must not import Node built-ins (breaks Obsidian mobile)`);
    assert.doesNotMatch(content, localDrivePathPattern, `${rel} must not contain hardcoded local paths`);
  }

  const buildContent = fs.readFileSync(path.join(ROOT, "build.mjs"), "utf8");
  assert.doesNotMatch(buildContent, localDrivePathPattern, "build.mjs must not hardcode local drive paths");
});

function createBundleText(text) {
  const node = {
    nodeType: 3,
    textContent: String(text ?? ""),
    parentNode: null,
    remove() {
      if (node.parentNode) node.parentNode.removeChild?.(node);
    },
    cloneNode() {
      return createBundleText(node.textContent);
    },
    contains() {
      return false;
    },
  };
  return node;
}

function createBundleElement(tag = "div") {
  let children = [];
  let parent = null;
  const listeners = new Map();
  const attrs = new Map();
  const node = {
    nodeType: 1,
    tagName: String(tag).toUpperCase(),
    className: "",
    innerHTML: "",
    textContent: "",
    type: "",
    title: "",
    value: "",
    checked: false,
    disabled: false,
    open: false,
    selected: false,
    style: {},
    get children() {
      return children;
    },
    get childNodes() {
      return children;
    },
    get parentNode() {
      return parent;
    },
    set parentNode(value) {
      parent = value;
    },
    get parentElement() {
      return parent && parent.nodeType === 1 ? parent : null;
    },
    set parentElement(value) {
      parent = value;
    },
    get firstChild() {
      return children[0] || null;
    },
    get lastChild() {
      return children[children.length - 1] || null;
    },
    get firstElementChild() {
      return children.find((child) => child.nodeType === 1) || null;
    },
    get lastElementChild() {
      for (let index = children.length - 1; index >= 0; index--) {
        if (children[index].nodeType === 1) return children[index];
      }
      return null;
    },
    get nextSibling() {
      if (!parent) return null;
      const index = parent.children.indexOf(node);
      return index >= 0 ? parent.children[index + 1] || null : null;
    },
    get previousSibling() {
      if (!parent) return null;
      const index = parent.children.indexOf(node);
      return index > 0 ? parent.children[index - 1] : null;
    },
    get nextElementSibling() {
      if (!parent) return null;
      const siblings = parent.children;
      for (let index = siblings.indexOf(node) + 1; index > 0 && index < siblings.length; index++) {
        if (siblings[index].nodeType === 1) return siblings[index];
      }
      return null;
    },
    get previousElementSibling() {
      if (!parent) return null;
      const siblings = parent.children;
      for (let index = siblings.indexOf(node) - 1; index >= 0; index--) {
        if (siblings[index].nodeType === 1) return siblings[index];
      }
      return null;
    },
    scrollTop: 0,
    clientWidth: 960,
    offsetLeft: 0,
    offsetWidth: 0,
    isConnected: true,
    offsetParent: {},
    dataset: {},
    empty() {
      for (const child of children) child.parentNode = null;
      children = [];
      node.innerHTML = "";
      node.textContent = "";
    },
    addClass(...names) {
      node.classList.add(...names);
    },
    removeClass(...names) {
      node.classList.remove(...names);
    },
    setText(text) {
      node.textContent = String(text ?? "");
    },
    setAttribute(key, value) {
      attrs.set(key, String(value));
    },
    getAttribute(key) {
      return attrs.has(key) ? attrs.get(key) : null;
    },
    hasAttribute(key) {
      return attrs.has(key);
    },
    removeAttribute(key) {
      attrs.delete(key);
    },
    appendChild(child) {
      if (!child) return child;
      if (child.parentNode) child.parentNode.removeChild?.(child);
      child.parentNode = node;
      children.push(child);
      return child;
    },
    insertBefore(child, ref) {
      if (!child) return child;
      if (ref == null) return node.appendChild(child);
      if (child === ref) return child;
      if (child.parentNode) child.parentNode.removeChild?.(child);
      const refIndex = children.indexOf(ref);
      child.parentNode = node;
      children.splice(refIndex === -1 ? children.length : refIndex, 0, child);
      return child;
    },
    removeChild(child) {
      const index = children.indexOf(child);
      if (index !== -1) {
        children.splice(index, 1);
        child.parentNode = null;
      }
      return child;
    },
    replaceChild(nextChild, oldChild) {
      const index = children.indexOf(oldChild);
      if (index === -1) return oldChild;
      if (nextChild.parentNode) nextChild.parentNode.removeChild?.(nextChild);
      nextChild.parentNode = node;
      oldChild.parentNode = null;
      children[index] = nextChild;
      return oldChild;
    },
    remove() {
      if (parent?.removeChild) parent.removeChild(node);
    },
    contains(target) {
      if (target === node) return true;
      return children.some((child) => child === target || (child.contains && child.contains(target)));
    },
    closest() {
      return null;
    },
    matches() {
      return false;
    },
    querySelector(selector) {
      return node.querySelectorAll(selector)[0] || null;
    },
    querySelectorAll(selector) {
      const out = [];
      const wantClass = selector.startsWith(".") ? selector.slice(1) : null;
      const wantTag = wantClass ? null : selector.toUpperCase();
      const walk = (cur) => {
        for (const child of cur.children || []) {
          if (wantClass ? child.classList?.contains(wantClass) : child.tagName === wantTag) out.push(child);
          walk(child);
        }
      };
      walk(node);
      if (!out.length && wantTag === "BUTTON" && /<button[\s>]/.test(node.innerHTML || "")) {
        if (!node._innerButton) node._innerButton = createBundleElement("button");
        out.push(node._innerButton);
      }
      return out;
    },
    cloneNode(deep = false) {
      const copy = createBundleElement(tag);
      copy.className = node.className;
      copy.innerHTML = node.innerHTML;
      copy.textContent = node.textContent;
      copy.type = node.type;
      copy.title = node.title;
      copy.value = node.value;
      copy.placeholder = node.placeholder;
      copy.checked = node.checked;
      copy.disabled = node.disabled;
      copy.open = node.open;
      copy.selected = node.selected;
      copy.style = { ...node.style };
      copy.dataset = { ...node.dataset };
      for (const [key, value] of attrs) copy.setAttribute(key, value);
      if (deep) {
        for (const child of children) copy.appendChild(child.cloneNode(true));
      }
      return copy;
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      listeners.get(type)?.delete(fn);
    },
    scrollIntoView() {},
  };
  node.classList = {
    _set: () => new Set(String(node.className || "").split(/\s+/).filter(Boolean)),
    contains(cls) {
      return this._set().has(cls);
    },
    add(...names) {
      const set = this._set();
      for (const name of names) if (name) set.add(name);
      node.className = [...set].join(" ");
    },
    remove(...names) {
      const set = this._set();
      for (const name of names) set.delete(name);
      node.className = [...set].join(" ");
    },
    toggle(cls, force) {
      const set = this._set();
      const on = force === undefined ? !set.has(cls) : Boolean(force);
      if (on) set.add(cls);
      else set.delete(cls);
      node.className = [...set].join(" ");
      return on;
    },
  };
  return node;
}

function createBundleDom() {
  const document = {
    body: createBundleElement("body"),
    activeElement: null,
    createElement: (tag) => createBundleElement(tag),
    createElementNS: (_namespace, tag) => createBundleElement(tag),
    createTextNode: (text) => createBundleText(text),
    querySelectorAll: () => [],
    execCommand: () => false,
    addEventListener() {},
    removeEventListener() {},
  };
  const window = {
    innerWidth: 1280,
    addEventListener() {},
    removeEventListener() {},
  };
  return { document, window };
}

function createBundleObsidian(dom, notices) {
  class Component {
    constructor() {
      this._children = [];
      this._loaded = false;
    }
    load() {
      this._loaded = true;
    }
    unload() {
      this._loaded = false;
    }
    addChild(child) {
      this._children.push(child);
      return child;
    }
  }
  class PluginMock extends Component {
    constructor(app, manifest) {
      super();
      this.app = app;
      this.manifest = manifest;
      this._registeredViews = new Map();
      this._codeBlockProcessors = new Map();
      this._events = [];
      this._domEvents = [];
    }
    async loadData() {
      return null;
    }
    async saveData() {}
    registerView(type, creator) {
      this._registeredViews.set(type, creator);
    }
    registerMarkdownCodeBlockProcessor(lang, handler) {
      this._codeBlockProcessors.set(lang, handler);
    }
    registerDomEvent(el, type, fn) {
      this._domEvents.push({ el, type, fn });
      el.addEventListener?.(type, fn);
    }
    registerEvent(ref) {
      this._events.push(ref);
    }
    addRibbonIcon() {}
    addCommand() {}
    addStatusBarItem() {
      return dom.document.createElement("div");
    }
  }
  class ItemViewMock extends Component {
    constructor(leaf) {
      super();
      this.leaf = leaf;
      this.app = leaf?.app;
      this.containerEl = dom.document.createElement("div");
      this.containerEl.appendChild(dom.document.createElement("div"));
      this.containerEl.appendChild(dom.document.createElement("div"));
    }
    async setState() {}
  }
  class MarkdownRenderChildMock extends Component {
    constructor(containerEl) {
      super();
      this.containerEl = containerEl;
    }
  }
  class NoticeMock {
    constructor(message, timeout) {
      notices.push({ message: String(message), timeout });
    }
  }
  return {
    Plugin: PluginMock,
    ItemView: ItemViewMock,
    MarkdownRenderChild: MarkdownRenderChildMock,
    Component,
    Notice: NoticeMock,
    MarkdownRenderer: {
      render: async (_app, markdown, targetEl) => {
        const el = dom.document.createElement("div");
        el.textContent = String(markdown ?? "");
        targetEl.appendChild(el);
      },
    },
  };
}

function createBundleApp() {
  return {
    workspace: {
      on: () => ({}),
      onLayoutReady() {},
      iterateAllLeaves() {},
      getLeavesOfType: () => [],
      getLeaf() {
        throw new Error("getLeaf not configured");
      },
      revealLeaf: async () => {},
    },
    vault: {
      on: () => ({}),
      adapter: {
        exists: async () => false,
        read: async () => "",
        write: async () => {},
        mkdir: async () => {},
      },
      getAbstractFileByPath: () => null,
      getMarkdownFiles: () => [],
    },
    metadataCache: {
      on: () => ({}),
      getFileCache: () => null,
    },
  };
}

function createBundleState() {
  const homework = (overrides) => ({
    id: "hw-1",
    lineIndex: 2,
    section: "todo",
    rawLine: "",
    completed: false,
    course: "高数",
    title: "实验一",
    linkPath: null,
    note: "",
    due: "2027-01-12",
    doneDate: null,
    badges: [],
    misplaced: false,
    ...overrides,
  });
  const opportunity = (overrides) => ({
    id: "opp-1",
    name: "测试竞赛",
    org: "测试主办方",
    direction: "竞赛奖项",
    status: "inbox",
    value: "价值 1 项",
    deliverable: "交付物",
    aliases: [],
    next_deadline: "2027-02-01",
    deadlines: [{ label: "报名", date: "2027-02-01", required: true }],
    weekly_hours: [2, 4],
    entry_url: "https://example.org/opp/1",
    user: { note: "备注", status_updated_at: "2027-01-01T10:00:00+08:00" },
    ...overrides,
  });
  return {
    loaded: true,
    today: "2027-01-10",
    courses: [{
      course: "高数",
      displayName: "高等数学",
      archivePath: "复习/高数/00_课程档案.md",
      examDate: "2027-01-15",
      examTime: "",
      examRoom: "",
      examType: "闭卷",
      textbookPath: null,
      summaryPath: null,
      questionBankPath: "复习/高数/questions/高数_刷题总汇.md",
      mockExamPath: null,
      qStats: { total: 2, must: 1, mastered: 0, fuzzy: 1, wrong: 1 },
      pendingHwCount: 1,
      examPassed: false,
      canArchive: false,
    }],
    studyProgress: {
      schema_version: 1,
      questions: { "q-1": { state: "wrong", attempts: 1 } },
      mockRuns: [],
    },
    homeworks: {
      todo: [homework()],
      done: [homework({
        id: "hw-2",
        lineIndex: 6,
        section: "done",
        completed: true,
        title: "已完成作业",
        due: null,
        doneDate: "2027-01-05",
      })],
    },
    opportunities: [
      opportunity(),
      opportunity({
        id: "opp-2",
        name: "在研项目",
        status: "active",
        user: { note: "", status_updated_at: "2027-01-02T10:00:00+08:00", custom_weekly_hours: 3 },
      }),
    ],
    kaoyanState: {
      schema_version: 2,
      enabled: true,
      title: "28 考研 · 测试",
      subtitle: "W01",
      target_exam_date: "2027-12-25",
      target_exam_label: "28 考研初试",
      wip_limit: 2,
      links: {
        index: "考研/00-考研索引.md",
        school: "考研/planning/01_择校与考纲档案.md",
        roadmap: "考研/planning/02_阶段规划与复盘.md",
      },
      schedule_notes: [{ id: "sn-1", title: "阶段节点", start: "2027-01-08", end: "2027-01-12", note: "节点说明" }],
      current_week: {
        week_id: "W01",
        week_num: 1,
        label: "W01 · 强化",
        start: "2027-01-06",
        end: "2027-01-12",
        mode: "full",
        exam_path: "考研/weekly/W01_Exam.md",
        report_path: "考研/weekly/W01_Report.md",
        paper_marks: "第 1 题",
        checklist: [{ id: "t-1", subject: "数学", text: "本周任务：高数第一章", done: false }],
      },
      weeks_history: [],
      syllabus: [{
        id: "CH-01",
        subject: "数学",
        title: "第 1 章 函数与极限",
        points: [{
          id: "P-01",
          name: "极限计算",
          status: "yellow",
          leitner_box: 2,
          next_due_week: 2,
          last_tested_week: 1,
          last_error: "易错",
          paper_ref: "",
        }],
      }],
      updated_at: null,
    },
  };
}

function collectBundleMarkup(node) {
  let out = `${node.innerHTML || ""}${node.textContent || ""}`;
  for (const child of node.children || []) out += `\n${collectBundleMarkup(child)}`;
  return out;
}

test("dist/main.js renders all six tabs and starts the quiz runner with minimal DOM and obsidian mocks", async (t) => {
  ensureDistBuilt();
  const bundleCode = fs.readFileSync(path.join(DIST_DIR, "main.js"), "utf8");
  const dom = createBundleDom();
  const notices = [];
  const obsidian = createBundleObsidian(dom, notices);
  const sandboxModule = { exports: {} };
  const context = vm.createContext({
    require: (id) => {
      if (id === "obsidian") return obsidian;
      throw new Error(`Unexpected runtime require in bundle: ${id}`);
    },
    module: sandboxModule,
    exports: sandboxModule.exports,
    console,
    setTimeout,
    clearTimeout,
    setInterval: () => 0,
    clearInterval: () => {},
    document: dom.document,
    window: dom.window,
  });
  vm.runInContext(bundleCode, context, { filename: "dist/main.js" });

  const PluginClass = sandboxModule.exports;
  const app = createBundleApp();
  const plugin = new PluginClass(app, { id: "study-hub", version: "1.2.0" });
  await plugin.onload();
  Object.assign(plugin.store.state, createBundleState());
  plugin.store.getQuestionsForCourse = async () => [
    { id: "q-1", section: "第一章", number: "1", priority: "must", stem: "题干 1：极限的定义", answer: "答案 1：epsilon-delta" },
    { id: "q-2", section: "第一章", number: "2", priority: "normal", stem: "题干 2", answer: "答案 2" },
  ];

  const view = plugin._registeredViews.get("study-hub-view")({ app });
  dom.document.body.appendChild(view.containerEl);
  await view.onOpen();
  t.after(async () => {
    try {
      await view.onClose();
    } catch (_) {}
    try {
      view.containerEl.remove();
    } catch (_) {}
    try {
      plugin.onunload();
    } catch (_) {}
  });

  const shell = view.shell;
  const tabLabels = ["总指挥台", "28 考研", "期末复习", "作业实验", "机会库", "画像"];
  const expectations = {
    "command-center": ["实验一", "测试竞赛"],
    kaoyan: ["W01", "本周任务：高数第一章", "极限计算"],
    review: ["高等数学", "刷题"],
    homework: ["待完成清单", "实验一"],
    explorer: ["测试竞赛", "待分诊"],
    profile: ["战略画像", "每周总工时硬上限"],
  };
  for (const [tab, needles] of Object.entries(expectations)) {
    shell.switchTab(tab);
    shell.render();
    const markup = collectBundleMarkup(view.containerEl);
    for (const label of tabLabels) {
      assert.ok(markup.includes(label), `tab label ${label} should remain visible on ${tab}`);
    }
    for (const needle of needles) {
      assert.ok(markup.includes(needle), `${tab} should render ${needle}`);
    }
  }

  await shell.startQuiz("高数", "all");
  assert.equal(shell.activeTab, "review");
  assert.equal(shell.uiState.quiz.active, true);
  shell.uiState.quiz.revealed = true;
  shell.render();
  const quizMarkup = collectBundleMarkup(view.containerEl);
  for (const needle of ["题干 1：极限的定义", "参考答案与得分点", "答案 1：epsilon-delta"]) {
    assert.ok(quizMarkup.includes(needle), `quiz runner should render ${needle}`);
  }
  assert.deepEqual(notices, []);
});
