# Web 编码代理指南

适用 `ai-workspace-web/`，同时遵循根目录代理指南。同目录 `AGENTS.md` 与 `CLAUDE.md` 必须一致。本文件按当前 React 19 实现编写，不把历史验收结果作为本轮证据。

## 技术与命令

React 19、TypeScript 6、Vite 8（Rolldown/Oxc）、TanStack Router、TanStack Query、TanStack Table 8、Zustand 5、React Hook Form + Zod 4；Tailwind CSS v4、Radix UI、Lucide React、Sonner、`@xyflow/react` 12；Biome 2、Vitest 4（jsdom）+ Testing Library。版本以 `package.json` 和 `pnpm-lock.yaml` 为准，包管理器当前锁定 pnpm 12.30.1，不混用 npm/yarn 锁文件。

```bash
pnpm install --frozen-lockfile
pnpm dev
pnpm run openapi:check
pnpm run typecheck
pnpm run lint
pnpm test
pnpm run test:language
pnpm run build
```

## 实现入口

| 路径 | 职责 |
|---|---|
| `src/main.tsx`、`src/lib/queryClient.ts` | React 19 入口、QueryClient（绑定 `onUserReset` 清理）与跨标签页重载 |
| `src/styles/global.css`、`src/styles/design.ts` | Architectural Cobalt Slate（v3.0）亮/暗色语义令牌、`@xyflow/react` 主题变量与壳层/页面宽度契约（规范见 `../DESIGN.md`） |
| `src/api/request.ts`、`src/api/authSession.ts` | 普通 REST、统一刷新与登录失效 |
| `src/api/sse.ts` | token 流与持久化事件流解析 |
| `src/stores/auth.ts`、`src/stores/userScope.ts` | Zustand 认证及用户私有状态清理/版本隔离 |
| `src/stores/theme.ts` | Zustand 亮/暗/跟随系统主题管理 |
| `src/composables/conversationRun.ts` | 生成轮次、取消与回调有效性 |
| `src/layout/AppLayout.tsx`、`src/layout/BrandMark.tsx`、`src/layout/CommandPalette.tsx` | 品牌标识、ProductRail（管理员 `系统` 域锚定底部）、GlobalHeader（含 `/knowledge/rag` 头部内联知识域切换）、桌面 DomainNav、平板横向子导航条、Radix `Sheet` 移动端抽屉与 `Cmd/Ctrl+K` 命令面板 |
| `src/layout/navigation.ts` | 产品域入口唯一配置（含 RBAC 可见性） |
| `src/router/index.tsx` | TanStack Router 全量 24 条路由、懒加载分包、404 回退与 `beforeLoad` 认证/管理员守卫 |
| `src/components/ui/` | 通用 Radix + CVA 控件：TanStack `DataTable`、`PageShell`/`PageHeader`/`PageToolbar`/`StatStrip`、`SegmentedControl`、`Dialog`/`ConfirmDialog`/`PromptDialog`、`Sheet`、`StatusBadge`、`EmptyState`、`ErrorState`、`InlineAlert`、`Skeleton`、`Tooltip`、`FormField`、`ErrorBoundary` |
| `src/components/MarkdownView.tsx` | DOMPurify 净化 Markdown、亮/暗色同步 Mermaid 渲染与中文化代码块复制委托 |
| `src/features/conversation/`、`src/features/workflow/`、`src/features/agent/` | Chat/RAG 共享分栏原语（`useConversationWorkspace`、会话侧栏、消息流、输入框、引用检查器）、合并单行头部与响应式 `Sheet` 属性面板的全屏 Workflow Studio 模块，以及模块化 Agent / 多 Agent 协作团队组件与调试抽屉 |
| `src/hooks/useDebouncedValue.ts`、`src/utils/format.ts` | 通用输入防抖 Hook 与时间/字节/Token/错误消息格式化工具 |
| `src/pages/`、`src/types/`、`src/utils/` | 产品页面、共享类型、Markdown/Prompt 等工具 |

## 界面与可访问性

