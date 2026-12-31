// 视图 2：28 考研周度看板（Kaoyan Hub）
// 留 3 砍 3 极简闭环：
// 1. 本周清单 & 模式卡（一键打勾持久化、Full/Micro/Skip 切换、直达 Exam/Report、轻量复制上下文）
// 2. 按章折叠的考纲红/黄/绿/深红灯树（绿灯累计进度、Leitner 盒、paper_ref 与最近错因）
// 3. 下周待修队列（红/深红灯优先 + 到期复测，内置 WIP ≤ 2 温和护栏）

import { ICONS } from "../icons.js";
import {
  computeKaoyanSummary,
  buildKaoyanContextText,
  setKaoyanPaperMarksInState,
  KAOYAN_WEEK_MODES,
  KAOYAN_POINT_STATUSES,
} from "../core.js";
import { el, escapeHtml, alertSvg } from "./shared.js";

function formatDueWeek(weekNum) {
  if (weekNum === null || weekNum === undefined) return "";
  return `W${String(weekNum).padStart(2, "0")} 到期`;
}

function formatWeekDateRange(cw) {
  if (cw.start && cw.end) return `${cw.start.slice(5)} ～ ${cw.end.slice(5)}`;
  if (cw.start) return `${cw.start.slice(5)} 起`;
  return "";
}

