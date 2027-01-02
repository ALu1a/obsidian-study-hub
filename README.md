# Study Hub（学业与机会指挥台）

适用于 Obsidian 桌面端与移动端的一体化个人学业与机会管理插件（零外部运行时依赖，100% 基于 Obsidian Vault API）。

## 核心功能

- **总指挥台（Command Center）**：汇总统一 DDL 日历（考研客观节点、闭卷/开卷考试、待交作业、未过期机会）、考研周推进摘要、周工时预算仪表与快捷待分诊队列。
- **28 考研周度看板（Kaoyan Hub）**：基于单一事实源 `考研/data/kaoyan-state.json` 的「留 3 砍 3」轻看板——本周章节清单勾选与 `Full/Micro/Skip` 模式切换（直达 `Wxx_Exam.md` / `Wxx_Report.md` + 轻量复制上下文）、按章折叠的考纲深红/红/黄/绿灯树（含 Leitner 盒与 `paper_ref`），以及内置 `WIP ≤ 2` 温和护栏的下周待修队列。
- **复习刷题室（Review Deck）**：解析 Markdown 题库（支持多种标题层级与 8 类题型），提供重点筛选、挖空背诵、刷题进度持久化与全真模拟卷计时器。
- **作业看板（Homework Board）**：直接读写标准 Tasks 语法的 `作业/00-作业索引.md`，支持快速录入、修改截止日期、勾选自动归档与单步撤销。
- **机会分诊库（Opportunity Explorer）**：支持 6 态流转（待分诊/进行中/收藏/已完成/已屏蔽/已过期）、周工时上限提醒、方向筛选与历史简报归档浏览。
- **画像控制室（Profile Studio）**：在线调节周工时/费用上限、屏蔽词、加权标签、技能成长里程碑与下期临时指令，并审批数据驱动的画像演进提案。

## 目录结构

```text
.
├── build.mjs                 # 零依赖构建脚本（打包 dist/main.js 并可选同步到 Vault）
├── manifest.json             # Obsidian 插件清单
├── styles.css                # 插件样式表
├── package.json              # 构建与测试脚本入口
├── src/
│   ├── main.js               # 插件生命周期、视图注册与代码块处理器
│   ├── core.js               # 纯函数核心（题库解析、作业写回、日历归并、机会状态机）
│   ├── store.js              # 跨端数据层（纯 Obsidian Vault API）
│   ├── domPatch.js           # 零依赖 Keyed DOM Patch 与托管事件代理
│   ├── icons.js              # 内联线性 SVG 图标
│   └── views/                # 6 个核心视图模块 + shared.js 公共视图工具
├── tests/
│   ├── bundle.test.mjs       # 打包产物加载、六视图与刷题渲染冒烟、清单一致、CSS 平衡与移动端红线校验
│   ├── build.test.mjs        # 构建源码压缩的字面量保留、正则/除法与换行语义测试
│   ├── core.test.mjs         # 核心纯函数单元测试
│   ├── display-guards.test.mjs # 展示边界与异常日期守卫测试
│   ├── dom-patch.test.mjs    # Keyed DOM Patch、焦点保护与动效降级测试
│   ├── homework-board.test.mjs # 作业板交互、错位已完成项与回滚测试
│   ├── kaoyan.test.mjs       # 考研周度看板状态流转、Leitner 队列与只读保护测试
│   ├── main.test.mjs         # 插件生命周期、刷题竞态与持久顶栏视图切换测试
│   ├── opportunity-views.test.mjs # 机会工时格式化与操作失败回滚测试
│   ├── p0-visual-contract.test.mjs # Paper+Ink 视觉令牌、字号阶梯与触控契约测试
│   ├── profile-studio.test.mjs # 画像控制室偏好与提案交互测试
│   ├── review-deck.test.mjs  # 刷题进度持久化、循环翻页与模拟考计时测试
│   └── store.test.mjs        # 数据层集成、并发写锁与撤销机制测试
├── snippets/                 # 配套 Paper 风格 CSS Snippets（01–04）
└── docs/
    └── 00-主页示例.md         # 配套 Homepage 主页笔记模板
```