- 遵循 `../DESIGN.md`（v3.0 Architectural Cobalt Slate 规范），壳层与页面宽度统一消费 `src/styles/design.ts`，颜色与表面使用语义令牌（禁止硬编码 `zinc-*`/`slate-*`/`violet-*`/`indigo-*`/`bg-black/*`、`backdrop-blur` 玻璃态、装饰性渐变或静止卡片阴影堆叠）。
- 业务页复用 `PageShell`、`PageHeader`、`PageToolbar`、`StatStrip`、`SegmentedControl`、`DataTable`、`StatusBadge`、`EmptyState`、`ErrorState`、`InlineAlert`、`Skeleton`、`FormField`、`Sheet` 与 `Dialog`/`ConfirmDialog`/`PromptDialog`（禁止原生 `window.confirm`/`window.prompt`）。不要复制壳层或维护第二份产品导航。
- 通用 UI 从 `src/components/ui/index.ts` 导出；品牌标识使用 `BrandMark`，功能图标使用 `lucide-react`（不以 `<Sparkles />` 或 `<Wand2 />` 作为品牌图标）。
- 管理员入口位于 ProductRail 底部锚定区，同时受导航可见性和 TanStack Router `beforeLoad` 守卫保护；最终授权始终在后端。
- 全屏工作区（`/chat`、`/knowledge/rag`、`/workflows`）不展开桌面 `DomainNav`：`/knowledge/rag` 在 GlobalHeader 内联展示知识库子导航，`/workflows` 使用合并单行 `h-12` 头部并在 `<lg` 以右侧 `Sheet` 承载节点属性面板。
- 图标按钮提供 `aria-label` 与 `Tooltip`，悬停显露操作同步支持 `group-focus-within`；表单经 `FormField` 关联标签；弹窗/抽屉基于 Radix `Dialog`/`Sheet` 原语处理焦点与 Escape；指标、表格数字与用量使用 `tabular-nums`。兼容键盘、亮/暗色 AA 对比度、`prefers-reduced-motion`、平板横向子导航条与窄屏。
- 中文可见文案通过 `pnpm run test:language`（`src/locales/__tests__/user-visible-language.spec.ts`）与 `StatusBadge`/`localizeStatus` 约束；实际浏览器检查桌面/平板/移动、长内容、加载/错误/空状态、取消和恢复。DOM 测试不能冒充全站屏幕阅读器或端到端浏览器验收。

## REST、认证与用户隔离

- 普通 JSON 使用统一 Axios request；API 模块声明请求和解包后类型，页面不复制 `code/message/data` 解析或硬编码服务地址。
- fetch SSE 和 Axios 共用 `authSession` 刷新 Promise；401 最多刷新重放一次，登录自身失败不能触发无限刷新。
- 刷新前后核对用户版本；注销期间的旧刷新不能恢复凭据，旧请求不能退出新账号。
- 注销或跨标签页凭据变更通过 `userScope` 重置私有状态、清空 `queryClient` 并使在途操作失效，不能删除其他标签页的新凭据。
- API 改动同步 Go、OpenAPI 与 SDK 检查。Webhook Secret 不应出现在列表或详情读取类型中，前端不得依赖读取密钥。

## Chat/RAG 流生命周期

- 原生 fetch 消费 Chat/RAG/Agent；统一使用 `streamSSE`。Workflow 事件使用 `streamEventSSE`，不丢 event/id 和重放游标。
- 每轮通过 `createConversationRun` 捕获 session、generation、user epoch。切换、删除当前会话、卸载、注销先 `invalidate` 再 abort。
- 手动停止保留已生成内容；网络或模型错误也保留部分回答。
- token 与 metadata 分流；消费 `message_ids` 的 `userId`/`assistantId` 更新消息持久化 ID，确认 `message_ids` 后才截断历史。
- 已接受或输出内容的流禁止因刷新凭据而重放；只允许接受前的鉴权重试。
- 重新生成必须传 `regenerateMessageId`（使用 `replyToMessageId` 配对，缺少原问题时禁用）；单条删除服务端成功后再更新本地。
- 新会话模型独立选择；已有会话展示并锁定绑定模型。
- 知识库切换立即清除旧列表，选择和发送均核对 `kbId`；RAG 引用保留 `file_name`、`page_no`、`sheet_name`、`section_title`、`start_offset`/`end_offset`、`quote`、`source_kind`、`entities` 与 `cited`。

