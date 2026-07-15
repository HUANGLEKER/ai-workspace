# AI Workspace Web 编码代理指南

本文件适用于 `ai-workspace-web/`。同时遵循仓库根目录的 `CLAUDE.md` 或 `AGENTS.md`；本目录两份代理文档内容完全一致。

## 技术栈与命令

- Vue 3.5、TypeScript 5.7、Vite 6、Pinia、Vue Router
- Tailwind CSS 4、Radix Vue、Lucide、Vue Flow
- markdown-it、highlight.js、Mermaid、DOMPurify
- Vitest 4；包管理器固定为 pnpm 11.5.0

```bash
pnpm install
pnpm dev
pnpm run openapi:check
pnpm exec vue-tsc --noEmit
pnpm test
pnpm build
```

## 目录职责

| 路径 | 职责 |
|---|---|
| `src/api/` | REST 客户端、请求/响应类型和统一 SSE 工具 |
| `src/views/` | 按产品域组织的路由页面 |
| `src/components/ui/` | 通用 UI 原语和统一出口 `index.ts` |
| `src/components/chat/` | Chat/RAG 消息、引用和记忆展示 |
| `src/components/workflow/` | Workflow 画布与审批组件 |
| `src/stores/` | Pinia 会话和全局状态 |
| `src/composables/` | 可复用交互与流式渲染逻辑 |
| `src/layout/index.vue` | 组合现代工作台全局壳层 |
| `src/layout/components/` | `ProductRail`、`GlobalHeader`、`DomainNav` 和 `ContextPanel` |
| `src/layout/navigation.ts` | 产品域导航的唯一配置入口 |
| `src/layout/useWorkspacePreferences.ts` | 布局偏好校验、持久化与同步 |
| `src/router/` | 路由和权限守卫 |
| `src/utils/markdown*` | Markdown/Mermaid/高亮与 Worker 解析 |
| `src/types/` | 全局类型和自动生成声明 |

## 页面与组件约定

- 全局壳层由 `src/layout/index.vue` 组合，不在业务页面重复实现产品栏、全局页头或域内导航。
- `src/layout/index.vue` 当前集成 `ProductRail`、`GlobalHeader` 和 `DomainNav`，分别提供产品域导航、全局页面上下文与当前产品域入口。
- `ContextPanel` 已接入 Chat/RAG、Agent/Team 与 Workflow 等核心页面；后续页面继续按需复用，不在业务页复制面板壳层。
- 产品域导航只在 `src/layout/navigation.ts` 定义；新增、重命名或调整入口时同步导航测试和路由权限测试。
- 布局偏好通过 `useWorkspacePreferences.ts` 管理；新增字段必须有安全默认值、无效值回退和持久化测试。
- 普通页面使用 `PageShell`、`PageHeader`、`PageToolbar` 组织结构；数据概览和分栏场景优先复用 `ContentSection`、`StatStrip`、`SplitWorkspace` 与 `MobileActionBar`。
- 壳层和工作区原语必须保持桌面与移动端响应式行为、键盘操作、焦点管理、ARIA 语义和 reduced-motion 兼容。
- 现代工作台页面迁移已覆盖 Dashboard、Chat/RAG、Knowledge、Memory、Agent/Team、Workflow、Evaluation、Extensions、Observability、System、File 与 Profile。页面代码迁移完成后仍须执行真实浏览器视觉回归、响应式断点、键盘和屏幕阅读器等全站验收，不得将未执行的验收宣称为完成。
- 优先复用 `src/components/ui/` 并从 `index.ts` 导出；不要在业务页复制按钮、弹窗、表格、分页和反馈样式。
- 跨模块展示优先复用：
  - `RunTimeline`：Agent Team / Workflow 步骤
  - `CitationPanel`：RAG 精确引用
  - `MemoryReferencePanel`：记忆召回
  - `ApprovalCard`：工作流审批
  - `JsonViewer`：结构化输出
  - `CostBadge`：成本与 token
  - `TraceLink`：request/trace 标识
  - `EvalMetricCard`：评测指标
