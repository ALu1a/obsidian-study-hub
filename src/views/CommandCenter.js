// 视图 1：总指挥台（Command Center）
// P1 重构：3 层视觉架构（无框出版物指标带 → 1.25fr:1fr 核心执行双栏 → 雷达微历 + 14 天议程流统一日程）
// 单一真相单次呈现（消除考研 3 连复读）、浏览/编辑隔离（工时与忽略理由按需展开）、单条聚焦机会分诊

import { ICONS } from "../icons.js";
import {
  diffDays,
  parseYMD,
  formatYMD,
  buildCalendarEvents,
  computeKaoyanSummary,
  DISMISS_REASONS,
  isSafeExternalUrl,
  isOppDeadlineExpired,
} from "../core.js";
import {
  el,
  on,
  setKey,
  escapeHtml,
  alertSvg,
  round1,
  getOppDefaultWeeklyHoursUpper,
  getOppEffectiveWeeklyHours,
  formatOppWeeklyHours,
  runOpportunityAction,
  getBudgetWarningText,
  getCourseDeckCount,
  isNarrow,
} from "./shared.js";

function switchToExplorer(callbacks, expStatus, expandedOppId) {
  callbacks.switchTab("explorer", {
    expStatus,
    expDir: "全部方向",
    expQuery: "",
    expandedOppId,
  });
}

function openCalendarEvent(ev, store, callbacks) {
  if (ev.path) {
    store.openFile(ev.path);
  } else if (ev.oppId) {
    switchToExplorer(callbacks, ev.payload?.status || "active", ev.oppId);
  }
}

function getCalWidth(uiState) {
  const sw = Number(uiState?.shellWidth || 0);
  if (sw > 0) return sw;
  if (typeof window !== "undefined" && Number.isFinite(window.innerWidth)) return window.innerWidth;
  return 1024;
}

function mapEventDotTone(kind) {
  if (kind === "exam-closed") return "cinnabar";
  if (kind === "exam-open") return "indigo";
  if (kind === "exam-done" || kind === "kaoyan-done") return "pine";
  if (kind === "homework") return "ochre";
  return "accent";
}

