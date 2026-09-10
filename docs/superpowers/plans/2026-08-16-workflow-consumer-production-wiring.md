# Workflow Consumer 生产装配实现计划


> 2026-09-10 核对：本计划的当前实现、已补齐事项和实际验证结果见 [文档待办执行记录](../../verification/2026-09-10-unfinished-tasks.md)。历史步骤的复选框保留原记录，不据此推断代码缺失或历史测试结果。

> **面向 AI 代理的工作者：** 必需子技能：使用 superpowers:subagent-driven-development（推荐）或 superpowers:executing-plans 逐任务实现此计划。步骤使用复选框（`- [ ]`）语法来跟踪进度。

**目标：** 将已实现的 Workflow AsyncOperation consumer 接入 Gateway 生产初始化、启动和优雅关闭生命周期。

**架构：** `service.Init()` 构造全局 Workflow consumer；`cmd/server` 让 KB 与 Workflow consumer 共用进程级可取消 context，但保留独立 worker、owner 和 operation type。退出时先取消共享 context，再并发、有界等待两个 consumer 的 `Stop()`，超时后继续 HTTP shutdown。

**技术栈：** Go 1.x、Gin、GORM、`context`、`sync.WaitGroup`、标准库 `net/http`、Go testing、SQLite 测试库。

---

## 文件结构

- 修改：`ai-workspace-backend/internal/service/deps.go`
  - 声明全局 `WorkflowOperationConsumer`，提供小型装配函数，并由 `Init()` 调用。
- 修改：`ai-workspace-backend/internal/service/workflow_async_operation_consumer_test.go`
  - 验证生产装配函数，并覆盖 KB/Workflow consumer 共用 context 时的类型隔离和联合停止。
- 修改：`ai-workspace-backend/cmd/server/main.go`
  - 启动 Workflow consumer，增加并发、有界停止 helper，并接入 shutdown。
- 创建：`ai-workspace-backend/cmd/server/main_test.go`
  - 用可控 fake 验证停止 helper 先取消、并发调用全部 Stop、正常完成和 deadline 超时。

## 约束

- 不修改 Workflow consumer 的 lease、fence、重试、Runtime 调用和一次性 `Start/Stop` 语义。
- 不新增配置、migration、OpenAPI、Web 或 Runtime 变更。
- 不调整 scheduler、数据库和 HTTP server 的整体生命周期边界。
- 所有行为变更按红—绿—重构执行；每次提交前展示变更摘要并取得用户当次授权，不自动提交。

---

### 任务 1：装配全局 Workflow consumer

**文件：**
- 修改：`ai-workspace-backend/internal/service/deps.go:11-21,65-93`
- 测试：`ai-workspace-backend/internal/service/workflow_async_operation_consumer_test.go`

- [ ] **步骤 1：编写失败的生产装配测试**

在 `workflow_async_operation_consumer_test.go` 增加：

```go
func TestInitWorkflowOperationConsumerBuildsProductionConsumer(t *testing.T) {
	db := newTestDB(t)
	runtime := &fakeWorkflowRuntime{}
	original := WorkflowOperationConsumer
	WorkflowOperationConsumer = nil
	t.Cleanup(func() { WorkflowOperationConsumer = original })

	initWorkflowOperationConsumer(db, runtime)

	if WorkflowOperationConsumer == nil {
		t.Fatal("Workflow operation consumer was not initialized")
	}
	if WorkflowOperationConsumer.runtime != runtime {
		t.Fatal("Workflow operation consumer did not retain the Runtime dependency")
	}
}
```

- [ ] **步骤 2：运行测试，确认红灯原因是装配符号缺失**

运行：

```powershell
go -C ai-workspace-backend test ./internal/service -run TestInitWorkflowOperationConsumerBuildsProductionConsumer -count=1 -v
```

预期：编译失败，提示 `undefined: WorkflowOperationConsumer` 或 `undefined: initWorkflowOperationConsumer`。

- [ ] **步骤 3：实现最小生产装配**

在 `deps.go` 增加 GORM import：

```go
import "gorm.io/gorm"
```

在 service 单例附近声明并实现：

```go
var WorkflowOperationConsumer *WorkflowAsyncOperationConsumer

func initWorkflowOperationConsumer(db *gorm.DB, runtime WorkflowRuntimeCaller) {
	WorkflowOperationConsumer = NewWorkflowAsyncOperationConsumer(db, runtime)
}
```

在 `Init()` 中紧邻 `WorkflowSvc` 装配：

```go
WorkflowSvc = NewWorkflowService(db, fastapi.Client)
initWorkflowOperationConsumer(db, fastapi.Client)
```

