# CLAUDE.md —— 前端（ai-workspace-web）

> 本文件仅覆盖前端子项目。跨服务约定、整体架构见仓库根目录 `CLAUDE.md`。

## 技术栈

Vue 3 + TypeScript + Vite 6 + Pinia + Vue Router 4。UI 栈：**TailwindCSS 4（`@tailwindcss/vite` + `@tailwindcss/typography`）+ Radix Vue（headless 交互）+ lucide-vue-next（图标）**。包管理器为 **pnpm**（版本由 `package.json` 的 `packageManager` 锁定，`corepack enable` 激活）。

## 常用命令

```bash
pnpm install
pnpm dev                      # 开发服务器：3000，代理 /api → localhost:8080
pnpm build                    # 生产构建（先 vue-tsc 再 vite build）
pnpm exec vue-tsc --noEmit    # 仅类型检查
pnpm test                     # vitest run（单元测试）
pnpm test:watch               # vitest watch
pnpm run openapi:check        # Sprint 18A：校验 OpenAPI / SDK 外部契约
```

## UI 规范（强约束）

- **禁止**引入 Element Plus / 其他组件库或图标集；**禁止** `<style scoped>`、`::v-deep`、`!important`。所有样式用 Tailwind utility class。
- 统一组件库在 `src/components/ui`（AppButton/AppInput/AppDialog/AppTable/AppSelect/AppPagination/AppUpload 等），经 `index.ts` 出口统一引入。
- 页面级布局原语（同在 `components/ui`，新页面的标准骨架）：`PageShell`（页面外壳，纯语义容器——只管 `max-width`/`gap`/纵向 flex，**不带 padding/滚动**）、`PageHeader`（标题区）、`PageToolbar`（操作/筛选条）、`MetricCard`（仪表盘指标卡）、`ResourceCard`（资源列表卡）。新页面优先复用这些，不要每页手写一套结构。
- **滚动与外边距唯一归属是 `layout/index.vue` 的 `<main>`**：非 fullPage 页由 main 负责 `overflow-y-auto + p-6`，fullPage 页（Chat/RAG，`route.meta.fullPage`）`overflow-hidden` 自管理。页面内**不要再套 `overflow-y-auto`/`p-6`**，避免双层滚动。
- 命令式反馈：`toast`（替代 ElMessage）、`confirm`/`alertBox`（替代 ElMessageBox，`Promise<boolean>` 风格），均从 `components/ui` 出口引入。单例 `AppToaster`/`AppConfirm` 挂在 `App.vue`（同时提供 Radix `TooltipProvider`）。
- **设计令牌（单一来源在 `styles/global.css` 的 `@theme` + `:root`/`.dark` CSS 变量）**：品牌色用 `primary`/`primary-hover`/`primary-fg`（对齐 ChatGPT 2025 焕新的黑白单色：主色亮色 `#171717`、暗色 `#FFFFFF`），中性面板色用 `canvas`（页面/侧栏背景）、`surface`（卡片/浮层）、`line`（边框）、`ink`/`ink-muted`（正文/次要文本）。**优先用 `bg-primary`/`bg-surface`/`border-line`/`text-ink` 等 token 工具类，它们自带亮/暗适配，无需再写 `dark:` 中性色变体**；换肤只改变量。zinc 色阶仅用于 hover/占位等增量细节。
- 其余基调：`rounded-xl/2xl`、动效 `transition-all duration-200 ease-out`。
- 移动端（<md）：侧栏 `Sidebar` 为抽屉（`fixed` + `-translate-x-full`，`md:` 起回归常驻），由 `Header` 汉堡按钮经 `layout` 的 `mobileNavOpen` 控制，路由切换自动收起。新增需固定定位的浮层注意 z 轴层级（遮罩 `z-[6999]`、抽屉 `z-[7000]`）。
- 文件上传统一用 `AppUpload`（原生 fetch + FormData，手动注入 Authorization 头）。

## 目录结构（`src/`）

- `api/` —— 各功能的 Axios HTTP 客户端模块；`sse.ts` 为共用 SSE 工具，`request.ts` 为 Axios 实例（拦截器注入 token、统一错误处理）。资源管理模块需覆盖后端已有的 list/get/add/update/delete 能力，尤其是 Agent/Agent Team/Workflow/Prompt/Tool/MCP/Memory 的 `GET /:id` 详情接口，避免未来列表页裁剪字段后缺少详情查询入口。
- `views/` —— 页面组件（chat / knowledge[base/document/rag] / memory / file / agent / workflow / mcp / prompt / tool / dashboard / monitor / observability / system[user/job/model] / login）
- `components/ui/` —— 统一组件库；`components/chat/` —— 复用的对话组件（ChatMessageList/RagSources/PromptPicker/Thinking/Artifact 等）；其中 **Chat 与 RAG 两页共用的布局骨架**抽成 `Conversation*`：`ConversationShell`（两栏外壳 + 可折叠会话侧栏，折叠态经插槽作用域暴露）、`ConversationList`（会话项：选中/内联重命名/删除/折叠）、`ConversationMessages`（消息流 + Artifact 分屏，`#composer` 插槽 + 暴露 `scrollToBottom`/`scheduleScroll`）、`ConversationComposer`（输入区 + 键盘交互）。两页只保留各自 store、流式管线与标题/空态。`components/workflow/WorkflowCanvas.vue` —— Vue Flow 画布
- `composables/` —— 可复用组合式函数（流式 markdown、滚动、动效、artifact 面板等）
- `stores/` —— Pinia（auth / chat / rag / theme）
- `router/` —— 路由配置（守卫加载用户信息，非管理员隐藏系统菜单）
- `layout/` —— 外壳/布局；侧边栏菜单的**单一数据源**是 `layout/navigation.ts`（`navGroups` 分组配置 + `getVisibleNavGroups(isAdmin)` 过滤 `admin` 分组 + `isNavItemActive` 高亮判定）。增删菜单只改这里，勿在 `Sidebar.vue` 内硬编码
- `utils/` —— markdown 渲染（含 worker）、highlight、artifacts、promptVars
- `types/` —— TS 类型定义

