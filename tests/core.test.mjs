import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

import {
  isExamFinished,
  localIsoNow,
  parseYMD,
  diffDays,
  normalizeDateStr,
  getMockElapsedSec,
  isSafeExternalUrl,
  matchHomeworkCourse,
  isOppDeadlineExpired,
  parseQuestionBank,
  parseMockExamMeta,
  parseHomeworkIndex,
  detectEolAndBom,
  restoreEolAndBom,
  splitCleanLines,
  insertAtSectionTop,
  toggleHomeworkInMd,
  tidyCompletedInMd,
  addHomeworkToMd,
  updateHomeworkDueInMd,
  buildCalendarEvents,
  computeActiveWeeklyHours,
  applyOpportunityAction,
} from "../src/core.js";

test("parseQuestionBank parses deterministic 4-course fixtures covering all 3 header formats, all 8 question types, priority/tags, and simpleHash compatibility", () => {
  const fixtures = [
    {
      course: "数据结构",
      exactTotal: 6,
      sections: { 名词解释: 2, 选择题: 1, 判断题: 1, 简答题: 1, 论述题: 1 },
      checkDeterministicIdPrefix: "数据结构::名词解释::1::",
      markdown: [
        "# 数据结构 · 刷题总汇",
        "",
        "## 刷题进度",
        "- [x] 一、名词解释",
        "",
        "## 一、名词解释（91 题 · 考卷 20 分）",
        "",
        "### A. 置顶必考与高频核心",
        "",
        "**1. 🔥 必考 `[口述]` `[原题]`** 平衡二叉树（AVL 树）",
        "> [!success]- 点击查看答案",
        "> 任意节点的左右子树高度差绝对值不超过 1 的==二叉搜索树==。",
        "",
        "**2. ⭐ 高频 `[辨析]`** 哈希冲突",
        "> [!success]- 点击查看答案",
        "> 不同的关键字经哈希函数映射到了同一槽位。",
        "",
        "## 二、选择题（40 题 · 考卷 10 分）",
        "**1. `[原题]`** 下列属于线性结构的是（ ）",
        "A. 队列 B. 二叉树",
        "> [!success]- 点击查看答案",
        "> A",
        "",
        "## 三、判断题（20 题 · 考卷 10 分）",
        "**1. 顺序表按位随机访问的时间复杂度为 O(n)。（ ）**",
        "> [!success]- 点击查看答案",
        "> 错。",
        "",
        "## 四、简答题（49 题 · 考卷 30 分）",
        "**1. 🔥 必考** 简述快排在最坏情况下的时间复杂度与优化方式。",
        "> [!success]- 点击查看答案",
        "> 最坏为 O(n^2)，可通过三数取中或随机枢轴优化。",
        "",
        "## 五、论述题（10 题 · 考卷 30 分）",
        "**1. `[拓展]`** 试述 B+ 树相较于红黑树更适合作为数据库索引的原因。",
        "> [!success]- 点击查看答案",
        "> 树高更低、磁盘 I/O 更少，且叶节点链表利于范围查询。",
      ].join("\n"),
    },
    {
      course: "操作系统",
      exactTotal: 7,
      sections: { 名词解释: 1, 选择题: 1, 判断题: 1, 简答题: 1, 计算题: 2, 论述题: 1 },
      markdown: [
        "# 操作系统 · 刷题总汇",
        "",
        "## 一、名词解释（5×2 = 10 分）",
        "### 1. `[口述必考 · 12-16·P418]` 缺页中断",
        "什么是缺页中断？与一般中断有何区别？",
        "> [!success]- 点击查看答案",
        "> 访问的虚拟页不在主存时触发的异常，返回后需重新执行原指令。",
        "",
        "## 二、单选（20×1 = 20 分）",
        "### 1. 下列属于预防死锁的策略是（ ）",
        "A. 破坏循环等待条件 B. 银行家算法",
        "> [!success]- 点击查看答案",
        "> A",
        "",
        "## 三、判断题（10×1 = 10 分）",
        "### 1. `[口述重点 · ★★]` 同一进程内的多线程各自拥有独立的地址空间。（ ）",
        "> [!success]- 点击查看答案",
        "> 错，同一进程内多线程共享地址空间。",
        "",
        "## 四、简答题（6 题共 37 分）",
        "### 1. 简述虚拟内存的基本特征。",
        "> [!success]- 点击查看答案",
        "> 多次性、对换性与虚拟性。",
        "",
        "## 五、计算题（1 题 8 分）",
        "### 1. 🔥 必考｜二级页表地址转换计算 `[实验一]`",
        "已知页面大小 $4\\text{ KB}$，求页内偏移位数。",
        "> [!success]- 点击查看答案",
        "> $4\\text{ KB} = 2^{12}\\text{ B}$，故页内偏移为 12 位。",
        "",
        "### F1. `[口述必考 · ★★★]` 附加调度周转时间校核",
        "已知三道作业到达与运行时间，求平均带权周转时间。",
        "> [!success]- 点击查看答案",
        "> 按短作业优先依次计算周转时间再求均值。",
        "",
        "## 六、论述题（1 题 15 分）",
        "### 1. 论述现代操作系统中页缓存与文件系统一致性的权衡策略。",
        "> [!success]- 点击查看答案",
        "> 结合写回缓存与日志机制在吞吐和崩溃恢复间取得平衡。",
      ].join("\n"),
    },
    {
      course: "计算机网络与通信",
      exactTotal: 4,
      sections: { 填空题: 1, 名词解释: 1, 简答题: 1, 论述题: 1 },
      markdown: [
        "# 计算机网络与通信 · 刷题总汇",
        "",
        "## 目录",
        "- 填空题",
        "",
        "## 一、填空题",
        "**1. 标准以太网帧的最大载荷长度为 `____` 字节。**",
        "> [!success]- 点击查看答案",
        "> 1500。",
        "",
        "## 二、名解",
        "### 1. 🔥 必考｜拥塞窗口",
        "> [!success]- 点击查看答案",
        "> 发送方根据网络拥塞程度动态维护的未确认数据上限。",
        "",
        "## 三、简答题",
        "**1. ⭐ 高频** 简述 TCP 三次握手的主要目的。",
        "> [!success]- 点击查看答案",
        "> 同步双方初始序列号并确认双向通信能力。",
        "",
        "## 四、论述题",
        "### 1. 论述 HTTP/3 改用 QUIC 协议带来的性能改进。",
        "> [!success]- 点击查看答案",
        "> 消除传输层队头阻塞、支持 0-RTT 建连与连接迁移。",
      ].join("\n"),
    },
    {
      course: "离散数学",
      exactTotal: 5,
      sections: { 选择题: 1, 判断题: 1, 简答题: 1, 材料分析题: 2 },
      markdown: [
        "# 离散数学 · 刷题总汇",
        "",
        "## 说明",
        "- 开卷备考题库",
        "",
        "## 一、单项选择题（含客观考点速记）",
        "#### 1. 🔥 必考｜若关系 R 同时具备自反性、对称性与传递性，则 R 是？ `[第7章·口述]`",
        "A. 偏序关系 B. 等价关系",
        "> [!success]- 点击查看答案",
        "> B",
        "",
        "## 二、判断题",
        "#### 1. 任意无向图中奇数度顶点的个数必为偶数。（ ）",
        "> [!success]- 点击查看答案",
        "> 对。",
        "",
        "## 三、简答题",
        "#### 1. ⭐ 高频｜简述最小生成树的割性质。",
        "> [!success]- 点击查看答案",
        "> 跨越任意割的最小权边必属于某棵最小生成树。",
        "",
        "## 四、材料分析题（2×15 = 30 分）",
        "#### 1. 🔥 必考｜结合给定状态转移模型分析等价类划分。",
        "> [!success]- 点击查看答案",
        "> 按不可区分性构造商集即可得到最小化状态机。",
        "",
        "#### A1. `[口述重点 · ★★]` 附加图论综合分析",
        "> [!success]- 点击查看答案",
        "> 结合欧拉回路与哈密顿路径的判定条件分步论证。",
      ].join("\n"),
    },
  ];

  const seenSections = new Set();
  const seenPriorities = new Set();
  let seenLetterPrefix = false;

  for (const t of fixtures) {
    const qs = parseQuestionBank(t.markdown, t.course);
    assert.equal(qs.length, t.exactTotal, `${t.course} expected ${t.exactTotal} questions, got ${qs.length}`);

    const dist = {};
    for (const q of qs) {
      dist[q.section] = (dist[q.section] || 0) + 1;
      seenSections.add(q.section);
      seenPriorities.add(q.priority);
      if (/^[A-Za-z]\d+$/.test(q.number)) seenLetterPrefix = true;
    }
    assert.deepEqual(dist, t.sections, `${t.course} section distribution mismatch`);

    assert.ok(qs.every(q => q.stem.length > 0 && q.answer.length > 0), `${t.course} has empty stem/answer`);
    assert.ok(qs.some(q => q.priority === "must"), `${t.course} should detect 🔥/必考/口述必考 questions`);
    if (t.checkDeterministicIdPrefix) {
      assert.ok(qs[0].id.startsWith(t.checkDeterministicIdPrefix), `${t.course} unexpected ID prefix: ${qs[0].id}`);
      const qsAgain = parseQuestionBank(t.markdown, t.course);
      assert.equal(qs[0].id, qsAgain[0].id, `${t.course} question ID must be deterministic`);
    }
  }

  // Verify all 8 question types, all 3 priority levels, and letter-prefixed IDs were covered
  for (const sec of ["名词解释", "选择题", "判断题", "填空题", "简答题", "计算题", "论述题", "材料分析题"]) {
    assert.ok(seenSections.has(sec), `Expected question type ${sec} to be covered`);
  }
  for (const prio of ["must", "high", "normal"]) {
    assert.ok(seenPriorities.has(prio), `Expected priority ${prio} to be covered`);
  }
  assert.equal(seenLetterPrefix, true, "Expected letter-prefixed question ID (e.g. F1, A1) to be parsed");
});

