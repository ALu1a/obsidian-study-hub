// 视图 5：画像控制室（Profile Studio）
// 实时调节筛选边界（周工时/费用/屏蔽词/加权词/技能里程碑/下期指令）+ 数据驱动画像演进提案 + 实时 6 态/去除原因聚合统计

import { Notice } from "obsidian";
import { ICONS } from "../icons.js";
import { el, on, setKey, escapeHtml, isNarrow, OPP_STATUS_TABS } from "./shared.js";

const PREF_FILE_PATH = "日报/data/preferences.json";
const PROPOSAL_IN_FLIGHT = new WeakMap();
const TAG_IN_FLIGHT = new WeakMap();

function getStoreKeySet(map, store) {
  let set = map.get(store);
  if (!set) {
    set = new Set();
    map.set(store, set);
  }
  return set;
}

const PRESET_MILESTONES = [
  "Python 基础语法入门",
  "C 语言基础入门",
  "数据结构与算法基础",
  "专业核心课基础起步",
  "数据分析与可视化基础",
  "仿真 / 建模工具入门",
  "嵌入式 / 工程实践入门",
  "独立完成一次交叉竞赛交付",
];

async function runPrefWrite(store, fn, { okNotice = "", failNotice = "" } = {}) {
  let ok = false;
  let threw = false;
  try {
    ok = Boolean(await fn());
  } catch (_) {
    ok = false;
    threw = true;
  }
  if (ok) {
    if (okNotice) new Notice(okNotice);
    return true;
  }
  const readFailed = Boolean(store?.state?.readFailedPaths?.[PREF_FILE_PATH]);
  if (threw || !readFailed) {
    new Notice(failNotice || "保存失败，请检查配置文件", 4500);
  }
  return false;
}

