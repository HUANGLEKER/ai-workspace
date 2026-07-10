# Sprint 19B 前端升级设计

## 目标

完成升级计划第 14 节的前端升级：统一信息架构、运行与引用等跨模块体验，并以组件与 API 契约测试保障回归。

## 范围

- 重新组织侧栏为 Chat、Knowledge、Memory、Agent、Workflow、Evaluation、Plugin、Observability、System 七个产品域；原有路由保持可访问。
- 新增 `RunTimeline`、`CitationPanel`、`MemoryReferencePanel`、`CostBadge`、`JsonViewer`、`ApprovalCard`、`EvalMetricCard` 与 `TraceLink` 公共组件。
- Agent、Workflow、RAG、Evaluation、Observability 页面改用上述组件和既有 `PageShell`、`PageHeader`、`PageToolbar`、`MetricCard`、`AppTable` 原语。
- 补齐导航、公共组件和 API 客户端的 Vitest 测试；保持 OpenAPI 检查、类型检查和生产构建通过。

不包含 Go/FastAPI API 语义或数据库迁移；前端仅消费既有端点与 SSE 元数据。

## 架构与数据流

公共组件仅接收已归一化的前端类型，不直接请求 API：页面负责调用 `src/api/*`、维护 loading/error 状态，并将数据传给展示组件。`RunTimeline` 接受 Agent/Workflow 步骤的适配结果；`CitationPanel` 接受 `RagSource[]`；`MemoryReferencePanel` 接受 SSE `memory` 帧中的记忆项；`CostBadge` 和 `TraceLink` 使用调用日志或运行返回的可选元数据。

所有普通页面使用 `PageShell` 的纵向布局，滚动和外边距仍只由 `layout/index.vue` 的 main 管理。Chat/RAG 保持 full-page 自管理。样式仅使用既有 CSS 设计令牌和 Tailwind utility，不引入组件库或 scoped CSS。

## 页面落地

- RAG：将来源清单迁移为 `CitationPanel`，保留页码、Sheet、offset、quote、OCR、表格和图关系信息；记忆帧显示在 `MemoryReferencePanel`。
- Agent 与 Workflow：运行弹窗和运行详情统一用 `RunTimeline`、`JsonViewer`、`CostBadge` 与 `TraceLink`，Workflow 审批由 `ApprovalCard` 承载。
- Evaluation：报告页迁移到页面布局原语，使用 `EvalMetricCard`、`AppTable`、`JsonViewer`，消除页面私有的灰蓝色组件样式和内层滚动。
- Observability：调用表格使用 `TraceLink`，成本显示复用 `CostBadge`；保留管理员模型价格管理。

## 错误处理与可访问性

缺失或无法解析的可选 JSON 显示原始文本与空态，不阻断页面。运行失败与取消状态在时间线中可辨识，审批按钮只在可操作状态出现。交互控件使用现有 `AppButton`、`AppDialog`、Radix 组件及可见文本标签。

## 验收

1. 导航按角色正确显示，全部既有路由仍可访问并高亮对应入口。
2. Agent、Workflow、RAG、评测、观测页面均无重复的运行、引用、JSON、成本或 Trace 呈现逻辑。
3. RAG 精确引用与记忆、Agent/Workflow 运行失败、审批和评测 JSON 均有可测试的展示路径。
4. `pnpm run openapi:check`、`pnpm exec vue-tsc --noEmit`、`pnpm test`、`pnpm build` 成功。