export function renderCommandCenter(container, store, uiState, callbacks) {
  const { state } = store;
  const today = state.today;
  const shellW = getCalWidth(uiState);
  const canFullMonth = shellW >= 760 && !isNarrow(uiState);
  const kaoyanSummary = computeKaoyanSummary(state.kaoyanState, today);
  const isKaoyanPrimary = Boolean(kaoyanSummary);

  if (uiState.calMode == null) uiState.calMode = "all"; // "all" | "academic" | "kaoyan" | "active-opp"
  if (!isKaoyanPrimary && uiState.calMode === "kaoyan") uiState.calMode = "all";
  // 默认紧凑态（左 4 周点阵微历 + 右 14 天议程流）；仅当用户切至全月且容器 >=760px 才渲染 7 列全月网格
  if (uiState.calLayout == null) uiState.calLayout = "compact";
  if (uiState.calLayout === "agenda") uiState.calLayout = "compact";
  if (uiState.calWeekOffset == null) uiState.calWeekOffset = 0;

  const root = setKey(el("div", "sh-view sh-cc"), "view-cc");

  const nextExam = state.courses.find(c => c.examDate && !c.examPassed) || null;
  const hasScheduledExam = state.courses.some(c => Boolean(c.examDate));
  const examLeft = nextExam ? diffDays(nextExam.examDate, today) : null;
  const todoHws = state.homeworks.todo.filter(h => !h.completed);
  const urgentHws = todoHws.filter(h => h.due && diffDays(h.due, today) <= 3);
  const usedHours = store.getActiveWeeklyHours();
  const capHours = Number(state.preferences?.weekly_hours_cap || 6);
  const remainHours = Math.max(0, round1(capHours - usedHours));
  const overHours = round1(usedHours - capHours);
  const inboxOpps = state.opportunities.filter(o => o.status === "inbox");
  const activeOpps = state.opportunities.filter(o => o.status === "active");

  // ==========================================================================
  // 第 1 层（扫描层）：无框单行出版物指标带（4 等分，竖向发丝线分隔）
  // ==========================================================================
  const metricStrip = setKey(el("section", "sh-metric-strip"), "cc-metrics");
  const addMetric = (label, value, sub, tone, onClick, { dot = false } = {}) => {
    const item = setKey(el("button", `sh-metric sh-kpi sh-tone-${tone}`), `cc-m-${label}`);
    item.type = "button";
    const dotHtml = dot ? `<span class="sh-metric-dot sh-metric-dot-${tone}" aria-hidden="true"></span>` : "";
    item.innerHTML = `
      <div class="sh-metric-label">${escapeHtml(label)}</div>
      <div class="sh-metric-val sh-kpi-val">${dotHtml}<span>${escapeHtml(value)}</span></div>
      <div class="sh-metric-sub">${escapeHtml(sub)}</div>
    `;
    if (onClick) on(item, "click", onClick);
    metricStrip.appendChild(item);
  };

  if (isKaoyanPrimary) {
    const cw = kaoyanSummary.currentWeek;
    const rq = kaoyanSummary.repairQueue;
    const tot = kaoyanSummary.totals;

    const weekVal = cw.checklistTotal > 0
      ? `${cw.week_id} · ${cw.checklistDone}/${cw.checklistTotal}`
      : `${cw.week_id} · 待定`;
    const examTail = kaoyanSummary.examDaysLeft !== null && kaoyanSummary.examDaysLeft >= 0
      ? ` · D-${kaoyanSummary.examDaysLeft}`
      : "";
    addMetric(
      "本周考研推进",
      weekVal,
      `${cw.modeMeta.shortLabel}${examTail}`,
      "accent",
      () => callbacks.switchTab("kaoyan")
    );

    const lampVal = rq.redCount > 0
      ? `${rq.redCount} 项待修`
      : (tot.tested > 0 ? `绿灯 ${tot.green}/${tot.total}` : `共 ${tot.total} 考点`);
    const lampSub = rq.redCount > 0
      ? `WIP ≤ ${rq.wipLimit}${rq.dueCount ? ` · 复测 ${rq.dueCount}` : ""} · 绿 ${tot.green}/${tot.total}`
      : rq.dueCount > 0
        ? `无红灯 · 到期复测 ${rq.dueCount}`
        : (tot.tested > 0 ? "当前无待修红灯" : "尚未开测");
    addMetric(
      "考纲灯树与待修",
      lampVal,
      lampSub,
      rq.wipExceeded ? "cinnabar" : (rq.redCount > 0 ? "ochre" : "pine"),
      () => callbacks.switchTab("kaoyan"),
      { dot: rq.redCount > 0 }
    );

    const hasAcadGuard = Boolean(nextExam) || todoHws.length > 0;
    const guardVal = nextExam
      ? (examLeft === 0 ? "今日期末" : `期末剩 ${examLeft} 天`)
      : todoHws.length > 0
        ? `${todoHws.length} 项作业`
        : "全部清零";
    const guardSub = nextExam
      ? `${nextExam.displayName || nextExam.course}${todoHws.length ? ` · 作业 ${todoHws.length}` : ""}`
      : todoHws.length > 0
        ? (urgentHws.length ? `${urgentHws.length} 项 3 日内截止` : "本科作业护栏")
        : "无本科作业与临考冲突";
    addMetric(
      "作业与临考护栏",
      guardVal,
      guardSub,
      (nextExam && examLeft <= 2) || urgentHws.length ? "ochre" : (hasAcadGuard ? "indigo" : "pine"),
      () => callbacks.switchTab(nextExam ? "review" : "homework")
    );

    addMetric(
      "本周工时 · 机会",
      `${usedHours} / ${capHours}h`,
      usedHours > capHours
        ? `超上限 ${overHours}h · 待分诊 ${inboxOpps.length}`
        : `在研 ${activeOpps.length} · 待分诊 ${inboxOpps.length}`,
      usedHours > capHours ? "cinnabar" : (inboxOpps.length ? "accent" : "pine"),
      () => switchToExplorer(callbacks, inboxOpps.length ? "inbox" : "active", null)
    );
  } else {
    addMetric(
      "下一场考试",
      nextExam ? (examLeft === 0 ? "今日开考" : `剩 ${examLeft} 天`) : (hasScheduledExam ? "本季已考完" : "暂无已排考期"),
      nextExam
        ? `${nextExam.displayName || nextExam.course} · ${nextExam.examDate.slice(5)}`
        : (hasScheduledExam ? "可前往复习室封存课程" : "当前课程均未设置考期"),
      nextExam && examLeft <= 2 ? "cinnabar" : "indigo",
      () => callbacks.switchTab("review")
    );
    addMetric(
      "待交作业",
      `${todoHws.length} 项`,
      urgentHws.length ? `${urgentHws.length} 项 3 日内截止` : "暂无 3 日内紧急项",
      urgentHws.length ? "ochre" : "pine",
      () => callbacks.switchTab("homework")
    );
    addMetric(
      "在研周工时",
      `${usedHours} / ${capHours}h`,
      usedHours > capHours
        ? `在研 ${activeOpps.length} 项 · 超上限 ${overHours}h`
        : `在研 ${activeOpps.length} 项 · 剩 ${remainHours}h`,
      usedHours > capHours ? "cinnabar" : "accent",
      () => switchToExplorer(callbacks, "active", null)
    );
    addMetric(
      "待分诊机会",
      `${inboxOpps.length} 项`,
      inboxOpps.length ? "右栏单条聚焦快审" : "收件箱已清空",
      inboxOpps.length ? "accent" : "pine",
      () => switchToExplorer(callbacks, "inbox", null)
    );
  }
  root.appendChild(metricStrip);

  // ==========================================================================
  // 第 2 层（主战场）：核心执行双栏（1.25fr : 1fr，容器 <880px 折单栏）
  // ==========================================================================
  const split = setKey(el("div", "sh-cc-split"), "cc-split");
  const leftCol = setKey(el("div", "sh-col"), "cc-left");
  const rightCol = setKey(el("div", "sh-col"), "cc-right");

  // --- 左栏上（唯一 L1 主焦卡）：28 考研 · 本周推进（整页唯一一处考研清单区） ---
  if (isKaoyanPrimary) {
    const cw = kaoyanSummary.currentWeek;
    const rq = kaoyanSummary.repairQueue;
    const focusCard = setKey(el("section", "sh-card sh-cc-primary"), "cc-ky-focus");

    const rawLabel = cw.label || cw.week_id;
    const parenIdx = rawLabel.indexOf("（");
    const mainLabel = parenIdx > 0 ? rawLabel.slice(0, parenIdx).trim() : rawLabel;
    const subLabel = parenIdx > 0 ? rawLabel.slice(parenIdx + 1).replace(/）\s*$/, "").trim() : "";
    const weekHeading = !mainLabel || mainLabel === cw.week_id
      ? cw.week_id
      : (mainLabel.includes(cw.week_id) ? mainLabel : `${cw.week_id} · ${mainLabel}`);
    const head = el("div", "sh-card-head");
    const metaRight = [
      subLabel,
      cw.modeMeta.shortLabel,
      cw.checklistTotal > 0 ? `${cw.checklistPct}%` : "",
    ].filter(Boolean).join(" · ");
    head.innerHTML = `
      <div class="sh-card-title sh-cc-focus-title">${escapeHtml(kaoyanSummary.title)} · ${escapeHtml(weekHeading)}</div>
      <div class="sh-muted-tag sh-cc-focus-meta">${escapeHtml(metaRight)}</div>
    `;
    focusCard.appendChild(head);

    let progressFillEl = null;
    if (cw.checklistTotal > 0) {
      const barWrap = el("div", "sh-bar sh-bar-thin");
      progressFillEl = el("div", "sh-bar-fill sh-bar-fill-kaoyan");
      progressFillEl.style.width = `${cw.checklistPct}%`;
      barWrap.appendChild(progressFillEl);
      focusCard.appendChild(barWrap);
    }

    for (const note of kaoyanSummary.upcomingNotes) {
      const prefix = note.isActiveNow ? "进行中" : `${note.daysUntil} 天后`;
      focusCard.appendChild(
        el(
          "div",
          "sh-ky-note-banner",
          `${ICONS.calendar(13)}<span><strong>${escapeHtml(prefix)} · ${escapeHtml(note.title)}</strong>${note.note ? `：${escapeHtml(note.note)}` : ""}</span>`
        )
      );
    }

    if (cw.checklistTotal > 0) {
      const listEl = setKey(el("div", "sh-ky-checklist"), "cc-ky-list");
      for (const item of cw.checklist) {
        const row = setKey(el("label", `sh-hw-row sh-ky-check-row ${item.done ? "is-done" : ""}`), `ky-item-${item.id}`);
        const cb = document.createElement("input");
        cb.type = "checkbox";
        cb.className = "sh-checkbox";
        cb.checked = Boolean(item.done);
        // 0ms 乐观更新 + 失败自动回滚（始终绑定真实 DOM 节点，兼容 morph 复用）
        on(cb, "change", async (ev) => {
          const liveCb = ev?.currentTarget || cb;
          const liveRow = liveCb.closest?.(".sh-hw-row") || row;
          const liveCard = liveRow?.closest?.(".sh-card") || focusCard;
          const liveBar = liveCard?.querySelector?.(".sh-bar-fill-kaoyan") || progressFillEl;
          const nextDone = Boolean(liveCb.checked);
          const prevPct = cw.checklistPct;
          liveRow.classList?.toggle("is-done", nextDone);
          if (liveBar && cw.checklistTotal > 0) {
            const delta = nextDone === Boolean(item.done) ? 0 : (nextDone ? 1 : -1);
            const optPct = Math.round(((cw.checklistDone + delta) / cw.checklistTotal) * 100);
            liveBar.style.width = `${optPct}%`;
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
          }
        });
        row.appendChild(cb);

        const main = el("div", "sh-item-main sh-inline-row");
        main.innerHTML = `
          <span class="sh-item-title">${escapeHtml(item.text)}</span>
          <span class="sh-muted-tag">${escapeHtml(item.subject)}</span>
        `;
        row.appendChild(main);
        listEl.appendChild(row);
      }
      focusCard.appendChild(listEl);
    } else {
      focusCard.appendChild(el("div", "sh-muted-line", "本周 3–5 条章节任务待周初确定（仅精确到章/节，不切分到每天）。"));
    }

    if (rq.wipPriority.length) {
      const wipLine = el("div", "sh-cc-wip-strip");
      const label = el("span", "sh-muted-tag", `优先待修 (${rq.wipPriority.length}/${rq.wipLimit})：`);
      wipLine.appendChild(label);
      for (const pt of rq.wipPriority) {
        const tag = el(
          "button",
          "sh-link-btn is-muted sh-cc-wip-item",
          `<span class="sh-ky-lamp sh-ky-lamp-${pt.statusMeta.tone}" aria-hidden="true"></span><span>${escapeHtml(pt.name)}</span>${pt.paper_ref ? ` <span class="sh-muted-tag">${escapeHtml(pt.paper_ref)}</span>` : ""}`
        );
        tag.type = "button";
        on(tag, "click", () => callbacks.switchTab("kaoyan"));
        wipLine.appendChild(tag);
      }
      focusCard.appendChild(wipLine);
    }

    const quickNav = el("div", "sh-quiet-links");
    const addQuiet = (label, fn) => {
      const b = el("button", "sh-link-btn is-muted", escapeHtml(label));
      b.type = "button";
      on(b, "click", fn);
      quickNav.appendChild(b);
    };
    addQuiet("进入 28 考研看板", () => callbacks.switchTab("kaoyan"));
    quickNav.appendChild(el("span", "sh-sep-dot", "·"));
    addQuiet("阶段规划", () => store.openFile(kaoyanSummary.links?.roadmap || "考研/planning/02_阶段规划与复盘.md"));
    quickNav.appendChild(el("span", "sh-sep-dot", "·"));
    addQuiet("择校档案", () => store.openFile(kaoyanSummary.links?.school || "考研/planning/01_择校与考纲档案.md"));
    focusCard.appendChild(quickNav);

    leftCol.appendChild(focusCard);
  }

  // --- 左栏下：近期作业与临考冲刺（合并为单一紧迫执行列表） ---
  const showSprint = Boolean(nextExam && (!isKaoyanPrimary || examLeft <= 7));
  if (isKaoyanPrimary && !todoHws.length && !showSprint) {
    const hwCompact = setKey(el("section", "sh-card sh-ky-compact-guard"), "cc-acad");
    hwCompact.innerHTML = `
      <div class="sh-card-head">
        <div class="sh-card-title">近期作业与临考</div>
        <span class="sh-pill sh-pill-pine">全部清零</span>
      </div>
    `;
    leftCol.appendChild(hwCompact);
  } else {
    const acadCard = setKey(el("section", "sh-card"), "cc-acad");
    const acadHead = el("div", "sh-card-head");
    acadHead.appendChild(
      el("div", "sh-card-title", showSprint ? "近期作业与临考冲刺" : `近期作业与实验（${todoHws.length}）`)
    );
    const hwMore = el("button", "sh-link-btn is-muted", "全部作业 →");
    hwMore.type = "button";
    on(hwMore, "click", () => callbacks.switchTab("homework"));
    acadHead.appendChild(hwMore);
    acadCard.appendChild(acadHead);

    if (showSprint && nextExam) {
      const qs = nextExam.qStats || { total: 0, mastered: 0, wrong: 0, must: 0 };
      const pct = qs.total ? Math.round((qs.mastered / qs.total) * 100) : 0;
      const mwCount = getCourseDeckCount(store, nextExam, "must-or-wrong");
      const sprintFilter = mwCount > 0 ? "must-or-wrong" : "all";
      const sprintCount = mwCount > 0 ? mwCount : qs.total;

      const sprintRow = setKey(el("div", "sh-sprint-inline"), `sprint-${nextExam.course}`);
      const sInfo = el("div", "sh-item-main");
      sInfo.innerHTML = `
        <div class="sh-item-title">
          <span class="sh-pill sh-pill-${examLeft <= 1 ? "cinnabar" : "indigo"}">${examLeft === 0 ? "今日开考" : `剩 ${examLeft} 天`}</span>
          <span>${escapeHtml(nextExam.displayName || nextExam.course)}</span>
        </div>
        <div class="sh-item-meta">${escapeHtml(nextExam.examDate)} ${escapeHtml(nextExam.examTime || "")} · 掌握 ${qs.mastered}/${qs.total}（${pct}%）</div>
      `;
      sprintRow.appendChild(sInfo);

      const sActs = el("div", "sh-item-actions");
      if (nextExam.questionBankPath) {
        const qBtn = el(
          "button",
          "sh-btn sh-btn-primary sh-btn-sm",
          `${ICONS.play(12)}<span>${sprintFilter === "must-or-wrong" ? `刷必考/错题 (${sprintCount})` : `刷题 (${sprintCount})`}</span>`
        );
        qBtn.type = "button";
        on(qBtn, "click", () => callbacks.startQuiz(nextExam.course, sprintFilter));
        sActs.appendChild(qBtn);
      }
      if (nextExam.summaryPath) {
        const sumBtn = el("button", "sh-btn sh-btn-ghost sh-btn-sm", "总整理");
        sumBtn.type = "button";
        on(sumBtn, "click", () => store.openFile(nextExam.summaryPath));
        sActs.appendChild(sumBtn);
      }
      sprintRow.appendChild(sActs);
      acadCard.appendChild(sprintRow);
    }

    if (!todoHws.length) {
      if (!showSprint) {
        acadCard.appendChild(el("div", "sh-empty", "全部作业已清零！"));
      }
    } else {
      const sortedHw = [...todoHws].sort((a, b) => (a.due || "9999").localeCompare(b.due || "9999"));
      for (const hw of sortedHw.slice(0, 6)) {
        const left = hw.due ? diffDays(hw.due, today) : null;
        const isOverdue = left !== null && left < 0;
        const isUrgent = left !== null && left <= 2;

        const row = setKey(el("div", "sh-hw-row sh-cc-hw-row"), `cc-hw-${hw.lineIndex}-${hw.title}`);
        const cb = document.createElement("input");
        cb.type = "checkbox";
        cb.className = "sh-checkbox";
        cb.checked = false;
        cb.title = "勾选后自动附完成日期并归档至 ## 已完成";
        // 0ms 乐观勾选 + 失败自动回滚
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

        const info = el("div", "sh-item-main sh-inline-row");
        const titleBtn = el("button", "sh-link-btn sh-truncate", escapeHtml(hw.title));
        titleBtn.type = "button";
        titleBtn.title = `${hw.course}｜${hw.title}`;
        on(titleBtn, "click", () => store.openFile(hw.linkPath || "作业/00-作业索引.md"));
        info.appendChild(titleBtn);

        const metaParts = [escapeHtml(hw.course)];
        if (hw.due) {
          const tag = left < 0 ? `逾期${-left}天` : left === 0 ? "今日" : hw.due.slice(5);
          if (isOverdue || isUrgent) {
            metaParts.push(`<span class="sh-inline-urgent"><span class="sh-status-dot sh-status-dot-cinnabar" aria-hidden="true"></span>${escapeHtml(tag)}</span>`);
          } else {
            metaParts.push(escapeHtml(tag));
          }
        }
        info.appendChild(el("span", "sh-muted-tag sh-cc-hw-meta", metaParts.join(" · ")));
        row.appendChild(info);
        acadCard.appendChild(row);
      }
    }
    leftCol.appendChild(acadCard);
  }

  // --- 右栏上（L3 聚焦微影卡）：15 秒机会分诊单条聚焦流（空队列时压缩为单行静默提示） ---
  const triageCard = setKey(
    el("section", `sh-card sh-triage-card ${inboxOpps.length ? "sh-triage-focus" : "is-empty"}`),
    "cc-triage"
  );
  const tHead = el("div", "sh-card-head");
  tHead.appendChild(
    el(
      "div",
      "sh-card-title",
      inboxOpps.length
        ? "15 秒机会分诊"
        : `15 秒机会分诊 <span class="sh-muted-tag sh-triage-empty-hint">· 待分诊队列已清空</span>`
    )
  );

  const tHeadRight = el("div", "sh-triage-nav");
  if (inboxOpps.length > 0) {
    const rawIdx = Number(uiState.triageIdx || 0);
    const curIdx = Math.max(0, Math.min(rawIdx, inboxOpps.length - 1));
    uiState.triageIdx = curIdx;

    if (inboxOpps.length > 1) {
      const prevBtn = el("button", "sh-icon-btn", "‹");
      prevBtn.type = "button";
      prevBtn.title = "上一条";
      prevBtn.setAttribute("aria-label", "上一条机会");
      prevBtn.disabled = curIdx === 0;
      on(prevBtn, "click", () => {
        uiState.triageIdx = Math.max(0, curIdx - 1);
        uiState.dismissingId = null;
        uiState.confirmAdoptId = null;
        callbacks.rerender();
      });
      tHeadRight.appendChild(prevBtn);

      tHeadRight.appendChild(el("span", "sh-muted-tag", `${curIdx + 1} / ${inboxOpps.length}`));

      const nextBtn = el("button", "sh-icon-btn", "›");
      nextBtn.type = "button";
      nextBtn.title = "下一条";
      nextBtn.setAttribute("aria-label", "下一条机会");
      nextBtn.disabled = curIdx >= inboxOpps.length - 1;
      on(nextBtn, "click", () => {
        uiState.triageIdx = Math.min(inboxOpps.length - 1, curIdx + 1);
        uiState.dismissingId = null;
        uiState.confirmAdoptId = null;
        callbacks.rerender();
      });
      tHeadRight.appendChild(nextBtn);
    } else {
      tHeadRight.appendChild(el("span", "sh-muted-tag", "1 / 1"));
    }
  }
  const expLink = el("button", "sh-link-btn is-muted", "全部 →");
  expLink.type = "button";
  on(expLink, "click", () => switchToExplorer(callbacks, "inbox", null));
  tHeadRight.appendChild(expLink);
  tHead.appendChild(tHeadRight);
  triageCard.appendChild(tHead);

  if (inboxOpps.length) {
    const curIdx = Math.max(0, Math.min(Number(uiState.triageIdx || 0), inboxOpps.length - 1));
    const currentOpp = inboxOpps[curIdx];
    triageCard.appendChild(renderFocusedTriageItem(currentOpp, today, store, uiState, callbacks, { usedHours, capHours }));

    // 底部极简单行队列预览（最多显示后续 2 条）
    if (inboxOpps.length > 1) {
      const queuePreview = setKey(el("div", "sh-triage-preview"), "cc-triage-preview");
      const others = inboxOpps
        .map((o, i) => ({ opp: o, idx: i }))
        .filter(x => x.idx !== curIdx)
        .slice(0, 2);
      for (const { opp, idx } of others) {
        const previewBtn = setKey(
          el(
            "button",
            "sh-triage-preview-row",
            `<span class="sh-muted-tag">${idx + 1}.</span><span class="sh-truncate">${escapeHtml(opp.name)}</span><span class="sh-muted-tag">${escapeHtml(opp.direction)}</span>`
          ),
          `triage-prev-${opp.id}`
        );
        previewBtn.type = "button";
        on(previewBtn, "click", () => {
          uiState.triageIdx = idx;
          uiState.dismissingId = null;
          uiState.confirmAdoptId = null;
          callbacks.rerender();
        });
        queuePreview.appendChild(previewBtn);
      }
      triageCard.appendChild(queuePreview);
    }
  }
  rightCol.appendChild(triageCard);

  // --- 右栏下（L1 普通卡）：进行中机会（默认纯阅读静默行，点击「调工时」原地展开） ---
  const activeCard = setKey(el("section", "sh-card"), "cc-active-opps");
  const activeBudgetTag = usedHours > capHours
    ? `<span class="sh-pill sh-pill-cinnabar">${usedHours}/${capHours}h（超 ${overHours}h）</span>`
    : `<span class="sh-muted-tag">${usedHours}/${capHours}h/周</span>`;
  activeCard.appendChild(
    el("div", "sh-card-head", `<div class="sh-card-title">进行中机会（${activeOpps.length}）</div>${activeBudgetTag}`)
  );

  const activeOverWarn = getBudgetWarningText({
    usedHours,
    capHours,
    isAdopt: false,
    overCapText: ({ overNow, used, cap }) =>
      `周工时已超上限 ${overNow}h（当前 ${used}h / 上限 ${cap}h），建议下调在研工时或暂缓部分项目。`,
  });
  if (activeOverWarn) {
    activeCard.appendChild(
      el("div", "sh-alert-banner", `<span class="sh-alert-text">${alertSvg(14)}<span>${escapeHtml(activeOverWarn)}</span></span>`)
    );
  }

  if (!activeOpps.length) {
    activeCard.appendChild(el("div", "sh-empty", "当前暂无在研机会。"));
  } else {
    for (const opp of activeOpps) {
      activeCard.appendChild(renderActiveOppRow(opp, store, uiState, callbacks));
    }
  }
  rightCol.appendChild(activeCard);

  split.appendChild(leftCol);
  split.appendChild(rightCol);
  root.appendChild(split);

  // ==========================================================================
  // 第 3 层（雷达层）：通栏统一 DDL 日程模块（4 周点阵微历 + 14 天议程流 / 全月网格）
  // ==========================================================================
  const calEvents = buildCalendarEvents(state.courses, state.homeworks.todo, state.opportunities, {
    today,
    mode: uiState.calMode,
    kaoyanEvents: isKaoyanPrimary ? kaoyanSummary.calendarEvents : [],
  });

  const calCard = setKey(el("section", "sh-card sh-cal-card"), "cc-calendar");
  const calHead = el("div", "sh-card-head");
  calHead.appendChild(
    el("div", "sh-card-title", "统一 DDL 日程")
  );

  const calControls = el("div", "sh-cal-controls");
  const modeGroup = el("div", "sh-seg");
  const modeOptions = isKaoyanPrimary
    ? [
        ["all", "全部"],
        ["academic", "考研学业"],
        ["kaoyan", "仅考研"],
        ["active-opp", "在研机会"],
      ]
    : [
        ["all", "全部"],
        ["academic", "考与作业"],
        ["active-opp", "在研机会"],
      ];
  for (const [mKey, mLabel] of modeOptions) {
    const b = el("button", `sh-seg-btn ${uiState.calMode === mKey ? "is-active" : ""}`, mLabel);
    b.type = "button";
    on(b, "click", () => {
      uiState.calMode = mKey;
      callbacks.rerender();
    });
    modeGroup.appendChild(b);
  }
  calControls.appendChild(modeGroup);

  if (canFullMonth) {
    const viewSeg = el("div", "sh-seg");
    for (const [vKey, vLabel] of [["compact", "紧凑"], ["grid", "全月"]]) {
      const vb = el("button", `sh-seg-btn ${uiState.calLayout === vKey ? "is-active" : ""}`, vLabel);
      vb.type = "button";
      on(vb, "click", () => {
        uiState.calLayout = vKey;
        callbacks.rerender();
      });
      viewSeg.appendChild(vb);
    }
    calControls.appendChild(viewSeg);
  }
  calHead.appendChild(calControls);
  calCard.appendChild(calHead);

  const useFullGrid = uiState.calLayout === "grid" && canFullMonth;
  if (useFullGrid) {
    calCard.appendChild(renderCalendarGrid(calEvents, today, store, uiState, callbacks));
  } else {
    calCard.appendChild(renderRadarAgendaSplit(calEvents, today, store, uiState, callbacks, isKaoyanPrimary));
  }
  root.appendChild(calCard);

  container.appendChild(root);
}