不把 `WorkflowSvc` 传入 consumer；当前 consumer 构造器只接受 `db` 和 `WorkflowRuntimeCaller`。

- [ ] **步骤 4：运行装配测试，确认绿灯**

运行：

```powershell
go -C ai-workspace-backend test ./internal/service -run TestInitWorkflowOperationConsumerBuildsProductionConsumer -count=1 -v
```

预期：`PASS`，且没有 Runtime 网络调用。

- [ ] **步骤 5：检查任务 1 变更**

运行：

```powershell
gofmt -w ai-workspace-backend/internal/service/deps.go ai-workspace-backend/internal/service/workflow_async_operation_consumer_test.go
git diff --check
git diff -- ai-workspace-backend/internal/service/deps.go ai-workspace-backend/internal/service/workflow_async_operation_consumer_test.go
```

预期：仅包含全局 consumer、装配 helper、`Init()` 调用和对应测试；不提交，继续任务 2。

---

### 任务 2：实现并发、有界停止 helper

**文件：**
- 修改：`ai-workspace-backend/cmd/server/main.go:1-30,166-179`
- 创建：`ai-workspace-backend/cmd/server/main_test.go`

- [ ] **步骤 1：编写失败测试，定义停止 helper 契约**

创建 `cmd/server/main_test.go`：

```go
package main

import (
	"context"
	"errors"
	"sync/atomic"
	"testing"
	"time"
)

type fakeOperationConsumerStopper struct {
	started chan struct{}
	release chan struct{}
	calls   atomic.Int32
}

func (f *fakeOperationConsumerStopper) Stop() {
	f.calls.Add(1)
	if f.started != nil {
		close(f.started)
	}
	if f.release != nil {
		<-f.release
	}
}

func TestStopOperationConsumersCancelsRootAndWaitsForAll(t *testing.T) {
	root, cancel := context.WithCancel(context.Background())
	first := &fakeOperationConsumerStopper{started: make(chan struct{}), release: make(chan struct{})}
	second := &fakeOperationConsumerStopper{started: make(chan struct{}), release: make(chan struct{})}
	done := make(chan error, 1)

	go func() {
		done <- stopOperationConsumers(context.Background(), cancel, first, second)
	}()
	select {
	case <-root.Done():
	case <-time.After(time.Second):
		t.Fatal("shared operation context was not cancelled")
	}
	select {
	case <-first.started:
	case <-time.After(time.Second):
		t.Fatal("first consumer Stop was not called")
	}
	select {
	case <-second.started:
	case <-time.After(time.Second):
		t.Fatal("second consumer Stop was not called concurrently")
	}
	close(first.release)
	close(second.release)
	if err := <-done; err != nil {
		t.Fatalf("stop consumers: %v", err)
	}
	if first.calls.Load() != 1 || second.calls.Load() != 1 {
		t.Fatalf("stop calls first=%d second=%d", first.calls.Load(), second.calls.Load())
	}
}

func TestStopOperationConsumersReturnsDeadlineWhenConsumerBlocks(t *testing.T) {
	consumer := &fakeOperationConsumerStopper{release: make(chan struct{})}
	ctx, cancelDeadline := context.WithTimeout(context.Background(), 20*time.Millisecond)
	defer cancelDeadline()

	err := stopOperationConsumers(ctx, func() {}, consumer)
	if !errors.Is(err, context.DeadlineExceeded) {
		t.Fatalf("error=%v, want deadline exceeded", err)
	}
	close(consumer.release)
}
```

- [ ] **步骤 2：运行测试，确认红灯**

运行：

```powershell
go -C ai-workspace-backend test ./cmd/server -run TestStopOperationConsumers -count=1 -v
```

预期：编译失败，提示 `undefined: stopOperationConsumers`。

- [ ] **步骤 3：实现最小停止 helper**

在 `cmd/server/main.go` 导入 `sync`，并在 `main()` 前增加：

```go
type operationConsumerStopper interface {
	Stop()
}

func stopOperationConsumers(
	ctx context.Context,
	cancel context.CancelFunc,
	consumers ...operationConsumerStopper,
) error {
	cancel()
	var waitGroup sync.WaitGroup
	waitGroup.Add(len(consumers))
	for _, consumer := range consumers {
		go func() {
			defer waitGroup.Done()
			consumer.Stop()
		}()
	}
	done := make(chan struct{})
	go func() {
		waitGroup.Wait()
		close(done)
	}()
	select {
	case <-done:
		return nil
	case <-ctx.Done():
		return ctx.Err()
	}
}
```

