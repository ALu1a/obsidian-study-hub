// 视图 2：28 考研周度看板（Kaoyan Hub）
// P1 重构：顶区单行融合执行台（默认静默三符备注 + 周度文档轻菜单）+ 左栏 1.35fr 极简双行灯树（文字底线筛选 + 点击微操作）+ 右栏 1fr 实体 WIP<=2 双槽位与默认折叠手风琴

import { ICONS } from "../icons.js";
import {
  computeKaoyanSummary,
  buildKaoyanContextText,
  setKaoyanPaperMarksInState,
  KAOYAN_WEEK_MODES,
  KAOYAN_POINT_STATUSES,
} from "../core.js";
import { el, on, setKey, escapeHtml, alertSvg } from "./shared.js";

function formatDueWeek(weekNum) {
  if (weekNum === null || weekNum === undefined) return "";
  return `W${String(weekNum).padStart(2, "0")}`;
}

function formatWeekDateRange(cw) {
  if (cw.start && cw.end) return `${cw.start.slice(5)}–${cw.end.slice(5)}`;
  if (cw.start) return `${cw.start.slice(5)} 起`;
  return "";
}

async function copyTextSafe(text, store, okMsg = "已复制本周考研上下文，可直接粘贴给 AI") {
  try {
    if (typeof navigator !== "undefined" && navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
      await navigator.clipboard.writeText(text);
      store._notify(okMsg);
      return true;
    }
  } catch (_) {
    // fallback below
  }
  try {
    if (typeof document !== "undefined" && typeof document.execCommand === "function") {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.setAttribute("readonly", "");
      ta.style.position = "fixed";
      ta.style.left = "-9999px";
      ta.style.top = "0";
      ta.style.opacity = "0";
      ta.style.pointerEvents = "none";
      document.body.appendChild(ta);
      let ok = false;
      try {
        ta.select();
        if (typeof ta.setSelectionRange === "function") {
          ta.setSelectionRange(0, text.length);
        }
        ok = document.execCommand("copy");
      } finally {
        ta.remove();
      }
      if (ok) {
        store._notify(okMsg);
        return true;
      }
    }
  } catch (_) {
    // ignore
  }
  store._notify("当前环境不支持自动剪贴板，请直接查看 考研/data/kaoyan-state.json", 5000);
  return false;
}

function openWeeklyDoc(store, path, label) {
  if (!path) return;
  if (typeof store.hasFile === "function" && !store.hasFile(path)) {
    store._notify(`${label}尚未生成（${path}）`, 4000);
    return;
  }
  store.openFile(path);
}