function renderActiveOppRow(opp, store, uiState, callbacks) {
  const row = setKey(el("div", "sh-item-row sh-active-opp-row"), `active-opp-${opp.id}`);
  const hasCustom = opp.user
    && typeof opp.user.custom_weekly_hours === "number"
    && Number.isFinite(opp.user.custom_weekly_hours)
    && opp.user.custom_weekly_hours >= 0;
  const defaultWh = getOppDefaultWeeklyHoursUpper(opp);
  const effWh = getOppEffectiveWeeklyHours(opp);
  const isRange = !hasCustom
    && Array.isArray(opp.weekly_hours)
    && opp.weekly_hours.length >= 2
    && typeof opp.weekly_hours[0] === "number" && Number.isFinite(opp.weekly_hours[0]) && opp.weekly_hours[0] >= 0
    && typeof opp.weekly_hours[1] === "number" && Number.isFinite(opp.weekly_hours[1]) && opp.weekly_hours[1] >= 0
    && opp.weekly_hours[0] !== opp.weekly_hours[1];

  const isEditing = uiState.editingHoursOppId === opp.id;

  const mainEl = el("div", "sh-item-main");
  const topLine = el("div", "sh-active-opp-head");
  const titleBlock = el("div", "sh-item-main");
  titleBlock.appendChild(el("div", "sh-item-title", escapeHtml(opp.name)));
  titleBlock.appendChild(
    el(
      "div",
      "sh-item-meta",
      `${escapeHtml(opp.direction)} · ${effWh}h/周${hasCustom ? "（自定）" : (isRange ? "（区间上限）" : "")} · 截止 ${escapeHtml(opp.next_deadline || "滚动")}`
    )
  );
  topLine.appendChild(titleBlock);

  const act = el("div", "sh-item-actions sh-hover-reveal-actions");
  const editHoursBtn = el("button", `sh-btn sh-btn-ghost sh-btn-sm ${isEditing ? "is-active" : ""}`, isEditing ? "收起" : "调工时");
  editHoursBtn.type = "button";
  on(editHoursBtn, "click", () => {
    uiState.editingHoursOppId = isEditing ? null : opp.id;
    callbacks.rerender();
  });
  act.appendChild(editHoursBtn);

  const doneBtn = el("button", "sh-btn sh-btn-pine sh-btn-sm", `${ICONS.check(12)}<span>完成</span>`);
  doneBtn.type = "button";
  on(doneBtn, "click", async () => {
    await runOpportunityAction(store, opp.id, "complete", {}, {
      onSuccess: () => {
        if (uiState.editingHoursOppId === opp.id) uiState.editingHoursOppId = null;
      },
    });
  });
  act.appendChild(doneBtn);

  if (isSafeExternalUrl(opp.entry_url)) {
    const openA = el("a", "sh-icon-btn", ICONS.external(13));
    openA.href = opp.entry_url;
    openA.target = "_blank";
    openA.rel = "noopener noreferrer";
    openA.title = "打开官网";
    openA.setAttribute("aria-label", `打开 ${opp.name} 官网`);
    act.appendChild(openA);
  }
  topLine.appendChild(act);
  mainEl.appendChild(topLine);

  // 点击「调工时」才原地展开编辑抽屉（CSS Grid 0fr -> 1fr 平滑进场，默认态 0 常驻 <input>）
  if (isEditing) {
    const collapse = setKey(el("div", "sh-collapse is-open"), `hours-drawer-${opp.id}`);
    const drawer = el("div", "sh-collapse-inner sh-inline-drawer");
    const hoursRow = el("div", "sh-inline-hours");
    const hoursLabel = el("label", "sh-inline-hours-label");
    hoursLabel.appendChild(el("span", "sh-muted-tag", "周工时 (h)"));
    const whIn = document.createElement("input");
    whIn.type = "number";
    whIn.min = "0";
    whIn.max = "20";
    whIn.step = "0.5";
    whIn.className = "sh-input sh-input-hours";
    whIn.placeholder = `默认 ${defaultWh}`;
    whIn.value = hasCustom ? String(opp.user.custom_weekly_hours) : "";
    whIn.setAttribute("aria-label", `${opp.name} 自定周工时`);
    hoursLabel.appendChild(whIn);
    hoursRow.appendChild(hoursLabel);

    const errEl = el("div", "sh-inline-error");
    errEl.style.display = "none";

    const resolveHoursEls = (ev) => {
      const liveDrawer = ev?.currentTarget?.closest?.(".sh-inline-drawer") || null;
      return {
        input: liveDrawer?.querySelector?.(".sh-input-hours") || whIn,
        err: liveDrawer?.querySelector?.(".sh-inline-error") || errEl,
      };
    };

    const saveHours = async (ev) => {
      const { input, err } = resolveHoursEls(ev);
      if (input.validity?.badInput) {
        err.textContent = "自定周工时须为 0 至 20 之间的数字";
        err.style.display = "";
        store._notify("自定周工时须为 0 至 20 之间的数字");
        return;
      }
      const raw = input.value.trim();
      if (raw === "") {
        await runOpportunityAction(store, opp.id, "update-meta", { custom_weekly_hours: null }, {
          onSuccess: () => {
            err.style.display = "none";
            uiState.editingHoursOppId = null;
          },
          onFailure: ({ failMessage }) => {
            err.textContent = failMessage;
            err.style.display = "";
          },
        });
        return;
      }
      const num = Number(raw);
      if (!Number.isFinite(num) || num < 0 || num > 20) {
        err.textContent = "自定周工时须在 0 至 20 小时之间";
        err.style.display = "";
        store._notify("自定周工时须在 0 至 20 小时之间");
        return;
      }
      await runOpportunityAction(store, opp.id, "update-meta", { custom_weekly_hours: round1(num) }, {
        onSuccess: () => {
          err.style.display = "none";
          uiState.editingHoursOppId = null;
        },
        onFailure: ({ failMessage }) => {
          err.textContent = failMessage;
          err.style.display = "";
        },
      });
    };

    on(whIn, "keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        saveHours(e);
      }
    });

    const saveWhBtn = el("button", "sh-btn sh-btn-primary sh-btn-sm", "保存工时");
    saveWhBtn.type = "button";
    on(saveWhBtn, "click", (ev) => saveHours(ev));
    hoursRow.appendChild(saveWhBtn);

    if (hasCustom) {
      const resetWhBtn = el("button", "sh-btn sh-btn-ghost sh-btn-sm", "恢复默认");
      resetWhBtn.type = "button";
      on(resetWhBtn, "click", async (ev) => {
        const { err } = resolveHoursEls(ev);
        await runOpportunityAction(store, opp.id, "update-meta", { custom_weekly_hours: null }, {
          onSuccess: () => {
            err.style.display = "none";
            uiState.editingHoursOppId = null;
          },
          onFailure: ({ failMessage }) => {
            err.textContent = failMessage;
            err.style.display = "";
          },
        });
      });
      hoursRow.appendChild(resetWhBtn);
    }

    drawer.appendChild(hoursRow);
    drawer.appendChild(errEl);
    collapse.appendChild(drawer);
    mainEl.appendChild(collapse);
  }

  row.appendChild(mainEl);
  return row;
}

