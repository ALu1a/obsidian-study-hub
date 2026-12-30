import test from "node:test";
import assert from "node:assert/strict";
import { parseHomeworkIndex } from "../src/core.js";
import { renderHomeworkBoard } from "../src/views/HomeworkBoard.js";

function createFakeElement(tag) {
  const attrs = new Map();
  const listeners = new Map();
  let innerHtml = "";
  let text = "";

  const node = {
    tagName: String(tag).toUpperCase(),
    className: "",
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
    },
    get textContent() {
      if (this.children.length === 0) return text;
      return text + this.children.map(c => c.textContent).join("");
    },
    set textContent(val) {
      text = String(val ?? "");
      innerHtml = text;
      this.children = [];
    },
    appendChild(child) {
      if (child) {
        child.parentNode = this;
        this.children.push(child);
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
    async dispatch(type, ev = {}) {
      const fns = listeners.get(type) || [];
      for (const fn of fns) {
        await fn({ target: this, currentTarget: this, preventDefault() {}, ...ev });
      }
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
          const m = part.slice(1, -1).match(/^([^=]+)=["']?([^"']*)["']?$/);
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
  };
  return node;
}

function createFakeDocument() {
  return {
    createElement(tag) {
      return createFakeElement(tag);
    },
    createTextNode(str) {
      return {
        nodeType: 3,
        textContent: String(str ?? ""),
      };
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