export function renderKaoyanHub(container, store, uiState, callbacks) {
  const { state } = store;
  const today = state.today;
  const root = setKey(el("div", "sh-view sh-ky"), "view-ky");

  const summary = computeKaoyanSummary(state.kaoyanState, today);
  const readError = state.readFailedPaths?.["考研/data/kaoyan-state.json"] || "";

  if (!summary) {
    const emptyCard = el("section", "sh-card");
    const emptyMsg = readError
      ? `考研状态文件读取损坏或受阻（已进入只读保护）：考研/data/kaoyan-state.json（${readError}）`
      : state.kaoyanState && state.kaoyanState.enabled === false
        ? "考研模块当前已停用（考研/data/kaoyan-state.json 中 enabled 为 false）。"
        : "尚未检测到考研状态文件（考研/data/kaoyan-state.json）。";
    emptyCard.appendChild(el("div", "sh-empty", escapeHtml(emptyMsg)));
    const openIdxBtn = el("button", "sh-btn sh-btn-primary sh-btn-sm", "打开考研索引");
    openIdxBtn.type = "button";
    openIdxBtn.addEventListener("click", () => store.openFile("考研/00-考研索引.md"));
    emptyCard.appendChild(openIdxBtn);
    root.appendChild(emptyCard);
    container.appendChild(root);
    return;
  }

  if (readError) {
    root.appendChild(
      el(
        "div",
        "sh-ky-wip-banner",
        `<span class="sh-alert-text">${alertSvg(14)}<span>考研/data/kaoyan-state.json 读取异常，已进入只读保护，暂禁写入：${escapeHtml(readError)}</span></span>`
      )
    );
  }

  const cw = summary.currentWeek;
  const roadmapPath = summary.links?.roadmap || "考研/planning/02_阶段规划与复盘.md";
  const schoolPath = summary.links?.school || "考研/planning/01_择校与考纲档案.md";

  // 纸面三符备注草稿与编辑态管理（默认静默只读行，点击才展开输入框）
  const basePaperMarks = cw.paper_marks || "";
  if (
    uiState.kyMarksDraft &&
    (uiState.kyMarksDraft.weekId !== cw.week_id || uiState.kyMarksDraft.base !== basePaperMarks)
  ) {
    uiState.kyMarksDraft = null;
  }
  const initialMarksVal = uiState.kyMarksDraft ? uiState.kyMarksDraft.value : basePaperMarks;
  const isEditingMarks = Boolean(uiState.kyMarksEditing || uiState.kyMarksDraft);
  let marksIn = null;
  let saveMarksBtn = null;
  let marksSaving = false;

  const getLiveMarksControls = (ev) => {
    const wrap = ev?.currentTarget?.closest?.(".sh-ky-marks-row") || null;
    return {
      input: wrap?.querySelector?.("input") || marksIn,
      saveBtn: wrap?.querySelector?.("[data-role='ky-marks-save']") || saveMarksBtn,
    };
  };

  const syncMarksDirtyStyle = (ev) => {
    const { input, saveBtn } = getLiveMarksControls(ev);
    if (!input || !saveBtn) return;
    const isDirty = String(input.value || "").trim() !== basePaperMarks;
    if (typeof saveMarksBtn?.classList?.toggle === "function" && typeof saveBtn.classList?.toggle === "function") {
      saveBtn.classList.toggle("sh-btn-primary", isDirty);
      saveBtn.classList.toggle("sh-btn-ghost", !isDirty);
    } else if (saveBtn.classList) {
      if (isDirty) {
        saveBtn.classList.add?.("sh-btn-primary");
        saveBtn.classList.remove?.("sh-btn-ghost");
      } else {
        saveBtn.classList.add?.("sh-btn-ghost");
        saveBtn.classList.remove?.("sh-btn-primary");
      }
    }
  };

  const saveMarks = async (ev) => {
    const { input } = getLiveMarksControls(ev);
    if (!input || marksSaving) return false;
    const val = String(input.value || "").trim().slice(0, 200);
    if (val === basePaperMarks) {
      uiState.kyMarksDraft = null;
      uiState.kyMarksEditing = false;
      callbacks.rerender();
      return false;
    }
    marksSaving = true;
    try {
      const ok = await store.saveKaoyanPaperMarks(val);
      if (ok) {
        uiState.kyMarksDraft = null;
        uiState.kyMarksEditing = false;
      }
      return ok;
    } finally {
      marksSaving = false;
    }
  };

  const triggerCopyContext = (ev) => {
    const liveWrap = ev?.currentTarget?.closest?.(".sh-ky-hero")?.querySelector?.(".sh-ky-marks-row");
    const liveInput = liveWrap?.querySelector?.("input") || marksIn;
    const liveMarks = liveInput
      ? String(liveInput.value || "").trim().slice(0, 200)
      : (uiState.kyMarksDraft ? String(uiState.kyMarksDraft.value || "").trim().slice(0, 200) : basePaperMarks);
    const stateForCopy = liveMarks !== basePaperMarks
      ? setKaoyanPaperMarksInState(state.kaoyanState, liveMarks).state
      : state.kaoyanState;
    const ctxText = buildKaoyanContextText(stateForCopy, today);
    copyTextSafe(ctxText, store);
    if (liveMarks !== basePaperMarks && liveInput) {
      saveMarks(ev);
    }
  };

  // ==========================================================================
  // 顶区（执行台）：本周推进主卡（单行融合头 + 3px 进度条 + 3–5 条清单 + 静默三符备注）
  // ==========================================================================
  const weekCard = setKey(el("section", "sh-card sh-ky-hero"), "ky-week-card");
  const dateRange = formatWeekDateRange(cw);
  const weekTitle = !cw.label || cw.label === cw.week_id
    ? cw.week_id
    : (cw.label.includes(cw.week_id) ? cw.label : `${cw.week_id} · ${cw.label}`);

  const weekHead = el("div", "sh-card-head sh-ky-week-head");
  const titleSide = el("div", "sh-ky-head-left");
  const examDaysTxt = summary.examDaysLeft !== null && summary.examDaysLeft >= 0
    ? ` · 距初试 D-${summary.examDaysLeft}`
    : "";
  titleSide.innerHTML = `
    <div class="sh-card-title sh-cc-focus-title">${escapeHtml(summary.title)} · ${escapeHtml(weekTitle)}</div>
    <div class="sh-muted-tag">${escapeHtml(dateRange)}${escapeHtml(examDaysTxt)}</div>
  `;
  weekHead.appendChild(titleSide);

  const ctrlSide = el("div", "sh-ky-head-controls");
  const modeSeg = el("div", "sh-seg");
  for (const m of KAOYAN_WEEK_MODES) {
    const btn = el("button", `sh-seg-btn ${cw.mode === m.key ? "is-active" : ""}`, m.label);
    btn.type = "button";
    btn.title = m.desc;
    on(btn, "click", () => {
      if (cw.mode === m.key) return;
      store.setKaoyanWeekMode(m.key);
    });
    modeSeg.appendChild(btn);
  }
  ctrlSide.appendChild(modeSeg);

  const examBtn = el("button", "sh-btn sh-btn-ghost sh-btn-sm", `${ICONS.fileText(13)}<span>${escapeHtml(cw.week_id)} 周测卷</span>`);
  examBtn.type = "button";
  on(examBtn, "click", () => openWeeklyDoc(store, cw.exam_path, `${cw.week_id} 周测卷`));
  ctrlSide.appendChild(examBtn);

  // 低频操作收进「周度文档 ▾」轻菜单
  const docMenu = el("details", "sh-menu");
  docMenu.appendChild(el("summary", "sh-btn sh-btn-ghost sh-btn-sm sh-menu-trigger", "周度文档 ▾"));
  const menuPanel = el("div", "sh-menu-panel");
  const addMenuItem = (label, fn) => {
    const mi = el("button", "sh-menu-item", escapeHtml(label));
    mi.type = "button";
    on(mi, "click", (ev) => {
      const liveMenu = ev?.currentTarget?.closest?.("details.sh-menu") || docMenu;
      if (liveMenu) liveMenu.open = false;
      fn(ev);
    });
    menuPanel.appendChild(mi);
  };
  addMenuItem(`${cw.week_id} 归档报告`, () => openWeeklyDoc(store, cw.report_path, `${cw.week_id} 归档报告`));
  addMenuItem("复制上下文", triggerCopyContext);
  addMenuItem("阶段规划与复盘", () => store.openFile(roadmapPath));
  addMenuItem("择校与考纲档案", () => store.openFile(schoolPath));
  docMenu.appendChild(menuPanel);
  ctrlSide.appendChild(docMenu);

  weekHead.appendChild(ctrlSide);
  weekCard.appendChild(weekHead);

  // 极细 3px 进度条 + 非默认档位/临近节点轻提示
  let kyProgressFillEl = null;
  if (cw.checklistTotal > 0) {
    weekCard.appendChild(
      el(
        "div",
        "sh-progress-row",
        `<span>本周章节推进</span><span>${cw.checklistDone} / ${cw.checklistTotal}（${cw.checklistPct}%）</span>`
      )
    );
    const barWrap = el("div", "sh-bar sh-bar-thin");
    kyProgressFillEl = el("div", "sh-bar-fill sh-bar-fill-kaoyan");
    kyProgressFillEl.style.width = `${cw.checklistPct}%`;
    barWrap.appendChild(kyProgressFillEl);
    weekCard.appendChild(barWrap);
  }

  if (cw.mode !== "full") {
    weekCard.appendChild(el("div", "sh-muted-line", `${cw.modeMeta.label}：${cw.modeMeta.desc}`));
  }

  for (const note of summary.upcomingNotes) {
    const prefix = note.isActiveNow ? "进行中" : `${note.daysUntil} 天后`;
    const span = note.end !== note.start ? `${note.start.slice(5)}–${note.end.slice(5)}` : note.start.slice(5);
    weekCard.appendChild(
      el(
        "div",
        "sh-ky-note-banner",
        `${ICONS.calendar(13)}<span><strong>${escapeHtml(prefix)} · ${escapeHtml(note.title)}</strong>（${escapeHtml(span)}）${note.note ? `：${escapeHtml(note.note)}` : ""}</span>`
      )
    );
  }

  if (cw.checklistTotal > 0) {
    const listEl = setKey(el("div", "sh-ky-checklist"), "ky-checklist");
    for (const item of cw.checklist) {
      const row = setKey(el("label", `sh-hw-row sh-ky-check-row ${item.done ? "is-done" : ""}`), `ky-item-${item.id}`);
      const cb = document.createElement("input");
      cb.type = "checkbox";
      cb.className = "sh-checkbox";
      cb.checked = Boolean(item.done);
      // 0ms 乐观更新 + 失败回滚（始终通过 ev.currentTarget 定位复用后的真实 DOM，避免旧草稿闭包）
      on(cb, "change", async (ev) => {
        const liveCb = ev?.currentTarget || cb;
        const liveRow = liveCb.closest?.(".sh-hw-row") || row;
        const liveCard = liveRow?.closest?.(".sh-card") || weekCard;
        const liveBar = liveCard?.querySelector?.(".sh-bar-fill-kaoyan") || kyProgressFillEl;
        const livePctEl = liveCard?.querySelector?.(".sh-progress-row > span:last-child") || null;
        const nextDone = Boolean(liveCb.checked);
        const prevPct = cw.checklistPct;
        const prevCountText = `${cw.checklistDone} / ${cw.checklistTotal}（${cw.checklistPct}%）`;
        liveRow.classList?.toggle("is-done", nextDone);
        if (cw.checklistTotal > 0) {
          const delta = nextDone === Boolean(item.done) ? 0 : (nextDone ? 1 : -1);
          const optDone = Math.max(0, Math.min(cw.checklistTotal, cw.checklistDone + delta));
          const optPct = Math.round((optDone / cw.checklistTotal) * 100);
          if (liveBar) liveBar.style.width = `${optPct}%`;
          if (livePctEl) livePctEl.textContent = `${optDone} / ${cw.checklistTotal}（${optPct}%）`;
        }
        let ok = false;
        try {
          ok = await store.toggleKaoyanChecklistItem(item.id, nextDone);
        } catch (_) {
          ok = false;
        }
        if (!ok) {
          liveCb.checked = Boolean(item.done);
          liveRow.classList?.toggle("is-done", Boolean(item.done));
          if (liveBar) liveBar.style.width = `${prevPct}%`;
          if (livePctEl) livePctEl.textContent = prevCountText;
        }
      });
      row.appendChild(cb);

      const main = el("div", "sh-item-main sh-inline-row");
      main.innerHTML = `<span class="sh-item-title">${escapeHtml(item.text)}</span><span class="sh-muted-tag">${escapeHtml(item.subject)}</span>`;
      row.appendChild(main);
      listEl.appendChild(row);
    }
    weekCard.appendChild(listEl);
  } else {
    weekCard.appendChild(
      el("div", "sh-empty", "本周 3–5 条章节任务待周初确定（仅精确到章/节，不切分到每天）。")
    );
  }

  // 纸面三符备注：默认静默只读行，点击才原地展开编辑框与保存按钮
  const marksWrap = setKey(el("div", "sh-ky-marks-row"), "ky-marks-row");
  if (!isEditingMarks) {
    const readBtn = el(
      "button",
      `sh-ky-marks-readonly ${basePaperMarks ? "" : "is-empty"}`,
      basePaperMarks
        ? `${ICONS.pen(12)}<span class="sh-ky-marks-text">纸面三符：${escapeHtml(basePaperMarks)}</span><span class="sh-muted-tag">编辑</span>`
        : `${ICONS.pen(12)}<span>+ 添加纸面三符备注（×/△/☆ 反哺周六出卷）</span>`
    );
    readBtn.type = "button";
    on(readBtn, "click", () => {
      uiState.kyMarksEditing = true;
      callbacks.rerender();
    });
    marksWrap.appendChild(readBtn);
  } else {
    marksIn = document.createElement("input");
    marksIn.type = "text";
    marksIn.className = "sh-input sh-flex-1";
    setKey(marksIn, "ky-marks-input");
    marksIn.maxLength = 200;
    marksIn.value = initialMarksVal;
    marksIn.placeholder = "纸面 ×/☆ 母题提示（如 1.4× 思路卡死，1.9☆ 陷阱），留空可清空";
    marksIn.setAttribute("aria-label", "本周纸面三符母题提示");

    on(marksIn, "input", (ev) => {
      const liveIn = ev?.currentTarget || marksIn;
      const curVal = String(liveIn.value || "");
      if (curVal.trim() === basePaperMarks) {
        uiState.kyMarksDraft = null;
      } else {
        uiState.kyMarksDraft = { weekId: cw.week_id, base: basePaperMarks, value: curVal };
      }
      syncMarksDirtyStyle(ev);
    });
    on(marksIn, "keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        saveMarks(e);
      } else if (e.key === "Escape") {
        uiState.kyMarksDraft = null;
        uiState.kyMarksEditing = false;
        callbacks.rerender();
      }
    });
    marksWrap.appendChild(marksIn);

    saveMarksBtn = el("button", "sh-btn sh-btn-ghost sh-btn-sm", `${ICONS.pen(12)}<span>保存备注</span>`);
    saveMarksBtn.type = "button";
    saveMarksBtn.setAttribute?.("data-role", "ky-marks-save");
    on(saveMarksBtn, "click", (ev) => saveMarks(ev));
    syncMarksDirtyStyle();
    marksWrap.appendChild(saveMarksBtn);

    const cancelMarksBtn = el("button", "sh-btn sh-btn-ghost sh-btn-sm", "取消");
    cancelMarksBtn.type = "button";
    on(cancelMarksBtn, "click", () => {
      uiState.kyMarksDraft = null;
      uiState.kyMarksEditing = false;
      callbacks.rerender();
    });
    marksWrap.appendChild(cancelMarksBtn);
  }
  weekCard.appendChild(marksWrap);
  root.appendChild(weekCard);

  // ==========================================================================
  // 双栏主体：左栏 1.35fr（考纲灯树） / 右栏 1fr（实体 WIP ≤ 2 双槽位 + 折叠手风琴）
  // ==========================================================================
  const split = setKey(el("div", "sh-ky-split"), "ky-split");
  const leftCol = setKey(el("div", "sh-col"), "ky-left");
  const rightCol = setKey(el("div", "sh-col"), "ky-right");

  // --- 左栏：考纲状态灯树 ---
  const treeCard = setKey(el("section", "sh-card"), "ky-tree");
  const tHead = el("div", "sh-card-head");
  tHead.appendChild(el("div", "sh-card-title", `考纲灯树（${summary.totals.total}）`));
  tHead.appendChild(el("span", "sh-muted-tag", `绿灯 ${summary.totals.green}/${summary.totals.total}（${summary.totals.greenPct}%）`));
  treeCard.appendChild(tHead);

  if (!uiState.kyLampFilter || (uiState.kyLampFilter !== "all" && !summary.totals[uiState.kyLampFilter])) {
    uiState.kyLampFilter = "all";
  }

  if (summary.totals.total > 0) {
    treeCard.appendChild(
      el("div", "sh-bar sh-bar-thin", `<div class="sh-bar-fill sh-bar-pine" style="width:${summary.totals.greenPct}%"></div>`)
    );

    // 极简文字底线筛选器（彻底取消 6 枚胶囊）
    const lampTabs = el("div", "sh-underline-tabs");
    const filterDefs = [
      ["all", `全部 ${summary.totals.total}`, ""],
      ["deep_red", `极危 ${summary.totals.deep_red}`, "deepred"],
      ["red", `红灯 ${summary.totals.red}`, "cinnabar"],
      ["yellow", `黄灯 ${summary.totals.yellow}`, "ochre"],
      ["green", `绿灯 ${summary.totals.green}`, "pine"],
      ["untested", `未测 ${summary.totals.untested}`, "muted"],
    ];
    for (const [fKey, fLabel, dotTone] of filterDefs) {
      if (fKey !== "all" && summary.totals[fKey] === 0) continue;
      const dotHtml = dotTone ? `<span class="sh-ky-lamp sh-ky-lamp-${dotTone}" aria-hidden="true"></span>` : "";
      const tab = el("button", `sh-underline-tab ${uiState.kyLampFilter === fKey ? "is-active" : ""}`, `${dotHtml}<span>${fLabel}</span>`);
      tab.type = "button";
      on(tab, "click", () => {
        if (uiState.kyLampFilter === fKey) return;
        uiState.kyLampFilter = fKey;
        uiState.kyFilterChOpen = {};
        callbacks.rerender();
      });
      lampTabs.appendChild(tab);
    }
    treeCard.appendChild(lampTabs);

    let renderedChapters = 0;
    for (const ch of summary.syllabus) {
      const visiblePoints = uiState.kyLampFilter === "all"
        ? ch.points
        : ch.points.filter(p => p.status === uiState.kyLampFilter);
      if (!visiblePoints.length) continue;
      renderedChapters++;

      const details = setKey(el("details", "sh-details sh-ky-chapter"), `ky-ch-${ch.id}`);
      const isFiltered = uiState.kyLampFilter !== "all";
      const openStateKey = `kyChOpen_${ch.id}`;
      if (isFiltered) {
        const filterMap = uiState.kyFilterChOpen || {};
        details.open = filterMap[ch.id] !== undefined ? Boolean(filterMap[ch.id]) : true;
      } else {
        details.open = uiState[openStateKey] !== undefined ? Boolean(uiState[openStateKey]) : ch.hasAlert;
      }

      const sumEl = el("summary", "sh-details-sum sh-ky-ch-sum");
      const sumLeft = el("span", "sh-ky-ch-title");
      sumLeft.innerHTML = `<span class="sh-ky-ch-chevron" aria-hidden="true">▸</span><span>${escapeHtml(ch.subject)} · ${escapeHtml(ch.title)}</span>`;
      const sumCounts = [];
      if (ch.counts.deep_red > 0) sumCounts.push(`<span class="sh-tone-text-cinnabar">极危 ${ch.counts.deep_red}</span>`);
      if (ch.counts.red > 0) sumCounts.push(`<span class="sh-tone-text-cinnabar">红 ${ch.counts.red}</span>`);
      if (ch.counts.yellow > 0) sumCounts.push(`黄 ${ch.counts.yellow}`);
      sumCounts.push(`${ch.counts.green}/${ch.counts.total}`);
      const sumRight = el("span", "sh-muted-tag", sumCounts.join(" · "));
      sumEl.appendChild(sumLeft);
      sumEl.appendChild(sumRight);
      on(sumEl, "click", () => {
        if (isFiltered) {
          if (!uiState.kyFilterChOpen) uiState.kyFilterChOpen = {};
          uiState.kyFilterChOpen[ch.id] = !details.open;
        } else {
          uiState[openStateKey] = !details.open;
        }
      });
      details.appendChild(sumEl);

      // 考点行一次性模板化生成，点击由列表级代理处理，避免逐行 createElement/闭包
      const ptList = el("div", "sh-ky-points");
      const pointsById = new Map();
      const pointRowsHtml = [];
      for (const pt of visiblePoints) {
        pointsById.set(pt.id, pt);
        const meta = pt.statusMeta || KAOYAN_POINT_STATUSES.untested;
        const isPtOpen = uiState.kyActivePointId === pt.id;
        const rightMetaParts = [];
        if (pt.leitner_box > 0) rightMetaParts.push(`Box ${pt.leitner_box}`);
        if (pt.next_due_week !== null) rightMetaParts.push(formatDueWeek(pt.next_due_week));
        const subParts = [];
        if (pt.paper_ref) subParts.push(`ref: ${escapeHtml(pt.paper_ref)}`);
        if (pt.last_error) subParts.push(escapeHtml(pt.last_error));
        const ptIdAttr = escapeHtml(pt.id);
        const actionsHtml = isPtOpen
          ? [
              `<div class="sh-collapse is-open" data-key="ky-pt-act-${ptIdAttr}">`,
              `<div class="sh-collapse-inner sh-ky-point-actions">`,
              pt.paper_ref
                ? `<button type="button" class="sh-btn sh-btn-ghost sh-btn-sm" data-ky-action="copy-ref" data-ky-point="${ptIdAttr}">${ICONS.copy(12)}<span>复制 ${escapeHtml(pt.paper_ref)}</span></button>`
                : "",
              `<button type="button" class="sh-btn sh-btn-ghost sh-btn-sm" data-ky-action="open-exam">${ICONS.fileText(12)}<span>打开周测卷</span></button>`,
              `<button type="button" class="sh-btn sh-btn-ghost sh-btn-sm" data-ky-action="copy-summary" data-ky-point="${ptIdAttr}">复制考点摘要</button>`,
              `</div>`,
              `</div>`,
            ].join("")
          : "";
        pointRowsHtml.push([
          `<div class="sh-ky-point-row${isPtOpen ? " is-open" : ""}" data-key="ky-pt-${ptIdAttr}">`,
          `<button type="button" class="sh-ky-point-trigger" data-ky-action="toggle-point" data-ky-point="${ptIdAttr}">`,
          `<div class="sh-ky-point-main">`,
          `<span class="sh-ky-point-name"><span class="sh-ky-lamp sh-ky-lamp-${meta.tone}" aria-hidden="true"></span><span>${escapeHtml(pt.name)}</span></span>`,
          rightMetaParts.length ? `<span class="sh-ky-point-meta-mono">${escapeHtml(rightMetaParts.join(" · "))}</span>` : "",
          `</div>`,
          subParts.length ? `<div class="sh-ky-point-sub">${subParts.join(" · ")}</div>` : "",
          `</button>`,
          actionsHtml,
          `</div>`,
        ].join(""));
      }
      ptList.innerHTML = pointRowsHtml.join("");
      on(ptList, "click", (ev) => {
        const actionEl = ev?.target?.closest?.("button[data-ky-action]") || null;
        if (!actionEl) return;
        const action = actionEl.getAttribute?.("data-ky-action") || "";
        const pt = pointsById.get(actionEl.getAttribute?.("data-ky-point") || "") || null;
        if (action === "toggle-point") {
          if (!pt) return;
          uiState.kyActivePointId = uiState.kyActivePointId === pt.id ? null : pt.id;
          callbacks.rerender();
        } else if (action === "copy-ref") {
          if (pt?.paper_ref) copyTextSafe(pt.paper_ref, store, `已复制 ${pt.paper_ref}`);
        } else if (action === "open-exam") {
          openWeeklyDoc(store, cw.exam_path, `${cw.week_id} 周测卷`);
        } else if (action === "copy-summary" && pt) {
          const meta = pt.statusMeta || KAOYAN_POINT_STATUSES.untested;
          const snippet = `[${meta.label}] ${ch.subject}·${pt.name}${pt.paper_ref ? ` (${pt.paper_ref})` : ""}${pt.last_error ? ` — ${pt.last_error}` : ""}`;
          copyTextSafe(snippet, store, "已复制考点摘要");
        }
      });
      details.appendChild(ptList);
      treeCard.appendChild(details);
    }

    if (renderedChapters === 0) {
      treeCard.appendChild(el("div", "sh-empty", "当前灯色筛选下暂无考点。"));
    }
  } else {
    treeCard.appendChild(el("div", "sh-empty", "尚未配置考纲考点树。"));
  }
  leftCol.appendChild(treeCard);

  // --- 右栏：下周待修队列（实体 WIP ≤ 2 双槽位 + 默认折叠手风琴） ---
  const rq = summary.repairQueue;
  const queueCard = setKey(el("section", "sh-card"), "ky-queue");
  const qHead = el("div", "sh-card-head");
  qHead.appendChild(el("div", "sh-card-title", `下周待修队列 · ${escapeHtml(rq.nextWeekId)}`));
  qHead.appendChild(el("span", "sh-muted-tag", `WIP ${rq.wipPriority.length}/${rq.wipLimit}（WIP ≤ ${rq.wipLimit}）`));
  queueCard.appendChild(qHead);

  if (rq.totalCount === 0) {
    queueCard.appendChild(el("div", "sh-empty", "暂无红/深红灯待修项与到期复测考点，下周按新学章节正常推进。"));
  } else {
    // 实体 WIP <= 2 双槽位
    const slotsWrap = el("div", "sh-wip-slots");
    const slotCount = Math.max(rq.wipLimit, rq.wipPriority.length);
    for (let i = 0; i < slotCount; i++) {
      const pt = rq.wipPriority[i] || null;
      const slotEl = el("div", `sh-wip-slot ${pt ? "is-filled" : "is-empty"}`);
      if (pt) {
        const meta = pt.statusMeta;
        const rightTxt = [
          pt.leitner_box > 0 ? `Box ${pt.leitner_box}` : "",
          pt.next_due_week !== null ? formatDueWeek(pt.next_due_week) : "",
        ].filter(Boolean).join(" · ");
        const subParts = [];
        if (pt.paper_ref) subParts.push(`ref: ${escapeHtml(pt.paper_ref)}`);
        if (pt.last_error) subParts.push(escapeHtml(pt.last_error));
        slotEl.innerHTML = `
          <div class="sh-wip-slot-head">
            <span class="sh-wip-slot-title">
              <span class="sh-muted-tag">Slot ${i + 1}</span>
              <span class="sh-ky-lamp sh-ky-lamp-${meta.tone}" aria-hidden="true"></span>
              <strong>${escapeHtml(pt.name)}</strong>
            </span>
            ${rightTxt ? `<span class="sh-ky-point-meta-mono">${escapeHtml(rightTxt)}</span>` : ""}
          </div>
          <div class="sh-item-meta">${escapeHtml(pt.subject)} · ${escapeHtml(pt.chapterTitle)}</div>
          ${subParts.length ? `<div class="sh-ky-point-sub">${subParts.join(" · ")}</div>` : ""}
        `;
      } else {
        slotEl.innerHTML = `<span class="sh-muted-tag">Slot ${i + 1} · 空闲槽位</span>`;
      }
      slotsWrap.appendChild(slotEl);
    }
    queueCard.appendChild(slotsWrap);

    if (rq.wipExceeded) {
      queueCard.appendChild(
        el(
          "div",
          "sh-muted-line",
          `WIP 护栏已满（共 ${rq.redCount} 项红/深红灯）：下周专注消化以上 ${rq.wipLimit} 个槽位，其余 ${rq.wipDeferred.length} 项顺延。`
        )
      );
    }

    // 顺延修复队列：默认折叠手风琴
    const renderAccordion = (stateKey, title, items) => {
      if (!items.length) return;
      const acc = setKey(el("details", "sh-details sh-ky-accordion"), `ky-acc-${stateKey}`);
      if (uiState[stateKey]) acc.open = true;
      // 折叠手风琴默认不构造行，首次展开时再按 live DOM 列表生成
      const list = el("div", "sh-ky-points");
      const buildRows = (liveList) => {
        if (liveList.children && liveList.children.length) return;
        const rowsHtml = [];
        for (const pt of items) {
          const meta = pt.statusMeta;
          const subParts = [escapeHtml(pt.subject)];
          if (pt.paper_ref) subParts.push(`ref: ${escapeHtml(pt.paper_ref)}`);
          if (pt.last_error) subParts.push(escapeHtml(pt.last_error));
          rowsHtml.push(`
            <div class="sh-ky-point-row">
              <div class="sh-item-main">
                <div class="sh-ky-point-main">
                  <span class="sh-ky-point-name">
                    <span class="sh-ky-lamp sh-ky-lamp-${meta.tone}" aria-hidden="true"></span>
                    <span>${escapeHtml(pt.name)}</span>
                  </span>
                  <span class="sh-ky-point-meta-mono">Box ${pt.leitner_box}${pt.next_due_week !== null ? ` · ${escapeHtml(formatDueWeek(pt.next_due_week))}` : ""}</span>
                </div>
                <div class="sh-ky-point-sub">${subParts.join(" · ")}</div>
              </div>
            </div>
          `);
        }
        liveList.innerHTML = rowsHtml.join("");
      };
      const fillLive = (ev) => {
        const liveAcc = ev?.currentTarget || acc;
        const liveList = liveAcc?.querySelector?.(".sh-ky-points") || list;
        buildRows(liveList);
      };
      on(acc, "click", fillLive);
      on(acc, "toggle", (ev) => {
        const liveAcc = ev?.currentTarget || acc;
        uiState[stateKey] = Boolean(liveAcc.open);
        if (liveAcc.open) fillLive(ev);
      });
      acc.appendChild(
        el("summary", "sh-details-sum sh-ky-ch-sum", `<span><span class="sh-ky-ch-chevron" aria-hidden="true">▸</span> ${escapeHtml(title)}</span><span class="sh-muted-tag">${items.length}</span>`)
      );
      acc.appendChild(list);
      if (acc.open) buildRows(list);
      queueCard.appendChild(acc);
    };

    renderAccordion("kyDeferredOpen", "顺延修复队列", rq.wipDeferred);
    renderAccordion("kyDueReviewOpen", `Leitner 到期复测（${rq.nextWeekId} 及之前）`, rq.dueReview);
  }
  rightCol.appendChild(queueCard);

  split.appendChild(leftCol);
  split.appendChild(rightCol);
  root.appendChild(split);
  container.appendChild(root);
}