function renderFocusedTriageItem(opp, today, store, uiState, callbacks, budgetCtx = {}) {
  const box = setKey(el("article", "sh-triage-item sh-triage-single"), `triage-item-${opp.id}`);
  const wh = formatOppWeeklyHours(opp, { fallback: "工时待核" });
  const cost = typeof opp.max_cny === "number" ? `≤${opp.max_cny}元` : "费用待核";
  const fitLabel = opp.fit_level === "direct" ? "直接推进" : "附条件";
  const fitTone = opp.fit_level === "direct" ? "pine" : "ochre";
  const isExpired = isOppDeadlineExpired(opp, today);

  const usedHours = Number(budgetCtx.usedHours ?? store.getActiveWeeklyHours());
  const capHours = Number(budgetCtx.capHours ?? store.state.preferences?.weekly_hours_cap ?? 6);
  const oppWh = getOppEffectiveWeeklyHours(opp);
  const budgetWarn = getBudgetWarningText({ usedHours, capHours, oppHours: oppWh, isAdopt: true });

  box.innerHTML = `
    <div class="sh-triage-name">${escapeHtml(opp.name)}</div>
    <div class="sh-triage-meta">
      <span class="sh-pill sh-pill-${fitTone}">${fitLabel}</span>
      ${isExpired ? `<span class="sh-pill sh-pill-cinnabar">已过期</span>` : ""}
      <span>${escapeHtml(opp.direction)} · 截止 ${escapeHtml(opp.next_deadline || "滚动")} · ${escapeHtml(wh)} · ${escapeHtml(cost)}</span>
    </div>
    <div class="sh-triage-line">${escapeHtml(opp.value || "见原文")}${opp.zero_base_gap ? `（缺口：${escapeHtml(opp.zero_base_gap)}）` : ""}</div>
    ${budgetWarn ? `<div class="sh-budget-warn">${alertSvg(13)}<span>${escapeHtml(budgetWarn)}</span></div>` : ""}
  `;

  const btns = el("div", "sh-btn-row");
  const adoptBtn = el(
    "button",
    `sh-btn ${budgetWarn ? "sh-btn-ochre" : "sh-btn-primary"} sh-btn-sm`,
    `${ICONS.check(13)}<span>${budgetWarn ? "采纳（超预算）" : "收下"}</span>`
  );
  adoptBtn.type = "button";
  on(adoptBtn, "click", async () => {
    if (budgetWarn) {
      uiState.confirmAdoptId = uiState.confirmAdoptId === opp.id ? null : opp.id;
      callbacks.rerender();
      return;
    }
    await runOpportunityAction(store, opp.id, "adopt", {}, {
      onSuccess: () => {
        const hadConfirm = uiState.confirmAdoptId != null;
        uiState.confirmAdoptId = null;
        if (hadConfirm) callbacks.rerender();
      },
    });
  });
  btns.appendChild(adoptBtn);

  const saveBtn = el("button", "sh-btn sh-btn-ghost sh-btn-sm", `${ICONS.bookmark(13)}<span>稍后</span>`);
  saveBtn.type = "button";
  on(saveBtn, "click", async () => {
    await runOpportunityAction(store, opp.id, "save", {}, {
      onSuccess: () => {
        if (uiState.confirmAdoptId === opp.id) {
          uiState.confirmAdoptId = null;
          callbacks.rerender();
        }
      },
    });
  });
  btns.appendChild(saveBtn);

  const dismissOpen = uiState.dismissingId === opp.id;
  const disBtn = el("button", `sh-btn sh-btn-ghost sh-btn-sm ${dismissOpen ? "is-active" : ""}`, `<span>忽略 ▾</span>`);
  disBtn.type = "button";
  on(disBtn, "click", () => {
    uiState.dismissingId = dismissOpen ? null : opp.id;
    callbacks.rerender();
  });
  btns.appendChild(disBtn);

  if (isSafeExternalUrl(opp.entry_url)) {
    const a = el("a", "sh-icon-btn", ICONS.external(13));
    a.href = opp.entry_url;
    a.target = "_blank";
    a.rel = "noopener noreferrer";
    a.title = "查看原文";
    a.setAttribute("aria-label", `查看 ${opp.name} 原文`);
    btns.appendChild(a);
  }
  box.appendChild(btns);

  if (uiState.confirmAdoptId === opp.id && budgetWarn) {
    const confirmBar = el("div", "sh-confirm-bar");
    confirmBar.appendChild(el("span", "", `${escapeHtml(budgetWarn)} 仍要采纳推进吗？`));
    const cBtns = el("div", "sh-btn-row");
    const yesBtn = el("button", "sh-btn sh-btn-ochre sh-btn-sm", "仍要采纳");
    yesBtn.type = "button";
    on(yesBtn, "click", async () => {
      await runOpportunityAction(store, opp.id, "adopt", {}, {
        onSuccess: () => {
          const hadConfirm = uiState.confirmAdoptId != null;
          uiState.confirmAdoptId = null;
          if (hadConfirm) callbacks.rerender();
        },
      });
    });
    const noBtn = el("button", "sh-btn sh-btn-ghost sh-btn-sm", "取消");
    noBtn.type = "button";
    on(noBtn, "click", () => {
      uiState.confirmAdoptId = null;
      callbacks.rerender();
    });
    cBtns.appendChild(yesBtn);
    cBtns.appendChild(noBtn);
    confirmBar.appendChild(cBtns);
    box.appendChild(confirmBar);
  }

  if (dismissOpen) {
    const collapse = setKey(el("div", "sh-collapse is-open"), `triage-reasons-${opp.id}`);
    const reasonWrap = el("div", "sh-collapse-inner sh-reason-chips");
    reasonWrap.appendChild(el("div", "sh-reason-hint", "点选原因（计入下次日报洞察）："));
    for (const r of DISMISS_REASONS) {
      const chip = el("button", "sh-chip-btn", escapeHtml(r));
      chip.type = "button";
      on(chip, "click", async () => {
        await runOpportunityAction(store, opp.id, "dismiss", { reason: r }, {
          onSuccess: () => {
            const hadDismiss = uiState.dismissingId != null;
            uiState.dismissingId = null;
            if (hadDismiss) callbacks.rerender();
          },
        });
      });
      reasonWrap.appendChild(chip);
    }
    collapse.appendChild(reasonWrap);
    box.appendChild(collapse);
  }

  return box;
}

