// 视图 2：期末复习作战室（Review Deck）
// 动态课程作战卡（取代手写漂移表）+ 考后可封存归档检测 + 内置极速刷题/错题本（键盘+移动端大拇指 bar）+ 全局单例 120m 模拟考计时器

import { Notice } from "obsidian";
import { ICONS } from "../icons.js";
import { diffDays, getMockElapsedSec } from "../core.js";
import { el, on, setKey, escapeHtml, matchFilter, getCourseDeckCount, formatClock, unloadQuizComponent } from "./shared.js";

const DEFAULT_QUESTION_STATE_META = Object.freeze({ label: "未刷", tone: "muted" });
const QUESTION_STATE_META = new Map([
  ["mastered", { label: "已掌握", tone: "pine" }],
  ["fuzzy", { label: "模糊", tone: "ochre" }],
  ["wrong", { label: "错题", tone: "cinnabar" }],
  ["unseen", DEFAULT_QUESTION_STATE_META],
]);

function safeRenderMarkdown(obsidianApi, app, markdown, targetEl, sourcePath, component) {
  try {
    Promise.resolve(
      obsidianApi.MarkdownRenderer.render(app, markdown, targetEl, sourcePath, component)
    ).catch((err) => {
      console.warn("[study-hub] MarkdownRenderer.render failed:", err);
    });
  } catch (err) {
    console.warn("[study-hub] MarkdownRenderer.render failed:", err);
  }
}

function buildFilteredDeck(qz, progressMap) {
  let deck = (qz.allQuestions || []).filter(q => {
    if (!matchFilter(q, qz.filter, progressMap)) return false;
    if (qz.section !== "全部" && q.section !== qz.section) return false;
    return true;
  });
  if (qz.shuffledOrder && qz.shuffledOrder.length) {
    const orderIdx = new Map(qz.shuffledOrder.map((id, i) => [id, i]));
    deck = [...deck].sort((a, b) => (orderIdx.get(a.id) ?? 999999) - (orderIdx.get(b.id) ?? 999999));
  }
  return deck;
}

async function launchMockExam(c, store, uiState, callbacks) {
  const meta = await store.getMockMeta(c.mockExamPath);
  const nextTimer = {
    active: true,
    course: c.course,
    displayName: c.displayName || c.course,
    path: c.mockExamPath,
    durationSec: meta.durationMinutes * 60,
    fullScore: meta.fullScore,
    startedAt: Date.now(),
    pausedElapsed: 0,
    running: true,
    alertedZero: false,
  };
  await store.setMockTimer(nextTimer);
  uiState.mockOverwriteCourse = null;
  uiState.mockConfirmCancel = false;
  store.openFile(c.mockExamPath, { newTab: true });
  callbacks.rerender();
}

export function renderReviewDeck(container, store, uiState, callbacks, obsidianApi) {
  unloadQuizComponent(uiState);
  const { state } = store;
  const today = state.today;
  const root = setKey(el("div", "sh-view sh-review"), "view-review");

  // 如果处于极速刷题模式，直接渲染专注刷题界面
  if (uiState.quiz && uiState.quiz.active) {
    renderQuizRunner(root, store, uiState, callbacks, obsidianApi);
    container.appendChild(root);
    return;
  }

  // 如果存在运行中的全局单例模拟考倒计时条，置顶显示（挖空模式开关已收进融合顶栏）
  if (state.mockTimer && state.mockTimer.active) {
    root.appendChild(renderMockTimerBar(store, uiState, callbacks));
  }

  // 动态课程作战卡片网格
  if (!state.courses.length) {
    root.appendChild(el("div", "sh-empty", "未检测到活跃课程（复习/*/00_课程档案.md）。"));
  } else {
    const grid = el("div", "sh-course-grid");
    for (const c of state.courses) {
      grid.appendChild(renderCourseCard(c, today, store, uiState, callbacks));
    }
    root.appendChild(grid);
  }

  // 最近模拟考记录
  const runs = state.studyProgress.mockRuns || [];
  if (runs.length) {
    const histCard = el("section", "sh-card");
    histCard.appendChild(el("div", "sh-card-head", `<div class="sh-card-title">${ICONS.timer(15)}<span>近期模考计时记录</span></div>`));
    for (const r of runs.slice(0, 5)) {
      histCard.appendChild(
        el(
          "div",
          "sh-item-row",
          `<div class="sh-item-main"><div class="sh-item-title">${escapeHtml(r.course)}</div><div class="sh-item-meta">${escapeHtml(r.date)} · 用时 ${Math.round(r.elapsedSec / 60)} 分钟</div></div><span class="sh-pill sh-pill-pine">${r.score != null ? `${r.score}/${r.fullScore} 分` : "已完成"}</span>`
        )
      );
    }
    root.appendChild(histCard);
  }

  container.appendChild(root);
}

