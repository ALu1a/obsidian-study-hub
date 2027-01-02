// 零依赖局部增量 DOM 差分引擎、事件保活代理与原生微交互工具（FLIP / Tab 指示器 / View Transitions）

export function prefersReducedMotion() {
  try {
    return Boolean(
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
    );
  } catch (_) {
    return false;
  }
}

export function setKey(node, key) {
  if (!node || key == null) return node;
  const k = String(key);
  if (typeof node.setAttribute === "function") {
    node.setAttribute("data-key", k);
  }
  if (node.dataset) {
    node.dataset.key = k;
  }
  return node;
}

function getKey(node) {
  if (!node) return "";
  if (node.dataset && node.dataset.key) return node.dataset.key;
  if (typeof node.getAttribute === "function") return node.getAttribute("data-key") || "";
  return "";
}

let _scratchDepth = 0;

/**
 * 暂存构建上下文：在 scratch DOM 构建期间仅记录 __shEv 回调而不注册原生 addEventListener，
 * 避免对随后丢弃的临时节点产生无谓的监听器绑定与销毁开销；节点真正插入实时 DOM 时再补绑。
 */
export function withScratch(fn) {
  _scratchDepth++;
  try {
    return fn();
  } finally {
    _scratchDepth--;
  }
}

function isSvgTag(el) {
  const tag = el.tagName;
  return tag === "SVG" || tag === "svg";
}

function bindHandler(node, type) {
  if (!node.__shEvBound) node.__shEvBound = Object.create(null);
  if (!node.__shEvBound[type] && typeof node.addEventListener === "function") {
    node.__shEvBound[type] = true;
    node.addEventListener(type, (ev) => {
      const fn = node.__shEv?.[type];
      if (typeof fn === "function") return fn.call(node, ev);
    });
  }
}

function bindHandlersTree(el) {
  if (!el || el.nodeType !== 1) return;
  if (el.__shHasEv && el.__shEv) {
    const ev = el.__shEv;
    for (const type in ev) {
      bindHandler(el, type);
    }
  }
  if (isSvgTag(el)) return;
  const ch = el.children;
  if (!ch || ch.length === 0) return;
  for (let i = 0; i < ch.length; i++) {
    bindHandlersTree(ch[i]);
  }
}

/**
 * 托管事件绑定：在节点复用（morph）时仅替换 __shEv 回调引用，避免旧闭包残留与重复监听
 * 在 withScratch 上下文内延迟原生 addEventListener 绑定，上下文外保持即时绑定以兼容单测 FakeDOM
 */
export function on(node, type, handler) {
  if (!node || !type || typeof handler !== "function") return node;
  if (!node.__shEv) node.__shEv = Object.create(null);
  node.__shEv[type] = handler;
  node.__shHasEv = true;
  if (_scratchDepth === 0) {
    bindHandler(node, type);
  }
  return node;
}

function syncHandlers(fromEl, toEl) {
  const nextEv = toEl.__shEv;
  const prevEv = fromEl.__shEv;
  if (!nextEv && !prevEv) return;
  if (nextEv) {
    if (!fromEl.__shEv) fromEl.__shEv = Object.create(null);
    const curEv = fromEl.__shEv;
    fromEl.__shHasEv = true;
    for (const type in nextEv) {
      curEv[type] = nextEv[type];
      bindHandler(fromEl, type);
    }
    if (prevEv) {
      for (const oldType in curEv) {
        if (!(oldType in nextEv)) delete curEv[oldType];
      }
    }
  } else {
    for (const oldType in prevEv) {
      delete prevEv[oldType];
    }
    fromEl.__shEv = null;
    fromEl.__shHasEv = false;
  }
}

function syncHandlersTree(fromEl, toEl) {
  syncHandlers(fromEl, toEl);
  if (isSvgTag(fromEl)) return;
  const fCh = fromEl.children;
  const tCh = toEl.children;
  if (!fCh || !tCh || fCh.length !== tCh.length) return;
  for (let i = 0; i < fCh.length; i++) {
    syncHandlersTree(fCh[i], tCh[i]);
  }
}

const NON_TEXT_INPUT_TYPES = new Set([
  "checkbox",
  "radio",
  "button",
  "submit",
  "reset",
  "file",
  "range",
  "color",
  "image",
]);

function isFocusedEditable(el) {
  if (typeof document === "undefined" || !document.activeElement) return false;
  if (el !== document.activeElement) return false;
  const tag = String(el.tagName || "").toUpperCase();
  if (tag === "TEXTAREA" || tag === "SELECT") return true;
  if (tag === "INPUT") {
    const t = String(el.type || "text").toLowerCase();
    return !NON_TEXT_INPUT_TYPES.has(t);
  }
  return false;
}

