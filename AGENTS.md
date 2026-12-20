# AI Workspace 仓库代理指南

适用范围：整个仓库。修改服务前继续阅读该目录的 `AGENTS.md` 或 `CLAUDE.md`。同目录两份文件必须逐字一致，修改任一份时同步另一份。本文按 2026-09-19 仓库实现整理；行为以实际源码、测试和契约为准，不能仅凭历史报告推断。

## 工作方式

1. 先运行 `git status --short`，保护用户已有修改；禁止破坏性 Git 操作和范围外清理。
2. 查找实际实现、消费者、测试和配置。涉及行为变更先写能复现问题的测试；跨服务变更先列出所有消费者。
3. 保持分层与权限边界。测试覆盖正常路径、失败、取消、竞态和越权，不以占位成功代替执行。
4. 完成后检查 diff，报告实际运行的命令、结果和未验证事项。历史测试数、健康检查或页面可打开都不能替代本轮验收。
5. 纯文档变更至少检查文档对一致性、引用路径、过时描述和 `git diff --check`。

## 代码修改后的交付要求

- 每次修改代码后，及时同步受影响的项目文档，包括 README、接口契约、配置示例、部署说明和代理指南，确保文档与实际实现一致。
- 代码修改完成并通过相关验证后，必须重新构建受影响的应用镜像，部署到项目现有 Docker Compose 环境，并检查容器状态、健康接口及受影响功能。
- 部署沿用现有项目名、私密配置和数据卷，不得为更新代码清空业务数据。完成报告须说明文档更新、部署结果和验证证据；部署受阻时明确原因，不得宣称已完成。

## 服务边界与入口

| 目录 | 职责与入口 |
|---|---|
| `ai-workspace-web/` | React 19 页面、TanStack Router/Query/Table、Zustand、Tailwind CSS v4、Radix UI、`@xyflow/react`、REST/SSE 客户端；入口 `ai-workspace-web/src/main.tsx` |
| `ai-workspace-backend/` | Go Gateway：JWT/RBAC、归属、业务编排、PostgreSQL 18（`workspace_core`）、Redis（限流/额度）、MinIO、审计；入口 `ai-workspace-backend/cmd/server/main.go` |
| `ai-service/` | Python Runtime：LLM、Embedding、RAG（pgvector 1.0.0）、Memory、Agent、Workflow、Evaluation；入口 `main.py` |
| `ai-runtime-proxy/` | Runtime 的 nginx mTLS 入口（`nginx:1.30.9-alpine3.24`，非 root uid 101）；配置 `nginx.conf` |
| `openapi/`、`sdk/`、`scripts/` | 外部契约、客户端生成说明和契约检查 |
| `database/sql/init_postgres.sql` | PG18 新库快照（48 表）；与 migrations_postgres 全部 up 迁移保持一致 |

Go 不直接调用 LLM；FastAPI 不直接读取业务库 `workspace_core`。Gateway 的 Runtime 调用统一经过 `ai-workspace-backend/pkg/fastapi/`。业务请求从浏览器进入 `/api/*`，不可绕过 Gateway。

## 对外 API 与流

- 标准 JSON 由 `ai-workspace-backend/internal/common/result.go` 包装为 `code/message/data`；Gateway 公开健康接口为 `GET /health`。
- 外部字段、路径或状态改变，同步 Go router/handler/model、Web API/types/tests、`openapi/ai-workspace.v1.yaml` 和 SDK 契约检查；HTTP 成功不等于任务执行成功。
- Chat/RAG/Agent 使用原生 fetch，流解析集中在 `ai-workspace-web/src/api/sse.ts`；Workflow 持久化事件流使用同文件的事件解析接口。
- token 与 sources、usage、title、status、memory 等旁路帧分开处理；RAG sources 在 token 前到达。不得丢失页码、Sheet、offset、quote、source kind、OCR 和实体关系字段。
- Chat/RAG 使用 `regenerateMessageId` 回退指定 assistant 回合及后续历史，并重新保存一次原问题；不能只截断前端数组。单条删除必须调用服务端接口。
- Gateway 保存回答后发送 `message_ids {userId, assistantId}`，再结束流；部分回答保存后也应在错误前发送 ID。`userId` 在该帧中表示用户消息 ID，并非账号 ID。
- 断连和错误保留已生成内容；切换会话、卸载、注销先使旧回调失效再 abort。手动停止与切换失效语义不同。
- 修改 SSE 时检查 Runtime、Gateway、Web 与两个 nginx 配置，保持禁缓冲、超时和取消传播。

