# 现代工作台核心 AI 页面迁移实现计划

> **面向 AI 代理的工作者：** 必需子技能：使用 superpowers:subagent-driven-development（推荐）或 superpowers:executing-plans 逐任务实现此计划。步骤使用复选框（`- [ ]`）语法来跟踪进度。

**目标：** 将 Dashboard、Chat、RAG、Knowledge、Agent 与 Workflow 迁移到已完成的现代 Workspace 基础设施，在不改变现有 API、SSE 和业务功能的前提下缩短高频操作路径。

**架构：** 页面业务状态继续由现有 Pinia store、API 与流式 composable 管理；页面只重组展示结构。标准资源页使用 `PageShell`、`PageHeader`、`ContentSection`、`StatStrip` 与 `SplitWorkspace`，Chat/RAG 保留 `AIWorkspaceLayout` 并把 Citation、Memory、Artifact 等上下文逐步接入 `ContextPanel`；Agent/Workflow 的运行详情使用主区加上下文面板，不复制运行状态。

**技术栈：** Vue 3.5、TypeScript、Pinia、Vue Router、Tailwind CSS 4、Radix Vue、Lucide、Vitest、原生 fetch SSE。

---

## 文件结构

- 修改 `ai-workspace-web/src/styles/design.ts`、`layout/components/GlobalHeader.vue`、`ProductRail.vue`：统一 72px 顶部令牌。
- 修改 `ai-workspace-web/src/router/__tests__/` 或创建 `src/router/__tests__/router.spec.ts`：锁定管理员路由守卫。
- 修改 `ai-workspace-web/src/views/dashboard/index.vue`：现代首页与任务入口。
- 修改 `ai-workspace-web/src/components/chat/AIWorkspaceLayout.vue`、`ConversationHeader.vue`、`ConversationMessages.vue`：与全局壳层及 Context Panel 协作。
- 修改 `ai-workspace-web/src/views/chat/index.vue`、`views/knowledge/rag/index.vue`：接入上下文面板而不改变流式管线。
- 修改 `ai-workspace-web/src/views/knowledge/base/index.vue`、`document/index.vue`：统一知识工作区。
- 修改 `ai-workspace-web/src/views/agent/index.vue`：Agent/Team 分栏与运行上下文。
- 修改 `ai-workspace-web/src/views/workflow/index.vue`：Workflow 定义、运行、审批与画布工作区。
- 新增对应 `__tests__` 中的纯函数、组件契约或页面结构测试，避免依赖脆弱截图。
- 同步根与 Web 的 `README.md`、`CLAUDE.md`、`AGENTS.md` bundle。

### 任务 1：收敛基础阶段非阻断项

**文件：**
- 修改：`ai-workspace-web/src/layout/components/GlobalHeader.vue`
- 修改：`ai-workspace-web/src/layout/components/ProductRail.vue`
- 修改：`ai-workspace-web/src/layout/components/__tests__/WorkspaceShell.spec.ts`
- 创建：`ai-workspace-web/src/router/__tests__/router.spec.ts`
- 修改：`ai-workspace-web/CLAUDE.md`
- 修改：`ai-workspace-web/AGENTS.md`

- [ ] **步骤 1：写失败测试锁定顶部高度与管理员守卫**

```ts
expect(mount(GlobalHeader, { props: { title: '首页' } }).get('header').classes())
  .toContain('h-[72px]')

await router.push('/system/user')
expect(router.currentRoute.value.path).toBe('/dashboard')
```

路由测试分别初始化普通用户与管理员 auth store；普通用户对 `/monitor`、`/system/user`、`/system/model`、`/system/job` 重定向到 `/dashboard`，管理员保留目标路由。

- [ ] **步骤 2：运行测试确认当前 64px 与缺少路由测试导致红灯**

运行：`cd ai-workspace-web && pnpm test -- src/layout/components/__tests__/WorkspaceShell.spec.ts src/router/__tests__/router.spec.ts`

- [ ] **步骤 3：让壳层静态消费 72px 完整类名**

将 Header 与 Rail 品牌区使用静态 `h-[72px]`，保持设计令牌 `appShell.topbar` 为 `h-[72px]`，不动态拼接 Tailwind 类。

- [ ] **步骤 4：补路由守卫测试和文档域名**

Web 代理文档产品域统一写为 Home、Chat、Knowledge、Memory、Agent、Workflow、Evaluation、Extensions、Observability、System，不再使用旧 Plugin 域名称。