function syncLiveProps(fromEl, toEl, focusedEditable) {
  const tag = String(fromEl.tagName || "").toUpperCase();
  if (tag === "INPUT") {
    if (!focusedEditable) {
      if (fromEl.type === "checkbox" || fromEl.type === "radio") {
        if (fromEl.checked !== toEl.checked) fromEl.checked = toEl.checked;
      } else if (fromEl.value !== toEl.value) {
        fromEl.value = toEl.value;
      }
    }
    if (fromEl.disabled !== toEl.disabled) fromEl.disabled = toEl.disabled;
  } else if (tag === "TEXTAREA") {
    if (!focusedEditable && fromEl.value !== toEl.value) {
      fromEl.value = toEl.value;
    }
    if (fromEl.disabled !== toEl.disabled) fromEl.disabled = toEl.disabled;
  } else if (tag === "SELECT") {
    if (!focusedEditable && fromEl.value !== toEl.value) {
      fromEl.value = toEl.value;
    }
    if (fromEl.disabled !== toEl.disabled) fromEl.disabled = toEl.disabled;
  } else if (tag === "BUTTON") {
    if (fromEl.disabled !== toEl.disabled) fromEl.disabled = toEl.disabled;
  } else if (tag === "DETAILS") {
    if (typeof toEl.open === "boolean" && fromEl.open !== toEl.open) {
      fromEl.open = toEl.open;
    }
  }
}

/**
 * 轻量真实 DOM 增量差分（保留节点身份、焦点/IME 组合态与 CSS transition）
 */
export function patchChildren(parentEl, nextNodes) {
  if (!parentEl) return;
  const nextList = Array.from(nextNodes || []);

  // 轻量测试桩无 insertBefore 时降级为整批替换
  if (typeof parentEl.insertBefore !== "function") {
    if (typeof parentEl.empty === "function") parentEl.empty();
    for (let i = 0; i < nextList.length; i++) {
      const n = nextList[i];
      bindHandlersTree(n);
      parentEl.appendChild(n);
    }
    return;
  }

  const existingChildren = parentEl.children;
  const existingLen = existingChildren ? existingChildren.length : 0;
  let existingByKey = null;
  let unkeyedPool = null;
  if (existingLen > 0) {
    for (let i = 0; i < existingLen; i++) {
      const ch = existingChildren[i];
      const k = getKey(ch);
      if (k) {
        if (!existingByKey) existingByKey = new Map();
        existingByKey.set(k, ch);
      } else {
        if (!unkeyedPool) unkeyedPool = [];
        unkeyedPool.push(ch);
      }
    }
  }

  let unkeyedIdx = 0;
  let cursor = parentEl.firstElementChild || null;

  for (let i = 0; i < nextList.length; i++) {
    const nextEl = nextList[i];
    const key = getKey(nextEl);
    let match = null;
    if (key) {
      if (existingByKey) {
        match = existingByKey.get(key) || null;
        if (match) existingByKey.delete(key);
      }
    } else if (unkeyedPool) {
      while (unkeyedIdx < unkeyedPool.length) {
        const cand = unkeyedPool[unkeyedIdx++];
        if (!getKey(cand) && cand.tagName === nextEl.tagName) {
          match = cand;
          break;
        }
      }
    }

    if (match && match.tagName === nextEl.tagName) {
      if (match !== cursor) {
        parentEl.insertBefore(match, cursor);
      }
      morphElement(match, nextEl);
      cursor = match.nextElementSibling;
    } else {
      bindHandlersTree(nextEl);
      parentEl.insertBefore(nextEl, cursor);
    }
  }

  // 移除未复用的残留旧节点（loop 不变量：cursor 及其后所有兄弟节点均未复用）
  while (cursor) {
    const next = cursor.nextElementSibling;
    cursor.remove();
    cursor = next;
  }
}

export function morphElement(fromEl, toEl) {
  if (!fromEl || !toEl || fromEl === toEl) return;

  const focused = isFocusedEditable(fromEl);

  // 未变化的整棵子树：同步最新事件回调后直接短路，零 DOM 改写且保留一切 transition
  if (!focused && typeof fromEl.isEqualNode === "function" && fromEl.isEqualNode(toEl)) {
    syncHandlersTree(fromEl, toEl);
    syncLiveProps(fromEl, toEl, false);
    return;
  }

  syncHandlers(fromEl, toEl);

  if (focused) {
    // 保护正在输入的焦点、IME 组合态与光标选区：仅同步非 value/disabled 类状态（如 class）
    if (fromEl.className !== toEl.className) fromEl.className = toEl.className;
    return;
  }

  // 同步属性（避免对未变更属性写入与数组分配；反向删除兼容 live NamedNodeMap）
  const toAttrs = toEl.attributes;
  const toLen = toAttrs ? toAttrs.length : 0;
  for (let i = 0; i < toLen; i++) {
    const attr = toAttrs[i];
    if (fromEl.getAttribute(attr.name) !== attr.value) {
      fromEl.setAttribute(attr.name, attr.value);
    }
  }
  const fromAttrs = fromEl.attributes;
  if (fromAttrs && fromAttrs.length > 0) {
    for (let i = fromAttrs.length - 1; i >= 0; i--) {
      const name = fromAttrs[i].name;
      if (!toEl.hasAttribute(name)) {
        fromEl.removeAttribute(name);
      }
    }
  }

  // 同步子节点（区分纯文本叶子节点、混合节点与元素子树）
  const fromElKids = fromEl.children ? fromEl.children.length : 0;
  const toElKids = toEl.children ? toEl.children.length : 0;

  if (fromElKids === 0 && toElKids === 0) {
    if (fromEl.textContent !== toEl.textContent) {
      fromEl.textContent = toEl.textContent;
    }
  } else if (hasNonEmptyTextNodes(fromEl) || hasNonEmptyTextNodes(toEl)) {
    patchChildNodes(fromEl, toEl.childNodes);
  } else {
    patchChildren(fromEl, toEl.children);
  }

  syncLiveProps(fromEl, toEl, false);
}