## 用户状态、模型与观测

- Web 通过 `ai-workspace-web/src/stores/userScope.ts` 清理用户私有状态，并用用户版本和请求版本隔离迟到结果。不能仅清除 token。
- Axios 和 fetch 共用 `ai-workspace-web/src/api/authSession.ts` 的刷新逻辑；只允许在流被接受前刷新重试，禁止重放部分流或让旧 401 退出新用户。
- Chat/RAG 显示实际会话绑定模型；显式模型不存在或禁用时拒绝调用，不悄悄回退。模型凭据仅以内部 `llm_config` 传递。
- 高成本接口先用户分钟限流、再每日额度，handler 解析实际资源模型后执行模型限流；保留 `X-AI-Workspace-Model` 与 default 语义。Redis 限流故障 fail-open。
- Runtime 调用传播 `X-Request-ID` 和 `traceparent`。普通 JSON 客户端仅对传输错误及 502/503/504 重试一次；可靠 Workflow operation 使用不自动重试的 `PostForDataOnce`，避免重复副作用。
- 通用认证写审计与 LLM usage/cost 分开记录；日志失败不能覆盖业务结果，不记录密钥或完整 provider 配置。

## 持久化与归属

Repository 是业务库（PostgreSQL 18 `workspace_core.core`；单元测试使用 SQLite）数据访问和强制归属校验入口；service 只编排，不手写 GORM 查询或归属条件。

| 归属依据 | 资源 |
|---|---|
| `create_by` | KB/文档、Agent/Team、Workflow、Prompt、Tool、Plugin、MCP、Evaluation；子资源经所属父资源校验 |
| `user_id` | Chat/RAG 会话、Memory、运行记录和调用日志；消息经 session 校验 |
| `upload_by` | 文件 |

管理员身份不自动授予他人私有资源访问权。保持既有 404/403 语义，避免新增可探测资源存在性的错误差异。

- 服务启动不自动迁移。PG18 schema 变更同步 model、repository、`migrations_postgres` up/down、`database/sql/init_postgres.sql`、测试和 API 消费者；不可改写已发布迁移。
- GORM 软删除为 milli 模式：`deleted=0` 有效，非零为删除毫秒时间戳；不要改成布尔或默认日期类型。
- 可软删重建的唯一键遵循已有 deleted 组合约束；不可改写已发布迁移。
- 重新生成/删除使摘要失效；异步摘要落库需核对历史快照。被删除分支的迟到回复不能恢复历史。
- JSON/JSONB 列写合法 JSON，未知值与空字符串不同；缺失 usage 不得伪造为零。

## AI 业务约束

- 文档 build：Go 管元数据与任务，Runtime 管解析、切片、Embedding 和索引。文档状态 PENDING/PROCESSING/DONE/FAILED，任务状态 PENDING/RUNNING/SUCCESS/FAILED。
- 检索使用 Go 提供的 active_versions；删除同步清理 pgvector（`workspace_vector`）与 MeiliSearch。Neo4j 仅可选索引，失败降级，不能替代业务事实源。
- 上传类型必须同时匹配 Go upload.doc_exts、Python loader/OCR、Web accept；不要只改一层。
- Memory 向量结果必须经 Go 按当前业务库归属、启用状态、scope/type 再过滤。内部上下文可包含当前 scope 与 global，并保持用户隔离；内部 `/memory/delete` 支持可选 `user_id` 保护。索引删除失败记录任务状态，不得召回禁用内容。
- Team 由 Go 解析已授权成员配置，Runtime 实际执行 sequential/round_robin/supervisor；步骤预算和失败必须传回，终态与步骤原子持久化。
- Workflow 区分可靠 operation 与旧同步评测调用；保持幂等键、检查点、generation/fencing、副作用不确定性、审批和事件重放，不能直接重跑失败 operation。
- Evaluation 从所属目标构建配置快照，不信任浏览器传入定义或凭据；失败 Workflow 不计成功。目标 usage 和 judge usage 分开，未知为 null。过期 RUNNING 收敛为 FAILED，不自动重放副作用。

