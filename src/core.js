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

function isValidYmdDate(str) {
  if (typeof str !== "string") return false;
  const m = str.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return false;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return false;
  const dt = new Date(y, mo - 1, d);
  return dt.getFullYear() === y && dt.getMonth() === mo - 1 && dt.getDate() === d;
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
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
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
  return `${m[1]}-${String(m[2]).padStart(2, "0")}-${String(m[3]).padStart(2, "0")}`;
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

const DELIVERY_TAG_PATTERNS = [
  { re: /手绘/, label: "含手绘", tone: "indigo" },
  { re: /待手写|手写提交/, label: "待手写", tone: "ochre" },
  { re: /定装/, label: "定装", tone: "muted" },
  { re: /待补数据|实验未完成/, label: "待补数据", tone: "cinnabar" },
  { re: /考前交|考场收/, label: "考前交", tone: "accent" },
  { re: /SVG/i, label: "含SVG", tone: "indigo" },
];

function extractDeliveryBadges(note) {
  const badges = [];
  const text = String(note || "");
  for (const rule of DELIVERY_TAG_PATTERNS) {
    if (rule.re.test(text)) {
      badges.push({ label: rule.label, tone: rule.tone });
    }
  }
  return badges;
}

export function detectEolAndBom(text) {
  const str = String(text || "");
  const bom = str.startsWith("\uFEFF");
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

function splitCleanLines(text) {
  const meta = detectEolAndBom(text);
  const raw = String(text || "");
  const clean = meta.bom ? raw.slice(1) : raw;
  return { meta, lines: clean.replace(/\r\n/g, "\n").split("\n") };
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

function parseHomeworkLine(line, lineIndex, section) {
  const m = line.match(/^(-\s+\[)([ xX])(\]\s+)(.+)$/);
  if (!m) return null;
  const completed = m[2].toLowerCase() === "x";
  const body = m[4].trim();

  const dueMatch = body.match(/📅\s*(\d{4}-\d{2}-\d{2})/);
  const doneMatch = body.match(/✅\s*(\d{4}-\d{2}-\d{2})/);
  const due = dueMatch ? dueMatch[1] : null;
  const doneDate = doneMatch ? doneMatch[1] : null;

  // Strip trailing dates
  const cleanBody = body
    .replace(/\s*📅\s*\d{4}-\d{2}-\d{2}/g, "")
    .replace(/\s*✅\s*\d{4}-\d{2}-\d{2}/g, "")
    .trim();

  // Extract **课程｜标题**（简注）
  let course = "未分类";
  let title = cleanBody;
  let linkPath = null;
  let note = "";

  const boldMatch = cleanBody.match(/^\*\*(.+?)\*\*(.*)$/);
  if (boldMatch) {
    const inner = boldMatch[1].trim();
    const rest = (boldMatch[2] || "").trim();
    const sepIdx = inner.indexOf("｜") !== -1 ? inner.indexOf("｜") : inner.indexOf("|");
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
    const noteMatch = rest.match(/^[（(](.+)[）)]$/);
    note = noteMatch ? noteMatch[1].trim() : rest;
  } else {
    const { head, note: trailingNote } = splitTrailingNote(cleanBody);
    let titlePart = head;
    const sepIdx = head.indexOf("｜") !== -1 ? head.indexOf("｜") : head.indexOf("|");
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
    if (!section) continue;
    const item = parseHomeworkLine(line, i, section);
    if (item) {
      if (section === "todo") todo.push(item);
      else done.push(item);
    }
  }
  return { todo, done };
}

function findHeadingRange(lines, headingRe) {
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

function insertAtSectionTop(lines, headingRe, newLines) {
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

function ensureHeadingSection(lines, headingRe, headingTitle) {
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
// 4. 四合一统一 DDL 日历归并器（闭卷考 + 开卷考 + 作业 + 未过期机会）
// ============================================================================

export function buildCalendarEvents(exams, homeworks, opportunities, options = {}) {
  const {
    today = todayYMD(),
    mode = "all", // "all" | "academic" | "active-opp"
  } = options;
  const events = [];

  if (mode !== "active-opp") {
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

  if (mode !== "academic") {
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
