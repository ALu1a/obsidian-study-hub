// 视图 4：机会库（Opportunity Explorer）
// 6 态筛选（待分诊/进行中/收藏/已完成/已屏蔽/已过期）+ 方向过滤 + 独立 listHost 搜索防 IME 中断 + 过期原因/试运行标识 + 近期极简速报直达

import { ICONS } from "../icons.js";
import { DISMISS_REASONS, isSafeExternalUrl, isOppDeadlineExpired } from "../core.js";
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
  OPP_STATUS_TABS,
} from "./shared.js";

const DIRECTIONS = ["全部方向", "竞赛奖项", "微项目", "学习资助"];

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
  if (mode === "trial" || /trial|试运行/i.test(r.name)) {
    return { label: "试运行", tone: "ochre" };
  }
  if (mode === "attempt" || /attempt|重跑/i.test(r.name)) {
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
  for (const [k] of OPP_STATUS_TABS) counts[k] = 0;
  for (const o of opps) {
    if (counts[o.status] != null) counts[o.status]++;
  }

  const root = setKey(el("div", "sh-view sh-exp"), "view-exp");

  const overBudgetMsg = getBudgetWarningText({
    usedHours,
    capHours,
    isAdopt: false,
    overCapText: ({ overNow, used, cap }) =>
      `当前在研周工时已超上限 ${overNow}h（${used}h / 上限 ${cap}h），建议在「进行中」条目调整自定周工时或退回收藏。`,
  });
  if (overBudgetMsg) {
    root.appendChild(
      el("div", "sh-alert-banner", `<span class="sh-alert-text">${alertSvg(14)}<span>${escapeHtml(overBudgetMsg)}</span></span>`)
    );
  }

  // 6 态极简文本底线子 Tab（与顶栏拉开层级，消除三层厚工具条压迫）
  const tabBar = setKey(el("div", "sh-subtabs sh-underline-tabs"), "exp-subtabs");
  for (const [k, label] of OPP_STATUS_TABS) {
    const b = setKey(el("button", `sh-subtab sh-underline-tab ${uiState.expStatus === k ? "is-active" : ""}`), `exp-tab-${k}`);
    b.type = "button";
    const lblSpan = document.createElement("span");
    lblSpan.textContent = `${label} `;
    const cntSpan = document.createElement("span");
    cntSpan.className = "sh-count";
    cntSpan.textContent = String(counts[k]);
    b.appendChild(lblSpan);
    b.appendChild(cntSpan);
    on(b, "click", () => {
      uiState.expStatus = k;
      callbacks.rerender();
    });
    tabBar.appendChild(b);
  }
  root.appendChild(tabBar);

  // 独立列表宿主（输入搜索词时仅局部更新 listHost，绝不重建搜索框）
  const listHost = setKey(el("div", "sh-exp-list-host"), "exp-list-host");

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
        list.appendChild(renderOppCard(opp, today, store, uiState, renderListHost, { usedHours, capHours }, callbacks));
      }
      listHost.appendChild(list);
    }
  };

  // 单行紧致工具条：4 方向 L2 凹槽分段器 + 搜索框合二为一
  const filterRow = setKey(el("div", "sh-filter-row sh-exp-toolbar"), "exp-toolbar");
  const dirSeg = el("div", "sh-seg");
  for (const d of DIRECTIONS) {
    const b = el("button", `sh-seg-btn ${uiState.expDir === d ? "is-active" : ""}`, d);
    b.type = "button";
    on(b, "click", () => {
      uiState.expDir = d;
      callbacks.rerender();
    });
    dirSeg.appendChild(b);
  }
  filterRow.appendChild(dirSeg);

  const search = document.createElement("input");
  search.type = "search";
  search.className = "sh-input sh-search";
  setKey(search, "exp-search");
  search.placeholder = "搜索名称 / 主办方 / 价值…";
  search.value = uiState.expQuery;

  let isComposing = false;
  on(search, "compositionstart", () => {
    isComposing = true;
  });
  on(search, "compositionend", (ev) => {
    isComposing = false;
    uiState.expQuery = (ev?.currentTarget || search).value;
    renderListHost();
  });
  on(search, "input", (ev) => {
    uiState.expQuery = (ev?.currentTarget || search).value;
    if (!isComposing) {
      renderListHost();
    }
  });
  filterRow.appendChild(search);
  root.appendChild(filterRow);

  renderListHost();
  root.appendChild(listHost);

  // 近期极简速报 & 历史归档直达（持久化展开状态）
  const repSec = setKey(el("details", "sh-card sh-details"), "exp-reports");
  if (uiState.expRepOpen) repSec.open = true;
  on(repSec, "toggle", (ev) => {
    uiState.expRepOpen = Boolean((ev?.currentTarget || repSec).open);
  });
  repSec.appendChild(
    el("summary", "sh-details-sum", `每日速报文档（新期 ${state.reports.length} · 历史归档 ${state.archivedReports.length}）`)
  );
  const repBody = el("div", "sh-rep-links");
  for (const r of state.reports.slice(0, 8)) {
    const row = setKey(el("div", "sh-rep-row"), `rep-${r.path}`);
    const modeBadge = getReportModeBadge(r);
    if (modeBadge) {
      row.appendChild(el("span", `sh-pill sh-pill-${modeBadge.tone}`, escapeHtml(modeBadge.label)));
    }
    const b = el("button", "sh-link-btn sh-rep-link", `${escapeHtml(r.name)}（直接 ${r.qualified} · 附条件 ${r.conditional}）`);
    b.type = "button";
    on(b, "click", () => store.openFile(r.path));
    row.appendChild(b);
    repBody.appendChild(row);
  }
  if (state.archivedReports.length) {
    repBody.appendChild(el("div", "sh-muted-tag sh-mt-sm", `历史简报归档（归档/ 共 ${state.archivedReports.length} 份）：`));
    for (const ar of state.archivedReports.slice(0, 12)) {
      const b = setKey(el("button", "sh-link-btn sh-rep-link is-muted", escapeHtml(ar.name)), `arch-rep-${ar.path}`);
      b.type = "button";
      on(b, "click", () => store.openFile(ar.path));
      repBody.appendChild(b);
    }
  }
  repSec.appendChild(repBody);
  root.appendChild(repSec);

  container.appendChild(root);
}