test("parseMockExamMeta extracts duration, both fullScore regex forms, negative-lookahead safety, and sections", () => {
  const mockA = [
    "# 操作系统 · 全真模拟卷",
    "| 闭卷 | 120 分钟 | **100 分** | 分布 |",
    "## 一、名词解释",
    "## 二、单项选择题",
    "## 三、判断题",
    "## 四、简答题",
    "## 五、计算题",
  ].join("\n");
  const metaA = parseMockExamMeta(mockA);
  assert.equal(metaA.durationMinutes, 120);
  assert.equal(metaA.fullScore, 100);
  assert.equal(metaA.sections.length, 5);

  const mockB = [
    "# 自定义模拟卷",
    "> 建议用时：90 分钟 ｜ 满分：150 分",
    "## 一、选择题",
    "## 二、判断题",
    "## 三、简答题",
    "## 四、材料分析题",
  ].join("\n");
  const metaB = parseMockExamMeta(mockB);
  assert.equal(metaB.durationMinutes, 90);
  assert.equal(metaB.fullScore, 150);
  assert.equal(metaB.sections.length, 4);

  // Ensure "120 分钟" is NOT misread as fullScore via (?!钟) lookahead
  const mockNoScore = "# 仅时长模拟卷\n考试时长 **120 分钟**\n## 一、简答题\n";
  const metaNoScore = parseMockExamMeta(mockNoScore);
  assert.equal(metaNoScore.durationMinutes, 120);
  assert.equal(metaNoScore.fullScore, 100);
  assert.deepEqual(metaNoScore.sections, ["一、简答题"]);

  // Default fallback on empty input
  const metaEmpty = parseMockExamMeta("");
  assert.deepEqual(metaEmpty, { durationMinutes: 120, fullScore: 100, sections: [] });
});

const vaultReview = process.env.STUDY_HUB_VAULT_REVIEW_DIR || "";
const vaultReviewSkip = !vaultReview || !fs.existsSync(vaultReview)
  ? "STUDY_HUB_VAULT_REVIEW_DIR not set or not found"
  : false;

test("optional real Vault smoke check when STUDY_HUB_VAULT_REVIEW_DIR is provided", { skip: vaultReviewSkip }, () => {
  const courseDirs = fs.readdirSync(vaultReview, { withFileTypes: true })
    .filter(d => d.isDirectory() && d.name !== "data" && d.name !== "归档");

  for (const dir of courseDirs) {
    const qDir = path.join(vaultReview, dir.name, "questions");
    if (!fs.existsSync(qDir)) continue;
    const files = fs.readdirSync(qDir);
    const bankFile = files.find(f => f.includes("刷题总汇") && f.endsWith(".md"));
    if (bankFile) {
      const md = fs.readFileSync(path.join(qDir, bankFile), "utf8");
      const qs = parseQuestionBank(md, dir.name);
      assert.ok(qs.length > 0, `${dir.name} should parse > 0 questions`);
      for (const q of qs) {
        assert.ok(q.id && q.stem.length > 0 && q.answer.length > 0 && q.section);
        assert.ok(["must", "high", "normal"].includes(q.priority));
      }
    }
    const mockFile = files.find(f => f.includes("全真模拟卷") && f.endsWith(".md"));
    if (mockFile) {
      const md = fs.readFileSync(path.join(qDir, mockFile), "utf8");
      const meta = parseMockExamMeta(md);
      assert.ok(meta.durationMinutes > 0 && meta.fullScore > 0);
    }
  }
});

