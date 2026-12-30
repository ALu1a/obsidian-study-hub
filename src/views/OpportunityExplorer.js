// 视图 4：机会库（Opportunity Explorer）
// 6 态筛选（待分诊/进行中/收藏/已完成/已屏蔽/已过期）+ 方向过滤 + 独立 listHost 搜索防 IME 中断 + 过期原因/试运行标识 + 近期极简速报直达

import { ICONS } from "../icons.js";
import { DISMISS_REASONS, isSafeExternalUrl, isOppDeadlineExpired } from "../core.js";

const STATUS_TABS = [
  ["inbox", "待分诊"],
  ["active", "进行中"],
  ["saved", "收藏"],
  ["completed", "已完成"],
  ["dismissed", "已屏蔽"],
  ["expired", "已过期"],
];

const DIRECTIONS = ["全部方向", "竞赛奖项", "微项目", "学习资助"];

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

function alertSvg(size = 14) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>`;
}

function round1(n) {
  return Math.round(n * 10) / 10;
}

function getOppDefaultWeeklyHoursUpper(opp) {
  if (Array.isArray(opp?.weekly_hours)) {
    const hi = typeof opp.weekly_hours[1] === "number" ? opp.weekly_hours[1] : opp.weekly_hours[0];
    if (typeof hi === "number" && Number.isFinite(hi) && hi >= 0) return hi;
  } else if (typeof opp?.weekly_hours === "number" && Number.isFinite(opp.weekly_hours) && opp.weekly_hours >= 0) {
    return opp.weekly_hours;
  }
  return 0;
}

function getOppEffectiveWeeklyHours(opp) {
  const custom = opp?.user?.custom_weekly_hours;
  if (typeof custom === "number" && Number.isFinite(custom) && custom >= 0) {
    return custom;
  }
  return getOppDefaultWeeklyHoursUpper(opp);
}

function getBudgetWarningText({ usedHours, capHours, oppHours = 0, isAdopt = false }) {
  const used = round1(usedHours);
  const cap = round1(capHours);
  const add = round1(oppHours);
  const projected = round1(used + add);
  const overNow = round1(used - cap);
  const overProj = round1(projected - cap);
  const remain = Math.max(0, round1(cap - used));

  if (!isAdopt) {
    if (used > cap) {
      return `当前在研周工时已超上限 ${overNow}h（${used}h / 上限 ${cap}h），建议在「进行中」条目调整自定周工时或退回收藏。`;
    }
    return null;
  }

  if (used > cap) {
    return `在研工时已超上限（当前 ${used}/${cap}h，剩余 0h），再采纳预计达 ${projected}h/周。`;
  }
  if (used >= cap && add > 0) {
    return `本周剩余工时已用尽（${used}/${cap}h），再采纳预计达 ${projected}h/周（超上限 ${overProj}h）。`;
  }
  if (projected > cap) {
    return `采纳后预计 ${projected}h/周，将超上限 ${overProj}h（当前 ${used}/${cap}h，仅剩 ${remain}h）。`;
  }
  return null;
}

function getExpiredReason(opp, today) {
  if (opp.user?.expired_reason) return opp.user.expired_reason;
  const dls = Array.isArray(opp.deadlines) ? opp.deadlines : [];
  const expiredReq = dls.filter(d => d.date && d.date < today && d.required !== false);
  const expiredAny = expiredReq.length ? expiredReq : dls.filter(d => d.date && d.date < today);
  if (expiredAny.length) {
    return `${expiredAny.map(d => `${d.label || "截止"}（${d.date}）`).join("、")} 已过期`;
  }
  if (opp.next_deadline && opp.next_deadline < today) {
    return `主截止节点 ${opp.next_deadline} 已过期`;
  }
  return "有效申报窗口已结束";
}

function getReportModeBadge(r) {
  const mode = String(r.runMode || "").toLowerCase();
  if (r.isTrial || mode === "trial" || /trial|试运行/i.test(r.name)) {
    return { label: "试运行", tone: "ochre" };
  }
  if (r.isAttempt || mode === "attempt" || /attempt|重跑/i.test(r.name)) {
    return { label: "重跑", tone: "indigo" };
  }
  return null;
}

export function renderOpportunityExplorer(container, store, uiState, callbacks) {
  const { state } = store;
  const today = state.today;
  const opps = state.opportunities || [];
  const usedHours = store.getActiveWeeklyHours();
  const capHours = Number(state.preferences?.weekly_hours_cap || 6);
  const overHours = round1(usedHours - capHours);
  const remainHours = Math.max(0, round1(capHours - usedHours));

  if (!uiState.expStatus) uiState.expStatus = "inbox";
  if (!uiState.expDir) uiState.expDir = "全部方向";
  if (uiState.expQuery == null) uiState.expQuery = "";

  const counts = {};
  for (const [k] of STATUS_TABS) counts[k] = 0;
  for (const o of opps) {
    if (counts[o.status] != null) counts[o.status]++;
  }

  const root = el("div", "sh-view sh-exp");

  // 头部
  const head = el("header", "sh-masthead");
  const left = el("div", "sh-masthead-left");
  left.appendChild(el("div", "sh-eyebrow", "机会唯一实体库 · 自动四级去重与过期退役"));
  left.appendChild(el("h2", "sh-title", `机会库（共 ${opps.length} 项）`));
  head.appendChild(left);

  const right = el("div", "sh-masthead-actions");
  right.appendChild(
    el(
      "span",
      `sh-pill ${usedHours > capHours ? "sh-pill-cinnabar" : usedHours >= capHours ? "sh-pill-ochre" : "sh-pill-muted"}`,
      usedHours > capHours
        ? `在研 ${usedHours}/${capHours}h（超 ${overHours}h）`
        : `在研 ${usedHours}/${capHours}h（剩 ${remainHours}h）`
    )
  );
  const profBtn = el("button", "sh-btn sh-btn-ghost sh-btn-sm", `${ICONS.sliders(13)}<span>画像控制室</span>`);
  profBtn.type = "button";
  profBtn.addEventListener("click", () => callbacks.switchTab("profile"));
  right.appendChild(profBtn);
  head.appendChild(right);
  root.appendChild(head);

  const overBudgetMsg = getBudgetWarningText({ usedHours, capHours, isAdopt: false });
  if (overBudgetMsg) {
    root.appendChild(
      el("div", "sh-alert-banner", `<span class="sh-alert-text">${alertSvg(14)}<span>${escapeHtml(overBudgetMsg)}</span></span>`)
    );
  }

  // 6 态 Tab 条（移动端支持横滑）
  const tabBar = el("div", "sh-subtabs");
  const countEls = new Map();
  for (const [k, label] of STATUS_TABS) {
    const b = el("button", `sh-subtab ${uiState.expStatus === k ? "is-active" : ""}`);
    b.type = "button";
    const lblSpan = document.createElement("span");
    lblSpan.textContent = `${label} `;
    const cntSpan = document.createElement("span");
    cntSpan.className = "sh-count";
    cntSpan.textContent = String(counts[k]);
    b.appendChild(lblSpan);
    b.appendChild(cntSpan);
    countEls.set(k, cntSpan);
    b.addEventListener("click", () => {
      uiState.expStatus = k;
      callbacks.rerender();
    });
    tabBar.appendChild(b);
  }
  root.appendChild(tabBar);

  // 独立列表宿主（输入搜索词时仅局部更新 listHost，绝不重建搜索框）
  const listHost = el("div", "sh-exp-list-host");

  const renderListHost = () => {
    listHost.empty();
    const q = uiState.expQuery.trim().toLowerCase();
    const filtered = opps.filter(o => {
      if (o.status !== uiState.expStatus) return false;
      if (uiState.expDir !== "全部方向" && o.direction !== uiState.expDir) return false;
      if (q) {
        const hay = `${o.name} ${o.org} ${o.value} ${o.deliverable} ${(o.aliases || []).join(" ")}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    if (!filtered.length) {
      listHost.appendChild(el("div", "sh-card sh-empty", "当前状态下暂无匹配机会。"));
    } else {
      const list = el("div", "sh-opp-list");
      for (const opp of filtered) {
        list.appendChild(renderOppCard(opp, today, store, uiState, renderListHost, { usedHours, capHours }));
      }
      listHost.appendChild(list);
    }
  };

  // 方向 + 搜索栏
  const filterRow = el("div", "sh-filter-row");
  for (const d of DIRECTIONS) {
    const b = el("button", `sh-chip-btn ${uiState.expDir === d ? "is-active" : ""}`, d);
    b.type = "button";
    b.addEventListener("click", () => {
      uiState.expDir = d;
      callbacks.rerender();
    });
    filterRow.appendChild(b);
  }

  const search = document.createElement("input");
  search.type = "search";
  search.className = "sh-input sh-search";
  search.placeholder = "搜索名称 / 主办方 / 价值…";
  search.value = uiState.expQuery;

  let isComposing = false;
  search.addEventListener("compositionstart", () => {
    isComposing = true;
  });
  search.addEventListener("compositionend", () => {
    isComposing = false;
    uiState.expQuery = search.value;
    renderListHost();
  });
  search.addEventListener("input", () => {
    uiState.expQuery = search.value;
    if (!isComposing) {
      renderListHost();
    }
  });
  filterRow.appendChild(search);
  root.appendChild(filterRow);

  renderListHost();
  root.appendChild(listHost);

  // 近期极简速报 & 历史归档直达（持久化展开状态）
  const repSec = el("details", "sh-card sh-details");
  if (uiState.expRepOpen) repSec.open = true;
  repSec.addEventListener("toggle", () => {
    uiState.expRepOpen = repSec.open;
  });
  repSec.appendChild(
    el("summary", "sh-details-sum", `每日速报文档（新期 ${state.reports.length} · 历史归档 ${state.archivedReports.length}）`)
  );
  const repBody = el("div", "sh-rep-links");
  for (const r of state.reports.slice(0, 8)) {
    const row = el("div", "sh-rep-row");
    const modeBadge = getReportModeBadge(r);
    if (modeBadge) {
      row.appendChild(el("span", `sh-pill sh-pill-${modeBadge.tone}`, escapeHtml(modeBadge.label)));
    }
    const b = el("button", "sh-link-btn sh-rep-link", `${escapeHtml(r.name)}（直接 ${r.qualified} · 附条件 ${r.conditional}）`);
    b.type = "button";
    b.addEventListener("click", () => store.openFile(r.path));
    row.appendChild(b);
    repBody.appendChild(row);
  }
  if (state.archivedReports.length) {
    repBody.appendChild(el("div", "sh-muted-tag sh-mt-sm", `历史简报归档（归档/ 共 ${state.archivedReports.length} 份）：`));
    for (const ar of state.archivedReports.slice(0, 12)) {
      const b = el("button", "sh-link-btn sh-rep-link is-muted", escapeHtml(ar.name));
      b.type = "button";
      b.addEventListener("click", () => store.openFile(ar.path));
      repBody.appendChild(b);
    }
  }
  repSec.appendChild(repBody);
  root.appendChild(repSec);

  container.appendChild(root);
}

