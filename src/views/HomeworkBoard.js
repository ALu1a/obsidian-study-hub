// 视图 3：作业与实验作战板（Homework Board）
// 进度标尺 + 快速录入作业表单（草稿持久化）+ 一键整理已勾选项 + 课程/紧迫度筛选 + 自动交付徽章 + 双向勾选归档与全端行内改期

import { ICONS } from "../icons.js";
import { diffDays, isSafeExternalUrl } from "../core.js";

function el(tag, cls = "", html = "") {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (html) node.innerHTML = html;
  return node;
}

function escapeHtml(s) {
  return String(s || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function isNarrow(uiState) {
  const w = uiState?.shellWidth || window.innerWidth;
  return document.body.classList.contains("is-phone") || w <= 768;
}

function resolveRelativeHomeworkPath(href) {
  const raw = String(href || "").trim().replace(/^\.\//, "");
  if (!raw || /^(?:javascript|data|vbscript):/i.test(raw)) return null;
  if (/^(?:作业|复习|日报)\//.test(raw)) return raw;
  return `作业/${raw}`;
}

function appendRichNote(containerEl, noteText, store) {
  const text = String(noteText || "");
  const tokenRe = /\[([^\]]+)\]\(([^)]+)\)|\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g;
  let lastIndex = 0;
  let m;

  while ((m = tokenRe.exec(text)) !== null) {
    if (m.index > lastIndex) {
      containerEl.appendChild(document.createTextNode(text.slice(lastIndex, m.index)));
    }
    if (m[1] !== undefined && m[2] !== undefined) {
      const label = m[1];
      const href = m[2].trim();
      if (isSafeExternalUrl(href)) {
        const a = document.createElement("a");
        a.href = href;
        a.target = "_blank";
        a.rel = "noopener noreferrer";
        a.textContent = label;
        containerEl.appendChild(a);
      } else {
        const resolved = resolveRelativeHomeworkPath(href);
        if (resolved) {
          const btn = document.createElement("button");
          btn.type = "button";
          btn.className = "sh-link-btn is-inline";
          btn.textContent = label;
          btn.addEventListener("click", () => store.openFile(resolved));
          containerEl.appendChild(btn);
        } else {
          containerEl.appendChild(document.createTextNode(m[0]));
        }
      }
    } else if (m[3] !== undefined) {
      const target = m[3].trim();
      const label = (m[4] || m[3]).trim();
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "sh-link-btn is-inline";
      btn.textContent = label;
      btn.addEventListener("click", () => store.openFile(target));
      containerEl.appendChild(btn);
    }
    lastIndex = tokenRe.lastIndex;
  }

  if (lastIndex < text.length) {
    containerEl.appendChild(document.createTextNode(text.slice(lastIndex)));
  }
}

export function renderHomeworkBoard(container, store, uiState, callbacks) {
  const { state } = store;
  const today = state.today;
  const hw = state.homeworks;
  const todoAll = hw.todo || [];
  const doneAll = hw.done || [];
  const activeTodo = todoAll.filter(x => !x.completed);
  const misplaced = todoAll.filter(x => x.misplaced);
  const totalCount = activeTodo.length + doneAll.length + misplaced.length;
  const doneCount = doneAll.length + misplaced.length;
  const pct = totalCount ? Math.round((doneCount / totalCount) * 100) : 0;

  if (!uiState.hwFilter) uiState.hwFilter = "all"; // "all" | "urgent" | "by-course"
  if (!uiState.hwCourse) uiState.hwCourse = "全部课程";

  const courseNames = ["全部课程", ...Array.from(new Set(activeTodo.map(x => x.course)))];
  if (!courseNames.includes(uiState.hwCourse)) {
    uiState.hwCourse = "全部课程";
  }

  const root = el("div", "sh-view sh-hw");

  // 头部进度标尺
  const ruler = el("section", "sh-card sh-hw-ruler");
  const rTop = el("div", "sh-card-head");
  const chips = el("div", "sh-badge-row");
  chips.appendChild(el("span", "sh-pill sh-pill-ochre", `待完成 ${activeTodo.length} 项`));
  chips.appendChild(el("span", "sh-pill sh-pill-pine", `已完成 ${doneCount} 项`));

  const dated = activeTodo.filter(x => x.due).sort((a, b) => a.due.localeCompare(b.due));
  if (dated.length) {
    const left = diffDays(dated[0].due, today);
    const tag = left < 0 ? `已逾期 ${-left} 天` : left === 0 ? "今日截止" : left === 1 ? "明日截止" : `剩 ${left} 天`;
    chips.appendChild(el("span", "sh-pill sh-pill-cinnabar", `最近截止：${dated[0].due.slice(5)}（${tag}）`));
  }
  rTop.appendChild(chips);
  rTop.appendChild(el("span", "sh-muted-tag", totalCount === 0 ? "暂无任务" : `总进度 ${pct}%`));
  ruler.appendChild(rTop);
  ruler.appendChild(el("div", "sh-bar", `<div class="sh-bar-fill sh-bar-pine" style="width:${pct}%"></div>`));

  // 操作栏
  const toolRow = el("div", "sh-btn-row sh-hw-tools");
  const addToggle = el(
    "button",
    `sh-btn ${uiState.hwAddOpen ? "sh-btn-primary" : "sh-btn-ghost"} sh-btn-sm`,
    `${ICONS.plus(13)}<span>${uiState.hwAddOpen ? "收起录入" : "快速录入作业"}</span>`
  );
  addToggle.type = "button";
  addToggle.addEventListener("click", () => {
    uiState.hwAddOpen = !uiState.hwAddOpen;
    callbacks.rerender();
  });
  toolRow.appendChild(addToggle);

  if (misplaced.length > 0) {
    const tidyBtn = el("button", "sh-btn sh-btn-pine sh-btn-sm", `${ICONS.archive(13)}<span>一键整理已勾选项（${misplaced.length}）</span>`);
    tidyBtn.type = "button";
    tidyBtn.addEventListener("click", () => store.tidyCompletedHomeworks());
    toolRow.appendChild(tidyBtn);
  }
  const openRaw = el("button", "sh-btn sh-btn-ghost sh-btn-sm", "打开索引原文");
  openRaw.type = "button";
  openRaw.addEventListener("click", () => store.openFile("作业/00-作业索引.md"));
  toolRow.appendChild(openRaw);
  ruler.appendChild(toolRow);
  root.appendChild(ruler);

  // 快速录入表单（桌面/移动均按需展开，草稿持久化）
  if (uiState.hwAddOpen) {
    root.appendChild(renderQuickAddForm(store, uiState, callbacks));
  }

  // 筛选条
  const filterRow = el("div", "sh-filter-row");
  for (const [k, l] of [
    ["all", "全部待办"],
    ["urgent", "3日内紧急"],
    ["by-course", "按课程分组"],
  ]) {
    const b = el("button", `sh-chip-btn ${uiState.hwFilter === k ? "is-active" : ""}`, l);
    b.type = "button";
    b.addEventListener("click", () => {
      uiState.hwFilter = k;
      callbacks.rerender();
    });
    filterRow.appendChild(b);
  }

  const sel = document.createElement("select");
  sel.className = "sh-select";
  for (const cn of courseNames) {
    const o = document.createElement("option");
    o.value = cn;
    o.textContent = cn;
    if (uiState.hwCourse === cn) o.selected = true;
    sel.appendChild(o);
  }
  sel.addEventListener("change", () => {
    uiState.hwCourse = sel.value;
    callbacks.rerender();
  });
  filterRow.appendChild(sel);
  root.appendChild(filterRow);

  // 过滤待办列表
  let list = [...activeTodo];
  if (uiState.hwCourse !== "全部课程") {
    list = list.filter(x => x.course === uiState.hwCourse);
  }
  if (uiState.hwFilter === "urgent") {
    list = list.filter(x => x.due && diffDays(x.due, today) <= 3);
  }
  list.sort((a, b) => (a.due || "9999").localeCompare(b.due || "9999"));

  const narrow = isNarrow(uiState);

  if (!list.length) {
    root.appendChild(el("div", "sh-card sh-empty", "当前筛选下暂无待完成作业！"));
  } else if (uiState.hwFilter === "by-course") {
    const groups = new Map();
    for (const item of list) {
      if (!groups.has(item.course)) groups.set(item.course, []);
      groups.get(item.course).push(item);
    }
    for (const [course, items] of groups.entries()) {
      const sec = el("section", "sh-card");
      sec.appendChild(el("div", "sh-card-head", `<div class="sh-card-title">${escapeHtml(course)}</div><span class="sh-pill sh-pill-ochre">${items.length} 项</span>`));
      for (const it of items) sec.appendChild(renderHwItem(it, today, store, narrow));
      root.appendChild(sec);
    }
  } else {
    const sec = el("section", "sh-card");
    sec.appendChild(el("div", "sh-card-head", `<div class="sh-card-title">${ICONS.checkSquare(15)}<span>待完成清单（勾选即自动归档至已完成）</span></div>`));
    for (const it of list) sec.appendChild(renderHwItem(it, today, store, narrow));
    root.appendChild(sec);
  }

  // 已完成折叠预览（持久化展开状态、恢复内链、支持超 15 条展开全部）
  const doneSec = el("details", "sh-card sh-details");
  if (uiState.hwDoneOpen) doneSec.open = true;
  doneSec.addEventListener("toggle", () => {
    uiState.hwDoneOpen = doneSec.open;
  });
  doneSec.appendChild(el("summary", "sh-details-sum", `已完成记录（${doneAll.length} 项）`));
  const doneList = el("div", "sh-done-list");

  const showAllDone = Boolean(uiState.hwDoneShowAll);
  const shownDone = showAllDone ? doneAll : doneAll.slice(0, 15);
  for (const it of shownDone) {
    const row = el("div", "sh-hw-row is-done");
    const cb = document.createElement("input");
    cb.type = "checkbox";
    cb.className = "sh-checkbox";
    cb.checked = true;
    cb.title = "取消勾选将移回 ## 待完成";
    cb.addEventListener("change", async () => {
      const ok = await store.toggleHomework(it, false);
      if (!ok) cb.checked = !!it.completed;
    });
    row.appendChild(cb);

    const info = el("div", "sh-item-main");
    if (it.linkPath) {
      const tBtn = el("button", "sh-link-btn", `<strong>${escapeHtml(it.course)}</strong>｜${escapeHtml(it.title)}`);
      tBtn.type = "button";
      tBtn.addEventListener("click", () => store.openFile(it.linkPath));
      info.appendChild(tBtn);
    } else {
      info.appendChild(el("div", "sh-item-title", `${escapeHtml(it.course)}｜${escapeHtml(it.title)}`));
    }
    if (it.doneDate) {
      info.appendChild(el("div", "sh-item-meta", `完成于 ${escapeHtml(it.doneDate)}`));
    }
    row.appendChild(info);
    doneList.appendChild(row);
  }

  if (doneAll.length > 15) {
    const moreBtn = el(
      "button",
      "sh-btn sh-btn-ghost sh-btn-sm sh-mt-xs",
      showAllDone ? "仅显示最近 15 条" : `展开全部已完成（共 ${doneAll.length} 项）`
    );
    moreBtn.type = "button";
    moreBtn.addEventListener("click", () => {
      uiState.hwDoneShowAll = !showAllDone;
      callbacks.rerender();
    });
    doneList.appendChild(moreBtn);
  }

  doneSec.appendChild(doneList);
  root.appendChild(doneSec);

  container.appendChild(root);
}

function renderHwItem(hw, today, store, _narrow) {
  const left = hw.due ? diffDays(hw.due, today) : null;
  const row = el("div", "sh-hw-row");

  const cb = document.createElement("input");
  cb.type = "checkbox";
  cb.className = "sh-checkbox";
  cb.checked = false;
  cb.addEventListener("change", async () => {
    const ok = await store.toggleHomework(hw, true);
    if (!ok) cb.checked = !!hw.completed;
  });
  row.appendChild(cb);

  const info = el("div", "sh-item-main");
  const tBtn = el("button", "sh-link-btn", `<strong>${escapeHtml(hw.course)}</strong>｜${escapeHtml(hw.title)}`);
  tBtn.type = "button";
  tBtn.addEventListener("click", () => store.openFile(hw.linkPath || "作业/00-作业索引.md"));
  info.appendChild(tBtn);

  if (hw.note) {
    const noteEl = el("div", "sh-item-meta");
    appendRichNote(noteEl, hw.note, store);
    info.appendChild(noteEl);
  }

  const badges = el("div", "sh-badge-row");
  if (hw.due) {
    const tone = left !== null && left <= 2 ? "cinnabar" : "ochre";
    const tag = left < 0 ? `逾期 ${-left} 天` : left === 0 ? "今日截止" : left === 1 ? "明日截止" : `剩 ${left} 天`;
    badges.appendChild(el("span", `sh-pill sh-pill-${tone}`, `${hw.due} · ${tag}`));
  }
  for (const b of hw.badges) {
    badges.appendChild(el("span", `sh-pill sh-pill-${b.tone}`, escapeHtml(b.label)));
  }
  info.appendChild(badges);
  row.appendChild(info);

  // 桌面与移动端均支持行内改期与清空日期
  const dateWrap = el("div", "sh-hw-date-wrap");
  const dateInput = document.createElement("input");
  dateInput.type = "date";
  dateInput.className = "sh-date-inline";
  dateInput.value = hw.due || "";
  dateInput.title = "修改或清空截止日期";
  dateInput.addEventListener("change", () => {
    store.updateHomeworkDue(hw, dateInput.value || "");
  });
  dateWrap.appendChild(dateInput);

  if (hw.due) {
    const clearBtn = document.createElement("button");
    clearBtn.type = "button";
    clearBtn.className = "sh-btn sh-btn-ghost sh-btn-sm";
    clearBtn.title = "清空截止日期";
    clearBtn.setAttribute("aria-label", "清空截止日期");
    clearBtn.textContent = "×";
    clearBtn.addEventListener("click", () => {
      store.updateHomeworkDue(hw, "");
    });
    dateWrap.appendChild(clearBtn);
  }
  row.appendChild(dateWrap);

  return row;
}

function renderQuickAddForm(store, uiState, callbacks) {
  if (!uiState.hwDraft) {
    uiState.hwDraft = { course: "", title: "", due: "", note: "", linkPath: "" };
  }
  const draft = uiState.hwDraft;
  const form = el("form", "sh-card sh-form");
  form.innerHTML = `
    <div class="sh-card-head"><div class="sh-card-title">快速录入作业（自动写入标准 Tasks 语法）</div></div>
    <div class="sh-form-grid">
      <label class="sh-field"><span>课程名称</span><input name="course" class="sh-input" placeholder="如：数据结构 / 高等数学" required /></label>
      <label class="sh-field"><span>作业标题</span><input name="title" class="sh-input" placeholder="如：实验四：xxx" required /></label>
      <label class="sh-field"><span>截止日期</span><input name="due" type="date" class="sh-input" /></label>
      <label class="sh-field"><span>简注 / 交付方式</span><input name="note" class="sh-input" placeholder="如：待手写提交 / 待补数据" /></label>
      <label class="sh-field sh-field-wide"><span>关联文档路径（可选，相对 作业/ 目录）</span><input name="linkPath" class="sh-input" placeholder="如：数据结构/实验四.md" /></label>
    </div>
  `;

  for (const field of ["course", "title", "due", "note", "linkPath"]) {
    const inp = form.querySelector(`[name="${field}"]`);
    if (inp) {
      inp.value = draft[field] || "";
      inp.addEventListener("input", () => {
        draft[field] = inp.value;
      });
      inp.addEventListener("change", () => {
        draft[field] = inp.value;
      });
    }
  }

  const btns = el("div", "sh-btn-row");
  const sub = el("button", "sh-btn sh-btn-primary sh-btn-sm", "写入待完成清单");
  sub.type = "submit";
  const cancel = el("button", "sh-btn sh-btn-ghost sh-btn-sm", "取消");
  cancel.type = "button";
  cancel.addEventListener("click", () => {
    uiState.hwAddOpen = false;
    callbacks.rerender();
  });
  btns.appendChild(sub);
  btns.appendChild(cancel);
  form.appendChild(btns);

  form.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const fd = new FormData(form);
    const ok = await store.addHomework({
      course: String(fd.get("course") || ""),
      title: String(fd.get("title") || ""),
      due: String(fd.get("due") || ""),
      note: String(fd.get("note") || ""),
      linkPath: String(fd.get("linkPath") || ""),
    });
    if (ok) {
      uiState.hwDraft = { course: "", title: "", due: "", note: "", linkPath: "" };
      uiState.hwAddOpen = false;
      callbacks.rerender();
    }
  });
  return form;
}
