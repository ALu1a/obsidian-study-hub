// 视图 2：期末复习作战室（Review Deck）
// 动态课程作战卡（取代手写漂移表）+ 考后可封存归档检测 + 内置极速刷题/错题本（键盘+移动端大拇指 bar）+ 全局单例 120m 模拟考计时器

import { Notice } from "obsidian";
import { ICONS } from "../icons.js";
import { diffDays, getMockElapsedSec } from "../core.js";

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

function formatClock(totalSec) {
  const s = Math.max(0, Math.floor(totalSec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(r).padStart(2, "0")}`;
}

function unloadQuizComponent(uiState) {
  if (uiState && uiState._quizRenderChild) {
    try {
      uiState._quizRenderChild.unload();
    } catch (_) {
      // ignore
    }
    uiState._quizRenderChild = null;
  }
}

function matchFilter(q, filter, progressMap) {
  if (filter === "must") return q.priority === "must";
  if (filter === "high") return q.priority === "must" || q.priority === "high";
  if (filter === "wrong") {
    const st = progressMap[q.id]?.state;
    return st === "wrong" || st === "fuzzy";
  }
  if (filter === "must-or-wrong") {
    const st = progressMap[q.id]?.state;
    return q.priority === "must" || st === "wrong" || st === "fuzzy";
  }
  return true;
}

function getCourseDeckCount(store, course, filter) {
  const cached = course.questionBankPath && store.questionCache?.get(course.questionBankPath)?.questions;
  if (!cached) {
    const qs = course.qStats || {};
    if (filter === "must") return qs.must || 0;
    if (filter === "wrong") return (qs.wrong || 0) + (qs.fuzzy || 0);
    if (filter === "must-or-wrong") return Math.min(qs.total || 0, (qs.must || 0) + (qs.wrong || 0) + (qs.fuzzy || 0));
    return qs.total || 0;
  }
  const progressMap = store.state.studyProgress?.questions || {};
  return cached.filter(q => matchFilter(q, filter, progressMap)).length;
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
  if (typeof store.setMockTimer === "function") {
    await store.setMockTimer(nextTimer);
  } else {
    store.state.mockTimer = nextTimer;
    store.emit();
  }
  uiState.mockOverwriteCourse = null;
  uiState.mockConfirmCancel = false;
  store.openFile(c.mockExamPath, { newTab: true });
  callbacks.rerender();
}

export function renderReviewDeck(container, store, uiState, callbacks, obsidianApi, component) {
  unloadQuizComponent(uiState);
  const { state } = store;
  const today = state.today;
  const root = el("div", "sh-view sh-review");

  // 如果处于极速刷题模式，直接渲染专注刷题界面
  if (uiState.quiz && uiState.quiz.active) {
    renderQuizRunner(root, store, uiState, callbacks, obsidianApi, component);
    container.appendChild(root);
    return;
  }

  // 顶部标题与全局挖空模式开关
  const head = el("header", "sh-masthead");
  const left = el("div", "sh-masthead-left");
  left.appendChild(el("div", "sh-eyebrow", "期末复习作战室 · 唯一真源：各科 00_课程档案.md"));
  left.appendChild(el("h2", "sh-title", `活跃课程（${state.courses.length} 门）`));
  head.appendChild(left);

  const acts = el("div", "sh-masthead-actions");
  const clozeBtn = el(
    "button",
    `sh-btn ${state.clozeMode ? "sh-btn-primary" : "sh-btn-ghost"}`,
    `${state.clozeMode ? ICONS.eyeOff(14) : ICONS.eye(14)}<span>${state.clozeMode ? "挖空背诵：已开启" : "开启 ==关键词== 挖空背诵"}</span>`
  );
  clozeBtn.type = "button";
  clozeBtn.addEventListener("click", () => callbacks.toggleCloze());
  acts.appendChild(clozeBtn);
  head.appendChild(acts);
  root.appendChild(head);

  // 如果存在运行中的全局单例模拟考倒计时条，置顶显示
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
  if (c.canArchive) {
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

  const card = el("article", `sh-card sh-course-card ${c.examPassed ? "is-passed" : ""}`);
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

  // 快捷入口行
  const links = el("div", "sh-btn-row");
  const addLinkBtn = (label, path, cls = "sh-btn sh-btn-ghost sh-btn-sm") => {
    if (!path) return;
    const b = el("button", cls, escapeHtml(label));
    b.type = "button";
    b.addEventListener("click", () => store.openFile(path));
    links.appendChild(b);
  };
  addLinkBtn("课程档案", c.archivePath);
  addLinkBtn("教材整理", c.textbookPath);
  addLinkBtn("复习总整理", c.summaryPath);
  addLinkBtn("原题库", c.questionBankPath);
  card.appendChild(links);

  // 交互刷题与限时模考行
  const actRow = el("div", "sh-btn-row sh-course-acts");
  if (c.questionBankPath) {
    const mwCount = getCourseDeckCount(store, c, "must-or-wrong");
    const launchFilter = mwCount > 0 ? "must-or-wrong" : "all";
    const launchCount = mwCount > 0 ? mwCount : qs.total;
    const launchLabel = launchFilter === "must-or-wrong"
      ? `必考/错题开刷（${launchCount}）`
      : `极速刷题（${launchCount}）`;

    const qBtn = el("button", "sh-btn sh-btn-primary sh-btn-sm", `${ICONS.play(13)}<span>${launchLabel}</span>`);
    qBtn.type = "button";
    qBtn.addEventListener("click", () => callbacks.startQuiz(c.course, launchFilter));
    actRow.appendChild(qBtn);

    const wrongCount = getCourseDeckCount(store, c, "wrong");
    if (wrongCount > 0) {
      const wBtn = el("button", "sh-btn sh-btn-danger sh-btn-sm", `错题/模糊（${wrongCount}）`);
      wBtn.type = "button";
      wBtn.addEventListener("click", () => callbacks.startQuiz(c.course, "wrong"));
      actRow.appendChild(wBtn);
    }
  }
  if (c.mockExamPath) {
    const mBtn = el("button", "sh-btn sh-btn-ghost sh-btn-sm", `${ICONS.timer(13)}<span>限时模拟考</span>`);
    mBtn.type = "button";
    mBtn.addEventListener("click", async () => {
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
  card.appendChild(actRow);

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
    yesBtn.addEventListener("click", () => launchMockExam(c, store, uiState, callbacks));
    const noBtn = el("button", "sh-btn sh-btn-ghost sh-btn-sm", "取消");
    noBtn.type = "button";
    noBtn.addEventListener("click", () => {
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

  const bar = el("section", "sh-card sh-mock-bar");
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
  openBtn.addEventListener("click", () => store.openFile(mt.path, { newTab: true }));
  ctrls.appendChild(openBtn);

  const pauseBtn = el("button", "sh-btn sh-btn-ghost sh-btn-sm", mt.running ? "暂停" : "继续");
  pauseBtn.type = "button";
  pauseBtn.addEventListener("click", async () => {
    const curElapsed = getMockElapsedSec(mt);
    if (mt.running) {
      if (typeof store.updateMockTimer === "function") {
        await store.updateMockTimer({ pausedElapsed: curElapsed, running: false });
      } else {
        mt.pausedElapsed = curElapsed;
        mt.running = false;
        callbacks.rerender();
      }
    } else {
      if (typeof store.updateMockTimer === "function") {
        await store.updateMockTimer({ startedAt: Date.now(), running: true });
      } else {
        mt.startedAt = Date.now();
        mt.running = true;
        callbacks.rerender();
      }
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
  finishBtn.addEventListener("click", async () => {
    const raw = scoreInput.value.trim();
    let val = null;
    if (raw !== "") {
      val = Number(raw);
      if (!Number.isFinite(val) || val < 0 || val > mt.fullScore) {
        new Notice(`自评分须在 0 至 ${mt.fullScore} 分之间`);
        return;
      }
    }
    const finalElapsed = getMockElapsedSec(mt);
    uiState.mockConfirmCancel = false;
    if (typeof store.clearMockTimer === "function") {
      await store.clearMockTimer();
    } else {
      mt.active = false;
    }
    await store.recordMockRun(mt.course, finalElapsed, val, mt.fullScore);
  });
  ctrls.appendChild(finishBtn);

  const cancelBtn = el("button", "sh-btn sh-btn-ghost sh-btn-sm", "关闭");
  cancelBtn.type = "button";
  cancelBtn.addEventListener("click", () => {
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
    yesDiscard.addEventListener("click", async () => {
      uiState.mockConfirmCancel = false;
      if (typeof store.clearMockTimer === "function") {
        await store.clearMockTimer();
      } else {
        mt.active = false;
        callbacks.rerender();
      }
    });
    const keepGoing = el("button", "sh-btn sh-btn-ghost sh-btn-sm", "继续计时");
    keepGoing.type = "button";
    keepGoing.addEventListener("click", () => {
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

function renderQuizRunner(root, store, uiState, callbacks, obsidianApi, component) {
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
  const Comp = obsidianApi?.Component;
  const renderComp = Comp ? new Comp() : component;
  if (Comp && renderComp !== component) {
    renderComp.load();
    uiState._quizRenderChild = renderComp;
  }

  const qCard = el("article", "sh-card sh-quiz-card");
  const curState = progressMap[cur.id]?.state || "unseen";
  const stateLabel = { mastered: "已掌握", fuzzy: "模糊", wrong: "错题", unseen: "未刷" }[curState];
  const stateTone = { mastered: "pine", fuzzy: "ochre", wrong: "cinnabar", unseen: "muted" }[curState];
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
  obsidianApi.MarkdownRenderer.render(store.app, cur.stem, stemBox, qz.sourcePath || "", renderComp);
  qCard.appendChild(stemBox);

  if (qz.revealed) {
    const ansWrap = el("div", "sh-quiz-answer");
    ansWrap.appendChild(el("div", "sh-quiz-ans-label", "参考答案与得分点"));
    const ansBody = el("div", "sh-quiz-ans-body markdown-rendered");
    obsidianApi.MarkdownRenderer.render(store.app, cur.answer, ansBody, qz.sourcePath || "", renderComp);
    ansWrap.appendChild(ansBody);
    qCard.appendChild(ansWrap);
  }
  root.appendChild(qCard);

  // 底部操作栏（P0-6：ratingPending 防重入锁 + silent 写入 + 先算 nextDeck 再定 index 并单次重绘）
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
      for (const btn of [b1, b2, b3, prevBtn, nextBtn]) {
        btn.disabled = true;
      }
      try {
        await store.markQuestionState(cur.id, st, { silent: true });
        const nextDeck = buildFilteredDeck(qz, store.state.studyProgress.questions || {});
        if (!nextDeck.length) {
          qz.index = 0;
        } else {
          const stillPos = nextDeck.findIndex(q => q.id === cur.id);
          if (stillPos !== -1) {
            qz.index = (stillPos + 1) % nextDeck.length;
          } else {
            qz.index = Math.min(qz.index, nextDeck.length - 1);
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