## Web 工作台

v3.0（Architectural Cobalt Slate）设计契约见 `DESIGN.md`，运行时布局尺寸与语义令牌集中在 `ai-workspace-web/src/styles/design.ts` 与 `ai-workspace-web/src/styles/global.css`。导航唯一配置为 `ai-workspace-web/src/layout/navigation.ts`；壳层 `AppLayout` 组合 `BrandMark`、ProductRail（管理员 `系统` 域锚定底部）、GlobalHeader（含 `/knowledge/rag` 头部内联知识域切换）、DomainNav、平板横向子导航条与 Radix `Sheet` 移动端抽屉。业务页按需复用 `PageShell`、`PageHeader`、`StatStrip`、`SegmentedControl`、`DataTable`、`Dialog`/`ConfirmDialog`/`PromptDialog`、`StatusBadge`、`Sheet` 等原语；对话、工作流编排与智能体模块分别拆分为 `ai-workspace-web/src/features/conversation/`、`ai-workspace-web/src/features/workflow/` 与 `ai-workspace-web/src/features/agent/`。保持响应式、亮/暗色对比度、焦点管理、键盘、图标按钮可访问名称和安全 Markdown 渲染。页面实现不等于全站视觉/可访问性验收通过。

## 配置与 Docker

- 不提交 `.env`、证书私钥、真实 API key、JWT、数据库导出或本地日志；模型 key 用现有 AES-256-GCM 加密落库。Webhook 常规响应不得包含 Secret。
- 新配置同步 Go 两份配置或 AI `.env.example` 与 settings；不覆盖既有用户私密文件。
- 部署前检查 `docker compose ls` 和现有项目配置，沿用正确项目名及卷；应用与基础设施分别见 `docker-compose.app.yml`、`docker-compose.infra.yml`。不要为更新应用清空数据卷。
- 容器代码不挂载宿主源码，更新需重建镜像。Compose secrets 提供 mTLS 证书，Runtime 监听本容器 127.0.0.1:8001，代理共享其网络命名空间并提供 8443 TLS。
- Runtime `/health/live` 用于本地存活；`/health/ready` 用于就绪；mTLS 代理不公开 live。禁止关闭证书校验作为连接修复。
- Compose 校验优先 `config --quiet`，不要输出展开后的凭据；构建、迁移、启动和健康检查分别确认。已有环境只在需要时显式执行迁移，不能重跑初始化 SQL。

## 验证命令

分别在服务目录执行，按改动范围选择；跨服务变更覆盖所有受影响服务。

```bash
# ai-workspace-backend/ (Go 1.27.5)
gofmt -l .
go mod verify
go vet ./...
go test ./...
go build ./...

# ai-workspace-web/ (Node 26.15.1, pnpm 12.30.1, TS 6.0.3, Biome 2.6.11)
pnpm run openapi:check
pnpm run typecheck
pnpm exec tsc -p tsconfig.node.json --noEmit
pnpm run lint
pnpm test
pnpm run build

# ai-service/ (Python 3.14.11, uv 0.14.0; Windows 本地 psycopg async 需 SelectorEventLoop)
uv lock --check
uv sync --frozen
uv run --no-sync python -m unittest discover -s tests
uv run --no-sync python -c "import main; print('routes:', len(main.app.routes), 'openapi_paths:', len(main.app.openapi()['paths']))"
```

涉及页面行为还需真实浏览器验证；涉及依赖故障、权限、取消和竞态需相应回归。外部服务或浏览器不可用时说明范围，不把 mock 测试声明为端到端通过。完成前确认 diff 仅含预期变更、文档配置同步、无私密文件，并附真实验证证据。

## 文档导航

项目各层维护文档见 [文档总目录](docs/README.md)，前端设计系统见 [设计规范](DESIGN.md)，运行路径见 [架构说明](docs/architecture.md)，部署步骤见 [部署指南](docs/operations/deployment.md)。修改 Runtime 代理前阅读 [代理指南](ai-runtime-proxy/AGENTS.md)。


## 2026-10 安全与用量修复约束

