# Sprint 19C 后端升级设计

## 目标

为 Go API Gateway 增加配置化的用户日 LLM 配额、每模型分钟限流和统一请求审计，同时保持既有 LLM 成本日志为 token/cost 的唯一事实源。

## 设计

`ratelimit` 配置新增普通用户和管理员日额度、每模型分钟限额。三个 Redis 固定窗口中间件只挂在已有 LLM 高成本端点：用户分钟限流、日额度、模型分钟限流依序执行。Redis 故障 fail-open 并告警；超限使用现有 429 响应。

审计中间件仅处理已认证的写请求，记录用户、HTTP 方法、路由模板、状态码、IP、User-Agent、Request ID 与延迟。健康检查、认证端点和 GET 请求不入审计；已有 handler 的细粒度审计记录不移除。

成本中间件只写入请求上下文标签；Chat/RAG/Agent/Workflow 既有收尾逻辑继续写入 `llm_call_log`，确保 SSE usage 不重复计费。

## 验收

- 普通和管理员日额度、模型级限流及 Redis fail-open 有单元测试。
- 审计中间件只记录目标请求并保留请求 ID 等字段。
- `go vet ./...` 与 `go test ./...` 通过。
