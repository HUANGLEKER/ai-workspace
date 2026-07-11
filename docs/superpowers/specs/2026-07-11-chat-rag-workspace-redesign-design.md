# Chat / RAG Workspace 重构设计

## 目标与范围

将 Chat 与 RAG 从后台式“两栏会话页”重构为现代 AI Workspace。设计以 **Conversation First、Workspace First、Content First、Less is More** 为准则：默认让用户看到并操控对话，而不是导航、表格或零散工具。

本规格只覆盖 `ai-workspace-web` 的 Chat 与 RAG 视觉架构、组件边界和既有状态的重组；不改变 Go/FastAPI API、SSE 帧语义、会话或消息数据模型。

已和用户确认：

- 采用紧凑产品 Rail + 280px Conversation List + 流式 Chat Workspace 的组合；内容宽度吸收 Content Canvas 的优势。
- Citation、Artifact、Tool Run 采用右侧按需 Inspector，不在普通对话时常驻占宽。
- Assistant 以无厚重卡片的阅读内容块呈现；所有输入能力进入一个 120px 起步的 Composer 工具栏。

## 当前问题诊断

当前 Chat 与 RAG 共用 `ConversationShell.vue`、`ConversationList.vue`、`ConversationComposer.vue` 和 `ConversationMessages.vue`。这带来一致的基础交互，但也把 Chat 限制在传统后台骨架中。

1. `ConversationShell` 只有 300px 会话栏和内容区；应用全局 `Sidebar` 与 `Header` 又在外层存在，形成双重导航与多层边界。
2. 会话项只展示标题、重命名和删除，缺少搜索、时间分组、Pin、Favorite 与单一 More Menu；300px 宽度对应的信息密度过低。
3. 无当前会话时只显示图标与一句提示，既没有任务入口也没有近期上下文，造成大面积无目的空白。
4. Header 只显示标题和零散的记忆、Artifact、清空按钮。模型、上下文、联网、Memory、token、延迟、分享/导出等信息没有统一优先级。
5. Composer 的模型、联网和记忆位于输入框上方，输入框为单行起步、发送按钮游离在右侧，工具分散且不具备沉浸式输入感。
6. Assistant 和 User 均使用气泡/卡片；Assistant 的代码、引用、Thinking、Artifact、反馈操作没有一套渐进披露语法。
7. `ConversationMessages` 在 Artifact 打开时直接固定分屏，长对话会永久失去阅读宽度。RAG 的 Citation 与 Chat 的 Memory/Artifact 需要一个共同的按需上下文容器。

## 信息架构

```
App shell
└─ AI Workspace route (Chat / RAG, full page)
   ├─ ProductRail (72px desktop, 56px compact)
   │  └─ Chat / Knowledge / Memory / Agent / Workflow…
   ├─ ConversationSidebar (280px, collapsible)
   │  ├─ NewConversation
   │  ├─ ConversationSearch
   │  └─ ConversationSections (Today / Yesterday / 7 days / 30 days)
   └─ ConversationWorkspace (fluid)
      ├─ ConversationHeader
      ├─ ConversationViewport
      │  ├─ WelcomeWorkspace | MessageTimeline
      │  └─ ContextInspector (overlay, optional)
      └─ UnifiedComposer
```

Chat 与 RAG 使用同一 `AIWorkspaceLayout`，均有会话、标题栏、消息流、Composer 和 Inspector。路由模式只通过 `workspaceMode: 'chat' | 'rag'` 及插槽确定差异：

- Chat：默认展示模型、联网、Memory、Agent、Workflow、Prompt 与多模态工具。
- RAG：在相同工具栏中加入知识库范围选择和检索状态；SSE `sources` 仍须在 token 前接收、持久化且无损传给消息。
- 引用、Artifact、Run、Memory 都有消息内摘要入口；点击后才打开 Inspector。完整 Citation 继续复用 `CitationPanel`，Memory 继续复用 `MemoryReferencePanel`。

## 新页面 Layout

### 1. Product Rail

Chat/RAG 的 full-page 路由不再渲染当前全宽 `layout/Header.vue` 和展开式 `layout/Sidebar.vue`。改为 72px 深石墨 Rail，顶部为产品标识，中部为产品域图标，底部为主题与用户入口。当前域只使用柔和面色与图标状态，不增加厚重边框。

Rail 在 Laptop 保留，Tablet 转为抽屉；全局导航配置仍来自 `src/layout/navigation.ts`，权限与路由守卫保持原状。