- 用户定义 HTTP/Webhook/HTTP 工具及 SSE MCP 仅能访问公网地址；连接前检查全部 DNS 结果，并固定实际连接 IP，保留 TLS 主机名验证，禁止环境代理和隐式重定向。不得以开放 loopback/内网绕过 Gateway。
- Workflow code 使用有界 AST 解释器，不使用 Python eval；禁止属性、任意函数、幂运算、推导式，表达式/结果长度及数值有上限，retry 最多 10 次。
- Workflow 的 RAG/Agent 节点由 Gateway 按运行用户归属解析执行快照。快照与 llm_config 仅在内部调用中传递，不写入 definition、input、checkpoint 或公共评测配置；运行及恢复时重新核对资源和模型。工作流不委托 stdio MCP。
- Memory 抽取公开请求不接收 llm_config；模型经 Gateway 注册表解析。Provider 覆盖必须同时包含 API Base 与 API Key，禁止与默认密钥混配。
- Chat/RAG usage 帧按 provider 轮次累计输入及输出 token；缺失用量帧使用 null。消息 completion token 与调用日志 token/cost 支持 NULL，成本汇总 unknownCalls 标注缺失量，已知汇总不可宣称完整。
- 历史用量可空语义已并入 `migrations_postgres/000001_init_core.up.sql`；不重跑初始化 SQL，也不把历史零值猜测改成未知。

## 2026-12 执行与一致性回归

- 回复按 `reply_to_message_id` 回退，旧回答不猜测关联。仅在原问题仍有效且范围无交错时回退。
- Agent、Team、Evaluation、Webhook 和可靠 Workflow 的执行请求使用 PostForDataOnce，禁止自动重放或跟随重定向。同步路径不接受审批，可靠模式的 retry 不允许嵌套审批或等待。
- KB 零切片不得发布。Meilisearch 主键独立编码，pgvector 按 `active_versions` 过滤文档与版本。跨标签凭据改变先使旧页面状态失效。

## 2026-12-19 P0–P8 技术栈升级与旧后端退役约束

- 运行时基线：Go 1.27.5（GORM 1.31.2、`pgx/v5` 5.13.0、`migrate/v4` 4.20.1 `pgx5://`，无 `lib/pq`、`gorm.io/driver/mysql`、`go-sql-driver/mysql`；`DetectDatabaseDriver` 默认 `"postgres"` 并拒绝非支持驱动；GORM logger 开启 `IgnoreRecordNotFoundError: true`、`SlowThreshold: 200ms`）、Python 3.14.11（`uv.lock` 120 个锁定包；`fastapi==0.141.1` 保留冻结 OTel `1.42.1`/`0.63b1`、`langgraph==1.3.4`、`mcp==1.30.0` 非 2.x、`psycopg[binary]==3.3.10`、`psycopg-pool==3.3.4`、`pgvector==0.5.1`；已移除 `unstructured`、`redis` 与 `chromadb` 及其 32 个传递依赖）、Node 26.15.1 LTS / pnpm 12.30.1 / Vite 8.4.4 / TypeScript 6.0.3（非 7.x）/ Biome 2.6.11 / Zod 4.6.7 / Vitest 4.1.12（移除 `happy-dom`/`@tanstack/react-virtual`；`.gitignore` 忽略 `*.tsbuildinfo`）。
- PostgreSQL 18.7 双库隔离（`ai-workspace-postgres`）：`workspace_core`（schema `core`，`core_owner`/`core_migrator`/`core_app`，`migrations_postgres/000001_init_core.{up,down}.sql` + `database/sql/init_postgres.sql`，48 表）与 `workspace_vector`（schema `vector_store`，仅此库启用 `vector 1.0.0`，`vector_owner`/`vector_migrator`/`vector_app`，`migrations_vector/000001_init_vector.sql`，`PgVectorRepository`）。运行角色无 DDL 与跨库权限；迁移须由对应 migrator 角色显式执行。
- P8 已彻底退役 MySQL 8.0 与 ChromaDB（容器、`mysql-data`/`chroma-data` 卷、`database/sql/init.sql`、`ai-workspace-backend/migrations/` 000001–000016、`NormalizeMySQLDSN`、`chroma_client.py`、`VECTOR_STORE_BACKEND`/`VECTOR_STORE_SHADOW_READ` 与 `ai-service` 未使用的 `REDIS_*` 配置全部移除）；整栈为 8 容器 PG18 架构（Redis 仅用于 Go Gateway 限流/额度，Neo4j 仍按 `--profile graph` 可选启用）。
- 容器加固：固定基础镜像 digest，`backend`/`ai-service` 以非 root `app` (uid 10001) 运行，`ai-runtime-proxy` 以 `nginx` (uid 101) 运行且 `server_tokens off`，基础设施端口绑定 `127.0.0.1`。当前 OpenAPI 含 Memory enable 和 Dashboard 用量完整性标记。