该 helper 必须先同步调用 `cancel()`，再启动并发 Stop；deadline 只约束等待，不修改 operation 状态。

- [ ] **步骤 4：运行停止 helper 测试，确认绿灯和无泄漏等待**

运行：

```powershell
go -C ai-workspace-backend test ./cmd/server -run TestStopOperationConsumers -count=1 -v
```

预期：两个测试均 `PASS`；超时测试在返回后释放 fake，避免测试 goroutine 永久残留。

- [ ] **步骤 5：格式化并检查任务 2 diff**

运行：

```powershell
gofmt -w ai-workspace-backend/cmd/server/main.go ai-workspace-backend/cmd/server/main_test.go
git diff --check
git diff -- ai-workspace-backend/cmd/server/main.go ai-workspace-backend/cmd/server/main_test.go
```

预期：只新增停止接口/helper和测试，尚未改变生产启动调用；不提交，继续任务 3。

---

### 任务 3：接入生产启动和联合生命周期

**文件：**
- 修改：`ai-workspace-backend/cmd/server/main.go:118-124,166-179`
- 测试：`ai-workspace-backend/internal/service/workflow_async_operation_consumer_test.go`

- [ ] **步骤 1：先用失败测试定义双 consumer 启动装配**

在 `cmd/server/main_test.go` 增加：

```go
type fakeOperationConsumerStarter struct {
	contexts []context.Context
}

func (f *fakeOperationConsumerStarter) Start(ctx context.Context) {
	f.contexts = append(f.contexts, ctx)
}

func TestStartOperationConsumersUsesSharedContext(t *testing.T) {
	first := &fakeOperationConsumerStarter{}
	second := &fakeOperationConsumerStarter{}
	ctx := context.WithValue(context.Background(), struct{}{}, "shared")

	startOperationConsumers(ctx, first, second)

	if len(first.contexts) != 1 || first.contexts[0] != ctx {
		t.Fatal("first consumer did not receive the shared context")
	}
	if len(second.contexts) != 1 || second.contexts[0] != ctx {
		t.Fatal("second consumer did not receive the shared context")
	}
}
```

- [ ] **步骤 2：运行启动测试，确认红灯**

运行：

```powershell
go -C ai-workspace-backend test ./cmd/server -run TestStartOperationConsumersUsesSharedContext -count=1 -v
```

预期：编译失败，提示 `undefined: startOperationConsumers`。

- [ ] **步骤 3：实现最小启动 helper**

在 `cmd/server/main.go` 的停止 helper 之前增加：

```go
type operationConsumerStarter interface {
	Start(context.Context)
}

func startOperationConsumers(ctx context.Context, consumers ...operationConsumerStarter) {
	for _, consumer := range consumers {
		consumer.Start(ctx)
	}
}
```

运行：

```powershell
go -C ai-workspace-backend test ./cmd/server -run TestStartOperationConsumersUsesSharedContext -count=1 -v
```

预期：`PASS`。

- [ ] **步骤 4：编写双 consumer 类型隔离与共享关闭测试**

在 `workflow_async_operation_consumer_test.go` 增加 import `strconv`，并增加测试。该测试复用同包现有 `newTestDB`、`fakeAI`、`fakeStore`、`mustCreateKB`、`mustCreateDoc` 和 `createWorkflowConsumerRun`：

