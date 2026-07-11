# Chat / RAG Workspace 重构实现计划

> **面向 AI 代理的工作者：** 必需子技能：使用 superpowers:subagent-driven-development（推荐）或 superpowers:executing-plans 逐任务实现此计划。步骤使用复选框（`- [ ]`）语法来跟踪进度。

**目标：** 将 Chat 和 RAG 迁移到统一的 content-first 三栏 AI Workspace，同时保持现有会话、SSE、引用、记忆与 Artifact 契约。

**架构：** 以 `AIWorkspaceLayout` 取代共享的 `ConversationShell`，由页面注入模式化会话列表、Header、Welcome 和 Composer。消息时间线继续使用既有 store 与流式 composable；Context Inspector 以 overlay 取代 Artifact 的默认分栏，并复用现有 Citation、Memory 与 Artifact 能力组件。

**技术栈：** Vue 3.5、TypeScript、Pinia、Tailwind CSS 4、Radix Vue、Lucide、Vitest。

---

## 文件结构

- 创建：`ai-workspace-web/src/components/chat/AIWorkspaceLayout.vue` — Rail、可折叠会话侧栏、workspace slots 与 Inspector overlay。
- 创建：`ai-workspace-web/src/components/chat/ConversationSidebar.vue` — 搜索、时间分组、会话菜单和选择。
- 创建：`ai-workspace-web/src/components/chat/ConversationHeader.vue` — 标题、状态胶囊和收纳动作。
- 创建：`ai-workspace-web/src/components/chat/WelcomeWorkspace.vue` — Chat/RAG 空状态和快捷 prompt。
- 创建：`ai-workspace-web/src/components/chat/UnifiedComposer.vue` — 120px Composer 与单一工具栏。
- 修改：`ai-workspace-web/src/components/chat/ConversationMessages.vue` — Inspector overlay，移除默认 Artifact split。
- 修改：`ai-workspace-web/src/components/chat/ChatMessageItem.vue`、`ChatMessageList.vue` — content-first Assistant、消息 metadata 与新空态删除。
- 修改：`ai-workspace-web/src/views/chat/index.vue`、`ai-workspace-web/src/views/knowledge/rag/index.vue` — 将既有状态/流式回调接入新布局。
- 创建：`ai-workspace-web/src/components/chat/__tests__/workspace-layout.spec.ts`、`conversation-sidebar.spec.ts`、`unified-composer.spec.ts` — 行为回归测试。

### 任务 1：建立 Workspace 骨架与会话导航

**文件：** 创建 `AIWorkspaceLayout.vue`、`ConversationSidebar.vue`；测试 `workspace-layout.spec.ts`、`conversation-sidebar.spec.ts`。

- [ ] **步骤 1：编写失败的组件测试**

```ts
it('collapses the conversation sidebar without hiding the workspace slot', async () => {
  const wrapper = mount(AIWorkspaceLayout, { slots: { workspace: '<p>workspace</p>' } })
  await wrapper.get('[aria-label="收起会话列表"]').trigger('click')
  expect(wrapper.get('[data-testid="conversation-sidebar"]').classes()).toContain('w-0')
  expect(wrapper.text()).toContain('workspace')
})
```

- [ ] **步骤 2：运行测试验证失败**

运行：`pnpm exec vitest run src/components/chat/__tests__/workspace-layout.spec.ts`

预期：FAIL，报错 `Failed to resolve import AIWorkspaceLayout`。

- [ ] **步骤 3：实现最小 Workspace 骨架**

```vue
<aside data-testid="conversation-sidebar" :class="sidebarOpen ? 'w-[280px]' : 'w-0 overflow-hidden'">
  <slot name="sidebar" />
</aside>
<main class="min-w-0 flex-1"><slot name="workspace" /></main>
```

- [ ] **步骤 4：运行测试验证通过**

运行：`pnpm exec vitest run src/components/chat/__tests__/workspace-layout.spec.ts src/components/chat/__tests__/conversation-sidebar.spec.ts`

预期：PASS。

- [ ] **步骤 5：提交**

运行：`git add ai-workspace-web/src/components/chat/AIWorkspaceLayout.vue ai-workspace-web/src/components/chat/ConversationSidebar.vue ai-workspace-web/src/components/chat/__tests__ && git commit -m "feat(chat): 添加工作区骨架与会话导航"`

### 任务 2：建立 Header、欢迎态和统一 Composer

**文件：** 创建 `ConversationHeader.vue`、`WelcomeWorkspace.vue`、`UnifiedComposer.vue`；测试 `unified-composer.spec.ts`。

- [ ] **步骤 1：编写失败的 Composer 测试**

```ts
it('emits send and retains web search and memory in its shared toolbelt', async () => {
  const wrapper = mount(UnifiedComposer, { props: { modelValue: 'hello', webSearch: true, useMemory: true } })
  await wrapper.get('[aria-label="发送消息"]').trigger('click')
  expect(wrapper.emitted('send')).toHaveLength(1)
  expect(wrapper.text()).toContain('联网')
  expect(wrapper.text()).toContain('Memory')
})
```

- [ ] **步骤 2：运行测试验证失败**

运行：`pnpm exec vitest run src/components/chat/__tests__/unified-composer.spec.ts`

预期：FAIL，报错 `Failed to resolve import UnifiedComposer`。

- [ ] **步骤 3：实现最小可用组件**

```vue
<AppTextarea :rows="4" auto-grow :model-value="modelValue" @update:model-value="emit('update:modelValue', $event)" />
<footer><button @click="emit('update:webSearch', !webSearch)">联网</button><button @click="emit('update:useMemory', !useMemory)">Memory</button><button aria-label="发送消息" @click="emit('send')"><Send /></button></footer>
```

