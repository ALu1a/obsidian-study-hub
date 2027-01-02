// 视图 3：作业与实验作战板（Homework Board）
// 进度标尺 + 快速录入作业表单（草稿持久化）+ 一键整理已勾选项 + 课程/紧迫度筛选 + 自动交付徽章 + 双向勾选归档与全端行内改期

import { ICONS } from "../icons.js";
import { diffDays, isSafeExternalUrl } from "../core.js";
import { el, on, setKey, escapeHtml } from "./shared.js";

function resolveRelativeHomeworkPath(href) {
  const raw = String(href || "").trim().replace(/^\.\//, "");
  if (!raw || /^(?:javascript|data|vbscript):/i.test(raw)) return null;
  if (/^(?:作业|复习|日报)\//.test(raw)) return raw;
  return `作业/${raw}`;
}

function appendRichNote(containerEl, noteText) {
  const text = String(noteText || "");
  if (!text) return;
  if (!text.includes("[")) {
    containerEl.appendChild(document.createTextNode(text));
    return;
  }
  const tokenRe = /\[([^\]]+)\]\(([^)]+)\)|\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g;
  let lastIndex = 0;
  let m;

  while ((m = tokenRe.exec(text)) !== null) {
    if (m.index > lastIndex) {
      containerEl.appendChild(document.createTextNode(text.slice(lastIndex, m.index)));
    }
    if (m[1] !== undefined) {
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
          btn.setAttribute("data-hw-path", resolved);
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
      btn.setAttribute("data-hw-path", target);
      containerEl.appendChild(btn);
    }
    lastIndex = tokenRe.lastIndex;
  }

  if (lastIndex < text.length) {
    containerEl.appendChild(document.createTextNode(text.slice(lastIndex)));
  }
}

// 行模板缓存（按 document 隔离，测试可替换全局 document）
const HW_ROW_TEMPLATES = new WeakMap();

function buildHwCalendarIcon(doc) {
  const NS = "http://www.w3.org/2000/svg";
  const svg = doc.createElementNS(NS, "svg");
  const attrs = {
    viewBox: "0 0 24 24",
    "aria-hidden": "true",
  };
  for (const [k, v] of Object.entries(attrs)) svg.setAttribute(k, v);
  const path = doc.createElementNS(NS, "path");
  path.setAttribute(
    "d",
    "M5 4h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2zM16 2v4M8 2v4M3 10h18"
  );
  svg.appendChild(path);
  return svg;
}

function buildHwTodoRowTemplate(doc, icon, withNote, withDue) {
  const row = doc.createElement("div");
  row.className = "sh-hw-row";
  const cb = doc.createElement("input");
  cb.type = "checkbox";
  cb.className = "sh-checkbox";
  row.appendChild(cb);
  const info = doc.createElement("div");
  info.className = "sh-item-main";
  const titleBtn = doc.createElement("button");
  titleBtn.type = "button";
  titleBtn.className = "sh-link-btn";
  const strong = doc.createElement("strong");
  titleBtn.appendChild(strong);
  titleBtn.appendChild(doc.createTextNode(""));
  info.appendChild(titleBtn);
  if (withNote) {
    const noteEl = doc.createElement("div");
    noteEl.className = "sh-item-meta";
    info.appendChild(noteEl);
  }
  const badges = doc.createElement("div");
  badges.className = "sh-badge-row";
  info.appendChild(badges);
  row.appendChild(info);
  const dateWrap = doc.createElement("div");
  dateWrap.className = "sh-hw-date-wrap";
  const chip = doc.createElement("span");
  chip.className = "sh-date-chip";
  chip.appendChild(icon.cloneNode(true));
  chip.appendChild(doc.createTextNode(""));
  const dateInput = doc.createElement("input");
  dateInput.type = "date";
  dateInput.className = "sh-date-native sh-date-inline";
  chip.appendChild(dateInput);
  dateWrap.appendChild(chip);
  if (withDue) {
    const clearBtn = doc.createElement("button");
    clearBtn.type = "button";
    clearBtn.className = "sh-date-clear";
    clearBtn.title = "清空截止日期";
    clearBtn.setAttribute("aria-label", "清空截止日期");
    clearBtn.textContent = "×";
    dateWrap.appendChild(clearBtn);
  }
  row.appendChild(dateWrap);
  return row;
}

