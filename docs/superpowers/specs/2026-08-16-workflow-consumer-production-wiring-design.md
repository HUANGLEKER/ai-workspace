# Workflow Consumer 生产装配设计

## 背景

P0-2 任务 6 已实现 `WorkflowAsyncOperationConsumer`，任务 7 已让 `WorkflowService` 原子创建 Workflow run 与 dispatch operation，任务 8 已提供 HTTP 202 启动和持久化事件 SSE。目前 `service.Init()` 和 `cmd/server/main.go` 只装配、启动 `KBOperationConsumer`，因此生产 HTTP 请求虽然会持久化 Workflow operation，却没有后台 worker 消费。

任务 9 只补齐 Gateway 生产装配和进程生命周期，不修改 consumer 的执行、租约、fence、重试或 Runtime 契约，也不包含 OpenAPI 和 Web 适配。

## 目标

- `service.Init()` 构造全局 `WorkflowOperationConsumer`。
- KB 与 Workflow consumer 使用同一个进程级可取消 context，并独立启动、独立消费各自 operation type。
- 退出时先取消共享 context，再并发等待两个 consumer 停止。
- 停止等待受现有 10 秒 shutdown deadline 约束，单个 consumer 卡住时不永久阻塞 HTTP shutdown。
- 使用自动化测试覆盖生产装配、类型隔离和联合关闭。

## 非目标

- 不新增 consumer 配置；继续使用 Workflow consumer 的固定安全默认值。
- 不修改 operation schema、repository 状态机或 FastAPI 请求 DTO。
- 不改变 Workflow consumer 的一次性 `Start/Stop` 生命周期语义。
- 不调整 scheduler、数据库连接或 HTTP server 的既有整体关闭顺序。
- 不处理任务 10—12 的 OpenAPI、Web API、SSE 客户端和 UI 状态机。

## 生产装配

在 `internal/service/deps.go` 增加：

```go
var WorkflowOperationConsumer *WorkflowAsyncOperationConsumer
```

`service.Init()` 在构造 `WorkflowSvc` 附近使用当前实际签名装配：

```go
WorkflowOperationConsumer = NewWorkflowAsyncOperationConsumer(db, fastapi.Client)
```

consumer 直接依赖可靠运行 repository 与 `WorkflowRuntimeCaller`，不注入 `WorkflowSvc`。现有固定参数保持不变：4 个 worker、1 秒 poll、10 分钟 lease、1 分钟续租和 1 分钟 retry delay。

## 启动生命周期

`cmd/server/main.go` 继续创建一个进程级 operation context：

```go
operationCtx, stopOperations := context.WithCancel(context.Background())
```

使用该 context 分别启动两个 consumer：

```go
service.KBOperationConsumer.Start(operationCtx)
service.WorkflowOperationConsumer.Start(operationCtx)
```

两者不共享 worker、owner、semaphore 或执行器。KB consumer 只领取 KB operation types；Workflow consumer 只领取 dispatch、resume 和 wake。

## 关闭生命周期

KB `Stop()` 只等待 worker，不主动取消；Workflow `Stop()` 会取消自己的内部 context 并等待 worker。因此关闭必须采用以下顺序：

1. 收到 SIGINT/SIGTERM 后创建现有 10 秒 shutdown context。
2. 调用 `stopOperations()`，先取消共享 root context。
3. 并发调用 KB 与 Workflow consumer 的 `Stop()`，避免一个阻塞时另一个得不到停止机会。
4. 在两个 Stop 都返回或 shutdown context 到期后继续 HTTP shutdown。
5. 超时时记录结构化错误，不永久阻塞进程关闭。

正在执行的 Workflow operation 若因取消未能确认 Runtime 结果，不提交该结果。operation 保持现有 lease/fence 语义，租约过期后由后续进程接管；任务 9 不改变这一 at-least-once 行为。

## 错误处理

- consumer 装配本身没有新增可失败步骤；数据库和 FastAPI 依赖仍由既有初始化流程保证。
- nil consumer 不应出现在正常生产初始化后；测试直接验证全局实例已构造。
- 联合停止 helper 只负责编排 cancel、并发 Stop、deadline 和日志，不吞掉 HTTP shutdown 错误。
- Stop 超时属于进程关闭诊断，不修改 operation 业务状态，不伪报 operation 成功或失败。

## 测试策略

严格按 TDD 实施：

1. 先增加 `service.Init()` 装配测试，确认当前因 `WorkflowOperationConsumer` 不存在或未赋值而失败。
2. 增加双 consumer 共享 context 测试：同时存在 KB 与 Workflow operation 时，各 consumer 只领取自己的类型。
3. 增加联合关闭测试：取消共享 root 后并发 Stop，两个 consumer 均在 deadline 内返回。
4. 验证 Stop 后跨过 poll interval，后台 worker 不再领取新 operation。
5. 重跑既有 Workflow inflight Runtime cancel、KB cancel-before-Stop、Workflow/AsyncOperation repository 与 service consumer 测试。
6. 最终运行 Gateway 全量 `gofmt -l`、`go vet ./...`、`go test ./...`、`go build ./...` 和 `git diff --check`。

测试不得使用 `t.Parallel()` 修改包级全局；调用 `service.Init()` 的测试必须恢复数据库、FastAPI client 和所有受影响的 service/consumer 全局变量。

## 修改范围

预期只修改：

- `ai-workspace-backend/internal/service/deps.go`
- `ai-workspace-backend/cmd/server/main.go`
- `ai-workspace-backend/internal/service/workflow_async_operation_consumer_test.go`

若为可测试的有界联合停止需要提取 helper，优先放在 `cmd/server` 内作为非导出函数及同包测试，不扩大到通用框架或新配置。

## 验收标准

- 生产启动后 Workflow operation 能被后台 consumer 领取。
- KB 与 Workflow consumer 同时运行且类型隔离。
- 退出时先取消 shared context，再并发、有界等待两个 consumer。
- 未确认的 Workflow operation 仍遵循既有 lease/fence 恢复语义。
- focused 与 Gateway 全量验证全部通过。
