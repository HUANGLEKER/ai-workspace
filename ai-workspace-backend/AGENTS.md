# AI Workspace Go Gateway 编码代理指南

本文件适用于 `ai-workspace-backend/`。同时遵循仓库根目录的代理指南；本目录 `CLAUDE.md` 与 `AGENTS.md` 内容完全一致。

## 职责与命令

Go Gateway 使用 Gin、GORM、MySQL、Redis、MinIO、robfig/cron 和 OpenTelemetry，负责鉴权、RBAC、资源归属、业务事务、持久化、限流、审计及 FastAPI 代理。禁止在 Go 层直接调用 LLM。

```bash
make run
make build
make swag
make migrate-version
make migrate-up
gofmt -l .
go vet ./...
go test ./...
go build ./...
```

## 目录职责

| 路径 | 职责 |
|---|---|
| `cmd/server/` | HTTP 服务入口和依赖装配 |
| `cmd/migrate/` | 显式 migration CLI |
| `internal/router/` | public、authenticated、admin 路由分组 |
| `internal/handler/` | HTTP/SSE 边界、参数解析、响应转换 |
| `internal/service/` | 业务编排、事务边界、外部客户端调用 |
| `internal/repository/` | 唯一数据访问与资源归属入口 |
| `internal/model/` | GORM model 和表映射 |
| `internal/middleware/` | JWT、RBAC、限流、审计、CORS、日志、恢复 |
| `internal/config/` | Viper 配置结构与加载 |
| `internal/scheduler/` | 动态 cron 调度 |
| `internal/common/` | 标准响应、错误、分页和上传校验 |
| `pkg/fastapi/` | Go→FastAPI 统一客户端 |
| `pkg/` | database、redis、minio、crypto、logger、tracing 等基础设施 |
| `migrations/` | schema up/down migration |

## 分层规则

### Handler

- 只处理 HTTP 参数、认证上下文、SSE 生命周期和结果映射。
- 使用 `internal/common/result.go` 的统一 `code/message/data` 响应。
- 不直接访问 GORM、Redis 或 MinIO，不承载跨资源业务事务。
- 流式 handler 必须处理客户端断连，并保存已生成内容与 usage 收尾。

### Service

- 只做业务编排，依赖 repository 接口和 `pkg/` 客户端。
- 不手写 GORM 查询，不出现 `Where("create_by = ?")` 等归属字面量。
- LLM 调用日志写入失败只记录警告，不改变原业务响应。
- FastAPI 错误保持结构化状态与 request ID，不用字符串拼接吞掉原因。

### Repository

- 所有 MySQL 访问和用户私有资源归属校验必须在此层。
- 使用 `owned.go` 与专用 repository 保持 404/403 和归属列语义一致。
- 分页、状态更新、软删除和事务删除由 repository 封装。
- 新资源必须先定义归属列和 repository API，再由 service 使用。

## 资源归属

| 归属列 | 资源 |
|---|---|
| `create_by` | KB/文档、Agent/Team、Workflow、Prompt、Tool、Plugin、MCP、Evaluation |
| `user_id` | Chat/RAG 会话与消息、Memory、Run、调用日志 |
| `upload_by` | 文件 |

管理员能力不能自动绕过私有资源归属；只有明确的系统管理接口使用 `AdminRequired()`。

## 路由与中间件

- `router.go` 先注册公开路由，再注册 `JWTAuth + Audit` 的认证路由和管理员路由。
- `POST /api/webhook/trigger/:path` 是公开 HMAC 入口；不要误加 JWT，也不能放宽签名验证。
- `/api/auth/login` 使用登录限流；认证写请求由 Audit 中间件记录。
- Chat、RAG、Agent、Agent Team、Workflow 高成本路由依次使用：
  1. `LLMRateLimit()`
  2. `LLMDailyQuota()`
  3. `ModelRateLimit()`
- 模型从 `X-AI-Workspace-Model` 读取，缺失为 `default`；Redis 故障 fail-open。
- `AdminRequired()` 校验带 `ROLE_` 前缀的角色。

## FastAPI 客户端契约