function buildHwDoneRowTemplate(doc, withLink, withDate) {
  const row = doc.createElement("div");
  row.className = "sh-hw-row is-done";
  const cb = doc.createElement("input");
  cb.type = "checkbox";
  cb.className = "sh-checkbox";
  row.appendChild(cb);
  const info = doc.createElement("div");
  info.className = "sh-item-main";
  if (withLink) {
    const titleBtn = doc.createElement("button");
    titleBtn.type = "button";
    titleBtn.className = "sh-link-btn";
    const strong = doc.createElement("strong");
    titleBtn.appendChild(strong);
    titleBtn.appendChild(doc.createTextNode(""));
    info.appendChild(titleBtn);
  } else {
    const title = doc.createElement("div");
    title.className = "sh-item-title";
    info.appendChild(title);
  }
  if (withDate) {
    const meta = doc.createElement("div");
    meta.className = "sh-item-meta";
    info.appendChild(meta);
  }
  row.appendChild(info);
  return row;
}

function hwTemplateCache() {
  const doc = document;
  let cache = HW_ROW_TEMPLATES.get(doc);
  if (!cache) {
    cache = { icon: null, pill: null, todo: new Map(), done: new Map() };
    HW_ROW_TEMPLATES.set(doc, cache);
  }
  return cache;
}

function getHwTodoTemplate(withNote, withDue) {
  const cache = hwTemplateCache();
  const key = `${withNote ? "note" : "plain"}-${withDue ? "due" : "nodue"}`;
  let template = cache.todo.get(key);
  if (!template) {
    if (!cache.icon) cache.icon = buildHwCalendarIcon(document);
    template = buildHwTodoRowTemplate(document, cache.icon, withNote, withDue);
    cache.todo.set(key, template);
  }
  return { template, cache };
}

function getHwDoneTemplate(withLink, withDate) {
  const cache = hwTemplateCache();
  const key = `${withLink ? "link" : "text"}-${withDate ? "meta" : "plain"}`;
  let template = cache.done.get(key);
  if (!template) {
    template = buildHwDoneRowTemplate(document, withLink, withDate);
    cache.done.set(key, template);
  }
  return template;
}

function newHwPill(cache, tone, label) {
  if (!cache.pill) {
    cache.pill = document.createElement("span");
  }
  const pill = cache.pill.cloneNode(true);
  pill.className = `sh-pill sh-pill-${tone}`;
  pill.textContent = label;
  return pill;
}

async function handleHwToggle(rowEl, cb, entry, store) {
  const { item, kind } = entry;
  if (kind === "todo") {
    // 0ms 乐观勾选 + 失败回滚
    rowEl.classList?.add("is-done");
    let ok = false;
    try {
      ok = await store.toggleHomework(item, true);
    } catch (_) {
      ok = false;
    }
    if (!ok) {
      cb.checked = !!item.completed;
      rowEl.classList?.remove("is-done");
    }
    return;
  }
  rowEl.classList?.remove("is-done");
  let ok = false;
  try {
    ok = await store.toggleHomework(item, false);
  } catch (_) {
    ok = false;
  }
  if (!ok) {
    cb.checked = true;
    rowEl.classList?.add("is-done");
  }
}

async function applyHwDue(liveWrap, item, nextDue, store) {
  const liveInput = liveWrap?.querySelector?.("input[type='date']") || null;
  if (!liveInput) return;
  const liveChip = liveWrap.querySelector?.(".sh-date-chip") || null;
  const liveClear = liveWrap.querySelector?.(".sh-date-clear") || null;
  liveInput.disabled = true;
  liveChip?.classList?.add("is-disabled");
  if (liveClear) liveClear.disabled = true;
  let ok = false;
  try {
    ok = await store.updateHomeworkDue(item, nextDue);
  } catch (_) {
    ok = false;
  } finally {
    if (!ok) liveInput.value = item.due || "";
    liveInput.disabled = false;
    liveChip?.classList?.remove("is-disabled");
    if (liveClear) liveClear.disabled = false;
  }
}

