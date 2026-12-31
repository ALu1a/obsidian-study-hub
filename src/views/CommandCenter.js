// 视图 1：总指挥台（Command Center）
// 顶部四维态势栏 + 四合一统一 DDL 日历（桌面/平板横屏 7 列网格 / 手机默认纵向时间线）+ 双栏今日执行与 15s 极速机会分诊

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

export function renderCommandCenter(container, store, uiState, callbacks) {
  const { state } = store;
  const today = state.today;
  const isMobile = isNarrow(uiState);
  const kaoyanSummary = computeKaoyanSummary(state.kaoyanState, today);
  const isKaoyanPrimary = Boolean(kaoyanSummary);

  if (uiState.calMode == null) uiState.calMode = "all"; // "all" | "academic" | "kaoyan" | "active-opp"
  if (!isKaoyanPrimary && uiState.calMode === "kaoyan") uiState.calMode = "all";
  if (uiState.calLayout == null) uiState.calLayout = isMobile ? "agenda" : "grid";
  if (uiState.calWeekOffset == null) uiState.calWeekOffset = 0;

  const root = el("div", "sh-view sh-cc");

  // 1. 顶部四维态势栏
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

  const masthead = el("header", "sh-masthead");
  const titleBlock = el("div", "sh-masthead-left");
  titleBlock.appendChild(
    el(
      "div",
      "sh-eyebrow",
      isKaoyanPrimary ? `${escapeHtml(kaoyanSummary.title)} · 主指挥台 · ${escapeHtml(today)}` : `学业与机会指挥台 · ${escapeHtml(today)}`
    )
  );
  titleBlock.appendChild(el("h2", "sh-title", "今日作战总览"));
  masthead.appendChild(titleBlock);

  const actions = el("div", "sh-masthead-actions");
  if (isKaoyanPrimary) {
    const kyBtn = el("button", "sh-btn sh-btn-primary sh-btn-sm", `${ICONS.target(14)}<span>28 考研看板</span>`);
    kyBtn.type = "button";
    kyBtn.addEventListener("click", () => callbacks.switchTab("kaoyan"));
    actions.appendChild(kyBtn);
  }
  const refBtn = el("button", "sh-btn sh-btn-ghost", `${ICONS.refresh(14)}<span>刷新</span>`);
  refBtn.type = "button";
  refBtn.addEventListener("click", () => store.refresh());
  actions.appendChild(refBtn);
  masthead.appendChild(actions);
  root.appendChild(masthead);

  // 四维指标标尺
  const kpiRow = el("section", "sh-kpi-grid");
  const addKpi = (label, value, sub, tone, onClick) => {
    const card = el("button", `sh-kpi sh-tone-${tone}`);
    card.type = "button";
    card.innerHTML = `
      <div class="sh-kpi-label">${escapeHtml(label)}</div>
      <div class="sh-kpi-val">${escapeHtml(value)}</div>
      <div class="sh-kpi-sub">${escapeHtml(sub)}</div>
    `;
    if (onClick) card.addEventListener("click", onClick);
    kpiRow.appendChild(card);
  };

  if (isKaoyanPrimary) {
    const cw = kaoyanSummary.currentWeek;
    const rq = kaoyanSummary.repairQueue;
    const tot = kaoyanSummary.totals;

    const weekVal = cw.checklistTotal > 0
      ? `${cw.week_id} · ${cw.checklistDone}/${cw.checklistTotal}`
      : `${cw.week_id} · 待定清单`;
    const examTail = kaoyanSummary.examDaysLeft !== null && kaoyanSummary.examDaysLeft >= 0
      ? ` · 初试参考约 ${kaoyanSummary.examDaysLeft} 天`
      : "";
    addKpi(
      "本周考研推进",
      weekVal,
      `${cw.modeMeta.shortLabel}${examTail}`,
      "kaoyan",
      () => callbacks.switchTab("kaoyan")
    );

    const lampVal = tot.tested > 0
      ? `绿灯 ${tot.green}/${tot.total}`
      : `共 ${tot.total} 考点`;
    const lampSub = rq.redCount > 0
      ? `待修红/深红 ${rq.redCount}（WIP ≤ ${rq.wipLimit}）${rq.dueCount ? ` · 复测 ${rq.dueCount}` : ""}`
      : rq.dueCount > 0
        ? `无红灯 · 到期复测 ${rq.dueCount}`
        : (tot.tested > 0 ? "当前无待修红灯" : "尚未开测，周六晚首轮周测");
    addKpi(
      "考纲灯树与待修",
      lampVal,
      lampSub,
      rq.wipExceeded ? "cinnabar" : (rq.redCount > 0 ? "ochre" : "pine"),
      () => callbacks.switchTab("kaoyan")
    );

    const hasAcadGuard = Boolean(nextExam) || todoHws.length > 0;
    const guardVal = nextExam
      ? (examLeft === 0 ? "今日期末" : `期末剩 ${examLeft} 天`)
      : todoHws.length > 0
        ? `待交 ${todoHws.length} 项`
        : "全部清零";
    const guardSub = nextExam
      ? `${nextExam.displayName || nextExam.course}${todoHws.length ? ` · 另有 ${todoHws.length} 项作业` : ""}`
      : todoHws.length > 0
        ? (urgentHws.length ? `其中 ${urgentHws.length} 项 3 日内截止` : "本科作业护栏")
        : "无本科期末与作业冲突";
    addKpi(
      "期末与作业护栏",
      guardVal,
      guardSub,
      (nextExam && examLeft <= 2) || urgentHws.length ? "ochre" : (hasAcadGuard ? "indigo" : "pine"),
      () => callbacks.switchTab(nextExam ? "review" : "homework")
    );

    addKpi(
      "在研工时 · 机会",
      `${usedHours} / ${capHours}h`,
      usedHours > capHours
        ? `超上限 ${overHours}h · 待分诊 ${inboxOpps.length}`
        : `在研 ${activeOpps.length} · 待分诊 ${inboxOpps.length}`,
      usedHours > capHours ? "cinnabar" : (inboxOpps.length ? "accent" : "pine"),
      () => switchToExplorer(callbacks, inboxOpps.length ? "inbox" : "active", null)
    );
  } else {
    addKpi(
      "下一场考试",
      nextExam ? (examLeft === 0 ? "今日开考" : `剩 ${examLeft} 天`) : (hasScheduledExam ? "本季已考完" : "暂无已排考期"),
      nextExam
        ? `${nextExam.displayName || nextExam.course} · ${nextExam.examDate.slice(5)}`
        : (hasScheduledExam ? "可前往复习室封存课程" : "当前课程均未设置考期"),
      nextExam && examLeft <= 2 ? "cinnabar" : "indigo",
      () => callbacks.switchTab("review")
    );
    addKpi(
      "待交作业",
      `${todoHws.length} 项`,
      urgentHws.length ? `其中 ${urgentHws.length} 项 3 日内截止` : "暂无 3 日内紧急项",
      urgentHws.length ? "ochre" : "pine",
      () => callbacks.switchTab("homework")
    );
    addKpi(
      "在研周工时",
      `${usedHours} / ${capHours}h`,
      usedHours > capHours
        ? `在研 ${activeOpps.length} 项 · 已超上限 ${overHours}h`
        : `在研 ${activeOpps.length} 项 · 剩 ${remainHours}h`,
      usedHours > capHours ? "cinnabar" : "accent",
      () => switchToExplorer(callbacks, "active", null)
    );
    addKpi(
      "待分诊机会",
      `${inboxOpps.length} 项`,
      inboxOpps.length
        ? (isMobile ? "15 秒一键采纳或去除" : "右栏 15 秒一键采纳或去除")
        : "收件箱已清空",
      inboxOpps.length ? "accent" : "pine",
      () => switchToExplorer(callbacks, "inbox", null)
    );
  }
  root.appendChild(kpiRow);

  // 1.5 首屏「28 考研周度推进」轻摘要卡
  if (isKaoyanPrimary) {
    const cw = kaoyanSummary.currentWeek;
    const rq = kaoyanSummary.repairQueue;
    const hero = el("section", "sh-card sh-ky-hero");
    const weekHeading = cw.label && cw.label !== cw.week_id ? `${cw.week_id} · ${cw.label}` : cw.week_id;
    const rangeTxt = cw.start && cw.end ? `${cw.start.slice(5)} ～ ${cw.end.slice(5)} · ` : "";
    const progressTxt = cw.checklistTotal > 0
      ? `本周清单 ${cw.checklistDone}/${cw.checklistTotal}`
      : "本周 3–5 条章节任务待定";
    hero.innerHTML = `
      <div class="sh-card-head">
        <div class="sh-card-title">${ICONS.target(15)}<span>28 考研周度推进 · ${escapeHtml(weekHeading)}</span></div>
        <div class="sh-badge-row">
          <span class="sh-pill sh-pill-kaoyan">${escapeHtml(cw.modeMeta.label)}</span>
          ${rq.redCount > 0 ? `<span class="sh-pill sh-pill-${rq.wipExceeded ? "deepred" : "cinnabar"}">待修 ${rq.redCount}</span>` : ""}
        </div>
      </div>
      <div class="sh-muted-line">${escapeHtml(rangeTxt)}${escapeHtml(progressTxt)} · ${escapeHtml(cw.modeMeta.desc)}</div>
      ${cw.checklistTotal > 0 ? `<div class="sh-bar"><div class="sh-bar-fill sh-bar-fill-kaoyan" style="width:${cw.checklistPct}%"></div></div>` : ""}
    `;

    for (const note of kaoyanSummary.upcomingNotes) {
      const prefix = note.isActiveNow ? "进行中" : `${note.daysUntil} 天后`;
      hero.appendChild(
        el(
          "div",
          "sh-ky-note-banner sh-mt-xs",
          `${ICONS.calendar(13)}<span><strong>${escapeHtml(prefix)} · ${escapeHtml(note.title)}</strong>${note.note ? `：${escapeHtml(note.note)}` : ""}</span>`
        )
      );
    }

    const heroBtns = el("div", "sh-btn-row sh-mt-xs");
    const b1 = el("button", "sh-btn sh-btn-primary sh-btn-sm", `${ICONS.target(13)}<span>进入 28 考研看板</span>`);
    b1.type = "button";
    b1.addEventListener("click", () => callbacks.switchTab("kaoyan"));
    heroBtns.appendChild(b1);

    const b2 = el("button", "sh-btn sh-btn-ghost sh-btn-sm", `${ICONS.book(13)}<span>阶段规划与复盘</span>`);
    b2.type = "button";
    b2.addEventListener("click", () => store.openFile(kaoyanSummary.links?.roadmap || "考研/planning/02_阶段规划与复盘.md"));
    heroBtns.appendChild(b2);

    const b3 = el("button", "sh-btn sh-btn-ghost sh-btn-sm", `${ICONS.scale(13)}<span>择校与考纲档案</span>`);
    b3.type = "button";
    b3.addEventListener("click", () => store.openFile(kaoyanSummary.links?.school || "考研/planning/01_择校与考纲档案.md"));
    heroBtns.appendChild(b3);

    hero.appendChild(heroBtns);
    root.appendChild(hero);
  }

  // 2. 统一 DDL 日历（五合一 / 四合一；桌面网格 / 手机默认纵向时间线 + 一键切换）
  const calEvents = buildCalendarEvents(state.courses, state.homeworks.todo, state.opportunities, {
    today,
    mode: uiState.calMode,
    kaoyanEvents: isKaoyanPrimary ? kaoyanSummary.calendarEvents : [],
  });

  const calCard = el("section", "sh-card sh-cal-card");
  const calHead = el("div", "sh-card-head");
  calHead.appendChild(
    el(
      "div",
      "sh-card-title",
      `${ICONS.calendar(15)}<span>${isKaoyanPrimary ? "五合一统一 DDL 日历" : "四合一统一 DDL 日历"}</span>`
    )
  );

  const calControls = el("div", "sh-cal-controls");
  const modeGroup = el("div", "sh-seg");
  const modeOptions = isKaoyanPrimary
    ? [
        ["all", "全部"],
        ["academic", "考研与学业"],
        ["kaoyan", "仅考研"],
        ["active-opp", "仅在研机会"],
      ]
    : [
        ["all", "全部"],
        ["academic", "仅考与作业"],
        ["active-opp", "仅在研机会"],
      ];
  for (const [mKey, mLabel] of modeOptions) {
    const b = el("button", `sh-seg-btn ${uiState.calMode === mKey ? "is-active" : ""}`, mLabel);
    b.type = "button";
    b.addEventListener("click", () => {
      uiState.calMode = mKey;
      callbacks.rerender();
    });
    modeGroup.appendChild(b);
  }
  calControls.appendChild(modeGroup);

  const layoutBtn = el(
    "button",
    "sh-btn sh-btn-ghost sh-btn-sm",
    uiState.calLayout === "agenda"
      ? `${ICONS.grid(13)}<span>网格视图</span>`
      : `${ICONS.list(13)}<span>时间线</span>`
  );
  layoutBtn.type = "button";
  layoutBtn.addEventListener("click", () => {
    uiState.calLayout = uiState.calLayout === "agenda" ? "grid" : "agenda";
    callbacks.rerender();
  });
  calControls.appendChild(layoutBtn);
  calHead.appendChild(calControls);
  calCard.appendChild(calHead);

  // Legend
  calCard.appendChild(
    el(
      "div",
      "sh-legend",
      `${isKaoyanPrimary ? `<span class="sh-dot sh-dot-kaoyan">考研节点</span>` : ""}
       <span class="sh-dot sh-dot-cinnabar">闭卷考</span>
       <span class="sh-dot sh-dot-indigo">开卷考</span>
       <span class="sh-dot sh-dot-ochre">作业截止</span>
       <span class="sh-dot sh-dot-accent">机会截止</span>
       <span class="sh-dot sh-dot-pine">已考/已过</span>`
    )
  );

  if (uiState.calLayout === "agenda") {
    calCard.appendChild(renderAgendaTimeline(calEvents, today, store, uiState, callbacks));
  } else {
    calCard.appendChild(renderCalendarGrid(calEvents, today, store, uiState, callbacks));
  }
  root.appendChild(calCard);

  // 3. 高效双栏执行区（考研主导：左栏本周考研摘要+期末作业护栏；右栏在研机会+15秒分诊）
  const split = el("div", "sh-split");

  // --- 左栏 ---
  const leftCol = el("div", "sh-col");

  if (isKaoyanPrimary) {
    const cw = kaoyanSummary.currentWeek;
    const rq = kaoyanSummary.repairQueue;
    const kyMini = el("section", "sh-card");
    const mHead = el("div", "sh-card-head");
    mHead.appendChild(el("div", "sh-card-title", `${ICONS.target(15)}<span>本周考研摘要（${escapeHtml(cw.week_id)}）</span>`));
    const openKy = el("button", "sh-btn sh-btn-ghost sh-btn-sm", "进入看板");
    openKy.type = "button";
    openKy.addEventListener("click", () => callbacks.switchTab("kaoyan"));
    mHead.appendChild(openKy);
    kyMini.appendChild(mHead);

    const openTasks = cw.checklist.filter(it => !it.done);
    if (openTasks.length) {
      for (const it of openTasks.slice(0, 4)) {
        kyMini.appendChild(
          el(
            "div",
            "sh-item-row",
            `<div class="sh-item-main">
              <div class="sh-item-title"><span class="sh-pill sh-pill-muted">${escapeHtml(it.subject)}</span> ${escapeHtml(it.text)}</div>
            </div>`
          )
        );
      }
    } else if (cw.checklistTotal > 0) {
      kyMini.appendChild(el("div", "sh-muted-line", "本周清单已全部勾选完成。"));
    } else {
      kyMini.appendChild(el("div", "sh-muted-line", "本周 3–5 条章节任务待周初确定。"));
    }

    if (rq.wipPriority.length) {
      kyMini.appendChild(el("div", "sh-field-label sh-mt-xs", `下周优先待修（WIP ≤ ${rq.wipLimit}）`));
      for (const pt of rq.wipPriority) {
        kyMini.appendChild(
          el(
            "div",
            "sh-item-row",
            `<div class="sh-item-main">
              <div class="sh-item-title">
                <span class="sh-pill sh-pill-${pt.statusMeta.tone}">${escapeHtml(pt.statusMeta.label)}</span>
                <strong>${escapeHtml(pt.name)}</strong>
                ${pt.paper_ref ? `<code class="sh-ky-paper-ref">${escapeHtml(pt.paper_ref)}</code>` : ""}
              </div>
              <div class="sh-item-meta">${escapeHtml(pt.chapterTitle)}${pt.last_error ? ` · ${escapeHtml(pt.last_error)}` : ""}</div>
            </div>`
          )
        );
      }
    }
    leftCol.appendChild(kyMini);
  }

  if (nextExam) {
    const qs = nextExam.qStats || { total: 0, mastered: 0, wrong: 0, must: 0 };
    const pct = qs.total ? Math.round((qs.mastered / qs.total) * 100) : 0;
    const mwCount = getCourseDeckCount(store, nextExam, "must-or-wrong");
    const sprintFilter = mwCount > 0 ? "must-or-wrong" : "all";
    const sprintCount = mwCount > 0 ? mwCount : qs.total;

    const sprint = el("section", "sh-card sh-sprint-card");
    sprint.innerHTML = `
      <div class="sh-card-head">
        <div class="sh-card-title">${ICONS.book(15)}<span>即将开考冲刺：${escapeHtml(nextExam.displayName || nextExam.course)}</span></div>
        <span class="sh-pill sh-pill-${examLeft <= 1 ? "cinnabar" : "indigo"}">${examLeft === 0 ? "今日开考" : `剩 ${examLeft} 天`}</span>
      </div>
      <div class="sh-muted-line">${escapeHtml(nextExam.examDate)} ${escapeHtml(nextExam.examTime)} · ${escapeHtml(nextExam.examRoom || "考场待核")} · ${escapeHtml(nextExam.examType)}</div>
      <div class="sh-progress-row">
        <span>题库掌握 ${qs.mastered}/${qs.total} 题（错题 ${qs.wrong} · 必考 ${qs.must}）</span>
        <span>${pct}%</span>
      </div>
      <div class="sh-bar"><div class="sh-bar-fill" style="width:${pct}%"></div></div>
    `;
    const btnRow = el("div", "sh-btn-row");
    if (nextExam.questionBankPath) {
      const btnText = sprintFilter === "must-or-wrong"
        ? `立刻刷必考 / 错题（${sprintCount}）`
        : `立刻刷全部题库（${sprintCount}）`;
      const qBtn = el("button", "sh-btn sh-btn-primary sh-btn-sm", `${ICONS.play(13)}<span>${btnText}</span>`);
      qBtn.type = "button";
      qBtn.addEventListener("click", () => callbacks.startQuiz(nextExam.course, sprintFilter));
      btnRow.appendChild(qBtn);
    }
    if (nextExam.summaryPath) {
      const sBtn = el("button", "sh-btn sh-btn-ghost sh-btn-sm", "打开总整理");
      sBtn.type = "button";
      sBtn.addEventListener("click", () => store.openFile(nextExam.summaryPath));
      btnRow.appendChild(sBtn);
    }
    sprint.appendChild(btnRow);
    leftCol.appendChild(sprint);
  }

  // 考研主导模式：在研机会移入右栏顶部，左栏聚焦考研与学业护栏
  const oppHostCol = isKaoyanPrimary ? null : leftCol;

  // 在研机会
  const activeCard = el("section", "sh-card");
  const activeBudgetTag = usedHours > capHours
    ? `<span class="sh-pill sh-pill-cinnabar">${usedHours}/${capHours}h/周（超 ${overHours}h）</span>`
    : `<span class="sh-muted-tag">${usedHours}/${capHours}h/周 · 剩 ${remainHours}h</span>`;
  activeCard.appendChild(
    el("div", "sh-card-head", `<div class="sh-card-title">${ICONS.compass(15)}<span>进行中机会（${activeOpps.length}）</span></div>${activeBudgetTag}`)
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
    activeCard.appendChild(el("div", "sh-empty", "当前暂无已采纳机会。可在分诊卡片点击「采纳」加入本周推进列表。"));
  } else {
    for (const opp of activeOpps) {
      const row = el("div", "sh-item-row");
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

      const mainEl = el("div", "sh-item-main");
      mainEl.appendChild(el("div", "sh-item-title", escapeHtml(opp.name)));
      mainEl.appendChild(
        el(
          "div",
          "sh-item-meta",
          `${escapeHtml(opp.direction)} · ${effWh}h/周${hasCustom ? "（自定）" : (isRange ? "（区间上限）" : "")} · 截止 ${escapeHtml(opp.next_deadline || "滚动")}`
        )
      );

      // 快捷内联自定周工时调节（[0, 20]）
      const hoursRow = el("div", "sh-inline-hours");
      const hoursLabel = el("label", "sh-inline-hours-label");
      hoursLabel.appendChild(el("span", "sh-muted-tag", "自定工时(h/周)"));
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

      const saveHours = async () => {
        if (whIn.validity?.badInput) {
          errEl.textContent = "自定周工时须为 0 至 20 之间的数字";
          errEl.style.display = "";
          store._notify("自定周工时须为 0 至 20 之间的数字");
          return;
        }
        const raw = whIn.value.trim();
        if (raw === "") {
          await runOpportunityAction(store, opp.id, "update-meta", { custom_weekly_hours: null }, {
            onSuccess: () => {
              errEl.style.display = "none";
            },
            onFailure: ({ failMessage }) => {
              errEl.textContent = failMessage;
              errEl.style.display = "";
            },
          });
          return;
        }
        const num = Number(raw);
        if (!Number.isFinite(num) || num < 0 || num > 20) {
          errEl.textContent = "自定周工时须在 0 至 20 小时之间";
          errEl.style.display = "";
          store._notify("自定周工时须在 0 至 20 小时之间");
          return;
        }
        await runOpportunityAction(store, opp.id, "update-meta", { custom_weekly_hours: round1(num) }, {
          onSuccess: () => {
            errEl.style.display = "none";
          },
          onFailure: ({ failMessage }) => {
            errEl.textContent = failMessage;
            errEl.style.display = "";
          },
        });
      };

      whIn.addEventListener("keydown", (e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          saveHours();
        }
      });

      const saveWhBtn = el("button", "sh-btn sh-btn-ghost sh-btn-sm", "保存工时");
      saveWhBtn.type = "button";
      saveWhBtn.addEventListener("click", saveHours);
      hoursRow.appendChild(saveWhBtn);

      if (hasCustom) {
        const resetWhBtn = el("button", "sh-btn sh-btn-ghost sh-btn-sm", "恢复默认");
        resetWhBtn.type = "button";
        resetWhBtn.addEventListener("click", async () => {
          await runOpportunityAction(store, opp.id, "update-meta", { custom_weekly_hours: null }, {
            onSuccess: () => {
              errEl.style.display = "none";
            },
            onFailure: ({ failMessage }) => {
              errEl.textContent = failMessage;
              errEl.style.display = "";
            },
          });
        });
        hoursRow.appendChild(resetWhBtn);
      }

      mainEl.appendChild(hoursRow);
      mainEl.appendChild(errEl);
      row.appendChild(mainEl);

      const act = el("div", "sh-item-actions");
      const doneBtn = el("button", "sh-btn sh-btn-pine sh-btn-sm", `${ICONS.check(13)}<span>完成</span>`);
      doneBtn.type = "button";
      doneBtn.addEventListener("click", async () => {
        await runOpportunityAction(store, opp.id, "complete");
      });
      act.appendChild(doneBtn);
      if (isSafeExternalUrl(opp.entry_url)) {
        const openA = el("a", "sh-btn sh-btn-ghost sh-btn-sm", `${ICONS.external(12)}<span>官网</span>`);
        openA.href = opp.entry_url;
        openA.target = "_blank";
        openA.rel = "noopener noreferrer";
        act.appendChild(openA);
      }
      row.appendChild(act);
      activeCard.appendChild(row);
    }
  }
  if (oppHostCol) {
    oppHostCol.appendChild(activeCard);
  }

  // 待交作业（考研主导模式下清零后自动收拢为极简状态条）
  if (isKaoyanPrimary && !todoHws.length) {
    const hwCompact = el("section", "sh-card sh-ky-compact-guard");
    hwCompact.innerHTML = `<div class="sh-card-head"><div class="sh-card-title">${ICONS.checkSquare(15)}<span>本科作业与实验</span></div><span class="sh-pill sh-pill-pine">全部清零</span></div>`;
    leftCol.appendChild(hwCompact);
  } else {
  const hwCard = el("section", "sh-card");
  const hwHead = el("div", "sh-card-head");
  hwHead.appendChild(el("div", "sh-card-title", `${ICONS.checkSquare(15)}<span>近期作业与实验（${todoHws.length}）</span>`));
  const hwMore = el("button", "sh-btn sh-btn-ghost sh-btn-sm", "全部作业");
  hwMore.type = "button";
  hwMore.addEventListener("click", () => callbacks.switchTab("homework"));
  hwHead.appendChild(hwMore);
  hwCard.appendChild(hwHead);

  if (!todoHws.length) {
    hwCard.appendChild(el("div", "sh-empty", "全部作业已清零！"));
  } else {
    const sortedHw = [...todoHws].sort((a, b) => (a.due || "9999").localeCompare(b.due || "9999"));
    for (const hw of sortedHw.slice(0, 6)) {
      const left = hw.due ? diffDays(hw.due, today) : null;
      const row = el("div", "sh-hw-row");
      const cb = document.createElement("input");
      cb.type = "checkbox";
      cb.className = "sh-checkbox";
      cb.checked = false;
      cb.title = "勾选后自动附完成日期并归档至 ## 已完成";
      cb.addEventListener("change", async () => {
        const ok = await store.toggleHomework(hw, true);
        if (!ok) cb.checked = !!hw.completed;
      });
      row.appendChild(cb);

      const info = el("div", "sh-item-main");
      const titleBtn = el("button", "sh-link-btn", `<strong>${escapeHtml(hw.course)}</strong>｜${escapeHtml(hw.title)}`);
      titleBtn.type = "button";
      titleBtn.addEventListener("click", () => store.openFile(hw.linkPath || "作业/00-作业索引.md"));
      info.appendChild(titleBtn);

      const metaLine = el("div", "sh-badge-row");
      if (hw.due) {
        const tone = left !== null && left <= 2 ? "cinnabar" : "ochre";
        const tag = left < 0 ? `逾期${-left}天` : left === 0 ? "今日" : `剩${left}天`;
        metaLine.appendChild(el("span", `sh-pill sh-pill-${tone}`, `${hw.due.slice(5)} ${tag}`));
      }
      for (const b of hw.badges.slice(0, 2)) {
        metaLine.appendChild(el("span", `sh-pill sh-pill-${b.tone}`, escapeHtml(b.label)));
      }
      info.appendChild(metaLine);
      row.appendChild(info);
      hwCard.appendChild(row);
    }
  }
  leftCol.appendChild(hwCard);
  }
  split.appendChild(leftCol);

  // --- 右栏：15 秒极速机会分诊收件箱（考研主导模式下先放在研机会再放分诊） ---
  const rightCol = el("div", "sh-col");
  if (isKaoyanPrimary) {
    rightCol.appendChild(activeCard);
  }
  const triageCard = el("section", "sh-card sh-triage-card");
  const tHead = el("div", "sh-card-head");
  tHead.appendChild(el("div", "sh-card-title", `${ICONS.inbox(15)}<span>15 秒极速机会分诊（${inboxOpps.length}）</span>`));
  const tHeadRight = el("div", "sh-badge-row");
  if (usedHours > capHours) {
    tHeadRight.appendChild(el("span", "sh-pill sh-pill-cinnabar", `工时已超 ${overHours}h`));
  } else if (usedHours >= capHours) {
    tHeadRight.appendChild(el("span", "sh-pill sh-pill-ochre", "工时已满额"));
  } else {
    tHeadRight.appendChild(el("span", "sh-pill sh-pill-muted", `剩 ${remainHours}h/周`));
  }
  const expBtn = el("button", "sh-btn sh-btn-ghost sh-btn-sm", "完整机会库");
  expBtn.type = "button";
  expBtn.addEventListener("click", () => switchToExplorer(callbacks, "inbox", null));
  tHeadRight.appendChild(expBtn);
  tHead.appendChild(tHeadRight);
  triageCard.appendChild(tHead);

  if (!inboxOpps.length) {
    triageCard.appendChild(el("div", "sh-empty", "待分诊队列已清空！所有新发现且未过期的机会都会第一时间出现在这里。"));
  } else {
    for (const opp of inboxOpps.slice(0, 3)) {
      triageCard.appendChild(renderTriageItem(opp, today, store, uiState, callbacks, { usedHours, capHours }));
    }
    if (inboxOpps.length > 3) {
      const moreBtn = el(
        "button",
        "sh-btn sh-btn-ghost sh-btn-sm sh-flex-1",
        `查看其余 ${inboxOpps.length - 3} 条待分诊机会 →`
      );
      moreBtn.type = "button";
      moreBtn.addEventListener("click", () => switchToExplorer(callbacks, "inbox", null));
      triageCard.appendChild(moreBtn);
    }
  }
  rightCol.appendChild(triageCard);
  split.appendChild(rightCol);
  root.appendChild(split);

  container.appendChild(root);
}