- 首次发送时冻结发送参数，异步创建返回后须检查用户版本、工作区代次与知识库，再更新缓存并启动 SSE。
- 重新启用记忆仅 POST 到 /memory/{id}/enable，不提交列表快照。Dashboard 的 todayTokensIncomplete 为真时标注部分采集或未完整采集。

## 运行结果与内容安全

- Agent Team 的 `data.status`/`errorMsg` 决定执行结果，不能把业务 `code=200` 一律展示成运行成功。
- Workflow 使用 `@xyflow/react` 编排与幂等 `Idempotency-Key` 异步受理、事件重放与服务端持久化状态，不能通过前端重发规避 UNKNOWN/审批/取消边界。
- Evaluation `summary`/`metrics`/`tokenUsage` 为 JSON 编码字符串；未知用量和 `tokenDelta` 为 `null`，展示“未采集”，不能转换为零。judge 与目标用量分开。
- Markdown 经 `DOMPurify` 净化；禁止未经清理的 HTML 注入。
- 前端不保存 provider 密钥，不把真实 token 或用户内容写进测试、环境文件或日志。

## 上传与测试

知识库 accept、提示文案必须与 Go `upload.doc_exts`、Python loader/OCR 一致。当前支持 `pdf/txt/md/doc/docx/xls/xlsx/png/jpg/jpeg/bmp/tif/tiff/webp`；上传前核对 `sessionToken()`。

- API/SSE：`src/api/__tests__/`，覆盖帧拆分、错误、取消、认证刷新、跨标签页隔离和 ID metadata。
- 轮次控制：`src/composables/__tests__/conversationRun.spec.ts`。
- 导航与 RBAC：`src/router/__tests__/router-navigation.spec.ts`。
- 设计契约、工具与功能模块：`src/styles/__tests__/design.spec.ts`、`src/utils/__tests__/format.spec.ts`、`src/components/__tests__/primitives.spec.tsx`、`src/layout/__tests__/command-palette.spec.tsx`、`src/features/conversation/__tests__/conversation.spec.tsx`、`src/features/workflow/__tests__/workflow-studio.spec.tsx`、`src/features/agent/__tests__/agent-modules.spec.tsx`。
- 中文界面文案与端到端回归：`src/locales/__tests__/user-visible-language.spec.ts`（`pnpm run test:language`）与 `e2e/workspace.spec.ts`（`pnpm exec playwright test`）。

完成前执行类型、Biome、测试、文案检查、构建和 OpenAPI 检查；检查 `nginx.conf` 的 API/SSE 代理。最终说明真实浏览器验证范围、未完成事项和发现的问题。

## Motion for React 15.0.3

产品栏、桌面二级导航和 SegmentedControl 共用 SelectionIndicator。layoutId 在同一组内稳定且跨组隔离，180ms 标准缓动。动态响应 prefers-reduced-motion，保留静态选中标记。保持原控件的焦点、键盘和 ARIA 语义。

登录失败后丢弃已提交的 captchaToken 并重建 SlideCaptcha。滑轨和拼图共用原图坐标，回归检查桌面及窄屏的起点、落点与重复登录。

Mermaid 的 ELK 使用同源按需 Worker，升级时核对 vite.config.ts 的别名、src/lib/mermaidElk.ts 及 e2e/workspace.spec.ts 中的 ELK 回归。保留 700 kB 分包检查及减少动效覆盖。

## 2026-12-20 评估修复（R01、R04、R05、R07、R09、R12）

- `KnowledgeRagPage` 清空时先中止本地活跃流再复位会话；`useConversationWorkspace` 跟踪 `usage_round`，存在未结轮次时将当前回复 `usage` 置为 `null`，重新生成在未收到 `message_ids` 前中断/取消时重载服务端历史。
- `KbDocument.status` 纳入 `DELETING`，`KnowledgeDocumentPage` 轮询 `DELETING` 并区分“已受理文档删除，正在后台清理”与确认消失后的“文档已删除”；`RagSource` 偏移可空。
- `EvalExperimentPage` 仅列出同数据集下已成功（`SUCCESS`）的对比实验，支持 `TIE`、`INCONCLUSIVE` 与可空 `scoreDelta`/`latencyDeltaMs`/`betterExperimentId`。
