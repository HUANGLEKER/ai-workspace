# 欢迎页提示卡片点击修复实现计划

> **面向 AI 代理的工作者：** 必需子技能：使用 superpowers:subagent-driven-development（推荐）或 superpowers:executing-plans 逐任务实现此计划。步骤使用复选框（`- [ ]`）语法来跟踪进度。

**目标：** 点击普通对话或 RAG 欢迎卡片后，创建对应会话并把模板显示在可见输入框中；RAG 未选择知识库时明确提示。

**架构：** 在共享的 `chat/workspace.ts` 中增加一个小型欢迎提示词编排函数，负责“检查前置条件 → 创建并选择会话 → 写入提示词”的固定顺序。Chat 与 RAG 页面只提供各自的 store 操作、提示回调和错误提示，保留现有会话边界。

**技术栈：** Vue 3、TypeScript、Pinia、Vitest 4、pnpm

---

## 文件结构

- 修改：`ai-workspace-web/src/components/chat/workspace.ts`，提供可独立测试的欢迎提示词会话编排函数。
- 修改：`ai-workspace-web/src/components/chat/__tests__/workspace.spec.ts`，覆盖创建顺序、不可用状态和失败传播。
- 修改：`ai-workspace-web/src/views/chat/index.vue`，将欢迎卡片事件连接到普通会话创建流程。
- 修改：`ai-workspace-web/src/views/knowledge/rag/index.vue`，将欢迎卡片事件连接到 RAG 会话创建流程并校验知识库。

### 任务 1：欢迎提示词编排契约

**文件：**
- 修改：`ai-workspace-web/src/components/chat/__tests__/workspace.spec.ts`
- 修改：`ai-workspace-web/src/components/chat/workspace.ts`

- [ ] **步骤 1：编写失败的测试**

在 `workspace.spec.ts` 中导入 `openWelcomePrompt`，添加测试验证创建、选择和写入顺序，以及不可用时不创建：

```ts
it('creates and selects a session before exposing a welcome prompt', async () => {
  const calls: string[] = []
  await openWelcomePrompt('帮我规划接口', {
    available: true,
    createSession: async () => { calls.push('create'); return { id: 7 } },
    selectSession: async (session) => { calls.push(`select:${session.id}`) },
    setPrompt: (prompt) => { calls.push(`prompt:${prompt}`) },
    onUnavailable: () => calls.push('unavailable')
  })
  expect(calls).toEqual(['create', 'select:7', 'prompt:帮我规划接口'])
})

it('reports an unavailable prerequisite without creating a session', async () => {
  const calls: string[] = []
  const created = vi.fn()
  await openWelcomePrompt('基于知识库回答', {
    available: false,
    createSession: created,
    selectSession: async () => {},
    setPrompt: () => {},
    onUnavailable: () => calls.push('unavailable')
  })
  expect(created).not.toHaveBeenCalled()
  expect(calls).toEqual(['unavailable'])
})
```

- [ ] **步骤 2：运行测试验证失败**

运行：`pnpm exec vitest run src/components/chat/__tests__/workspace.spec.ts`

预期：FAIL，提示 `openWelcomePrompt` 尚未从 `workspace.ts` 导出。

- [ ] **步骤 3：编写最少实现代码**

在 `workspace.ts` 中加入：

```ts
export interface WelcomePromptActions<T> {
  available: boolean
  createSession: () => Promise<T>
  selectSession: (session: T) => Promise<void>
  setPrompt: (prompt: string) => void
  onUnavailable: () => void
}

export async function openWelcomePrompt<T>(prompt: string, actions: WelcomePromptActions<T>) {
  if (!actions.available) {
    actions.onUnavailable()
    return
  }
  const session = await actions.createSession()
  await actions.selectSession(session)
  actions.setPrompt(prompt)
}
```

- [ ] **步骤 4：运行测试验证通过**

运行：`pnpm exec vitest run src/components/chat/__tests__/workspace.spec.ts`

预期：PASS，新增与既有 workspace 测试全部通过。

### 任务 2：连接 Chat 与 RAG 页面

**文件：**
- 修改：`ai-workspace-web/src/views/chat/index.vue`
- 修改：`ai-workspace-web/src/views/knowledge/rag/index.vue`

- [ ] **步骤 1：扩展失败测试覆盖错误传播**

在 `workspace.spec.ts` 中添加：

```ts
it('does not expose the prompt when session creation fails', async () => {
  const setPrompt = vi.fn()
  await expect(openWelcomePrompt('总结文档', {
    available: true,
    createSession: async () => { throw new Error('offline') },
    selectSession: async () => {},
    setPrompt,
    onUnavailable: () => {}
  })).rejects.toThrow('offline')
  expect(setPrompt).not.toHaveBeenCalled()
})
```

- [ ] **步骤 2：运行测试并确认契约通过**

运行：`pnpm exec vitest run src/components/chat/__tests__/workspace.spec.ts`

预期：PASS；该测试锁定页面可复用的失败语义。

- [ ] **步骤 3：实现普通对话连接**

把 `WelcomeWorkspace` 的监听改为 `@prompt="handleWelcomePrompt"`，导入 `openWelcomePrompt`，并添加：

```ts
async function handleWelcomePrompt(prompt: string) {
  try {
    await openWelcomePrompt(prompt, {
      available: true,
      createSession: chatStore.createSession,
      selectSession,
      setPrompt: (value) => { inputText.value = value },
      onUnavailable: () => {}
    })
  } catch {
    toast.error('创建对话失败')
  }
}
```

- [ ] **步骤 4：实现 RAG 连接和知识库提示**

把 RAG 页 `WelcomeWorkspace` 的监听改为 `@prompt="handleWelcomePrompt"`，导入 `openWelcomePrompt`，并添加：

```ts
async function handleWelcomePrompt(prompt: string) {
  try {
    await openWelcomePrompt(prompt, {
      available: !!selectedKbId.value,
      createSession: ragStore.createSession,
      selectSession,
      setPrompt: (value) => { inputText.value = value },
      onUnavailable: () => toast.warning('请先选择知识库')
    })
  } catch {
    toast.error('创建问答失败')
  }
}
```

- [ ] **步骤 5：运行相关测试和类型检查**

运行：

```bash
pnpm exec vitest run src/components/chat/__tests__/workspace.spec.ts
pnpm exec vue-tsc --noEmit
```

预期：测试 PASS；类型检查退出码 0。

### 任务 3：完整 Web 验证

**文件：**
- 验证：`ai-workspace-web/`

- [ ] **步骤 1：执行 OpenAPI 契约检查**

运行：`pnpm run openapi:check`

预期：退出码 0。

- [ ] **步骤 2：执行完整测试**

运行：`pnpm test`

预期：全部测试通过，无失败用例。

- [ ] **步骤 3：执行生产构建**

运行：`pnpm build`

预期：退出码 0，Vite 构建成功。

- [ ] **步骤 4：检查变更范围和补丁格式**

运行：

```bash
git diff --check
git status --short
git diff -- ai-workspace-web/src/components/chat/workspace.ts ai-workspace-web/src/components/chat/__tests__/workspace.spec.ts ai-workspace-web/src/views/chat/index.vue ai-workspace-web/src/views/knowledge/rag/index.vue
```

预期：没有空白错误，且代码变更只包含本计划列出的四个 Web 文件。
