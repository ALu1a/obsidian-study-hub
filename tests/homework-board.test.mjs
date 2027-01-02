import test from "node:test";
import assert from "node:assert/strict";
import { parseHomeworkIndex } from "../src/core.js";
import { renderHomeworkBoard } from "../src/views/HomeworkBoard.js";

function createFakeText(str) {
  const node = {
    nodeType: 3,
    textContent: String(str ?? ""),
    parentNode: null,
    cloneNode() {
      return createFakeText(node.textContent);
    },
  };
  return node;
}

function createFakeElement(tag) {
  const attrs = new Map();
  const listeners = new Map();
  let innerHtml = "";
  let text = "";

  const classList = {
    add(...names) {
      const set = new Set(node.className.split(/\s+/).filter(Boolean));
      for (const n of names) if (n) set.add(String(n));
      node.className = [...set].join(" ");
    },
    remove(...names) {
      const drop = new Set(names.map(String));
      node.className = node.className.split(/\s+/).filter(Boolean).filter((n) => !drop.has(n)).join(" ");
    },
    contains(name) {
      return node.className.split(/\s+/).filter(Boolean).includes(String(name));
    },
    toggle(name, force) {
      const has = classList.contains(name);
      const next = force === undefined ? !has : Boolean(force);
      if (next) classList.add(name);
      else classList.remove(name);
      return next;
    },
  };

  const node = {
    nodeType: 1,
    tagName: String(tag).toUpperCase(),
    className: "",
    classList,
    type: "",
    value: "",
    title: "",
    checked: false,
    disabled: false,
    open: false,
    selected: false,
    children: [],
    parentNode: null,
    get innerHTML() {
      return innerHtml;
    },
    set innerHTML(val) {
      innerHtml = String(val ?? "");
      text = innerHtml.replace(/<[^>]*>/g, "");
      for (const child of this.children) child.parentNode = null;
      this.children = [];
    },
    get textContent() {
      if (this.children.length === 0) return text;
      return text + this.children.map(c => c.textContent).join("");
    },
    set textContent(val) {
      for (const child of this.children) child.parentNode = null;
      text = String(val ?? "");
      innerHtml = text;
      this.children = [];
    },
    get firstChild() {
      return this.children[0] || null;
    },
    get lastChild() {
      return this.children[this.children.length - 1] || null;
    },
    get firstElementChild() {
      return this.children.find((c) => c.nodeType === 1) || null;
    },
    get lastElementChild() {
      for (let i = this.children.length - 1; i >= 0; i--) {
        if (this.children[i].nodeType === 1) return this.children[i];
      }
      return null;
    },
    get nextSibling() {
      const siblings = this.parentNode?.children || [];
      const idx = siblings.indexOf(this);
      return idx >= 0 ? siblings[idx + 1] || null : null;
    },
    get nextElementSibling() {
      const siblings = this.parentNode?.children || [];
      let idx = siblings.indexOf(this);
      if (idx < 0) return null;
      for (idx += 1; idx < siblings.length; idx++) {
        if (siblings[idx].nodeType === 1) return siblings[idx];
      }
      return null;
    },
    appendChild(child) {
      if (child) {
        if (child.parentNode) child.parentNode.removeChild?.(child);
        child.parentNode = this;
        this.children.push(child);
      }
      return child;
    },
    removeChild(child) {
      const idx = this.children.indexOf(child);
      if (idx >= 0) {
        this.children.splice(idx, 1);
        child.parentNode = null;
      }
      return child;
    },
    setAttribute(name, val) {
      attrs.set(name, String(val));
      if (name === "class") this.className = String(val);
    },
    getAttribute(name) {
      return attrs.has(name) ? attrs.get(name) : null;
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    __emit(type, ev) {
      const fns = listeners.get(type) || [];
      return fns.map((fn) => fn(ev));
    },
    async dispatch(type, ev = {}) {
      const event = { target: this, preventDefault() {}, ...ev };
      const pending = [];
      let current = this;
      while (current) {
        event.currentTarget = current;
        const results = current.__emit?.(type, event) || [];
        for (const r of results) pending.push(r);
        current = current.parentNode;
      }
      for (const r of pending) await r;
    },
    closest(selector) {
      let current = this;
      while (current && current.nodeType === 1) {
        if (current.matches(selector)) return current;
        current = current.parentNode;
      }
      return null;
    },
    matches(selector) {
      const trimmed = selector.trim();
      if (!trimmed) return false;
      const parts = trimmed.match(/([.#]?[^.#[\]]+|\[[^\]]+\])/g) || [];
      const classes = this.className ? this.className.split(/\s+/).filter(Boolean) : [];
      for (const part of parts) {
        if (part.startsWith(".")) {
          if (!classes.includes(part.slice(1))) return false;
        } else if (part.startsWith("#")) {
          if (attrs.get("id") !== part.slice(1)) return false;
        } else if (part.startsWith("[") && part.endsWith("]")) {
          const inner = part.slice(1, -1);
          const eq = inner.indexOf("=");
          if (eq === -1) {
            if (!attrs.has(inner.trim())) return false;
            continue;
          }
          const m = inner.match(/^([^=]+)=["']?([^"']*)["']?$/);
          if (!m) return false;
          const k = m[1].trim();
          const v = m[2];
          const actual = k === "type" ? this.type : attrs.get(k);
          if (actual !== v) return false;
        } else {
          if (this.tagName !== part.toUpperCase()) return false;
        }
      }
      return true;
    },
    querySelectorAll(selector) {
      const results = [];
      const walk = (n) => {
        for (const c of n.children || []) {
          if (c.tagName && c.matches(selector)) results.push(c);
          if (c.children) walk(c);
        }
      };
      walk(this);
      return results;
    },
    querySelector(selector) {
      return this.querySelectorAll(selector)[0] || null;
    },
    cloneNode(deep) {
      const clone = createFakeElement(this.tagName);
      clone.className = this.className;
      clone.type = this.type;
      clone.value = this.value;
      clone.title = this.title;
      clone.checked = this.checked;
      clone.disabled = this.disabled;
      clone.open = this.open;
      clone.selected = this.selected;
      for (const [k, v] of attrs) clone.setAttribute(k, v);
      clone.__setRawState(text, innerHtml);
      if (deep) {
        for (const child of this.children) clone.appendChild(child.cloneNode(true));
      }
      return clone;
    },
    __setRawState(nextText, nextHtml) {
      text = String(nextText ?? "");
      innerHtml = String(nextHtml ?? "");
    },
  };
  return node;
}

function createFakeDocument() {
  return {
    createElement(tag) {
      return createFakeElement(tag);
    },
    createElementNS(_ns, tag) {
      return createFakeElement(tag);
    },
    createTextNode(str) {
      return createFakeText(str);
    },
  };
}

function withFakeDom(fn) {
  const prevDocument = globalThis.document;
  globalThis.document = createFakeDocument();
  return Promise.resolve()
    .then(() => fn(globalThis.document))
    .finally(() => {
      if (prevDocument === undefined) {
        delete globalThis.document;
      } else {
        globalThis.document = prevDocument;
      }
    });
}

function makeHwState(md, today = "2026-12-30") {
  return {
    today,
    homeworks: parseHomeworkIndex(md),
  };
}

function flushMicrotasks() {
  return new Promise(resolve => setTimeout(resolve, 0));
}

test("Issue #21: misplaced checked items in ## 待完成 render visibly with consistent counts", async () => {
  await withFakeDom(async () => {
    const md = [
      "## 待完成",
      "- [ ] **数据结构｜[实验三](数据结构/实验三.md)**（待提交） 📅 2026-12-31",
      "- [x] **高等数学｜[习题二](高数/习题二.md)**（已做完未移走） 📅 2026-12-28",
      "",
      "## 已完成",
      "- [x] **英语｜作文一** ✅ 2026-12-20",
      "- [x] **物理｜报告一** ✅ 2026-12-22",
    ].join("\n");

    const openCalls = [];
    const tidyCalls = [];
    const toggleCalls = [];
    const store = {
      state: makeHwState(md),
      openFile(p) {
        openCalls.push(p);
      },
      tidyCompletedHomeworks() {
        tidyCalls.push(true);
      },
      async toggleHomework(item, markDone) {
        toggleCalls.push({ item, markDone });
        return true;
      },
    };

    const container = createFakeElement("div");
    renderHomeworkBoard(container, store, {}, { rerender() {} });

    const ruler = container.querySelector(".sh-hw-ruler");
    const pills = ruler.querySelectorAll(".sh-pill").map(p => p.textContent);
    assert.ok(pills.includes("待完成 1 项"), `expected 待完成 1 项, got ${pills}`);
    assert.ok(pills.includes("待整理 1 项"), `expected 待整理 1 项, got ${pills}`);
    assert.ok(pills.includes("已完成 2 项"), `expected 已完成 2 项, got ${pills}`);
    assert.match(ruler.textContent, /总进度 75%/);

    // 立即可见的「待整理」分组（非 details 折叠）
    const misplacedSec = container.querySelector(".sh-hw-misplaced");
    assert.ok(misplacedSec, "misplaced section should be rendered");
    assert.equal(misplacedSec.tagName, "SECTION");
    assert.match(misplacedSec.textContent, /待整理（待完成区已勾选，1 项）/);
    assert.match(misplacedSec.textContent, /高等数学/);
    assert.match(misplacedSec.textContent, /习题二/);
    assert.match(misplacedSec.textContent, /可反勾恢复或一键整理归档/);

    // 已完成标题与顶部徽章一致
    const doneSummary = container.querySelector(".sh-details-sum");
    assert.equal(doneSummary.textContent, "已完成记录（2 项）");

    // 待整理条目支持点击链接打开文件
    const linkBtn = misplacedSec.querySelector(".sh-link-btn");
    assert.ok(linkBtn);
    await linkBtn.dispatch("click");
    assert.deepEqual(openCalls, ["作业/高数/习题二.md"]);

    // 保留一键整理按钮
    const tidyBtn = ruler.querySelector(".sh-btn-pine");
    assert.ok(tidyBtn);
    await tidyBtn.dispatch("click");
    assert.equal(tidyCalls.length, 1);

    // 反勾调用 toggleHomework(it, false)
    const cb = misplacedSec.querySelector(".sh-checkbox");
    assert.equal(cb.checked, true);
    cb.checked = false;
    await cb.dispatch("change");
    assert.equal(toggleCalls.length, 1);
    assert.equal(toggleCalls[0].markDone, false);
    assert.equal(toggleCalls[0].item.title, "习题二");
    assert.equal(toggleCalls[0].item.misplaced, true);
    assert.equal(cb.checked, false);
  });
});

test("Issue #21: misplaced checkbox rolls back on false or rejected toggle, and stays visible when doneAll > 15", async () => {
  await withFakeDom(async () => {
    const doneLines = Array.from({ length: 18 }, (_, i) => `- [x] **课程${i}｜已完成${i + 1}** ✅ 2026-12-01`);
    const md = [
      "## 待完成",
      "- [x] **线性代数｜ misplaced作业**（已勾选未归档）",
      "",
      "## 已完成",
      ...doneLines,
    ].join("\n");

    let mode = "false";
    const store = {
      state: makeHwState(md),
      openFile() {},
      tidyCompletedHomeworks() {},
      async toggleHomework() {
        if (mode === "reject") throw new Error("disk error");
        return false;
      },
    };

    const container = createFakeElement("div");
    renderHomeworkBoard(container, store, {}, { rerender() {} });

    // doneAll > 15 时已完成默认只显示 15 条，但 misplaced 分组仍完整可见
    const doneRows = container.querySelector(".sh-details").querySelectorAll(".sh-hw-row");
    assert.equal(doneRows.length, 15);
    const misplacedSec = container.querySelector(".sh-hw-misplaced");
    assert.ok(misplacedSec);
    assert.match(misplacedSec.textContent, /misplaced作业/);

    const cb = misplacedSec.querySelector(".sh-checkbox");
    cb.checked = false;
    await cb.dispatch("change");
    assert.equal(cb.checked, true, "should rollback to true when toggleHomework returns false");

    mode = "reject";
    cb.checked = false;
    await cb.dispatch("change");
    assert.equal(cb.checked, true, "should rollback to true when toggleHomework rejects");
  });
});

test("Issue #21: no misplaced section or pill when all checked items are archived", async () => {
  await withFakeDom(async () => {
    const md = [
      "## 待完成",
      "- [ ] **数据结构｜实验一**",
      "",
      "## 已完成",
      "- [x] **物理｜实验二** ✅ 2026-12-20",
    ].join("\n");
    const store = {
      state: makeHwState(md),
      openFile() {},
      tidyCompletedHomeworks() {},
      async toggleHomework() { return true; },
    };

    const container = createFakeElement("div");
    renderHomeworkBoard(container, store, {}, { rerender() {} });

    assert.equal(container.querySelector(".sh-hw-misplaced"), null);
    const pills = container.querySelector(".sh-hw-ruler").querySelectorAll(".sh-pill").map(p => p.textContent);
    assert.deepEqual(pills, ["待完成 1 项", "已完成 1 项"]);
  });
});

test("Issue #22: failed due date edits and clears rollback value and restore controls", async () => {
  await withFakeDom(async () => {
    const md = [
      "## 待完成",
      "- [ ] **高数｜有日期作业** 📅 2026-12-31",
      "- [ ] **英语｜无日期作业**",
      "",
      "## 已完成",
    ].join("\n");

    let mode = "false";
    let pendingResolve = null;
    const calls = [];
    const store = {
      state: makeHwState(md),
      openFile() {},
      tidyCompletedHomeworks() {},
      updateHomeworkDue(hw, nextDue) {
        calls.push({ title: hw.title, nextDue });
        if (mode === "defer-false") {
          return new Promise(resolve => {
            pendingResolve = () => resolve(false);
          });
        }
        if (mode === "reject") return Promise.reject(new Error("write failed"));
        return Promise.resolve(mode === "true");
      },
    };

    const container = createFakeElement("div");
    renderHomeworkBoard(container, store, {}, { rerender() {} });

    const rows = container.querySelectorAll(".sh-hw-row");
    assert.equal(rows.length, 2);
    // 有日期作业排在前面（"2026-12-31" < "9999"）
    const datedRow = rows[0];
    const undatedRow = rows[1];

    const datedInput = datedRow.querySelector(".sh-date-inline");
    const clearBtn = datedRow.querySelector(".sh-hw-date-wrap").querySelector("button");
    const undatedInput = undatedRow.querySelector(".sh-date-inline");
    assert.equal(datedInput.value, "2026-12-31");
    assert.ok(clearBtn);
    assert.equal(undatedInput.value, "");
    assert.equal(undatedRow.querySelector(".sh-hw-date-wrap").querySelector("button"), null);

    // 1) 执行期间禁用控件，返回 false 回滚为原日期并恢复可用
    mode = "defer-false";
    datedInput.value = "2027-01-05";
    const changePromise = datedInput.dispatch("change");
    assert.equal(datedInput.disabled, true);
    assert.equal(clearBtn.disabled, true);
    pendingResolve();
    await changePromise;
    await flushMicrotasks();
    assert.equal(datedInput.value, "2026-12-31");
    assert.equal(datedInput.disabled, false);
    assert.equal(clearBtn.disabled, false);

    // 2) reject 时有日期作业回滚为原日期并恢复可用
    mode = "reject";
    datedInput.value = "2027-01-08";
    await datedInput.dispatch("change");
    await flushMicrotasks();
    assert.equal(datedInput.value, "2026-12-31");
    assert.equal(datedInput.disabled, false);
    assert.equal(clearBtn.disabled, false);

    // 3) 点击清空失败（false 和 reject）保持原日期并恢复可用
    mode = "false";
    datedInput.value = "";
    await clearBtn.dispatch("click");
    await flushMicrotasks();
    assert.equal(datedInput.value, "2026-12-31");
    assert.equal(datedInput.disabled, false);
    assert.equal(clearBtn.disabled, false);

    mode = "reject";
    await clearBtn.dispatch("click");
    await flushMicrotasks();
    assert.equal(datedInput.value, "2026-12-31");
    assert.equal(datedInput.disabled, false);
    assert.equal(clearBtn.disabled, false);

    // 4) 无日期作业改期失败（false 和 reject）回滚为 "" 并恢复可用
    mode = "false";
    undatedInput.value = "2027-01-10";
    await undatedInput.dispatch("change");
    await flushMicrotasks();
    assert.equal(undatedInput.value, "");
    assert.equal(undatedInput.disabled, false);

    mode = "reject";
    undatedInput.value = "2027-01-12";
    await undatedInput.dispatch("change");
    await flushMicrotasks();
    assert.equal(undatedInput.value, "");
    assert.equal(undatedInput.disabled, false);

    // 5) 返回 true 时正常提交，不回滚
    mode = "true";
    datedInput.value = "2027-01-20";
    await datedInput.dispatch("change");
    await flushMicrotasks();
    assert.equal(datedInput.value, "2027-01-20");
    assert.equal(datedInput.disabled, false);
    assert.equal(clearBtn.disabled, false);

    undatedInput.value = "2027-01-25";
    await undatedInput.dispatch("change");
    await flushMicrotasks();
    assert.equal(undatedInput.value, "2027-01-25");
    assert.equal(undatedInput.disabled, false);

    assert.equal(calls.length, 8);
    assert.deepEqual(calls[2], { title: "有日期作业", nextDue: "" });
    assert.deepEqual(calls[6], { title: "有日期作业", nextDue: "2027-01-20" });
    assert.deepEqual(calls[7], { title: "无日期作业", nextDue: "2027-01-25" });
  });
});

test("delegated row actions open the title, rich-note targets, and keep external links native", async () => {
  await withFakeDom(async () => {
    const md = [
      "## 待完成",
      "- [ ] **数据结构｜[实验四](数据结构/实验四.md)**（见 [要求](作业/样例.md) 与 [[复习/高数/笔记|笔记]] 和 [官网](https://example.com/a)）",
      "",
      "## 已完成",
    ].join("\n");

    const openCalls = [];
    const store = {
      state: makeHwState(md),
      openFile(p) {
        openCalls.push(p);
      },
      async toggleHomework() {
        return true;
      },
    };

    const container = createFakeElement("div");
    renderHomeworkBoard(container, store, {}, { rerender() {} });

    const row = container.querySelector(".sh-hw-row");
    assert.ok(row, "todo row should render");
    const titleBtn = row.querySelector(".sh-link-btn");
    await titleBtn.dispatch("click");
    assert.deepEqual(openCalls, ["作业/数据结构/实验四.md"]);

    const noteLinks = row.querySelectorAll(".sh-link-btn.is-inline");
    assert.equal(noteLinks.length, 2);
    await noteLinks[0].dispatch("click");
    await noteLinks[1].dispatch("click");
    assert.deepEqual(openCalls, ["作业/数据结构/实验四.md", "作业/样例.md", "复习/高数/笔记"]);

    const external = row.querySelector("a");
    assert.ok(external, "external markdown link should be an anchor");
    assert.equal(external.href, "https://example.com/a");
    assert.equal(external.target, "_blank");
    assert.equal(external.rel, "noopener noreferrer");
    assert.equal(external.textContent, "官网");
    await external.dispatch("click");
    assert.equal(openCalls.length, 3, "native anchor click must not open an in-app file");
    assert.match(row.textContent, /实验四/);
    assert.match(row.textContent, /官网/);
  });
});

test("delegated checkbox stays optimistic and rolls back todo rows on false or rejection", async () => {
  await withFakeDom(async () => {
    const md = [
      "## 待完成",
      "- [ ] **高数｜作业一**",
      "- [ ] **英语｜作业二**",
      "",
      "## 已完成",
    ].join("\n");

    let mode = "defer";
    let resolveToggle = null;
    const store = {
      state: makeHwState(md),
      openFile() {},
      tidyCompletedHomeworks() {},
      toggleHomework() {
        if (mode === "defer") {
          return new Promise((resolve) => {
            resolveToggle = () => resolve(false);
          });
        }
        if (mode === "reject") return Promise.reject(new Error("write failed"));
        return Promise.resolve(false);
      },
    };

    const container = createFakeElement("div");
    renderHomeworkBoard(container, store, {}, { rerender() {} });
    const rows = container.querySelectorAll(".sh-hw-row");
    assert.equal(rows.length, 2);
    const firstRow = rows[0];
    const cb = firstRow.querySelector(".sh-checkbox");

    cb.checked = true;
    const pending = cb.dispatch("change");
    assert.equal(firstRow.classList.contains("is-done"), true, "optimistic archive class");
    resolveToggle();
    await pending;
    assert.equal(cb.checked, false, "false result must restore checkbox");
    assert.equal(firstRow.classList.contains("is-done"), false, "false result must restore row");

    mode = "reject";
    cb.checked = true;
    await cb.dispatch("change");
    assert.equal(cb.checked, false, "rejected write must restore checkbox");
    assert.equal(firstRow.classList.contains("is-done"), false, "rejected write must restore row");
    assert.equal(rows[1].classList.contains("is-done"), false, "other rows stay untouched");
  });
});

test("delegated actions resolve rows across grouped sections and urgent filter keeps only 3-day due items", async () => {
  await withFakeDom(async () => {
    const md = [
      "## 待完成",
      "- [ ] **数据结构｜[实验一](数据结构/实验一.md)**（待提交） 📅 2026-12-31",
      "- [ ] **高等数学｜习题一**（待提交） 📅 2027-02-10",
      "",
      "## 已完成",
    ].join("\n");

    const openCalls = [];
    const store = {
      state: makeHwState(md),
      openFile(p) {
        openCalls.push(p);
      },
      tidyCompletedHomeworks() {},
      async toggleHomework() {
        return true;
      },
    };

    const grouped = createFakeElement("div");
    renderHomeworkBoard(grouped, store, { hwFilter: "by-course" }, { rerender() {} });
    const groupedRows = grouped.querySelectorAll(".sh-hw-row");
    assert.equal(groupedRows.length, 2);
    const secondTitle = groupedRows[1].querySelector(".sh-link-btn");
    await secondTitle.dispatch("click");
    assert.deepEqual(openCalls, ["作业/00-作业索引.md"], "rows without linkPath fall back to the index");

    const urgent = createFakeElement("div");
    renderHomeworkBoard(urgent, store, { hwFilter: "urgent" }, { rerender() {} });
    const urgentRows = urgent.querySelectorAll(".sh-hw-row");
    assert.equal(urgentRows.length, 1);
    assert.match(urgentRows[0].textContent, /实验一/);
    assert.doesNotMatch(urgentRows[0].textContent, /习题一/);
  });
});

test("Issue #61: tidy button catches rejected write and notifies user", async () => {
  await withFakeDom(async () => {
    const md = [
      "## 待完成",
      "- [x] **高等数学｜习题二**（已做完未移走） 📅 2026-12-28",
      "",
      "## 已完成",
    ].join("\n");

    const notifications = [];
    const store = {
      state: makeHwState(md),
      openFile() {},
      _notify(msg, duration) {
        notifications.push({ msg, duration });
      },
      tidyCompletedHomeworks() {
        return Promise.reject(new Error("vault write failed"));
      },
    };

    const container = createFakeElement("div");
    renderHomeworkBoard(container, store, {}, { rerender() {} });

    const tidyBtn = container.querySelector(".sh-hw-ruler").querySelector(".sh-btn-pine");
    assert.ok(tidyBtn);
    await tidyBtn.dispatch("click");
    await flushMicrotasks();

    assert.equal(notifications.length, 1);
    assert.match(notifications[0].msg, /整理失败：vault write failed/);
    assert.equal(notifications[0].duration, 4500);
  });
});

test("Issue #61: quick-add form catches rejected write, notifies user, and preserves draft", async () => {
  const prevFormData = globalThis.FormData;
  globalThis.FormData = class FakeFormData {
    constructor(form) {
      this._form = form;
    }
    get(name) {
      return this._form.querySelector(`[name="${name}"]`)?.value ?? "";
    }
  };

  try {
    await withFakeDom(async () => {
      const md = ["## 待完成", "", "## 已完成"].join("\n");
      const notifications = [];
      let rerenderCount = 0;
      let mode = "reject";
      const store = {
        state: makeHwState(md),
        openFile() {},
        _notify(msg, duration) {
          notifications.push({ msg, duration });
        },
        addHomework() {
          if (mode === "reject") return Promise.reject(new Error("disk full"));
          return Promise.resolve(false);
        },
      };

      const draft = {
        course: "数据结构",
        title: "实验五",
        due: "2027-01-05",
        note: "待提交",
        linkPath: "数据结构/实验五.md",
      };
      const prevCreateElement = globalThis.document.createElement;
      globalThis.document.createElement = (tag) => {
        const node = prevCreateElement(tag);
        if (String(tag).toLowerCase() === "form") {
          const origInnerHTML = Object.getOwnPropertyDescriptor(node, "innerHTML");
          Object.defineProperty(node, "innerHTML", {
            configurable: true,
            get: () => origInnerHTML.get.call(node),
            set: (val) => {
              origInnerHTML.set.call(node, val);
              const names = [...String(val).matchAll(/<input[^>]*\bname="([^"]+)"/g)].map(m => m[1]);
              for (const name of names) {
                const inp = prevCreateElement("input");
                inp.setAttribute("name", name);
                node.appendChild(inp);
              }
            },
          });
        }
        return node;
      };

      const uiState = { hwAddOpen: true, hwDraft: { ...draft } };
      const container = createFakeElement("div");
      renderHomeworkBoard(container, store, uiState, {
        rerender() {
          rerenderCount += 1;
        },
      });

      const form = container.querySelector("form.sh-form");
      assert.ok(form);
      assert.equal(form.querySelectorAll("input").length, 5);

      await form.dispatch("submit");
      await flushMicrotasks();

      assert.equal(notifications.length, 1);
      assert.match(notifications[0].msg, /新增作业失败：disk full/);
      assert.equal(notifications[0].duration, 4500);
      assert.equal(uiState.hwAddOpen, true);
      assert.deepEqual(uiState.hwDraft, draft);
      assert.equal(rerenderCount, 0);

      // Returning false without rejecting should not trigger duplicate failure toast from the view
      mode = "false";
      await form.dispatch("submit");
      await flushMicrotasks();
      assert.equal(notifications.length, 1);
      assert.equal(uiState.hwAddOpen, true);
      assert.deepEqual(uiState.hwDraft, draft);
      assert.equal(rerenderCount, 0);
    });
  } finally {
    if (prevFormData === undefined) {
      delete globalThis.FormData;
    } else {
      globalThis.FormData = prevFormData;
    }
  }
});

test("Issue #65: invalid due dates render as 日期待核 and are excluded from urgent and nearest deadline", async () => {
  await withFakeDom(async () => {
    const md = [
      "## 待完成",
      "- [ ] **高等数学｜无效日期作业** 📅 2026-02-30",
      "- [ ] **数据结构｜有效日期作业** 📅 2027-01-02",
      "",
      "## 已完成",
    ].join("\n");

    const store = {
      state: makeHwState(md, "2026-12-30"),
      openFile() {},
      tidyCompletedHomeworks() {},
      async toggleHomework() { return true; },
    };

    const allView = createFakeElement("div");
    renderHomeworkBoard(allView, store, { hwFilter: "all" }, { rerender() {} });

    assert.doesNotMatch(allView.textContent, /剩 null 天/);
    assert.doesNotMatch(allView.textContent, /null 天/);

    const rulerText = allView.querySelector(".sh-hw-ruler").textContent;
    assert.match(rulerText, /最近截止：01-02（剩 3 天）/);
    assert.doesNotMatch(rulerText, /02-30/);

    const rows = allView.querySelectorAll(".sh-hw-row");
    assert.equal(rows.length, 2);
    const invalidRow = rows.find(r => r.textContent.includes("无效日期作业"));
    assert.ok(invalidRow);
    assert.match(invalidRow.textContent, /2026-02-30 · 日期待核/);
    const invalidDuePill = invalidRow.querySelectorAll(".sh-pill").find(p => p.textContent.includes("2026-02-30"));
    assert.ok(invalidDuePill);
    assert.equal(invalidDuePill.classList.contains("sh-pill-cinnabar"), false);
    assert.equal(invalidDuePill.classList.contains("sh-pill-ochre"), true);

    const urgentView = createFakeElement("div");
    renderHomeworkBoard(urgentView, store, { hwFilter: "urgent" }, { rerender() {} });
    const urgentRows = urgentView.querySelectorAll(".sh-hw-row");
    assert.equal(urgentRows.length, 1);
    assert.match(urgentRows[0].textContent, /有效日期作业/);
    assert.doesNotMatch(urgentRows[0].textContent, /无效日期作业/);

    // Only invalid due date: no nearest-deadline pill and no "剩 null 天"
    const onlyInvalidStore = {
      state: makeHwState("## 待完成\n- [ ] **物理｜待核日期** 📅 2026-02-30\n\n## 已完成", "2026-12-30"),
      openFile() {},
      tidyCompletedHomeworks() {},
      async toggleHomework() { return true; },
    };
    const onlyInvalidView = createFakeElement("div");
    renderHomeworkBoard(onlyInvalidView, onlyInvalidStore, { hwFilter: "all" }, { rerender() {} });
    assert.doesNotMatch(onlyInvalidView.textContent, /最近截止/);
    assert.doesNotMatch(onlyInvalidView.textContent, /剩 null 天/);
    assert.match(onlyInvalidView.textContent, /2026-02-30 · 日期待核/);
  });
});