- [ ] **步骤 5：验证并提交**

运行：`cd ai-workspace-web && pnpm test -- src/layout/components/__tests__/WorkspaceShell.spec.ts src/router/__tests__/router.spec.ts && pnpm exec vue-tsc --noEmit`

提交：`test(web): 收敛工作台壳层与权限契约`

### 任务 2：迁移 Dashboard 为任务型首页

**文件：**
- 修改：`ai-workspace-web/src/views/dashboard/index.vue`
- 创建：`ai-workspace-web/src/views/dashboard/dashboard.ts`
- 创建：`ai-workspace-web/src/views/dashboard/__tests__/dashboard.spec.ts`

- [ ] **步骤 1：为首页任务映射写失败测试**

```ts
expect(buildQuickActions(false).map((item) => item.path)).toEqual([
  '/chat', '/knowledge/base', '/agent', '/workflow'
])
expect(buildQuickActions(false).every((item) => item.title && item.description)).toBe(true)
```

活动记录映射必须对缺失时间、未知类型和失败状态提供安全文案。

- [ ] **步骤 2：运行测试确认模块不存在**

运行：`cd ai-workspace-web && pnpm test -- src/views/dashboard/__tests__/dashboard.spec.ts`

- [ ] **步骤 3：实现纯展示映射**

```ts
export interface DashboardAction {
  title: string
  description: string
  path: string
  tone: 'primary' | 'neutral'
}

export const buildQuickActions = (_isAdmin: boolean): DashboardAction[] => [
  { title: '开始对话', description: '创建新的 AI 会话', path: '/chat', tone: 'primary' },
  { title: '管理知识', description: '上传文档并构建索引', path: '/knowledge/base', tone: 'neutral' },
  { title: '运行 Agent', description: '配置并执行智能体', path: '/agent', tone: 'neutral' },
  { title: '编排工作流', description: '创建多步骤自动化', path: '/workflow', tone: 'neutral' }
]
```

- [ ] **步骤 4：重组 Dashboard 模板**

使用 `PageShell`、带 eyebrow 的 `PageHeader`、`StatStrip`、`ContentSection`。首屏顺序固定为：欢迎与主操作、继续任务/快捷动作、最近活动、服务与用量摘要。继续复用现有 API 数据，不新增假数据或伪健康状态；加载失败显示统一 error/empty，不吞掉所有错误后假装为 0。

- [ ] **步骤 5：验证并提交**

运行：`cd ai-workspace-web && pnpm test -- src/views/dashboard/__tests__/dashboard.spec.ts && pnpm exec vue-tsc --noEmit && pnpm build`

提交：`feat(web): 重构现代任务型首页`

### 任务 3：将 Chat 与 RAG 上下文接入 Context Panel

**文件：**
- 修改：`ai-workspace-web/src/components/chat/AIWorkspaceLayout.vue`
- 修改：`ai-workspace-web/src/components/chat/ConversationHeader.vue`
- 修改：`ai-workspace-web/src/components/chat/ConversationMessages.vue`
- 修改：`ai-workspace-web/src/components/chat/workspace.ts`
- 修改：`ai-workspace-web/src/components/chat/__tests__/workspace.spec.ts`
- 修改：`ai-workspace-web/src/views/chat/index.vue`
- 修改：`ai-workspace-web/src/views/knowledge/rag/index.vue`

- [ ] **步骤 1：为 Inspector 状态写失败测试**

```ts
const state = createInspectorState()
state.open('citation')
expect(state.snapshot()).toEqual({ open: true, kind: 'citation', pinned: false })
state.pin(true)
state.close()
expect(state.snapshot().open).toBe(false)
```

另测 `artifact`、`memory`、`retrieval` 四种 kind，切换会话时 `reset()` 关闭且不污染下个会话。

- [ ] **步骤 2：实现最小 Inspector 状态类型**

```ts
export type InspectorKind = 'citation' | 'artifact' | 'memory' | 'retrieval'
export interface InspectorSnapshot { open: boolean; kind: InspectorKind | null; pinned: boolean }
```

状态只控制展示，不复制 Citation、Artifact、Memory 数据。

- [ ] **步骤 3：扩展 AIWorkspaceLayout 插槽**

