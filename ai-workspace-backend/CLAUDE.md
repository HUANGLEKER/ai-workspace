# CLAUDE.md —— Go 后端（ai-workspace-backend）

> 本文件仅覆盖 Go 后端子项目。跨服务约定、整体架构见仓库根目录 `CLAUDE.md`。

## 角色

Go 1.23 + Gin + GORM。负责**鉴权 / RBAC / 业务逻辑 / 资源归属**；所有 LLM 交互（流式、嵌入、RAG、agent、工作流）都转发给 FastAPI AI 服务，本层经 `pkg/fastapi/` 统一客户端与之 HTTP 通信。**后端不读 LLM，FastAPI 不读 MySQL。**

```
Vue3 (3000) → Go/Gin (8080) → FastAPI (8001) → [Redis, ChromaDB, MeiliSearch, MinIO] → LLM
```

## 常用命令

```bash
go mod tidy                  # 同步依赖（首次或依赖变更后）
make run                     # = go run ./cmd/server -config config.yaml
make build                   # 编译为 bin/ai-workspace-backend
make swag                    # 重新生成 Swagger 文档（需 swag CLI）
go vet ./...                 # 静态检查
gofmt -l -w .                # 格式化
go test ./...                # 单元测试（service 层已有覆盖）
make migrate-up              # 执行 ai-workspace-backend/migrations 中未应用的 SQL migration
make migrate-version         # 查看当前 schema migration 版本
```

配置：`config.yaml`（端口、DSN、Redis、JWT、FastAPI、MinIO、MeiliSearch、日志、CORS、ratelimit、tracing、security、upload）。容器内用 `config.docker.yaml`。加载配置时会为缺失 `charset` 的 MySQL DSN 自动补 `charset=utf8mb4`；已有显式 charset 保持不变。默认凭证：MySQL `root/123456`，管理员 `admin/123456`（首登强制改密）。

## 目录结构（`internal/`）

- `handler/` —— Gin handler，对应各业务模块（auth/chat/kb/rag/memory/file/agent/agent_team/workflow/job/prompt/tool/mcp/user/monitor/dashboard/observability/eval）；`sse.go` 为 SSE 透传
- `service/` —— 业务编排层：处理鉴权后的业务规则、FastAPI/MinIO/调度器调用，持有 repository 接口，不直接写 GORM 查询
- `model/` —— GORM 模型（软删除走 `gorm.io/plugin/soft_delete` **milli 模式**）
- `repository/` —— DAO 层：专用 repository 封装 Chat/KB/File/User/Usage/Dashboard/Job/RAG/Memory/Agent/AgentTeam/Prompt/Tool/Plugin/MCP/Workflow/Observability/Eval 的查询、分页、聚合、状态更新与事务删除；KB repository 还负责替换写入 Sprint 14 `kb_chunk_metadata`、`kb_entity`、`kb_relation`；泛型 `OwnedRepository[T]`（`owned.go`）统一用户私有资源 CRUD 与归属语义
- `router/` —— `router.go` 分层 public → auth → admin；`register.go` 注册各模块
- `middleware/` —— JWT、CORS、RequestLogger、Recovery、AdminRequired、RateLimit、RequestID
- `config/` —— Viper 配置加载，全局 `config.Global`
- `scheduler/` —— 动态 cron（`manager.go` 管 `robfig/cron/v3`，`handler.go` 注册 JobHandler）
- `common/` —— 标准响应包装（`result.go`）、分页（`page.go`）、上传校验（`upload.go`）
- `pkg/` —— 基础设施客户端：`database/`(GORM)、`redis/`、`minio/`、`logger/`(zap+lumberjack)、`fastapi/`(FastAPI HTTP 客户端)、`tracing/`(OpenTelemetry)、`crypto/`(AES-256-GCM)

## 资源归属（强约束，防 IDOR）

每个 list/get/update/delete 路径都必须按调用者 user id 校验归属。归属列名不一致：

- KB/文档/Agent/Workflow/Prompt/Tool/MCP：`create_by`
- Chat / RAG 会话/消息 / Memory：`user_id`
- 文件：`upload_by`

**唯一强制入口**下沉到 `repository/`：`repository/owned.go` 统一单条 404/403 与归属列语义，专用 repository 负责列表/统计过滤、分页、状态更新与事务删除。列名由模型实现 `model.Owned` 接口声明（`model/owned.go`），嵌入 `UserOwnedModel` 即自动获得 `create_by` 归属。**禁止在 service 层手写 GORM 查询或 `Where("create_by = ?")` 等字面量归属条件。**

