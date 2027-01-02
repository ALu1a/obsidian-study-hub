import assert from "node:assert/strict";

function toDatasetKey(attrName) {
  return attrName
    .slice(5)
    .replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
}

function splitClasses(className) {
  return String(className || "")
    .split(/\s+/)
    .filter(Boolean);
}

function parseButtonAttrs(attrStr) {
  const result = [];
  const re = /([a-zA-Z_:][\w:.-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  let m;
  while ((m = re.exec(attrStr)) !== null) {
    result.push([m[1], m[2] ?? m[3] ?? m[4] ?? ""]);
  }
  return result;
}

function matchCompoundSelector(el, selector) {
  const trimmed = String(selector || "").trim();
  if (!trimmed) return false;
  const parts = trimmed.match(/([.#]?[^.#[\]]+|\[[^\]]+\])/g) || [];
  if (parts.length === 0) return false;
  const classes = splitClasses(el.className);
  for (const part of parts) {
    if (part.startsWith(".")) {
      if (!classes.includes(part.slice(1))) return false;
    } else if (part.startsWith("#")) {
      if (el.id !== part.slice(1)) return false;
    } else if (part.startsWith("[") && part.endsWith("]")) {
      const inner = part.slice(1, -1);
      const eq = inner.indexOf("=");
      if (eq === -1) {
        if (!el.hasAttribute(inner.trim())) return false;
        continue;
      }
      const m = inner.match(/^([^=]+)=["']?([^"']*)["']?$/);
      if (!m) return false;
      const k = m[1].trim();
      const v = m[2];
      const actual = k === "type" ? el.type : el.getAttribute(k);
      if (actual !== v) return false;
    } else {
      if (el.tagName !== part.toUpperCase()) return false;
    }
  }
  return true;
}

function matchesSelector(el, selector) {
  const groups = String(selector || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  for (const group of groups) {
    const tokens = group.split(/\s+/).filter(Boolean);
    if (tokens.length === 1) {
      if (matchCompoundSelector(el, tokens[0])) return true;
      continue;
    }
    if (!matchCompoundSelector(el, tokens[tokens.length - 1])) continue;
    let cur = el.parentNode;
    let idx = tokens.length - 2;
    while (cur && cur.nodeType === 1 && idx >= 0) {
      if (matchCompoundSelector(cur, tokens[idx])) idx--;
      cur = cur.parentNode;
    }
    if (idx < 0) return true;
  }
  return false;
}

export function createMockText(text = "") {
  const node = {
    nodeType: 3,
    textContent: String(text ?? ""),
    parentNode: null,
    get parentElement() {
      return node.parentNode && node.parentNode.nodeType === 1 ? node.parentNode : null;
    },
    get nextSibling() {
      const siblings = node.parentNode?.childNodes || [];
      const idx = siblings.indexOf(node);
      return idx >= 0 ? siblings[idx + 1] || null : null;
    },
    get previousSibling() {
      const siblings = node.parentNode?.childNodes || [];
      const idx = siblings.indexOf(node);
      return idx > 0 ? siblings[idx - 1] : null;
    },
    remove() {
      if (node.parentNode) node.parentNode.removeChild?.(node);
    },
    cloneNode() {
      return createMockText(node.textContent);
    },
    contains() {
      return false;
    },
    isEqualNode(other) {
      return Boolean(other && other.nodeType === 3 && other.textContent === node.textContent);
    },
  };
  return node;
}

export function createMockElement(tagName = "div") {
  const attrs = new Map();
  const listeners = new Map();
  let childNodes = [];
  let parentNode = null;
  let className = "";
  let idVal = "";
  let innerHtml = "";
  let rawText = "";

  const detach = (child) => {
    if (child?.parentNode) {
      child.parentNode.removeChild?.(child);
    }
  };

  const classList = {
    add(...names) {
      const set = new Set(splitClasses(className));
      for (const n of names) {
        if (n) set.add(String(n));
      }
      node.className = [...set].join(" ");
    },
    remove(...names) {
      const drop = new Set(names.map(String));
      node.className = splitClasses(className)
        .filter((n) => !drop.has(n))
        .join(" ");
    },
    contains(name) {
      return splitClasses(className).includes(String(name));
    },
    toggle(name, force) {
      const key = String(name);
      const has = classList.contains(key);
      const next = force === undefined ? !has : Boolean(force);
      if (next) classList.add(key);
      else classList.remove(key);
      return next;
    },
  };

  const node = {
    nodeType: 1,
    tagName: String(tagName || "div").toUpperCase(),
    classList,
    dataset: {},
    style: {},
    validity: { badInput: false },
    type: "",
    title: "",
    value: "",
    placeholder: "",
    href: "",
    target: "",
    rel: "",
    min: "",
    max: "",
    step: "",
    checked: false,
    disabled: false,
    open: false,
    selected: false,
    scrollTop: 0,
    clientWidth: 960,
    offsetLeft: 0,
    offsetWidth: 0,
    isConnected: true,
    offsetParent: {},
    listenerAddCount: 0,

    get className() {
      return className;
    },
    set className(val) {
      className = String(val ?? "");
      if (className) attrs.set("class", className);
      else attrs.delete("class");
    },

    get id() {
      return idVal;
    },
    set id(val) {
      idVal = String(val ?? "");
      if (idVal) attrs.set("id", idVal);
      else attrs.delete("id");
    },

    get parentNode() {
      return parentNode;
    },
    set parentNode(val) {
      parentNode = val || null;
    },

    get parentElement() {
      return parentNode && parentNode.nodeType === 1 ? parentNode : null;
    },
    set parentElement(val) {
      parentNode = val || null;
    },

    get childNodes() {
      return childNodes;
    },
    get children() {
      return childNodes.filter((c) => c.nodeType === 1);
    },

    get firstChild() {
      return childNodes[0] || null;
    },
    get lastChild() {
      return childNodes[childNodes.length - 1] || null;
    },
    get firstElementChild() {
      return childNodes.find((c) => c.nodeType === 1) || null;
    },
    get lastElementChild() {
      for (let i = childNodes.length - 1; i >= 0; i--) {
        if (childNodes[i].nodeType === 1) return childNodes[i];
      }
      return null;
    },
    get nextSibling() {
      if (!parentNode) return null;
      const sibs = parentNode.childNodes || [];
      const idx = sibs.indexOf(node);
      return idx >= 0 ? sibs[idx + 1] || null : null;
    },
    get previousSibling() {
      if (!parentNode) return null;
      const sibs = parentNode.childNodes || [];
      const idx = sibs.indexOf(node);
      return idx > 0 ? sibs[idx - 1] : null;
    },
    get nextElementSibling() {
      if (!parentNode) return null;
      const sibs = parentNode.childNodes || [];
      let idx = sibs.indexOf(node);
      if (idx < 0) return null;
      for (idx += 1; idx < sibs.length; idx++) {
        if (sibs[idx].nodeType === 1) return sibs[idx];
      }
      return null;
    },
    get previousElementSibling() {
      if (!parentNode) return null;
      const sibs = parentNode.childNodes || [];
      for (let idx = sibs.indexOf(node) - 1; idx >= 0; idx--) {
        if (sibs[idx].nodeType === 1) return sibs[idx];
      }
      return null;
    },

    get attributes() {
      return Array.from(attrs, ([name, value]) => ({ name, value }));
    },

    get innerHTML() {
      return innerHtml;
    },
    set innerHTML(val) {
      innerHtml = String(val ?? "");
      for (const c of childNodes) c.parentNode = null;
      childNodes = [];

      const btnRe = /<button\b([^>]*)>([\s\S]*?)<\/button>/g;
      if (btnRe.test(innerHtml)) {
        btnRe.lastIndex = 0;
        rawText = "";
        let lastIdx = 0;
        let m;
        while ((m = btnRe.exec(innerHtml)) !== null) {
          const before = innerHtml.slice(lastIdx, m.index).replace(/<[^>]*>/g, "");
          if (before) node.appendChild(createMockText(before));
          const btn = createMockElement("button");
          for (const [k, v] of parseButtonAttrs(m[1])) {
            btn.setAttribute(k, v);
          }
          btn.textContent = m[2].replace(/<[^>]*>/g, "");
          node.appendChild(btn);
          lastIdx = m.index + m[0].length;
        }
        const after = innerHtml.slice(lastIdx).replace(/<[^>]*>/g, "");
        if (after) node.appendChild(createMockText(after));
      } else {
        rawText = innerHtml.replace(/<[^>]*>/g, "");
      }
    },

    get textContent() {
      if (childNodes.length === 0) return rawText;
      return rawText + childNodes.map((c) => c.textContent).join("");
    },
    set textContent(val) {
      for (const c of childNodes) c.parentNode = null;
      childNodes = [];
      rawText = String(val ?? "");
      innerHtml = "";
    },

    get label() {
      return node.textContent || innerHtml;
    },

    setText(txt) {
      node.textContent = String(txt ?? "");
    },
    empty() {
      for (const c of childNodes) c.parentNode = null;
      childNodes = [];
      innerHtml = "";
      rawText = "";
    },
    addClass(...names) {
      classList.add(...names);
    },
    removeClass(...names) {
      classList.remove(...names);
    },

    setAttribute(name, val) {
      const k = String(name);
      const v = String(val);
      attrs.set(k, v);
      if (k === "class") className = v;
      else if (k === "id") idVal = v;
      else if (k.startsWith("data-")) node.dataset[toDatasetKey(k)] = v;
    },
    getAttribute(name) {
      const k = String(name);
      return attrs.has(k) ? attrs.get(k) : null;
    },
    hasAttribute(name) {
      return attrs.has(String(name));
    },
    removeAttribute(name) {
      const k = String(name);
      attrs.delete(k);
      if (k === "class") className = "";
      else if (k === "id") idVal = "";
      else if (k.startsWith("data-")) delete node.dataset[toDatasetKey(k)];
    },

    appendChild(child) {
      if (!child) return child;
      detach(child);
      child.parentNode = node;
      childNodes.push(child);
      return child;
    },
    insertBefore(child, ref) {
      if (!child) return child;
      if (ref == null) return node.appendChild(child);
      if (child === ref) return child;
      detach(child);
      const idx = childNodes.indexOf(ref);
      child.parentNode = node;
      if (idx === -1) childNodes.push(child);
      else childNodes.splice(idx, 0, child);
      return child;
    },
    replaceChild(nextChild, oldChild) {
      const idx = childNodes.indexOf(oldChild);
      if (idx === -1) return node.appendChild(nextChild);
      detach(nextChild);
      oldChild.parentNode = null;
      nextChild.parentNode = node;
      childNodes[idx] = nextChild;
      return oldChild;
    },
    removeChild(child) {
      const idx = childNodes.indexOf(child);
      if (idx >= 0) {
        childNodes.splice(idx, 1);
        child.parentNode = null;
      }
      return child;
    },
    remove() {
      detach(node);
    },

    contains(target) {
      if (target === node) return true;
      return childNodes.some((c) => c === target || (c.contains && c.contains(target)));
    },
    matches(selector) {
      return matchesSelector(node, selector);
    },
    closest(selector) {
      let cur = node;
      while (cur && cur.nodeType === 1) {
        if (cur.matches(selector)) return cur;
        cur = cur.parentNode;
      }
      return null;
    },
    querySelectorAll(selector) {
      const out = [];
      const walk = (cur) => {
        for (const ch of cur.children) {
          if (ch.matches(selector)) out.push(ch);
          walk(ch);
        }
      };
      walk(node);
      return out;
    },
    querySelector(selector) {
      return node.querySelectorAll(selector)[0] || null;
    },

    findAll(pred, acc = []) {
      if (pred(node)) acc.push(node);
      for (const ch of node.children) {
        ch.findAll(pred, acc);
      }
      return acc;
    },
    find(pred) {
      return node.findAll(pred)[0] || null;
    },
    findButtonByText(text) {
      const found = node.findAll(
        (el) => el.tagName === "BUTTON" && el.label.includes(text)
      );
      assert.equal(found.length, 1, `expected exactly 1 button matching "${text}", got ${found.length}`);
      return found[0];
    },
    findInput() {
      const found = node.findAll((el) => el.tagName === "INPUT");
      assert.equal(found.length, 1, `expected exactly 1 input, got ${found.length}`);
      return found[0];
    },

    isEqualNode(other) {
      if (!other || other.nodeType !== 1 || other.tagName !== node.tagName) return false;
      if (other.className !== node.className) return false;
      const aAttrs = node.attributes.sort((x, y) => x.name.localeCompare(y.name));
      const bAttrs = (other.attributes || []).slice().sort((x, y) => x.name.localeCompare(y.name));
      if (aAttrs.length !== bAttrs.length) return false;
      for (let i = 0; i < aAttrs.length; i++) {
        if (aAttrs[i].name !== bAttrs[i].name || aAttrs[i].value !== bAttrs[i].value) return false;
      }
      const otherChildren = other.childNodes || [];
      if (childNodes.length !== otherChildren.length) return false;
      if (childNodes.length === 0) {
        return node.innerHTML === other.innerHTML && node.textContent === other.textContent;
      }
      for (let i = 0; i < childNodes.length; i++) {
        if (!childNodes[i].isEqualNode(otherChildren[i])) return false;
      }
      return true;
    },

    cloneNode(deep = false) {
      const copy = createMockElement(node.tagName);
      copy.className = node.className;
      copy.id = node.id;
      copy.type = node.type;
      copy.title = node.title;
      copy.value = node.value;
      copy.placeholder = node.placeholder;
      copy.href = node.href;
      copy.target = node.target;
      copy.rel = node.rel;
      copy.min = node.min;
      copy.max = node.max;
      copy.step = node.step;
      copy.checked = node.checked;
      copy.disabled = node.disabled;
      copy.open = node.open;
      copy.selected = node.selected;
      copy.style = { ...node.style };
      copy.dataset = { ...node.dataset };
      for (const [k, v] of attrs) copy.setAttribute(k, v);
      copy.__setRawState(rawText, innerHtml);
      if (deep) {
        for (const ch of childNodes) copy.appendChild(ch.cloneNode(true));
      }
      return copy;
    },
    __setRawState(nextText, nextHtml) {
      rawText = String(nextText ?? "");
      innerHtml = String(nextHtml ?? "");
    },

    addEventListener(type, fn) {
      node.listenerAddCount++;
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      listeners.get(type)?.delete(fn);
    },
    __emit(type, ev) {
      const fns = Array.from(listeners.get(type) || []);
      return fns.map((fn) => fn(ev));
    },
    async dispatch(type, ev = {}) {
      let prevented = false;
      const event = {
        target: node,
        preventDefault() {
          prevented = true;
        },
        ...ev,
      };
      const pending = [];
      let current = node;
      while (current) {
        event.currentTarget = current;
        const results = current.__emit?.(type, event) || [];
        for (const r of results) pending.push(r);
        current = current.parentNode;
      }
      event.currentTarget = null;
      await Promise.all(pending);
      return { prevented };
    },
    async trigger(type, ev = {}) {
      let prevented = false;
      const event = {
        target: node,
        currentTarget: node,
        preventDefault() {
          prevented = true;
        },
        ...ev,
      };
      const pending = node.__emit(type, event);
      // Mirror real browser DOM: currentTarget is cleared after synchronous dispatch
      event.currentTarget = null;
      await Promise.all(pending);
      return { prevented };
    },

    select() {
      node._selected = true;
    },
    setSelectionRange(start, end) {
      node._selRange = [start, end];
    },
    scrollIntoView() {},
  };

  return node;
}

export function createMockDom({ innerWidth = 1280 } = {}) {
  const body = createMockElement("body");
  const windowListeners = new Map();
  const doc = {
    body,
    activeElement: null,
    createElement: (tag) => createMockElement(tag),
    createElementNS: (_ns, tag) => createMockElement(tag),
    createTextNode: (text) => createMockText(text),
    getElementById: (id) => body.querySelector(`#${id}`),
    querySelector: (selector) => body.querySelector(selector),
    querySelectorAll: (selector) => body.querySelectorAll(selector),
    execCommand: () => false,
    addEventListener() {},
    removeEventListener() {},
  };
  const win = {
    innerWidth,
    windowListeners,
    addEventListener(type, fn) {
      if (!windowListeners.has(type)) windowListeners.set(type, new Set());
      windowListeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      windowListeners.get(type)?.delete(fn);
    },
  };
  return { document: doc, window: win, doc, win, body, windowListeners };
}

export function installMockDom(options = {}) {
  const prevDocument = globalThis.document;
  const prevWindow = globalThis.window;
  const dom = createMockDom(options);
  globalThis.document = dom.document;
  globalThis.window = dom.window;
  const restore = () => {
    if (prevDocument === undefined) delete globalThis.document;
    else globalThis.document = prevDocument;
    if (prevWindow === undefined) delete globalThis.window;
    else globalThis.window = prevWindow;
  };
  return { ...dom, restore };
}

export function withMockDom(fn, options = {}) {
  const installed = installMockDom(options);
  return Promise.resolve()
    .then(() => fn(installed))
    .finally(() => installed.restore());
}

export function collectMarkup(node) {
  let out = `${node.innerHTML || ""}${node.textContent || ""}`;
  for (const ch of node.children || []) {
    out += `\n${collectMarkup(ch)}`;
  }
  return out;
}

export function flushMacrotask() {
  return new Promise((resolve) => setTimeout(resolve, 0));
}
