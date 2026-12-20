# Go Gateway 使用与维护

[项目目录](../docs/README.md) · [编码约束](AGENTS.md)

Gateway 负责 JWT/RBAC、归属、业务事务、文件、限流、审计及 Runtime 代理。handler 处理协议，service 编排，repository 访问 PostgreSQL 18（`workspace_core`；单测使用 SQLite），model 映射数据表，pkg 封装基础设施；入口是 [cmd/server/main.go](cmd/server/main.go)。

## 运行前提

Go 版本见 [go.mod](go.mod)（1.27.5；核心依赖含 GORM 1.31.2、`gorm.io/driver/postgres` 1.6.3、`pgx/v5` 5.13.0、`migrate/v4` 4.20.1 `pgx5://`，无 `lib/pq` 与 MySQL 驱动）。准备 PostgreSQL 18（`workspace_core`）、Redis（限流与额度）、MinIO，以及证书有效且可达的 Runtime mTLS 入口。[config.yaml](config.yaml) 用于本机，[config.docker.yaml](config.docker.yaml) 用于容器；两者都要求 HTTPS Runtime，不能直接把地址改成 HTTP :8001。

本机进程不会自动解析 Compose 的服务 DNS，也不能访问未发布的 8443。默认整栈请用 [Docker 部署](../docs/operations/deployment.md)；本机开发必须另行准备内网可达、名称与 SAN 匹配的 mTLS 端点和本地证书路径，不关闭校验。

在本目录、配置就绪后：

```bash
go run ./cmd/server -config config.yaml
```

环境覆盖由 [internal/config](internal/config/) 定义。不要把真实 DSN、JWT 或模型 key 写入文档；根 `.env` 是 Compose 输入，不会自动成为普通 Go 进程的环境。

## 数据和业务维护

启动服务不迁移数据库。升级先按 [迁移说明](migrations_postgres/README.md) 检查版本与 dirty 状态（`migrations_postgres/` 为 PG18 48 表基线，使用 `core_migrator` 执行；`pgx5://`）。最终容器（非 root uid 10001）只包含 server，不包含 Go 编译器或 migrate CLI，迁移须在具备源码/工具链及目标连接配置的受控环境执行。

- 私有资源由 repository 校验，包括父资源到子消息/用例的归属；管理员不自动绕过私有资源。
- Conversation repository 管回退、删除和摘要快照。删除分支的迟到生成不能重新落库。
- Team 步骤和终态事务保存；Evaluation 从所属目标建快照并校验结果集合；可靠 Workflow 使用 operation、checkpoint 与 fencing。
- FastAPI 客户端集中于 [pkg/fastapi](pkg/fastapi/)，传播 request/trace ID。普通调用有限重试，可靠 operation 使用 PostForDataOnce。
- 敏感字段不进日志；模型 key 加密落库；业务日志失败不能覆盖原业务结果。

## 验证

```bash
gofmt -l .
go mod verify
go vet ./...
go test ./...
go build ./...
```

存活接口 GET /health 返回 UP 不代表模型和所有依赖已完成业务验收。通过登录后的系统监控（`database.DriverLabel()` 返回 `PostgreSQL`）、mTLS ready 和测试业务检查依赖。排查从结构化 request ID 开始，区分授权失败、PostgreSQL/schema 错误、TLS 错误和 Runtime 业务失败。不要以 force migration 或禁用 TLS 绕过问题。

外部 API 改动同步 [OpenAPI](../openapi/README.md)、Web 与 SDK；schema 改动同步 `migrations_postgres/` 与 `database/sql/init_postgres.sql`，具体矩阵见根代理指南。


## 安全边界与用量（2026-10）

用户配置的 HTTP 工具、工作流 HTTP/Webhook 与 SSE MCP 只允许公网目标，内网/loopback/保留 IP 被拒绝，DNS 固定连接且保留 HTTPS 校验。需要内部资源时使用 Gateway 授权的 RAG/Agent 节点；不要填写内部 Runtime URL。工作流不会委托 stdio MCP。

代码节点使用受限 AST 表达式：常量、JSON 变量、索引、比较、条件、基础算术及 len/min/max/sum/str/int/float/bool/list/dict/sorted/fail；禁止属性访问、任意调用、幂、推导式，结果最多 16384 项/字符，数值最多 256 bit。retry 为 0—10 次。模型必须启用，API 地址和密钥必须同时配置；密钥仅随内部执行请求传递。

Memory 抽取使用公开 camelCase 请求（兼容原 snake_case），可选 model 只引用注册模型；llm_config 从浏览器传入会被拒绝。该接口执行用户分钟、每日额度和模型限流。

Chat/RAG 每个 provider 轮次发送一帧 usage，输入/输出用量累加；未采集为 null。调用日志 promptTokens/completionTokens/totalTokens/cost 及消息 tokenCount 可空，页面显示“未采集”。成本汇总的 unknownCalls 表示用量未采集调用数，汇总仅包含已知部分。历史旧记录无法恢复缺失用量。