export function renderProfileStudio(container, store, uiState) {
  const { state } = store;
  const prefs = state.preferences || {};
  const snap = state.profileSnapshot;
  const ins = state.insights;
  const opps = state.opportunities || [];
  const mobile = isNarrow(uiState);

  const root = setKey(el("div", "sh-view sh-profile"), "view-profile");

  // 出版物双栏设置页：左 180px 锚点目录 + 右 680px 单列最佳表单宽
  const layout = el("div", "sh-profile-layout");
  const toc = el("nav", "sh-profile-toc");
  if (typeof toc.setAttribute === "function") {
    toc.setAttribute("aria-label", "画像设置目录");
  }
  const contentCol = el("div", "sh-profile-content");

  const sectionEls = [];
  const registerSection = (id, label, secEl) => {
    secEl.id = id;
    setKey(secEl, id);
    sectionEls.push({ id, label, el: secEl });
    contentCol.appendChild(secEl);
  };

  // 1. 当前主画像摘要卡片（只读镜像）
  const sum = snap?.summary || {
    identity: "未配置（请在 日报/data/profile-snapshot.json 中维护）",
    target: prefs.kaoyan_focus || "未配置核心目标方向",
    base_level: "未配置当前能力基线",
    english_rule: "未配置语言与沟通边界",
    excluded_scope: "未配置硬排除范围",
  };
  const snapCard = el("section", "sh-card");
  snapCard.innerHTML = `
    <div class="sh-card-head">
      <div class="sh-card-title">${ICONS.sliders(15)}<span>战略画像基线</span></div>
      <span class="sh-muted-tag">主画像更新：${escapeHtml(snap?.profile_updated || "未同步")}</span>
    </div>
    <div class="sh-kv-grid">
      <div><strong>身份</strong>：${escapeHtml(sum.identity)}</div>
      <div><strong>核心目标</strong>：${escapeHtml(sum.target)}</div>
      <div><strong>能力起点</strong>：${escapeHtml(sum.base_level)}</div>
      <div><strong>语言红线</strong>：${escapeHtml(sum.english_rule)}</div>
      <div class="sh-kv-wide"><strong>硬排除范围</strong>：${escapeHtml(sum.excluded_scope)}</div>
    </div>
  `;
  registerSection("sh-prof-baseline", "战略画像", snapCard);

  // 2. 数据驱动的画像演进提案（来自 insights.json）
  const approvedIds = new Set((prefs.approved_profile_patches || []).map(p => p.id));
  const dismissedIds = new Set(prefs.dismissed_proposals || []);
  const pendingProps = (ins?.proposals || []).filter(p => !approvedIds.has(p.id) && !dismissedIds.has(p.id));
  const unappliedPatches = (prefs.approved_profile_patches || []).filter(p => !p.applied_at);

  const propCard = el("section", "sh-card");
  const propHead = el("div", "sh-card-head");
  propHead.appendChild(el("div", "sh-card-title", "画像演进提案（基于你的采纳与去除反馈自动生成）"));
  const propRight = el("div", "sh-badge-row");
  if (ins?.updated_at) {
    propRight.appendChild(el("span", "sh-muted-tag", `洞察更新：${escapeHtml(ins.updated_at)}`));
  }
  propRight.appendChild(el("span", `sh-pill sh-pill-${pendingProps.length ? "accent" : "pine"}`, `${pendingProps.length} 条待决`));
  propHead.appendChild(propRight);
  propCard.appendChild(propHead);

  if (!pendingProps.length) {
    propCard.appendChild(el("div", "sh-empty", "当前暂无待决提案。在总指挥台或机会库多做几次采纳/去除反馈后，系统会自动提炼规律并呈报于此。"));
  } else {
    const propInFlight = getStoreKeySet(PROPOSAL_IN_FLIGHT, store);
    for (const p of pendingProps) {
      const item = setKey(el("div", "sh-proposal"), `prop-${p.id}`);
      item.innerHTML = `
        <div class="sh-item-title">${escapeHtml(p.title)}</div>
        <div class="sh-opp-desc">${escapeHtml(p.content)}</div>
        <div class="sh-item-meta">依据：${escapeHtml(p.rationale || "")}</div>
      `;
      const btns = el("div", "sh-btn-row");
      const okBtn = el("button", "sh-btn sh-btn-primary sh-btn-sm", `${ICONS.check(13)}<span>批准（下次日报写入主画像）</span>`);
      okBtn.type = "button";
      const noBtn = el("button", "sh-btn sh-btn-ghost sh-btn-sm", "忽略此提案");
      noBtn.type = "button";
      const isBusy = propInFlight.has(p.id);
      okBtn.disabled = isBusy;
      noBtn.disabled = isBusy;
      const setPropBusy = (card, busy) => {
        if (busy) propInFlight.add(p.id);
        else propInFlight.delete(p.id);
        const buttons = typeof card.querySelectorAll === "function" ? card.querySelectorAll("button") : [];
        if (buttons.length) {
          for (const b of buttons) b.disabled = busy;
        } else {
          okBtn.disabled = busy;
          noBtn.disabled = busy;
        }
      };
      on(okBtn, "click", async function (ev) {
        if (propInFlight.has(p.id)) return;
        const card = (ev?.currentTarget || this)?.closest?.(".sh-proposal") || item;
        setPropBusy(card, true);
        try {
          await runPrefWrite(
            store,
            () => store.approveProposal(p),
            {
              okNotice: "已批准提案，将于下次日报运行写入主画像",
              failNotice: "批准提案失败，请检查配置文件",
            }
          );
        } finally {
          setPropBusy(card, false);
        }
      });
      on(noBtn, "click", async function (ev) {
        if (propInFlight.has(p.id)) return;
        const card = (ev?.currentTarget || this)?.closest?.(".sh-proposal") || item;
        setPropBusy(card, true);
        try {
          await runPrefWrite(
            store,
            () => store.dismissProposal(p.id),
            { failNotice: "忽略提案失败，请检查配置文件" }
          );
        } finally {
          setPropBusy(card, false);
        }
      });
      btns.appendChild(okBtn);
      btns.appendChild(noBtn);
      item.appendChild(btns);
      propCard.appendChild(item);
    }
  }
  if (unappliedPatches.length) {
    propCard.appendChild(
      el(
        "div",
        "sh-muted-tag sh-mt-sm",
        `已批准待同步至 01-用户画像与机会筛选.md 的补丁：${unappliedPatches.length} 条（下一次运行日报 prepare 或 sync-profile 时写入主画像）。`
      )
    );
  }
  registerSection("sh-prof-proposals", `演进提案${pendingProps.length ? ` (${pendingProps.length})` : ""}`, propCard);

  // 3. 实时策略控制台（移动端折叠为可展开面板且持久化状态，避免误触）
  const ctrlWrap = mobile ? el("details", "sh-card sh-details") : el("section", "sh-card");
  if (mobile) {
    if (uiState.profileCtrlOpen) ctrlWrap.open = true;
    ctrlWrap.addEventListener("toggle", () => {
      uiState.profileCtrlOpen = ctrlWrap.open;
    });
    ctrlWrap.appendChild(el("summary", "sh-details-sum", "展开调整筛选边界（周工时 / 屏蔽词 / 技能打卡 / 下期指令）"));
  } else {
    ctrlWrap.appendChild(el("div", "sh-card-head", `<div class="sh-card-title">实时筛选边界调控（修改即时写入 preferences.json，下次日报生效）</div>`));
  }

  const ctrlBody = el("div", "sh-ctrl-body");

  // 预算与工时上限
  const numGrid = el("div", "sh-form-grid");
  const whField = el("label", "sh-field");
  whField.innerHTML = `<span>每周总工时硬上限（1–20 小时）</span>`;
  const whInput = document.createElement("input");
  whInput.type = "number";
  whInput.step = "0.5";
  whInput.min = "1";
  whInput.max = "20";
  whInput.className = "sh-input";
  whInput.value = String(prefs.weekly_hours_cap ?? 6);
  whField.appendChild(whInput);

  const costField = el("label", "sh-field");
  costField.innerHTML = `<span>单次机会新增费用上限（0–10000 元）</span>`;
  const costInput = document.createElement("input");
  costInput.type = "number";
  costInput.step = "50";
  costInput.min = "0";
  costInput.max = "10000";
  costInput.className = "sh-input";
  costInput.value = String(prefs.max_cost_cny ?? 1000);
  costField.appendChild(costInput);

  const noteField = el("label", "sh-field sh-field-wide");
  noteField.innerHTML = `<span>下期日报临时指令（Scout 探查时直接读取）</span>`;
  const noteInput = document.createElement("input");
  noteInput.type = "text";
  noteInput.className = "sh-input";
  noteInput.placeholder = "如：期末周先别推高耗时竞赛，只看零成本算力资助或微项目";
  noteInput.value = prefs.next_run_note || "";
  noteField.appendChild(noteInput);

  numGrid.appendChild(whField);
  numGrid.appendChild(costField);
  numGrid.appendChild(noteField);
  ctrlBody.appendChild(numGrid);

  const saveBaseBtn = el("button", "sh-btn sh-btn-primary sh-btn-sm sh-mt-sm", "保存预算与临时指令");
  saveBaseBtn.type = "button";
  let baseInFlight = false;
  saveBaseBtn.addEventListener("click", async () => {
    if (baseInFlight) return;
    const whRaw = whInput.value.trim();
    const costRaw = costInput.value.trim();
    const whVal = whRaw === "" ? NaN : Number(whRaw);
    const costVal = costRaw === "" ? NaN : Number(costRaw);

    if (!Number.isFinite(whVal) || whVal < 1 || whVal > 20) {
      new Notice("每周总工时上限须在 1 至 20 小时之间");
      return;
    }
    if (!Number.isFinite(costVal) || costVal < 0 || costVal > 10000) {
      new Notice("单次机会新增费用上限须在 0 至 10000 元之间");
      return;
    }

    baseInFlight = true;
    saveBaseBtn.disabled = true;
    try {
      await runPrefWrite(
        store,
        () => store.savePreferences({
          weekly_hours_cap: whVal,
          max_cost_cny: costVal,
          next_run_note: noteInput.value.trim(),
        }),
        {
          okNotice: "已保存预算与下期临时指令（下次日报生效）",
          failNotice: "保存预算与临时指令失败，请检查配置文件",
        }
      );
    } finally {
      baseInFlight = false;
      saveBaseBtn.disabled = false;
    }
  });
  ctrlBody.appendChild(saveBaseBtn);

  // 屏蔽词标签云
  ctrlBody.appendChild(renderTagEditor(
    "显式屏蔽词（命中即硬拦截，如：线下、需组队、长周期）",
    store,
    "blocked_keywords",
    "cinnabar",
    "输入新屏蔽词回车或点击添加…",
    "保存屏蔽词失败，请检查配置文件"
  ));

  // 加权方向标签云
  ctrlBody.appendChild(renderTagEditor(
    "偏好加权标签（Scout 优先倾斜）",
    store,
    "boost_tags",
    "pine",
    "输入加权偏好，如：纯线上、单人可报…",
    "保存加权标签失败，请检查配置文件"
  ));

  // 技能成长里程碑打卡
  const msBox = el("div", "sh-tag-block");
  msBox.appendChild(el("div", "sh-field-label", "技能成长里程碑（仅勾选你真实掌握的项，不再误判零基础）"));
  const msWrap = el("div", "sh-badge-row");
  const curMs = new Set(prefs.skill_milestones || []);
  const msButtons = [];
  let milestoneInFlight = false;
  const setMsBusy = (busy) => {
    milestoneInFlight = busy;
    for (const btn of msButtons) btn.disabled = busy;
  };
  for (const m of PRESET_MILESTONES) {
    const active = curMs.has(m);
    const b = el("button", `sh-chip-btn ${active ? "is-active" : ""}`, `${active ? "✓ " : ""}${escapeHtml(m)}`);
    b.type = "button";
    b.addEventListener("click", async () => {
      if (milestoneInFlight) return;
      const latest = Array.isArray(store.state.preferences?.skill_milestones)
        ? store.state.preferences.skill_milestones
        : [];
      const next = new Set(latest);
      if (next.has(m)) next.delete(m);
      else next.add(m);
      setMsBusy(true);
      try {
        await runPrefWrite(
          store,
          () => store.savePreferences({ skill_milestones: Array.from(next) }),
          { failNotice: "保存技能里程碑失败，请检查配置文件" }
        );
      } finally {
        setMsBusy(false);
      }
    });
    msButtons.push(b);
    msWrap.appendChild(b);
  }
  msBox.appendChild(msWrap);
  ctrlBody.appendChild(msBox);

  ctrlWrap.appendChild(ctrlBody);
  registerSection("sh-prof-strategy", "预算与偏好", ctrlWrap);

  // 4. 行为洞察（实时聚合 opportunities 6 态与去除原因）与演进日志
  const statusCounts = Object.fromEntries(OPP_STATUS_TABS.map(([k]) => [k, 0]));
  const reasonMap = new Map();
  for (const o of opps) {
    if (statusCounts[o.status] != null) statusCounts[o.status]++;
    if (o.status === "dismissed" && o.user?.dismiss_reason) {
      const r = String(o.user.dismiss_reason);
      reasonMap.set(r, (reasonMap.get(r) || 0) + 1);
    }
  }
  const liveDismissReasons = Array.from(reasonMap.entries())
    .map(([reason, count]) => ({ reason, count }))
    .sort((a, b) => b.count - a.count);

  const logCard = el("section", "sh-card");
  const logHead = el("div", "sh-card-head");
  logHead.appendChild(el("div", "sh-card-title", "反馈统计与画像演进日志"));
  if (ins?.updated_at) {
    logHead.appendChild(el("span", "sh-muted-tag", `洞察生成：${escapeHtml(ins.updated_at)}`));
  }
  logCard.appendChild(logHead);

  const statusSummary = OPP_STATUS_TABS.map(([k, lbl]) => `${lbl} ${statusCounts[k]}`).join(" · ");
  logCard.appendChild(
    el("div", "sh-opp-desc", `<strong>实时机会库分布（共 ${opps.length} 项）：</strong>${escapeHtml(statusSummary)}`)
  );

  if (liveDismissReasons.length) {
    logCard.appendChild(
      el(
        "div",
        "sh-opp-desc",
        `<strong>高频去除原因（实时聚合）：</strong>${liveDismissReasons.map(x => `${escapeHtml(x.reason)} (${x.count})`).join(" · ")}`
      )
    );
  } else if (ins?.top_dismiss_reasons?.length) {
    logCard.appendChild(
      el(
        "div",
        "sh-opp-desc",
        `<strong>高频去除原因：</strong>${ins.top_dismiss_reasons.map(x => `${escapeHtml(x.reason)} (${x.count})`).join(" · ")}`
      )
    );
  }

  if (snap?.evolution_log?.length) {
    for (const ln of snap.evolution_log.slice(-6).reverse()) {
      logCard.appendChild(el("div", "sh-item-meta", `• ${escapeHtml(ln)}`));
    }
  }
  registerSection("sh-prof-stats", "反馈与日志", logCard);

  for (const s of sectionEls) {
    const navBtn = el("button", "sh-toc-item", escapeHtml(s.label));
    navBtn.type = "button";
    on(navBtn, "click", function (ev) {
      const target =
        (ev?.currentTarget || this)?.closest?.(".sh-profile-layout")?.querySelector?.(`#${s.id}`) ||
        document.getElementById?.(s.id) ||
        s.el;
      if (typeof target?.scrollIntoView === "function") {
        target.scrollIntoView({ behavior: "smooth", block: "start" });
      }
    });
    toc.appendChild(navBtn);
  }

  layout.appendChild(toc);
  layout.appendChild(contentCol);
  root.appendChild(layout);

  container.appendChild(root);
}

