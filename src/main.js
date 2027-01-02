// Study Hub（学业与机会指挥台）Obsidian 原生插件主入口（桌面 + 移动端全兼容）

import { Plugin, ItemView, MarkdownRenderChild, MarkdownRenderer, Notice, Component } from "obsidian";
import { ICONS } from "./icons.js";
import { diffDays, todayYMD, getMockElapsedSec, computeKaoyanSummary } from "./core.js";
import { patchChildren, flipMove, updateTabIndicator, withViewTransition, on } from "./domPatch.js";
import { StudyHubStore } from "./store.js";
import { formatClock, matchFilter, unloadQuizComponent } from "./views/shared.js";
import { renderCommandCenter } from "./views/CommandCenter.js";
import { renderKaoyanHub } from "./views/KaoyanHub.js";
import { renderReviewDeck } from "./views/ReviewDeck.js";
import { renderHomeworkBoard } from "./views/HomeworkBoard.js";
import { renderOpportunityExplorer } from "./views/OpportunityExplorer.js";
import { renderProfileStudio } from "./views/ProfileStudio.js";

const VIEW_TYPE_HUB = "study-hub-view";

const TABS = [
  { id: "command-center", label: "总指挥台", icon: ICONS.compass },
  { id: "kaoyan", label: "28 考研", icon: ICONS.target },
  { id: "review", label: "期末复习", icon: ICONS.book },
  { id: "homework", label: "作业实验", icon: ICONS.checkSquare },
  { id: "explorer", label: "机会库", icon: ICONS.inbox },
  { id: "profile", label: "画像", icon: ICONS.sliders },
];

class StudyHubShell {
  constructor(containerEl, plugin, initialTab = "command-center", embedded = false) {
    this.containerEl = containerEl;
    this.plugin = plugin;
    this.store = plugin.store;
    this.embedded = embedded;
    this.activeTab = TABS.some(t => t.id === initialTab) ? initialTab : "command-center";
    this.containerWidth = 0;
    this.scrollByTab = {};
    this._switchingTab = false;
    this._scrollTabIntoViewPending = false;
    this._destroyed = false;
    this._startQuizSeq = 0;
    this.uiState = {
      quiz: { active: false },
      shellWidth: 0,
    };
    this._unsub = null;
    this._unsubUndo = null;
    this._resizeObserver = null;
    this._rootEl = null;
    this._topbarEl = null;
    this._navEl = null;
    this._tabNodes = new Map();
    this._tabIndicatorEl = null;
    this._actionsEl = null;
    this._lastActionSig = "";
    this._renderedTab = null;
    this._undoHost = null;
    this._bodyEl = null;
    this._keyHandler = (e) => this._onKeydown(e);
  }

  mount() {
    this.containerEl.empty();
    this._rootEl = document.createElement("div");
    this._rootEl.className = `sh-root ${this.embedded ? "sh-embedded" : "sh-standalone"}`;

    this._topbarEl = document.createElement("header");
    this._topbarEl.className = "sh-topbar";

    this._navEl = document.createElement("nav");
    this._navEl.className = "sh-tabs";
    this._navEl.setAttribute("aria-label", "Study Hub 模块导航");

    // 持久化顶栏：mount() 阶段一次性创建 6 个 Tab 节点与滑动青绿底线指示器，永不销毁重建
    this._tabNodes = new Map();
    for (const t of TABS) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "sh-tab";
      btn.setAttribute("data-tab", t.id);
      const labelSpan = document.createElement("span");
      labelSpan.textContent = t.label;
      const countSpan = document.createElement("span");
      countSpan.className = "sh-tab-count";
      countSpan.style.display = "none";
      btn.appendChild(labelSpan);
      btn.appendChild(countSpan);
      on(btn, "click", () => this.switchTab(t.id));
      this._navEl.appendChild(btn);
      this._tabNodes.set(t.id, { btn, countSpan });
    }

    this._tabIndicatorEl = document.createElement("span");
    this._tabIndicatorEl.className = "sh-tab-indicator";
    this._tabIndicatorEl.setAttribute("aria-hidden", "true");
    this._navEl.appendChild(this._tabIndicatorEl);

    this._actionsEl = document.createElement("div");
    this._actionsEl.className = "sh-topbar-actions";

    this._topbarEl.appendChild(this._navEl);
    this._topbarEl.appendChild(this._actionsEl);

    this._undoHost = document.createElement("div");
    this._undoHost.className = "sh-undo-host";
    this._undoHost.style.display = "none";

    this._bodyEl = document.createElement("div");
    this._bodyEl.className = "sh-body";

    this._rootEl.appendChild(this._topbarEl);
    this._rootEl.appendChild(this._undoHost);
    this._rootEl.appendChild(this._bodyEl);
    this.containerEl.appendChild(this._rootEl);

