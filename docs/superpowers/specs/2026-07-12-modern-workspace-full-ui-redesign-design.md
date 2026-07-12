# AI Workspace 全站现代工作台重构设计

## 目标

将前端全部页面统一重构为现代化 Workspace，并以参考图的“产品 Rail、全局顶部操作区、中央任务画布、按需上下文面板”为主要视觉语言。重构允许调整 Go Gateway 与 AI Runtime，以减少请求和简化流程，但必须保留全部现有核心功能、权限隔离、数据语义和既有 API 的向后兼容性。

本设计继承 `2026-07-11-chat-rag-workspace-redesign-design.md` 中已经确认的 Chat/RAG 会话优先原则，并将其扩展到全站。若两份规格在全局壳层、颜色或响应式行为上存在差异，以本规格为准；Chat/RAG 的 SSE、消息、Composer、引用和 Inspector 细节继续沿用原规格。

## 设计原则

1. **任务优先**：高频动作一步可达，避免为了展示功能而增加页面层级。
2. **统一但不僵化**：全站共享设计令牌和 Workspace Shell；聊天、画布、数据表等任务使用适合自身的工作区变体。
3. **渐进披露**：低频设置和上下文信息进入右侧面板、抽屉或 More 菜单。
4. **能力不缩水**：可以合并重复入口和删除低价值交互，但所有现有核心能力仍然可达。
5. **契约兼容**：新增聚合接口优先；旧接口除非有兼容层，否则不删除、不改变既有语义。
6. **全断点可用**：移动端不能通过隐藏功能换取表面整洁。

## 全局信息架构

### Workspace Shell

认证后的页面统一使用 `WorkspaceShell`：

- **Product Rail**：桌面端为可折叠图标导航，按首页、对话、知识、记忆、智能体、工作流、评测、扩展、观测、系统分域。当前域使用高亮胶囊与细色条标识。
- **Global Header**：承载全局搜索/命令、服务状态、分享、当前页面主操作和用户菜单。页面内部不再重复全局操作。
- **Main Workspace**：唯一主内容区，根据任务采用标准页、分栏页、会话页或画布页。
- **Context Panel**：按需展示知识空间、检索策略、引用、变量、运行详情或调试信息；默认不永久挤压主内容。
- **Domain Nav**：域内二级导航，替代同一产品域的多个一级入口。

登录和强制改密使用独立认证布局，不加载 Workspace Shell。

### 导航归并

| 一级域 | 包含能力 |
| --- | --- |
| 首页 | 工作台概览、最近任务、服务状态、用量摘要 |
| 对话 | Chat 会话与相关任务入口 |
| 知识 | 知识库、文档、RAG |
| 记忆 | Memory 搜索、筛选、详情和维护 |
| 智能体 | Agent、Team、运行记录 |
| 工作流 | Workflow 定义、画布、运行与审批 |
| 评测 | Dataset、Experiment、Report |
| 扩展 | Tool、Plugin、MCP、Webhook |
| 观测 | Monitor、调用、用量、成本、Trace |
| 系统 | Model、User、Job 等管理能力 |

File 作为全局资源入口，Profile 放入用户菜单。导航配置仍以 `src/layout/navigation.ts` 为唯一事实源；管理员入口同时受导航可见性和路由守卫保护。

## 视觉系统

### 设计令牌

在全局样式层集中定义颜色、字体、间距、圆角、阴影、边框、层级、断点和动效令牌。业务页面禁止散落未经语义化的颜色和尺寸常量。

- 冷白、浅灰紫作为亮色背景，蓝紫色作为主品牌色。
- 使用留白、细边框和轻阴影建立层级，减少厚重卡片和无意义渐变。
- 暗色主题使用深石墨表面而非纯黑，并为品牌色、代码、引用、禁用态提供足够对比度。
- 动效限定在导航切换、面板展开、状态反馈和流式内容，时长以 160–220ms 为主，并遵循 `prefers-reduced-motion`。
- 数据密集页面提供紧凑密度，不能为了现代化降低扫描效率。

### 页面骨架与通用组件

升级现有 `PageShell`、`PageHeader`、`PageToolbar`，并新增或统一以下职责：