### 2. Conversation Sidebar

默认宽度为 280px，可折叠为 0；不做当前 76px 图标模式，因为会话标题在图标态没有稳定语义。折叠后由 Rail 的 Chat 图标或 Header 的会话按钮重新打开。

固定区按顺序为：新建聊天、搜索、当前筛选；滚动区为 Today、Yesterday、Recent 7 days、Recent 30 days 四组。每条会话显示标题、可选 Pin/Favorite、当前会话左侧 Accent；hover 或键盘聚焦时出现统一 More Menu（Rename、Pin/Unpin、Favorite/Unfavorite、Delete）。删除保留既有确认流。

### 3. Conversation Header

高度为 56px，左侧是可编辑标题和可选 RAG scope 摘要；中间/右侧是低噪声状态胶囊：模型、context、联网、Memory、token、latency。状态采用可点击信息密度，不使用一排独立主按钮。

右端只保留 Share、Copy link、Export、More Menu 图标。`More` 收纳清空会话、生成记忆、会话级设置等低频危险或次级动作；当前的独立“清空”与“生成记忆”按钮删除。

### 4. Conversation Viewport

阅读列最大 860px，Composer 最大 960px，均保持在 Workspace 的视觉中心；超宽屏不把 Markdown 和表格拉成难以阅读的全宽。User 消息位于右侧，使用品牌色、圆角 `16px 16px 4px 16px`。Assistant 位于左侧，以 Avatar、名称/时间、无边框内容块构成；只有代码、表格、引用摘要、Tool/Thinking 等内容需要局部容器。

Assistant 的 Markdown 必须继续使用现有 Worker + DOMPurify 管道，并为标题、引用、列表、代码、表格、图片、公式、Mermaid、Artifact 和 Citation 定义一致的 token。现有 `MermaidView`、`ArtifactPanel`、`CitationPanel` 仍为能力组件，不重新实现渲染或安全逻辑。

流式阶段：首 token 前显示低高度 Skeleton/Thinking 行；token 到达后出现稳定的 Streaming Cursor；完成时淡出 caret 并把流式内容收敛为最终消息。消息插入、hover actions、Inspector 打开均使用 160–220ms opacity/scale，不做整页刷新。

### 5. Welcome Workspace

无当前会话或新建会话时，Workspace 显示：Logo、任务化欢迎语、三张推荐 Prompt、最近使用项、推荐 Agent / Workflow，以及写代码、总结文档、RAG 问答、翻译、生成 SQL 快捷入口。Prompt 点击写入 Composer 或按定义直接执行；不自动改变模型、联网或 Memory，除非该 Prompt 明确带有既有配置。

这替代当前“选择左侧对话”的单句空态；欢迎区和 Composer 垂直居中，避免大面积空白。

### 6. Unified Composer

Composer 固定在 Workspace 底部，基础高度 120px，文本区自动增长至约 240px 后内部滚动。上半部只容纳输入文本与 `/` Prompt Picker；底部是单一工具栏：模型、Temperature、联网、Memory、Agent、Workflow、Prompt、Upload、Voice、Image。发送/停止按钮固定在右下。

工具层级：模型为主控；联网与 Memory 为可见的开关状态；Agent/Workflow/Prompt 为可选上下文入口；Upload/Voice/Image 是图标动作。低频 Temperature 进入模型 Popover，避免始终占位。现有 API 只支持模型、`webSearch` 和 `useMemory` 时，其余按钮先实现为可访问的禁用/说明态或连接既有能力，不能伪造请求参数。

## Inspector 与渐进披露

`ContextInspector` 以右侧 overlay/drawer 方式出现，宽度为 360–420px；打开后不改变消息阅读列的默认宽度。大屏可以允许用户“固定” Inspector，再切换为 resizable split；关闭后回到最大阅读宽度。

支持四种内容：

| Trigger | Inspector content | 既有能力 |
| --- | --- | --- |
| Citation 摘要 | CitationPanel、精确页码/Sheet/quote/OCR/实体关系 | `CitationPanel` |
| Artifact 摘要 | 预览、版本、复制、下载、全屏 | `ArtifactPanel` / `useArtifactPanel` |
| Thinking / Tool Call | 分阶段状态、输入/输出摘要、失败与 retry | `ThinkingIndicator` / Run Timeline pattern |
| Memory 摘要 | 本轮召回及 scope/status 信息 | `MemoryReferencePanel` |