    const applyWidth = (w, allowRerender = false) => {
      if (!w || !this._rootEl) return;
      const prevNarrow = this.containerWidth > 0 && this.containerWidth <= 768;
      const prevCompact = this.containerWidth > 0 && this.containerWidth < 760;
      this.containerWidth = w;
      this.uiState.shellWidth = w;
      this._rootEl.classList.toggle("sh-narrow", w <= 768);
      this._rootEl.classList.toggle("sh-compact", w < 760);
      this._rootEl.classList.toggle("sh-tight", w <= 480);
      this._syncTabIndicator();
      if (allowRerender && (prevNarrow !== (w <= 768) || prevCompact !== (w < 760)) && this.store.state.loaded) {
        const activeEl = document.activeElement;
        if (!activeEl || !this._rootEl.contains(activeEl) || !["INPUT", "TEXTAREA"].includes(activeEl.tagName)) {
          this.render();
        }
      }
    };

    const initW = this._rootEl.clientWidth || this.containerEl.clientWidth || window.innerWidth;
    applyWidth(initW, false);

    if (typeof ResizeObserver !== "undefined") {
      this._resizeObserver = new ResizeObserver((entries) => {
        for (const entry of entries) {
          const w = entry.contentRect?.width || this._rootEl?.clientWidth || 0;
          if (w > 0) applyWidth(w, true);
        }
      });
      this._resizeObserver.observe(this._rootEl);
    }

    this._unsub = this.store.subscribe(() => this.render());
    this._unsubUndo = this.store.subscribeUndo(() => this._renderUndoBar());
    this.plugin._shells?.add(this);
    window.addEventListener("keydown", this._keyHandler);