function renderCourseCard(c, today, store, uiState, callbacks) {
  const left = c.examDate ? diffDays(c.examDate, today) : null;
  const isClosed = String(c.examType || "").includes("闭卷");
  const qs = c.qStats || { total: 0, must: 0, high: 0, mastered: 0, fuzzy: 0, wrong: 0 };
  const pct = qs.total ? Math.round((qs.mastered / qs.total) * 100) : 0;

  let statusPill = "";
  const isExamPassed = Boolean(c.examDate && c.examPassed);
  if (!c.examDate) {
    if (c.canArchive) {
      statusPill = `<span class="sh-pill sh-pill-pine">无考期 · 可封存归档</span>`;
    } else if (c.pendingHwCount > 0) {
      statusPill = `<span class="sh-pill sh-pill-ochre">无考期 · 尚有 ${c.pendingHwCount} 项作业待交</span>`;
    } else {
      statusPill = `<span class="sh-pill sh-pill-muted">无考期</span>`;
    }
  } else if (c.canArchive) {
    statusPill = `<span class="sh-pill sh-pill-pine">已考完 · 作业清零（可封存归档）</span>`;
  } else if (c.examPassed) {
    statusPill = `<span class="sh-pill sh-pill-ochre">已考完 · 尚有 ${c.pendingHwCount} 项作业待交</span>`;
  } else if (left === 0) {
    statusPill = `<span class="sh-pill sh-pill-cinnabar">今日开考</span>`;
  } else if (left !== null) {
    statusPill = `<span class="sh-pill sh-pill-${left <= 2 ? "cinnabar" : isClosed ? "accent" : "indigo"}">剩 ${left} 天</span>`;
  } else {
    statusPill = `<span class="sh-pill sh-pill-muted">考期待定</span>`;
  }

  const card = setKey(el("article", `sh-card sh-course-card ${isExamPassed ? "is-passed" : ""}`), `course-${c.course}`);
  card.innerHTML = `
    <div class="sh-card-head">
      <div class="sh-course-name">${escapeHtml(c.displayName || c.course)}</div>
      ${statusPill}
    </div>
    <div class="sh-muted-line">
      ${escapeHtml(c.examDate || "无考试/待定")} · ${escapeHtml(c.examTime || "时段待定")} · ${escapeHtml(c.examRoom || "教室待定")} · <strong>${escapeHtml(c.examType)}</strong>
    </div>
    <div class="sh-progress-row">
      <span>掌握 ${qs.mastered}/${qs.total} 题 · 必考 ${qs.must} · 模糊 ${qs.fuzzy} · 错题 ${qs.wrong}</span>
      <span>${pct}%</span>
    </div>
    <div class="sh-bar"><div class="sh-bar-fill" style="width:${pct}%"></div></div>
  `;

  // 底部行动条：左侧「资料档案 ▾」轻菜单收纳多枚文件入口，右侧仅留核心刷题与模考
  const footerRow = el("div", "sh-course-footer sh-course-acts");
  const docItems = [
    ["课程档案", c.archivePath],
    ["教材整理", c.textbookPath],
    ["复习总整理", c.summaryPath],
    ["原题库", c.questionBankPath],
  ].filter(([, p]) => Boolean(p));

  if (docItems.length) {
    const docMenu = el("details", "sh-menu");
    docMenu.appendChild(el("summary", "sh-btn sh-btn-ghost sh-btn-sm sh-menu-trigger", "资料档案 ▾"));
    const menuPanel = el("div", "sh-menu-panel");
    for (const [label, path] of docItems) {
      const mi = el("button", "sh-menu-item", escapeHtml(label));
      mi.type = "button";
      on(mi, "click", (ev) => {
        const liveMenu = ev?.currentTarget?.closest?.("details.sh-menu") || docMenu;
        if (liveMenu) liveMenu.open = false;
        store.openFile(path);
      });
      menuPanel.appendChild(mi);
    }
    docMenu.appendChild(menuPanel);
    footerRow.appendChild(docMenu);
  }

  const actRow = el("div", "sh-btn-row");
  if (c.questionBankPath) {
    const mwCount = getCourseDeckCount(store, c, "must-or-wrong");
    const launchFilter = mwCount > 0 ? "must-or-wrong" : "all";
    const launchCount = mwCount > 0 ? mwCount : qs.total;
    const launchLabel = launchFilter === "must-or-wrong"
      ? `开始刷题（${launchCount}）`
      : `开始刷题（${launchCount}）`;

    const qBtn = el("button", "sh-btn sh-btn-primary sh-btn-sm", `${ICONS.play(13)}<span>${launchLabel}</span>`);
    qBtn.type = "button";
    on(qBtn, "click", () => callbacks.startQuiz(c.course, launchFilter));
    actRow.appendChild(qBtn);

    const wrongCount = getCourseDeckCount(store, c, "wrong");
    if (wrongCount > 0) {
      const wBtn = el("button", "sh-btn sh-btn-danger sh-btn-sm", `错题（${wrongCount}）`);
      wBtn.type = "button";
      on(wBtn, "click", () => callbacks.startQuiz(c.course, "wrong"));
      actRow.appendChild(wBtn);
    }
  }
  if (c.mockExamPath) {
    const mBtn = el("button", "sh-btn sh-btn-ghost sh-btn-sm", `${ICONS.timer(13)}<span>模考</span>`);
    mBtn.type = "button";
    on(mBtn, "click", async () => {
      const curMt = store.state.mockTimer;
      if (curMt && curMt.active) {
        uiState.mockOverwriteCourse = c.course;
        callbacks.rerender();
        return;
      }
      await launchMockExam(c, store, uiState, callbacks);
    });
    actRow.appendChild(mBtn);
  }
  footerRow.appendChild(actRow);
  card.appendChild(footerRow);

  // 覆盖运行中模考的内联二次确认
  if (uiState.mockOverwriteCourse === c.course && store.state.mockTimer?.active) {
    const curMt = store.state.mockTimer;
    const confirmBox = el("div", "sh-confirm-bar");
    confirmBox.appendChild(
      el("span", "sh-muted-line", `当前「${escapeHtml(curMt.displayName || curMt.course)}」模考计时中，确认新开并覆盖原计时？`)
    );
    const confirmBtns = el("div", "sh-btn-row");
    const yesBtn = el("button", "sh-btn sh-btn-danger sh-btn-sm", "确认新开");
    yesBtn.type = "button";
    on(yesBtn, "click", () => launchMockExam(c, store, uiState, callbacks));
    const noBtn = el("button", "sh-btn sh-btn-ghost sh-btn-sm", "取消");
    noBtn.type = "button";
    on(noBtn, "click", () => {
      uiState.mockOverwriteCourse = null;
      callbacks.rerender();
    });
    confirmBtns.appendChild(yesBtn);
    confirmBtns.appendChild(noBtn);
    confirmBox.appendChild(confirmBtns);
    card.appendChild(confirmBox);
  }

  return card;
}