function renderRadarAgendaSplit(events, today, store, uiState, callbacks, isKaoyanPrimary) {
  const layout = el("div", "sh-cal-radar-layout");

  // --- 左 260px：4 周紧凑点阵微历（密度雷达） ---
  const miniWrap = el("div", "sh-mini-cal");
  const baseDate = parseYMD(today) || new Date();
  const offsetWeeks = Number(uiState.calWeekOffset || 0);
  const dow = (baseDate.getDay() + 6) % 7;
  const start = new Date(baseDate.getFullYear(), baseDate.getMonth(), baseDate.getDate() - dow + offsetWeeks * 28);
  const end = new Date(start.getFullYear(), start.getMonth(), start.getDate() + 27);
  const startYmd = formatYMD(start);
  const endYmd = formatYMD(end);

  const nav = el("div", "sh-mini-cal-nav");
  const prevBtn = el("button", "sh-icon-btn", "‹");
  prevBtn.type = "button";
  prevBtn.title = "上 4 周";
  prevBtn.setAttribute("aria-label", "上 4 周");
  on(prevBtn, "click", () => {
    uiState.calWeekOffset = offsetWeeks - 1;
    uiState.selectedCalDay = null;
    callbacks.rerender();
  });

  const rangeBtn = el("button", "sh-link-btn is-muted", `${startYmd.slice(5)} – ${endYmd.slice(5)}`);
  rangeBtn.type = "button";
  rangeBtn.title = "回到当前 4 周";
  on(rangeBtn, "click", () => {
    uiState.calWeekOffset = 0;
    uiState.selectedCalDay = null;
    callbacks.rerender();
  });

  const nextBtn = el("button", "sh-icon-btn", "›");
  nextBtn.type = "button";
  nextBtn.title = "下 4 周";
  nextBtn.setAttribute("aria-label", "下 4 周");
  on(nextBtn, "click", () => {
    uiState.calWeekOffset = offsetWeeks + 1;
    uiState.selectedCalDay = null;
    callbacks.rerender();
  });

  nav.appendChild(prevBtn);
  nav.appendChild(rangeBtn);
  nav.appendChild(nextBtn);
  miniWrap.appendChild(nav);

  const byDate = new Map();
  for (const ev of events) {
    if (!byDate.has(ev.date)) byDate.set(ev.date, []);
    byDate.get(ev.date).push(ev);
  }

  const grid = el("div", "sh-mini-cal-grid");
  for (const wk of ["一", "二", "三", "四", "五", "六", "日"]) {
    grid.appendChild(el("div", "sh-mini-cal-dow", wk));
  }

  for (let i = 0; i < 28; i++) {
    const cur = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i);
    const ymd = formatYMD(cur);
    const isToday = ymd === today;
    const isPast = ymd < today;
    const isSel = uiState.selectedCalDay === ymd;
    const dayEvs = byDate.get(ymd) || [];

    const cell = el(
      "button",
      `sh-mini-day ${isToday ? "is-today" : ""} ${isPast ? "is-past" : ""} ${isSel ? "is-selected" : ""} ${dayEvs.length ? "has-events" : ""}`
    );
    cell.type = "button";
    cell.title = dayEvs.length ? `${ymd}（${dayEvs.length} 项）` : ymd;

    const dotsHtml = dayEvs
      .slice(0, 4)
      .map(ev => `<span class="sh-mini-dot sh-mini-dot-${mapEventDotTone(ev.kind)}" aria-hidden="true"></span>`)
      .join("");
    cell.innerHTML = `<span class="sh-mini-num">${cur.getDate()}</span><span class="sh-mini-dots">${dotsHtml}</span>`;
    on(cell, "click", () => {
      uiState.selectedCalDay = isSel ? null : ymd;
      callbacks.rerender();
    });
    grid.appendChild(cell);
  }
  miniWrap.appendChild(grid);

  miniWrap.appendChild(
    el(
      "div",
      "sh-legend sh-mini-legend",
      `${isKaoyanPrimary ? `<span class="sh-dot sh-dot-accent">考研/机会</span>` : `<span class="sh-dot sh-dot-accent">机会</span>`}
       <span class="sh-dot sh-dot-cinnabar">闭卷</span>
       <span class="sh-dot sh-dot-indigo">开卷</span>
       <span class="sh-dot sh-dot-ochre">作业</span>`
    )
  );
  layout.appendChild(miniWrap);

  // --- 右 1fr：近 14 天时间线议程流（点左侧日期即时定位） ---
  const agendaPane = el("div", "sh-cal-agenda-pane");
  if (uiState.selectedCalDay) {
    const selBar = el("div", "sh-cal-selected-bar");
    selBar.appendChild(el("span", "sh-muted-tag", `已定位：${escapeHtml(uiState.selectedCalDay)}`));
    const clearSel = el("button", "sh-link-btn is-muted", "查看近 14 天全部");
    clearSel.type = "button";
    on(clearSel, "click", () => {
      uiState.selectedCalDay = null;
      callbacks.rerender();
    });
    selBar.appendChild(clearSel);
    agendaPane.appendChild(selBar);
  }
  agendaPane.appendChild(renderAgendaTimeline(events, today, store, uiState, callbacks));
  layout.appendChild(agendaPane);

  return layout;
}