function bindHwRowActions(root, rowEntries, store) {
  const contextFor = (ev) => {
    const rowEl = ev?.target?.closest?.(".sh-hw-row") || null;
    if (!rowEl) return null;
    const key = rowEl.getAttribute?.("data-key") || "";
    const entry = rowEntries.get(key);
    return entry ? { rowEl, entry } : null;
  };

  on(root, "click", (ev) => {
    const ctx = contextFor(ev);
    if (!ctx) return;
    const target = ev.target;
    const clearBtn = target?.closest?.(".sh-date-clear");
    if (clearBtn) {
      applyHwDue(clearBtn.closest?.(".sh-hw-date-wrap"), ctx.entry.item, "", store);
      return;
    }
    const linkBtn = target?.closest?.(".sh-link-btn");
    if (!linkBtn) return;
    const path = linkBtn.getAttribute?.("data-hw-path");
    if (path != null) {
      store.openFile(path);
      return;
    }
    const { item, kind } = ctx.entry;
    store.openFile(kind === "todo" ? (item.linkPath || "作业/00-作业索引.md") : item.linkPath);
  });

  on(root, "change", (ev) => {
    const ctx = contextFor(ev);
    if (!ctx) return;
    const target = ev.target;
    const type = String(target?.type || "").toLowerCase();
    if (type === "checkbox") {
      handleHwToggle(ctx.rowEl, target, ctx.entry, store);
    } else if (type === "date") {
      applyHwDue(target?.closest?.(".sh-hw-date-wrap"), ctx.entry.item, target.value || "", store);
    }
  });
}