增加 `context` 插槽和 `contextOpen/contextPinned` props。未打开时保持现有布局；打开 overlay 使用 `ContextPanel`；pinned 使用 `SplitWorkspace` 或 ContextPanel pinned。会话侧栏移动端仍可关闭，主消息滚动容器不能出现双滚动。

- [ ] **步骤 4：接入 Chat/RAG 触发器**

Chat：Artifact 与 Memory 摘要打开 Inspector。RAG：知识空间/检索设置、Citation、Memory 打开 Inspector。`CitationPanel`、`MemoryReferencePanel`、`ArtifactPanel` 继续作为内容组件；不得改变 `streamSSE`、sources-first、usage/title/status/memory 回调、取消和已接收内容保留逻辑。

- [ ] **步骤 5：覆盖流式回归并提交**

运行：`cd ai-workspace-web && pnpm test -- src/components/chat/__tests__/workspace.spec.ts src/api/__tests__/sse.spec.ts src/stores/__tests__/chat.spec.ts src/stores/__tests__/rag.spec.ts && pnpm exec vue-tsc --noEmit && pnpm build`

若仓库不存在某个列出的测试文件，使用 `rg --files src | rg 'sse|chat|rag'` 找到真实对应测试，不创建只为满足命令的空测试。

提交：`feat(web): 接入对话与 RAG 上下文面板`

### 任务 4：统一 Knowledge 资源工作区

**文件：**
- 修改：`ai-workspace-web/src/views/knowledge/base/index.vue`
- 修改：`ai-workspace-web/src/views/knowledge/document/index.vue`
- 创建：`ai-workspace-web/src/views/knowledge/workspace.ts`
- 创建：`ai-workspace-web/src/views/knowledge/__tests__/workspace.spec.ts`

- [ ] **步骤 1：写知识状态映射失败测试**

```ts
expect(mapDocumentStatus('PROCESSING')).toEqual({ label: '处理中', tone: 'info', retryable: false })
expect(mapDocumentStatus('FAILED').retryable).toBe(true)
expect(mapDocumentStatus('DONE').label).toBe('已完成')
```

支持 `PENDING/PROCESSING/DONE/FAILED`，未知状态回退为安全中性态。

- [ ] **步骤 2：实现纯函数并运行绿灯**

运行：`cd ai-workspace-web && pnpm test -- src/views/knowledge/__tests__/workspace.spec.ts`

- [ ] **步骤 3：重组知识库与文档页**

知识库页使用 `PageShell + PageHeader + StatStrip + SplitWorkspace`：主区为知识库/文档列表，aside 为选中知识库摘要与索引状态。文档页使用 `ContentSection` 呈现上传、筛选、处理进度和失败重试。不得改变上传扩展名、API、删除时向量/关键词清理语义或精确引用字段。

- [ ] **步骤 4：缩减交互**

从知识库列表进入后可在同一工作区看到文档；上传与处理进度不跳转到额外中间页；危险删除仍使用 Confirm。移动端 aside 保持 DOM 状态并通过现有响应式容器隐藏/展开。

- [ ] **步骤 5：验证并提交**

运行：`cd ai-workspace-web && pnpm test -- src/views/knowledge/__tests__/workspace.spec.ts && pnpm exec vue-tsc --noEmit && pnpm build`

提交：`feat(web): 统一知识资源工作区`

### 任务 5：迁移 Agent 与 Team 分栏运行工作区

**文件：**
- 修改：`ai-workspace-web/src/views/agent/index.vue`
- 创建：`ai-workspace-web/src/views/agent/workspace.ts`
- 创建：`ai-workspace-web/src/views/agent/__tests__/workspace.spec.ts`

- [ ] **步骤 1：写运行视图纯状态测试**

```ts
const state = createRunWorkspaceState()
state.open('agent', 12)
expect(state.snapshot()).toEqual({ open: true, type: 'agent', id: 12, tab: 'timeline' })
state.selectTab('output')
expect(state.snapshot().tab).toBe('output')
```

type 支持 `agent/team`，tab 支持 `timeline/output/context`，close 后清空 id。

- [ ] **步骤 2：运行红灯并实现最小状态模块**

运行：`cd ai-workspace-web && pnpm test -- src/views/agent/__tests__/workspace.spec.ts`

- [ ] **步骤 3：重组 Agent 页面**

