# AI Workspace 编码代理指南

本文件适用于整个仓库。修改某个服务前，必须继续阅读该服务目录下的 `CLAUDE.md` 或 `AGENTS.md`；同一目录内两份文件内容完全一致。

## 项目边界

AI Workspace 是三服务单体仓库：

| 服务 | 目录 | 职责 |
|---|---|---|
| Web | `ai-workspace-web/` | Vue 页面、状态、客户端 API、SSE 消费和 UI 组件 |
| Gateway | `ai-workspace-backend/` | JWT/RBAC、资源归属、业务事务、MySQL、MinIO、限流、审计、FastAPI 代理 |
| AI Runtime | `ai-service/` | 所有 LLM、Embedding、RAG、Memory、Agent、Workflow、Evaluation 运行时 |

不可突破的边界：Go 不直接调用 LLM；FastAPI 不直接读取 MySQL。跨服务调用统一经过 `ai-workspace-backend/pkg/fastapi/`。

## 开始任务前

1. 查看 `git status --short`，保护用户已有修改。
2. 确定影响的服务并阅读其代理文档。
3. 查找相关实现、测试、配置和契约，不能只根据文档推断。
4. 涉及行为变更时先写测试；涉及跨服务变更时先列出所有消费者。
5. 不修改或清理任务范围外文件，不使用破坏性 Git 命令。

## Web 工作台边界

- `ai-workspace-web/src/layout/index.vue` 当前组合 `ProductRail`、`GlobalHeader` 和 `DomainNav`，分别负责产品域主导航、全局页头与域内导航。
- `ContextPanel` 是可复用的上下文详情基础组件，当前已接入 Chat/RAG、Agent/Team 与 Workflow 等核心页面；后续页面继续按需复用，不在业务页复制面板壳层。
- 产品域导航只在 `ai-workspace-web/src/layout/navigation.ts` 定义，页面和壳层不得维护第二份入口配置。
- 布局偏好由 `useWorkspacePreferences.ts` 统一读取、校验和持久化；新增偏好必须提供安全默认值并覆盖无效存储数据。
- 页面迁移优先复用 `ContentSection`、`StatStrip`、`SplitWorkspace` 和 `MobileActionBar`，并保持响应式、键盘操作、焦点管理与语义化标签。
- 现代工作台页面迁移已覆盖 Dashboard、Chat/RAG、Knowledge、Memory、Agent/Team、Workflow、Evaluation、Extensions、Observability、System、File 与 Profile；页面代码迁移完成后仍须执行真实浏览器视觉、响应式和可访问性全站验收，不得将未执行的验收宣称为完成。

## 跨服务契约

### REST 与响应

- 浏览器只访问 `/api/*`；Go 的公开健康检查为 `GET /health`。
- Go 标准 JSON 响应由 `internal/common/result.go` 统一包装为 `code`、`message`、`data`。
- FastAPI 接口是内部契约，不对浏览器直接开放。
- Webhook 列表、详情及其他常规响应 DTO 和 OpenAPI schema 不得回传 Secret。
- 外部 API 变更必须同步 Go 路由/handler、前端 `src/api/`、相关类型和 `openapi/ai-workspace.v1.yaml`。

### SSE

- Chat、RAG 和 Agent 流式接口在前端使用原生 `fetch`，不要改用 Axios。
- 前端通过 `src/api/sse.ts` 统一解析流。
- FastAPI 可发送 token，以及 `sources`、`usage`、`title`、`status`、`memory` 等旁路帧。
- RAG 必须先发送 `sources` 再发送 token；Go 负责透传并在断连场景保存已生成内容。
- 修改帧结构必须同步 FastAPI model/router、Go 透传与持久化、前端类型/store/组件及 nginx SSE 配置。

### 请求上下文与可观测性

- Go 调用 FastAPI 时传播 `X-Request-ID` 和 W3C `traceparent`。
- 非流式 FastAPI JSON 调用仅对传输错误和 502/503/504 重试一次；使用分级 timeout 和结构化 `fastapi.Error`。
- LLM 调用日志由 Chat/RAG 流收尾和 Agent/Team/Workflow 运行收尾记录；记录失败不能覆盖原业务结果。
- 认证写请求由 Audit 中间件记录通用审计；不要用中间件重复写 LLM usage/cost。