- 所有调用统一通过 `pkg/fastapi/`，不得在 service 新建散落的 http.Client。
- 传播 `X-Request-ID` 和 `traceparent`。
- 按调用类型使用既有 timeout；非流式 JSON 仅对传输错误和 502/503/504 重试一次。
- 使用 `fastapi.Error` 保存下游状态、消息和 request ID。
- `llm_config` 只在 Go 与 FastAPI 内网之间流转，禁止回传浏览器或写日志。
- Chat/RAG SSE 透明转发 token 和 metadata 帧，不擅自改帧结构。

## 数据库与迁移

- 服务启动不自动迁移；开发和部署显式执行 `make migrate-up`。
- schema 变更必须同时更新 model、repository、migration up/down、`../ai-workspace/sql/init.sql`、测试及契约消费者。
- migration 文件按现有序号递增，不改写已发布 migration。
- GORM 软删除使用 `soft_delete` milli 模式：0 为有效，非 0 为删除毫秒时间戳。
- 唯一键若允许软删后重建，必须包含 `deleted` 并在 migration/init.sql 保持一致。
- MySQL DSN 保持 utf8mb4；不要重新引入中文乱码风险。

## 关键业务约束

### Chat / RAG

- 会话归属为 `user_id`；Chat 与 RAG 使用独立 session/message 表。
- Chat 滚动摘要只压缩阈值前消息；上下文顺序为 system prompt、summary、摘要游标后的消息。
- RAG 会话固定绑定 `kb_id`，持久化 sources JSON；断连也要保存已产生回复。

### Knowledge / Embedding

- 文档创建后异步调用 FastAPI build，正确流转文档和 task 状态。
- 删除必须清理 ChromaDB 与 MeiliSearch；远端失败的重试/状态遵循现有 service 行为。
- FastAPI 回传的 chunk metadata、OCR、entity 和 relation 由 Go 持久化。

### Memory

- Go 是 MySQL 元数据和 embedding task 的事实源，所有 item 按 `user_id` 隔离。
- build/delete 与 FastAPI 向量操作失败时保持任务状态可诊断。
- Context Builder 只能接收当前用户已授权、启用且符合 scope 的记忆。

### Workflow / Agent / Evaluation

- definition/config 由 Go 校验和持久化，执行由 FastAPI 运行时完成。
- Run、Step、Approval 必须按当前用户隔离；取消、重试和审批保持幂等语义。
- Evaluation 数据集、用例、实验和结果按 `create_by` 隔离，实验状态保持 `RUNNING/SUCCESS/FAILED`。

## 配置

- `config.yaml` 用于本地，`config.docker.yaml` 用于容器；新增字段必须同步两者和 `internal/config/` 测试。
- 主要配置段：server、database、redis、jwt、fastapi、minio、meilisearch、log、ratelimit、upload、security、cors、tracing。
- 生产配置不得沿用默认 JWT、数据库、MinIO 或管理员凭据。
- API key 使用 `pkg/crypto` 的 AES-256-GCM 逻辑加密落库。

## 测试规则

- repository：覆盖归属、软删除、分页和事务语义。
- service：使用接口 fake/mock 覆盖成功、下游失败和资源越权。
- handler/router：覆盖参数、状态、middleware 顺序和 SSE 契约。
- middleware：覆盖普通/管理员限额、禁用配置、模型 key 和 fail-open。
- migration：覆盖版本与 schema 关键约束；同时检查 init.sql 快照。

## 禁止事项

- 不在 service/handler 直接写 GORM。
- 不让 FastAPI 访问 MySQL，也不让 Go 直接调用 LLM provider。
- 不在日志、错误或响应中泄露 `api_key`、`llm_config`、JWT secret。
- 不依赖 AutoMigrate 替代 migration。
- 不把通用审计与 LLM usage/cost 重复记账。
- 不新增仅靠前端隐藏保护的管理员接口。

## 完成前检查

1. `gofmt -l .` 无输出
2. `go vet ./...`
3. `go test ./...`
4. `go build ./...`
5. API 变更同步前端和 OpenAPI
6. schema 变更同步 model/repository/migration/init.sql
7. 检查资源归属、审计、限流和敏感字段