function renderTriageItem(opp, today, store, uiState, callbacks, budgetCtx = {}) {
  const box = el("article", "sh-triage-item");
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
    <div class="sh-triage-top">
      <span class="sh-pill sh-pill-${fitTone}">${fitLabel}</span>
      <span class="sh-pill sh-pill-muted">${escapeHtml(opp.direction)}</span>
      ${isExpired ? `<span class="sh-pill sh-pill-cinnabar">已过期待退役</span>` : ""}
      <span class="sh-muted-tag">截止 ${escapeHtml(opp.next_deadline || "滚动")}</span>
    </div>
    <div class="sh-triage-name">${escapeHtml(opp.name)}</div>
    <div class="sh-triage-meta">${escapeHtml(opp.org)} · ${escapeHtml(wh)} · ${escapeHtml(cost)}</div>
    <div class="sh-triage-line"><strong>复试价值：</strong>${escapeHtml(opp.value || "见原文")}</div>
    <div class="sh-triage-line"><strong>零基础缺口：</strong>${escapeHtml(opp.zero_base_gap || "待核")}</div>
    ${budgetWarn ? `<div class="sh-budget-warn">${alertSvg(13)}<span>${escapeHtml(budgetWarn)}</span></div>` : ""}
  `;

  const btns = el("div", "sh-btn-row");
  const adoptBtn = el("button", `sh-btn ${budgetWarn ? "sh-btn-ochre" : "sh-btn-primary"} sh-btn-sm`, `${ICONS.check(13)}<span>${budgetWarn ? "采纳（超预算）" : "采纳"}</span>`);
  adoptBtn.type = "button";
  adoptBtn.addEventListener("click", async () => {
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

  const saveBtn = el("button", "sh-btn sh-btn-ghost sh-btn-sm", `${ICONS.bookmark(13)}<span>收藏</span>`);
  saveBtn.type = "button";
  saveBtn.addEventListener("click", async () => {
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
  const disBtn = el("button", "sh-btn sh-btn-danger sh-btn-sm", `${ICONS.x(13)}<span>去除</span>`);
  disBtn.type = "button";
  disBtn.addEventListener("click", () => {
    uiState.dismissingId = dismissOpen ? null : opp.id;
    callbacks.rerender();
  });
  btns.appendChild(disBtn);

  if (isSafeExternalUrl(opp.entry_url)) {
    const a = el("a", "sh-btn sh-btn-ghost sh-btn-sm", `${ICONS.external(12)}<span>原文</span>`);
    a.href = opp.entry_url;
    a.target = "_blank";
    a.rel = "noopener noreferrer";
    btns.appendChild(a);
  }
  box.appendChild(btns);

  if (uiState.confirmAdoptId === opp.id && budgetWarn) {
    const confirmBar = el("div", "sh-confirm-bar");
    confirmBar.appendChild(el("span", "", `${escapeHtml(budgetWarn)} 仍要采纳推进吗？`));
    const cBtns = el("div", "sh-btn-row");
    const yesBtn = el("button", "sh-btn sh-btn-ochre sh-btn-sm", "仍要采纳");
    yesBtn.type = "button";
    yesBtn.addEventListener("click", async () => {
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
    noBtn.addEventListener("click", () => {
      uiState.confirmAdoptId = null;
      callbacks.rerender();
    });
    cBtns.appendChild(yesBtn);
    cBtns.appendChild(noBtn);
    confirmBar.appendChild(cBtns);
    box.appendChild(confirmBar);
  }

  if (dismissOpen) {
    const reasonWrap = el("div", "sh-reason-chips");
    reasonWrap.appendChild(el("div", "sh-reason-hint", "点选原因（已记录，下次日报计入洞察）："));
    for (const r of DISMISS_REASONS) {
      const chip = el("button", "sh-chip-btn", escapeHtml(r));
      chip.type = "button";
      chip.addEventListener("click", async () => {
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
    box.appendChild(reasonWrap);
  }

  return box;
}

function renderAgendaTimeline(events, today, store, uiState, callbacks) {
  const wrap = el("div", "sh-agenda");
  const overdueHws = events.filter(e => e.kind === "homework" && e.date < today);
  const upcoming = events.filter(e => e.date >= today);

  const showAll = Boolean(uiState.agendaShowAll);
  const shownUpcoming = showAll ? upcoming : upcoming.slice(0, 14);
  let shown = [...overdueHws, ...shownUpcoming];
  if (!shown.length) {
    shown = events.slice(-6);
  }
  if (!shown.length) {
    wrap.appendChild(el("div", "sh-empty", "当前筛选范围内暂无待办 DDL。"));
    return wrap;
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
    const row = el("div", `sh-agenda-day ${left === 0 ? "is-today" : ""} ${isOverdue ? "is-overdue" : ""}`);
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
      btn.addEventListener("click", () => openCalendarEvent(ev, store, callbacks));
      items.appendChild(btn);
    }
    row.appendChild(items);
    wrap.appendChild(row);
  }

  if (upcoming.length > 14) {
    const toggleBtn = el(
      "button",
      "sh-btn sh-btn-ghost sh-btn-sm sh-mt-xs",
      showAll ? "收起部分未来 DDL" : `展开全部未来 DDL（共 ${upcoming.length} 项）`
    );
    toggleBtn.type = "button";
    toggleBtn.addEventListener("click", () => {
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

  // 4 周轻导航条与窗外事件提示
  const navBar = el("div", "sh-cal-nav");
  const navLeft = el("div", "sh-btn-row");

  const prevBtn = el("button", "sh-btn sh-btn-ghost sh-btn-sm", "← 上 4 周");
  prevBtn.type = "button";
  prevBtn.addEventListener("click", () => {
    uiState.calWeekOffset = offsetWeeks - 1;
    uiState.expandedCalDay = null;
    callbacks.rerender();
  });

  const todayBtn = el("button", "sh-btn sh-btn-ghost sh-btn-sm", "回今天");
  todayBtn.type = "button";
  todayBtn.disabled = offsetWeeks === 0;
  todayBtn.addEventListener("click", () => {
    uiState.calWeekOffset = 0;
    uiState.expandedCalDay = null;
    callbacks.rerender();
  });

  const nextBtn = el("button", "sh-btn sh-btn-ghost sh-btn-sm", "下 4 周 →");
  nextBtn.type = "button";
  nextBtn.addEventListener("click", () => {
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
      chip.addEventListener("click", () => openCalendarEvent(ev, store, callbacks));
      cell.appendChild(chip);
    }
    if (dayEvs.length > 3) {
      const moreBtn = el("button", "sh-cal-more", `+${dayEvs.length - 3} 项`);
      moreBtn.type = "button";
      moreBtn.addEventListener("click", () => {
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
      closeBtn.addEventListener("click", () => {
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
        pill.addEventListener("click", () => openCalendarEvent(ev, store, callbacks));
        evWrap.appendChild(pill);
      }
      drawer.appendChild(evWrap);
      wrap.appendChild(drawer);
    }
  }

  return wrap;
}