    this.render();
    this._renderUndoBar();
    if (!this.store.state.loaded) {
      this.store.refresh();
    }
  }

  destroy() {
    this._destroyed = true;
    this._startQuizSeq++;
    if (this._unsub) {
      this._unsub();
      this._unsub = null;
    }
    if (this._unsubUndo) {
      this._unsubUndo();
      this._unsubUndo = null;
    }
    if (this._resizeObserver) {
      this._resizeObserver.disconnect();
      this._resizeObserver = null;
    }
    this._unloadQuizChild();
    this.plugin._shells?.delete(this);
    window.removeEventListener("keydown", this._keyHandler);
  }

  _unloadQuizChild() {
    unloadQuizComponent(this.uiState);
  }

  _getScrollParent() {
    return (
      this.containerEl.closest?.(".markdown-preview-view") ||
      this.containerEl.closest?.(".sh-leaf-wrap") ||
      this.containerEl.closest?.(".view-content") ||
      this.containerEl
    );
  }

  _saveCurrentScroll() {
    const sp = this._getScrollParent();
    if (sp) {
      this.scrollByTab[this.activeTab] = sp.scrollTop;
    }
  }

  switchTab(tabId, subState = null) {
    this._startQuizSeq++;
    const validTab = TABS.some(t => t.id === tabId) ? tabId : "command-center";
    this._saveCurrentScroll();
    if (this.activeTab === "review" && validTab !== "review") {
      if (this.uiState.quiz) this.uiState.quiz.active = false;
      this._unloadQuizChild();
    }
    this.activeTab = validTab;
    if (subState && typeof subState === "object") {
      if (subState.expStatus !== undefined) this.uiState.expStatus = subState.expStatus;
      if (subState.expDir !== undefined) this.uiState.expDir = subState.expDir;
      if (subState.expQuery !== undefined) this.uiState.expQuery = subState.expQuery;
      if ("expandedOppId" in subState) this.uiState.expandedOppId = subState.expandedOppId;
    }
    this._switchingTab = true;
    this._scrollTabIntoViewPending = true;
    this.render();
  }

  _onKeydown(e) {
    if (!this.uiState.quiz?.active || this.activeTab !== "review") return;
    if (e.repeat || e.isComposing || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
    if (!this.containerEl.isConnected || this.containerEl.offsetParent === null) return;

    const activeLeaf = this.plugin.app?.workspace?.activeLeaf;
    if (activeLeaf?.view?.containerEl && !activeLeaf.view.containerEl.contains(this.containerEl)) {
      return;
    }

    const target = e.target;
    if (target && target.nodeType === 1) {
      const tag = target.tagName || "";
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || tag === "BUTTON" || tag === "A") return;
      if (target.isContentEditable || (target.closest && target.closest(".cm-editor"))) return;
    }

    const qz = this.uiState.quiz;
    if (qz.ratingPending) return;

    if (e.code === "Space") {
      e.preventDefault();
      qz.revealed = !qz.revealed;
      this.render();
    } else if (qz.revealed && (e.code === "Digit1" || e.code === "Digit2" || e.code === "Digit3")) {
      const btnMap = { Digit1: ".sh-btn-pine", Digit2: ".sh-btn-ochre", Digit3: ".sh-btn-danger" };
      const btn = this.containerEl.querySelector(`.sh-quiz-dock ${btnMap[e.code]}`);
      if (btn && !btn.disabled) {
        e.preventDefault();
        btn.click();
      }
    }
  }

  async startQuiz(courseName, defaultFilter = "must-or-wrong") {
    const course = this.store.state.courses.find(c => c.course === courseName);
    if (!course || !course.questionBankPath) {
      new Notice(`未找到「${courseName}」的刷题总汇文件`);
      return;
    }
    const reqId = ++this._startQuizSeq;
    const originTab = this.activeTab;
    let questions;
    try {
      questions = await this.store.getQuestionsForCourse(course.course, course.questionBankPath);
    } catch (err) {
      if (this._destroyed || reqId !== this._startQuizSeq || this.activeTab !== originTab) {
        return;
      }
      console.warn("[study-hub] startQuiz failed:", err);
      new Notice(`读取「${course.displayName || course.course}」题库失败`, 5000);
      return;
    }
    if (this._destroyed || reqId !== this._startQuizSeq || this.activeTab !== originTab) {
      return;
    }
    if (!questions.length) {
      new Notice(`未能从「${courseName}」题库解析出题目`);
      return;
    }
    const progressMap = this.store.state.studyProgress.questions || {};
    const hasFilterHits = questions.some(q => matchFilter(q, defaultFilter, progressMap));

    this.uiState.quiz = {
      active: true,
      course: course.course,
      displayName: course.displayName || course.course,
      sourcePath: course.questionBankPath,
      allQuestions: questions,
      filter: hasFilterHits ? defaultFilter : "all",
      section: "全部",
      index: 0,
      revealed: false,
      ratingPending: false,
      shuffledOrder: null,
    };
    this.switchTab("review");
  }

  _renderUndoBar() {
    if (!this._undoHost) return;
    this._undoHost.empty();
    const entry = this.store.state.undoEntry;
    if (!entry) {
      this._undoHost.style.display = "none";
      return;
    }
    this._undoHost.style.display = "";
    const undoBar = document.createElement("div");
    undoBar.className = "sh-undo-bar";

    const labelSpan = document.createElement("span");
    labelSpan.textContent = String(entry.label || "");
    undoBar.appendChild(labelSpan);

    const uBtn = document.createElement("button");
    uBtn.type = "button";
    uBtn.className = "sh-btn sh-btn-ghost sh-btn-sm";
    uBtn.innerHTML = ICONS.undo(13);
    const btnText = document.createElement("span");
    btnText.textContent = "撤销";
    uBtn.appendChild(btnText);
    uBtn.addEventListener("click", () => this.store.triggerUndo());
    undoBar.appendChild(uBtn);

    this._undoHost.appendChild(undoBar);
  }

  _syncTabIndicator() {
    const activeEntry = this._tabNodes?.get(this.activeTab);
    if (!activeEntry || !this._navEl || !this._tabIndicatorEl) return;
    updateTabIndicator(this._navEl, this._tabIndicatorEl, activeEntry.btn);
  }

  _renderTopbarActions(kySummary) {
    if (!this._actionsEl) return;
    const { state } = this.store;
    const usedHours = this.activeTab === "explorer" ? this.store.getActiveWeeklyHours() : 0;
    const capHours = Number(state.preferences?.weekly_hours_cap || 6);
    const sig = [
      this.activeTab,
      kySummary ? (kySummary.currentWeek?.exam_path || "ky") : "",
      state.clozeMode ? "1" : "0",
      this.uiState.hwAddOpen ? "1" : "0",
      this.activeTab === "explorer" ? `${usedHours}/${capHours}` : "",
      this.activeTab === "profile" ? (state.profileSnapshot?.profile_updated || "") : "",
    ].join("|");
    if (sig === this._lastActionSig && this._actionsEl.children.length > 0) return;
    this._lastActionSig = sig;

    const nextNodes = [];
    const addPrimary = (key, html, onClick, extraCls = "sh-btn-primary") => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = `sh-btn ${extraCls} sh-btn-sm sh-topbar-cta`;
      b.setAttribute("data-key", key);
      b.innerHTML = html;
      on(b, "click", onClick);
      nextNodes.push(b);
      return b;
    };

    if (this.activeTab === "command-center") {
      if (kySummary) {
        addPrimary("cta-ky", `${ICONS.target(13)}<span>28 考研</span>`, () => this.switchTab("kaoyan"));
      }
    } else if (this.activeTab === "kaoyan") {
      const cw = kySummary?.currentWeek;
      if (cw?.exam_path) {
        addPrimary("cta-exam", `${ICONS.fileText(13)}<span>打开周测卷</span>`, () => {
          if (typeof this.store.hasFile === "function" && !this.store.hasFile(cw.exam_path)) {
            this.store._notify(`${cw.week_id} 周测卷尚未生成（${cw.exam_path}）`, 4000);
            return;
          }
          this.store.openFile(cw.exam_path);
        });
      }
    } else if (this.activeTab === "review") {
      addPrimary(
        "cta-cloze",
        `${state.clozeMode ? ICONS.eyeOff(13) : ICONS.eye(13)}<span>${state.clozeMode ? "挖空：开" : "挖空背诵"}</span>`,
        () => this.plugin.toggleClozeMode(),
        state.clozeMode ? "sh-btn-primary" : "sh-btn-ghost"
      );
    } else if (this.activeTab === "homework") {
      addPrimary(
        "cta-hw-add",
        `${ICONS.plus(13)}<span>${this.uiState.hwAddOpen ? "收起录入" : "新建作业"}</span>`,
        () => {
          this.uiState.hwAddOpen = !this.uiState.hwAddOpen;
          this.render();
        },
        this.uiState.hwAddOpen ? "sh-btn-ghost" : "sh-btn-primary"
      );
    } else if (this.activeTab === "explorer") {
      const tag = document.createElement("span");
      tag.className = `sh-topbar-stat ${usedHours > capHours ? "sh-tone-text-cinnabar" : ""}`;
      tag.setAttribute("data-key", "stat-hours");
      tag.textContent = `${usedHours}/${capHours}h/周`;
      nextNodes.push(tag);
    } else if (this.activeTab === "profile") {
      const updated = state.profileSnapshot?.profile_updated;
      if (updated) {
        const tag = document.createElement("span");
        tag.className = "sh-topbar-stat";
        tag.setAttribute("data-key", "stat-prof");
        tag.textContent = `更新 ${updated}`;
        nextNodes.push(tag);
      }
    }

    const refBtn = document.createElement("button");
    refBtn.type = "button";
    refBtn.className = "sh-icon-btn";
    refBtn.setAttribute("data-key", "cta-refresh");
    refBtn.title = "刷新数据";
    refBtn.setAttribute("aria-label", "刷新数据");
    refBtn.innerHTML = ICONS.refresh(14);
    on(refBtn, "click", () => this.store.refresh());
    nextNodes.push(refBtn);

    patchChildren(this._actionsEl, nextNodes);
  }

  _renderActiveViewInto(hostEl, callbacks) {
    if (!this.store.state.loaded) {
      const empty = document.createElement("div");
      empty.className = "sh-empty";
      empty.setAttribute("data-key", "sh-loading");
      empty.textContent = "正在载入全库数据…";
      hostEl.appendChild(empty);
    } else if (this.activeTab === "command-center") {
      renderCommandCenter(hostEl, this.store, this.uiState, callbacks);
    } else if (this.activeTab === "kaoyan") {
      renderKaoyanHub(hostEl, this.store, this.uiState, callbacks);
    } else if (this.activeTab === "review") {
      renderReviewDeck(hostEl, this.store, this.uiState, callbacks, { MarkdownRenderer, Component });
    } else if (this.activeTab === "homework") {
      renderHomeworkBoard(hostEl, this.store, this.uiState, callbacks);
    } else if (this.activeTab === "explorer") {
      renderOpportunityExplorer(hostEl, this.store, this.uiState, callbacks);
    } else if (this.activeTab === "profile") {
      renderProfileStudio(hostEl, this.store, this.uiState, callbacks);
    }
  }

  render() {
    if (!this._rootEl || !this._navEl || !this._bodyEl) return;

    const scrollParent = this._getScrollParent();
    const isTabSwitch = Boolean(this._switchingTab || this._renderedTab !== this.activeTab);
    if (!this._switchingTab) {
      this._saveCurrentScroll();
    }

    // 1. 持久化顶栏就地更新：零 _navEl.empty() 重建，仅更新激活态、计数与青绿底线 transform
    const inboxCount = this.store.state.opportunities.filter(o => o.status === "inbox").length;
    const todoCount = this.store.state.homeworks.todo.filter(h => !h.completed).length;
    const kySummary = typeof this.store.getKaoyanSummary === "function"
      ? this.store.getKaoyanSummary()
      : computeKaoyanSummary(this.store.state.kaoyanState, this.store.state.today);
    const kyRedCount = kySummary ? kySummary.repairQueue.redCount : 0;

    for (const t of TABS) {
      const entry = this._tabNodes.get(t.id);
      if (!entry) continue;
      const isActive = this.activeTab === t.id;
      entry.btn.classList.toggle("is-active", isActive);
      entry.btn.setAttribute("aria-current", isActive ? "page" : "false");

      let countVal = 0;
      let isAlert = false;
      if (t.id === "kaoyan" && kyRedCount > 0) {
        countVal = kyRedCount;
        isAlert = true;
      } else if (t.id === "homework" && todoCount > 0) {
        countVal = todoCount;
      } else if (t.id === "explorer" && inboxCount > 0) {
        countVal = inboxCount;
      }

      if (countVal > 0) {
        const nextTxt = String(countVal);
        if (entry.countSpan.textContent !== nextTxt) entry.countSpan.textContent = nextTxt;
        entry.countSpan.classList.toggle("is-alert", isAlert);
        entry.countSpan.style.display = "";
      } else {
        entry.countSpan.style.display = "none";
      }
    }

    this._renderTopbarActions(kySummary);

    // 2. 主体更新分流：同 Tab 走 Keyed DOM Morph + FLIP（零销毁、保焦点与滚动）；跨 Tab 走渐进 View Transition
    const callbacks = {
      switchTab: (tabId, subState) => this.switchTab(tabId, subState),
      rerender: () => this.render(),
      toggleCloze: () => this.plugin.toggleClozeMode(),
      startQuiz: (course, filter) => this.startQuiz(course, filter),
    };

    const canMorph =
      !isTabSwitch &&
      !(this.activeTab === "review" && this.uiState.quiz?.active) &&
      typeof this._bodyEl.insertBefore === "function";

    if (canMorph) {
      const scratch = document.createElement("div");
      this._renderActiveViewInto(scratch, callbacks);
      flipMove(this._bodyEl, "[data-key]", () => {
        patchChildren(this._bodyEl, Array.from(scratch.children));
      });
    } else {
      const swapView = () => {
        if (this._destroyed || !this._bodyEl) return;
        this._bodyEl.empty();
        this._renderActiveViewInto(this._bodyEl, callbacks);
        this._renderedTab = this.activeTab;
        if (scrollParent) {
          scrollParent.scrollTop = this.scrollByTab[this.activeTab] || 0;
        }
      };
      if (this._renderedTab !== null && this._renderedTab !== this.activeTab) {
        withViewTransition(swapView);
      } else {
        swapView();
      }
    }

    this._switchingTab = false;
    this._syncTabIndicator();
    if (typeof requestAnimationFrame === "function") {
      requestAnimationFrame(() => {
        if (!this._destroyed) this._syncTabIndicator();
      });
    }

    if (this._scrollTabIntoViewPending) {
      this._scrollTabIntoViewPending = false;
      const activeBtn = this._tabNodes.get(this.activeTab)?.btn;
      if (activeBtn && typeof activeBtn.scrollIntoView === "function") {
        activeBtn.scrollIntoView({ block: "nearest", inline: "center" });
      }
    }
  }
}