function renderMockTimerBar(store, uiState, callbacks) {
  const mt = store.state.mockTimer;
  const elapsed = getMockElapsedSec(mt);
  const remain = Math.max(0, (mt.durationSec || 0) - elapsed);

  const bar = setKey(el("section", "sh-card sh-mock-bar"), "mock-timer-bar");
  bar.innerHTML = `
    <div class="sh-mock-left">
      <span class="sh-pill sh-pill-${remain === 0 ? "cinnabar" : "accent"}">${remain === 0 ? "计时已归零" : (mt.running ? "模拟考计时中" : "已暂停")}</span>
      <strong>${escapeHtml(mt.displayName || mt.course)}</strong>
      <span class="sh-mock-clock" data-sh-clock>${formatClock(remain)}</span>
      <span class="sh-muted-tag" data-sh-elapsed-min>已用 ${Math.floor(elapsed / 60)} 分钟</span>
    </div>
  `;
  const ctrls = el("div", "sh-btn-row");
  const openBtn = el("button", "sh-btn sh-btn-ghost sh-btn-sm", "打开试卷");
  openBtn.type = "button";
  on(openBtn, "click", () => {
    const cur = store.state.mockTimer;
    if (cur?.path) store.openFile(cur.path, { newTab: true });
  });
  ctrls.appendChild(openBtn);

  const pauseBtn = el("button", "sh-btn sh-btn-ghost sh-btn-sm", mt.running ? "暂停" : "继续");
  pauseBtn.type = "button";
  on(pauseBtn, "click", async () => {
    const cur = store.state.mockTimer;
    if (!cur || !cur.active) return;
    const curElapsed = getMockElapsedSec(cur);
    if (cur.running) {
      await store.updateMockTimer({ pausedElapsed: curElapsed, running: false });
    } else {
      await store.updateMockTimer({ startedAt: Date.now(), running: true });
    }
  });
  ctrls.appendChild(pauseBtn);

  const scoreInput = document.createElement("input");
  scoreInput.type = "number";
  scoreInput.className = "sh-input sh-input-xs";
  scoreInput.placeholder = `自评分/${mt.fullScore}`;
  scoreInput.min = "0";
  scoreInput.max = String(mt.fullScore);
  scoreInput.step = "0.5";
  ctrls.appendChild(scoreInput);

  const finishBtn = el("button", "sh-btn sh-btn-pine sh-btn-sm", "交卷记录");
  finishBtn.type = "button";
  on(finishBtn, "click", async (ev) => {
    const liveBtn = ev?.currentTarget || finishBtn;
    if (liveBtn.disabled) return;
    const cur = store.state.mockTimer;
    if (!cur || !cur.active) return;
    const liveBar = liveBtn.closest?.(".sh-mock-bar") || bar;
    const liveInput = liveBar?.querySelector?.("input") || scoreInput;
    const raw = liveInput.value.trim();
    let val = null;
    if (raw !== "") {
      val = Number(raw);
      if (!Number.isFinite(val) || val < 0 || val > cur.fullScore) {
        new Notice(`自评分须在 0 至 ${cur.fullScore} 分之间`);
        return;
      }
    }
    liveBtn.disabled = true;
    const finalElapsed = getMockElapsedSec(cur);
    let ok = false;
    try {
      ok = await store.recordMockRun(cur.course, finalElapsed, val, cur.fullScore);
    } catch (_) {
      new Notice("保存模考记录失败，请稍后重试", 5000);
      ok = false;
    }
    if (!ok) {
      liveBtn.disabled = false;
      return;
    }
    uiState.mockConfirmCancel = false;
    try {
      await store.clearMockTimer();
    } catch (_) {
      new Notice("记录已保存，但清除模考计时器失败，请稍后重试", 5000);
      liveBtn.disabled = false;
    }
  });
  ctrls.appendChild(finishBtn);

  const cancelBtn = el("button", "sh-btn sh-btn-ghost sh-btn-sm", "关闭");
  cancelBtn.type = "button";
  on(cancelBtn, "click", () => {
    uiState.mockConfirmCancel = !uiState.mockConfirmCancel;
    callbacks.rerender();
  });
  ctrls.appendChild(cancelBtn);

  bar.appendChild(ctrls);

  if (uiState.mockConfirmCancel) {
    const confirmRow = el("div", "sh-confirm-bar");
    confirmRow.appendChild(el("span", "sh-muted-line", "确认放弃本次模拟考计时（不计入模考记录）？"));
    const cBtns = el("div", "sh-btn-row");
    const yesDiscard = el("button", "sh-btn sh-btn-danger sh-btn-sm", "确认放弃");
    yesDiscard.type = "button";
    on(yesDiscard, "click", async () => {
      uiState.mockConfirmCancel = false;
      await store.clearMockTimer();
    });
    const keepGoing = el("button", "sh-btn sh-btn-ghost sh-btn-sm", "继续计时");
    keepGoing.type = "button";
    on(keepGoing, "click", () => {
      uiState.mockConfirmCancel = false;
      callbacks.rerender();
    });
    cBtns.appendChild(yesDiscard);
    cBtns.appendChild(keepGoing);
    confirmRow.appendChild(cBtns);
    bar.appendChild(confirmRow);
  }

  return bar;
}