### 模型、限流与配额

- Go 根据请求/会话模型读取 `chat_model`，以 `llm_config {api_base, api_key}` 传给 FastAPI；该配置只允许内网流转。
- 模型标识使用 `X-AI-Workspace-Model`，缺失时为 `default`。
- 高成本路由顺序应用用户分钟限流、每日额度和每模型分钟限流。
- Redis 限流故障 fail-open；不要将缓存可用性变成 LLM 入口单点故障。

### RAG 与索引

- Go 异步调用 `POST /embedding/build`；FastAPI 负责解析、切片、Embedding、ChromaDB 与 MeiliSearch 写入。
- 删除文档/知识库时必须同时清理向量和关键词索引。
- 文档状态：`kb_document.status` 为 `PENDING → PROCESSING → DONE/FAILED`；切片任务为 `PENDING/RUNNING/SUCCESS/FAILED`。
- 支持类型必须在 Go `upload.doc_exts`、FastAPI loader 和前端上传 `accept` 三处一致。
- 精确引用字段可能包含页码、Sheet、offset、quote、source kind、OCR 和实体关系；禁止在任一层无损失地丢弃。
- Neo4j 是可选检索索引，失败时降级；MySQL 仍保存实体关系元数据。

### Memory

- Go 管理 `/api/memory/*`、`user_id` 归属、MySQL 元数据和 embedding task。
- FastAPI 管理 `/memory/extract|search|build|delete` 与 ChromaDB `memory_center` collection。
- Chat/RAG/Agent/Workflow 的 `useMemory` 必须保持当前用户隔离和 scope/status 过滤。

## 数据与安全约束

### 资源归属

用户私有资源必须通过 `internal/repository/` 校验：

| 归属列 | 资源 |
|---|---|
| `create_by` | KB、文档、Agent、Team、Workflow、Prompt、Tool、Plugin、MCP、Evaluation |
| `user_id` | Chat/RAG 会话与消息、Memory、Run、调用日志 |
| `upload_by` | 文件 |

- repository 是归属校验的唯一强制入口。
- service 层只做业务编排，不得手写 GORM 查询或 `Where("create_by = ?")`。
- 不存在与无权限应保持既有 404/403 语义，禁止通过错误差异泄露资源存在性。

### 数据库变更

HTTP 服务启动不自动迁移。任何 schema 变更必须同步：

1. `ai-workspace-backend/internal/model/`
2. `ai-workspace-backend/internal/repository/`
3. `ai-workspace-backend/migrations/` 的 up/down 文件
4. `ai-workspace/sql/init.sql`
5. 相关 service/handler、测试、OpenAPI 和前端类型

GORM 软删除使用 milli 模式：`deleted=0` 表示有效，非 0 为删除毫秒时间戳。不要改成默认时间类型或布尔语义。

### 私密信息

- 不提交 `ai-service/.env`、真实 API key、数据库导出、本地日志或凭据。
- `chat_model.api_key` 必须通过现有 AES-256-GCM 逻辑加密落库。
- 新配置提供安全默认值并同步 `.env.example` 或两个 Go 配置文件。

## 跨服务变更检查

| 变更 | 必查位置 |
|---|---|
| API 路径/字段 | Go router/handler/model、前端 api/types/tests、OpenAPI、SDK 检查 |
| SSE 帧 | FastAPI router/model、Go handler/sse、前端 sse/store/component、nginx |
| 数据表 | model、repository、migration up/down、init.sql、测试数据 |
| 上传类型 | Go `doc_exts`、FastAPI loader/OCR、前端 `accept` |
| LLM 配置 | Go model/client、FastAPI request/provider、前端模型选择、日志/限流标识 |
| RAG source | FastAPI source model、Go 持久化、前端 CitationPanel、相关测试 |
| Workflow 节点 | 前端画布、Go definition/run/step、FastAPI engine、运行时测试 |

## 验证命令

按影响范围运行，最终报告必须给出真实输出：