class StudyHubItemView extends ItemView {
  constructor(leaf, plugin, initialTab = "command-center") {
    super(leaf);
    this.plugin = plugin;
    this.initialTab = initialTab;
    this.shell = null;
  }

  getViewType() {
    return VIEW_TYPE_HUB;
  }

  getDisplayText() {
    return "Study Hub · 学业与机会指挥台";
  }

  getIcon() {
    return "compass";
  }

  getState() {
    return {
      activeTab: this.shell ? this.shell.activeTab : this.initialTab,
    };
  }

  async setState(state, result) {
    if (state && typeof state.activeTab === "string" && TABS.some(t => t.id === state.activeTab)) {
      this.setTab(state.activeTab);
    }
    await super.setState(state, result);
  }

  async onOpen() {
    const content = this.containerEl.children[1];
    content.empty();
    content.addClass("sh-leaf-wrap");
    this.shell = new StudyHubShell(content, this.plugin, this.initialTab, false);
    this.shell.mount();
  }

  async onClose() {
    if (this.shell) {
      this.shell.destroy();
      this.shell = null;
    }
  }

  setTab(tabId) {
    const valid = TABS.some(t => t.id === tabId) ? tabId : "command-center";
    this.initialTab = valid;
    if (this.shell) {
      this.shell.switchTab(valid);
    }
  }
}