function renderQuizRunner(root, store, uiState, callbacks, obsidianApi) {
  const qz = uiState.quiz;

  // 刷题中若原题库更新，自动同步刷新 qz.allQuestions 并对齐当前题 ID
  if (qz.sourcePath && store.questionCache) {
    const cached = store.questionCache.get(qz.sourcePath)?.questions;
    if (cached && cached !== qz.allQuestions && cached.length) {
      const prevCurId = qz._lastCurId;
      qz.allQuestions = cached;
      if (qz.shuffledOrder) {
        const newIdSet = new Set(cached.map(x => x.id));
        const kept = qz.shuffledOrder.filter(id => newIdSet.has(id));
        const keptSet = new Set(kept);
        for (const q of cached) {
          if (!keptSet.has(q.id)) kept.push(q.id);
        }
        qz.shuffledOrder = kept;
      }
      if (prevCurId) {
        const rebuilt = buildFilteredDeck(qz, store.state.studyProgress.questions || {});
        const idx = rebuilt.findIndex(x => x.id === prevCurId);
        if (idx !== -1) qz.index = idx;
      }
    }
  }

  const allQs = qz.allQuestions || [];
  const progressMap = store.state.studyProgress.questions || {};

  let deck = buildFilteredDeck(qz, progressMap);
  if (qz.index >= deck.length) qz.index = 0;
  const cur = deck[qz.index] || null;
  qz._lastCurId = cur ? cur.id : null;

  // Header & Filters
  const topBar = el("div", "sh-quiz-top");
  const backBtn = el("button", "sh-btn sh-btn-ghost sh-btn-sm", "← 返回课程列表");
  backBtn.type = "button";
  backBtn.addEventListener("click", () => {
    unloadQuizComponent(uiState);
    uiState.quiz.active = false;
    callbacks.rerender();
  });
  topBar.appendChild(backBtn);
  topBar.appendChild(
    el(
      "strong",
      "sh-quiz-course",
      `${escapeHtml(qz.displayName || qz.course)} · 极速刷题（${deck.length ? `${qz.index + 1}/${deck.length}` : "0"}）`
    )
  );

  const shufBtn = el("button", `sh-btn sh-btn-ghost sh-btn-sm ${qz.shuffledOrder ? "is-active" : ""}`, qz.shuffledOrder ? "乱序中" : "乱序刷题");
  shufBtn.type = "button";
  shufBtn.addEventListener("click", () => {
    if (qz.shuffledOrder) {
      qz.shuffledOrder = null;
    } else {
      const ids = allQs.map(x => x.id);
      for (let i = ids.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [ids[i], ids[j]] = [ids[j], ids[i]];
      }
      qz.shuffledOrder = ids;
    }
    qz.index = 0;
    qz.revealed = false;
    callbacks.rerender();
  });
  topBar.appendChild(shufBtn);
  root.appendChild(topBar);

  // Filter chips（括号内数字与当前章节筛选后的实际牌组完全一致）
  const sectionPool = qz.section === "全部" ? allQs : allQs.filter(q => q.section === qz.section);
  const countFilter = (fk) => sectionPool.filter(q => matchFilter(q, fk, progressMap)).length;

  const filterRow = el("div", "sh-filter-row");
  for (const [fk, fl] of [
    ["all", `全部 (${countFilter("all")})`],
    ["must-or-wrong", `必考+错题 (${countFilter("must-or-wrong")})`],
    ["must", `仅必考 (${countFilter("must")})`],
    ["high", `必考+高频 (${countFilter("high")})`],
    ["wrong", `错题与模糊 (${countFilter("wrong")})`],
  ]) {
    const b = el("button", `sh-chip-btn ${qz.filter === fk ? "is-active" : ""}`, fl);
    b.type = "button";
    b.addEventListener("click", () => {
      qz.filter = fk;
      qz.index = 0;
      qz.revealed = false;
      callbacks.rerender();
    });
    filterRow.appendChild(b);
  }

  const sections = ["全部", ...Array.from(new Set(allQs.map(x => x.section)))];
  const sel = document.createElement("select");
  sel.className = "sh-select";
  for (const s of sections) {
    const opt = document.createElement("option");
    opt.value = s;
    opt.textContent = s;
    if (qz.section === s) opt.selected = true;
    sel.appendChild(opt);
  }
  sel.addEventListener("change", () => {
    qz.section = sel.value;
    qz.index = 0;
    qz.revealed = false;
    callbacks.rerender();
  });
  filterRow.appendChild(sel);
  root.appendChild(filterRow);

  if (!cur) {
    root.appendChild(el("div", "sh-card sh-empty", "当前筛选条件下没有题目（比如错题本已清空）。可切换到「全部」或「必考+错题」。"));
    return;
  }

  // 每轮专用子 Component，保证重绘/退出时安全卸载 MarkdownRenderer 子组件防内存泄漏
  const renderComp = new obsidianApi.Component();
  renderComp.load();
  uiState._quizRenderChild = renderComp;

  const qCard = el("article", "sh-card sh-quiz-card");
  const curState = progressMap[cur.id]?.state;
  const { label: stateLabel, tone: stateTone } = QUESTION_STATE_META.get(curState) || DEFAULT_QUESTION_STATE_META;
  const prioBadge = cur.priority === "must"
    ? `<span class="sh-pill sh-pill-cinnabar">必考</span>`
    : cur.priority === "high"
      ? `<span class="sh-pill sh-pill-ochre">高频</span>`
      : "";

  qCard.appendChild(
    el(
      "div",
      "sh-quiz-meta",
      `<span class="sh-pill sh-pill-indigo">${escapeHtml(cur.section)} #${escapeHtml(cur.number)}</span>${prioBadge}<span class="sh-pill sh-pill-${stateTone}">${stateLabel}</span>`
    )
  );

  const stemBox = el("div", "sh-quiz-stem markdown-rendered");
  safeRenderMarkdown(obsidianApi, store.app, cur.stem, stemBox, qz.sourcePath || "", renderComp);
  qCard.appendChild(stemBox);

  if (qz.revealed) {
    const ansWrap = el("div", "sh-quiz-answer");
    ansWrap.appendChild(el("div", "sh-quiz-ans-label", "参考答案与得分点"));
    const ansBody = el("div", "sh-quiz-ans-body markdown-rendered");
    safeRenderMarkdown(obsidianApi, store.app, cur.answer, ansBody, qz.sourcePath || "", renderComp);
    ansWrap.appendChild(ansBody);
    qCard.appendChild(ansWrap);
  }
  root.appendChild(qCard);

  const dock = el("div", "sh-quiz-dock");
  const prevBtn = el("button", "sh-btn sh-btn-ghost sh-btn-lg", "上一题");
  prevBtn.type = "button";
  const nextBtn = el("button", "sh-btn sh-btn-ghost sh-btn-lg", "跳过");
  nextBtn.type = "button";

  if (!qz.revealed) {
    const revBtn = el("button", "sh-btn sh-btn-primary sh-btn-lg sh-flex-1", "展开答案（空格 Space）");
    revBtn.type = "button";
    revBtn.addEventListener("click", () => {
      qz.revealed = true;
      callbacks.rerender();
    });
    dock.appendChild(revBtn);
  } else {
    const b1 = el("button", "sh-btn sh-btn-pine sh-btn-lg sh-flex-1", "1 会了");
    b1.type = "button";
    const b2 = el("button", "sh-btn sh-btn-ochre sh-btn-lg sh-flex-1", "2 模糊");
    b2.type = "button";
    const b3 = el("button", "sh-btn sh-btn-danger sh-btn-lg sh-flex-1", "3 错题重练");
    b3.type = "button";

    const rate = async (st) => {
      if (qz.ratingPending) return;
      qz.ratingPending = true;
      const buttons = [b1, b2, b3, prevBtn, nextBtn];
      for (const btn of buttons) {
        btn.disabled = true;
      }
      let ok = false;
      try {
        try {
          ok = await store.markQuestionState(cur.id, st, { silent: true });
        } catch (_) {
          new Notice("保存刷题进度失败，请稍后重试", 5000);
          ok = false;
        }
        if (!ok) {
          for (const btn of buttons) {
            btn.disabled = false;
          }
          return;
        }
        const nextDeck = buildFilteredDeck(qz, store.state.studyProgress.questions || {});
        if (!nextDeck.length) {
          qz.index = 0;
        } else {
          const stillPos = nextDeck.findIndex(q => q.id === cur.id);
          if (stillPos !== -1) {
            qz.index = (stillPos + 1) % nextDeck.length;
          } else {
            qz.index = qz.index >= nextDeck.length ? 0 : qz.index;
          }
        }
        qz.revealed = false;
      } finally {
        qz.ratingPending = false;
      }
      callbacks.rerender();
    };

    b1.addEventListener("click", () => rate("mastered"));
    b2.addEventListener("click", () => rate("fuzzy"));
    b3.addEventListener("click", () => rate("wrong"));
    dock.appendChild(b1);
    dock.appendChild(b2);
    dock.appendChild(b3);
  }

  prevBtn.addEventListener("click", () => {
    if (qz.ratingPending || !deck.length) return;
    qz.index = (qz.index - 1 + deck.length) % deck.length;
    qz.revealed = false;
    callbacks.rerender();
  });
  nextBtn.addEventListener("click", () => {
    if (qz.ratingPending || !deck.length) return;
    qz.index = (qz.index + 1) % deck.length;
    qz.revealed = false;
    callbacks.rerender();
  });
  dock.appendChild(prevBtn);
  dock.appendChild(nextBtn);
  root.appendChild(dock);
}