## RBAC / 鉴权

JWT Claims：`userID`、`username`、`roles`（`[]string`，角色码带 `ROLE_` 前缀）。中间件解析后注入 `gin.Context`：`c.GetInt64(middleware.CtxUserID)`、`c.GetStringSlice(middleware.CtxRoles)`。`middleware.AdminRequired()` 检查是否含 `ROLE_ADMIN`。

多用户加固：`chat_model.api_key` 经 AES-256-GCM 加密落库（`pkg/crypto`，密钥取 `config.security.secret_key`，空则回退 `jwt.secret`；密文带 `enc:v1:` 前缀，对历史明文向后兼容）；CORS 由 `config.cors.allowed_origins` 控制；限流分级 `ratelimit.llm_per_minute` / `llm_per_minute_admin`；`sys_user.must_change_pwd` 驱动前端强制改密框。

## API 约定

所有端点以 `/api/` 为前缀，标准响应包装（`code`/`message`/`data`）来自 `common/result.go`。SSE 端点（`/api/chat/send`、`/api/rag/chat`、`/api/agent/{id}/run/stream`）将 FastAPI 的 SSE 流透传到浏览器。出站调用 FastAPI 经 `pkg/fastapi/` 统一客户端（base URL/超时来自 `config.yaml` 的 `fastapi.*`）。`pkg/fastapi` 会透传 `X-Request-ID` 和 OpenTelemetry `traceparent`，非流式 JSON 调用按配置/调用方超时分级；传输错误或 HTTP 502/503/504 最多重试一次，HTTP 4xx 不重试；FastAPI 业务错误和 HTTP 错误统一返回可 `errors.As` 的 `*fastapi.Error`。完整端点清单见根 `CLAUDE.md`。

现有 CRUD 路径保留兼容；新增资源接口优先使用资源化命名：`GET /:id` 获取详情、`POST /add` 创建、`PUT /:id` 或明确约定的 `PUT /update` 更新、`DELETE /:id` 删除。新增 list/get/update/delete 必须继续走 repository 归属校验，并同步前端 `src/api/*.ts` 封装与路径契约测试。

KB/RAG：Go 侧保存 `kb_knowledge_base`、`kb_document`、`kb_chunk_task`，并在 Sprint 14 保存 `kb_chunk_metadata`、`kb_entity`、`kb_relation`。`buildEmbedding` 调 FastAPI `/embedding/build` 后解码 `chunks`/`entities`/`relations`，在同一 repository 事务中替换旧元数据；FastAPI 仍不读 MySQL。OCR/Neo4j Graph RAG 是 FastAPI 可选增强，Go 侧只维护上传白名单和 MySQL 元数据事实源。

Memory Center：`/api/memory/page`、`GET /api/memory/:id`、`POST /api/memory/add`、`PUT /api/memory/:id`、`DELETE /api/memory/:id`、`POST /api/memory/extract`、`POST /api/memory/search`、`POST /api/memory/:id/disable`。Go 侧保存 `memory_item` 与 `memory_embedding_task`，并调用 FastAPI `/memory/*` 构建/删除/召回向量；Chat/RAG/Agent/Workflow 请求体支持 `useMemory`，召回失败 fail-open。

Agent Team / Marketplace：`GET /api/agent/template/list`、`POST /api/agent/template/import`、`GET /api/agent/team/page`、`GET /api/agent/team/:id`、`POST /api/agent/team/add`、`PUT /api/agent/team/:id`、`DELETE /api/agent/team/:id`、`POST /api/agent/team/:id/run`、`GET /api/agent/run/:id/steps`。Team 按 `create_by` 私有隔离，run 按 `user_id` 隔离；Go 侧调用 FastAPI `/agent/team/run` 后持久化 `agent_run_step`。

Workflow 2.0 Runtime（Sprint 13）：`POST /api/workflow/:id/run` 会创建 `workflow_run`，调用 FastAPI `/workflow/run` 后持久化 `workflow_run_step`；提供 `GET /api/workflow/run/page`、`GET /api/workflow/run/:id`、`GET /api/workflow/run/:id/steps`、`POST /api/workflow/run/:id/cancel`、`POST /api/workflow/run/:id/retry`、`GET /api/workflow/approval/list`、`POST /api/workflow/approval/:id/approve`、`POST /api/workflow/approval/:id/reject`。Run 按 `user_id` 私有隔离，Workflow 定义仍按 `create_by` 归属；FastAPI runtime 支持 condition/switch/loop/parallel/join/retry/wait/approval/webhook/memory/rag/agent/transform/code 等节点。