class StudyHubCodeBlockChild extends MarkdownRenderChild {
  constructor(containerEl, plugin, viewName) {
    super(containerEl);
    this.shell = new StudyHubShell(containerEl, plugin, viewName, true);
  }

  onload() {
    this.shell.mount();
  }

  onunload() {
    if (this.shell) {
      this.shell.destroy();
      this.shell = null;
    }
  }
}

export default class StudyHubPlugin extends Plugin {
  async onload() {
    this._unloaded = false;
    document.body.classList.add("sh-plugin-active");
    this.store = new StudyHubStore(this.app, {
      loadData: () => this.loadData(),
      saveData: (d) => this.saveData(d),
    });

    this._mockTicker = null;
    this._midnightTimer = null;
    this._shells = new Set();
    this._statusBarBaseText = "";

    try {
      const persisted = await this.loadData();
      if (persisted && persisted.mockTimer && persisted.mockTimer.active) {
        this.store.state.mockTimer = persisted.mockTimer;
      }
    } catch (_) {
      // ignore corrupted plugin data
    }
    this._syncMockTicker();

    // 挖空点击委托：同时支持阅读视图 <mark> 与实时预览非光标行 .cm-highlight
    this.registerDomEvent(document, "click", (ev) => {
      if (!this.store.state.clozeMode) return;
      const rawTarget = ev.target;
      if (!rawTarget || !rawTarget.closest) return;
      const clozeLeaf = rawTarget.closest(".sh-cloze-leaf");
      if (!clozeLeaf) return;

      const mark = rawTarget.closest("mark");
      if (mark) {
        if (mark.closest('.callout:not([data-callout="success"])')) return;
        mark.classList.toggle("sh-revealed");
        return;
      }

      const cmHighlight = rawTarget.closest(
        ".cm-s-obsidian .cm-line:not(.cm-active) span.cm-highlight:not(.cm-formatting-highlight)"
      );
      if (cmHighlight) {
        if (cmHighlight.closest('.callout:not([data-callout="success"])')) return;
        const nextReveal = !cmHighlight.classList.contains("sh-revealed");
        const isGroupSpan = (node) =>
          node && node.nodeType === 1 && node.matches("span.cm-highlight:not(.cm-formatting-highlight)");
        const run = [cmHighlight];
        let prev = cmHighlight.previousElementSibling;
        while (isGroupSpan(prev)) {
          run.unshift(prev);
          prev = prev.previousElementSibling;
        }
        let next = cmHighlight.nextElementSibling;
        while (isGroupSpan(next)) {
          run.push(next);
          next = next.nextElementSibling;
        }
        for (const sp of run) {
          sp.classList.toggle("sh-revealed", nextReveal);
        }
      }
    });

    // 注册全页视图
    this.registerView(VIEW_TYPE_HUB, (leaf) => new StudyHubItemView(leaf, this));

    // 注册 Markdown 代码块处理器 ```study-hub
    this.registerMarkdownCodeBlockProcessor("study-hub", (source, el, ctx) => {
      const m = String(source || "").match(/view\s*:\s*([a-z-]+)/i);
      const viewName = m ? m[1].trim().toLowerCase() : "command-center";
      ctx.addChild(new StudyHubCodeBlockChild(el, this, viewName));
    });

    // 左侧 Ribbon 图标
    this.addRibbonIcon("compass", "打开 Study Hub（学业与机会指挥台）", () => {
      this.openHubTab("command-center");
    });

    // 7 个命令面板快捷入口
    this.addCommand({
      id: "open-command-center",
      name: "打开总指挥台（Command Center）",
      callback: () => this.openHubTab("command-center"),
    });
    this.addCommand({
      id: "open-kaoyan-hub",
      name: "打开 28 考研周度看板（Kaoyan Hub）",
      callback: () => this.openHubTab("kaoyan"),
    });
    this.addCommand({
      id: "open-review-deck",
      name: "打开期末复习作战室 & 极速刷题",
      callback: () => this.openHubTab("review"),
    });
    this.addCommand({
      id: "open-homework-board",
      name: "打开作业与实验作战板",
      callback: () => this.openHubTab("homework"),
    });
    this.addCommand({
      id: "open-opportunity-explorer",
      name: "打开机会库与极速分诊",
      callback: () => this.openHubTab("explorer"),
    });
    this.addCommand({
      id: "open-profile-studio",
      name: "打开个人画像与筛选策略控制室",
      callback: () => this.openHubTab("profile"),
    });
    this.addCommand({
      id: "toggle-cloze-mode",
      name: "切换全局 ==关键词== 挖空背诵模式",
      callback: () => this.toggleClozeMode(),
    });

    // 状态栏四维极简徽章（仅桌面端有 statusBar，移动端安全跳过）
    if (typeof this.addStatusBarItem === "function") {
      const sb = this.addStatusBarItem();
      if (sb) {
        this.statusBarEl = sb;
        this.statusBarEl.addClass("sh-status-bar");
        const onStatusClick = () => this.openHubTab("command-center");
        if (typeof this.registerDomEvent === "function") {
          this.registerDomEvent(this.statusBarEl, "click", onStatusClick);
        } else {
          this.statusBarEl.addEventListener("click", onStatusClick);
        }
      }
    }
    this.store.subscribe(() => {
      this._syncMockTicker();
      this._updateStatusBar(true);
    });

    // 同步当前已打开复习笔记/题库页签的挖空作用域类
    this.registerEvent(this.app.workspace.on("active-leaf-change", () => this._syncClozeLeafClasses()));
    this.registerEvent(this.app.workspace.on("file-open", () => this._syncClozeLeafClasses()));
    this.registerEvent(this.app.workspace.on("layout-change", () => this._syncClozeLeafClasses()));

    // 监听四模块文件及元数据缓存变更自动防抖刷新
    const watchedPath = (p) =>
      typeof p === "string" && (
        p.startsWith("考研/") ||
        p.startsWith("复习/") ||
        p === "作业/00-作业索引.md" ||
        p.startsWith("日报/")
      );
    this.registerEvent(this.app.vault.on("modify", (f) => { if (watchedPath(f?.path)) this.store.scheduleRefresh(220, f.path); }));
    this.registerEvent(this.app.vault.on("create", (f) => { if (watchedPath(f?.path)) this.store.scheduleRefresh(220, f.path); }));
    this.registerEvent(this.app.vault.on("delete", (f) => { if (watchedPath(f?.path)) this.store.scheduleRefresh(220, f.path); }));
    this.registerEvent(this.app.vault.on("rename", (f, oldPath) => {
      if (watchedPath(f?.path)) this.store.scheduleRefresh(220, f.path);
      else if (watchedPath(oldPath)) this.store.scheduleRefresh(220, oldPath);
    }));
    this.registerEvent(this.app.metadataCache.on("changed", (f) => {
      if (watchedPath(f?.path)) this.store.scheduleRefresh(220, f.path);
    }));
    this.registerEvent(this.app.metadataCache.on("resolved", () => {
      this.store.scheduleRefresh(220);
    }));

    // 按需 1s 模考倒计时 ticker（仅在模考运行中启动）与 60s 跨午夜刷新
    this._syncMockTicker();
    this._midnightTimer = setInterval(() => {
      if (this.store && this.store.state.loaded && todayYMD() !== this.store.state.today) {
        this.store.refresh();
      }
    }, 60000);

    this.app.workspace.onLayoutReady(() => {
      if (this._unloaded) return;
      this._syncClozeLeafClasses();
      this.store.refresh();
    });
  }