test("parseQuestionBank preserves inline code in ###/#### headers, ignores non-success callouts, and auto-flushes after answer", () => {
  const md = [
    "## 一、简答题",
    "",
    "### 1. 🔥 必考｜`Q235AF` 钢材在 `____` 构件中的应用 `[口述]`",
    "> [!info] 提示",
    "> 这段提示属于题干上下文，不应被当作答案。",
    "> [!note] 补充说明",
    "> 仍属题干。",
    "> [!tip] 答题技巧",
    "> 仍属题干。",
    "> [!abstract] 摘要",
    "> 仍属题干。",
    "> [!success]- 点击查看答案",
    "> 答案第一段。",
    ">",
    "> 答案第二段。",
    "紧随答案后的非引用正文行应触发自动 flush，不能污染下一题或答案。",
    "",
    "#### 2. ⭐ 高频｜`C30` 混凝土配合比 `[计算]`",
    "> [!success]+ 参考答案",
    "> 水灰比需满足耐久性要求。",
    "",
    "**3. 🔥 必考 `[核心]`** 判定 `Na2CO3` 与 `____` 的反应",
    "> [!success]- 点击查看答案",
    "> 生成碳酸氢钠。",
  ].join("\n");

  const qs = parseQuestionBank(md, "测试课程");
  assert.equal(qs.length, 3);

  assert.equal(qs[0].number, "1");
  assert.equal(qs[0].priority, "must");
  assert.deepEqual(qs[0].tags, ["口述"]);
  assert.ok(qs[0].stem.includes("`Q235AF`"), "must preserve `Q235AF` inline code in ### header");
  assert.ok(qs[0].stem.includes("`____`"), "must preserve `____` inline code in ### header");
  assert.ok(qs[0].stem.includes("[!info]"), "must keep [!info] callout inside stem");
  assert.ok(qs[0].stem.includes("[!note]"), "must keep [!note] callout inside stem");
  assert.ok(qs[0].stem.includes("[!tip]"), "must keep [!tip] callout inside stem");
  assert.ok(qs[0].stem.includes("[!abstract]"), "must keep [!abstract] callout inside stem");
  assert.equal(qs[0].answer, "答案第一段。\n\n答案第二段。");

  assert.equal(qs[1].number, "2");
  assert.equal(qs[1].priority, "high");
  assert.deepEqual(qs[1].tags, ["计算"]);
  assert.ok(qs[1].stem.includes("`C30`"), "must preserve `C30` inline code in #### header");
  assert.equal(qs[1].answer, "水灰比需满足耐久性要求。");

  assert.equal(qs[2].number, "3");
  assert.deepEqual(qs[2].tags, ["核心"]);
  assert.ok(qs[2].stem.includes("`Na2CO3`") && qs[2].stem.includes("`____`"));
  assert.equal(qs[2].answer, "生成碳酸氢钠。");
});

test("homework parser, toggle, tidyCompleted, addHomework and updateDue preserve standard Tasks format", () => {
  const sampleMd = [
    "# 作业索引",
    "",
    "## 待完成",
    "",
    "- [x] **计算机网络与通信｜思维导图**（考前交） 📅 2026-12-28 ✅ 2026-12-27",
    "- [ ] **数据结构｜[实验二](数据结构/实验二.md)**（待手写提交） 📅 2026-12-31",
    "- [ ] **概率论与数理统计｜实验五**（实验未完成，待补数据） 📅 2027-01-03",
    "",
    "## 已完成",
    "",
    "- [x] **数据结构｜实验一** ✅ 2026-12-23",
  ].join("\n");

  const parsed = parseHomeworkIndex(sampleMd);
  assert.equal(parsed.todo.length, 3);
  assert.equal(parsed.done.length, 1);
  assert.equal(parsed.todo[0].misplaced, true);
  assert.equal(parsed.todo[1].badges.some(b => b.label === "待手写"), true);
  assert.equal(parsed.todo[2].badges.some(b => b.label === "待补数据"), true);

  // Tidy completed moves misplaced item to ## 已完成 top
  const tidied = tidyCompletedInMd(sampleMd, "2026-12-28");
  assert.equal(tidied.movedCount, 1);
  const afterTidy = parseHomeworkIndex(tidied.content);
  assert.equal(afterTidy.todo.length, 2);
  assert.equal(afterTidy.done.length, 2);
  assert.equal(afterTidy.done[0].course, "计算机网络与通信");

  // Toggle an item to done moves it cleanly
  const toggled = toggleHomeworkInMd(tidied.content, afterTidy.todo[0].rawLine, true, "2026-12-28");
  assert.equal(toggled.changed, true);
  const afterToggle = parseHomeworkIndex(toggled.content);
  assert.equal(afterToggle.todo.length, 1);
  assert.equal(afterToggle.done.length, 3);
  assert.equal(afterToggle.done[0].doneDate, "2026-12-28");

  // Add new homework inserts sorted by due date
  const added = addHomeworkToMd(toggled.content, {
    course: "离散数学",
    title: "课程论文提纲",
    note: "待手写",
    due: "2026-12-30",
  });
  assert.equal(added.changed, true);
  const afterAdd = parseHomeworkIndex(added.content);
  assert.equal(afterAdd.todo.length, 2);
  assert.equal(afterAdd.todo[0].course, "离散数学");

  // Update due date
  const redated = updateHomeworkDueInMd(added.content, afterAdd.todo[0].rawLine, "2027-01-02");
  assert.equal(redated.changed, true);
  assert.ok(redated.content.includes("📅 2027-01-02"));
});

test("buildCalendarEvents merges exams, homeworks, and non-expired active/saved opportunities", () => {
  const exams = [
    { course: "数据结构", examDate: "2026-12-29", examType: "闭卷", examTime: "10:10-12:10", examRoom: "5-101", archivePath: "复习/数据结构/00_课程档案.md" },
    { course: "离散数学", examDate: "2027-01-04", examType: "开卷", examTime: "08:00-10:00", examRoom: "1-201", archivePath: "复习/离散数学/00_课程档案.md" },
  ];
  const hws = [
    { id: "hw-1", course: "数据结构", title: "实验二", due: "2026-12-31", completed: false, linkPath: "作业/数据结构/实验二.md" },
  ];
  const opps = [
    { id: "opp-1", name: "ITU 2027", direction: "竞赛奖项", status: "active", next_deadline: "2027-03-20" },
    { id: "opp-2", name: "已过期蓝桥杯", direction: "竞赛奖项", status: "saved", next_deadline: "2026-12-18" },
    { id: "opp-3", name: "已去除比赛", direction: "竞赛奖项", status: "dismissed", next_deadline: "2027-02-01" },
  ];

  const allEvs = buildCalendarEvents(exams, hws, opps, { today: "2026-12-28", mode: "all" });
  assert.equal(allEvs.length, 4); // 2 exams + 1 hw + 1 valid active opp (expired & dismissed filtered out!)
  assert.equal(allEvs.some(e => e.title === "已过期蓝桥杯"), false);
  assert.equal(allEvs.some(e => e.title === "已去除比赛"), false);

  const acadOnly = buildCalendarEvents(exams, hws, opps, { today: "2026-12-28", mode: "academic" });
  assert.equal(acadOnly.length, 3);
});

test("opportunity triage state machine & weekly hours snapshot transitions", () => {
  const opps = [
    { id: "opp-a", name: "竞赛A", status: "inbox", weekly_hours: [2.5, 4], user: {} },
    { id: "opp-b", name: "微项目B", status: "active", weekly_hours: [1.5, 2], user: {} },
  ];
  // Upper-bound weekly_hours[1] for opp-b => 2.0
  assert.equal(computeActiveWeeklyHours(opps), 2.0);

  const r1 = applyOpportunityAction(opps, "opp-a", "adopt", {}, "2026-12-28T17:00:00+08:00");
  assert.equal(r1.changed, true);
  // 2.0 + 4.0 = 6.0
  assert.equal(computeActiveWeeklyHours(r1.opportunities), 6.0);

  const r2 = applyOpportunityAction(r1.opportunities, "opp-a", "dismiss", { reason: "需组队" }, "2026-12-28T17:01:00+08:00");
  assert.equal(r2.opportunities[0].status, "dismissed");
  assert.equal(r2.opportunities[0].user.dismiss_reason, "需组队");

  // Unknown action is rejected safely
  const unknownRes = applyOpportunityAction(r2.opportunities, "opp-a", "non-existent-action", {}, "2026-12-28T17:02:00+08:00");
  assert.equal(unknownRes.changed, false);
  assert.equal(unknownRes.prevSnapshot, null);

  // Complete -> restore clears both dismiss_reason and completed_at
  const compRes = applyOpportunityAction(r2.opportunities, "opp-a", "complete", {}, "2026-12-28T17:03:00+08:00");
  assert.equal(compRes.opportunities[0].status, "completed");
  assert.equal(compRes.opportunities[0].user.completed_at, "2026-12-28T17:03:00+08:00");
  const restRes = applyOpportunityAction(compRes.opportunities, "opp-a", "restore", {}, "2026-12-28T17:04:00+08:00");
  assert.equal(restRes.opportunities[0].status, "inbox");
  assert.equal(restRes.opportunities[0].user.dismiss_reason, null);
  assert.equal(restRes.opportunities[0].user.completed_at, null);
});

