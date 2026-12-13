# Web 编码代理指南

适用 `ai-workspace-web/`，同时遵循根目录代理指南。同目录 `AGENTS.md` 与 `CLAUDE.md` 必须一致。本文件按当前实现编写，不把历史验收结果作为本轮证据。

## 技术与命令

Vue 3、TypeScript、Vite、Pinia、Vue Router；Tailwind CSS、Radix Vue、Lucide、Vue Flow；Vitest。版本以 `package.json` 和 `pnpm-lock.yaml` 为准，包管理器当前锁定 pnpm 11.5.0，不混用 npm/yarn 锁文件。

```bash
pnpm install --frozen-lockfile
pnpm dev
pnpm run openapi:check
pnpm exec vue-tsc --noEmit
pnpm test
pnpm build
```

## 实现入口

| 路径 | 职责 |
|---|---|
| `src/api/request.ts`、`src/api/authSession.ts` | 普通 REST、统一刷新与登录失效 |
| `src/api/sse.ts` | token 流与持久化事件流解析 |
| `src/stores/auth.ts`、`src/stores/userScope.ts` | 认证及用户私有状态清理/版本 |
| `src/stores/chat.ts`、`src/stores/rag.ts` | 会话、消息、模型和请求竞态 |
| `src/composables/conversationRun.ts` | 生成轮次、取消与回调有效性 |
| `src/layout/index.vue`、`src/layout/components/` | ProductRail、GlobalHeader、DomainNav、ContextPanel |
| `src/layout/navigation.ts` | 产品域入口唯一配置 |
| `src/layout/useWorkspacePreferences.ts` | 偏好默认值、校验和持久化 |
| `src/router/` | 页面路由、认证与角色守卫 |
| `src/components/ui/` | 通用控件和工作区原语 |
| `src/components/chat/`、`src/components/workflow/` | 消息/引用、画布/审批 |
| `src/views/`、`src/types/`、`src/utils/` | 产品页面、共享类型、Markdown 等工具 |

## 界面与可访问性

- 业务页复用 PageShell、PageHeader、PageToolbar；概览和分栏优先 ContentSection、StatStrip、SplitWorkspace、MobileActionBar。不要复制壳层或维护第二份产品导航。
- ContextPanel 统一详情面板外壳；引用、记忆、运行步骤、审批、JSON、成本、追踪和评测指标复用现有组件。
- 通用 UI 从 `src/components/ui/index.ts` 导出；图标使用 lucide-vue-next。生成类型只在对应机制需要时更新，不批量改写无关声明。
- 布局偏好必须有无效存储值回退。管理员入口同时受导航可见性和路由守卫保护；最终授权始终在后端。
- 图标按钮提供可访问名称；表单有标签，弹窗/抽屉处理焦点进入、Escape、焦点返回。兼容键盘、暗色、reduced-motion 和窄屏。
- 实际浏览器检查桌面/移动、长内容、加载/错误/空状态、取消和恢复。DOM 测试、截图或局部 Chat 验证不能冒充全站屏幕阅读器验收。

## REST、认证与用户隔离

- 普通 JSON 使用统一 Axios request；API 模块声明请求和解包后类型，页面不复制 code/message/data 解析或硬编码服务地址。
- fetch SSE 和 Axios 共用 authSession 刷新 Promise；401 最多刷新重放一次，登录自身失败不能触发无限刷新。
- 刷新前后核对用户版本；注销期间的旧刷新不能恢复凭据，旧请求不能退出新账号。
- 注销通过 userScope 重置私有状态并使在途操作失效。请求、列表、历史的成功/失败/finally 均不能覆盖新选择或新账号状态。
- 快速切换会话或知识库用请求版本防迟到覆盖；历史加载期间禁用发送等依赖消息列表的操作。
- API 改动同步 Go、OpenAPI 与 SDK 检查。Webhook Secret 不应出现在列表或详情读取类型中，前端不得依赖读取密钥。

## Chat/RAG 流生命周期

- 原生 fetch 消费 Chat/RAG/Agent；统一使用 streamSSE。Workflow 事件使用 streamEventSSE，不丢 event/id 和重放游标。
- 每轮捕获 session、generation、user epoch。切换、删除当前会话、卸载、注销先 invalidate 再 abort；abort 会触发收尾，仅 abort 不足以隔离旧轮次。
- 手动停止保留已生成内容；网络或模型错误也保留部分回答。异步淡出、title、sources、memory 回调同样校验轮次。
- token 与 metadata 分流；消费 message_ids 的 userId/assistantId 更新消息持久化 ID。此处 userId 是消息 ID，不是账户 ID。
- 已接受或输出内容的流禁止因刷新凭据而重放；只允许接受前的鉴权重试。
- 重新生成必须传 regenerateMessageId；数据库回退由 Gateway 完成，不能只 slice 本地消息后普通发送。单条删除服务端成功后再更新本地。
- 新会话模型独立选择；已有会话展示并锁定绑定模型，标题、输入框和 RAG 请求保持一致。
- 引用使用 CitationPanel，RagSources 是兼容入口；记忆使用 MemoryReferencePanel。引用中的页码、Sheet、offset、quote、source kind、OCR、实体关系不得静默丢失。