RAG 引用在消息下先显示数量和最相关标题，且保持 `sources` 在 token 前收到的契约；完整证据从摘要打开 Inspector，禁止丢弃任何 `RagSource` 字段。

## 建议组件拆分

删除以 `ConversationShell` 为中心的通用两栏布局，替换/新增下列专注组件：

| Component | 职责 | 迁移来源 |
| --- | --- | --- |
| `AIWorkspaceLayout.vue` | Rail、会话侧栏、主 Workspace 和 responsive slots | 替换 `ConversationShell.vue` |
| `ProductRail.vue` | full-page 产品域导航与主题/账户入口 | 从全局 Sidebar 提取受控变体 |
| `ConversationSidebar.vue` | 新建、搜索、时间分组、列表操作 | 替换 `ConversationList.vue` 的平铺职责 |
| `ConversationListItem.vue` | Accent、Pin/Favorite、More Menu、重命名 | 从旧 `ConversationList` 拆出 |
| `ConversationHeader.vue` | 标题、运行状态、Share/Export/More | 从 Chat/RAG 页模板抽出 |
| `WelcomeWorkspace.vue` | 空态、推荐 Prompt、近期与快捷行动 | 替换页面内空态 |
| `MessageTimeline.vue` | message、stream、skeleton、scroll anchor | 演进 `ConversationMessages` / `ChatMessageList` |
| `AssistantMessage.vue` | metadata、Markdown、actions、上下文摘要 | 拆分旧 `ChatMessageItem` |
| `UserMessage.vue` | 轻量用户气泡和编辑入口 | 拆分旧 `ChatMessageItem` |
| `ContextInspector.vue` | drawer / pinned split、内容路由 | 从现有固定 Artifact split 演进 |
| `UnifiedComposer.vue` | 120px 输入区与工具栏 | 替换 `ConversationComposer.vue` |
| `ComposerToolbelt.vue` | 工具选择/开关，向上 emit 语义动作 | 从 Composer 继续拆分 |

保留 `PromptPicker`、`MermaidView`、`CitationPanel`、`MemoryReferencePanel`、`ArtifactPanel`、`useChatScroll`、`useStreamingMarkdown` 与 `useThinkingPhases`。不要为视觉重构新建第二个 Chat/RAG 状态源；Chat 与 RAG 仍分别使用既有 Pinia store。

## 响应式与 Dark Mode

| 断点 | 行为 |
| --- | --- |
| Desktop >= 1280px | Rail 72px + 280px Conversation Sidebar + fluid Workspace；Inspector overlay，用户可固定。 |
| Laptop 1024–1279px | Rail 56px，侧栏 248px；Header 将低优先级 token/latency 收进状态 Popover。 |
| Tablet 768–1023px | Rail 与会话列表均为 overlay drawer；Workspace 全宽；Inspector 为全屏侧抽屉。 |
| < 768px | 保持现有移动端抽屉与全宽 Composer；工具栏水平滚动或溢出到 More，禁止压缩文字输入。 |

Dark Mode 使用深石墨表面而非纯黑；层次依赖 surface elevation 和柔和阴影，不依赖遍布页面的边框。主品牌色在 dark 下稍降饱和度，确保消息、code、Citation 与 disabled 状态满足当前可访问性对比度要求。

## 迁移与验证

1. 将 Chat/RAG 标记为专用 full-page Workspace route，并保证其他页面继续使用全局 `Sidebar + Header`。
2. 在不改 store/API 的前提下先落地 `AIWorkspaceLayout`、Sidebar、Header 和 Welcome；为 Chat、RAG 接入相同 slots。
3. 重构 Timeline/消息项和 Composer；保持 `streamSSE`、取消、token 更新、`sources`、`usage`、`title`、`status`、`memory` 全部既有回调契约。
4. 把 Artifact 固定 split 迁移为 Inspector，逐项接入 Citation、Memory 与 Tool/Thinking；保留 Keyboard focus trap、Escape 关闭和返回触发按钮的焦点。
5. 以 Pinia/API/composable 测试覆盖会话分组、菜单动作、状态映射、Composer emit 和 Inspector reducer；不以脆弱截图 DOM 测试替代 SSE/引用契约测试。

验收标准：Chat 与 RAG 均不再渲染旧 `ConversationShell`；普通聊天在没有 Inspector 时得到最大阅读空间；RAG 引用完整保留；流式取消和收敛无回归；暗色和三个断点可用；最终运行 `pnpm run openapi:check`、`pnpm exec vue-tsc --noEmit`、`pnpm test`、`pnpm build`。
