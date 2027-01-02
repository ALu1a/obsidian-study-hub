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
          on(btn, "click", () => store.openFile(resolved));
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
      on(btn, "click", () => store.openFile(target));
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
  const todoAll = hw.todo;
  const doneAll = hw.done;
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

  const dated = activeTodo.filter(x => x.due).sort((a, b) => a.due.localeCompare(b.due));
  if (dated.length) {
    const left = diffDays(dated[0].due, today);
    const tag = left < 0 ? `已逾期 ${-left} 天` : left === 0 ? "今日截止" : left === 1 ? "明日截止" : `剩 ${left} 天`;
    chips.appendChild(el("span", "sh-pill sh-pill-cinnabar", `最近截止：${dated[0].due.slice(5)}（${tag}）`));
  }
  rTop.appendChild(chips);

  const rulerRight = el("div", "sh-btn-row sh-hw-ruler-right");
  rulerRight.appendChild(el("span", "sh-muted-tag", totalCount === 0 ? "暂无任务" : `总进度 ${pct}%`));
  if (misplaced.length > 0) {
    const tidyBtn = el("button", "sh-btn sh-btn-pine sh-btn-sm", `${ICONS.archive(13)}<span>一键整理（${misplaced.length}）</span>`);
    tidyBtn.type = "button";
    on(tidyBtn, "click", () => store.tidyCompletedHomeworks());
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
    list = list.filter(x => x.due && diffDays(x.due, today) <= 3);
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
      for (const it of items) sec.appendChild(renderHwItem(it, today, store));
      root.appendChild(sec);
    }
  } else {
    const sec = el("section", "sh-card");
    sec.appendChild(el("div", "sh-card-head", `<div class="sh-card-title">${ICONS.checkSquare(15)}<span>待完成清单（勾选即自动归档至已完成）</span></div>`));
    for (const it of list) sec.appendChild(renderHwItem(it, today, store));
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
      misplacedList.appendChild(renderDoneHwRow(it, store, "取消勾选将恢复为待完成"));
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
    doneList.appendChild(renderDoneHwRow(it, store, "取消勾选将移回 ## 待完成"));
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

  container.appendChild(root);
}

function renderDoneHwRow(it, store, checkboxTitle) {
  const row = setKey(el("div", "sh-hw-row is-done"), `hw-done-${it.lineIndex}-${it.title}`);
  const cb = document.createElement("input");
  cb.type = "checkbox";
  cb.className = "sh-checkbox";
  cb.checked = true;
  cb.title = checkboxTitle;
  on(cb, "change", async (ev) => {
    const liveCb = ev?.currentTarget || cb;
    const liveRow = liveCb.closest?.(".sh-hw-row") || row;
    liveRow.classList?.remove("is-done");
    let ok = false;
    try {
      ok = await store.toggleHomework(it, false);
    } catch (_) {
      ok = false;
    }
    if (!ok) {
      liveCb.checked = true;
      liveRow.classList?.add("is-done");
    }
  });
  row.appendChild(cb);

  const info = el("div", "sh-item-main");
  if (it.linkPath) {
    const tBtn = el("button", "sh-link-btn", `<strong>${escapeHtml(it.course)}</strong>｜${escapeHtml(it.title)}`);
    tBtn.type = "button";
    on(tBtn, "click", () => store.openFile(it.linkPath));
    info.appendChild(tBtn);
  } else {
    info.appendChild(el("div", "sh-item-title", `${escapeHtml(it.course)}｜${escapeHtml(it.title)}`));
  }
  if (it.doneDate) {
    info.appendChild(el("div", "sh-item-meta", `完成于 ${escapeHtml(it.doneDate)}`));
  }
  row.appendChild(info);
  return row;
}