| 组件 | 职责 |
| --- | --- |
| `WorkspaceShell` | Rail、Header、主工作区与响应式容器 |
| `ProductRail` | 产品域导航、主题和用户入口 |
| `DomainNav` | 域内二级导航 |
| `ContextPanel` | overlay、drawer 和可选 pinned split |
| `CommandPalette` | 全局搜索、导航和命令入口 |
| `ContentSection` | 标准内容分区 |
| `StatStrip` | 紧凑指标摘要 |
| `SplitWorkspace` | 列表/详情、主区/Inspector 自适应分栏 |
| `MobileActionBar` | 移动端主要操作与安全区适配 |

按钮、输入框、选择器、表格、分页、弹窗、抽屉、标签、Toast、Confirm、Loading、Empty、Error 和 Permission 状态继续在 `src/components/ui/` 集中维护并统一导出。业务页面不得复制基础控件和反馈样式。

## 产品域页面设计

### 首页

首屏展示继续任务、最近会话、知识空间、运行任务、用量和服务健康。卡片必须对应可执行动作，避免纯展示型仪表盘。新建会话、上传文档和创建 Agent 等高频动作可直接进入相应工作区。

### Chat 与 RAG

使用会话侧栏、消息工作区、统一 Composer 和按需 Inspector。新建会话不经过中间页；模型、联网、Memory 和知识范围在工作区内设置。RAG 的 `sources` 必须先于 token 接收，所有精确引用字段无损保留。完整交互沿用既有 Chat/RAG 重构规格。

### Knowledge

知识库进入后在同一上下文中展示文档、索引状态、上传和失败重试。知识库切换使用域内导航或选择器，避免“列表页—详情页—文档页”的重复壳层。上传进度和异步构建状态持续可见。

### Memory

统一为搜索、scope/status 筛选、结果列表和详情抽屉。编辑、归档或删除保持资源归属校验和危险操作确认。

### Agent 与 Team

定义列表和配置使用分栏工作区；运行进入沉浸式视图。步骤时间线、成本、Trace、结构化输出、工具调用和错误集中在运行上下文中，不分散到多个页面。

### Workflow

画布占据主区域，节点配置、变量和运行信息复用右侧 Context Panel。审批在运行上下文内完成。复杂画布在移动端进入专用全屏模式，不裁掉节点配置能力。

### Evaluation

Dataset、Experiment、Report 使用域内标签导航。实验详情直接关联指标、样本和运行记录，减少重复返回列表再查找的流程。

### Extensions

Tool、Plugin、MCP、Webhook 合并为扩展中心，通过类型、状态和搜索筛选。创建和编辑复用一致表单骨架；协议差异保留在具体配置区。

### Observability

Monitor 与 Observability 合并入口，通过概览、调用、成本和 Trace 等视图切换。摘要与明细共享时间范围和过滤条件，避免每个页面重复选择。

### System

Model、User、Job 采用紧凑管理工作台。批量操作、筛选和详情抽屉保持一致；管理员权限同时由前端守卫和服务端 RBAC 约束。

## 交互缩减规则

1. 高频创建、搜索、切换和继续任务应在一次操作内到达。
2. 轻量编辑使用 Context Panel 或抽屉；不会打断上下文的操作不使用居中弹窗。
3. 只有高风险确认、复杂向导或必须独占空间的任务使用 Modal 或独立页面。
4. 重复入口合并到主操作或 More 菜单；删除入口时必须保留清晰的替代路径。
5. 页面刷新后恢复当前域、资源或会话上下文；导航折叠、面板状态和密度偏好本地持久化。
6. 旧路由保留兼容重定向，确保书签和外部链接继续有效。

## 响应式与可访问性

| 断点 | 行为 |
| --- | --- |
| `>= 1280px` | Rail + fluid workspace；Context Panel 默认 overlay，可由特定页面固定 |
| `1024–1279px` | 紧凑 Rail；次要 Header 信息进入状态 Popover |
| `768–1023px` | Rail 与域内导航转为 drawer；Context Panel 为全高抽屉 |
| `< 768px` | 顶部栏、抽屉导航、全屏内容和 `MobileActionBar`；复杂任务进入专用全屏模式 |