  onunload() {
    this._unloaded = true;
    if (this._mockTicker) {
      clearInterval(this._mockTicker);
      this._mockTicker = null;
    }
    if (this._midnightTimer) {
      clearInterval(this._midnightTimer);
      this._midnightTimer = null;
    }
    if (this._shells) {
      for (const shell of [...this._shells]) {
        shell.destroy();
      }
      this._shells.clear();
    }
    this.store?.dispose();
    document.body.classList.remove("sh-plugin-active");
    document.querySelectorAll(".sh-cloze-leaf").forEach(el => el.classList.remove("sh-cloze-leaf"));
    document.querySelectorAll("mark.sh-revealed, .cm-highlight.sh-revealed").forEach(el => el.classList.remove("sh-revealed"));
  }

  _syncMockTicker() {
    if (this._unloaded) {
      if (this._mockTicker) {
        clearInterval(this._mockTicker);
        this._mockTicker = null;
      }
      return;
    }
    const mt = this.store?.state?.mockTimer;
    const shouldRun = Boolean(mt && mt.active && mt.running);
    if (shouldRun) {
      if (!this._mockTicker) {
        this._mockTicker = setInterval(() => this._onMockTick(), 1000);
      }
    } else if (this._mockTicker) {
      clearInterval(this._mockTicker);
      this._mockTicker = null;
    }
  }