页面使用 `PageShell`、`PageHeader`、`DomainNav` 已由全局壳层提供，不重复页内一级导航。Agent/Team 通过 `AppTabs` 或同页切换；列表与选中详情使用 `SplitWorkspace`。创建/编辑仍用现有表单 Dialog；运行改为 `ContextPanel`，集中展示输入、Memory 开关、`RunTimeline`、输出、Cost/Trace（仅现有数据存在时展示）。

- [ ] **步骤 4：保持流式与错误收敛**

继续复用 `runAgentStream`，onStep/onAnswer/onMemory/onDone/onError 全部保持；关闭面板时若运行中必须明确保留运行或经用户确认取消，不能因卸载丢失状态。

- [ ] **步骤 5：验证并提交**

运行：`cd ai-workspace-web && pnpm test -- src/views/agent/__tests__/workspace.spec.ts && pnpm exec vue-tsc --noEmit && pnpm build`

提交：`feat(web): 重构 Agent 与 Team 运行工作区`

### 任务 6：迁移 Workflow 画布与运行上下文

**文件：**
- 修改：`ai-workspace-web/src/views/workflow/index.vue`
- 修改：`ai-workspace-web/src/components/workflow/WorkflowCanvas.vue`
- 创建：`ai-workspace-web/src/views/workflow/workspace.ts`
- 创建：`ai-workspace-web/src/views/workflow/__tests__/workspace.spec.ts`

- [ ] **步骤 1：写 Workflow 上下文状态测试**

```ts
expect(normalizeWorkflowPanel({ kind: 'run', id: 4 })).toEqual({ open: true, kind: 'run', id: 4 })
expect(normalizeWorkflowPanel(null)).toEqual({ open: false, kind: null, id: null })
```

kind 支持 `definition/run/steps/approval`。

- [ ] **步骤 2：运行红灯并实现状态模块**

运行：`cd ai-workspace-web && pnpm test -- src/views/workflow/__tests__/workspace.spec.ts`

- [ ] **步骤 3：重组 Workflow 页面**

使用 `PageShell variant="immersive"` 和 `SplitWorkspace`。定义列表/运行记录/审批使用域内 tabs 或 ContentSection；画布从 980px Dialog 迁移为主区全屏/沉浸视图，节点配置留在现有画布内部；运行、步骤和审批详情使用 ContextPanel。创建/编辑基本信息仍可保留 Dialog。

- [ ] **步骤 4：保留运行能力**

继续复用 `runWorkflow`、retry/cancel、list steps、approve/reject。面板切换不得清空 `runOutput/runStatus/runSteps`；画布关闭不得丢失 `form.definition`。移动端画布进入专用全屏并允许横向操作。

- [ ] **步骤 5：验证并提交**

运行：`cd ai-workspace-web && pnpm test -- src/views/workflow/__tests__/workspace.spec.ts && pnpm exec vue-tsc --noEmit && pnpm build`

提交：`feat(web): 重构工作流画布与运行上下文`

### 任务 7：核心页面文档同步与全量验收

**文件：**
- 修改：`README.md`
- 修改：`CLAUDE.md`
- 修改：`AGENTS.md`
- 修改：`ai-workspace-web/CLAUDE.md`
- 修改：`ai-workspace-web/AGENTS.md`

- [ ] **步骤 1：同步真实迁移状态**

明确 Dashboard、Chat/RAG、Knowledge、Agent、Workflow 已迁移；Memory、Evaluation、Extensions、Observability、System 等仍属于下一阶段。成对代理文档保持完全一致。

- [ ] **步骤 2：运行文档检查**

```bash
rg -n "Dashboard|Chat|RAG|Knowledge|Agent|Workflow|ContextPanel" README.md CLAUDE.md AGENTS.md ai-workspace-web
git diff --check
```

- [ ] **步骤 3：运行完整前端验证**

```bash
cd ai-workspace-web
pnpm run openapi:check
pnpm exec vue-tsc --noEmit
pnpm test
pnpm build
```

- [ ] **步骤 4：检查范围与私密信息**

运行 `git status --short`、`git diff --name-only`、`git diff --check`，确认无 `.env`、日志、dist、凭据和任务外文件。

- [ ] **步骤 5：提交**

提交：`docs(web): 同步核心 AI 页面迁移状态`

## 下一阶段

核心 AI 页面通过整体审查后，编写并执行 `modern-workspace-resource-admin-pages`，迁移 Memory、Evaluation、Extensions、Observability、System、File 与 Profile；最后执行跨服务优化和全断点视觉 QA。
