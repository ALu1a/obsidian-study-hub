// Study Hub 纯函数核心模块（零 DOM/Node/Obsidian 依赖，同时供插件与 node --test 单测使用）

// ============================================================================
// 1. 日期工具（统一本地 YYYY-MM-DD）
// ============================================================================

export function formatYMD(dt) {
  const y = dt.getFullYear();
  const m = String(dt.getMonth() + 1).padStart(2, "0");
  const d = String(dt.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function localIsoNow(now = new Date()) {
  const h = String(now.getHours()).padStart(2, "0");
  const mi = String(now.getMinutes()).padStart(2, "0");
  const s = String(now.getSeconds()).padStart(2, "0");
  const offsetMin = -now.getTimezoneOffset();
  const sign = offsetMin >= 0 ? "+" : "-";
  const absMin = Math.abs(offsetMin);
  const oh = String(Math.floor(absMin / 60)).padStart(2, "0");
  const om = String(absMin % 60).padStart(2, "0");
  return `${formatYMD(now)}T${h}:${mi}:${s}${sign}${oh}:${om}`;
}

export function getMockElapsedSec(mt, nowMs = Date.now()) {
  if (!mt || !mt.active) return 0;
  const paused = Math.max(0, Number(mt.pausedElapsed) || 0);
  if (mt.running) {
    const startedAt = typeof mt.startedAt === "number" ? mt.startedAt : nowMs;
    return Math.max(0, paused + Math.floor((nowMs - startedAt) / 1000));
  }
  return paused;
}

export function isSafeExternalUrl(url) {
  return /^https?:\/\//i.test(String(url || "").trim());
}

export const DISMISS_REASONS = [
  "耗时太长/挤占主线",
  "需组队或缺导师",
  "硬件/费用不划算",
  "与目标方向无关",
  "口语/门槛过高",
  "暂时没兴趣",
];

export function matchHomeworkCourse(hwCourse, { courseKey, displayName } = {}) {
  const norm = s => String(s || "").trim();
  const hw = norm(hwCourse);
  if (!hw) return false;
  const key = norm(courseKey);
  const disp = norm(displayName);
  return Boolean((key && hw === key) || (disp && hw === disp));
}

function makeValidLocalDate(y, mo, d) {
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  const dt = new Date(y, mo - 1, d);
  return dt.getFullYear() === y && dt.getMonth() === mo - 1 && dt.getDate() === d ? dt : null;
}

function isValidYmdDate(str) {
  if (typeof str !== "string") return false;
  const m = str.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return false;
  return Boolean(makeValidLocalDate(Number(m[1]), Number(m[2]), Number(m[3])));
}

export function isOppDeadlineExpired(opp, today = todayYMD()) {
  if (!opp || (opp.status !== "inbox" && opp.status !== "saved")) return false;
  const dls = Array.isArray(opp.deadlines) ? opp.deadlines : [];
  const validDls = dls.filter(dl => dl && isValidYmdDate(dl.date));
  if (validDls.length > 0) {
    if (validDls.some(dl => dl.required !== false && dl.date < today)) return true;
    if (validDls.every(dl => dl.date < today)) return true;
    return false;
  }
  return isValidYmdDate(opp.next_deadline) && opp.next_deadline < today;
}

export function todayYMD(now = new Date()) {
  return formatYMD(now);
}

export function parseYMD(ymd) {
  if (!ymd || typeof ymd !== "string") return null;
  const m = ymd.match(/(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return null;
  return makeValidLocalDate(Number(m[1]), Number(m[2]), Number(m[3]));
}

export function diffDays(targetYMD, baseYMD = todayYMD()) {
  const a = parseYMD(targetYMD);
  const b = parseYMD(baseYMD);
  if (!a || !b) return null;
  return Math.round((a.getTime() - b.getTime()) / 86400000);
}

export function normalizeDateStr(val) {
  if (!val) return null;
  if (val instanceof Date) {
    if (Number.isNaN(val.getTime())) return null;
    if (
      val.getUTCHours() === 0 &&
      val.getUTCMinutes() === 0 &&
      val.getUTCSeconds() === 0 &&
      val.getUTCMilliseconds() === 0
    ) {
      const y = val.getUTCFullYear();
      const mo = String(val.getUTCMonth() + 1).padStart(2, "0");
      const d = String(val.getUTCDate()).padStart(2, "0");
      return `${y}-${mo}-${d}`;
    }
    return formatYMD(val);
  }
  if (typeof val === "object" && typeof val.toFormat === "function") {
    if (val.isValid === false) return null;
    const formatted = val.toFormat("yyyy-MM-dd");
    return typeof formatted === "string" && isValidYmdDate(formatted) ? formatted : null;
  }
  if (typeof val === "object" && typeof val.format === "function") {
    if (typeof val.isValid === "function" && !val.isValid()) return null;
    const formatted = val.format("YYYY-MM-DD");
    return typeof formatted === "string" && isValidYmdDate(formatted) ? formatted : null;
  }
  const m = String(val).match(/(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
  if (!m) return null;
  const formatted = `${m[1]}-${String(m[2]).padStart(2, "0")}-${String(m[3]).padStart(2, "0")}`;
  return isValidYmdDate(formatted) ? formatted : null;
}

export function isExamFinished(examDate, examTime = "", now = new Date()) {
  if (!examDate) return false;
  const today = formatYMD(now);
  if (examDate < today) return true;
  if (examDate > today) return false;
  // Same day: parse end time from e.g. "14:00–16:00" or "14:00-16:00"
  const m = String(examTime || "").match(/[–—-]\s*(\d{1,2}):(\d{2})/);
  if (!m) return false;
  const endMins = Number(m[1]) * 60 + Number(m[2]);
  const nowMins = now.getHours() * 60 + now.getMinutes();
  return nowMins >= endMins;
}

// ============================================================================
// 2. 题库与模拟卷确定性解析器
// ============================================================================

function detectPriority(text) {
  if (/🔥|必考|★★★/.test(text)) return "must";
  if (/⭐|高频|口述重点|★★/.test(text)) return "high";
  return "normal";
}

function normalizeSectionType(heading) {
  const h = (heading || "").replace(/^#+\s*/, "").trim();
  if (/名词解释|名解/.test(h)) return "名词解释";
  if (/单选|选择/.test(h)) return "选择题";
  if (/判断/.test(h)) return "判断题";
  if (/填空/.test(h)) return "填空题";
  if (/简答/.test(h)) return "简答题";
  if (/计算/.test(h)) return "计算题";
  if (/论述/.test(h)) return "论述题";
  return h.replace(/[（(][^()（）]*[)）]/g, "").replace(/^[一二三四五六七八九十]+[、.]\s*/, "").trim() || "综合";
}

function simpleHash(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36);
}

// 匹配三种真实题头写法：
// A) **1. 🔥 必考 `[口述]`** 森林演替...
// B) ### 1. 🔥 必考｜水泵的扬程 ...  /  ### F1. `[口述必考 · ★★★]` ...
// C) #### 1. 🔥 必考｜2026 年 11 月...
const Q_HEAD_BOLD = /^\*\*([A-Za-z]?\d+)\.\s*(.+?)\*\*\s*(.*)$/;
const Q_HEAD_MD = /^(#{3,4})\s+([A-Za-z]?\d+)\.\s*(.+)$/;
const CALLOUT_START = /^>\s*\[!success\][-+]?\s*/i;

export function parseQuestionBank(markdown, courseName = "") {
  const lines = String(markdown || "").replace(/\r\n/g, "\n").split("\n");
  const questions = [];
  let currentSection = "综合";
  let current = null;
  let inAnswer = false;

  const flush = () => {
    if (!current) return;
    const stem = current.stemLines.join("\n").trim();
    const answer = current.answerLines.join("\n").trim();
    if (stem && answer) {
      const id = `${courseName}::${current.section}::${current.number}::${simpleHash(stem.slice(0, 60))}`;
      questions.push({
        id,
        course: courseName,
        section: current.section,
        number: current.number,
        priority: current.priority,
        tags: current.tags,
        stem,
        answer,
      });
    }
    current = null;
    inAnswer = false;
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];

    // Top-level question type section heading (## 一、名词解释...)
    if (/^##\s+/.test(line)) {
      flush();
      const title = line.replace(/^##\s+/, "").trim();
      if (!/刷题进度|目录|说明/.test(title)) {
        currentSection = normalizeSectionType(title);
      }
      continue;
    }

    // Check bold-style question header
    const bm = line.match(Q_HEAD_BOLD);
    if (bm) {
      flush();
      const num = bm[1];
      const meta = bm[2].trim();
      const rest = (bm[3] || "").trim();
      const tags = [...meta.matchAll(/`\[([^\]]+)\]`/g)].map(m => m[1]);
      const cleanMeta = meta.replace(/`\[[^\]]+\]`/g, "").replace(/🔥\s*必考|⭐\s*高频/g, "").trim();
      const firstLine = rest ? (cleanMeta ? `${cleanMeta} ${rest}` : rest) : cleanMeta;
      current = {
        section: currentSection,
        number: num,
        priority: detectPriority(meta + " " + rest),
        tags,
        stemLines: [firstLine],
        answerLines: [],
      };
      continue;
    }

    // Check ### / #### heading-style question header
    const hm = line.match(Q_HEAD_MD);
    if (hm) {
      flush();
      const num = hm[2];
      const body = hm[3].trim();
      const tags = [...body.matchAll(/`\[([^\]]+)\]`/g)].map(m => m[1]);
      const cleanTitle = body
        .replace(/`\[[^\]]+\]`/g, "")
        .replace(/^(?:🔥\s*必考|⭐\s*高频)\s*[｜|]?\s*/, "")
        .trim();
      current = {
        section: currentSection,
        number: num,
        priority: detectPriority(body),
        tags,
        stemLines: cleanTitle ? [cleanTitle] : [],
        answerLines: [],
      };
      continue;
    }

    // Section sub-heading like "### A. 置顶必考..." (non-question heading)
    if (/^###\s+/.test(line)) {
      flush();
      continue;
    }

    if (!current) continue;

    if (CALLOUT_START.test(line)) {
      inAnswer = true;
      continue;
    }

    if (inAnswer) {
      if (line.startsWith(">")) {
        current.answerLines.push(line.replace(/^>\s?/, ""));
      } else {
        flush();
      }
    } else {
      if (/^---+$/.test(line.trim())) {
        flush();
      } else if (line.trim() !== "" || current.stemLines.length > 0) {
        current.stemLines.push(line);
      }
    }
  }
  flush();

  return questions;
}

export function parseMockExamMeta(markdown) {
  const txt = String(markdown || "");
  const timeMatch = txt.match(/(\d{2,3})\s*分钟/);
  const scoreMatch = txt.match(/\*\*(\d{2,3})\s*分(?!钟)\*\*|满分[^0-9\n]{0,10}(\d{2,3})\s*分(?!钟)/);
  const sections = [...txt.matchAll(/^##\s+(.+)$/gm)].map(m => m[1].trim());
  return {
    durationMinutes: timeMatch ? Number(timeMatch[1]) : 120,
    fullScore: scoreMatch ? Number(scoreMatch[1] || scoreMatch[2]) : 100,
    sections,
  };
}

// ============================================================================
// 3. 作业索引（作业/00-作业索引.md）解析与双向写回纯函数
// ============================================================================

function extractDeliveryBadges(note) {
  const badges = [];
  const text = String(note || "");
  if (text.includes("手绘")) badges.push({ label: "含手绘", tone: "indigo" });
  if (text.includes("待手写") || text.includes("手写提交")) badges.push({ label: "待手写", tone: "ochre" });
  if (text.includes("定装")) badges.push({ label: "定装", tone: "muted" });
  if (text.includes("待补数据") || text.includes("实验未完成")) badges.push({ label: "待补数据", tone: "cinnabar" });
  if (text.includes("考前交") || text.includes("考场收")) badges.push({ label: "考前交", tone: "accent" });
  if (/SVG/i.test(text)) badges.push({ label: "含SVG", tone: "indigo" });
  return badges;
}

export function detectEolAndBom(text) {
  const str = String(text || "");
  const bom = str.startsWith("\uFEFF");
  if (!str.includes("\r\n")) return { bom, eol: "\n" };
  const crlfCount = (str.match(/\r\n/g) || []).length;
  const totalLf = (str.match(/\n/g) || []).length;
  const eol = crlfCount > totalLf - crlfCount ? "\r\n" : "\n";
  return { bom, eol };
}

export function restoreEolAndBom(content, meta) {
  const { bom = false, eol = "\n" } = meta || {};
  let out = String(content || "").replace(/\r\n/g, "\n");
  if (eol === "\r\n") {
    out = out.replace(/\n/g, "\r\n");
  }
  if (bom && !out.startsWith("\uFEFF")) {
    out = "\uFEFF" + out;
  }
  return out;
}

export function splitCleanLines(text) {
  const meta = detectEolAndBom(text);
  const raw = String(text || "");
  const clean = meta.bom ? raw.slice(1) : raw;
  return { meta, lines: clean.split(/\r\n|\n/) };
}

function splitTrailingNote(text) {
  const s = String(text || "").trim();
  if (!s) return { head: "", note: "" };
  const last = s[s.length - 1];
  if (last !== "）" && last !== ")") return { head: s, note: "" };
  const closeCh = last;
  const openCh = last === "）" ? "（" : "(";
  let depth = 0;
  let openIdx = -1;
  for (let i = s.length - 1; i >= 0; i--) {
    const ch = s[i];
    if (ch === closeCh) depth++;
    else if (ch === openCh) {
      depth--;
      if (depth === 0) {
        openIdx = i;
        break;
      }
    }
  }
  if (openIdx <= 0) return { head: s, note: "" };
  // Avoid treating a Markdown link's "(path)" immediately after "]" as a note
  if (openCh === "(" && s[openIdx - 1] === "]") {
    return { head: s, note: "" };
  }
  const head = s.slice(0, openIdx).trim();
  const note = s.slice(openIdx + 1, -1).trim();
  if (!head) return { head: s, note: "" };
  return { head, note };
}

// First valid `<marker>\s*YYYY-MM-DD` in the text (same result as a non-global regex match).
function findMarkerDate(text, marker, markerLen) {
  let from = 0;
  for (;;) {
    const idx = text.indexOf(marker, from);
    if (idx === -1) return null;
    let dateStart = idx + markerLen;
    while (dateStart < text.length && /\s/.test(text[dateStart])) dateStart++;
    const date = text.slice(dateStart, dateStart + 10);
    if (/^\d{4}-\d{2}-\d{2}$/.test(date)) return date;
    from = idx + markerLen;
  }
}

// Mirrors `text.replace(/\s*<marker>\s*\d{4}-\d{2}-\d{2}/g, "")` without rebuilding regex state;
// also returns the first matched date so callers can skip a second scan.
function stripMarkerDates(text, marker, markerLen) {
  let out = "";
  let keptEnd = 0;
  let scanFrom = 0;
  let firstDate = null;
  for (;;) {
    const idx = text.indexOf(marker, scanFrom);
    if (idx === -1) break;
    let dateStart = idx + markerLen;
    while (dateStart < text.length && /\s/.test(text[dateStart])) dateStart++;
    const date = text.slice(dateStart, dateStart + 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      scanFrom = idx + markerLen;
      continue;
    }
    let stripStart = idx;
    while (stripStart > keptEnd && /\s/.test(text[stripStart - 1])) stripStart--;
    out += text.slice(keptEnd, stripStart);
    keptEnd = dateStart + 10;
    scanFrom = keptEnd;
    if (firstDate === null) firstDate = date;
  }
  return { text: out + text.slice(keptEnd), firstDate, changed: keptEnd > 0 };
}

function parseHomeworkLine(line, lineIndex, section) {
  const m = line.match(/^-\s+\[([ xX])\]\s+(.+)$/);
  if (!m) return null;
  const completed = m[1] === "x" || m[1] === "X";
  const body = m[2].trim();

  // 截止/完成日期：先从原文提取（与既有行为一致），再按 📅、✅ 顺序各做一轮全局剥离
  const duePass = stripMarkerDates(body, "📅", 2);
  const due = duePass.firstDate;
  const donePass = stripMarkerDates(duePass.text, "✅", 1);
  // 只有 📅 剥离改变了文本时，✅ 的提取才需要回到原文（避免扫到剥离后新拼出的日期）
  const doneDate = duePass.changed ? findMarkerDate(body, "✅", 1) : donePass.firstDate;
  const cleanBody = donePass.text.trim();

  // Extract **课程｜标题**（简注）
  let course = "未分类";
  let title = cleanBody;
  let linkPath = null;
  let note = "";

  const boldClose = cleanBody.startsWith("**") ? cleanBody.indexOf("**", 3) : -1;
  if (boldClose !== -1) {
    const inner = cleanBody.slice(2, boldClose).trim();
    const rest = cleanBody.slice(boldClose + 2).trim();
    const fullSepIdx = inner.indexOf("｜");
    const sepIdx = fullSepIdx !== -1 ? fullSepIdx : inner.indexOf("|");
    let titlePart = inner;
    if (sepIdx !== -1) {
      course = inner.slice(0, sepIdx).trim();
      titlePart = inner.slice(sepIdx + 1).trim();
    }
    const mdLink = titlePart.match(/^\[([^\]]+)\]\(([^)]+)\)$/);
    if (mdLink) {
      title = mdLink[1].trim();
      linkPath = mdLink[2].trim();
    } else {
      title = titlePart;
    }
    note =
      rest.length >= 3 &&
      (rest[0] === "（" || rest[0] === "(") &&
      (rest[rest.length - 1] === "）" || rest[rest.length - 1] === ")")
        ? rest.slice(1, -1).trim()
        : rest;
  } else {
    const { head, note: trailingNote } = splitTrailingNote(cleanBody);
    let titlePart = head;
    const fullSepIdx = head.indexOf("｜");
    const sepIdx = fullSepIdx !== -1 ? fullSepIdx : head.indexOf("|");
    if (sepIdx !== -1) {
      course = head.slice(0, sepIdx).trim() || "未分类";
      titlePart = head.slice(sepIdx + 1).trim();
    }
    const mdLink = titlePart.match(/\[([^\]]+)\]\(([^)]+)\)/);
    if (mdLink) {
      title = mdLink[1].trim();
      linkPath = mdLink[2].trim();
    } else {
      title = titlePart;
    }
    note = trailingNote;
  }

  return {
    id: `hw-${lineIndex}-${simpleHash(body)}`,
    lineIndex,
    section, // "todo" | "done"
    rawLine: line,
    completed,
    course,
    title,
    linkPath: linkPath ? (linkPath.startsWith("作业/") ? linkPath : `作业/${linkPath}`) : null,
    note,
    due,
    doneDate,
    badges: extractDeliveryBadges(note),
    misplaced: section === "todo" && completed,
  };
}

export function parseHomeworkIndex(markdown) {
  const { lines } = splitCleanLines(markdown);
  const todo = [];
  const done = [];
  let section = null;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.charCodeAt(0) === 35 && line.charCodeAt(1) === 35) {
      if (/^##\s+待完成/.test(line)) {
        section = "todo";
        continue;
      }
      if (/^##\s+已完成/.test(line)) {
        section = "done";
        continue;
      }
      if (/^##\s+/.test(line)) {
        section = null;
        continue;
      }
    }
    if (!section) continue;
    const item = parseHomeworkLine(line, i, section);
    if (item) {
      if (section === "todo") todo.push(item);
      else done.push(item);
    }
  }
  return { todo, done };
}

export function findHeadingRange(lines, headingRe) {
  const start = lines.findIndex(l => headingRe.test(l));
  if (start === -1) return null;
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i++) {
    if (/^##\s+/.test(lines[i])) {
      end = i;
      break;
    }
  }
  return { start, end };
}

export function insertAtSectionTop(lines, headingRe, newLines) {
  const range = findHeadingRange(lines, headingRe);
  if (!range || !newLines.length) return -1;
  // Find first task line inside section, or insert after blank line right below heading
  let insertIdx = range.start + 1;
  while (insertIdx < range.end && lines[insertIdx].trim() === "") {
    insertIdx++;
  }
  if (insertIdx === range.start + 1) {
    lines.splice(insertIdx, 0, "", ...newLines);
    return insertIdx + 1;
  }
  lines.splice(insertIdx, 0, ...newLines);
  return insertIdx;
}

export function ensureHeadingSection(lines, headingRe, headingTitle) {
  if (!findHeadingRange(lines, headingRe)) {
    if (lines.length && lines[lines.length - 1].trim() !== "") {
      lines.push("");
    }
    lines.push(headingTitle);
  }
}

function findUniqueLineIndex(lines, rawLine) {
  const matches = [];
  for (let i = 0; i < lines.length; i++) {
    if (lines[i] === rawLine) matches.push(i);
  }
  if (matches.length === 1) return { idx: matches[0] };
  if (matches.length >= 2) return { idx: -1, error: "ambiguous" };
  return { idx: -1, error: "not_found" };
}

function targetErrorResult(markdown, error) {
  return {
    changed: false,
    error: error === "ambiguous" ? "ambiguous" : "未找到目标任务行，可能已被外部修改",
    content: markdown,
  };
}

function appendDoneDate(line, date) {
  if (/✅\s*\d{4}-\d{2}-\d{2}/.test(line)) return line;
  return `${line.trimEnd()} ✅ ${date}`;
}

function resolveTargetLineIndex(lines, target) {
  const isTopTask = l => /^-\s+\[[ xX]\]\s+/.test(l);
  if (target && typeof target === "object") {
    const { lineIndex, rawLine } = target;
    if (typeof rawLine !== "string" || !isTopTask(rawLine)) {
      return { idx: -1, error: "not_found" };
    }
    if (Number.isInteger(lineIndex) && lineIndex >= 0 && lineIndex < lines.length && lines[lineIndex] === rawLine) {
      return { idx: lineIndex };
    }
    return findUniqueLineIndex(lines, rawLine);
  }
  const targetStr = typeof target === "string" ? target : "";
  if (!isTopTask(targetStr)) return { idx: -1, error: "not_found" };
  return findUniqueLineIndex(lines, targetStr);
}

export function toggleHomeworkInMd(markdown, target, markDone, dateStr = todayYMD(), restoreDoneDate = null) {
  const { meta, lines } = splitCleanLines(markdown);
  const resolved = resolveTargetLineIndex(lines, target);
  if (resolved.idx === -1) {
    return targetErrorResult(markdown, resolved.error);
  }
  const idx = resolved.idx;

  let updatedLine = lines[idx];
  const targetHeadingRe = markDone ? /^##\s+已完成/ : /^##\s+待完成/;
  const targetHeadingTitle = markDone ? "## 已完成" : "## 待完成";

  if (markDone) {
    updatedLine = updatedLine.replace(/^(-\s+\[)[ xX](\])/, "$1x$2");
    const effectiveDate = isValidYmdDate(restoreDoneDate) ? restoreDoneDate : dateStr;
    updatedLine = appendDoneDate(updatedLine, effectiveDate);
  } else {
    updatedLine = updatedLine.replace(/^(-\s+\[)[ xX](\])/, "$1 $2");
    updatedLine = updatedLine.replace(/\s*✅\s*\d{4}-\d{2}-\d{2}/g, "").trimEnd();
  }

  ensureHeadingSection(lines, targetHeadingRe, targetHeadingTitle);
  lines.splice(idx, 1);
  const newLineIndex = insertAtSectionTop(lines, targetHeadingRe, [updatedLine]);
  return {
    changed: true,
    content: restoreEolAndBom(lines.join("\n"), meta),
    newLine: updatedLine,
    newLineIndex,
  };
}

export function tidyCompletedInMd(markdown, dateStr = todayYMD()) {
  const { meta, lines } = splitCleanLines(markdown);
  const todoRange = findHeadingRange(lines, /^##\s+待完成/);
  if (!todoRange) return { movedCount: 0, content: markdown, moved: [] };

  const toMove = [];
  const moved = [];
  for (let i = todoRange.end - 1; i > todoRange.start; i--) {
    if (/^-\s+\[[xX]\]\s+/.test(lines[i])) {
      const oldLine = lines[i];
      const ln = appendDoneDate(oldLine.trimEnd(), dateStr);
      toMove.unshift(ln);
      moved.unshift({ oldLine, newLine: ln });
      lines.splice(i, 1);
    }
  }
  if (!toMove.length) return { movedCount: 0, content: markdown, moved: [] };
  ensureHeadingSection(lines, /^##\s+已完成/, "## 已完成");
  insertAtSectionTop(lines, /^##\s+已完成/, toMove);
  return {
    movedCount: toMove.length,
    content: restoreEolAndBom(lines.join("\n"), meta),
    moved,
  };
}

export function addHomeworkToMd(markdown, { course, title, linkPath = "", note = "", due = "" }) {
  const cleanCourse = String(course ?? "").trim();
  const cleanTitle = String(title ?? "").trim();
  const cleanLink = String(linkPath ?? "").trim();
  const cleanNote = String(note ?? "").trim();
  const cleanDue = String(due ?? "").trim();

  if (!cleanCourse) {
    return { changed: false, error: "课程名称不能为空", content: markdown };
  }
  if (!cleanTitle) {
    return { changed: false, error: "作业标题不能为空", content: markdown };
  }
  if (/[\r\n\[\]|｜]|\*\*/.test(cleanCourse) || /[\r\n\[\]|｜]|\*\*/.test(cleanTitle)) {
    return { changed: false, error: "课程或标题不能包含换行、**、｜、|、[、]", content: markdown };
  }
  if (cleanLink && /[\r\n\[\]()]/.test(cleanLink)) {
    return { changed: false, error: "关联路径不能包含换行或 [ ] ( )", content: markdown };
  }
  if (cleanNote && /[\r\n]|\*\*/.test(cleanNote)) {
    return { changed: false, error: "简注不能包含换行或 **", content: markdown };
  }
  if (cleanDue !== "" && !isValidYmdDate(cleanDue)) {
    return { changed: false, error: "截止日期格式须为有效 YYYY-MM-DD", content: markdown };
  }

  const { meta, lines } = splitCleanLines(markdown);
  const titlePart = cleanLink ? `[${cleanTitle}](${cleanLink.replace(/^作业\//, "")})` : cleanTitle;
  const notePart = cleanNote ? `（${cleanNote}）` : "";
  const duePart = cleanDue ? ` 📅 ${cleanDue}` : "";
  const newLine = `- [ ] **${cleanCourse}｜${titlePart}**${notePart}${duePart}`;

  const todoRange = findHeadingRange(lines, /^##\s+待完成/);
  if (!todoRange) {
    if (lines.length && lines[lines.length - 1].trim() !== "") lines.push("");
    lines.push("## 待完成", "", newLine);
  } else {
    let insertIdx = todoRange.end;
    while (insertIdx > todoRange.start + 1 && lines[insertIdx - 1].trim() === "") {
      insertIdx--;
    }
    if (duePart) {
      for (let i = todoRange.start + 1; i < insertIdx; i++) {
        const m = lines[i].match(/📅\s*(\d{4}-\d{2}-\d{2})/);
        if (m && cleanDue < m[1]) {
          insertIdx = i;
          break;
        }
      }
    }
    lines.splice(insertIdx, 0, newLine);
  }
  return { changed: true, content: restoreEolAndBom(lines.join("\n"), meta), line: newLine };
}

export function updateHomeworkDueInMd(markdown, target, newDue) {
  const isClear = newDue === "" || newDue === null;
  if (!isClear && !isValidYmdDate(String(newDue ?? ""))) {
    return { changed: false, error: "截止日期格式须为有效 YYYY-MM-DD", content: markdown };
  }
  const { meta, lines } = splitCleanLines(markdown);
  const resolved = resolveTargetLineIndex(lines, target);
  if (resolved.idx === -1) {
    return targetErrorResult(markdown, resolved.error);
  }
  const idx = resolved.idx;
  if (isClear) {
    if (!/📅\s*\d{4}-\d{2}-\d{2}/.test(lines[idx])) {
      return { changed: false, content: markdown };
    }
    lines[idx] = lines[idx].replace(/\s*📅\s*\d{4}-\d{2}-\d{2}/g, "").trimEnd();
  } else if (/📅\s*\d{4}-\d{2}-\d{2}/.test(lines[idx])) {
    lines[idx] = lines[idx].replace(/📅\s*\d{4}-\d{2}-\d{2}/, `📅 ${newDue}`);
  } else {
    lines[idx] = `${lines[idx].trimEnd()} 📅 ${newDue}`;
  }
  return {
    changed: true,
    content: restoreEolAndBom(lines.join("\n"), meta),
  };
}

// ============================================================================
// 4. 五合一统一 DDL 日历归并器（考研节点 + 闭卷考 + 开卷考 + 作业 + 未过期机会）
// ============================================================================

export function buildCalendarEvents(exams, homeworks, opportunities, options = {}) {
  const {
    today = todayYMD(),
    mode = "all", // "all" | "academic" | "kaoyan" | "active-opp"
    kaoyanEvents = [],
  } = options;
  const events = [];
  const kyItems = Array.isArray(kaoyanEvents) ? kaoyanEvents : [];

  if (mode !== "active-opp") {
    for (const ev of kyItems) {
      if (!ev || !isValidYmdDate(ev.date)) continue;
      const done = Boolean(ev.done ?? ev.passed);
      const isExam = ev.kind === "exam";
      events.push({
        id: `ky-${ev.id || ev.date}`,
        date: ev.date,
        kind: done ? "kaoyan-done" : "kaoyan",
        badge: ev.badge || (done ? "已过节点" : (isExam ? "考研初试" : "考研节点")),
        title: ev.title || "考研日程",
        meta: ev.note || ev.criteria || "",
        path: ev.path || "考研/planning/02_阶段规划与复盘.md",
        kaoyanEventId: ev.id || "",
        payload: ev,
      });
    }
  }

  if (mode !== "active-opp" && mode !== "kaoyan") {
    for (const ex of exams || []) {
      if (!ex.examDate) continue;
      const past = typeof ex.examPassed === "boolean" ? ex.examPassed : ex.examDate < today;
      const isClosed = String(ex.examType || "").includes("闭卷");
      events.push({
        id: `exam-${ex.course}`,
        date: ex.examDate,
        kind: past ? "exam-done" : (isClosed ? "exam-closed" : "exam-open"),
        badge: past ? "已考" : (isClosed ? "闭卷" : "开卷"),
        title: ex.displayName || ex.course,
        meta: [ex.examTime, ex.examRoom].filter(Boolean).join(" · "),
        path: ex.archivePath,
        payload: ex,
      });
    }

    for (const hw of homeworks || []) {
      if (hw.completed || !hw.due) continue;
      events.push({
        id: `hw-${hw.id}`,
        date: hw.due,
        kind: "homework",
        badge: "作业",
        title: `${hw.course}｜${hw.title}`,
        meta: hw.note || "待提交作业",
        path: hw.linkPath || "作业/00-作业索引.md",
        payload: hw,
      });
    }
  }

  if (mode !== "academic" && mode !== "kaoyan") {
    const allowedStatuses = mode === "active-opp" ? new Set(["active"]) : new Set(["active", "saved"]);
    for (const opp of opportunities || []) {
      if (!allowedStatuses.has(opp.status)) continue;
      const dl = opp.next_deadline;
      if (!isValidYmdDate(dl) || dl < today) continue;
      events.push({
        id: `opp-${opp.id}`,
        date: dl,
        kind: "opportunity",
        badge: opp.status === "active" ? "在研机会" : "收藏机会",
        title: opp.name,
        meta: `${opp.direction} · ${opp.org || ""}`,
        url: opp.entry_url || "",
        oppId: opp.id,
        payload: opp,
      });
    }
  }

  events.sort((a, b) => a.date.localeCompare(b.date) || a.kind.localeCompare(b.kind));
  return events;
}

// ============================================================================
// 5. 机会分诊状态机 & 周工时计算（纯函数）
// ============================================================================

function isNonNegativeFiniteNumber(x) {
  return typeof x === "number" && Number.isFinite(x) && x >= 0;
}

export function computeActiveWeeklyHours(opportunities) {
  let sum = 0;
  for (const opp of opportunities || []) {
    if (opp.status !== "active") continue;
    const custom = opp.user && opp.user.custom_weekly_hours;
    if (isNonNegativeFiniteNumber(custom)) {
      sum += custom;
    } else if (Array.isArray(opp.weekly_hours)) {
      const hi = typeof opp.weekly_hours[1] === "number" ? opp.weekly_hours[1] : opp.weekly_hours[0];
      if (isNonNegativeFiniteNumber(hi)) sum += hi;
    } else if (isNonNegativeFiniteNumber(opp.weekly_hours)) {
      sum += opp.weekly_hours;
    }
  }
  return Math.round(sum * 10) / 10;
}

export function applyOpportunityAction(opportunities, oppId, action, extra = {}, nowIso = localIsoNow()) {
  const statusMap = {
    adopt: "active",
    save: "saved",
    complete: "completed",
    dismiss: "dismissed",
    restore: "inbox",
  };
  if (!statusMap[action] && action !== "update-meta") {
    return { changed: false, opportunities, prevSnapshot: null };
  }

  const next = opportunities.map(o => ({ ...o, user: { ...(o.user || {}) } }));
  const target = next.find(o => o.id === oppId);
  if (!target) return { changed: false, opportunities, prevSnapshot: null };

  const prevSnapshot = JSON.parse(JSON.stringify(target));
  if (statusMap[action]) {
    target.status = statusMap[action];
    target.user.status_updated_at = nowIso;
    if (action === "dismiss") {
      target.user.dismiss_reason = extra.reason || "暂不合适";
    } else if (action === "complete") {
      target.user.completed_at = nowIso;
    } else if (action === "restore") {
      target.user.dismiss_reason = null;
      target.user.completed_at = null;
    }
  } else if (action === "update-meta") {
    if (typeof extra.note === "string") target.user.note = extra.note;
    if (
      extra.custom_weekly_hours === null ||
      (isNonNegativeFiniteNumber(extra.custom_weekly_hours) && extra.custom_weekly_hours <= 20)
    ) {
      target.user.custom_weekly_hours = extra.custom_weekly_hours;
    }
    if (Array.isArray(extra.checklist)) {
      target.user.checklist = extra.checklist;
    }
  }

  return { changed: true, opportunities: next, prevSnapshot };
}

// ============================================================================
// 6. 28 考研周度过程分闭环纯函数（本周清单 & Full/Micro/Skip + 按章红黄绿深红灯树 + Leitner 待修队列）
// ============================================================================

export const KAOYAN_WEEK_MODES = [
  { key: "full", label: "Full (60m)", shortLabel: "Full 60m", desc: "5–6 选填 + 2 解答（覆盖本周核心考点）" },
  { key: "micro", label: "Micro (25m)", shortLabel: "Micro 25m", desc: "4 选填 + 1 单点计算（专测前期到期旧考点，不强开新章）" },
  { key: "skip", label: "Skip (免测)", shortLabel: "Skip 免测", desc: "零新题免测（春节/极端忙周保心跳，待修队列顺延）" },
];

export const KAOYAN_POINT_STATUSES = {
  deep_red: { key: "deep_red", label: "深红", tone: "deepred", box: 1, intervalWeeks: 1, priority: 0 },
  red: { key: "red", label: "红灯", tone: "cinnabar", box: 1, intervalWeeks: 1, priority: 1 },
  yellow: { key: "yellow", label: "黄灯", tone: "ochre", box: 2, intervalWeeks: 2, priority: 2 },
  green: { key: "green", label: "绿灯", tone: "pine", box: 3, intervalWeeks: 4, priority: 3 },
  untested: { key: "untested", label: "未测", tone: "muted", box: 0, intervalWeeks: 0, priority: 4 },
};

const VALID_WEEK_MODE_KEYS = new Set(KAOYAN_WEEK_MODES.map(m => m.key));
const VALID_POINT_STATUS_KEYS = new Set(Object.keys(KAOYAN_POINT_STATUSES));

export function createEmptyKaoyanState() {
  return {
    schema_version: 2,
    enabled: true,
    title: "28 考研 · 跨考工科",
    subtitle: "",
    target_exam_date: "",
    target_exam_label: "28 考研初试（参考暂拟）",
    wip_limit: 2,
    links: {
      index: "考研/00-考研索引.md",
      school: "考研/planning/01_择校与考纲档案.md",
      roadmap: "考研/planning/02_阶段规划与复盘.md",
    },
    schedule_notes: [],
    current_week: {
      week_id: "W01",
      week_num: 1,
      label: "W01",
      start: "",
      end: "",
      mode: "full",
      exam_path: "考研/weekly/W01_Exam.md",
      report_path: "考研/weekly/W01_Report.md",
      paper_marks: "",
      checklist: [],
    },
    weeks_history: [],
    syllabus: [],
    updated_at: null,
  };
}

function parseWeekNumber(val, fallback = 1) {
  if (typeof val === "number" && Number.isInteger(val) && val > 0) return val;
  if (typeof val === "string") {
    const m = val.trim().match(/^W?(\d+)$/i);
    if (m) {
      const n = Number(m[1]);
      if (Number.isInteger(n) && n > 0) return n;
    }
  }
  return fallback;
}

function formatWeekId(num) {
  const n = Math.max(1, Number(num) || 1);
  return `W${String(n).padStart(2, "0")}`;
}

export function normalizeKaoyanState(data) {
  if (!data || typeof data !== "object" || Array.isArray(data)) return null;
  const rawWip = Number(data.wip_limit);
  const wipLimit = Number.isInteger(rawWip) && rawWip >= 1 && rawWip <= 5 ? rawWip : 2;

  const rawCw = data.current_week && typeof data.current_week === "object" && !Array.isArray(data.current_week)
    ? data.current_week
    : {};
  const weekNum = parseWeekNumber(rawCw.week_num, null) ?? parseWeekNumber(rawCw.week_id, 1);
  const weekId = String(rawCw.week_id || formatWeekId(weekNum)).trim() || formatWeekId(weekNum);
  const mode = VALID_WEEK_MODE_KEYS.has(rawCw.mode) ? rawCw.mode : "full";
  const checklist = Array.isArray(rawCw.checklist)
    ? rawCw.checklist
        .filter(it => it && typeof it === "object" && String(it.text || "").trim())
        .map((it, idx) => ({
          ...it,
          id: String(it.id || `t-${idx + 1}`).trim(),
          subject: String(it.subject || "数学").trim(),
          text: String(it.text || "").trim(),
          done: Boolean(it.done),
        }))
    : [];

  const scheduleNotes = Array.isArray(data.schedule_notes)
    ? data.schedule_notes
        .filter(n => n && typeof n === "object" && isValidYmdDate(n.start))
        .map((n, idx) => ({
          ...n,
          id: String(n.id || `sn-${idx + 1}`).trim(),
          title: String(n.title || "客观日程").trim(),
          start: n.start,
          end: isValidYmdDate(n.end) && n.end >= n.start ? n.end : n.start,
          note: String(n.note || "").trim(),
        }))
    : [];

  const syllabus = Array.isArray(data.syllabus)
    ? data.syllabus
        .filter(ch => ch && typeof ch === "object" && String(ch.title || "").trim())
        .map((ch, cIdx) => {
          const chId = String(ch.id || `ch-${cIdx + 1}`).trim();
          const subject = String(ch.subject || "数学").trim();
          const points = Array.isArray(ch.points)
            ? ch.points
                .filter(pt => pt && typeof pt === "object" && String(pt.name || "").trim())
                .map((pt, pIdx) => {
                  const status = VALID_POINT_STATUS_KEYS.has(pt.status) ? pt.status : "untested";
                  const meta = KAOYAN_POINT_STATUSES[status];
                  const rawBox = Number(pt.leitner_box);
                  const leitnerBox = status === "untested"
                    ? 0
                    : (Number.isInteger(rawBox) && rawBox >= 1 && rawBox <= 3 ? rawBox : meta.box);
                  const rawDue = pt.next_due_week;
                  const nextDueWeek = rawDue === null || rawDue === undefined || rawDue === ""
                    ? null
                    : parseWeekNumber(rawDue, null);
                  const rawLast = pt.last_tested_week;
                  const lastTestedWeek = rawLast === null || rawLast === undefined || rawLast === ""
                    ? null
                    : parseWeekNumber(rawLast, null);
                  return {
                    ...pt,
                    id: String(pt.id || `${chId}-${pIdx + 1}`).trim(),
                    name: String(pt.name || "").trim(),
                    status,
                    leitner_box: leitnerBox,
                    next_due_week: nextDueWeek,
                    last_tested_week: lastTestedWeek,
                    last_error: String(pt.last_error || "").trim(),
                    paper_ref: String(pt.paper_ref || "").trim(),
                  };
                })
            : [];
          return {
            ...ch,
            id: chId,
            subject,
            title: String(ch.title || "").trim(),
            points,
          };
        })
    : [];

  const weeksHistory = Array.isArray(data.weeks_history)
    ? data.weeks_history.filter(w => w && typeof w === "object")
    : [];

  return {
    ...data,
    schema_version: Number(data.schema_version) || 2,
    enabled: data.enabled !== false,
    title: String(data.title || "28 考研 · 跨考工科").trim(),
    subtitle: String(data.subtitle || "").trim(),
    target_exam_date: isValidYmdDate(data.target_exam_date) ? data.target_exam_date : "",
    target_exam_label: String(data.target_exam_label || "28 考研初试（参考暂拟）").trim(),
    wip_limit: wipLimit,
    links: data.links && typeof data.links === "object" && !Array.isArray(data.links) ? { ...data.links } : {},
    schedule_notes: scheduleNotes,
    current_week: {
      ...rawCw,
      week_id: weekId,
      week_num: weekNum,
      label: String(rawCw.label || weekId).trim(),
      start: isValidYmdDate(rawCw.start) ? rawCw.start : "",
      end: isValidYmdDate(rawCw.end) ? rawCw.end : "",
      mode,
      exam_path: String(rawCw.exam_path || `考研/weekly/${weekId}_Exam.md`).trim(),
      report_path: String(rawCw.report_path || `考研/weekly/${weekId}_Report.md`).trim(),
      paper_marks: String(rawCw.paper_marks || "").trim().slice(0, 200),
      checklist,
    },
    weeks_history: weeksHistory,
    syllabus,
    updated_at: data.updated_at || null,
  };
}

export function computeKaoyanSummary(stateData, today = todayYMD()) {
  const norm = normalizeKaoyanState(stateData);
  if (!norm || norm.enabled === false) return null;

  const cw = norm.current_week;
  const modeMeta = KAOYAN_WEEK_MODES.find(m => m.key === cw.mode) || KAOYAN_WEEK_MODES[0];
  const checklistTotal = cw.checklist.length;
  const checklistDone = cw.checklist.filter(it => it.done).length;
  const checklistPct = checklistTotal > 0 ? Math.round((checklistDone / checklistTotal) * 100) : 0;

  const examDaysLeft = isValidYmdDate(norm.target_exam_date) ? diffDays(norm.target_exam_date, today) : null;

  // 临近客观日程（当前进行中或 7 天内临近）
  const upcomingNotes = norm.schedule_notes
    .map(n => {
      const isActiveNow = today >= n.start && today <= n.end;
      const daysUntil = diffDays(n.start, today);
      return { ...n, isActiveNow, daysUntil };
    })
    .filter(n => n.isActiveNow || (n.daysUntil > 0 && n.daysUntil <= 7))
    .sort((a, b) => a.start.localeCompare(b.start));

  // 日历客观参考节点（无硬门禁概念）
  const calendarEvents = [];
  for (const n of norm.schedule_notes) {
    calendarEvents.push({
      id: n.id,
      date: n.start,
      title: n.title,
      badge: "考研日程",
      note: n.note,
      done: today > n.end,
      path: norm.links?.roadmap || "考研/planning/02_阶段规划与复盘.md",
    });
  }
  if (isValidYmdDate(norm.target_exam_date)) {
    calendarEvents.push({
      id: "target-exam",
      date: norm.target_exam_date,
      title: norm.target_exam_label || "28 考研初试（参考暂拟）",
      badge: "考研初试",
      kind: "exam",
      note: norm.title,
      done: examDaysLeft !== null && examDaysLeft < 0,
      path: norm.links?.roadmap || "考研/planning/02_阶段规划与复盘.md",
    });
  }

  // 考纲灯树按章统计 + 下周待修队列
  const totals = { total: 0, tested: 0, deep_red: 0, red: 0, yellow: 0, green: 0, untested: 0, greenPct: 0 };
  const nextWeekNum = cw.week_num + 1;
  const urgentRed = [];
  const dueReview = [];

  const syllabus = norm.syllabus.map(ch => {
    const counts = { total: 0, deep_red: 0, red: 0, yellow: 0, green: 0, untested: 0 };
    const enrichedPoints = ch.points.map(pt => {
      counts.total++;
      counts[pt.status]++;
      totals.total++;
      totals[pt.status]++;
      if (pt.status !== "untested") totals.tested++;

      const isUrgent = pt.status === "deep_red" || pt.status === "red";
      const isDue = !isUrgent && (pt.status === "yellow" || pt.status === "green") && pt.next_due_week !== null && pt.next_due_week <= nextWeekNum;

      const queueItem = {
        ...pt,
        chapterId: ch.id,
        chapterTitle: ch.title,
        subject: ch.subject,
        statusMeta: KAOYAN_POINT_STATUSES[pt.status],
      };
      if (isUrgent) urgentRed.push(queueItem);
      else if (isDue) dueReview.push(queueItem);

      return {
        ...pt,
        statusMeta: KAOYAN_POINT_STATUSES[pt.status],
        isUrgent,
        isDue,
      };
    });

    const greenPct = counts.total > 0 ? Math.round((counts.green / counts.total) * 100) : 0;
    return {
      ...ch,
      points: enrichedPoints,
      counts,
      greenPct,
      hasAlert: counts.deep_red > 0 || counts.red > 0,
    };
  });

  totals.greenPct = totals.total > 0 ? Math.round((totals.green / totals.total) * 100) : 0;

  // 排序：深红(0) > 红灯(1)，同灯色按 next_due_week 升序、再按 id
  const sortByPriorityAndDue = (a, b) =>
    a.statusMeta.priority - b.statusMeta.priority ||
    (a.next_due_week ?? 999) - (b.next_due_week ?? 999) ||
    a.id.localeCompare(b.id);

  urgentRed.sort(sortByPriorityAndDue);
  dueReview.sort(sortByPriorityAndDue);

  const wipLimit = norm.wip_limit;
  const wipPriority = urgentRed.slice(0, wipLimit);
  const wipDeferred = urgentRed.slice(wipLimit);

  return {
    today,
    title: norm.title,
    subtitle: norm.subtitle,
    examDaysLeft,
    links: norm.links,
    currentWeek: {
      ...cw,
      modeMeta,
      checklistTotal,
      checklistDone,
      checklistPct,
    },
    upcomingNotes,
    calendarEvents,
    syllabus,
    totals,
    repairQueue: {
      wipLimit,
      nextWeekNum,
      nextWeekId: formatWeekId(nextWeekNum),
      urgentRed,
      wipPriority,
      wipDeferred,
      wipExceeded: urgentRed.length > wipLimit,
      dueReview,
      allQueue: [...urgentRed, ...dueReview],
      redCount: urgentRed.length,
      dueCount: dueReview.length,
      totalCount: urgentRed.length + dueReview.length,
    },
  };
}

export function toggleKaoyanChecklistItemInState(stateData, itemId, done, nowIso = localIsoNow()) {
  const norm = normalizeKaoyanState(stateData);
  if (!norm) return { changed: false, state: null };
  const idx = norm.current_week.checklist.findIndex(it => it.id === itemId);
  if (idx === -1) return { changed: false, state: norm };
  const prevDone = Boolean(norm.current_week.checklist[idx].done);
  const nextDone = Boolean(done);
  if (prevDone === nextDone) return { changed: false, state: norm };
  const nextList = norm.current_week.checklist.map((it, i) =>
    i === idx ? { ...it, done: nextDone } : it
  );
  return {
    changed: true,
    prevDone,
    item: nextList[idx],
    state: {
      ...norm,
      current_week: { ...norm.current_week, checklist: nextList },
      updated_at: nowIso,
    },
  };
}

export function setKaoyanWeekModeInState(stateData, mode, nowIso = localIsoNow()) {
  const norm = normalizeKaoyanState(stateData);
  if (!norm || !VALID_WEEK_MODE_KEYS.has(mode)) return { changed: false, state: norm };
  const prevMode = norm.current_week.mode;
  if (prevMode === mode) return { changed: false, state: norm };
  return {
    changed: true,
    prevMode,
    mode,
    state: {
      ...norm,
      current_week: { ...norm.current_week, mode },
      updated_at: nowIso,
    },
  };
}

export function setKaoyanPaperMarksInState(stateData, paperMarks, nowIso = localIsoNow()) {
  const norm = normalizeKaoyanState(stateData);
  if (!norm) return { changed: false, state: null };
  const nextMarks = String(paperMarks ?? "").trim().slice(0, 200);
  const prevMarks = norm.current_week.paper_marks || "";
  if (prevMarks === nextMarks) return { changed: false, state: norm };
  return {
    changed: true,
    prevMarks,
    paperMarks: nextMarks,
    state: {
      ...norm,
      current_week: { ...norm.current_week, paper_marks: nextMarks },
      updated_at: nowIso,
    },
  };
}

export function applyKaoyanPointOutcomeInState(stateData, pointId, outcome, nowIso = localIsoNow()) {
  const norm = normalizeKaoyanState(stateData);
  if (!norm) return { changed: false, state: null };
  const status = outcome?.status;
  if (!VALID_POINT_STATUS_KEYS.has(status)) return { changed: false, state: norm };
  const meta = KAOYAN_POINT_STATUSES[status];
  const testedWeek = parseWeekNumber(outcome?.tested_week ?? norm.current_week.week_num, norm.current_week.week_num);
  const nextDueWeek = status === "untested" ? null : testedWeek + meta.intervalWeeks;

  let found = false;
  const nextSyllabus = norm.syllabus.map(ch => ({
    ...ch,
    points: ch.points.map(pt => {
      if (pt.id !== pointId) return pt;
      found = true;
      return {
        ...pt,
        status,
        leitner_box: meta.box,
        last_tested_week: status === "untested" ? null : testedWeek,
        next_due_week: nextDueWeek,
        last_error: typeof outcome?.last_error === "string" ? outcome.last_error.trim() : pt.last_error,
        paper_ref: typeof outcome?.paper_ref === "string" ? outcome.paper_ref.trim() : pt.paper_ref,
      };
    }),
  }));

  if (!found) return { changed: false, state: norm };
  return {
    changed: true,
    state: {
      ...norm,
      syllabus: nextSyllabus,
      updated_at: nowIso,
    },
  };
}

export function buildKaoyanContextText(stateData, today = todayYMD()) {
  const summary = computeKaoyanSummary(stateData, today);
  if (!summary) return "";
  const cw = summary.currentWeek;
  const rq = summary.repairQueue;
  const lines = [
    `[28 考研周度上下文 | ${today}]`,
    `当前周：${cw.week_id}（${cw.label}${cw.start && cw.end ? ` · ${cw.start} ~ ${cw.end}` : ""}）`,
    `周测模式：${cw.modeMeta.label}`,
    `周测文件：${cw.exam_path} ｜ ${cw.report_path}`,
  ];

  if (cw.checklist.length) {
    lines.push(`本周清单（${cw.checklistDone}/${cw.checklistTotal}）：`);
    for (const it of cw.checklist) {
      lines.push(`- [${it.done ? "x" : " "}] [${it.subject}] ${it.text}`);
    }
  } else {
    lines.push("本周清单：待定");
  }
  if (cw.paper_marks) {
    lines.push(`本周纸面三符提示（×/△/☆）：${cw.paper_marks}`);
  }

  lines.push(
    `考纲灯树：总 ${summary.totals.total}（绿 ${summary.totals.green} / 黄 ${summary.totals.yellow} / 红 ${summary.totals.red} / 深红 ${summary.totals.deep_red} / 未测 ${summary.totals.untested}）`
  );

  if (rq.wipPriority.length) {
    lines.push(`下周优先待修（WIP ≤ ${rq.wipLimit}）：`);
    for (const pt of rq.wipPriority) {
      const ref = pt.paper_ref ? ` [纸质:${pt.paper_ref}]` : "";
      const err = pt.last_error ? ` — ${pt.last_error}` : "";
      lines.push(`- [${pt.statusMeta.label}] ${pt.id} ${pt.name}${ref}${err}`);
    }
  }
  if (rq.wipDeferred.length) {
    lines.push(`超 WIP 顺延红灯（${rq.wipDeferred.length}）：${rq.wipDeferred.map(p => `${p.id} ${p.name}`).join("；")}`);
  }
  if (rq.dueReview.length) {
    lines.push(`到期复测（${rq.nextWeekId} 及之前）：${rq.dueReview.map(p => `[${p.statusMeta.label}] ${p.id} ${p.name}`).join("；")}`);
  }
  return lines.join("\n");
}