  _onMockTick() {
    const mt = this.store?.state?.mockTimer;
    if (!mt || !mt.active) {
      this._syncMockTicker();
      return;
    }
    const elapsed = getMockElapsedSec(mt);
    const remain = Math.max(0, (mt.durationSec || 0) - elapsed);
    if (remain === 0 && !mt.alertedZero) {
      this.store.updateMockTimer({ alertedZero: true });
      new Notice(`「${mt.displayName || mt.course}」模拟考倒计时已归零（未自动交卷，请核对后手动交卷记录）`, 8000);
    }
    if (mt.running) {
      if (this._shells && this._shells.size > 0) {
        const clockText = formatClock(remain);
        const elapsedMinText = `已用 ${Math.floor(elapsed / 60)} 分钟`;
        document.querySelectorAll(".sh-root [data-sh-clock]").forEach((el) => {
          el.textContent = clockText;
        });
        document.querySelectorAll(".sh-root [data-sh-elapsed-min]").forEach((el) => {
          el.textContent = elapsedMinText;
        });
      }
      this._updateStatusBar(false);
    } else {
      this._syncMockTicker();
    }
  }

  _isClozeEligiblePath(filePath) {
    if (!filePath || typeof filePath !== "string") return false;
    return (
      /^复习\/[^/]+\/(?:notes|questions)\//.test(filePath) ||
      /^考研\/(?!planning\/|weekly\/)[^/]+\/(?:notes|problems|papers)\//.test(filePath)
    );
  }