async function copyTextSafe(text, store) {
  try {
    if (typeof navigator !== "undefined" && navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
      await navigator.clipboard.writeText(text);
      store._notify("已复制本周考研上下文，可直接粘贴给 AI");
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
        store._notify("已复制本周考研上下文，可直接粘贴给 AI");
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
  const root = el("div", "sh-view sh-ky");

  const summary = computeKaoyanSummary(state.kaoyanState, today);
  const readError = state.readFailedPaths?.["考研/data/kaoyan-state.json"] || "";

  // 顶部标题栏
  const masthead = el("header", "sh-masthead");
  const left = el("div", "sh-masthead-left");
  left.appendChild(el("div", "sh-eyebrow", `${escapeHtml(summary ? summary.title : "28 考研")} · ${escapeHtml(today)}`));
  left.appendChild(el("h2", "sh-title", "28 考研周度看板"));
  masthead.appendChild(left);

  const actions = el("div", "sh-masthead-actions");
  const roadmapPath = summary?.links?.roadmap || "考研/planning/02_阶段规划与复盘.md";
  const schoolPath = summary?.links?.school || "考研/planning/01_择校与考纲档案.md";

  const planBtn = el("button", "sh-btn sh-btn-ghost sh-btn-sm", `${ICONS.book(13)}<span>阶段规划</span>`);
  planBtn.type = "button";
  planBtn.addEventListener("click", () => store.openFile(roadmapPath));
  actions.appendChild(planBtn);

  const schoolBtn = el("button", "sh-btn sh-btn-ghost sh-btn-sm", `${ICONS.scale(13)}<span>择校档案</span>`);
  schoolBtn.type = "button";
  schoolBtn.addEventListener("click", () => store.openFile(schoolPath));
  actions.appendChild(schoolBtn);

  const refBtn = el("button", "sh-btn sh-btn-ghost sh-btn-sm", `${ICONS.refresh(14)}<span>刷新</span>`);
  refBtn.type = "button";
  refBtn.addEventListener("click", () => store.refresh());
  actions.appendChild(refBtn);

  masthead.appendChild(actions);
  root.appendChild(masthead);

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

  // ==========================================================================
  // 块 1：本周清单 & 模式卡
  // ==========================================================================
  const cw = summary.currentWeek;
  const weekCard = el("section", "sh-card sh-ky-hero");

  const weekHead = el("div", "sh-card-head");
  const dateRange = formatWeekDateRange(cw);
  const weekTitle = cw.label && cw.label !== cw.week_id ? `${cw.week_id} · ${cw.label}` : cw.week_id;
  weekHead.appendChild(
    el(
      "div",
      "sh-card-title",
      `${ICONS.target(15)}<span>本周清单与周测模式 · ${escapeHtml(weekTitle)}</span>`
    )
  );
  const headBadges = el("div", "sh-badge-row");
  if (dateRange) {
    headBadges.appendChild(el("span", "sh-pill sh-pill-muted", escapeHtml(dateRange)));
  }
  if (summary.examDaysLeft !== null && summary.examDaysLeft >= 0) {
    headBadges.appendChild(el("span", "sh-pill sh-pill-kaoyan", `初试参考约 ${summary.examDaysLeft} 天`));
  }
  weekHead.appendChild(headBadges);
  weekCard.appendChild(weekHead);

  // 纸面三符备注草稿状态（保留未保存输入，防切筛选/打勾清空；远端更新或撤销后自动对齐）
  const basePaperMarks = cw.paper_marks || "";
  if (
    uiState.kyMarksDraft &&
    (uiState.kyMarksDraft.weekId !== cw.week_id || uiState.kyMarksDraft.base !== basePaperMarks)
  ) {
    uiState.kyMarksDraft = null;
  }
  const initialMarksVal = uiState.kyMarksDraft ? uiState.kyMarksDraft.value : basePaperMarks;
  let marksIn = null;
  let saveMarksBtn = null;
  let marksSaving = false;

  const syncMarksDirtyStyle = () => {
    if (!marksIn || !saveMarksBtn) return;
    const isDirty = String(marksIn.value || "").trim() !== basePaperMarks;
    saveMarksBtn.classList.toggle("sh-btn-primary", isDirty);
    saveMarksBtn.classList.toggle("sh-btn-ghost", !isDirty);
  };

  const saveMarks = async () => {
    if (!marksIn || marksSaving) return false;
    const val = String(marksIn.value || "").trim().slice(0, 200);
    if (val === basePaperMarks) {
      uiState.kyMarksDraft = null;
      marksIn.value = basePaperMarks;
      syncMarksDirtyStyle();
      return false;
    }
    marksSaving = true;
    try {
      const ok = await store.saveKaoyanPaperMarks(val);
      if (ok) {
        uiState.kyMarksDraft = null;
      }
      return ok;
    } finally {
      marksSaving = false;
    }
  };

  // 模式三档切换（Full / Micro / Skip）+ 快捷文件直达与复制上下文
  const controlBar = el("div", "sh-ky-control-bar");
  const modeSeg = el("div", "sh-seg");
  for (const m of KAOYAN_WEEK_MODES) {
    const btn = el("button", `sh-seg-btn ${cw.mode === m.key ? "is-active" : ""}`, m.label);
    btn.type = "button";
    btn.title = m.desc;
    btn.addEventListener("click", () => {
      if (cw.mode === m.key) return;
      store.setKaoyanWeekMode(m.key);
    });
    modeSeg.appendChild(btn);
  }
  controlBar.appendChild(modeSeg);

  const linkBtns = el("div", "sh-btn-row");
  const examBtn = el("button", "sh-btn sh-btn-primary sh-btn-sm", `${ICONS.fileText(13)}<span>${escapeHtml(cw.week_id)} 周测卷</span>`);
  examBtn.type = "button";
  examBtn.addEventListener("click", () => openWeeklyDoc(store, cw.exam_path, `${cw.week_id} 周测卷`));
  linkBtns.appendChild(examBtn);

  const reportBtn = el("button", "sh-btn sh-btn-ghost sh-btn-sm", `${ICONS.checkSquare(13)}<span>${escapeHtml(cw.week_id)} 归档报告</span>`);
  reportBtn.type = "button";
  reportBtn.addEventListener("click", () => openWeeklyDoc(store, cw.report_path, `${cw.week_id} 归档报告`));
  linkBtns.appendChild(reportBtn);

  const copyBtn = el("button", "sh-btn sh-btn-ghost sh-btn-sm", `${ICONS.copy(13)}<span>复制上下文</span>`);
  copyBtn.type = "button";
  copyBtn.title = "复制本周清单、灯树态势与待修队列摘要，方便粘贴给 AI 出卷或批改";
  copyBtn.addEventListener("click", () => {
    const liveMarks = marksIn ? String(marksIn.value || "").trim().slice(0, 200) : basePaperMarks;
    const stateForCopy = liveMarks !== basePaperMarks
      ? setKaoyanPaperMarksInState(state.kaoyanState, liveMarks).state
      : state.kaoyanState;
    const ctxText = buildKaoyanContextText(stateForCopy, today);
    // 保持移动端剪贴板手势激活，先同步触发复制再后台落盘未保存备注
    copyTextSafe(ctxText, store);
    if (liveMarks !== basePaperMarks) {
      saveMarks();
    }
  });
  linkBtns.appendChild(copyBtn);

  controlBar.appendChild(linkBtns);
  weekCard.appendChild(controlBar);
  weekCard.appendChild(el("div", "sh-muted-line", `当前档位：${cw.modeMeta.label} — ${cw.modeMeta.desc}`));

  // 临近客观日程温和提示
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

  // 本周章节清单（3–5 条，不切分到每天，周六在 Obsidian 一键打勾）
  if (cw.checklistTotal > 0) {
    weekCard.appendChild(
      el(
        "div",
        "sh-progress-row sh-mt-xs",
        `<span>本周章节任务（不切分到每天）</span><span>已完成 ${cw.checklistDone} / ${cw.checklistTotal}（${cw.checklistPct}%）</span>`
      )
    );
    weekCard.appendChild(
      el("div", "sh-bar", `<div class="sh-bar-fill sh-bar-fill-kaoyan" style="width:${cw.checklistPct}%"></div>`)
    );

    const listEl = el("div", "sh-ky-checklist");
    for (const item of cw.checklist) {
      const row = el("label", `sh-hw-row sh-ky-check-row ${item.done ? "is-done" : ""}`);
      const cb = document.createElement("input");
      cb.type = "checkbox";
      cb.className = "sh-checkbox";
      cb.checked = Boolean(item.done);
      cb.addEventListener("change", async () => {
        const ok = await store.toggleKaoyanChecklistItem(item.id, cb.checked);
        if (!ok) cb.checked = Boolean(item.done);
      });
      row.appendChild(cb);

      const main = el("div", "sh-item-main");
      main.innerHTML = `<div class="sh-item-title"><span class="sh-pill sh-pill-muted">${escapeHtml(item.subject)}</span> <span>${escapeHtml(item.text)}</span></div>`;
      row.appendChild(main);
      listEl.appendChild(row);
    }
    weekCard.appendChild(listEl);
  } else {
    weekCard.appendChild(
      el("div", "sh-empty sh-mt-xs", "本周 3–5 条章节任务待周初确定（仅精确到章/节，不切分到每天）。")
    );
  }

  // 可选一行轻备注：纸质书三符标记（×/△/☆）反哺周六出卷打靶（可留空）
  const marksRow = el("div", "sh-ky-marks-row sh-mt-xs");
  marksIn = document.createElement("input");
  marksIn.type = "text";
  marksIn.className = "sh-input sh-flex-1";
  marksIn.maxLength = 200;
  marksIn.value = initialMarksVal;
  marksIn.placeholder = "可选：本周纸面 ×/☆ 母题提示（如 1.4× 思路卡死，1.9☆ 陷阱），留空亦可";
  marksIn.setAttribute("aria-label", "本周纸面三符母题提示");

  marksIn.addEventListener("input", () => {
    const curVal = String(marksIn.value || "");
    if (curVal.trim() === basePaperMarks) {
      uiState.kyMarksDraft = null;
    } else {
      uiState.kyMarksDraft = { weekId: cw.week_id, base: basePaperMarks, value: curVal };
    }
    syncMarksDirtyStyle();
  });
  marksIn.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      saveMarks();
    }
  });
  marksRow.appendChild(marksIn);

  saveMarksBtn = el("button", "sh-btn sh-btn-ghost sh-btn-sm", `${ICONS.pen(13)}<span>保存备注</span>`);
  saveMarksBtn.type = "button";
  saveMarksBtn.addEventListener("click", saveMarks);
  syncMarksDirtyStyle();
  marksRow.appendChild(saveMarksBtn);
  weekCard.appendChild(marksRow);

  root.appendChild(weekCard);

  // ==========================================================================
  // 双栏主体：左栏（块 2：按章折叠考纲灯树） / 右栏（块 3：下周待修队列）
  // ==========================================================================
  const split = el("div", "sh-split");
  const leftCol = el("div", "sh-col");
  const rightCol = el("div", "sh-col");

  // --- 块 2：按章折叠的考纲红/黄/绿/深红灯树 ---
  const treeCard = el("section", "sh-card");
  const tHead = el("div", "sh-card-head");
  tHead.appendChild(
    el("div", "sh-card-title", `${ICONS.book(15)}<span>考纲灯树（共 ${summary.totals.total} 考点）</span>`)
  );
  tHead.appendChild(
    el("span", "sh-pill sh-pill-pine", `绿灯 ${summary.totals.green}/${summary.totals.total}（${summary.totals.greenPct}%）`)
  );
  treeCard.appendChild(tHead);

  if (!uiState.kyLampFilter || (uiState.kyLampFilter !== "all" && !summary.totals[uiState.kyLampFilter])) {
    uiState.kyLampFilter = "all";
  }

  if (summary.totals.total > 0) {
    treeCard.appendChild(
      el("div", "sh-bar", `<div class="sh-bar-fill sh-bar-pine" style="width:${summary.totals.greenPct}%"></div>`)
    );

    const lampChips = el("div", "sh-badge-row");
    const filterDefs = [
      ["all", `全部 ${summary.totals.total}`],
      ["deep_red", `深红 ${summary.totals.deep_red}`],
      ["red", `红灯 ${summary.totals.red}`],
      ["yellow", `黄灯 ${summary.totals.yellow}`],
      ["green", `绿灯 ${summary.totals.green}`],
      ["untested", `未测 ${summary.totals.untested}`],
    ];
    for (const [fKey, fLabel] of filterDefs) {
      if (fKey !== "all" && summary.totals[fKey] === 0) continue;
      const chip = el("button", `sh-chip-btn ${uiState.kyLampFilter === fKey ? "is-active" : ""}`, fLabel);
      chip.type = "button";
      chip.addEventListener("click", () => {
        if (uiState.kyLampFilter === fKey) return;
        uiState.kyLampFilter = fKey;
        uiState.kyFilterChOpen = {};
        callbacks.rerender();
      });
      lampChips.appendChild(chip);
    }
    treeCard.appendChild(lampChips);

    let renderedChapters = 0;
    for (const ch of summary.syllabus) {
      const visiblePoints = uiState.kyLampFilter === "all"
        ? ch.points
        : ch.points.filter(p => p.status === uiState.kyLampFilter);
      if (!visiblePoints.length) continue;
      renderedChapters++;

      const details = el("details", "sh-details sh-ky-chapter");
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
      sumLeft.innerHTML = `<span class="sh-ky-ch-chevron" aria-hidden="true">▸</span><span class="sh-pill sh-pill-muted">${escapeHtml(ch.subject)}</span><span>${escapeHtml(ch.title)}</span>`;
      const sumRight = el("span", "sh-badge-row");
      if (ch.counts.deep_red > 0) sumRight.appendChild(el("span", "sh-pill sh-pill-deepred", `深红 ${ch.counts.deep_red}`));
      if (ch.counts.red > 0) sumRight.appendChild(el("span", "sh-pill sh-pill-cinnabar", `红 ${ch.counts.red}`));
      if (ch.counts.yellow > 0) sumRight.appendChild(el("span", "sh-pill sh-pill-ochre", `黄 ${ch.counts.yellow}`));
      sumRight.appendChild(el("span", "sh-muted-tag", `绿 ${ch.counts.green}/${ch.counts.total}`));
      sumEl.appendChild(sumLeft);
      sumEl.appendChild(sumRight);
      sumEl.addEventListener("click", () => {
        if (isFiltered) {
          if (!uiState.kyFilterChOpen) uiState.kyFilterChOpen = {};
          uiState.kyFilterChOpen[ch.id] = !details.open;
        } else {
          uiState[openStateKey] = !details.open;
        }
      });
      details.appendChild(sumEl);

      const ptList = el("div", "sh-ky-points");
      for (const pt of visiblePoints) {
        const meta = pt.statusMeta || KAOYAN_POINT_STATUSES.untested;
        const row = el("div", "sh-ky-point-row");
        const main = el("div", "sh-item-main");
        const badges = [];
        badges.push(`<span class="sh-pill sh-pill-${meta.tone}">${escapeHtml(meta.label)}</span>`);
        if (pt.leitner_box > 0) badges.push(`<span class="sh-pill sh-pill-muted">Box ${pt.leitner_box}</span>`);
        if (pt.next_due_week !== null) badges.push(`<span class="sh-muted-tag">${escapeHtml(formatDueWeek(pt.next_due_week))}</span>`);
        if (pt.paper_ref) badges.push(`<code class="sh-ky-paper-ref">${escapeHtml(pt.paper_ref)}</code>`);

        main.innerHTML = `
          <div class="sh-item-title">
            <span class="sh-ky-lamp sh-ky-lamp-${meta.tone}" aria-hidden="true"></span>
            <span>${escapeHtml(pt.name)}</span>
            ${badges.join(" ")}
          </div>
          ${pt.last_error ? `<div class="sh-item-meta">最近错因：${escapeHtml(pt.last_error)}</div>` : ""}
        `;
        row.appendChild(main);
        ptList.appendChild(row);
      }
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

  // --- 块 3：下周待修队列（红/深红灯 + 到期复测，内置 WIP ≤ 2 温和护栏） ---
  const rq = summary.repairQueue;
  const queueCard = el("section", "sh-card");
  const qHead = el("div", "sh-card-head");
  qHead.appendChild(
    el("div", "sh-card-title", `${ICONS.shield(15)}<span>下周待修队列（目标 ${escapeHtml(rq.nextWeekId)}）</span>`)
  );
  const qBadgeRow = el("div", "sh-badge-row");
  if (rq.redCount > 0) {
    qBadgeRow.appendChild(el("span", `sh-pill sh-pill-${rq.wipExceeded ? "deepred" : "cinnabar"}`, `红/深红 ${rq.redCount}`));
  }
  if (rq.dueCount > 0) {
    qBadgeRow.appendChild(el("span", "sh-pill sh-pill-ochre", `到期复测 ${rq.dueCount}`));
  }
  qBadgeRow.appendChild(el("span", "sh-pill sh-pill-muted", `WIP ≤ ${rq.wipLimit}`));
  qHead.appendChild(qBadgeRow);
  queueCard.appendChild(qHead);

  if (rq.wipExceeded) {
    queueCard.appendChild(
      el(
        "div",
        "sh-ky-wip-banner",
        `<span class="sh-alert-text">${alertSvg(14)}<span>红/深红灯待修共 ${rq.redCount} 项，超过 WIP ≤ ${rq.wipLimit} 温和护栏；建议下周先集中消化前 ${rq.wipLimit} 项，其余顺延至后续周测。</span></span>`
      )
    );
  }

  if (rq.totalCount === 0) {
    queueCard.appendChild(el("div", "sh-empty", "暂无红/深红灯待修项与到期复测考点，下周按新学章节正常推进。"));
  } else {
    const renderQueueGroup = (heading, items, emptyHint = "") => {
      if (!items.length && !emptyHint) return;
      const grp = el("div", "sh-ky-queue-group");
      grp.appendChild(el("div", "sh-field-label", heading));
      for (const pt of items) {
        const meta = pt.statusMeta;
        const row = el("div", "sh-item-row");
        const main = el("div", "sh-item-main");
        const dueTxt = pt.next_due_week !== null ? formatDueWeek(pt.next_due_week) : `Box ${pt.leitner_box}`;
        main.innerHTML = `
          <div class="sh-item-title">
            <span class="sh-pill sh-pill-${meta.tone}">${escapeHtml(meta.label)}</span>
            <strong>${escapeHtml(pt.name)}</strong>
            ${pt.paper_ref ? `<code class="sh-ky-paper-ref">${escapeHtml(pt.paper_ref)}</code>` : ""}
          </div>
          <div class="sh-item-meta">${escapeHtml(pt.subject)} · ${escapeHtml(pt.chapterTitle)} · Box ${pt.leitner_box}${dueTxt ? ` · ${escapeHtml(dueTxt)}` : ""}</div>
          ${pt.last_error ? `<div class="sh-item-meta">错因：${escapeHtml(pt.last_error)}</div>` : ""}
        `;
        row.appendChild(main);
        grp.appendChild(row);
      }
      queueCard.appendChild(grp);
    };

    if (rq.wipPriority.length) {
      renderQueueGroup(`下周优先修复（WIP 前 ${rq.wipLimit} 项，深红优先）`, rq.wipPriority);
    }
    if (rq.wipDeferred.length) {
      renderQueueGroup(`顺延修复队列（${rq.wipDeferred.length} 项）`, rq.wipDeferred);
    }
    if (rq.dueReview.length) {
      renderQueueGroup(`Leitner 到期复测（${rq.nextWeekId} 及之前，${rq.dueReview.length} 项）`, rq.dueReview);
    }
  }
  rightCol.appendChild(queueCard);

  split.appendChild(leftCol);
  split.appendChild(rightCol);
  root.appendChild(split);
  container.appendChild(root);
}