function renderAgendaTimeline(events, today, store, uiState, callbacks) {
  const wrap = el("div", "sh-agenda");
  const selectedDay = uiState.selectedCalDay || null;

  let shown = [];
  let upcoming = [];
  if (selectedDay) {
    shown = events.filter(e => e.date === selectedDay);
    if (!shown.length) {
      wrap.appendChild(el("div", "sh-empty", `${selectedDay} 暂无日程节点。`));
      return wrap;
    }
  } else {
    const overdueHws = events.filter(e => e.kind === "homework" && e.date < today);
    upcoming = events.filter(e => e.date >= today);
    const showAll = Boolean(uiState.agendaShowAll);
    const shownUpcoming = showAll ? upcoming : upcoming.slice(0, 14);
    shown = [...overdueHws, ...shownUpcoming];
    if (!shown.length) {
      shown = events.slice(-6);
    }
    if (!shown.length) {
      wrap.appendChild(el("div", "sh-empty", "当前筛选范围内暂无待办 DDL。"));
      return wrap;
    }
  }

  const groups = new Map();
  for (const ev of shown) {
    if (!groups.has(ev.date)) groups.set(ev.date, []);
    groups.get(ev.date).push(ev);
  }

  const weekNames = ["日", "一", "二", "三", "四", "五", "六"];
  for (const [dtStr, list] of groups.entries()) {
    const safeStr = typeof dtStr === "string" ? dtStr : "";
    const dt = parseYMD(safeStr);
    const left = dt ? diffDays(safeStr, today) : null;
    const isOverdue = left !== null && left < 0;
    const leftTxt = left === null
      ? "日期待核"
      : left === 0
        ? "今天"
        : left === 1
          ? "明天"
          : left > 1
            ? `${left}天后`
            : `逾期${-left}天`;
    const mdHtml = dt ? escapeHtml(safeStr.slice(5)) : escapeHtml(safeStr || "待核");
    const wkHtml = dt ? `周${weekNames[dt.getDay()]} · ${leftTxt}` : leftTxt;
    const row = setKey(el("div", `sh-agenda-day ${left === 0 ? "is-today" : ""} ${isOverdue ? "is-overdue" : ""}`), `ag-${safeStr}`);
    row.appendChild(
      el(
        "div",
        "sh-agenda-date",
        `<div class="sh-agenda-md">${mdHtml}</div><div class="sh-agenda-wk">${wkHtml}</div>`
      )
    );
    const items = el("div", "sh-agenda-events");
    for (const ev of list) {
      const btn = el("button", `sh-ev-pill sh-ev-${ev.kind}`);
      btn.type = "button";
      btn.innerHTML = `<span class="sh-ev-badge">${escapeHtml(ev.badge)}</span><span class="sh-ev-title">${escapeHtml(ev.title)}</span>`;
      on(btn, "click", () => openCalendarEvent(ev, store, callbacks));
      items.appendChild(btn);
    }
    row.appendChild(items);
    wrap.appendChild(row);
  }

  if (!selectedDay && upcoming.length > 14) {
    const showAll = Boolean(uiState.agendaShowAll);
    const toggleBtn = el(
      "button",
      "sh-btn sh-btn-ghost sh-btn-sm sh-mt-xs",
      showAll ? "收起部分未来 DDL" : `展开全部未来 DDL（共 ${upcoming.length} 项）`
    );
    toggleBtn.type = "button";
    on(toggleBtn, "click", () => {
      uiState.agendaShowAll = !showAll;
      callbacks.rerender();
    });
    wrap.appendChild(toggleBtn);
  }

  return wrap;
}

