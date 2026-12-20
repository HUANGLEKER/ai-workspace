# Go Gateway 编码代理指南

适用 `ai-workspace-backend/`，同时遵循根目录指南。同目录 `AGENTS.md`、`CLAUDE.md` 内容必须一致。

## 职责与工具

Gin/GORM/PostgreSQL 18（唯一运行时数据库）/Redis（限流/额度）/MinIO、cron、OpenTelemetry（1.48.0 / otelgin 0.73.0）；Go 版本以 `go.mod`（1.27.5）为准，构建镜像以 Dockerfile（`golang:1.27.5-alpine3.24` → `alpine:3.24.4`，非 root uid 10001）为准。核心依赖：GORM 1.31.2、`gorm.io/driver/postgres` 1.6.3、`pgx/v5` 5.13.0、`migrate/v4` 4.20.1（`pgx5://`，无 `lib/pq` 与 MySQL 驱动）、JWT 5.4.0、go-redis 9.24.1、`x/crypto` 0.62.0、minio-go 7.4.1。Gateway 管鉴权、归属、业务编排、事务与审计，不直接调用 LLM。

```bash
go run ./cmd/server -config config.yaml
gofmt -l .
go mod verify
go vet ./...
go test ./...
go build ./...
# 只读迁移版本检查（migrations_postgres，pgx5://）
go run ./cmd/migrate -config config.yaml -action version
```

Makefile 提供 run/build/swag/migrate-*。迁移 up 仅在需要更新环境 schema 时显式执行；不得以 AutoMigrate 或重复初始化 SQL 代替迁移。测试环境不要连真实用户数据库。

## 分层与查找

| 路径 | 职责 |
|---|---|
| `cmd/server/main.go`、`cmd/migrate/` | 服务装配、生命周期、显式迁移 |
| `internal/router/`、`internal/handler/` | 路由、参数、认证上下文、HTTP/SSE 边界 |
| `internal/service/` | 业务编排及 Runtime 调用 |
| `internal/repository/` | PostgreSQL 18（单测使用 SQLite）访问、归属与原子事务 |
| `internal/model/`、`migrations_postgres/` | 表定义与 PG18 基线（48 表） |
| `internal/middleware/`、`internal/common/` | JWT/RBAC、审计、限流、标准错误与响应 |
| `internal/config/`、`internal/scheduler/` | 配置加载与动态调度 |
| `pkg/fastapi/`、`pkg/crypto/` | 内部 HTTP/mTLS、模型 key 加密 |

Handler 不直接操作 GORM、Redis、MinIO；service 不写 GORM 查询和归属 Where。repository 封装分页、软删、状态更新和多表事务。统一响应使用 `internal/common/result.go`。

## 归属、认证与成本

- 使用 `internal/repository/owned.go` 及专用 repository。create_by 管定义类资源，user_id 管会话/记忆/运行/日志，upload_by 管文件；消息、评测用例等先核对所属父资源。
- 不存在/无权限沿用现有 404/403 语义。管理员不自动绕过私有资源归属；明确系统管理路由才用 AdminRequired，角色保持 ROLE_ 约定。
- 公开 Webhook trigger 保持 HMAC 验证，不误加 JWT，也不泄露 Secret。认证写请求由 Audit 记录通用审计。
- Chat/RAG/Agent/Team/Workflow 路由先用户分钟限流、每日额度；handler 加载实际会话/定义模型后执行 EnforceModelRateLimit(s)。不要仅信任浏览器模型头。
- 保留 X-AI-Workspace-Model/default 约定和 Redis fail-open。业务收尾记录 LLM usage/cost，不与通用审计重复记账，记录失败仅告警。

## Runtime 调用

- 统一经 `pkg/fastapi/client.go`，传播 X-Request-ID、traceparent；保持结构化 fastapi.Error 与分级超时。
- PostForData 普通 JSON 仅对传输错误及 502/503/504 自动重试一次；Embedding 构建经单次 PostForDataWithTimeout，可靠 Workflow operation 经 PostForDataOnce，禁止传输层重放副作用。
- 使用已有 mTLS 客户端证书和 CA 验证，禁止跳过 TLS 或新增散落客户端绕过统一行为。
- 模型注册表解密后的 llm_config 只传 Runtime，不进入浏览器、日志或持久化公共配置。API key 沿用 AES-256-GCM。

## Chat/RAG 的持久化约束

- `internal/repository/conversation.go` 管 Begin、Finish、Delete 与摘要快照保存；会话归属在事务中验证。
- regenerateMessageId 必须属于当前会话 assistant；回退原问题及后续历史后只保存一次原问题。重置摘要和游标，Runtime 不应收到已废弃分支。
- Finish 校验生成所依附用户消息仍存在；不允许迟到回答复活已删除分支。异步摘要写回前核对旧摘要、游标和历史快照。
- 单条消息 DELETE 必须持久化；Chat/RAG 使用独立表，RAG 会话绑定 KB，保留 sources JSON。
- 显式绑定模型不存在/禁用时拒绝 Chat/RAG 发送。历史、摘要和本轮输入不能重复拼接。
- 普通发送出错或断连时保留部分内容。重新生成仅在完整成功且历史未变时原子替换。持久化后发送 message_ids，再发送 DONE。message_ids.userId 指用户消息 ID。