PG18 基线已包含可空用量列与 `reply_to_message_id`（见 [迁移说明](migrations_postgres/README.md)）。

工作流持久化统一写入合法 JSON：未初始化的定义和检查点使用 `{}`，尚无输入或结果使用 JSON `null`（API 的 JSON 文本字段仍为字符串）。此规则覆盖可靠执行、旧同步执行与步骤更新。

Go 依赖下载受限时参见 [构建代理配置](../docs/operations/go-build-proxy.md)。

Gateway 在内部执行请求中保留创建时的规范 JSON 格式与已存哈希，避免格式变化误报冲突，同时继续拒绝被更改的定义。

Agent 内部请求的空 memory_context 统一为 `[]`，适用于普通/流式 Agent、Team、Evaluation 和 Workflow，保持 Runtime 列表契约。

调用、成本汇总、模型排名与审计查询的 from/to 支持 RFC3339 时间边界，起点包含、终点不包含；Web 按用户本地日期发送当日零点与次日零点，避免与容器 UTC 跨日时漏记录。旧 YYYY-MM-DD 参数保持服务器日期语义（结束日期包含）。按日聚合标签仍使用服务器日期。

## 执行可靠性与迁移

Chat/RAG 回复持久化 `reply_to_message_id`，禁止猜测历史归属。Agent 的 SSE 终态同时决定运行状态和调用日志。Agent、Team、评测与工作流执行均经 ExecutionCaller 单次投递。Webhook 保留同步响应和按 endpoint 去重，运行键与公开运行键分离。构建结果须通过文档 ID、切片计数、版本和引用校验后才可切换索引。详见 [架构说明](../docs/architecture.md#执行结果与索引发布)。

评测按用户分钟、每日额度及授权快照中的目标和 Judge 模型执行限流。已禁用的 Workflow 不允许新启动、Webhook 执行或评测。管理员写请求进入审计日志。Agent 记录 Provider、多轮用量和终态，缺失计数时保留未知状态。成本汇总兼容字段和 Webhook 签名头约定见 [SDK 说明](../sdk/README.md)。

## 2026-12-19 P8 PostgreSQL 18 唯一驱动与日志优化

- 唯一支持 PostgreSQL 18（连接池默认 max open 25 / idle 10 / lifetime 3600s，`core_app` 仅读写 `workspace_core.core`）；已移除 `gorm.io/driver/mysql`、`go-sql-driver/mysql`、`NormalizeMySQLDSN`、`pkg/database/mysql.go` 与旧 `migrations/` 目录（000001–000016）。`DetectDatabaseDriver` 默认 `"postgres"` 并拒绝非支持驱动/DSN。
- GORM logger 启用 `IgnoreRecordNotFoundError: true`（`SlowThreshold: 200ms`），消除空队列轮询 `async_operation` 时的 `record not found` 日志。
- 镜像构建在 `proxy.golang.org` 不可达时可传 `--build-arg GOPROXY=https://goproxy.cn,direct`（见 [构建代理配置](../docs/operations/go-build-proxy.md)）。
- 内部 `/memory/delete` 调用会携带可选 `user_id`；`TEST_POSTGRES_DSN` 环境变量用于运行 `internal/repository/postgres_integration_test.go`。`TestPostgresBaselineParity` 校验 `migrations_postgres` up/down 与 `database/sql/init_postgres.sql` 的 48 表一致性。

## 升级后数据契约

- Evaluation 用例 input 必填，普通文本编码成 JSON 字符串，有效 JSON 保持结构。以 { 或 [ 起始的无效 JSON 拒绝写入。expectedOutput、tags 留空写 JSON null，实验 Summary 初始为 {}。结果时间持久化为 TIMESTAMPTZ，API createTime 为 Unix 毫秒。
- POST /api/memory/{id}/enable 与 disable 只更新当前用户记录的状态。启用按 UPDATE RETURNING 返回的最新内容建索引。索引失败会报告错误，状态已提交。
- usage_daily.unknown_count 记录缺失 token 的助手消息数。旧聚合 NULL 表示完整性未知。Dashboard 只汇总已知量，并通过 todayTokensIncomplete、tokenTotalIncomplete 和 tokens KPI 的 incomplete 标记缺失。
- Workflow 快照在计算 Hash 前精确展开数字指数，不改写历史 Hash。GORM 仅记录 Warn 及以上诊断，参数和驱动错误正文不写入查询日志。

## 删除、取消和运行校验

- KB 普通编辑只更新 ACTIVE 记录的名称、描述和更新时间。删除重试发现父记录已软删且没有有效文档时，只补写任务成功状态。
- Chat/RAG 重新生成在记录调用日志后再次检查请求取消状态，取消时保留原分支。普通发送仍可持久化部分回答。
- condition、switch 必须有出边。模型排行在整个查询范围包含多个币种时按调用数降序，单币种按费用降序，同分按 Token 降序、模型名升序。
