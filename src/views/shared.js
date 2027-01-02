import { on as _on, setKey as _setKey } from "../domPatch.js";

export const on = _on;
export const setKey = _setKey;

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
  if (html) {
    const str = typeof html === "string" ? html : String(html);
    if (str.indexOf("<") === -1 && str.indexOf("&") === -1) {
      node.textContent = str;
    } else {
      node.innerHTML = str;
    }
  }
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

export function isNonNegFiniteHours(v) {
  return typeof v === "number" && Number.isFinite(v) && v >= 0;
}

export function formatOppWeeklyHours(opp, { fallback = "工时待核" } = {}) {
  const custom = opp?.user?.custom_weekly_hours;
  if (isNonNegFiniteHours(custom)) {
    return `${custom}h/周（自定）`;
  }
  const wh = opp?.weekly_hours;
  if (Array.isArray(wh)) {
    const firstValid = isNonNegFiniteHours(wh[0]);
    const secondValid = isNonNegFiniteHours(wh[1]);
    if (firstValid && secondValid) {
      return wh[0] === wh[1] ? `${wh[0]}h/周` : `${wh[0]}—${wh[1]}h/周`;
    }
    if (firstValid) return `${wh[0]}h/周`;
    if (secondValid) return `${wh[1]}h/周`;
  } else if (isNonNegFiniteHours(wh)) {
    return `${wh}h/周`;
  }
  return fallback;
}

const OPP_DATA_PATH = "日报/data/opportunities.json";

export async function runOpportunityAction(store, oppId, action, extra = {}, opts = {}) {
  let ok = false;
  let threw = false;
  let errorMsg = "";
  try {
    ok = Boolean(await store.actOnOpportunity(oppId, action, extra));
  } catch (e) {
    ok = false;
    threw = true;
    errorMsg = e?.message || String(e);
  }

  if (ok) {
    opts.onSuccess?.();
    return true;
  }

  const alreadyNotified = !threw && Boolean(store?.state?.readFailedPaths?.[OPP_DATA_PATH]);
  const failMessage =
    opts.failMessage || (threw && errorMsg ? `操作保存失败：${errorMsg}` : "操作保存失败，请重试");
  if (!alreadyNotified) {
    store?._notify?.(failMessage, 4500);
  }
  opts.onFailure?.({ threw, errorMsg, alreadyNotified, failMessage });
  return false;
}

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

export function formatClock(totalSec) {
  const s = Math.max(0, Math.floor(totalSec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(r).padStart(2, "0")}`;
}

export function unloadQuizComponent(uiState) {
  if (uiState && uiState._quizRenderChild) {
    try {
      uiState._quizRenderChild.unload();
    } catch (_) {
      // ignore
    }
    uiState._quizRenderChild = null;
  }
}