function hasNonEmptyTextNodes(el) {
  const cn = el.childNodes;
  if (!cn || cn.length === 0) return false;
  for (let i = 0; i < cn.length; i++) {
    const n = cn[i];
    if (n.nodeType === 3 && n.textContent && n.textContent.trim().length > 0) return true;
  }
  return false;
}

function patchChildNodes(parentEl, nextNodes) {
  const nextList = Array.from(nextNodes || []);
  const curLen = parentEl.childNodes ? parentEl.childNodes.length : 0;
  const max = Math.max(curLen, nextList.length);
  for (let i = 0; i < max; i++) {
    const cur = parentEl.childNodes[i];
    const next = nextList[i];
    if (!next) {
      while (parentEl.childNodes.length > nextList.length) {
        parentEl.lastChild?.remove();
      }
      break;
    }
    if (!cur) {
      if (next.nodeType === 1) bindHandlersTree(next);
      parentEl.appendChild(next);
    } else if (cur.nodeType === 3 && next.nodeType === 3) {
      if (cur.textContent !== next.textContent) cur.textContent = next.textContent;
    } else if (cur.nodeType === 1 && next.nodeType === 1 && cur.tagName === next.tagName && getKey(cur) === getKey(next)) {
      morphElement(cur, next);
    } else {
      if (next.nodeType === 1) bindHandlersTree(next);
      parentEl.replaceChild(next, cur);
    }
  }
}

const FLIP_MAX_NODES = 60;

/**
 * 原生 FLIP 列表滑位（约 25 行，纯 GPU transform 驱动，180ms 强减速曲线）
 * 超过 60 个匹配节点时直接跳过测量，避免在大列表上触发同步布局风暴
 */
export function flipMove(containerEl, selector, mutateFn, { duration = 180 } = {}) {
  if (!containerEl || prefersReducedMotion() || typeof containerEl.querySelectorAll !== "function") {
    mutateFn();
    return;
  }

  const beforeNodes = containerEl.querySelectorAll(selector);
  if (!beforeNodes || beforeNodes.length === 0 || beforeNodes.length > FLIP_MAX_NODES) {
    mutateFn();
    return;
  }

  const firstRects = new Map();
  for (let i = 0; i < beforeNodes.length; i++) {
    const node = beforeNodes[i];
    const k = getKey(node);
    if (k && typeof node.getBoundingClientRect === "function") {
      firstRects.set(k, node.getBoundingClientRect());
    }
  }

  mutateFn();

  if (!firstRects.size) return;
  const afterNodes = containerEl.querySelectorAll(selector);
  if (!afterNodes || afterNodes.length === 0 || afterNodes.length > FLIP_MAX_NODES) return;
  for (let i = 0; i < afterNodes.length; i++) {
    const node = afterNodes[i];
    const k = getKey(node);
    const prev = k ? firstRects.get(k) : null;
    if (!prev || typeof node.getBoundingClientRect !== "function" || typeof node.animate !== "function") continue;
    const next = node.getBoundingClientRect();
    const dx = prev.left - next.left;
    const dy = prev.top - next.top;
    if (Math.abs(dx) > 1 || Math.abs(dy) > 1) {
      node.animate(
        [
          { transform: `translate3d(${dx}px, ${dy}px, 0)` },
          { transform: "translate3d(0, 0, 0)" },
        ],
        { duration, easing: "cubic-bezier(0.23, 1, 0.32, 1)" }
      );
    }
  }
}

/**
 * 持久化顶栏青绿底线滑动指示器（按像素宽 + translateX 定位，避免高 DPI 下 scaleX 放大 1px 取整误差与圆角拉伸）
 */
export function updateTabIndicator(navEl, indicatorEl, activeTabEl) {
  if (!navEl || !indicatorEl || !activeTabEl) return;
  const left = activeTabEl.offsetLeft;
  const width = activeTabEl.offsetWidth;
  if (!Number.isFinite(left) || !Number.isFinite(width) || width <= 0) return;
  navEl.classList?.add("sh-has-indicator");
  indicatorEl.style.opacity = "1";
  indicatorEl.style.width = `${width}px`;
  indicatorEl.style.transform = `translateX(${left}px)`;
}

/**
 * 一级 Tab 切换渐进式 View Transitions（不支持或减弱动态下自动零成本直切）
 */
export function withViewTransition(fn) {
  if (
    typeof document !== "undefined" &&
    typeof document.startViewTransition === "function" &&
    !prefersReducedMotion()
  ) {
    try {
      document.startViewTransition(() => fn());
      return;
    } catch (_) {
      // fall through
    }
  }
  fn();
}