function renderTagEditor(title, store, prefKey, tone, placeholder, failNotice) {
  const getTags = () => (Array.isArray(store.state.preferences?.[prefKey]) ? store.state.preferences[prefKey] : []);
  const tags = getTags();
  const tagInFlight = getStoreKeySet(TAG_IN_FLIGHT, store);
  const isBusy = tagInFlight.has(prefKey);

  const block = setKey(el("div", "sh-tag-block"), `tag-block-${prefKey}`);
  block.appendChild(el("div", "sh-field-label", escapeHtml(title)));
  const row = el("div", "sh-badge-row");

  const getLiveTagBlock = (ev, self) =>
    (ev?.currentTarget || self)?.closest?.(".sh-tag-block") || block;

  const setTagBlockBusy = (liveBlock, busy) => {
    if (busy) tagInFlight.add(prefKey);
    else tagInFlight.delete(prefKey);
    const liveInp = liveBlock.querySelector("input");
    const liveAddBtn = liveBlock.querySelector(".sh-meta-edit")?.querySelector("button");
    const liveDelBtns = liveBlock.querySelectorAll(".sh-x-btn");
    if (liveInp) liveInp.disabled = busy;
    if (liveAddBtn) liveAddBtn.disabled = busy;
    for (const db of liveDelBtns) db.disabled = busy;
  };

  for (const t of tags) {
    const pill = setKey(
      el("span", `sh-pill sh-pill-${tone} sh-pill-rem`, `${escapeHtml(t)} <button type="button" class="sh-x-btn" aria-label="删除">×</button>`),
      `tag-${prefKey}-${t}`
    );
    const delBtn = pill.querySelector("button");
    delBtn.disabled = isBusy;
    on(delBtn, "click", async function (ev) {
      if (tagInFlight.has(prefKey)) return;
      const liveBlock = getLiveTagBlock(ev, this);
      const latest = getTags();
      const nextTags = latest.filter(x => x !== t);
      setTagBlockBusy(liveBlock, true);
      try {
        await runPrefWrite(
          store,
          () => store.savePreferences({ [prefKey]: nextTags }),
          { failNotice }
        );
      } finally {
        setTagBlockBusy(liveBlock, false);
      }
    });
    row.appendChild(pill);
  }
  if (!tags.length) row.appendChild(el("span", "sh-muted-tag", "暂无"));
  block.appendChild(row);

  const addRow = el("div", "sh-meta-edit sh-mt-xs");
  const inp = document.createElement("input");
  inp.type = "text";
  inp.className = "sh-input sh-flex-1";
  inp.placeholder = placeholder;
  inp.disabled = isBusy;
  const btn = el("button", "sh-btn sh-btn-ghost sh-btn-sm", "添加");
  btn.type = "button";
  btn.disabled = isBusy;
  const addFn = async (ev, self) => {
    if (tagInFlight.has(prefKey)) return;
    const liveBlock = getLiveTagBlock(ev, self);
    const liveInp = liveBlock.querySelector("input");
    const v = (liveInp?.value || "").trim();
    const latest = getTags();
    if (!v || latest.includes(v)) return;
    setTagBlockBusy(liveBlock, true);
    try {
      const ok = await runPrefWrite(
        store,
        () => store.savePreferences({ [prefKey]: [...latest, v] }),
        { failNotice }
      );
      if (ok) {
        const afterInp = liveBlock.querySelector("input") || liveInp;
        if (afterInp) afterInp.value = "";
      }
    } finally {
      setTagBlockBusy(liveBlock, false);
    }
  };
  on(inp, "keydown", function (e) {
    if (e.isComposing || e.keyCode === 229) return;
    if (e.key === "Enter") {
      e.preventDefault();
      return addFn(e, this);
    }
  });
  on(btn, "click", function (ev) {
    return addFn(ev, this);
  });
  addRow.appendChild(inp);
  addRow.appendChild(btn);
  block.appendChild(addRow);
  return block;
}