Observability / Audit / Cost 基础版：`GET /api/observability/calls/page`、`GET /api/observability/cost/summary`、`GET /api/observability/models/ranking`、`GET /api/observability/audit/page`、`GET/PUT /api/observability/prices`。Go 侧管理 `llm_call_log`、`model_price` 与 `audit_log`，按当前 `user_id` 查询调用日志、审计日志与聚合 token/latency/cost/error_rate；模型价格按 provider+model upsert，写入仅管理员并记录审计；`model_price` 缺失时成本回退 0。FastAPI 不读 MySQL。Chat/RAG SSE 收尾记录日志，Agent/Agent Team/Workflow 同步运行记录日志；日志写入失败只告警，不影响原业务响应。

Evaluation Center 评测中心：`/api/eval/dataset/*`、`/api/eval/case/*`、`/api/eval/experiment/*`。Go 侧提供资源增删查改并绑定归属 `create_by`。`POST /api/eval/experiment/run` 先校验数据集归属，再创建 RUNNING 实验并异步调用 FastAPI `POST /eval/run`；FastAPI 返回 `summary` 与带 `caseId` 的 results 后，Go 按 `caseId` 回写 `eval_result` 并更新实验状态为 SUCCESS/FAILED。`POST /api/eval/experiment/:id/compare` 可对比两个当前用户实验的平均分、延迟与 token 差值。

Plugin Manifest（Sprint 16A）：`/api/plugin/list`、`GET /api/plugin/:id`、`POST /api/plugin/import`、`DELETE /api/plugin/:id`。Go 侧保存私有 `plugin` 记录，导入 manifest 时事务性生成同属用户的 `tool` HTTP 工具，工具名格式 `<plugin>.<tool>`，Agent 仍通过现有 Tool Center 解析工具。

Webhook / SDK（Sprint 16B/16C）：`/api/webhook/endpoint/list`、`POST /api/webhook/endpoint/add`、`DELETE /api/webhook/endpoint/:id`、`GET /api/webhook/event/page` 需登录；公开 `POST /api/webhook/trigger/:path` 用 `X-AI-Workspace-Signature: sha256=<hmac>` 校验请求体后触发 Workflow。事件落 `webhook_event`，成功时保存 `run_id`。OpenAPI 源文件在根目录 `openapi/ai-workspace.v1.yaml`，SDK 生成脚本在 `scripts/generate-sdk.*`。

## 嵌入管道（Go 侧职责）

文档上传后异步（goroutine）调 FastAPI `POST /embedding/build`：插入 `kb_chunk_task`(RUNNING) → 置 `kb_document.status=PROCESSING` → 调用 → 成功置 SUCCESS/DONE，失败置 FAILED 写 `error_msg`。FastAPI 会同步维护 ChromaDB 向量索引与 MeiliSearch 关键词索引，并在开启时 best-effort 追加 OCR 段与 Neo4j 图索引。`upload.doc_exts` 包含 pdf/txt/md/doc/docx/xls/xlsx 以及 png/jpg/jpeg/bmp/tif/tiff/webp；图片需要 AI 服务开启 OCR 才能产生有效文本。状态自愈：启动时 `RecoverInterruptedTasks` 重置遗留 RUNNING/PROCESSING；运行期 cron `embeddingReconcileJob`（`KBService.ReconcileStuck`，默认每 10 分钟/阈值 10 分钟）收敛卡死文档。

## 系统监控

`/api/monitor/server` 与 `/api/monitor/health` 仅管理员可访问。服务器指标取自 `gopsutil`；依赖健康探测 Redis、FastAPI、MinIO、MeiliSearch。新增基础设施依赖时要同步更新配置结构、监控服务与前端展示列。

## 数据库维护约定

Schema 变更以 `migrations/` 为主线，使用独立 CLI `cmd/migrate`（Makefile：`migrate-up` / `migrate-down` / `migrate-steps` / `migrate-force` / `migrate-version`）显式执行；HTTP 服务启动时不自动迁移数据库。`ai-workspace/sql/init.sql` 仍作为 Docker MySQL 首次初始化快照保留，任何表结构变更必须同步更新：GORM model、repository、migration、init.sql 与必要测试数据。可用 `docker exec ai-workspace-mysql mysqldump -uroot -p123456 --no-data ai_workspace` 重导出快照。所有表用 `BIGINT AUTO_INCREMENT` 主键、`deleted BIGINT` 软删除、`utf8mb4`。时间戳由 GORM `AutoCreateTime`/`AutoUpdateTime` 填充（`sys_job_log` 例外，仅 `create_time`、物理删除）。