## 开发与构建

环境要求：Node.js >= 22.15（无需安装任何 npm 依赖；单测使用 Node 内置的 `node:test`）。

```bash
# 运行全部单元测试（含核心逻辑、数据层、打包产物与移动端红线校验）
npm test

# 仅构建到 dist/（产出 main.js、manifest.json、styles.css）
npm run build

# 提交 PR 前一键全量校验（CI 同款入口）
npm run check
```

## CI 与 PR 校验

仓库已配置 [GitHub Actions CI](.github/workflows/ci.yml)，在每次向 `main` 提交 PR 或推送时自动在 Node 22 与 Node 24 环境下运行 `npm run check`：

- 全量单元测试（`tests/*.test.mjs`，覆盖核心纯函数、数据层、DOM 补丁、主入口生命周期、视觉契约及各视图交互）
- 打包产物加载、六视图与刷题渲染及插件类导出冒烟测试（`tests/bundle.test.mjs`）
- `manifest.json` 与 `package.json` 版本及必填字段一致性检查
- `styles.css` 与 `snippets/*.css` 语法括号平衡检查
- 移动端兼容性（禁止 `src/` 引入 Node 内置模块）与硬编码本机路径拦截
- 自动产出并上传 `study-hub-dist` 构建产物（保留 7 天，便于在 PR 中直接下载实测）

### 一键同步到本地 Obsidian 知识库

设置环境变量 `STUDY_HUB_DEPLOY_DIR` 指向你的 Vault 插件目录后运行构建即可自动同步：

```powershell
# PowerShell 示例
$env:STUDY_HUB_DEPLOY_DIR = "D:\path\to\your-vault\.obsidian\plugins\study-hub"
npm run build
```

若需要额外运行针对本地真实知识库题库的冒烟测试，可设置 `STUDY_HUB_VAULT_REVIEW_DIR`：

```powershell
$env:STUDY_HUB_VAULT_REVIEW_DIR = "D:\path\to\your-vault\复习"
npm test
```

## 安装与配套配置

1. 将构建产物 `dist/main.js`、`dist/manifest.json`、`dist/styles.css` 复制到 `<Vault>/.obsidian/plugins/study-hub/`。
2. 在 Obsidian **设置 → 第三方插件** 中启用 **Study Hub**。
3. （可选）还原纸质排版的界面风格：
   - 主题使用 `Minimal`（浅色模式 `moonstone`）；
   - 将 `snippets/` 下的 4 个 CSS 文件复制到 `<Vault>/.obsidian/snippets/` 并在 **设置 → 外观 → CSS 代码片段** 中依次启用；
   - 参考 [docs/00-主页示例.md](docs/00-主页示例.md) 创建主页笔记，并配合 `Homepage` 插件设为启动页。

## 知识库数据路径约定

插件按以下相对路径读写知识库内容（不含任何本机绝对路径）：

| 路径 | 用途 |
| :--- | :--- |
| `考研/data/kaoyan-state.json` | 考研周度清单、周测模式、按章考纲灯树与 Leitner 待修队列（单一事实源） |
| `考研/weekly/Wxx_Exam.md` / `Wxx_Report.md` | 纯洁净周测题干与过程分归档诊断报告 |
| `作业/00-作业索引.md` | 作业与实验索引（标准 Tasks 语法） |
| `复习/<课程名>/00_课程档案.md` | 课程档案与考试元数据（Frontmatter） |
| `复习/<课程名>/questions/*刷题总汇*.md` | 课程刷题题库 |
| `复习/data/study-progress.json` | 刷题进度与模拟考记录 |
| `日报/data/opportunities.json` | 机会实体库 |
| `日报/data/preferences.json` | 筛选偏好、预算上限与技能里程碑 |
| `日报/data/profile-snapshot.json` | 个人画像基线与演进日志 |
| `日报/data/insights.json` | 反馈洞察与画像演进提案 |
