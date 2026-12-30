// 视图层共享工具：DOM 构造、转义、窄屏判定、周工时预算与牌组筛选
// 只放无状态纯函数与常量；顶层不访问 window/document，便于在 Node 中直接导入做单测

export const OPP_STATUS_TABS = [
  ["inbox", "待分诊"],
  ["active", "进行中"],
  ["saved", "收藏"],
  ["completed", "已完成"],
  ["dismissed", "已屏蔽"],
  ["expired", "已过期"],
];

export function el(tag, cls = "", html = "") {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (html) node.innerHTML = html;
  return node;
}

export function escapeHtml(s) {
  return String(s || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function isNarrow(uiState) {
  const w = uiState?.shellWidth || window.innerWidth;
  return document.body.classList.contains("is-phone") || w <= 768;
}

export function alertSvg(size = 14) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>`;
}

export function round1(n) {
  return Math.round(n * 10) / 10;
}

export function getOppDefaultWeeklyHoursUpper(opp) {
  if (Array.isArray(opp?.weekly_hours)) {
    const hi = typeof opp.weekly_hours[1] === "number" ? opp.weekly_hours[1] : opp.weekly_hours[0];
    if (typeof hi === "number" && Number.isFinite(hi) && hi >= 0) return hi;
  } else if (typeof opp?.weekly_hours === "number" && Number.isFinite(opp.weekly_hours) && opp.weekly_hours >= 0) {
    return opp.weekly_hours;
  }
  return 0;
}

export function getOppEffectiveWeeklyHours(opp) {
  const custom = opp?.user?.custom_weekly_hours;
  if (typeof custom === "number" && Number.isFinite(custom) && custom >= 0) {
    return custom;
  }
  return getOppDefaultWeeklyHoursUpper(opp);
}

// overCapText 只在 !isAdopt 且已超上限时用于生成提示句，两个视图的提示文案不同，由调用方传入
export function getBudgetWarningText({ usedHours, capHours, oppHours = 0, isAdopt = false, overCapText }) {
  const used = round1(usedHours);
  const cap = round1(capHours);
  const add = round1(oppHours);
  const projected = round1(used + add);
  const overNow = round1(used - cap);
  const overProj = round1(projected - cap);
  const remain = Math.max(0, round1(cap - used));

  if (!isAdopt) {
    if (used > cap) {
      return overCapText({ overNow, used, cap });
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

export function matchFilter(q, filter, progressMap) {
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

export function getCourseDeckCount(store, course, filter) {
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
