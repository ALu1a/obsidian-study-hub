import { registerHooks } from "node:module";

const MOCK_STATE_SYMBOL = Symbol.for("study-hub.test.obsidian-mock");
const VIRTUAL_SPECIFIER = "virtual:study-hub-obsidian-mock";

function getState() {
  if (!globalThis[MOCK_STATE_SYMBOL]) {
    globalThis[MOCK_STATE_SYMBOL] = {
      registered: false,
      notices: [],
      onRender: null,
      createElement: null,
      api: null,
    };
  }
  return globalThis[MOCK_STATE_SYMBOL];
}

export function createObsidianMock(options = {}) {
  const getConfig = typeof options === "function" ? options : () => options;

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
    onload() {}
    onunload() {}
    addChild(child) {
      this._children.push(child);
      return child;
    }
  }

  class Plugin extends Component {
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
      el?.addEventListener?.(type, fn);
    }
    registerEvent(ref) {
      this._events.push(ref);
    }
    addRibbonIcon() {}
    addCommand() {}
    addStatusBarItem() {
      const mk = getConfig()?.createElement;
      return typeof mk === "function" ? mk("div") : null;
    }
  }

  class ItemView extends Component {
    constructor(leaf) {
      super();
      this.leaf = leaf;
      this.app = leaf?.app;
      const mk = getConfig()?.createElement;
      if (typeof mk === "function") {
        this.containerEl = mk("div");
        this.containerEl.appendChild(mk("div"));
        this.containerEl.appendChild(mk("div"));
      } else {
        this.containerEl = { children: [null, null] };
      }
    }
    async setState() {}
  }

  class MarkdownRenderChild extends Component {
    constructor(containerEl) {
      super();
      this.containerEl = containerEl;
    }
  }

  class Notice {
    constructor(message, timeout) {
      const msg = String(message);
      this.msg = msg;
      this.message = msg;
      this.timeout = timeout;
      getConfig()?.notices?.push({ message: msg, timeout });
    }
  }

  const MarkdownRenderer = {
    render: async (app, markdown, container, sourcePath, component) => {
      const fn = getConfig()?.onRender;
      if (typeof fn === "function") {
        return await fn(app, markdown, container, sourcePath, component);
      }
    },
  };

  return {
    Component,
    Plugin,
    ItemView,
    MarkdownRenderChild,
    Notice,
    MarkdownRenderer,
  };
}

export function installObsidianMock({ notices = [], onRender = null, createElement = null } = {}) {
  const state = getState();
  state.notices = notices;
  state.onRender = onRender;
  state.createElement = createElement;
  if (!state.api) {
    state.api = createObsidianMock(() => state);
  }

  if (!state.registered) {
    state.registered = true;
    registerHooks({
      resolve(specifier, context, nextResolve) {
        if (specifier === "obsidian") {
          return { url: VIRTUAL_SPECIFIER, shortCircuit: true };
        }
        return nextResolve(specifier, context);
      },
      load(url, context, nextLoad) {
        if (url === VIRTUAL_SPECIFIER) {
          return {
            format: "module",
            shortCircuit: true,
            source: `
              const api = globalThis[Symbol.for("study-hub.test.obsidian-mock")].api;
              export const {
                Component,
                Plugin,
                ItemView,
                MarkdownRenderChild,
                Notice,
                MarkdownRenderer,
              } = api;
            `,
          };
        }
        return nextLoad(url, context);
      },
    });
  }

  return {
    notices: state.notices,
    clearNotices() {
      state.notices.length = 0;
    },
  };
}
