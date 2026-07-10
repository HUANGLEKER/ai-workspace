# Sprint 19B 前端升级实现计划

> **面向 AI 代理的工作者：** 必需子技能：使用 superpowers:subagent-driven-development（推荐）或 superpowers:executing-plans 逐任务实现此计划。步骤使用复选框（`- [ ]`）语法来跟踪进度。

**目标：** 完成 AI Workspace 前端升级计划的导航、跨模块展示组件、页面整合和自动化验证。

**架构：** 将仅渲染的可复用组件置于 `src/components/ui` 或领域组件目录，页面继续负责 API 请求与状态。保持路由向后兼容，所有视觉样式使用现有设计令牌和 Tailwind。

**技术栈：** Vue 3、TypeScript、Vitest、Tailwind CSS 4、Radix Vue。

---

### 任务 1：补齐导航的信息架构契约

**文件：**
- 修改：`ai-workspace-web/src/layout/navigation.ts`
- 修改：`ai-workspace-web/src/layout/__tests__/navigation.spec.ts`

- [ ] **步骤 1：编写失败的导航测试**

```ts
it('exposes all Sprint 19B product domains in navigation', () => {
  expect(navGroups.flatMap((group) => group.items).map((item) => item.path))
    .toEqual(expect.arrayContaining(['/chat', '/knowledge/base', '/memory', '/agent', '/workflow', '/evaluation/dataset', '/plugin', '/observability']))
})
```

- [ ] **步骤 2：运行测试验证失败**

运行：`pnpm test -- src/layout/__tests__/navigation.spec.ts`

预期：FAIL，导航域断言未满足。

- [ ] **步骤 3：实现领域分组和兼容高亮**

```ts
export const isNavItemActive = (currentPath: string, itemPath: string) =>
  currentPath === itemPath || currentPath.startsWith(`${itemPath}/`)
```

按设计将页面入口归入目标产品域，不删除既有路径。

- [ ] **步骤 4：运行测试验证通过**

运行：`pnpm test -- src/layout/__tests__/navigation.spec.ts`

预期：PASS。

### 任务 2：测试先行实现展示原语

**文件：**
- 创建：`ai-workspace-web/src/components/ui/CostBadge.vue`
- 创建：`ai-workspace-web/src/components/ui/JsonViewer.vue`
- 创建：`ai-workspace-web/src/components/ui/TraceLink.vue`
- 创建：`ai-workspace-web/src/components/ui/EvalMetricCard.vue`
- 修改：`ai-workspace-web/src/components/ui/index.ts`
- 测试：`ai-workspace-web/src/components/ui/__tests__/display-primitives.spec.ts`

- [ ] **步骤 1：编写失败的组件渲染测试**

```ts
it('renders a formatted cost and optional token count', () => {
  const wrapper = mount(CostBadge, { props: { cost: 0.0123, totalTokens: 42 } })
  expect(wrapper.text()).toContain('USD 0.012300')
  expect(wrapper.text()).toContain('42 Token')
})
```

- [ ] **步骤 2：运行测试验证失败**

运行：`pnpm test -- src/components/ui/__tests__/display-primitives.spec.ts`

预期：FAIL，组件尚不存在。

- [ ] **步骤 3：实现最小展示组件与出口**

```vue
<template><span class="inline-flex items-center rounded-full bg-surface px-2 py-1 text-xs text-ink-muted">{{ label }}</span></template>
<script setup lang="ts">const props = withDefaults(defineProps<{ cost?: number; totalTokens?: number; currency?: string }>(), { cost: 0, currency: 'USD' })</script>
```

`JsonViewer` 安全解析 JSON 后格式化，解析失败回退原文本；`TraceLink` 显示 `-` 或可复制的 trace/request 标识；`EvalMetricCard` 复用指标卡令牌。

- [ ] **步骤 4：运行测试验证通过**

运行：`pnpm test -- src/components/ui/__tests__/display-primitives.spec.ts`

预期：PASS。

### 任务 3：测试先行实现运行、引用、记忆和审批组件