## Knowledge 与 Memory

- Go 管文档/任务元数据，Runtime 管解析和索引；build 异步调用，状态更新可诊断。检索传当前 active_versions。
- 删除清理向量与关键词索引；保留 chunk 的 OCR、精确引用、实体关系元数据。Neo4j 可选且不是业务事实源。
- Memory 向量候选必须用业务库（PostgreSQL `workspace_core`）当前归属、status、scope/type 复核并填充当前内容；不信任残留向量 metadata。内部 `/memory/delete` 传递可选 `user_id` 作二次保护。
- 内部上下文 include_global 表达当前 scope 与 global 并集；普通精确 scope 查询保持其语义，始终隔离用户。
- 向量删除失败记录 FAILED embedding task；不能因此让禁用记忆重新被召回。不要把任务记录误称为已实现自动删除重试。

## Agent Team、Workflow、Evaluation

- Team 成员 ID 先解析并加载所属、启用的 Agent/工具/MCP 配置，再交 Runtime。不能直接相信浏览器提供的成员执行配置。
- Runtime FAILED、错误或失败步骤传播到 run 和前端；步骤与最终状态经 repository 事务落库，写失败不能先提交 SUCCESS。JSON/JSONB 字段用合法 JSON，包括缺省 null。
- Workflow 新运行是带 Idempotency-Key 的异步受理；保持 run/operation、definition snapshot/hash、checkpoint、generation/fencing 和事件序列。
- 取消、审批、等待恢复、并发 worker 与租约恢复不能覆盖已终结或更新代次的结果；副作用 UNKNOWN 不能当作普通失败自动重跑。现有 retry 路由不代表允许任意重放。
- Evaluation 的 `internal/service/eval_snapshot.go` 从所属 Prompt、KB 版本、Agent 配置、Workflow 定义生成执行快照。仅允许 top_k、temperature、model、judge_model、enable_web_search 覆盖；凭据不落公共配置。
- 校验评测返回的 case ID、数量和重复；结果与 SUCCESS 原子保存。单用例失败统计正确，未知 token 用量和 tokenDelta 可为 null，JSON 输出保留原类型。
- `internal/service/eval_recovery.go` 当前执行上限 10 分钟，每分钟收敛超过 15 分钟的 RUNNING；迟到 worker 不能恢复成功，不自动重跑外部副作用。

## Schema、配置与验证

- schema 改动同步 model、repository、`migrations_postgres/` up/down、`../database/sql/init_postgres.sql`、测试、OpenAPI 与 Web 类型。P8 已移除 `migrations/`（000001–000016）与 `../database/sql/init.sql`；`TestPostgresBaselineParity` 校验 48 表基线一致性。
- PG 方言注意：`ON CONFLICT (idempotency_key, deleted) DO NOTHING` 避免事务中止；`appendWorkflowRunEvent` 对父 `workflow_run` 行 `FOR UPDATE`（避开聚合 `MAX` 的 `0A000`）；`COALESCE(SUM(...), 0)` 与 UTC 时间桶（`AT TIME ZONE 'UTC'`；`AggregateAssistantRows` 仅在 postgres 方言下强制 `.UTC()` 以兼容 SQLite 单测）；`ILIKE` 模糊搜索与 `id DESC` 稳定排序（保留 `pluginRepo.CountToolsByPlugin` 精确 `LIKE`）；`ClassifyDatabaseError` 处理 PG SQLSTATE（`23505`/`23503`/`23514`/`40001`/`40P01`/`55P03`/`57014`/`08xxx`）与 SQLite 单测错误。
- `deleted` 使用 milli soft delete；可重建唯一约束包含既有 `deleted` 维度；PG 使用 `TimeZone=UTC`。
- `DetectDatabaseDriver` 默认 `""` 为 `"postgres"` 并拒绝非支持驱动/DSN（如 `mysql`、`sqlite`、`mysql://`、`@tcp(`）；已移除 `NormalizeMySQLDSN`、`gorm.io/driver/mysql`、`go-sql-driver/mysql` 与 `pkg/database/mysql.go`。`database.DriverLabel()` 返回 `"PostgreSQL"`；GORM logger 启用 `IgnoreRecordNotFoundError: true` 与 `SlowThreshold: 200ms`，消除空队列轮询 `async_operation` 的 `record not found` 日志。生产运行账号 `core_app` 无 DDL 权限，迁移使用独立 `core_migrator`。
- 新配置同步 `config.yaml`、`config.docker.yaml` 和 `internal/config/`。生产凭据由私密环境注入，不能新增硬编码默认密钥。
- repository 测试覆盖越权/软删/事务（PG 集成测试 `internal/repository/postgres_integration_test.go` 由 `TEST_POSTGRES_DSN` 启用）；service 用 fake Runtime 覆盖失败、空响应、未知 usage；handler 测试检查 SSE 顺序、实际 Runtime 请求和持久化结果。
- 关键回归：`internal/repository/conversation_test.go`、`internal/handler/conversation_test.go`、`internal/service/agent_team_test.go`、`internal/service/eval_snapshot_test.go`、`internal/service/memory_test.go`；Workflow 另核对 operation consumer/recovery 测试。
- 完成前 gofmt 无输出、`go mod verify`、vet/test/build 通过，外部契约同步 `../openapi/ai-workspace.v1.yaml`。检查 `git diff --check`，报告真实输出及外部依赖未验证范围。