test("computeActiveWeeklyHours handles custom override, missing upper bound, and scalar values", () => {
  const opps = [
    { id: "1", status: "active", weekly_hours: [1, 3.5], user: {} },
    { id: "2", status: "active", weekly_hours: [2.5], user: {} },
    { id: "3", status: "active", weekly_hours: [4, 6], user: { custom_weekly_hours: 0 } },
    { id: "4", status: "active", weekly_hours: 1.5, user: {} },
    { id: "5", status: "saved", weekly_hours: [5, 10], user: {} },
  ];
  assert.equal(computeActiveWeeklyHours(opps), 7.5);
});

test("isExamFinished respects same-day exam end time and missing examDate", () => {
  const afterExam = new Date(2026, 11, 28, 17, 40);
  const duringExam = new Date(2026, 11, 28, 15, 0);
  assert.equal(isExamFinished("2026-12-28", "14:00–16:00", afterExam), true);
  assert.equal(isExamFinished("2026-12-28", "14:00–16:00", duringExam), false);
  assert.equal(isExamFinished("2026-12-29", "10:10–12:10", afterExam), false);
  assert.equal(isExamFinished(null, "", afterExam), false);
});

test("homework mutations auto-create missing sections before moving lines", () => {
  const onlyTodo = [
    "# 作业索引",
    "",
    "## 待完成",
    "",
    "- [ ] **数据结构｜实验报告** 📅 2026-12-30",
    "- [x] **离散数学｜章节梳理**",
  ].join("\n");

  const doneRes = toggleHomeworkInMd(
    onlyTodo,
    { lineIndex: 4, rawLine: "- [ ] **数据结构｜实验报告** 📅 2026-12-30" },
    true,
    "2026-12-28"
  );
  assert.equal(doneRes.changed, true);
  const parsedAfterToggle = parseHomeworkIndex(doneRes.content);
  assert.equal(parsedAfterToggle.done.length, 1);
  assert.equal(parsedAfterToggle.done[0].title, "实验报告");

  const tidyRes = tidyCompletedInMd(doneRes.content, "2026-12-28");
  assert.equal(tidyRes.movedCount, 1);
  const parsedAfterTidy = parseHomeworkIndex(tidyRes.content);
  assert.equal(parsedAfterTidy.todo.length, 0);
  assert.equal(parsedAfterTidy.done.length, 2);

  const onlyDone = [
    "# 作业索引",
    "",
    "## 已完成",
    "",
    "- [x] **离散数学｜章节梳理** ✅ 2026-12-28",
  ].join("\n");
  const reopenRes = toggleHomeworkInMd(
    onlyDone,
    { lineIndex: 4, rawLine: "- [x] **离散数学｜章节梳理** ✅ 2026-12-28" },
    false,
    "2026-12-28"
  );
  assert.equal(reopenRes.changed, true);
  const parsedReopen = parseHomeworkIndex(reopenRes.content);
  assert.equal(parsedReopen.todo.length, 1);
  assert.equal(parsedReopen.done.length, 0);
});

test("addHomeworkToMd rejects invalid fields and link/note/due payloads", () => {
  const baseMd = "# 作业索引\n\n## 待完成\n\n## 已完成\n";
  const badPayloads = [
    { course: "数据结构", title: "" },
    { course: "数据**结构", title: "实验一" },
    { course: "数据｜结构", title: "实验一" },
    { course: "数据|结构", title: "实验一" },
    { course: "数据[结构]", title: "实验一" },
    { course: "数据\n结构", title: "实验一" },
    { course: "数据结构", title: "实验**一" },
    { course: "数据结构", title: "实验[一]" },
    { course: "数据结构", title: "实验｜一" },
    { course: "数据结构", title: "实验\n一" },
    { course: "数据结构", title: "实验一", linkPath: "a[b].md" },
    { course: "数据结构", title: "实验一", linkPath: "a(b).md" },
    { course: "数据结构", title: "实验一", linkPath: "a\nb.md" },
    { course: "数据结构", title: "实验一", note: "line1\nline2" },
    { course: "数据结构", title: "实验一", note: "bad**note" },
    { course: "数据结构", title: "实验一", due: "2026-13-45" },
    { course: "数据结构", title: "实验一", due: "not-a-date" },
  ];

  for (const payload of badPayloads) {
    const res = addHomeworkToMd(baseMd, payload);
    assert.equal(res.changed, false, `Expected rejection for ${JSON.stringify(payload)}`);
    assert.equal(res.content, baseMd);
    assert.ok(typeof res.error === "string" && res.error.length > 0, `Expected error reason for ${JSON.stringify(payload)}`);
  }
});

test("homework lineIndex + rawLine disambiguates duplicates, clears due date, enforces top-level tasks, and preserves CRLF + BOM", () => {
  const dupLine = "- [ ] **数据结构｜重复任务** 📅 2026-12-31";
  const crlfBomMd = "\uFEFF" + [
    "# 作业索引",
    "",
    "## 待完成",
    "",
    dupLine,
    "  - [ ] 缩进子任务不应被当作顶层作业",
    "  - [x] 缩进已完成子任务不应被整理",
    dupLine,
    "",
    "## 已完成",
    "",
  ].join("\r\n");

  const parsed = parseHomeworkIndex(crlfBomMd);
  assert.equal(parsed.todo.length, 2, "indented subtasks must not be parsed as top-level tasks");
  assert.equal(parsed.todo[0].lineIndex, 4);
  assert.equal(parsed.todo[1].lineIndex, 7);

  // Exact lineIndex targets only the second duplicate and preserves BOM + CRLF
  const cleared = updateHomeworkDueInMd(crlfBomMd, { lineIndex: 7, rawLine: dupLine }, "");
  assert.equal(cleared.changed, true);
  assert.ok(cleared.content.startsWith("\uFEFF"), "BOM must be preserved");
  assert.ok(cleared.content.includes("\r\n") && !/(?<!\r)\n/.test(cleared.content), "CRLF must be preserved");
  const afterClear = parseHomeworkIndex(cleared.content);
  assert.equal(afterClear.todo[0].due, "2026-12-31");
  assert.equal(afterClear.todo[1].due, null);

  // Also test clearing via null
  const clearedNull = updateHomeworkDueInMd(cleared.content, { lineIndex: 4, rawLine: dupLine }, null);
  assert.equal(clearedNull.changed, true);
  assert.equal(parseHomeworkIndex(clearedNull.content).todo[0].due, null);

  // Shifted lineIndex when duplicate rawLines exist must abort with error: "ambiguous"
  const ambToggle = toggleHomeworkInMd(crlfBomMd, { lineIndex: 99, rawLine: dupLine }, true, "2026-12-28");
  assert.equal(ambToggle.changed, false);
  assert.equal(ambToggle.error, "ambiguous");
  assert.equal(ambToggle.content, crlfBomMd);

  const ambDue = updateHomeworkDueInMd(crlfBomMd, { lineIndex: 99, rawLine: dupLine }, "2027-01-05");
  assert.equal(ambDue.changed, false);
  assert.equal(ambDue.error, "ambiguous");

  // Shifted lineIndex when rawLine is unique still succeeds
  const uniqueAfterClear = cleared.content;
  const shiftedOk = toggleHomeworkInMd(uniqueAfterClear, { lineIndex: 0, rawLine: dupLine }, true, "2026-12-28");
  assert.equal(shiftedOk.changed, true);
  assert.ok(shiftedOk.content.startsWith("\uFEFF"));
  assert.ok(!/(?<!\r)\n/.test(shiftedOk.content));

  // tidyCompletedInMd ignores indented - [x] subtasks and preserves CRLF + BOM
  const tidied = tidyCompletedInMd(crlfBomMd, "2026-12-28");
  assert.equal(tidied.movedCount, 0);

  // addHomeworkToMd preserves CRLF + BOM
  const added = addHomeworkToMd(crlfBomMd, { course: "离散数学", title: "新作业", due: "2026-12-29" });
  assert.equal(added.changed, true);
  assert.ok(added.content.startsWith("\uFEFF"));
  assert.ok(!/(?<!\r)\n/.test(added.content));
});

