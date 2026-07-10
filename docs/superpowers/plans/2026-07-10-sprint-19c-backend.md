# Sprint 19C 后端升级实现计划

> **面向 AI 代理的工作者：** 必需子技能：使用 superpowers:executing-plans 逐任务实现此计划。

**目标：** 增加 LLM 日配额、模型限流和统一审计中间件。

**架构：** 复用 `internal/middleware/ratelimit.go` 的 Redis 固定窗口模式，配置集中在 `RateLimitConfig`，审计经现有 `ObservabilityService` 持久化。

### 任务 1：配额与模型限流

- [ ] 先在 `internal/middleware/ratelimit_test.go` 编写普通/管理员额度、模型 key 与 Redis fail-open 测试。
- [ ] 运行 `go test ./internal/middleware`，确认因功能缺失失败。
- [ ] 在 `config.go`、`config.yaml` 与 `ratelimit.go` 加入配置和中间件。
- [ ] 重跑 `go test ./internal/middleware`。

### 任务 2：审计中间件

- [ ] 先在 `internal/middleware/audit_test.go` 编写写请求记录、GET/认证跳过、状态码字段测试。
- [ ] 运行 `go test ./internal/middleware`，确认失败。
- [ ] 增加审计中间件并在认证路由组挂载；通过依赖注入调用 Observability service。
- [ ] 重跑 `go test ./internal/middleware`。

### 任务 3：路由接入与验证

- [ ] 在所有 LLM 路由按顺序接入日配额与模型级限流。
- [ ] 运行 `go vet ./...` 与 `go test ./...`。