function renderCalendarGrid(events, today, store, uiState, callbacks) {
  const wrap = el("div", "sh-cal-grid-wrap");
  const baseDate = parseYMD(today) || new Date();
  const offsetWeeks = Number(uiState.calWeekOffset || 0);
  const dow = (baseDate.getDay() + 6) % 7;
  const start = new Date(baseDate.getFullYear(), baseDate.getMonth(), baseDate.getDate() - dow + offsetWeeks * 28);
  const end = new Date(start.getFullYear(), start.getMonth(), start.getDate() + 27);
  const startYmd = formatYMD(start);
  const endYmd = formatYMD(end);

  const beforeCount = events.filter(ev => ev.date < startYmd).length;
  const afterCount = events.filter(ev => ev.date > endYmd).length;

  const navBar = el("div", "sh-cal-nav");
  const navLeft = el("div", "sh-btn-row");

  const prevBtn = el("button", "sh-btn sh-btn-ghost sh-btn-sm", "← 上 4 周");
  prevBtn.type = "button";
  on(prevBtn, "click", () => {
    uiState.calWeekOffset = offsetWeeks - 1;
    uiState.expandedCalDay = null;
    callbacks.rerender();
  });

  const todayBtn = el("button", "sh-btn sh-btn-ghost sh-btn-sm", "回今天");
  todayBtn.type = "button";
  todayBtn.disabled = offsetWeeks === 0;
  on(todayBtn, "click", () => {
    uiState.calWeekOffset = 0;
    uiState.expandedCalDay = null;
    callbacks.rerender();
  });

  const nextBtn = el("button", "sh-btn sh-btn-ghost sh-btn-sm", "下 4 周 →");
  nextBtn.type = "button";
  on(nextBtn, "click", () => {
    uiState.calWeekOffset = offsetWeeks + 1;
    uiState.expandedCalDay = null;
    callbacks.rerender();
  });

  navLeft.appendChild(prevBtn);
  navLeft.appendChild(todayBtn);
  navLeft.appendChild(nextBtn);
  navBar.appendChild(navLeft);

  const outHints = [];
  if (beforeCount > 0) outHints.push(`前 ${beforeCount} 项`);
  if (afterCount > 0) outHints.push(`后 ${afterCount} 项`);
  const outLabel = outHints.length ? ` · 窗外：${outHints.join(" / ")}` : "";
  navBar.appendChild(el("span", "sh-muted-tag", `${startYmd.slice(5)} ～ ${endYmd.slice(5)}${outLabel}`));
  wrap.appendChild(navBar);

  const byDate = new Map();
  for (const ev of events) {
    if (!byDate.has(ev.date)) byDate.set(ev.date, []);
    byDate.get(ev.date).push(ev);
  }

  const grid = el("div", "sh-cal-grid");
  for (const wk of ["一", "二", "三", "四", "五", "六", "日"]) {
    grid.appendChild(el("div", "sh-cal-dow", `周${wk}`));
  }

  for (let i = 0; i < 28; i++) {
    const cur = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i);
    const ymd = formatYMD(cur);
    const isToday = ymd === today;
    const isPast = ymd < today;
    const cell = el("div", `sh-cal-cell ${isToday ? "is-today" : ""} ${isPast ? "is-past" : ""}`);
    cell.appendChild(
      el("div", "sh-cal-num", cur.getDate() === 1 || i === 0 ? `${cur.getMonth() + 1}/${cur.getDate()}` : `${cur.getDate()}`)
    );

    const dayEvs = byDate.get(ymd) || [];
    for (const ev of dayEvs.slice(0, 3)) {
      const chip = el("button", `sh-cal-chip sh-ev-${ev.kind}`, escapeHtml(ev.title));
      chip.type = "button";
      chip.title = `[${ev.badge}] ${ev.title} ${ev.meta ? "— " + ev.meta : ""}`;
      on(chip, "click", () => openCalendarEvent(ev, store, callbacks));
      cell.appendChild(chip);
    }
    if (dayEvs.length > 3) {
      const moreBtn = el("button", "sh-cal-more", `+${dayEvs.length - 3} 项`);
      moreBtn.type = "button";
      on(moreBtn, "click", () => {
        uiState.expandedCalDay = uiState.expandedCalDay === ymd ? null : ymd;
        callbacks.rerender();
      });
      cell.appendChild(moreBtn);
    }
    grid.appendChild(cell);
  }
  wrap.appendChild(grid);

  if (uiState.expandedCalDay && uiState.expandedCalDay >= startYmd && uiState.expandedCalDay <= endYmd) {
    const dayList = byDate.get(uiState.expandedCalDay) || [];
    if (dayList.length) {
      const drawer = el("div", "sh-cal-expanded sh-mt-sm");
      const dHead = el("div", "sh-card-head");
      dHead.appendChild(el("strong", "", `${uiState.expandedCalDay} 全部事件（${dayList.length} 项）`));
      const closeBtn = el("button", "sh-btn sh-btn-ghost sh-btn-sm", "收起");
      closeBtn.type = "button";
      on(closeBtn, "click", () => {
        uiState.expandedCalDay = null;
        callbacks.rerender();
      });
      dHead.appendChild(closeBtn);
      drawer.appendChild(dHead);

      const evWrap = el("div", "sh-agenda-events sh-mt-xs");
      for (const ev of dayList) {
        const pill = el("button", `sh-ev-pill sh-ev-${ev.kind}`);
        pill.type = "button";
        pill.innerHTML = `<span class="sh-ev-badge">${escapeHtml(ev.badge)}</span><span class="sh-ev-title">${escapeHtml(ev.title)}${ev.meta ? ` · ${escapeHtml(ev.meta)}` : ""}</span>`;
        on(pill, "click", () => openCalendarEvent(ev, store, callbacks));
        evWrap.appendChild(pill);
      }
      drawer.appendChild(evWrap);
      wrap.appendChild(drawer);
    }
  }

  return wrap;
}