export function renderHomeworkBoard(container, store, uiState, callbacks) {
  const { state } = store;
  const today = state.today;
  const hw = state.homeworks;
  const todoAll = hw.todo;
  const doneAll = hw.done;
  const activeTodo = todoAll.filter(x => !x.completed);
  const misplaced = todoAll.filter(x => x.misplaced);
  const totalCount = activeTodo.length + doneAll.length + misplaced.length;
  const doneCount = doneAll.length + misplaced.length;
  const pct = totalCount ? Math.round((doneCount / totalCount) * 100) : 0;
  const dayDiffCache = new Map();
  const daysFromToday = (due) => {
    if (!due) return null;
    let days = dayDiffCache.get(due);
    if (days === undefined) {
      days = diffDays(due, today);
      dayDiffCache.set(due, days);
    }
    return days;
  };

  if (!uiState.hwFilter) uiState.hwFilter = "all"; // "all" | "urgent" | "by-course"
  if (!uiState.hwCourse) uiState.hwCourse = "全部课程";

  const courseNames = ["全部课程", ...Array.from(new Set(activeTodo.map(x => x.course)))];
  if (!courseNames.includes(uiState.hwCourse)) {
    uiState.hwCourse = "全部课程";
  }

  const rowEntries = new Map();
  const root = setKey(el("div", "sh-view sh-hw"), "view-hw");

  // 头部无框单行出版物指标带（接入融合顶栏，降级原塞满徽章的卡片标尺）
  const ruler = el("section", "sh-hw-ruler");
  const rTop = el("div", "sh-card-head");
  const chips = el("div", "sh-badge-row");
  chips.appendChild(el("span", "sh-pill sh-pill-ochre", `待完成 ${activeTodo.length} 项`));
  if (misplaced.length > 0) {
    chips.appendChild(el("span", "sh-pill sh-pill-indigo", `待整理 ${misplaced.length} 项`));
  }
  chips.appendChild(el("span", "sh-pill sh-pill-pine", `已完成 ${doneAll.length} 项`));

  const dated = activeTodo.filter(x => x.due && daysFromToday(x.due) !== null).sort((a, b) => a.due.localeCompare(b.due));
  if (dated.length) {
    const left = daysFromToday(dated[0].due);
    const tag = left === null ? "日期待核" : left < 0 ? `已逾期 ${-left} 天` : left === 0 ? "今日截止" : left === 1 ? "明日截止" : `剩 ${left} 天`;
    chips.appendChild(el("span", "sh-pill sh-pill-cinnabar", `最近截止：${dated[0].due.slice(5)}（${tag}）`));
  }
  rTop.appendChild(chips);

  const rulerRight = el("div", "sh-btn-row sh-hw-ruler-right");
  rulerRight.appendChild(el("span", "sh-muted-tag", totalCount === 0 ? "暂无任务" : `总进度 ${pct}%`));
  if (misplaced.length > 0) {
    const tidyBtn = el("button", "sh-btn sh-btn-pine sh-btn-sm", `${ICONS.archive(13)}<span>一键整理（${misplaced.length}）</span>`);
    tidyBtn.type = "button";
    on(tidyBtn, "click", async () => {
      try {
        await store.tidyCompletedHomeworks();
      } catch (e) {
        store._notify?.(`整理失败：${e?.message || e}`, 4500);
      }
    });
    rulerRight.appendChild(tidyBtn);
  }
  rulerRight.appendChild(el("span", "sh-muted-tag", "·"));
  const openRaw = el("button", "sh-link-btn is-muted", "索引原文 ↗");
  openRaw.type = "button";
  on(openRaw, "click", () => store.openFile("作业/00-作业索引.md"));
  rulerRight.appendChild(openRaw);
  rTop.appendChild(rulerRight);

  ruler.appendChild(rTop);
  ruler.appendChild(el("div", "sh-bar sh-bar-thin", `<div class="sh-bar-fill sh-bar-pine" style="width:${pct}%"></div>`));
  root.appendChild(ruler);

  // 快速录入表单（桌面/移动均按需展开，草稿持久化）
  if (uiState.hwAddOpen) {
    root.appendChild(renderQuickAddForm(store, uiState, callbacks));
  }

  // 筛选条
  const filterRow = setKey(el("div", "sh-filter-row"), "hw-filters");
  for (const [k, l] of [
    ["all", "全部待办"],
    ["urgent", "3日内紧急"],
    ["by-course", "按课程分组"],
  ]) {
    const b = el("button", `sh-chip-btn ${uiState.hwFilter === k ? "is-active" : ""}`, l);
    b.type = "button";
    on(b, "click", () => {
      uiState.hwFilter = k;
      callbacks.rerender();
    });
    filterRow.appendChild(b);
  }

  const sel = document.createElement("select");
  sel.className = "sh-select";
  setKey(sel, "hw-course-sel");
  for (const cn of courseNames) {
    const o = document.createElement("option");
    o.value = cn;
    o.textContent = cn;
    if (uiState.hwCourse === cn) o.selected = true;
    sel.appendChild(o);
  }
  on(sel, "change", (ev) => {
    uiState.hwCourse = (ev?.currentTarget || sel).value;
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
    list = list.filter(x => {
      const left = daysFromToday(x.due);
      return left !== null && left <= 3;
    });
  }
  list.sort((a, b) => (a.due || "9999").localeCompare(b.due || "9999"));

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
      for (const it of items) sec.appendChild(renderHwItem(it, daysFromToday, rowEntries));
      root.appendChild(sec);
    }
  } else {
    const sec = el("section", "sh-card");
    sec.appendChild(el("div", "sh-card-head", `<div class="sh-card-title">${ICONS.checkSquare(15)}<span>待完成清单（勾选即自动归档至已完成）</span></div>`));
    for (const it of list) sec.appendChild(renderHwItem(it, daysFromToday, rowEntries));
    root.appendChild(sec);
  }

  // 待整理（待完成区已勾选，独立分组始终可见，不受已完成 15 条截断影响）
  if (misplaced.length > 0) {
    const misplacedSec = el("section", "sh-card sh-hw-misplaced");
    misplacedSec.appendChild(
      el(
        "div",
        "sh-card-head",
        `<div class="sh-card-title">${ICONS.archive(15)}<span>待整理（待完成区已勾选，${misplaced.length} 项）</span></div>`
      )
    );
    misplacedSec.appendChild(
      el("div", "sh-item-meta", "在待完成区已勾选，可反勾恢复或一键整理归档")
    );
    const misplacedList = el("div", "sh-done-list");
    for (const it of misplaced) {
      misplacedList.appendChild(renderDoneHwRow(it, rowEntries, "取消勾选将恢复为待完成"));
    }
    misplacedSec.appendChild(misplacedList);
    root.appendChild(misplacedSec);
  }

  // 已完成折叠预览（持久化展开状态、恢复内链、支持超 15 条展开全部）
  const doneSec = setKey(el("details", "sh-card sh-details"), "hw-done-sec");
  if (uiState.hwDoneOpen) doneSec.open = true;
  on(doneSec, "toggle", (ev) => {
    uiState.hwDoneOpen = Boolean((ev?.currentTarget || doneSec).open);
  });
  doneSec.appendChild(el("summary", "sh-details-sum", `已完成记录（${doneAll.length} 项）`));
  const doneList = el("div", "sh-done-list");

  const showAllDone = Boolean(uiState.hwDoneShowAll);
  const shownDone = showAllDone ? doneAll : doneAll.slice(0, 15);
  for (const it of shownDone) {
    doneList.appendChild(renderDoneHwRow(it, rowEntries, "取消勾选将移回 ## 待完成"));
  }

  if (doneAll.length > 15) {
    const moreBtn = el(
      "button",
      "sh-btn sh-btn-ghost sh-btn-sm sh-mt-xs",
      showAllDone ? "仅显示最近 15 条" : `展开全部已完成（共 ${doneAll.length} 项）`
    );
    moreBtn.type = "button";
    on(moreBtn, "click", () => {
      uiState.hwDoneShowAll = !showAllDone;
      callbacks.rerender();
    });
    doneList.appendChild(moreBtn);
  }

  doneSec.appendChild(doneList);
  root.appendChild(doneSec);

  bindHwRowActions(root, rowEntries, store);
  container.appendChild(root);
}