```go
func TestKBAndWorkflowConsumersShareLifecycleWithoutClaimingEachOthersOperations(t *testing.T) {
	db := newTestDB(t)
	sqlDB, err := db.DB()
	if err != nil {
		t.Fatal(err)
	}
	// The keeper connection retains the shared in-memory database. Leave one
	// operational connection so SQLite serializes the two consumers' writes.
	sqlDB.SetMaxOpenConns(2)
	kbAI := &fakeAI{}
	kbService := NewKBService(db, kbAI, &fakeStore{})
	kb := mustCreateKB(t, kbService, userA)
	document := mustCreateDoc(t, kbService, kb.ID, model.DocStatusPending)
	payload, err := json.Marshal(map[string]any{
		"document_id":    strconv.FormatInt(document.ID, 10),
		"kb_id":          strconv.FormatInt(kb.ID, 10),
		"file_path":      document.FilePath,
		"file_name":      document.FileName,
		"target_version": document.DesiredVersion,
	})
	if err != nil {
		t.Fatal(err)
	}
	kbOperation, err := repository.NewAsyncOperationRepository(db).CreateOrGet(context.Background(), &model.AsyncOperation{
		AggregateType: "KB_DOCUMENT", AggregateID: document.ID,
		OperationType: model.KBOperationDocumentBuild,
		IdempotencyKey: "joint-lifecycle-kb-build", Payload: string(payload),
		MaxAttempts: 1, NextRunAt: time.Now().Add(-time.Minute),
	})
	if err != nil {
		t.Fatal(err)
	}
	workflowRun, workflowOperation := createWorkflowConsumerRun(t, db)
	workflowRuntime := &fakeWorkflowRuntime{responses: []json.RawMessage{
		json.RawMessage(`{"status":"SUCCEEDED","checkpoint":{},"steps":[],"output":{}}`),
	}}
	kbConsumer := NewKBAsyncOperationConsumer(db, kbService)
	workflowConsumer := NewWorkflowAsyncOperationConsumer(db, workflowRuntime)
	root, cancel := context.WithCancel(context.Background())
	kbConsumer.Start(root)
	workflowConsumer.Start(root)

	deadline := time.Now().Add(2 * time.Second)
	for time.Now().Before(deadline) {
		var storedKBOperation, storedWorkflowOperation model.AsyncOperation
		kbErr := db.First(&storedKBOperation, kbOperation.ID).Error
		workflowErr := db.First(&storedWorkflowOperation, workflowOperation.ID).Error
		if kbErr == nil && workflowErr == nil &&
			storedKBOperation.Status == model.AsyncOperationStatusSucceeded &&
			storedWorkflowOperation.Status == model.AsyncOperationStatusSucceeded {
			break
		}
		time.Sleep(10 * time.Millisecond)
	}
	cancel()
	stopped := make(chan struct{})
	go func() {
		var waitGroup sync.WaitGroup
		waitGroup.Add(2)
		go func() { defer waitGroup.Done(); kbConsumer.Stop() }()
		go func() { defer waitGroup.Done(); workflowConsumer.Stop() }()
		waitGroup.Wait()
		close(stopped)
	}()
	select {
	case <-stopped:
	case <-time.After(time.Second):
		t.Fatal("both consumers must stop after shared context cancellation")
	}

	if kbAI.callCount() != 1 {
		t.Fatalf("KB Runtime calls=%d", kbAI.callCount())
	}
	if workflowRuntime.requestCount() != 1 {
		t.Fatalf("Workflow Runtime calls=%d", workflowRuntime.requestCount())
	}
	var storedRun model.WorkflowRun
	if err := db.First(&storedRun, workflowRun.ID).Error; err != nil || storedRun.Status != model.WorkflowRunStatusSucceeded {
		t.Fatalf("workflow run=%+v err=%v", storedRun, err)
	}
}
```

再增加 Workflow worker 停止后的负向领取测试：

```go
func TestWorkflowConsumerDoesNotClaimAfterStop(t *testing.T) {
	db := newTestDB(t)
	runtime := &fakeWorkflowRuntime{}
	consumer := NewWorkflowAsyncOperationConsumer(db, runtime)
	root, cancel := context.WithCancel(context.Background())
	consumer.Start(root)
	cancel()
	consumer.Stop()

	_, operation := createWorkflowConsumerRun(t, db)
	time.Sleep(workflowOperationPollInterval + 100*time.Millisecond)

	if runtime.requestCount() != 0 {
		t.Fatalf("Runtime calls after Stop=%d", runtime.requestCount())
	}
	var stored model.AsyncOperation
	if err := db.First(&stored, operation.ID).Error; err != nil {
		t.Fatal(err)
	}
	if stored.Status != model.AsyncOperationStatusPending {
		t.Fatalf("operation status after Stop=%s", stored.Status)
	}
}
```

在联合测试的轮询结束后，如 operation 未成功，应在取消前读取最终状态并 `t.Fatalf`；实现时不得仅依赖 call count 掩盖错误状态。

- [ ] **步骤 5：运行联合生命周期测试**

运行：

```powershell
go -C ai-workspace-backend test ./internal/service -run 'TestKBAndWorkflowConsumersShareLifecycleWithoutClaimingEachOthersOperations|TestWorkflowConsumerDoesNotClaimAfterStop' -count=1 -v
```

预期：两个测试均 `PASS`。联合测试锁定已有 consumer 的类型隔离和共享 context 行为；停止测试必须跨过真实 poll interval，证明退出 worker 不再领取新 operation。

- [ ] **步骤 6：修改生产启动与关闭调用**

在 `cmd/server/main.go` 启动区更新注释并加入：

```go
operationCtx, stopOperations := context.WithCancel(context.Background())
startOperationConsumers(
	operationCtx,
	service.KBOperationConsumer,
	service.WorkflowOperationConsumer,
)
```