## SSE 流式（核心约定）

Chat / RAG 流式用原生 `fetch()`（Axios 不支持 SSE）。所有 SSE 消费方共用 `api/sse.ts:streamSSE`，它统一处理鉴权头、UTF-8 增量解码、`\n` 行缓冲、`data: <json>` 解析、`data: [DONE]` 哨兵、`AbortSignal` 取消。调用方只提供 URL/body、`extract` 映射器（载荷→展示文本）与 `onChunk/onDone/onError`。

- `api/chat.ts:sendMessageStream` 是其薄封装。
- 新流式端点（如 RAG `api/kb.ts:ragChatStream`）**必须复用 `streamSSE`** 并自定义 `extract`，不要重写读取循环。
- RAG 问答页（`views/knowledge/rag`，状态在 `stores/rag.ts`）复用 chat 组件，`onMeta` 旁路分拣 `{type:'sources'|'usage'|'title'|'status'|'memory'}` 帧。Sprint 14 后 `RagSources.vue` 会展示 sources 中的 `page_no`、`sheet_name`、offset、quote、`source_kind=table/ocr/graph` 与实体标签，类型定义见 `types/index.ts:RagSource`。知识库文档上传页支持 pdf/doc/docx/txt/md/xls/xlsx 与 OCR 图片格式 png/jpg/jpeg/bmp/tif/tiff/webp。
- Memory Center 页面位于 `views/memory/index.vue`，API 封装在 `api/memory.ts`。Chat/RAG 的 `ConversationComposer` 提供 `v-model:use-memory` 开关；Agent/Workflow 运行弹窗也可传 `useMemory`。Agent 页内包含 Sprint 12 Marketplace 与 Agent Teams，API 封装在 `api/agent.ts`，Team Run 返回 `runId/output/steps` 并展示执行轨迹。
- Workflow 页和 `api/workflow.ts` 已包含 Sprint 13 Workflow 2.0 Run/Step/Approval：运行记录、步骤查看、取消/重试、审批通过/拒绝；`WorkflowCanvas.vue` 可创建 condition/switch/loop/parallel/join/retry/wait/approval/webhook/memory/rag/agent/transform/code 节点，高级节点配置用 JSON 编辑。
- Observability 页面位于 `views/observability/index.vue`，API 封装在 `api/observability.ts`，导航入口为“治理 / 调用观测”。展示当前用户 LLM 调用次数、token、延迟、错误率、模型排名、成本估算、模型价格维护、调用日志与审计日志表格。
- Evaluation Center 页面位于 `views/evaluation/*`，API 封装在 `api/eval.ts`，导航入口为“评测”。包含评测数据集创建、用例管理、实验启动、实验列表、报告详情与实验对比（LLM-as-a-judge、精确匹配和目标指标详情展示）。
- Plugin 页面位于 `views/plugin/index.vue`，API 封装在 `api/plugin.ts`。Sprint 16A 支持导入 Plugin Manifest，后端会生成 Tool Center HTTP 工具；页面只负责 manifest JSON 导入、插件列表和删除。
- Webhook 页面位于 `views/webhook/index.vue`，API 封装在 `api/webhook.ts`。Sprint 16B 支持创建 Workflow 触发端点、查看事件记录，外部系统用 `POST /api/webhook/trigger/:path` + HMAC 签名触发。
- Sprint 18A 新增 `pnpm run openapi:check`，用于校验根目录 `openapi/ai-workspace.v1.yaml` 与 SDK 生成脚本覆盖 Plugin/Webhook 外部契约；CI 会在类型检查和 vitest 前运行。

## 打包

`build.rollupOptions.output.manualChunks` 仅强制拆分框架核心（`vue-vendor`）与较重的 markdown 栈（`markdown`，随 chat/RAG 懒加载）。

容器镜像使用 nginx 托管 `dist`，`Dockerfile` 健康检查访问 `http://127.0.0.1/`，避免容器内 `localhost` 解析差异导致误报。

## 测试

vitest（happy-dom/jsdom）。现有测试集中在 `utils/__tests__`、`api/__tests__`、`composables/__tests__`。改动公共工具（sse/markdown/promptVars/artifact panel）或前后端接口封装后请跑对应 spec；新增/调整 API 路径时优先补 `api/__tests__` 中的路径契约测试，例如 `api/__tests__/memory.spec.ts`、`api/__tests__/agent-team.spec.ts`、`api/__tests__/observability.spec.ts`、`api/__tests__/eval.spec.ts`。外部 OpenAPI / SDK 契约变更同时运行 `pnpm run openapi:check`。