function renderDoneHwRow(it, rowEntries, checkboxTitle) {
  const template = getHwDoneTemplate(Boolean(it.linkPath), Boolean(it.doneDate));
  const row = template.cloneNode(true);
  const rowKey = `hw-done-${it.lineIndex}-${it.title}`;
  rowEntries.set(rowKey, { kind: "done", item: it });
  row.setAttribute("data-key", rowKey);

  const cb = row.firstElementChild;
  cb.checked = true;
  cb.title = checkboxTitle;
  const info = cb.nextElementSibling;
  const first = info.firstElementChild;
  if (it.linkPath) {
    const strong = first.firstElementChild;
    strong.textContent = it.course || "";
    strong.nextSibling.textContent = `｜${it.title || ""}`;
  } else {
    first.textContent = `${it.course || ""}｜${it.title || ""}`;
  }
  if (it.doneDate) {
    first.nextElementSibling.textContent = `完成于 ${it.doneDate}`;
  }
  return row;
}

function renderHwItem(hw, daysFromToday, rowEntries) {
  const left = daysFromToday(hw.due);
  const { template, cache } = getHwTodoTemplate(Boolean(hw.note), Boolean(hw.due));
  const row = template.cloneNode(true);
  const rowKey = `hw-todo-${hw.lineIndex}-${hw.title}`;
  rowEntries.set(rowKey, { kind: "todo", item: hw });
  row.setAttribute("data-key", rowKey);

  const info = row.firstElementChild.nextElementSibling;
  const titleBtn = info.firstElementChild;
  const strong = titleBtn.firstElementChild;
  strong.textContent = hw.course || "";
  strong.nextSibling.textContent = `｜${hw.title || ""}`;

  let cursor = titleBtn.nextElementSibling;
  if (hw.note) {
    appendRichNote(cursor, hw.note);
    cursor = cursor.nextElementSibling;
  }

  const badges = cursor;
  if (hw.due) {
    const tone = left !== null && left <= 2 ? "cinnabar" : "ochre";
    const tag = left === null ? "日期待核" : left < 0 ? `逾期 ${-left} 天` : left === 0 ? "今日截止" : left === 1 ? "明日截止" : `剩 ${left} 天`;
    badges.appendChild(newHwPill(cache, tone, `${hw.due} · ${tag}`));
  }
  for (const b of hw.badges) {
    badges.appendChild(newHwPill(cache, b.tone, String(b.label || "")));
  }

  const dateWrap = info.nextElementSibling;
  const isUrgentDue = Boolean(hw.due && left !== null && left <= 2);
  const dateChip = dateWrap.firstElementChild;
  dateChip.className = `sh-date-chip${hw.due ? (isUrgentDue ? " is-urgent" : "") : " is-empty"}`;
  dateChip.firstElementChild.nextSibling.textContent = hw.due ? hw.due.slice(5) : "设截止";
  const dateInput = dateChip.lastElementChild;
  dateInput.value = hw.due || "";
  dateInput.title = hw.due ? `修改截止日期（当前 ${hw.due}）` : "设置截止日期";
  dateInput.setAttribute("aria-label", hw.due ? `修改截止日期，当前 ${hw.due}` : "设置截止日期");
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
    inp.value = draft[field] || "";
    inp.addEventListener("input", () => {
      draft[field] = inp.value;
    });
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
    let ok = false;
    try {
      ok = await store.addHomework({
        course: String(fd.get("course") || ""),
        title: String(fd.get("title") || ""),
        due: String(fd.get("due") || ""),
        note: String(fd.get("note") || ""),
        linkPath: String(fd.get("linkPath") || ""),
      });
    } catch (e) {
      ok = false;
      store._notify?.(`新增作业失败：${e?.message || e}`, 4500);
    }
    if (ok) {
      uiState.hwDraft = { course: "", title: "", due: "", note: "", linkPath: "" };
      uiState.hwAddOpen = false;
      callbacks.rerender();
    }
  });
  return form;
}