## 运行结果与内容安全

- Agent Team 的 data.status/errorMsg 决定执行结果，不能把业务 code=200 一律展示成运行成功。
- Workflow 运行使用异步受理、事件重放与服务端持久化状态；保持幂等键，不能通过前端重发规避 UNKNOWN/审批/取消边界。
- Evaluation summary、metrics、tokenUsage 目前是 JSON 编码字符串；未知用量和 tokenDelta 为 null，展示“未采集”，不能转换为零。judge 与目标用量分开。
- Markdown 沿用 Worker/异步管道与 DOMPurify；禁止未经清理的 HTML 注入。高频 token 更新避免重建整棵消息树。
- 前端不保存 provider 密钥，不把真实 token 或用户内容写进测试、环境文件或日志。

## 上传与测试

知识库 accept、提示文案必须与 Go upload.doc_exts、Python loader/OCR 一致。当前支持 pdf/txt/md/doc/docx/xls/xlsx/png/jpg/jpeg/bmp/tif/tiff/webp；变更前核对三端实际配置。

- API/SSE：`src/api/__tests__/`，覆盖帧拆分、错误、取消、认证和 ID metadata。
- 用户状态和竞态：`src/stores/__tests__/conversation.spec.ts`；轮次：`src/composables/__tests__/conversationRun.spec.ts`。
- 认证刷新：`src/api/__tests__/authSession.spec.ts`、`src/api/__tests__/request.spec.ts`。
- 导航、权限、布局偏好：`src/layout/__tests__/` 与 router 测试；UI 原语在 `src/components/ui/__tests__/`。
- 行为变更先写可失败回归，优先测试稳定契约，不用脆弱 DOM 顺序代替业务断言。外部模型调用在单元测试中 mock。

完成前执行类型、测试、构建和 OpenAPI 检查；检查 `nginx.conf` 的 API/SSE 代理。最终说明真实浏览器验证范围、未完成事项和发现的问题，不沿用历史测试数量。

## 使用与维护文档

开发启动、配置前提和排查方法见 [本层 README](README.md)；跨层入口见 [文档总目录](../docs/README.md)。代码变更后同步这些文档并按根指南完成 Docker 部署与验证。


## 2026-10 安全与用量修复约束

- 用户定义 HTTP/Webhook/HTTP 工具及 SSE MCP 仅能访问公网地址；连接前检查全部 DNS 结果，并固定实际连接 IP，保留 TLS 主机名验证，禁止环境代理和隐式重定向。不得以开放 loopback/内网绕过 Gateway。
- Workflow code 使用有界 AST 解释器，不使用 Python eval；禁止属性、任意函数、幂运算、推导式，表达式/结果长度及数值有上限，retry 最多 10 次。
- Workflow 的 RAG/Agent 节点由 Gateway 按运行用户归属解析执行快照。快照与 llm_config 仅在内部调用中传递，不写入 definition、input、checkpoint 或公共评测配置；运行及恢复时重新核对资源和模型。工作流不委托 stdio MCP。
- Memory 抽取公开请求不接收 llm_config；模型经 Gateway 注册表解析。Provider 覆盖必须同时包含 API Base 与 API Key，禁止与默认密钥混配。
- Chat/RAG usage 帧按 provider 轮次累计输入及输出 token；缺失用量帧使用 null。消息 completion token 与调用日志 token/cost 支持 NULL，成本汇总 unknownCalls 标注缺失量，已知汇总不可宣称完整。
- 现有数据库部署前显式应用 000015_nullable_llm_usage；不重跑初始化 SQL，也不把历史零值猜测改成未知。

## 2026-12 执行与一致性回归

- 首次请求、刷新、重放和上传都核对标签页绑定身份。共享 token 变更后清理旧页并重载，不能删除其他页面的新凭据。
- Chat/RAG 使用 replyToMessageId 配对，缺少原问题时禁用重新生成。确认 message_ids 后才截断历史。切库立即清除旧列表，选择和发送均核对 kbId。