## 升级后修复

业务库 v2 增加 lower(username) 与 deleted 的唯一索引、usage_daily.unknown_count（NULL 为历史完整性未知），撤销 core_app 对 schema_migrations 的写权限。GORM 生产采用 Warn 和参数化日志。集成测试仅使用专用测试实例的 postgres 维护库创建独立临时库。迁移使用 MIGRATION_DATABASE_DSN，详见部署指南。

## Motion for React 15.0.3

产品栏、桌面二级导航和 SegmentedControl 共用 SelectionIndicator。layoutId 在同一组内稳定且跨组隔离，180ms 标准缓动。动态响应 prefers-reduced-motion，保留静态选中标记。保持原控件的焦点、键盘和 ARIA 语义。

## 并发与工作流回归

- KB 编辑仅允许 ACTIVE 状态，不能回写生命周期状态。已完成软删除的任务重试只补记成功。Chat/RAG 重新生成在写日志后、提交替换前再次检查取消。
- condition 和 switch 必须有出边。条件出口保留 true、false、default，表达式字符串在 AST 解析后插值。同步 parallel 包含非幂等写时禁止整组重试。
- Workflow SSE 只在事件成功解析、交付后推进游标，终态只通知一次。混币种模型排行按调用数降序，未采集用量使用 usageUnknownCalls。

## 2026-12-20 评估修复（R01–R12）

- RAG 清空与会话删除在单事务内先锁父会话行 `FOR UPDATE` 再操作子表，消除与迟到 `Commit` 的交错。Chat/RAG 重新生成仅对 `turn.snapshot != nil` 绑定请求上下文，锁后、删前与提交前复核取消；客户端在未收到 `message_ids` 中断时重载服务端历史，不自动重发。
- Workflow `WAKE` 统一允许 `WAITING|DISPATCHING|RUNNING` 并校验可选 `checkpoint_hash`；资源解析或准备失败前先检查 `EXECUTING` 写步骤并收敛为 `UNKNOWN`，保留原检查点与 `action_key`。仓储层拒绝在仍有 `EXECUTING` 写步骤时提交 `SUCCEEDED`/`FAILED`。首次写入检查点返回本批次全部已执行步骤与 `PENDING/INTENT_RECORDED`。
- KB `FailEmbeddingBuildOperation` 在文档进入 `DELETING` 或版本变化时不回写文档状态且不回滚操作终结；删除等待构建使用 `Defer` 退回 `PENDING` 不消耗失败预算。Web 轮询包含 `DELETING` 并区分“已受理删除”和“已删除”。
- Memory 引入 `revision`（核心迁移 `000003_memory_revision_and_chunk_offsets`、向量迁移 `000002_memory_revisions.sql`、`vector_store.memory_revisions` 墓碑表），在写删同事务中按 `(user_id, memory_id)` 拒绝陈旧构建覆盖与删除写回，并清理跨 `space_id` 旧向量。
- KB 切片偏移采用 `add_start_index=True` 与精确回切校验，无法定位时存为 `NULL`（`kb_chunk_metadata.start_offset`/`end_offset` 可空）。Chat/RAG 每轮模型调用前发送 `usage_round`，`usage` 帧携带轮次号；存在未结轮次时总用量与成本保持 `NULL`/未知。
- 评测 RAG 文本评分与 Judge/contains_input 仅针对 `answer`，保留原始输出中的 `sources`；精确匹配仅在最外层解析 JSON，严格区分布尔、数值与字符串。实验对比要求 `SUCCESS`、同数据集且相同正样本数，`scoreDelta`/`latencyDeltaMs`/`betterExperimentId` 可空并新增 `comparisonOutcome`（`EXPERIMENT|BASELINE|TIE|INCONCLUSIVE`）。