## 使用与维护文档

开发启动、配置前提和排查方法见 [本层 README](README.md)；跨层入口见 [文档总目录](../docs/README.md)。代码变更后同步这些文档并按根指南完成 Docker 部署与验证。


## 2026-10 安全与用量修复约束

- 用户定义 HTTP/Webhook/HTTP 工具及 SSE MCP 仅能访问公网地址；连接前检查全部 DNS 结果，并固定实际连接 IP，保留 TLS 主机名验证，禁止环境代理和隐式重定向。不得以开放 loopback/内网绕过 Gateway。
- Workflow code 使用有界 AST 解释器，不使用 Python eval；禁止属性、任意函数、幂运算、推导式，表达式/结果长度及数值有上限，retry 最多 10 次。
- Workflow 的 RAG/Agent 节点由 Gateway 按运行用户归属解析执行快照。快照与 llm_config 仅在内部调用中传递，不写入 definition、input、checkpoint 或公共评测配置；运行及恢复时重新核对资源和模型。工作流不委托 stdio MCP。
- Memory 抽取公开请求不接收 llm_config；模型经 Gateway 注册表解析。Provider 覆盖必须同时包含 API Base 与 API Key，禁止与默认密钥混配。
- Chat/RAG usage 帧按 provider 轮次累计输入及输出 token；缺失用量帧使用 null。消息 completion token 与调用日志 token/cost 支持 NULL，成本汇总 unknownCalls 标注缺失量，已知汇总不可宣称完整。
- 历史用量可空语义已并入 `migrations_postgres/000001_init_core.up.sql`；不重跑初始化 SQL，也不把历史零值猜测改成未知。

## 2026-12 执行与一致性回归

- 回复按 `reply_to_message_id` 回退。缺失原问题或范围交错必须拒绝。Agent 流内 error、空答案、缺失 DONE 或取消不能落成成功。
- 执行类请求用 ExecutionCaller，不得切回普通重试客户端。Webhook 幂等范围为 endpoint 与事件 ID。同步拒绝审批，可靠模式的 retry 拒绝嵌套 approval 和 wait。
- KB 构建先校验非空响应、文档、版本、计数和图引用，失败保留旧 active_version。

## 2026-12-20 评估修复（R01–R12）

- `RagRepository.ClearMessagesOwned` / `DeleteSessionWithMessagesOwned` 与 `ChatRepository.DeleteSessionWithMessagesOwned` 在事务内先锁父行 `FOR UPDATE` 校验归属（404/403）再删子表与父表。
- `ConversationRepository.CommitContext` 仅对重新生成绑定请求上下文并在锁后、删前、提交前复核取消；普通发送仍保留断流部分内容。
- `workflowOperationAllowsRunStatus` 统一 `StartClaimedOperation` 与 `ReconcileExhaustedOperations` 状态，`WAKE` 支持 `WAITING|DISPATCHING|RUNNING` 与可选 `checkpoint_hash`；资源解析或准备失败先检查 `EXECUTING` 写步骤并经 `CommitSideEffectUnknown` 收敛，仓储层阻止存在未决写步骤时进入 `SUCCEEDED`/`FAILED`。
- `AsyncOperationRepository.Defer` 将等待依赖的 `KB_DOCUMENT_DELETE` 退回 `PENDING` 并回退 `attempts`；`FailEmbeddingBuildOperation` 在文档已 `DELETING` 或版本推进时仅终结旧操作与任务，不回滚事务。`RetryLifecycleTasksWithContext` 透传后台上下文。
- Memory 业务模型与迁移 `000003_memory_revision_and_chunk_offsets` 增加 `revision` 并由仓储事务原子递增，透传 `/memory/build` 与 `/memory/delete`。`kb_chunk_metadata.start_offset`/`end_offset` 可空且成对非负校验。
- `conversationUsage` 跟踪 `usage_round`，存在未结轮次时总用量、消息 `token_count` 与日志成本保持未知。`EvalCompareResult` 校验 `SUCCESS`/同数据集/同 `total_cases`，输出可空差值与 `comparisonOutcome`；`handler/agent.go` 末帧改用 `writeSSE` 并在写失败时停止发送。