function renderHwItem(hw, today, store) {
  const left = hw.due ? diffDays(hw.due, today) : null;
  const row = setKey(el("div", "sh-hw-row"), `hw-todo-${hw.lineIndex}-${hw.title}`);

  const cb = document.createElement("input");
  cb.type = "checkbox";
  cb.className = "sh-checkbox";
  // 0ms 乐观勾选 + 失败回滚
  on(cb, "change", async (ev) => {
    const liveCb = ev?.currentTarget || cb;
    const liveRow = liveCb.closest?.(".sh-hw-row") || row;
    liveRow.classList?.add("is-done");
    let ok = false;
    try {
      ok = await store.toggleHomework(hw, true);
    } catch (_) {
      ok = false;
    }
    if (!ok) {
      liveCb.checked = !!hw.completed;
      liveRow.classList?.remove("is-done");
    }
  });
  row.appendChild(cb);

  const info = el("div", "sh-item-main");
  const tBtn = el("button", "sh-link-btn", `<strong>${escapeHtml(hw.course)}</strong>｜${escapeHtml(hw.title)}`);
  tBtn.type = "button";
  on(tBtn, "click", () => store.openFile(hw.linkPath || "作业/00-作业索引.md"));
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

  const dateWrap = el("div", "sh-hw-date-wrap");
  const isUrgentDue = Boolean(hw.due && left !== null && left <= 2);
  const dateChip = el(
    "span",
    `sh-date-chip${hw.due ? (isUrgentDue ? " is-urgent" : "") : " is-empty"}`
  );
  const chipLabel = hw.due ? hw.due.slice(5) : "设截止";
  dateChip.innerHTML = `${ICONS.calendar(12)}<span class="sh-date-chip-text">${escapeHtml(chipLabel)}</span>`;

  const dateInput = document.createElement("input");
  dateInput.type = "date";
  dateInput.className = "sh-date-native sh-date-inline";
  dateInput.value = hw.due || "";
  dateInput.title = hw.due ? `修改截止日期（当前 ${hw.due}）` : "设置截止日期";
  dateInput.setAttribute("aria-label", hw.due ? `修改截止日期，当前 ${hw.due}` : "设置截止日期");
  dateChip.appendChild(dateInput);
  dateWrap.appendChild(dateChip);

  let clearBtn = null;
  if (hw.due) {
    clearBtn = document.createElement("button");
    clearBtn.type = "button";
    clearBtn.className = "sh-date-clear";
    clearBtn.title = "清空截止日期";
    clearBtn.setAttribute("aria-label", "清空截止日期");
    clearBtn.textContent = "×";
    dateWrap.appendChild(clearBtn);
  }

  async function applyDue(nextDue, ev) {
    const liveWrap = ev?.currentTarget?.closest?.(".sh-hw-date-wrap") || null;
    const liveInput = liveWrap?.querySelector?.("input[type='date']") || dateInput;
    const liveChip = liveWrap?.querySelector?.(".sh-date-chip") || dateChip;
    const liveClear = liveWrap?.querySelector?.(".sh-date-clear") || clearBtn;
    liveInput.disabled = true;
    liveChip.classList?.add("is-disabled");
    if (liveClear) liveClear.disabled = true;
    let ok = false;
    try {
      ok = await store.updateHomeworkDue(hw, nextDue);
    } catch (_) {
      ok = false;
    } finally {
      if (!ok) liveInput.value = hw.due || "";
      liveInput.disabled = false;
      liveChip.classList?.remove("is-disabled");
      if (liveClear) liveClear.disabled = false;
    }
  }

  on(dateInput, "change", (ev) => {
    const liveInput = ev?.currentTarget || dateInput;
    applyDue(liveInput.value || "", ev);
  });
  if (clearBtn) {
    on(clearBtn, "click", (ev) => {
      applyDue("", ev);
    });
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
    inp.value = draft[field] || "";
    on(inp, "input", (ev) => {
      draft[field] = (ev?.currentTarget || inp).value;
    });
  }

  const btns = el("div", "sh-btn-row");
  const sub = el("button", "sh-btn sh-btn-primary sh-btn-sm", "写入待完成清单");
  sub.type = "submit";
  const cancel = el("button", "sh-btn sh-btn-ghost sh-btn-sm", "取消");
  cancel.type = "button";
  on(cancel, "click", () => {
    uiState.hwAddOpen = false;
    callbacks.rerender();
  });
  btns.appendChild(sub);
  btns.appendChild(cancel);
  form.appendChild(btns);

  on(form, "submit", async (ev) => {
    ev.preventDefault();
    const liveForm = ev?.currentTarget || form;
    const fd = new FormData(liveForm);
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