- [ ] **步骤 4：运行测试验证通过**

运行：`pnpm exec vitest run src/components/chat/__tests__/unified-composer.spec.ts`

预期：PASS。

- [ ] **步骤 5：提交**

运行：`git add ai-workspace-web/src/components/chat/{ConversationHeader,WelcomeWorkspace,UnifiedComposer}.vue ai-workspace-web/src/components/chat/__tests__/unified-composer.spec.ts && git commit -m "feat(chat): 添加工作区标题与统一输入区"`

### 任务 3：将消息与 Artifact 改为渐进披露

**文件：** 修改 `ConversationMessages.vue`、`ChatMessageItem.vue`、`ChatMessageList.vue`；测试 `workspace-layout.spec.ts`。

- [ ] **步骤 1：编写失败的 Inspector 测试**

```ts
it('keeps the message viewport full width until an artifact is explicitly opened', async () => {
  const artifact = createArtifactPanelWithOneArtifact()
  const wrapper = mount(ConversationMessages, { props: baseProps({ artifact }) })
  expect(wrapper.find('[data-testid="context-inspector"]').exists()).toBe(false)
  await wrapper.get('[data-testid="open-artifact"]').trigger('click')
  expect(wrapper.get('[data-testid="context-inspector"]').isVisible()).toBe(true)
})
```

- [ ] **步骤 2：运行测试验证失败**

运行：`pnpm exec vitest run src/components/chat/__tests__/workspace-layout.spec.ts`

预期：FAIL，默认 `SplitterPanel` 仍被渲染。

- [ ] **步骤 3：实现 overlay Inspector 与 content-first message**

```vue
<section class="relative flex flex-1 overflow-hidden"><ChatMessageList ... /><aside v-if="artifact.open.value" data-testid="context-inspector" class="absolute inset-y-0 right-0 w-full max-w-[420px] shadow-2xl"><ArtifactPanel ... /></aside></section>
```

- [ ] **步骤 4：运行测试验证通过**

运行：`pnpm exec vitest run src/components/chat/__tests__/workspace-layout.spec.ts`

预期：PASS。

- [ ] **步骤 5：提交**

运行：`git add ai-workspace-web/src/components/chat/{ConversationMessages,ChatMessageItem,ChatMessageList}.vue ai-workspace-web/src/components/chat/__tests__/workspace-layout.spec.ts && git commit -m "feat(chat): 将上下文改为按需 Inspector"`

### 任务 4：迁移 Chat 页面

**文件：** 修改 `ai-workspace-web/src/views/chat/index.vue`。

- [ ] **步骤 1：编写失败的页面集成测试**

```ts
it('renders the Chat welcome workspace before a session is selected', async () => {
  const wrapper = mount(ChatPage, { global: chatStoreWithoutCurrentSession() })
  expect(wrapper.text()).toContain('今天想一起完成什么')
})
```

- [ ] **步骤 2：运行测试验证失败**

运行：`pnpm exec vitest run src/views/chat/__tests__/index.spec.ts`

预期：FAIL，旧空态仍为“选择左侧对话”。

- [ ] **步骤 3：以新组件替换页面骨架，保留现有流式函数**

```vue
<AIWorkspaceLayout><template #sidebar><ConversationSidebar ... /></template><template #workspace><WelcomeWorkspace v-if="!currentSession" mode="chat" @prompt="inputText = $event" /><ConversationMessages v-else ...><template #composer><UnifiedComposer ... /></template></ConversationMessages></template></AIWorkspaceLayout>
```

- [ ] **步骤 4：运行测试验证通过**

运行：`pnpm exec vitest run src/views/chat/__tests__/index.spec.ts`

预期：PASS；既有 SSE 单测保持通过。

- [ ] **步骤 5：提交**

运行：`git add ai-workspace-web/src/views/chat/index.vue ai-workspace-web/src/views/chat/__tests__/index.spec.ts && git commit -m "feat(chat): 迁移到 AI Workspace 布局"`

### 任务 5：迁移 RAG 页面并做全量验证

**文件：** 修改 `ai-workspace-web/src/views/knowledge/rag/index.vue` 与受影响测试。

- [ ] **步骤 1：编写失败的 RAG 集成测试**

```ts
it('shows the selected knowledge base in the workspace header and preserves live sources', async () => {
  const wrapper = mount(RagPage, { global: ragStoreWithKbAndSources() })
  expect(wrapper.text()).toContain('产品知识库')
  expect(wrapper.findComponent(ConversationMessages).props('liveSources')).toHaveLength(1)
})
```

- [ ] **步骤 2：运行测试验证失败**

运行：`pnpm exec vitest run src/views/knowledge/rag/__tests__/index.spec.ts`

预期：FAIL，尚未渲染新 Header。

- [ ] **步骤 3：迁移 RAG 视图并保持现有 `sources` / `memory` / usage 回调**

```vue
<ConversationHeader :title="currentSession.title" :scope-label="selectedKbName" :usage="displayUsage" /><ConversationMessages :live-sources="liveSources" ...><template #composer><UnifiedComposer placeholder="输入你的问题，回答将引用文档内容..." ... /></template></ConversationMessages>
```

- [ ] **步骤 4：运行针对性和全量验证**

运行：`pnpm run openapi:check && pnpm exec vue-tsc --noEmit && pnpm test && pnpm build`

预期：全部退出码为 0。

- [ ] **步骤 5：提交**

运行：`git add ai-workspace-web/src/views/knowledge/rag/index.vue ai-workspace-web/src/views/knowledge/rag/__tests__/index.spec.ts && git commit -m "feat(rag): 迁移到 AI Workspace 布局"`
