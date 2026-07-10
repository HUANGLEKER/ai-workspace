# AI Workspace 前端视觉系统实现计划

> **面向 AI 代理的工作者：** 必需子技能：使用 `superpowers:subagent-driven-development`（推荐）或 `superpowers:executing-plans` 逐任务实现此计划。步骤使用复选框（`- [ ]`）语法来跟踪进度。

**目标：** 在不改变 API、路由、Pinia 状态或 SSE 行为的前提下，将 AI Workspace 前端升级为统一、可访问、响应式的现代 SaaS 界面。

**架构：** 以 `global.css` 中的语义设计 Token 作为唯一视觉来源；已有 UI 原语和应用壳层消费 Token，页面只通过组合原语获得一致布局。业务域页面的请求、状态与事件处理保持不变。

**技术栈：** Vue 3、TypeScript、Tailwind CSS 4、Radix Vue、lucide-vue-next、Vitest。

---

## 文件结构

- 修改 `ai-workspace-web/src/styles/global.css`：颜色、字体、间距、圆角、阴影、动效和辅助功能 Token。
- 修改 `ai-workspace-web/src/layout/index.vue`、`components/Header.vue`、`components/Sidebar.vue`：统一 App Shell、导航和响应式行为。
- 修改 `ai-workspace-web/src/components/ui/AppCard.vue`、`PageShell.vue`、`PageHeader.vue`：升级全站页面原语。
- 修改 `ai-workspace-web/src/views/dashboard/index.vue`：基于已有 API 数据重组首页卡片层级。
- 修改 `ai-workspace-web/src/components/ui/__tests__/`：为纯展示原语添加可访问与变体回归测试。

### 任务 1：建立设计 Token 与无障碍动效基线

- [ ] 编写失败的样式契约测试，断言 Token 表、`prefers-reduced-motion` 和 focus-visible 规则存在。
- [ ] 运行 Vitest，确认测试因缺少新增契约而失败。
- [ ] 在 `global.css` 实现语义色板、字体/尺寸、圆角、阴影、间距、层级与 motion Token，并将代码块、滚动条和状态色迁移到语义变量。
- [ ] 运行契约测试，确认通过。

### 任务 2：升级应用壳层和基础原语

- [ ] 编写失败的组件测试，覆盖 Card 的 hover/focus 可辨性、页面容器宽度和 Header/Sidebar 的语义标签。
- [ ] 运行相关 Vitest 测试，确认失败。
- [ ] 实现统一的 Sidebar、Topbar、PageShell、PageHeader、Card 视觉节奏与键盘焦点态，不修改路由、菜单或业务事件。
- [ ] 运行相关 Vitest 测试，确认通过。

### 任务 3：重构 Dashboard 信息层级

- [ ] 编写失败的 Dashboard 渲染测试，覆盖欢迎区、快捷入口、指标网格和运行状态卡。
- [ ] 运行测试，确认失败。
- [ ] 保持 `getDashboardStats`、跳转路径和认证/主题 Store 不变，升级页面为响应式卡片网格和更清晰的状态表达。
- [ ] 运行 Dashboard 测试，确认通过。

### 任务 4：全局回归与视觉验收

- [ ] 运行 `pnpm run openapi:check`、`pnpm exec vue-tsc --noEmit`、`pnpm test`、`pnpm build`。
- [ ] 检查亮/暗模式、键盘焦点、移动端导航、Chat/RAG 流式页面和 Workflow 画布的非业务回归。
- [ ] 以 `git diff --check` 和敏感文件扫描确认提交内容完整且不含私密配置。
