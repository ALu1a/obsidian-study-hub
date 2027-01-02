// 零依赖局部增量 DOM 差分引擎、事件保活代理与原生微交互工具（FLIP / Tab 指示器 / View Transitions）

function prefersReducedMotion() {
  return Boolean(
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

export function setKey(node, key) {
  if (!node || key == null) return node;
  const k = String(key);
  if (typeof node.setAttribute === "function") {
    node.setAttribute("data-key", k);
  }
  return node;
}

function getKey(node) {
  if (!node) return "";
  if (node.dataset && node.dataset.key) return node.dataset.key;
  if (typeof node.getAttribute === "function") return node.getAttribute("data-key") || "";
  return "";
}

function bindProxy(node, type) {
  if (!node.__shEvBound) node.__shEvBound = Object.create(null);
  if (node.__shEvBound[type] || typeof node.addEventListener !== "function") return;
  node.__shEvBound[type] = true;
  node.addEventListener(type, (ev) => {
    const fn = node.__shEv?.[type];
    if (typeof fn === "function") return fn.call(node, ev);
  });
}

/**
 * 托管事件绑定：在节点复用（morph）时仅替换 __shEv 回调引用，避免旧闭包残留与重复监听
 * 同时保持底层真实 addEventListener 注册，100% 兼容单测 FakeDOM 的 dispatch/trigger
 */
export function on(node, type, handler) {
  if (!node || !type || typeof handler !== "function") return node;
  if (!node.__shEv) node.__shEv = Object.create(null);
  node.__shEv[type] = handler;
  bindProxy(node, type);
  return node;
}

function syncHandlers(fromEl, toEl) {
  const nextEv = toEl.__shEv;
  if (nextEv) {
    if (!fromEl.__shEv) fromEl.__shEv = Object.create(null);
    for (const type of Object.keys(nextEv)) {
      fromEl.__shEv[type] = nextEv[type];
      bindProxy(fromEl, type);
    }
    for (const oldType of Object.keys(fromEl.__shEv)) {
      if (!(oldType in nextEv)) delete fromEl.__shEv[oldType];
    }
  } else if (fromEl.__shEv) {
    for (const oldType of Object.keys(fromEl.__shEv)) {
      delete fromEl.__shEv[oldType];
    }
  }
}

function syncHandlersTree(fromEl, toEl) {
  syncHandlers(fromEl, toEl);
  // Walk element siblings instead of reading/indexing HTMLCollection, which can be O(n) per
  // property access in some DOM implementations. Both trees are equal here (isEqualNode short-circuit).
  let fromChild = fromEl.firstElementChild;
  let toChild = toEl.firstElementChild;
  while (fromChild && toChild) {
    syncHandlersTree(fromChild, toChild);
    fromChild = fromChild.nextElementSibling;
    toChild = toChild.nextElementSibling;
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
  } else if (tag === "TEXTAREA" || tag === "SELECT") {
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
function keyedOrderChanged(existingChildren, nextList) {
  let i = 0;
  for (const nextEl of nextList) {
    const nextKey = getKey(nextEl);
    if (!nextKey) continue;
    while (i < existingChildren.length && !getKey(existingChildren[i])) i++;
    if (i >= existingChildren.length || getKey(existingChildren[i]) !== nextKey) return true;
    i++;
  }
  while (i < existingChildren.length && !getKey(existingChildren[i])) i++;
  return i < existingChildren.length;
}

function elementHasKeyedOrderChange(fromEl, toEl) {
  if (!fromEl || !toEl || fromEl === toEl) return false;
  if (isFocusedEditable(fromEl)) return false;
  if (typeof fromEl.isEqualNode === "function" && fromEl.isEqualNode(toEl)) {
    return false;
  }

  const fromElKids = fromEl.children ? fromEl.children.length : 0;
  const toElKids = toEl.children ? toEl.children.length : 0;
  if (fromElKids === 0 && toElKids === 0) return false;

  if (hasNonEmptyTextNodes(fromEl) || hasNonEmptyTextNodes(toEl)) {
    if (keyedOrderChanged(Array.from(fromEl.children || []), Array.from(toEl.children || []))) {
      return true;
    }
    const curNodes = Array.from(fromEl.childNodes || []);
    const nextNodes = Array.from(toEl.childNodes || []);
    const len = Math.min(curNodes.length, nextNodes.length);
    for (let i = 0; i < len; i++) {
      const cur = curNodes[i];
      const next = nextNodes[i];
      if (cur.nodeType === 1 && next.nodeType === 1 && cur.tagName === next.tagName && getKey(cur) === getKey(next)) {
        if (elementHasKeyedOrderChange(cur, next)) return true;
      }
    }
    return false;
  }

  return hasAnyKeyedOrderChange(fromEl, toEl.children);
}

function childrenHaveKeyedOrderChange(existingChildren, nextList) {
  if (keyedOrderChanged(existingChildren, nextList)) return true;

  const existingByKey = new Map();
  const unkeyedPool = [];
  for (const ch of existingChildren) {
    const k = getKey(ch);
    if (k) existingByKey.set(k, ch);
    else unkeyedPool.push(ch);
  }

  let unkeyedIdx = 0;
  for (const nextEl of nextList) {
    const key = getKey(nextEl);
    let match = null;
    if (key) {
      match = existingByKey.get(key) || null;
      if (match) existingByKey.delete(key);
    } else {
      while (unkeyedIdx < unkeyedPool.length) {
        const cand = unkeyedPool[unkeyedIdx++];
        if (!getKey(cand) && cand.tagName === nextEl.tagName) {
          match = cand;
          break;
        }
      }
    }
    if (match && match.tagName === nextEl.tagName && elementHasKeyedOrderChange(match, nextEl)) {
      return true;
    }
  }
  return false;
}

export function hasAnyKeyedOrderChange(parentEl, nextNodes) {
  if (!parentEl) return false;
  return childrenHaveKeyedOrderChange(Array.from(parentEl.children || []), Array.from(nextNodes || []));
}

export function patchChildren(parentEl, nextNodes, captureLayout) {
  if (!parentEl) return;
  const nextList = Array.from(nextNodes || []);

  const existingChildren = Array.from(parentEl.children || []);
  // 写前只读预检：若任意一层 keyed 顺序变化，在首次真实 DOM 写入之前一次性触发快照，
  // 避免嵌套兄弟节点漏测与多列表读写交错；全树顺序未变时零扫描、零测量。
  if (typeof captureLayout === "function" && childrenHaveKeyedOrderChange(existingChildren, nextList)) {
    captureLayout();
  }

  const existingByKey = new Map();
  const unkeyedPool = [];
  for (const ch of existingChildren) {
    const k = getKey(ch);
    if (k) existingByKey.set(k, ch);
    else unkeyedPool.push(ch);
  }

  let unkeyedIdx = 0;
  let cursor = parentEl.firstElementChild || null;

  for (const nextEl of nextList) {
    const key = getKey(nextEl);
    let match = null;
    if (key) {
      match = existingByKey.get(key) || null;
      if (match) existingByKey.delete(key);
    } else {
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
      parentEl.insertBefore(nextEl, cursor);
    }
  }

  // 移除未复用的残留旧节点
  const kept = new Set();
  let walk = parentEl.firstElementChild;
  for (let i = 0; i < nextList.length && walk; i++) {
    kept.add(walk);
    walk = walk.nextElementSibling;
  }
  for (const stale of Array.from(parentEl.children || [])) {
    if (!kept.has(stale)) stale.remove();
  }
}

function morphElement(fromEl, toEl) {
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

  // 同步属性（避免对未变更属性写入）
  const toAttrs = Array.from(toEl.attributes || []);
  for (const { name, value } of toAttrs) {
    if (fromEl.getAttribute(name) !== value) {
      fromEl.setAttribute(name, value);
    }
  }
  for (const { name } of Array.from(fromEl.attributes || [])) {
    if (!toEl.hasAttribute(name)) {
      fromEl.removeAttribute(name);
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
    patchChildNodes(fromEl, Array.from(toEl.childNodes || []));
  } else {
    patchChildren(fromEl, Array.from(toEl.children || []));
  }

  syncLiveProps(fromEl, toEl, false);
}

function hasNonEmptyTextNodes(el) {
  for (const n of Array.from(el.childNodes || [])) {
    if (n.nodeType === 3 && n.textContent && n.textContent.trim().length > 0) return true;
  }
  return false;
}

function patchChildNodes(parentEl, nextNodes) {
  const curNodes = Array.from(parentEl.childNodes || []);
  const max = Math.max(curNodes.length, nextNodes.length);
  for (let i = 0; i < max; i++) {
    const cur = parentEl.childNodes[i];
    const next = nextNodes[i];
    if (!next) {
      while (parentEl.childNodes.length > nextNodes.length) {
        parentEl.lastChild?.remove();
      }
      break;
    }
    if (!cur) {
      parentEl.appendChild(next);
    } else if (cur.nodeType === 3 && next.nodeType === 3) {
      if (cur.textContent !== next.textContent) cur.textContent = next.textContent;
    } else if (cur.nodeType === 1 && next.nodeType === 1 && cur.tagName === next.tagName && getKey(cur) === getKey(next)) {
      morphElement(cur, next);
    } else {
      parentEl.replaceChild(next, cur);
    }
  }
}

/**
 * 原生 FLIP 列表滑位（纯 GPU transform 驱动，180ms 强减速曲线）
 * lazy: mutateFn(captureLayout) 在首次真实 DOM 写入前调用 captureLayout()，
 * 按 selector 一次性完成全部节点快照（以 DOM 节点作 Map key，避免重复 key 冲突）；
 * 若全树 keyed 顺序均未变化则零 querySelectorAll / getBoundingClientRect。
 */
export function flipMove(containerEl, selector, mutateFn, { duration = 180, lazy = false } = {}) {
  if (!containerEl || prefersReducedMotion() || typeof containerEl.querySelectorAll !== "function") {
    mutateFn();
    return;
  }

  const animateMoved = (entries) => {
    for (const [node, prev] of entries) {
      if (typeof containerEl.contains === "function" && !containerEl.contains(node)) continue;
      if (typeof node.getBoundingClientRect !== "function" || typeof node.animate !== "function") continue;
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
  };

  if (lazy) {
    let firstRects = null;
    const captureLayout = () => {
      if (firstRects) return;
      firstRects = new Map();
      for (const node of containerEl.querySelectorAll(selector)) {
        if (typeof node.getBoundingClientRect === "function") {
          firstRects.set(node, node.getBoundingClientRect());
        }
      }
    };
    mutateFn(captureLayout);
    if (!firstRects || !firstRects.size) return;
    animateMoved(firstRects);
    return;
  }

  const firstRects = new Map();
  for (const node of containerEl.querySelectorAll(selector)) {
    const k = getKey(node);
    if (k && typeof node.getBoundingClientRect === "function") {
      firstRects.set(k, node.getBoundingClientRect());
    }
  }

  mutateFn();

  if (!firstRects.size) return;
  const entries = [];
  for (const node of containerEl.querySelectorAll(selector)) {
    const k = getKey(node);
    const prev = k ? firstRects.get(k) : null;
    if (prev) entries.push([node, prev]);
  }
  animateMoved(entries);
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