function renderOppCard(opp, today, store, uiState, rerenderList, budgetCtx, callbacks) {
  const rerenderView = () => callbacks.rerender();
  const expanded = uiState.expandedOppId === opp.id;
  const user = opp.user || {};
  const wh = formatOppWeeklyHours(opp, { fallback: "待核" });
  const cost = typeof opp.max_cny === "number" ? `≤${opp.max_cny}元` : "费用待核";
  const unretiredExpired = (opp.status === "inbox" || opp.status === "saved") && isOppDeadlineExpired(opp, today);

  const usedHours = Number(budgetCtx.usedHours);
  const capHours = Number(budgetCtx.capHours);
  const oppWh = getOppEffectiveWeeklyHours(opp);
  const canAdoptStatus = opp.status === "inbox" || opp.status === "saved";
  const adoptBudgetWarn = canAdoptStatus
    ? getBudgetWarningText({ usedHours, capHours, oppHours: oppWh, isAdopt: true })
    : null;

  const card = setKey(el("article", "sh-card sh-opp-card"), `opp-card-${opp.id}`);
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
    on(b, "click", fn);
    btns.appendChild(b);
  };

  if (opp.status === "inbox" || opp.status === "saved") {
    addBtn(
      adoptBudgetWarn ? "采纳（超预算）" : "采纳推进",
      adoptBudgetWarn ? "sh-btn-ochre" : "sh-btn-primary",
      async () => {
        if (adoptBudgetWarn) {
          uiState.expConfirmAdoptId = uiState.expConfirmAdoptId === opp.id ? null : opp.id;
          rerenderList();
          return;
        }
        await runOpportunityAction(store, opp.id, "adopt", {}, {
          onSuccess: () => {
            const hadConfirm = uiState.expConfirmAdoptId != null;
            uiState.expConfirmAdoptId = null;
            if (hadConfirm) rerenderView();
          },
        });
      }
    );
  }
  if (opp.status === "inbox") {
    addBtn("收藏待定", "sh-btn-ghost", async () => {
      await runOpportunityAction(store, opp.id, "save", {}, {
        onSuccess: () => {
          if (uiState.expConfirmAdoptId === opp.id) {
            uiState.expConfirmAdoptId = null;
            rerenderView();
          }
        },
      });
    });
  }
  if (opp.status === "active") {
    addBtn("标已完成", "sh-btn-pine", async () => {
      await runOpportunityAction(store, opp.id, "complete");
    });
    addBtn("退回收藏", "sh-btn-ghost", async () => {
      await runOpportunityAction(store, opp.id, "save");
    });
  }
  if (opp.status !== "dismissed" && opp.status !== "expired" && opp.status !== "completed") {
    addBtn("去除", "sh-btn-danger", () => {
      uiState.expDismissId = uiState.expDismissId === opp.id ? null : opp.id;
      rerenderList();
    });
  }
  if (opp.status === "dismissed" || opp.status === "completed") {
    addBtn("恢复至待分诊", "sh-btn-ghost", async () => {
      await runOpportunityAction(store, opp.id, "restore");
    });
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
    on(yesBtn, "click", async () => {
      await runOpportunityAction(store, opp.id, "adopt", {}, {
        onSuccess: () => {
          const hadConfirm = uiState.expConfirmAdoptId != null;
          uiState.expConfirmAdoptId = null;
          if (hadConfirm) rerenderView();
        },
      });
    });
    const noBtn = el("button", "sh-btn sh-btn-ghost sh-btn-sm", "取消");
    noBtn.type = "button";
    on(noBtn, "click", () => {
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
      on(c, "click", async () => {
        await runOpportunityAction(store, opp.id, "dismiss", { reason: r }, {
          onSuccess: () => {
            const hadDismiss = uiState.expDismissId != null;
            uiState.expDismissId = null;
            if (hadDismiss) rerenderView();
          },
        });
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
    on(saveMeta, "click", async (ev) => {
      const liveDet = ev?.currentTarget?.closest?.(".sh-opp-detail") || null;
      const liveInputs = liveDet?.querySelectorAll?.("input") || [];
      const liveWh = liveInputs[0] || whIn;
      const liveNote = liveInputs[1] || noteIn;
      const liveErr = liveDet?.querySelector?.(".sh-inline-error") || errEl;
      if (liveWh.validity?.badInput) {
        liveErr.textContent = "自定周工时须为 0 至 20 之间的数字";
        liveErr.style.display = "";
        store._notify("自定周工时须为 0 至 20 之间的数字");
        return;
      }
      const rawWh = liveWh.value.trim();
      let customHours = null;
      if (rawWh !== "") {
        const num = Number(rawWh);
        if (!Number.isFinite(num) || num < 0 || num > 20) {
          liveErr.textContent = "自定周工时须在 0 至 20 小时之间";
          liveErr.style.display = "";
          store._notify("自定周工时须在 0 至 20 小时之间");
          return;
        }
        customHours = round1(num);
      }
      await runOpportunityAction(
        store,
        opp.id,
        "update-meta",
        {
          note: liveNote.value.trim(),
          custom_weekly_hours: customHours,
        },
        {
          onSuccess: () => {
            liveErr.style.display = "none";
          },
          onFailure: ({ failMessage }) => {
            liveErr.textContent = failMessage;
            liveErr.style.display = "";
          },
        }
      );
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