function renderOppCard(opp, today, store, uiState, rerenderList, budgetCtx = {}) {
  const expanded = uiState.expandedOppId === opp.id;
  const user = opp.user || {};
  const hasCustomWh = typeof user.custom_weekly_hours === "number" && user.custom_weekly_hours >= 0;
  const wh = hasCustomWh
    ? `${user.custom_weekly_hours}h/周（自定）`
    : (Array.isArray(opp.weekly_hours) ? `${opp.weekly_hours[0]}—${opp.weekly_hours[1]}h/周` : "待核");
  const cost = typeof opp.max_cny === "number" ? `≤${opp.max_cny}元` : "费用待核";
  const unretiredExpired = (opp.status === "inbox" || opp.status === "saved") && isOppDeadlineExpired(opp, today);

  const usedHours = Number(budgetCtx.usedHours ?? store.getActiveWeeklyHours());
  const capHours = Number(budgetCtx.capHours ?? store.state.preferences?.weekly_hours_cap ?? 6);
  const oppWh = getOppEffectiveWeeklyHours(opp);
  const canAdoptStatus = opp.status === "inbox" || opp.status === "saved";
  const adoptBudgetWarn = canAdoptStatus
    ? getBudgetWarningText({ usedHours, capHours, oppHours: oppWh, isAdopt: true })
    : null;

  const card = el("article", "sh-card sh-opp-card");
  card.innerHTML = `
    <div class="sh-card-head">
      <div class="sh-opp-title">${escapeHtml(opp.name)}</div>
      <div class="sh-badge-row">
        <span class="sh-pill sh-pill-${opp.fit_level === "direct" ? "pine" : "ochre"}">${opp.fit_level === "direct" ? "直接推进" : "附条件"}</span>
        <span class="sh-pill sh-pill-muted">${escapeHtml(opp.direction)}</span>
        ${unretiredExpired ? `<span class="sh-pill sh-pill-cinnabar">已过期待退役</span>` : ""}
        <span class="sh-pill sh-pill-accent">${escapeHtml(opp.next_deadline || "滚动/无截止")}</span>
      </div>
    </div>
    <div class="sh-muted-line">${escapeHtml(opp.org)} · ${escapeHtml(wh)} · ${escapeHtml(cost)} · 首次发现 ${escapeHtml(opp.first_seen || "")}</div>
    <div class="sh-opp-desc"><strong>复试价值：</strong>${escapeHtml(opp.value || "—")}</div>
    <div class="sh-opp-desc"><strong>零基础缺口：</strong>${escapeHtml(opp.zero_base_gap || "—")}</div>
    ${adoptBudgetWarn ? `<div class="sh-budget-warn">${alertSvg(13)}<span>${escapeHtml(adoptBudgetWarn)}</span></div>` : ""}
    ${opp.status === "expired" ? `<div class="sh-opp-desc sh-tone-text-cinnabar"><strong>过期原因：</strong>${escapeHtml(getExpiredReason(opp, today))}</div>` : ""}
    ${user.dismiss_reason ? `<div class="sh-opp-desc sh-tone-text-cinnabar"><strong>去除原因：</strong>${escapeHtml(user.dismiss_reason)}</div>` : ""}
    ${user.note ? `<div class="sh-opp-desc"><strong>个人备注：</strong>${escapeHtml(user.note)}</div>` : ""}
  `;

  // 操作按钮行
  const btns = el("div", "sh-btn-row");
  const addBtn = (label, cls, fn) => {
    const b = el("button", `sh-btn ${cls} sh-btn-sm`, label);
    b.type = "button";
    b.addEventListener("click", fn);
    btns.appendChild(b);
  };

  if (opp.status === "inbox" || opp.status === "saved") {
    addBtn(
      adoptBudgetWarn ? "采纳（超预算）" : "采纳推进",
      adoptBudgetWarn ? "sh-btn-ochre" : "sh-btn-primary",
      () => {
        if (adoptBudgetWarn) {
          uiState.expConfirmAdoptId = uiState.expConfirmAdoptId === opp.id ? null : opp.id;
          rerenderList();
          return;
        }
        uiState.expConfirmAdoptId = null;
        store.actOnOpportunity(opp.id, "adopt");
      }
    );
  }
  if (opp.status === "inbox") {
    addBtn("收藏待定", "sh-btn-ghost", () => {
      if (uiState.expConfirmAdoptId === opp.id) uiState.expConfirmAdoptId = null;
      store.actOnOpportunity(opp.id, "save");
    });
  }
  if (opp.status === "active") {
    addBtn("标已完成", "sh-btn-pine", () => store.actOnOpportunity(opp.id, "complete"));
    addBtn("退回收藏", "sh-btn-ghost", () => store.actOnOpportunity(opp.id, "save"));
  }
  if (opp.status !== "dismissed" && opp.status !== "expired" && opp.status !== "completed") {
    addBtn("去除", "sh-btn-danger", () => {
      uiState.expDismissId = uiState.expDismissId === opp.id ? null : opp.id;
      rerenderList();
    });
  }
  if (opp.status === "dismissed" || opp.status === "completed") {
    addBtn("恢复至待分诊", "sh-btn-ghost", () => store.actOnOpportunity(opp.id, "restore"));
  }
  addBtn(expanded ? "收起详情" : "详情与备注", "sh-btn-ghost", () => {
    uiState.expandedOppId = expanded ? null : opp.id;
    rerenderList();
  });
  if (isSafeExternalUrl(opp.entry_url)) {
    const a = el("a", "sh-btn sh-btn-ghost sh-btn-sm", `${ICONS.external(12)}<span>官方入口</span>`);
    a.href = opp.entry_url;
    a.target = "_blank";
    a.rel = "noopener noreferrer";
    btns.appendChild(a);
  }
  card.appendChild(btns);

  if (uiState.expConfirmAdoptId === opp.id && adoptBudgetWarn) {
    const confirmBar = el("div", "sh-confirm-bar");
    confirmBar.appendChild(el("span", "", `${escapeHtml(adoptBudgetWarn)} 仍要采纳推进吗？`));
    const cBtns = el("div", "sh-btn-row");
    const yesBtn = el("button", "sh-btn sh-btn-ochre sh-btn-sm", "仍要采纳");
    yesBtn.type = "button";
    yesBtn.addEventListener("click", () => {
      uiState.expConfirmAdoptId = null;
      store.actOnOpportunity(opp.id, "adopt");
    });
    const noBtn = el("button", "sh-btn sh-btn-ghost sh-btn-sm", "取消");
    noBtn.type = "button";
    noBtn.addEventListener("click", () => {
      uiState.expConfirmAdoptId = null;
      rerenderList();
    });
    cBtns.appendChild(yesBtn);
    cBtns.appendChild(noBtn);
    confirmBar.appendChild(cBtns);
    card.appendChild(confirmBar);
  }

  // 去除原因芯片
  if (uiState.expDismissId === opp.id) {
    const rw = el("div", "sh-reason-chips");
    rw.appendChild(el("div", "sh-reason-hint", "点选原因（已记录，下次日报计入洞察）："));
    for (const r of DISMISS_REASONS) {
      const c = el("button", "sh-chip-btn", escapeHtml(r));
      c.type = "button";
      c.addEventListener("click", () => {
        uiState.expDismissId = null;
        store.actOnOpportunity(opp.id, "dismiss", { reason: r });
      });
      rw.appendChild(c);
    }
    card.appendChild(rw);
  }

  // 展开详情 + 个人备注/工时微调
  if (expanded) {
    const det = el("div", "sh-opp-detail");
    det.innerHTML = `
      <div><strong>最小交付物：</strong>${escapeHtml(opp.deliverable || "—")}</div>
      <div><strong>下一步：</strong>${escapeHtml(opp.next_step || "—")}</div>
      ${opp.cost_note ? `<div><strong>费用说明：</strong>${escapeHtml(opp.cost_note)}</div>` : ""}
      ${(opp.conditions || []).length ? `<div><strong>前置条件：</strong>${escapeHtml(opp.conditions.join("；"))}</div>` : ""}
      ${(opp.deadlines || []).length ? `<div><strong>完整节点：</strong>${opp.deadlines.map(d => `${escapeHtml(d.label)}: ${escapeHtml(d.date || d.raw || "待核")}`).join(" ｜ ")}</div>` : ""}
    `;
    const metaForm = el("div", "sh-meta-edit");
    const whIn = document.createElement("input");
    whIn.type = "number";
    whIn.step = "0.5";
    whIn.min = "0";
    whIn.max = "20";
    whIn.className = "sh-input sh-input-xs";
    whIn.placeholder = `自定周工时(0-20，默认 ${getOppDefaultWeeklyHoursUpper(opp)})`;
    whIn.value = user.custom_weekly_hours != null ? String(user.custom_weekly_hours) : "";

    const noteIn = document.createElement("input");
    noteIn.type = "text";
    noteIn.className = "sh-input sh-flex-1";
    noteIn.placeholder = "记录你的进度、组队进展或决策备注…";
    noteIn.value = user.note || "";

    const errEl = el("div", "sh-inline-error");
    errEl.style.display = "none";

    const saveMeta = el("button", "sh-btn sh-btn-primary sh-btn-sm", "保存备注");
    saveMeta.type = "button";
    saveMeta.addEventListener("click", () => {
      if (whIn.validity?.badInput) {
        errEl.textContent = "自定周工时须为 0 至 20 之间的数字";
        errEl.style.display = "";
        if (typeof store._notify === "function") store._notify("自定周工时须为 0 至 20 之间的数字");
        return;
      }
      const rawWh = whIn.value.trim();
      let customHours = null;
      if (rawWh !== "") {
        const num = Number(rawWh);
        if (!Number.isFinite(num) || num < 0 || num > 20) {
          errEl.textContent = "自定周工时须在 0 至 20 小时之间";
          errEl.style.display = "";
          if (typeof store._notify === "function") store._notify("自定周工时须在 0 至 20 小时之间");
          return;
        }
        customHours = round1(num);
      }
      errEl.style.display = "none";
      store.actOnOpportunity(opp.id, "update-meta", {
        note: noteIn.value.trim(),
        custom_weekly_hours: customHours,
      });
    });

    metaForm.appendChild(whIn);
    metaForm.appendChild(noteIn);
    metaForm.appendChild(saveMeta);
    det.appendChild(metaForm);
    det.appendChild(errEl);
    card.appendChild(det);
  }

  return card;
}