test("matchHomeworkCourse, isSafeExternalUrl, getMockElapsedSec, localIsoNow, and isOppDeadlineExpired", () => {
  // matchHomeworkCourse: exact courseKey or displayName, never substring
  const courseMeta = { courseKey: "操作系统", displayName: "操作系统（闭卷）" };
  assert.equal(matchHomeworkCourse("操作系统", courseMeta), true);
  assert.equal(matchHomeworkCourse(" 操作系统（闭卷） ", courseMeta), true);
  assert.equal(matchHomeworkCourse("操作", courseMeta), false);
  assert.equal(matchHomeworkCourse("操作系统原理与实践", courseMeta), false);
  assert.equal(matchHomeworkCourse("", courseMeta), false);

  // isSafeExternalUrl
  assert.equal(isSafeExternalUrl("https://example.com/a?b=1"), true);
  assert.equal(isSafeExternalUrl("HTTP://example.com"), true);
  assert.equal(isSafeExternalUrl("  https://foo.bar "), true);
  assert.equal(isSafeExternalUrl("javascript:alert(1)"), false);
  assert.equal(isSafeExternalUrl("data:text/html,<script>"), false);
  assert.equal(isSafeExternalUrl("file:///C:/test"), false);
  assert.equal(isSafeExternalUrl("obsidian://open?vault=x"), false);
  assert.equal(isSafeExternalUrl(""), false);
  assert.equal(isSafeExternalUrl(null), false);

  // getMockElapsedSec
  assert.equal(getMockElapsedSec(null, 10000), 0);
  assert.equal(getMockElapsedSec({ active: false, running: true, startedAt: 1000 }, 10000), 0);
  assert.equal(getMockElapsedSec({ active: true, running: true, pausedElapsed: 30, startedAt: 10000 }, 25500), 45);
  assert.equal(getMockElapsedSec({ active: true, running: false, pausedElapsed: 120, startedAt: 10000 }, 99999), 120);
  assert.equal(getMockElapsedSec({ active: true, running: true, pausedElapsed: 0, startedAt: 50000 }, 10000), 0);

  // localIsoNow
  const sampleDate = new Date(2026, 11, 28, 22, 45, 9);
  const iso = localIsoNow(sampleDate);
  assert.match(iso, /^2026-12-28T22:45:09[+-]\d{2}:\d{2}$/);
  assert.equal(new Date(iso).getTime(), sampleDate.getTime());

  // isOppDeadlineExpired
  assert.equal(
    isOppDeadlineExpired({ status: "inbox", deadlines: [{ date: "2026-12-20", required: true }] }, "2026-12-28"),
    true
  );
  assert.equal(
    isOppDeadlineExpired({ status: "saved", deadlines: [{ date: "2026-12-20" }, { date: "2027-01-10", required: false }] }, "2026-12-28"),
    true
  );
  assert.equal(
    isOppDeadlineExpired({ status: "inbox", deadlines: [{ date: "2026-12-20", required: false }, { date: "2027-01-10", required: true }] }, "2026-12-28"),
    false
  );
  assert.equal(
    isOppDeadlineExpired({ status: "inbox", deadlines: [{ date: "2026-12-20", required: false }, { date: "2026-12-25", required: false }] }, "2026-12-28"),
    true
  );
  assert.equal(
    isOppDeadlineExpired({ status: "active", deadlines: [{ date: "2026-12-20", required: true }] }, "2026-12-28"),
    false
  );
  assert.equal(
    isOppDeadlineExpired({ status: "inbox", next_deadline: "2026-12-20" }, "2026-12-28"),
    true
  );
});