**文件：**
- 创建：`ai-workspace-web/src/components/RunTimeline.vue`
- 创建：`ai-workspace-web/src/components/chat/CitationPanel.vue`
- 创建：`ai-workspace-web/src/components/chat/MemoryReferencePanel.vue`
- 创建：`ai-workspace-web/src/components/workflow/ApprovalCard.vue`
- 测试：`ai-workspace-web/src/components/__tests__/runtime-panels.spec.ts`

- [ ] **步骤 1：编写失败的状态与空态测试**

```ts
it('renders failed timeline steps and their error', () => {
  const wrapper = mount(RunTimeline, { props: { steps: [{ id: 1, label: 'LLM', status: 'FAILED', error: 'timeout' }] } })
  expect(wrapper.text()).toContain('FAILED')
  expect(wrapper.text()).toContain('timeout')
})
```

- [ ] **步骤 2：运行测试验证失败**

运行：`pnpm test -- src/components/__tests__/runtime-panels.spec.ts`

预期：FAIL，组件尚不存在。

- [ ] **步骤 3：实现最小可复用组件**

```ts
export interface TimelineStep { id: string | number; label: string; status: string; output?: unknown; error?: string; latencyMs?: number }
```

`CitationPanel` 从既有 `RagSources` 迁移精确引用渲染；`MemoryReferencePanel` 呈现 `MemoryReference[]`；`ApprovalCard` 通过 `approve`/`reject` emit 将写操作留在 Workflow 页面。

- [ ] **步骤 4：运行测试验证通过**

运行：`pnpm test -- src/components/__tests__/runtime-panels.spec.ts`

预期：PASS。

### 任务 4：将公共组件整合到业务页面

**文件：**
- 修改：`ai-workspace-web/src/components/chat/RagSources.vue`
- 修改：`ai-workspace-web/src/views/knowledge/rag/index.vue`
- 修改：`ai-workspace-web/src/views/agent/index.vue`
- 修改：`ai-workspace-web/src/views/workflow/index.vue`
- 修改：`ai-workspace-web/src/views/observability/index.vue`
- 修改：`ai-workspace-web/src/views/evaluation/ExperimentReport.vue`

- [ ] **步骤 1：编写失败的页面集成测试**

```ts
it('uses the evaluation metric component for report summaries', async () => {
  const source = await readFile(new URL('../ExperimentReport.vue', import.meta.url), 'utf8')
  expect(source).toContain('EvalMetricCard')
})
```

- [ ] **步骤 2：运行测试验证失败**

运行：`pnpm test -- src/components/__tests__/runtime-panels.spec.ts`

预期：FAIL，页面尚未引入统一组件。

- [ ] **步骤 3：替换重复渲染并保持 API 不变**

```vue
<RunTimeline :steps="runSteps.map(toTimelineStep)" />
<JsonViewer :value="result.output" />
<ApprovalCard :approval="approval" @approve="handleApproval(approval.id, true)" @reject="handleApproval(approval.id, false)" />
```

评测报告迁移到 `PageShell`/`PageHeader`/`MetricCard`/`AppTable`；RAG 保持 `RagSources` 导出，但委托给 `CitationPanel`，避免破坏现有调用方。

- [ ] **步骤 4：运行类型检查**

运行：`pnpm exec vue-tsc --noEmit`

预期：exit 0。

### 任务 5：运行全部前端验证

**文件：**
- 修改：`README.md`
- 修改：`CLAUDE.md`
- 修改：`AGENTS.md`

- [ ] **步骤 1：同步文档中的前端公共组件与导航描述**

```md
Sprint 19B 将运行轨迹、精确引用、记忆参考、评测指标与 Trace/成本展示收敛为复用组件。
```

- [ ] **步骤 2：运行外部契约检查**

运行：`pnpm run openapi:check`

预期：exit 0。

- [ ] **步骤 3：运行完整单测与生产构建**

运行：`pnpm test; pnpm build`

预期：两条命令 exit 0。

- [ ] **步骤 4：检查改动范围**

运行：`git diff --check; git status --short`

预期：无空白错误，仅包含 Sprint 19B 文件。