所有交互支持键盘可达、清晰焦点、Escape 关闭并恢复触发点焦点。颜色对比、触控目标、屏幕阅读器标签和减少动效纳入组件验收。移动端不得隐藏核心功能；必要时使用水平滚动、折叠组或全屏任务模式。

## 后端协同优化边界

允许修改 Go Gateway 与 AI Runtime，以支持：

- 页面初始化聚合接口，减少串行请求和重复鉴权。
- 统一分页、搜索、筛选和排序能力。
- 更及时的任务、索引和服务状态反馈。
- 对现有流式能力的性能和断连收敛优化。

约束如下：

- 浏览器仍只访问 `/api/*`；FastAPI 内部接口不直接暴露给浏览器。
- Go 不直接调用 LLM，FastAPI 不直接读取 MySQL。
- 新聚合接口优先复用现有 service/repository，不在 handler 手写归属查询。
- 旧 API、SSE 帧、权限和错误语义保持兼容；破坏性变化必须先提供兼容层和迁移路径。
- API 变化同步 Go route/handler/model、前端 API/types/tests 和 OpenAPI。
- SSE 变化同步 FastAPI model/router、Go 透传与持久化、前端 store/component 和 nginx 配置。
- Schema 变化同步 model、repository、migration up/down、`sql/init.sql`、测试与前端类型。

## 状态与错误处理

Pinia store 继续作为前端业务状态的唯一事实源；布局组件只消费状态，不建立第二套会话或资源状态。普通 JSON 请求继续使用 Axios，Chat/RAG/Agent 流式请求继续使用原生 `fetch` 与 `streamSSE`。

全站统一处理 loading、empty、error、permission denied、offline、partial streaming、cancelled 和 long-running 状态。网络错误和流式中断必须保留已接收内容并收敛 loading/streaming 状态。记录与观测失败不得覆盖原业务结果。

## 实施顺序

1. 设计令牌、状态组件和核心 UI 原语。
2. Workspace Shell、Product Rail、Global Header、Domain Nav 和 Context Panel。
3. 导航配置、权限可见性、旧路由兼容和偏好持久化。
4. Chat、RAG、Knowledge、Agent 和 Workflow 等核心 AI 工作区。
5. Memory、Evaluation、Extensions、Observability 和 System 页面。
6. 必要的 Gateway/AI Runtime 聚合或状态接口。
7. 全断点、暗色主题、键盘和可访问性收尾。
8. 全量契约、测试、构建和视觉验收。

每一阶段必须替换完整可用的页面集合，不在同一页面长期混用新旧壳层。

## 测试策略与验收标准

行为变更使用 TDD：先为设计令牌映射、导航、路由、组件状态和缩减后的流程补充失败测试，再实现最小变更。

- **UI 原语**：变体、状态、键盘、焦点和响应式行为。
- **导航与路由**：产品域映射、权限可见性、旧地址重定向和上下文恢复。
- **页面流程**：核心能力可达性、高频任务步数和危险操作确认。
- **流式工作区**：SSE metadata、取消、异常收敛、引用无损和 Inspector 状态。
- **跨服务契约**：新增/修改 API 的 Go、FastAPI、前端与 OpenAPI 一致性。

完成必须满足：

1. 所有现有核心功能仍可达且权限语义不变。
2. 全部认证后页面使用统一设计令牌和批准的 Workspace 结构，不再保留旧式全宽后台壳层。
3. 桌面、平板、手机和暗色主题下无核心功能缺失。
4. Loading、Empty、Error、Permission 和流式中断状态都有统一反馈。
5. 运行前端 `pnpm run openapi:check`、`pnpm exec vue-tsc --noEmit`、`pnpm test`、`pnpm build`；如修改后端或 AI Runtime，按影响范围运行其完整验证命令。
6. `git diff` 仅包含预期变更，无私密文件和任务外修改。

## 非目标

- 不以重构名义改写 LLM、RAG、Memory、Agent 或 Workflow 的业务语义。
- 不更换 Vue、Pinia、Vue Router、Tailwind、Radix Vue、Lucide 或现有 Markdown/SSE 技术栈。
- 不新增另一套图标库、页面状态源或绕过 repository 的数据访问方式。
- 不为尚无后端能力的控件伪造请求或虚假状态。