  _syncClozeLeafClasses() {
    const active = Boolean(this.store?.state?.clozeMode);
    this.app.workspace.iterateAllLeaves((leaf) => {
      const container = leaf?.view?.containerEl;
      if (!container) return;
      const filePath = leaf?.view?.file?.path || "";
      const eligible = active && this._isClozeEligiblePath(filePath);
      container.classList.toggle("sh-cloze-leaf", eligible);
    });
  }

  toggleClozeMode() {
    const next = !this.store.state.clozeMode;
    this.store.state.clozeMode = next;
    this._syncClozeLeafClasses();
    if (!next) {
      document.querySelectorAll("mark.sh-revealed, .cm-highlight.sh-revealed").forEach(m => m.classList.remove("sh-revealed"));
    }
    new Notice(next ? "已开启挖空背诵（仅作用于复习笔记与题库正文/答案）" : "已关闭挖空背诵模式");
    this.store.emit();
  }

  async openHubTab(tabId = "command-center") {
    if (this._unloaded) return;
    const leaves = this.app.workspace.getLeavesOfType(VIEW_TYPE_HUB);
    let leaf = leaves[0];
    if (!leaf) {
      leaf = this.app.workspace.getLeaf("tab");
      await leaf.setViewState({ type: VIEW_TYPE_HUB, active: true });
    }
    if (this._unloaded) return;
    await this.app.workspace.revealLeaf(leaf);
    if (this._unloaded) return;
    if (typeof leaf.loadIfDeferred === "function") {
      await leaf.loadIfDeferred();
    }
    if (this._unloaded) return;
    if (leaf.view && typeof leaf.view.setTab === "function") {
      leaf.view.setTab(tabId);
    }
  }

  _updateStatusBar(full = true) {
    if (!this.statusBarEl) return;
    const { state } = this.store;
    if (!state.loaded) return;

    let mockPrefix = "";
    const mt = state.mockTimer;
    if (mt && mt.active) {
      const remain = Math.max(0, (mt.durationSec || 0) - getMockElapsedSec(mt));
      const mins = Math.floor(remain / 60);
      const secs = remain % 60;
      const tag = mt.running ? "模考" : "模考暂停";
      mockPrefix = `${tag} ${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")} · `;
    }

    if (full || !this._statusBarBaseText) {
      const kySummary = typeof this.store.getKaoyanSummary === "function"
        ? this.store.getKaoyanSummary()
        : computeKaoyanSummary(state.kaoyanState, state.today);
      const hwCnt = state.homeworks.todo.filter(h => !h.completed).length;
      const inboxCnt = state.opportunities.filter(o => o.status === "inbox").length;
      const activeCnt = state.opportunities.filter(o => o.status === "active").length;
      const clozeTag = state.clozeMode ? " · 挖空中" : "";

      if (kySummary) {
        const cw = kySummary.currentWeek;
        const rq = kySummary.repairQueue;
        const tot = kySummary.totals;
        const kyPart = `28研 ${cw.week_id}`;
        const tailPart = rq.redCount > 0
          ? ` · 待修:${rq.redCount}`
          : (tot.total > 0 ? ` · 绿:${tot.green}/${tot.total}` : "");
        this._statusBarBaseText = `${kyPart}${tailPart} · 作业:${hwCnt} · 机会:${activeCnt}/${inboxCnt}${clozeTag}`;
      } else {
        const nextExam = state.courses.find(c => c.examDate && !c.examPassed);
        const hasScheduledExam = state.courses.some(c => Boolean(c.examDate));
        const examPart = nextExam
          ? `考:${diffDays(nextExam.examDate, state.today)}天`
          : (hasScheduledExam ? "考:完" : "考:待定");
        this._statusBarBaseText = `${examPart} · 作业:${hwCnt} · 机会:${activeCnt}/${inboxCnt}${clozeTag}`;
      }
    }

    this.statusBarEl.setText(`${mockPrefix}${this._statusBarBaseText}`);
  }
}
