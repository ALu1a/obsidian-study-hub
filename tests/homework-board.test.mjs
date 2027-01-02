import test from "node:test";
import assert from "node:assert/strict";
import { parseHomeworkIndex } from "../src/core.js";
import { renderHomeworkBoard } from "../src/views/HomeworkBoard.js";
import { createMockElement as createFakeElement, flushMacrotask, withMockDom } from "./helpers/mock-dom.mjs";

function withFakeDom(fn) {
  return withMockDom(({ doc }) => fn(doc));
}

function makeHwState(md, today = "2026-12-30") {
  return {
    today,
    homeworks: parseHomeworkIndex(md),
  };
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
    await flushMacrotask();
    assert.equal(datedInput.value, "2026-12-31");
    assert.equal(datedInput.disabled, false);
    assert.equal(clearBtn.disabled, false);

    // 2) reject 时有日期作业回滚为原日期并恢复可用
    mode = "reject";
    datedInput.value = "2027-01-08";
    await datedInput.dispatch("change");
    await flushMacrotask();
    assert.equal(datedInput.value, "2026-12-31");
    assert.equal(datedInput.disabled, false);
    assert.equal(clearBtn.disabled, false);

    // 3) 点击清空失败（false 和 reject）保持原日期并恢复可用
    mode = "false";
    datedInput.value = "";
    await clearBtn.dispatch("click");
    await flushMacrotask();
    assert.equal(datedInput.value, "2026-12-31");
    assert.equal(datedInput.disabled, false);
    assert.equal(clearBtn.disabled, false);

    mode = "reject";
    await clearBtn.dispatch("click");
    await flushMacrotask();
    assert.equal(datedInput.value, "2026-12-31");
    assert.equal(datedInput.disabled, false);
    assert.equal(clearBtn.disabled, false);

    // 4) 无日期作业改期失败（false 和 reject）回滚为 "" 并恢复可用
    mode = "false";
    undatedInput.value = "2027-01-10";
    await undatedInput.dispatch("change");
    await flushMacrotask();
    assert.equal(undatedInput.value, "");
    assert.equal(undatedInput.disabled, false);

    mode = "reject";
    undatedInput.value = "2027-01-12";
    await undatedInput.dispatch("change");
    await flushMacrotask();
    assert.equal(undatedInput.value, "");
    assert.equal(undatedInput.disabled, false);

    // 5) 返回 true 时正常提交，不回滚
    mode = "true";
    datedInput.value = "2027-01-20";
    await datedInput.dispatch("change");
    await flushMacrotask();
    assert.equal(datedInput.value, "2027-01-20");
    assert.equal(datedInput.disabled, false);
    assert.equal(clearBtn.disabled, false);

    undatedInput.value = "2027-01-25";
    await undatedInput.dispatch("change");
    await flushMacrotask();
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
    await flushMacrotask();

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
      await flushMacrotask();

      assert.equal(notifications.length, 1);
      assert.match(notifications[0].msg, /新增作业失败：disk full/);
      assert.equal(notifications[0].duration, 4500);
      assert.equal(uiState.hwAddOpen, true);
      assert.deepEqual(uiState.hwDraft, draft);
      assert.equal(rerenderCount, 0);

      // Returning false without rejecting should not trigger duplicate failure toast from the view
      mode = "false";
      await form.dispatch("submit");
      await flushMacrotask();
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