在 shutdown 区替换串行 KB Stop：

```go
if err := stopOperationConsumers(
	ctx,
	stopOperations,
	service.KBOperationConsumer,
	service.WorkflowOperationConsumer,
); err != nil {
	zap.L().Error("operation consumer 停止超时", zap.Error(err))
}
if err := srv.Shutdown(ctx); err != nil {
	zap.L().Error("HTTP 服务关闭异常", zap.Error(err))
}
```

同一个 10 秒 `ctx` 同时约束 consumer 等待和后续 HTTP shutdown；如果 consumer 用尽全部 deadline，`srv.Shutdown(ctx)` 会立即返回 deadline，符合“不能永久阻塞”的设计。不要创建第二个无界 context。

- [ ] **步骤 4：运行任务 9 focused 测试**

运行：

```powershell
go -C ai-workspace-backend test ./cmd/server -run TestStopOperationConsumers -count=1 -v
go -C ai-workspace-backend test ./internal/service -run 'TestInitWorkflowOperationConsumer|TestKBAndWorkflowConsumersShareLifecycle|TestWorkflowConsumerStop|TestKBAsyncOperationConsumerStop' -count=1 -v
go -C ai-workspace-backend test ./internal/repository -run 'Workflow|AsyncOperation' -count=1
```

预期：全部 `PASS`。如果 SQLite 并发测试出现锁错误，先确认是否为共享内存数据库连接模型；只允许调整测试同步或 fixture，不允许降低生产 worker 并发或绕过 repository 锁。

- [ ] **步骤 5：运行 service 与 server 包回归**

运行：

```powershell
go -C ai-workspace-backend test ./internal/service ./cmd/server -count=1
```

预期：两个包均通过，`cmd/server` 不发生 goroutine 永久等待。

- [ ] **步骤 6：检查任务 3 diff 边界**

运行：

```powershell
gofmt -w ai-workspace-backend/internal/service/deps.go ai-workspace-backend/internal/service/workflow_async_operation_consumer_test.go ai-workspace-backend/cmd/server/main.go ai-workspace-backend/cmd/server/main_test.go
git diff --check
git status --short
git diff --stat
```

预期业务代码仅修改 `deps.go` 和 `main.go`；测试仅修改 Workflow consumer 测试并新增 `main_test.go`；设计和计划文档保持未提交，等待最终统一摘要。

---

### 任务 4：独立审查与最终验证

**文件：**
- 复核任务 1—3 的所有变更。

- [ ] **步骤 1：请求独立代码审查**

审查范围明确为：

```text
P0-2 任务 9：Workflow consumer 生产装配、共享启动 context、先 cancel 后并发有界 Stop、联合生命周期测试。
```

要求重点检查：

- `service.Init()` 是否必然构造 Workflow consumer；
- KB 与 Workflow operation type 是否仍隔离；
- 是否存在 `WaitGroup.Add`/`Wait`、channel close、goroutine 泄漏或 nil consumer 风险；
- timeout 后是否会错误修改 operation 状态；
- shutdown deadline 是否被正确传播；
- 是否误入任务 10+ 范围。

- [ ] **步骤 2：处理审查反馈**

Critical 和 Important 必须先通过失败测试复现，再做最小修复；对不适用意见给出代码和测试依据。修复后重跑任务 3 focused 测试。

- [ ] **步骤 3：运行 Gateway 全量验证**

运行：

```powershell
$format = gofmt -l ai-workspace-backend/internal/service/deps.go ai-workspace-backend/internal/service/workflow_async_operation_consumer_test.go ai-workspace-backend/cmd/server/main.go ai-workspace-backend/cmd/server/main_test.go
if ($format) { $format; exit 1 }
go -C ai-workspace-backend vet ./...
go -C ai-workspace-backend test ./... -count=1
go -C ai-workspace-backend build ./...
git diff --check
git status --short
```

预期：格式检查无输出，其余命令 exit code 0；`git status` 只包含任务 9 的业务/测试文件，以及本轮已确认但尚未提交的规格和计划文档。

- [ ] **步骤 4：展示提交前摘要并请求授权**

摘要必须包含：

- Workflow consumer 已在生产启动；
- 双 consumer 共用 root context 但类型和执行器隔离；
- shutdown 先 cancel、并发 Stop、10 秒有界；
- 全量测试实际结果；
- 设计文档与实现计划是否一并纳入提交；
- 未 push。

建议提交信息：

```text
feat(workflow): 装配可靠运行消费者
```

只有用户明确授权后才执行 `git commit`，且不执行 `git push`。