test("toggleHomeworkInMd returns exact newLineIndex in target section even when an identical line exists earlier", () => {
  const md = [
    "# 作业索引",
    "",
    "## 待完成",
    "",
    "- [x] **数据结构｜重名实验** ✅ 2026-12-28",
    "- [ ] **数据结构｜重名实验**",
    "",
    "## 已完成",
    "",
    "- [x] **离散数学｜旧任务** ✅ 2026-12-20",
  ].join("\n");

  const res = toggleHomeworkInMd(
    md,
    { lineIndex: 5, rawLine: "- [ ] **数据结构｜重名实验**" },
    true,
    "2026-12-28"
  );
  assert.equal(res.changed, true);
  assert.equal(res.newLine, "- [x] **数据结构｜重名实验** ✅ 2026-12-28");

  const outLines = res.content.split("\n");
  const doneHeadingIdx = outLines.findIndex(l => /^##\s+已完成/.test(l));
  assert.ok(doneHeadingIdx >= 0);
  assert.ok(
    res.newLineIndex > doneHeadingIdx,
    `newLineIndex (${res.newLineIndex}) must point into ## 已完成 (> ${doneHeadingIdx}), not the earlier duplicate in ## 待完成`
  );
  assert.equal(outLines[res.newLineIndex], res.newLine);

  // Reverse direction when ## 已完成 precedes ## 待完成 and holds an identical unchecked line
  const reversedOrderMd = [
    "# 作业索引",
    "",
    "## 已完成",
    "",
    "- [ ] **数据结构｜重名实验**",
    "- [x] **数据结构｜重名实验** ✅ 2026-12-28",
    "",
    "## 待完成",
    "",
    "- [ ] **离散数学｜现有待办**",
  ].join("\n");

  const revRes = toggleHomeworkInMd(
    reversedOrderMd,
    { lineIndex: 5, rawLine: "- [x] **数据结构｜重名实验** ✅ 2026-12-28" },
    false,
    "2026-12-28"
  );
  assert.equal(revRes.changed, true);
  const revLines = revRes.content.split("\n");
  const todoHeadingIdx = revLines.findIndex(l => /^##\s+待完成/.test(l));
  assert.ok(
    revRes.newLineIndex > todoHeadingIdx,
    `newLineIndex (${revRes.newLineIndex}) must point into ## 待完成 (> ${todoHeadingIdx})`
  );
  assert.equal(revLines[revRes.newLineIndex], revRes.newLine);
});

test("computeActiveWeeklyHours and applyOpportunityAction guard against NaN, Infinity, and out-of-range [0, 20] custom_weekly_hours", () => {
  // Non-finite custom_weekly_hours / weekly_hours must not leak NaN or Infinity into sum
  const opps = [
    { id: "inf-custom", status: "active", weekly_hours: [1, 2], user: { custom_weekly_hours: Infinity } },
    { id: "nan-custom", status: "active", weekly_hours: [1, 3], user: { custom_weekly_hours: NaN } },
    { id: "neg-custom", status: "active", weekly_hours: [1, 1.5], user: { custom_weekly_hours: -1 } },
    { id: "inf-hi", status: "active", weekly_hours: [1, Infinity], user: {} },
    { id: "valid", status: "active", weekly_hours: [1, 2.5], user: {} },
  ];
  assert.equal(computeActiveWeeklyHours(opps), 9.0);

  // applyOpportunityAction update-meta rejects NaN, Infinity, -0.1, 20.1 while preserving prior custom_weekly_hours
  let base = [{ id: "o1", status: "active", weekly_hours: [2, 4], user: { custom_weekly_hours: 3.0 } }];
  for (const badVal of [NaN, Infinity, -Infinity, -0.1, 20.1]) {
    const res = applyOpportunityAction(base, "o1", "update-meta", { custom_weekly_hours: badVal });
    assert.equal(res.opportunities[0].user.custom_weekly_hours, 3.0, `Expected ${String(badVal)} to be rejected`);
  }

  // Valid boundary values [0, 20] and null are accepted
  const r0 = applyOpportunityAction(base, "o1", "update-meta", { custom_weekly_hours: 0 });
  assert.equal(r0.opportunities[0].user.custom_weekly_hours, 0);
  const r20 = applyOpportunityAction(r0.opportunities, "o1", "update-meta", { custom_weekly_hours: 20 });
  assert.equal(r20.opportunities[0].user.custom_weekly_hours, 20);
  const rNull = applyOpportunityAction(r20.opportunities, "o1", "update-meta", { custom_weekly_hours: null });
  assert.equal(rNull.opportunities[0].user.custom_weekly_hours, null);
});

test("normalizeDateStr handles strings, native Date (UTC midnight & local), Luxon, Moment, and invalid inputs", () => {
  // Strings
  assert.equal(normalizeDateStr("2026-12-31"), "2026-12-31");
  assert.equal(normalizeDateStr("2026/1/5"), "2026-01-05");
  assert.equal(normalizeDateStr("2026.03.09"), "2026-03-09");
  assert.equal(normalizeDateStr("2024-02-29"), "2024-02-29");
  assert.equal(normalizeDateStr("2000-02-29"), "2000-02-29");
  assert.equal(normalizeDateStr("1900-02-29"), null);
  assert.equal(normalizeDateStr("2026-02-29"), null);
  assert.equal(normalizeDateStr("2026-02-30"), null);
  assert.equal(normalizeDateStr("2026-02-31"), null);
  assert.equal(normalizeDateStr("2026-04-31"), null);
  assert.equal(normalizeDateStr("2026-13-45"), null);
  assert.equal(normalizeDateStr("2026/0/10"), null);
  assert.equal(normalizeDateStr("2026-01-00"), null);
  assert.equal(normalizeDateStr("not-a-date"), null);

  // Native Date: UTC midnight preserves UTC calendar day across all timezones
  assert.equal(normalizeDateStr(new Date("2026-12-31T00:00:00.000Z")), "2026-12-31");
  assert.equal(normalizeDateStr(new Date("2027-01-01T00:00:00.000Z")), "2027-01-01");

  // Native Date: non-UTC-midnight uses local YYYY-MM-DD
  const localDt = new Date(2026, 11, 31, 14, 30, 0);
  assert.equal(normalizeDateStr(localDt), "2026-12-31");
  // Even near local midnight where UTC differs if offset != 0
  const localLate = new Date(2026, 11, 31, 23, 30, 15);
  assert.equal(normalizeDateStr(localLate), "2026-12-31");

  // Invalid Date
  assert.equal(normalizeDateStr(new Date("invalid")), null);

  // Luxon DateTime mock
  assert.equal(normalizeDateStr({ isValid: true, toFormat: fmt => (fmt === "yyyy-MM-dd" ? "2026-12-31" : "") }), "2026-12-31");
  assert.equal(normalizeDateStr({ isValid: false, toFormat: () => "2026-12-31" }), null);
  assert.equal(normalizeDateStr({ toFormat: () => "not-a-date" }), null);
  assert.equal(normalizeDateStr({ toFormat: () => "2026-02-30" }), null);

  // Moment mock
  assert.equal(normalizeDateStr({ isValid: () => true, format: fmt => (fmt === "YYYY-MM-DD" ? "2026-11-08" : "") }), "2026-11-08");
  assert.equal(normalizeDateStr({ isValid: () => false, format: () => "2026-11-08" }), null);
  assert.equal(normalizeDateStr({ format: () => "garbage-output" }), null);
  assert.equal(normalizeDateStr({ format: () => "2026-02-30" }), null);

  // Empty / non-date primitives
  assert.equal(normalizeDateStr(null), null);
  assert.equal(normalizeDateStr(undefined), null);
  assert.equal(normalizeDateStr(""), null);
  assert.equal(normalizeDateStr(20261231), null);
});

test("parseYMD and diffDays reject invalid calendar dates while preserving non-anchored valid inputs", () => {
  // Invalid calendar dates (Issue #40)
  assert.equal(parseYMD("2026-02-31"), null);
  assert.equal(parseYMD("2026-02-29"), null);
  assert.equal(parseYMD("1900-02-29"), null);
  assert.equal(parseYMD("2026-04-31"), null);
  assert.equal(parseYMD("2026-13-01"), null);
  assert.equal(parseYMD("2026-00-10"), null);
  assert.equal(parseYMD("2026-01-00"), null);
  assert.equal(parseYMD("2026-02-31T10:00:00+08:00"), null);
  assert.equal(parseYMD("not-a-date"), null);
  assert.equal(parseYMD(""), null);
  assert.equal(parseYMD(null), null);

  // Valid leap year dates
  const leap2024 = parseYMD("2024-02-29");
  assert.ok(leap2024 instanceof Date);
  assert.equal(leap2024.getFullYear(), 2024);
  assert.equal(leap2024.getMonth(), 1);
  assert.equal(leap2024.getDate(), 29);

  const leap2000 = parseYMD("2000-02-29");
  assert.ok(leap2000 instanceof Date);
  assert.equal(leap2000.getFullYear(), 2000);
  assert.equal(leap2000.getMonth(), 1);
  assert.equal(leap2000.getDate(), 29);

  // Non-anchored valid timestamp string
  const ts = parseYMD("2026-12-31T10:00:00+08:00");
  assert.ok(ts instanceof Date);
  assert.equal(ts.getFullYear(), 2026);
  assert.equal(ts.getMonth(), 11);
  assert.equal(ts.getDate(), 31);

  // diffDays propagates invalid calendar dates as null
  assert.equal(diffDays("2026-02-31", "2026-03-01"), null);
  assert.equal(diffDays("2026-03-01", "2026-02-31"), null);
  assert.equal(diffDays("2024-03-01", "2024-02-29"), 1);
});

test("parseHomeworkIndex parses unbolded Tasks lines with course, Markdown links, notes, badges, and supports round-trip edits", () => {
  const md = [
    "# 作业索引",
    "",
    "## 待完成",
    "",
    "- [ ] [实验二](数据结构/实验二.md) 📅 2026-12-31",
    "- [ ] 数据结构｜[实验二](数据结构/实验二.md)（待手写提交） 📅 2026-12-31",
    "- [ ] 离散数学 | [复习提纲](离散/提纲.md) (含手绘) 📅 2027-01-02",
    "- [ ] 前缀 [实验二](数据结构/实验二.md) 📅 2026-12-31",
    "- [ ] 实验三（待补数据） 📅 2027-01-03",
    "- [ ] 操作系统 | 实验四 (待手写)",
    "- [ ] 数据结构｜实验二（参考 [说明](docs/readme.md)） 📅 2026-12-31",
    "- [ ] 数据结构｜实验二 (参考 [说明](docs/readme.md)) 📅 2026-12-31",
    "- [ ] 数据结构｜[实验二](数据结构/实验二.md)（参考 [说明](docs/readme.md)） 📅 2026-12-31",
    "- [ ] 实验五（A|B） 📅 2027-01-05",
    "- [ ] [实验六（加餐）](数据结构/实验六.md) 📅 2027-01-06",
    "",
    "## 已完成",
    "",
  ].join("\n");

  const { todo } = parseHomeworkIndex(md);
  assert.equal(todo.length, 11);

  // 0: bare Markdown link
  assert.equal(todo[0].course, "未分类");
  assert.equal(todo[0].title, "实验二");
  assert.equal(todo[0].linkPath, "作业/数据结构/实验二.md");
  assert.equal(todo[0].due, "2026-12-31");
  assert.equal(todo[0].note, "");
  assert.deepEqual(todo[0].badges, []);

  // 1: course + full-width pipe + Markdown link + full-width note + badge
  assert.equal(todo[1].course, "数据结构");
  assert.equal(todo[1].title, "实验二");
  assert.equal(todo[1].linkPath, "作业/数据结构/实验二.md");
  assert.equal(todo[1].due, "2026-12-31");
  assert.equal(todo[1].note, "待手写提交");
  assert.equal(todo[1].badges.some(b => b.label === "待手写"), true);

  // 2: ASCII pipe + Markdown link + ASCII note + badge
  assert.equal(todo[2].course, "离散数学");
  assert.equal(todo[2].title, "复习提纲");
  assert.equal(todo[2].linkPath, "作业/离散/提纲.md");
  assert.equal(todo[2].due, "2027-01-02");
  assert.equal(todo[2].note, "含手绘");
  assert.equal(todo[2].badges.some(b => b.label === "含手绘"), true);

  // 3: prefix text before Markdown link
  assert.equal(todo[3].course, "未分类");
  assert.equal(todo[3].title, "实验二");
  assert.equal(todo[3].linkPath, "作业/数据结构/实验二.md");
  assert.equal(todo[3].note, "");

  // 4: plain text with full-width note
  assert.equal(todo[4].course, "未分类");
  assert.equal(todo[4].title, "实验三");
  assert.equal(todo[4].linkPath, null);
  assert.equal(todo[4].note, "待补数据");
  assert.equal(todo[4].badges.some(b => b.label === "待补数据"), true);

  // 5: course + ASCII pipe + plain text + ASCII note
  assert.equal(todo[5].course, "操作系统");
  assert.equal(todo[5].title, "实验四");
  assert.equal(todo[5].linkPath, null);
  assert.equal(todo[5].note, "待手写");
  assert.equal(todo[5].due, null);
  assert.equal(todo[5].badges.some(b => b.label === "待手写"), true);

  // 6: link inside full-width note must NOT be captured as task link/title
  assert.equal(todo[6].course, "数据结构");
  assert.equal(todo[6].title, "实验二");
  assert.equal(todo[6].linkPath, null);
  assert.equal(todo[6].note, "参考 [说明](docs/readme.md)");

  // 7: link inside ASCII note must NOT be captured as task link/title
  assert.equal(todo[7].course, "数据结构");
  assert.equal(todo[7].title, "实验二");
  assert.equal(todo[7].linkPath, null);
  assert.equal(todo[7].note, "参考 [说明](docs/readme.md)");

  // 8: task has own link AND note also contains a link
  assert.equal(todo[8].course, "数据结构");
  assert.equal(todo[8].title, "实验二");
  assert.equal(todo[8].linkPath, "作业/数据结构/实验二.md");
  assert.equal(todo[8].note, "参考 [说明](docs/readme.md)");

  // 9: pipe inside trailing note does not split course
  assert.equal(todo[9].course, "未分类");
  assert.equal(todo[9].title, "实验五");
  assert.equal(todo[9].note, "A|B");

  // 10: full-width parens inside link label do not trigger note split
  assert.equal(todo[10].course, "未分类");
  assert.equal(todo[10].title, "实验六（加餐）");
  assert.equal(todo[10].linkPath, "作业/数据结构/实验六.md");
  assert.equal(todo[10].note, "");

  // Round-trip updateHomeworkDueInMd + toggleHomeworkInMd on unbolded lines
  const redated = updateHomeworkDueInMd(md, todo[1], "2027-01-10");
  assert.equal(redated.changed, true);
  const parsedRedated = parseHomeworkIndex(redated.content);
  assert.equal(parsedRedated.todo[1].due, "2027-01-10");
  assert.equal(parsedRedated.todo[1].course, "数据结构");
  assert.equal(parsedRedated.todo[1].title, "实验二");

  const toggled = toggleHomeworkInMd(redated.content, parsedRedated.todo[1], true, "2027-01-08");
  assert.equal(toggled.changed, true);
  const parsedToggled = parseHomeworkIndex(toggled.content);
  assert.equal(parsedToggled.done.length, 1);
  assert.equal(parsedToggled.done[0].completed, true);
  assert.equal(parsedToggled.done[0].course, "数据结构");
  assert.equal(parsedToggled.done[0].title, "实验二");
  assert.equal(parsedToggled.done[0].due, "2027-01-10");
  assert.equal(parsedToggled.done[0].doneDate, "2027-01-08");
  assert.equal(parsedToggled.done[0].note, "待手写提交");
});

test("parseQuestionBank avoids Q_HEAD_BOLD quadratic ReDoS and matches bold header edge cases", () => {
  const evilLine = "**1." + " ".repeat(4000);
  const evilMd = `## 一、简答题\n${evilLine}\n> [!success]- 答案\n> 不应匹配为题目\n`;
  const t0 = performance.now();
  const evilQs = parseQuestionBank(evilMd, "压力测试");
  const elapsedMs = performance.now() - t0;
  assert.equal(evilQs.length, 0);
  assert.ok(elapsedMs < 5, `Expected < 5ms for pathological line, got ${elapsedMs.toFixed(2)}ms`);

  const edgeMd = [
    "## 一、简答题",
    "**1. ** title",
    "> [!success]- 答案",
    "> 空格元数据题",
    "",
    "**2.** 无内容不应匹配",
    "> [!success]- 答案",
    "> 跳过",
    "",
    "**3.**foo** 尾部说明",
    "> [!success]- 答案",
    "> 双星号内嵌题",
    "",
    "**4. 🔥 必考 `[核心]`** 判定 `Na2CO3` 与 `____`",
    "> [!success]- 答案",
    "> 内联反引号题",
  ].join("\n");
  const edgeQs = parseQuestionBank(edgeMd, "边界");
  assert.equal(edgeQs.length, 3);
  assert.equal(edgeQs[0].number, "1");
  assert.equal(edgeQs[0].stem, "title");
  assert.equal(edgeQs[1].number, "3");
  assert.equal(edgeQs[1].stem, "**foo 尾部说明");
  assert.equal(edgeQs[2].number, "4");
  assert.deepEqual(edgeQs[2].tags, ["核心"]);
  assert.equal(edgeQs[2].stem, "判定 `Na2CO3` 与 `____`");
});

test("integer Gregorian date helpers match prior semantics on leap years, boundaries, and timestamps", () => {
  // Leap years and century rules
  assert.equal(normalizeDateStr("2024-02-29"), "2024-02-29");
  assert.equal(normalizeDateStr("2025-02-29"), null);
  assert.equal(normalizeDateStr("2000-02-29"), "2000-02-29");
  assert.equal(normalizeDateStr("1900-02-29"), null);
  assert.equal(normalizeDateStr("0099-01-01"), null);
  assert.equal(normalizeDateStr("0100-01-01"), "0100-01-01");

  assert.equal(parseYMD("2025-02-29"), null);
  assert.equal(parseYMD("0099-01-01"), null);
  const y100 = parseYMD("0100-01-01");
  assert.ok(y100 instanceof Date);
  assert.equal(y100.getFullYear(), 100);
  assert.equal(y100.getMonth(), 0);
  assert.equal(y100.getDate(), 1);

  assert.equal(diffDays("2024-03-01", "2024-02-28"), 2);
  assert.equal(diffDays("2025-03-01", "2025-02-28"), 1);
  assert.equal(diffDays("2000-03-01", "2000-02-28"), 2);
  assert.equal(diffDays("1900-03-01", "1900-02-28"), 1);
  assert.equal(diffDays("2025-02-29", "2025-02-28"), null);
  assert.equal(diffDays("0099-01-01", "0100-01-01"), null);
  assert.equal(diffDays("0100-01-02", "0100-01-01"), 1);
  assert.equal(diffDays("2026-12-31T10:00:00+08:00", "2026-12-30"), 1);
  assert.equal(diffDays("2026-12-31", "2026-12-30T23:59:59+08:00"), 1);
});

test("tidyCompletedInMd preserves exact order on many misplaced items and handles large insertAtSectionTop batches", () => {
  const todoLines = [];
  for (let i = 0; i < 120; i++) {
    todoLines.push(`- [x] **课程A｜完成项${i}**`);
    if (i % 3 === 0) todoLines.push(`- [ ] **课程B｜待办项${i}**`);
  }
  const md = [
    "# 作业索引",
    "",
    "## 待完成",
    "",
    ...todoLines,
    "",
    "## 已完成",
    "",
    "- [x] **旧课程｜历史项** ✅ 2026-12-01",
  ].join("\n");

  const res = tidyCompletedInMd(md, "2026-12-31");
  assert.equal(res.movedCount, 120);
  const parsed = parseHomeworkIndex(res.content);
  assert.equal(parsed.todo.length, 40);
  assert.equal(parsed.done.length, 121);
  for (let i = 0; i < 120; i++) {
    assert.equal(parsed.done[i].title, `完成项${i}`);
    assert.equal(parsed.done[i].doneDate, "2026-12-31");
    assert.equal(res.moved[i].newLine, `- [x] **课程A｜完成项${i}** ✅ 2026-12-31`);
  }
  assert.equal(parsed.done[120].title, "历史项");

  // Large batch (>1000) exercises non-spread path in insertAtSectionTop
  const bigLines = ["# 作业索引", "## 已完成", "- [x] **旧**"];
  const batch = Array.from({ length: 1200 }, (_, i) => `- [x] **批${i}**`);
  const insertIdx = insertAtSectionTop(bigLines, /^##\s+已完成/, batch);
  assert.equal(insertIdx, 3);
  assert.equal(bigLines.length, 1204);
  assert.equal(bigLines[2], "");
  assert.equal(bigLines[3], "- [x] **批0**");
  assert.equal(bigLines[1202], "- [x] **批1199**");
  assert.equal(bigLines[1203], "- [x] **旧**");
});

test("detectEolAndBom, restoreEolAndBom, and splitCleanLines handle BOM, CRLF, LF, and bare CR identically", () => {
  const mixedBom = "\uFEFFline1\r\nline2\r\nline3\nline4";
  const meta = detectEolAndBom(mixedBom);
  assert.deepEqual(meta, { bom: true, eol: "\r\n" });
  const split = splitCleanLines(mixedBom);
  assert.deepEqual(split.meta, { bom: true, eol: "\r\n" });
  assert.deepEqual(split.lines, ["line1", "line2", "line3", "line4"]);
  const restored = restoreEolAndBom(split.lines.join("\n"), split.meta);
  assert.equal(restored, "\uFEFFline1\r\nline2\r\nline3\r\nline4");

  const bareCr = "a\rb\n";
  const bareSplit = splitCleanLines(bareCr);
  assert.deepEqual(bareSplit.meta, { bom: false, eol: "\n" });
  assert.deepEqual(bareSplit.lines, ["a\rb", ""]);
});

test("applyOpportunityAction preserves immutability, skips cloning on miss, and isolates prevSnapshot", () => {
  const checklist = [{ id: "c1", text: "准备材料", done: false }];
  const opp1 = { id: "o1", status: "inbox", weekly_hours: [1, 2], deadlines: [{ date: "2027-02-01", required: true }], user: { note: "原备注", checklist } };
  const opp2 = { id: "o2", status: "saved", weekly_hours: [2, 3], user: { note: "未改动" } };
  const list = [opp1, opp2];

  // Miss returns exact original array reference
  const miss = applyOpportunityAction(list, "missing-id", "adopt", {}, "2027-01-01T10:00:00+08:00");
  assert.equal(miss.changed, false);
  assert.equal(miss.opportunities, list);
  assert.equal(miss.prevSnapshot, null);

  // Hit clones array and only target + user; untouched item keeps reference
  const hit = applyOpportunityAction(list, "o1", "update-meta", {
    note: "新备注",
    checklist: [{ id: "c1", text: "准备材料", done: true }],
  }, "2027-01-01T10:01:00+08:00");
  assert.equal(hit.changed, true);
  assert.notEqual(hit.opportunities, list);
  assert.equal(hit.opportunities[1], opp2);
  assert.notEqual(hit.opportunities[0], opp1);
  assert.notEqual(hit.opportunities[0].user, opp1.user);
  assert.equal(opp1.user.note, "原备注");
  assert.equal(hit.opportunities[0].user.note, "新备注");

  // Mutating original checklist item or result checklist does not corrupt prevSnapshot
  checklist[0].done = true;
  assert.equal(hit.prevSnapshot.user.checklist[0].done, false);
  hit.opportunities[0].weekly_hours.push(9);
  assert.deepEqual(hit.prevSnapshot.weekly_hours, [1, 2]);
  hit.opportunities[0].deadlines[0].date = "2099-01-01";
  assert.equal(hit.prevSnapshot.deadlines[0].date, "2027-02-01");
});