- 图标使用 `lucide-vue-next`，不要引入另一套图标库。
- 新增全局组件后同步 `components/ui/index.ts`；仅在自动组件机制需要时更新 `src/types/components.d.ts`。
- 导航按 Home、Chat、Knowledge、Memory、Agent、Workflow、Evaluation、Extensions、Observability、System 产品域维护；管理员项同时受导航可见性与路由守卫保护。

## API 规则

- Axios 实例处理普通 JSON 请求；Chat、RAG、Agent 流式响应使用原生 `fetch`。
- 所有流式请求复用 `src/api/sse.ts` 的 `streamSSE`，不要在页面中重复实现 reader/decoder/parser。
- Go 返回 `code/message/data` 包装；API 模块负责声明可验证的请求和响应类型，避免业务页散落 `any`。
- API 路径或字段变化必须同步 Go router/handler、前端 API 类型与测试、OpenAPI 契约。
- Webhook 列表、详情及其他常规响应 DTO 和 OpenAPI schema 不得包含 Secret；前端不得假设读取接口会返回 Secret。
- 保持 JWT、强制改密、401 处理和现有 request interceptor 行为。

## SSE 与 RAG

- token 交给内容回调；`sources`、`usage`、`title`、`status`、`memory` 等旁路帧交给 metadata 回调。
- RAG source 可能包含 `page_no`、`sheet_name`、offset、quote、`source_kind`、OCR、entities 和 relations；展示层不得静默丢字段。
- `RagSources.vue` 是兼容入口，实际引用展示由 `CitationPanel` 负责。
- RAG 页面使用 `MemoryReferencePanel` 展示本轮召回记忆。
- 流结束、用户取消和网络断开必须正确收敛 loading/streaming 状态，保留已接收内容。

## 状态与性能

- Chat 和 RAG 会话状态分别由 `stores/chat.ts` 与 `stores/rag.ts` 管理；页面不另建重复事实源。
- Markdown 渲染继续使用异步/Worker 管道与 DOMPurify，不在模板中直接注入未经清理的 HTML。
- 高频 token 更新避免重建整棵消息树；沿用 composable 中的滚动、流式 Markdown 和动画策略。
- 列表页分页、筛选和 loading/error/empty 状态保持统一。

## 上传契约

知识库上传类型必须与 Go `upload.doc_exts` 和 FastAPI loader 一致，当前包括：

`pdf`、`txt`、`md`、`doc`、`docx`、`xls`、`xlsx`、`png`、`jpg`、`jpeg`、`bmp`、`tif`、`tiff`、`webp`。

修改上传类型时必须同步 input `accept`、展示提示、Go 配置/校验和 FastAPI 解析/OCR 测试。

## 测试规则

- API 变化：更新 `src/api/__tests__/` 和 OpenAPI contract 检查。
- 导航/权限变化：更新 `src/layout/__tests__/navigation.spec.ts` 和相关 router 测试。
- UI 原语变化：更新 `src/components/ui/__tests__/`。
- composable/Markdown 变化：更新对应 `__tests__`。
- 页面行为优先测试可抽取的 store、API 或纯函数，不用脆弱的 DOM 细节代替契约测试。

## 禁止事项

- 不使用 Axios 消费 SSE。
- 不绕过通用 UI 组件复制一套业务页控件。
- 不在页面组件里硬编码 `/api` 完整地址、权限角色或后端响应包装。
- 不把真实 API key、token 或用户数据写入前端环境与仓库。
- 不仅隐藏管理员菜单而省略路由守卫；服务端 RBAC 始终是最终边界。

## 完成前检查

1. `pnpm run openapi:check`
2. `pnpm exec vue-tsc --noEmit`
3. `pnpm test`
4. `pnpm build`
5. 检查导航、暗色主题、loading/error/empty 和流式取消状态
6. 检查 API/SSE 变更的 Go 与 FastAPI 消费者