```bash
# Go
cd ai-workspace-backend
gofmt -l .
go vet ./...
go test ./...
go build ./...

# Web
cd ai-workspace-web
pnpm run openapi:check
pnpm exec vue-tsc --noEmit
pnpm test
pnpm build

# AI service
cd ai-service
uv sync --frozen
uv run python -m unittest discover -s tests
uv run python -c "import main; print('routes:', len(main.app.routes))"
```

纯文档变更至少执行：目标文件一致性检查、引用路径检查、过时术语扫描和 `git diff --check`。

## 完成标准

- 需求与跨服务消费者均已覆盖。

- 新行为有测试，相关原有测试通过。

- 文档与配置示例同步。

- 没有覆盖用户的无关修改，没有新增私密文件。

- `git diff` 只包含预期变更，且完成声明附带本轮验证证据。

# Superpowers-ZH 中文增强版

本项目已安装 superpowers-zh 技能框架（20 个 skills）。

## 核心规则

1. **收到任务时，先检查是否有匹配的 skill** —— 哪怕只有 1% 的可能性也要检查
2. **设计先于编码** —— 收到功能需求时，先用 brainstorming skill 做需求分析
3. **测试先于实现** —— 写代码前先写测试（TDD）
4. **验证先于完成** —— 声称完成前必须运行验证命令

## 可用 Skills

Skills 位于 `.claude/skills/` 目录，每个 skill 有独立的 `SKILL.md` 文件。

- **brainstorming**: 在任何创造性工作之前必须使用此技能——创建功能、构建组件、添加功能或修改行为。在实现之前先探索用户意图、需求和设计。
- **chinese-code-review**: 中文 review 沟通参考——话术模板、分级标注、国内团队常见反模式应对。仅在用户显式 /chinese-code-review 时调用。
- **chinese-commit-conventions**: 中文 commit 与 changelog 配置参考。仅在用户显式 /chinese-commit-conventions 时调用。
- **chinese-documentation**: 中文文档排版参考——中英文空格、全半角标点、术语保留。仅在用户显式 /chinese-documentation 时调用。
- **chinese-git-workflow**: 国内 Git 平台配置参考——Gitee、Coding.net、极狐 GitLab、CNB。仅在用户显式 /chinese-git-workflow 时调用。
- **dispatching-parallel-agents**: 当面对 2 个以上可以独立进行、无共享状态或顺序依赖的任务时使用
- **executing-plans**: 当你有一份书面实现计划需要在单独的会话中执行，并设有审查检查点时使用
- **finishing-a-development-branch**: 当实现完成、所有测试通过、需要决定如何集成工作时使用
- **mcp-builder**: MCP 服务器构建方法论 —— 系统化构建生产级 MCP 工具
- **receiving-code-review**: 收到代码审查反馈后、实施建议之前使用
- **requesting-code-review**: 完成任务、实现重要功能或合并前使用，用于验证工作成果是否符合要求
- **subagent-driven-development**: 当在当前会话中执行包含独立任务的实现计划时使用
- **systematic-debugging**: 遇到任何 bug、测试失败或异常行为时使用，在提出修复方案之前执行
- **test-driven-development**: 在实现任何功能或修复 bug 时使用，在编写实现代码之前
- **using-git-worktrees**: 当需要开始与当前工作区隔离的功能开发，或在执行实现计划之前使用
- **using-superpowers**: 在开始任何对话时使用——确立如何查找和使用技能
- **verification-before-completion**: 在宣称工作完成、已修复或测试通过之前使用，必须运行验证命令并确认输出
- **workflow-runner**: 在 Codex / OpenClaw / Cursor 中直接运行 agency-orchestrator YAML 工作流
- **writing-plans**: 当你有规格说明或需求用于多步骤任务时使用，在动手写代码之前
- **writing-skills**: 当创建新技能、编辑现有技能或在部署前验证技能是否有效时使用

## 如何使用

当任务匹配某个 skill 时，使用 `Skill` 工具加载对应 skill 并严格遵循其流程。绝不要用 Read 工具读取 SKILL.md 文件。

如果你认为哪怕只有 1% 的可能性某个 skill 适用于你正在做的事情，你必须调用该 skill 检查。
