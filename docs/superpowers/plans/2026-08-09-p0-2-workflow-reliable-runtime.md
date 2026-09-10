# P0-2 Workflow 可靠运行实现计划


> 2026-09-10 核对：本计划的当前实现、已补齐事项和实际验证结果见 [文档待办执行记录](../../verification/2026-09-10-unfinished-tasks.md)。历史步骤的复选框保留原记录，不据此推断代码缺失或历史测试结果。

> **面向 AI 代理的工作者：** 必需子技能：使用 `superpowers:subagent-driven-development`（推荐）或 `superpowers:executing-plans` 逐任务实现此计划。步骤使用复选框（`- [ ]`）语法来跟踪进度。每个行为变更必须先运行红灯测试，再写生产代码。

**目标：** 将 Workflow 从同步、进程内整图执行改为基于 MySQL 事实、`AsyncOperation` 投递、checkpoint 恢复和可重放 SSE 的可靠串行运行。

**架构：** `workflow_run`、step、approval 和 event 保存业务事实，Workflow 专用 repository 负责所有带 generation/fence 的原子迁移；`AsyncOperation` 只负责 dispatch/resume/wake 的 lease 与 at-least-once 投递。FastAPI 每次执行到一个持久化边界后返回 checkpoint，Web 通过 REST 快照和持久化事件 SSE 跟踪运行。

**技术栈：** Go 1.25、Gin、GORM、MySQL migration、FastAPI、Pydantic v2、Python `unittest`、Vue 3.5、TypeScript 5.7、Vitest 4、原生 `fetch` SSE、OpenAPI 3。

**设计规格：** `docs/superpowers/specs/2026-08-09-p0-2-workflow-reliable-runtime-design.md`

**工作区约束：** 当前位于 `main`。开始实现前再次运行 `git status --short`；保护用户已有修改。未经用户明确要求不执行 `git commit` 或 `git push`。下列“Commit”步骤是实施检查点：执行者必须先展示将提交的变更摘要并取得当次提交授权；未获授权时只记录检查点，不提交。

---

## 文件结构

### 新建

- `ai-workspace-backend/migrations/000014_workflow_reliable_run.up.sql`：升级 Workflow run/step/approval，创建持久化事件表并迁移旧状态。
- `ai-workspace-backend/migrations/000014_workflow_reliable_run.down.sql`：可逆回退状态名和新增列；保留不可无损下迁的数据。
- `ai-workspace-backend/internal/repository/workflow_reliable_run.go`：Workflow 可靠运行的 create-or-get、条件迁移、checkpoint、cancel、approval 和 event 事务。
- `ai-workspace-backend/internal/repository/workflow_reliable_run_test.go`：可靠运行 repository 的并发与原子性测试。
- `ai-workspace-backend/internal/service/workflow_async_operation_consumer.go`：Workflow 专用 operation consumer、heartbeat、Runtime 调用与结果分类。
- `ai-workspace-backend/internal/service/workflow_async_operation_consumer_test.go`：dispatch/checkpoint/wait/fence/UNKNOWN/shutdown 测试。
- `ai-workspace-backend/internal/handler/workflow_test.go`：启动幂等、取消、审批和 SSE HTTP 契约测试。
- `ai-workspace-web/src/api/__tests__/workflow.spec.ts`：异步启动 header、Workflow SSE 和事件游标契约测试。

### 修改：Gateway

- `ai-workspace-backend/internal/model/workflow.go`：规范状态、可靠 run/step/event/approval 字段。
- `ai-workspace-backend/internal/model/async_operation.go`：Workflow operation type 和 aggregate type 常量。
- `ai-workspace-backend/internal/migration/migration_test.go`：000014、`init.sql` 和历史状态迁移一致性。
- `ai-workspace-backend/internal/repository/private_resources.go`：拆除可靠路径对 `SaveRun` 的依赖，暴露专用 repository 接口。
- `ai-workspace-backend/internal/service/workflow.go`：异步启动、canonical hash、definition 快照、取消与审批编排。
- `ai-workspace-backend/internal/service/workflow_test.go`：启动、取消和审批语义。
- `ai-workspace-backend/internal/service/testutil_test.go`：迁移事件表，扩展可阻塞/可观测 Runtime fake。
- `ai-workspace-backend/internal/service/deps.go`：装配 Workflow consumer。
- `ai-workspace-backend/internal/handler/workflow.go`：必需 `Idempotency-Key`、202 DTO、SSE handler。
- `ai-workspace-backend/internal/router/register.go`：注册 Workflow event SSE，保留启动限流顺序。
- `ai-workspace-backend/internal/common/result.go`：若现有 helper 不支持 202，增加标准包装的 Accepted helper。
- `ai-workspace-backend/pkg/fastapi/client.go`：为 Workflow 提供不做无条件 transport retry 的 JSON 调用入口。
- `ai-workspace-backend/cmd/server/main.go`：启停 Workflow consumer。
- `ai-workspace/sql/init.sql`：同步全新安装 schema。

### 修改：AI Runtime

- `ai-service/app/models/workflow.py`：checkpoint 请求/响应、step、approval 和结构化错误 DTO。
- `ai-service/app/workflow/engine.py`：可靠串行执行入口、恢复、持久化边界和能力分类。
- `ai-service/app/workflow/service.py`：不吞异常，映射 Runtime 结构化结果。
- `ai-service/app/workflow/router.py`：返回新内部契约。
- `ai-service/tests/test_workflow_runtime.py`：重写 wait/approval 旧语义，覆盖 checkpoint 与副作用能力。

### 修改：Web 与契约

- `ai-workspace-web/src/api/sse.ts`：增加可复用 GET SSE event/id 解析器，不改变 Chat/RAG POST token 流。
- `ai-workspace-web/src/api/__tests__/sse.spec.ts`：GET、`id:`、event name、keepalive、abort 测试。
- `ai-workspace-web/src/api/workflow.ts`：状态联合类型、202 DTO、event 类型、幂等启动和 SSE 订阅。
- `ai-workspace-web/src/views/workflow/workspace.ts`：runId、sequence、终态、去重和 REST fallback 状态机。
- `ai-workspace-web/src/views/workflow/__tests__/workspace.spec.ts`：异步运行、乱序事件、终态和 `UNKNOWN` 行为。
- `ai-workspace-web/src/views/workflow/index.vue`：启动后订阅事件、刷新快照、卸载取消连接。
- `openapi/ai-workspace.v1.yaml`：完整登记 Workflow run、step、approval、SSE 和状态 schema。

### 明确不修改

- Chat/RAG/Agent 的现有 SSE token 帧结构。
- KB operation type、consumer、版本 fencing 和 migration 000011—000013。
- Agent action ledger、独立 Webhook 投递和 Scheduler。
- `.env`、证书、CI/CD 配置。

---

## 任务 1：建立 Workflow 可靠运行 schema 与状态词汇

**文件：**
- 创建：`ai-workspace-backend/migrations/000014_workflow_reliable_run.up.sql`
- 创建：`ai-workspace-backend/migrations/000014_workflow_reliable_run.down.sql`
- 修改：`ai-workspace-backend/internal/model/workflow.go`
- 修改：`ai-workspace-backend/internal/model/async_operation.go`
- 修改：`ai-workspace-backend/internal/migration/migration_test.go`
- 修改：`ai-workspace/sql/init.sql`

- [ ] **步骤 1：编写 migration/model 红灯测试**

在 `internal/migration/migration_test.go` 添加 `TestWorkflowReliableRunMigrationAndInitSQLStayAligned`。测试读取 000014 up/down 与 `init.sql`，逐项断言：

```go
requiredUp := []string{
    "ADD COLUMN `idempotency_key`",
    "ADD COLUMN `request_hash`",
    "ADD COLUMN `definition_snapshot`",
    "ADD COLUMN `definition_hash`",
    "ADD COLUMN `generation`",
    "ADD COLUMN `checkpoint`",
    "ADD COLUMN `dispatch_status`",
    "ADD COLUMN `error_code`",
    "ADD COLUMN `wake_at`",
    "CREATE TABLE `workflow_run_event`",
    "UNIQUE KEY `uk_workflow_run_idempotency` (`user_id`,`workflow_id`,`idempotency_key`,`deleted`)",
    "UNIQUE KEY `uk_workflow_run_event_sequence` (`run_id`,`sequence`)",
    "UNIQUE KEY `uk_workflow_run_step_attempt` (`run_id`,`node_id`,`attempt`,`deleted`)",
    "UNIQUE KEY `uk_workflow_approval_node` (`run_id`,`node_id`,`deleted`)",
    "SET `status` = 'SUCCEEDED'",
    "SET `status` = 'CANCELLED'",
    "SET `status` = 'UNKNOWN'",
    "`error_code` = 'LEGACY_STATE_UNKNOWN'",
}
```

同时断言 `init.sql` 中四张表包含相同列和索引，down migration 不包含 `DROP TABLE workflow_run_event`，避免静默丢失事件。

- [ ] **步骤 2：运行测试确认红灯**

```bash
cd ai-workspace-backend
go test ./internal/migration -run TestWorkflowReliableRunMigrationAndInitSQLStayAligned -v
```

预期：`FAIL`，报错 000014 文件不存在。

- [ ] **步骤 3：实现 model 常量和字段**

在 `internal/model/workflow.go` 定义：

```go
const (
    WorkflowRunStatusPending          = "PENDING"
    WorkflowRunStatusDispatching      = "DISPATCHING"
    WorkflowRunStatusRunning          = "RUNNING"
    WorkflowRunStatusWaiting          = "WAITING"
    WorkflowRunStatusApprovalRequired = "APPROVAL_REQUIRED"
    WorkflowRunStatusSucceeded        = "SUCCEEDED"
    WorkflowRunStatusFailed           = "FAILED"
    WorkflowRunStatusUnknown          = "UNKNOWN"
    WorkflowRunStatusCancelled        = "CANCELLED"

    WorkflowApprovalStatusPending     = "PENDING"
    WorkflowApprovalStatusApproved    = "APPROVED"
    WorkflowApprovalStatusRejected    = "REJECTED"
    WorkflowApprovalStatusInvalidated = "INVALIDATED"
)
```

给 `WorkflowRun` 添加规格字段，JSON 列用 `string` 保存 canonical JSON；给 `WorkflowRunStep` 添加 `Attempt/InputHash/ActionKey/Capability/SideEffectStatus/OperationID/FencingToken`；新增：

```go
type WorkflowRunEvent struct {
    BaseModel
    RunID     int64  `gorm:"column:run_id;not null;index" json:"runId"`
    Sequence  int64  `gorm:"column:sequence;not null" json:"sequence"`
    EventType string `gorm:"column:event_type;size:64;not null" json:"type"`
    Payload   string `gorm:"column:payload;type:json;not null" json:"payload"`
}

func (WorkflowRunEvent) TableName() string { return "workflow_run_event" }
```

在 `internal/model/async_operation.go` 添加：

```go
const (
    AsyncAggregateWorkflowRun    = "WORKFLOW_RUN"
    WorkflowOperationRunDispatch = "WORKFLOW_RUN_DISPATCH"
    WorkflowOperationRunResume   = "WORKFLOW_RUN_RESUME"
    WorkflowOperationRunWake     = "WORKFLOW_RUN_WAKE"
)
```

- [ ] **步骤 4：实现 000014 migration 与 init.sql**

Up migration 必须按以下顺序：先添加 nullable/有默认值列，迁移 `SUCCESS/CANCELED`，把历史 `PENDING/RUNNING/WAITING/APPROVAL_REQUIRED` 更新为 `UNKNOWN` 并设置 `LEGACY_STATE_UNKNOWN`，为历史行回填确定性 `legacy:{id}` key 和 request hash，然后建立唯一索引与事件表。step/approval 在建唯一索引前先按最小 `id` 保留有效行，重复历史行使用 milli soft-delete 标记而不是物理删除。

Down migration把 `SUCCEEDED/CANCELLED` 映射回 `SUCCESS/CANCELED`，`UNKNOWN` 映射为 `FAILED` 并保留 `error_msg`；删除可逆新增列和索引，但只移除 `workflow_run_event` 的外键/索引并将表重命名为 `workflow_run_event_p0_2_archive`，不丢数据。

同步 `ai-workspace/sql/init.sql` 为新安装最终 schema。

- [ ] **步骤 5：运行 migration 测试和格式检查**

```bash
go test ./internal/migration -run 'TestWorkflowReliableRunMigrationAndInitSQLStayAligned|TestMigration' -v
gofmt -w internal/model/workflow.go internal/model/async_operation.go
gofmt -l internal/model/workflow.go internal/model/async_operation.go
git diff --check
```

预期：测试 `PASS`；`gofmt -l` 无输出；`git diff --check` exit 0。

- [ ] **步骤 6：Commit 检查点**

展示 migration/model/init.sql 变更摘要；获得授权后：

```bash
git add ai-workspace-backend/internal/model/workflow.go ai-workspace-backend/internal/model/async_operation.go ai-workspace-backend/internal/migration/migration_test.go ai-workspace-backend/migrations/000014_workflow_reliable_run.up.sql ai-workspace-backend/migrations/000014_workflow_reliable_run.down.sql ai-workspace/sql/init.sql
git commit -m "feat(workflow): 建立可靠运行事实模型"
```

---

## 任务 2：实现幂等启动和事件序列 repository

**文件：**
- 创建：`ai-workspace-backend/internal/repository/workflow_reliable_run.go`
- 创建：`ai-workspace-backend/internal/repository/workflow_reliable_run_test.go`
- 修改：`ai-workspace-backend/internal/repository/private_resources.go`

- [ ] **步骤 1：编写 create-or-get 与 event 红灯测试**

使用现有 repository SQLite fixture 创建 owned Workflow，定义输入：

```go
request := repository.CreateWorkflowRunRequest{
    WorkflowID:         workflow.ID,
    UserID:             userID,
    IdempotencyKey:     "run-key-1",
    RequestHash:        "sha256:request",
    DefinitionHash:     "sha256:definition",
    DefinitionSnapshot: `{"nodes":[]}`,
    Input:              `{"prompt":"hello"}`,
}
```

新增测试：

```go
func TestWorkflowRepositoryCreatesRunAndDispatchAtomically(t *testing.T)
func TestWorkflowRepositoryReturnsExistingRunForSameIdempotencyRequest(t *testing.T)
func TestWorkflowRepositoryRejectsSameKeyWithDifferentRequestHash(t *testing.T)
func TestWorkflowRepositoryAppendsStrictlyIncreasingEvents(t *testing.T)
```

断言首次创建一条 `PENDING` run、`generation=1`、一条 key 为 `workflow-run:{id}:g1` 的 dispatch operation 和一条 sequence=1 的 `RUN_CREATED` event；重复相同请求返回相同 run 且各表 count 不变；不同 hash 返回 `common.CodeConflict`。

- [ ] **步骤 2：运行测试确认红灯**

```bash
cd ai-workspace-backend
go test ./internal/repository -run 'TestWorkflowRepository(CreatesRunAndDispatchAtomically|ReturnsExistingRunForSameIdempotencyRequest|RejectsSameKeyWithDifferentRequestHash|AppendsStrictlyIncreasingEvents)' -v
```

预期：编译失败，`CreateWorkflowRunRequest` 和专用 repository API 尚不存在。

- [ ] **步骤 3：定义专用接口和 DTO**

在新文件定义：

```go
type CreateWorkflowRunRequest struct {
    WorkflowID         int64
    UserID             int64
    IdempotencyKey     string
    RequestHash        string
    DefinitionHash     string
    DefinitionSnapshot string
    Input              string
}

type WorkflowEventPage struct {
    Records []model.WorkflowRunEvent
    Cursor  int64
}

type ReliableWorkflowRepository interface {
    CreateOrGetRun(ctx context.Context, req CreateWorkflowRunRequest) (*model.WorkflowRun, bool, error)
    FindRunOwned(ctx context.Context, runID, userID int64) (*model.WorkflowRun, error)
    ListRunSteps(ctx context.Context, runID, userID int64) ([]model.WorkflowRunStep, error)
    ListEventsAfter(ctx context.Context, runID, userID, cursor int64, limit int) (*WorkflowEventPage, error)
}
```

`WorkflowService` 后续只依赖该接口完成可靠路径；保留 CRUD 所需的旧 `WorkflowRepository` 方法，但不得在新运行路径调用 `SaveRun`。

- [ ] **步骤 4：实现 create-or-get transaction**

事务中锁定 owned Workflow、创建 run、flush ID、使用 `repository.CreateOrGetAsyncOperation(tx)` 创建初始 operation，再调用私有 helper：

```go
func appendWorkflowRunEvent(tx *gorm.DB, runID int64, eventType string, payload any) (*model.WorkflowRunEvent, error)
```

helper 先 `SELECT COALESCE(MAX(sequence),0) ... FOR UPDATE`，再插入 `sequence+1`；唯一键冲突必须重试整个 transaction，而不是丢事件。重复 key 查询现有 run 后比较 `request_hash`、`workflow_id` 和 `user_id`。

- [ ] **步骤 5：运行 repository 绿灯和 race 变体**

```bash
go test ./internal/repository -run 'TestWorkflowRepository(CreatesRunAndDispatchAtomically|ReturnsExistingRunForSameIdempotencyRequest|RejectsSameKeyWithDifferentRequestHash|AppendsStrictlyIncreasingEvents)' -count=1 -v
```

预期：全部 `PASS`；相同 key 的并发子测试最终只有一条 run/operation/event。

- [ ] **步骤 6：Commit 检查点**

```bash
git add ai-workspace-backend/internal/repository/private_resources.go ai-workspace-backend/internal/repository/workflow_reliable_run.go ai-workspace-backend/internal/repository/workflow_reliable_run_test.go
git commit -m "feat(workflow): 原子创建幂等运行"
```

---

## 任务 3：实现 generation/fence 条件 checkpoint 事务

**文件：**
- 修改：`ai-workspace-backend/internal/repository/workflow_reliable_run.go`
- 修改：`ai-workspace-backend/internal/repository/workflow_reliable_run_test.go`

- [ ] **步骤 1：编写领取开始与陈旧提交红灯测试**

新增：

```go
func TestWorkflowRepositoryStartsClaimedOperationWithGenerationFence(t *testing.T)
func TestWorkflowRepositoryRejectsCheckpointAfterLeaseOwnershipChanges(t *testing.T)
func TestWorkflowRepositoryCommitsCheckpointAndResumeAtomically(t *testing.T)
func TestWorkflowRepositoryCommitsTerminalResultAtomically(t *testing.T)
```

构造已由 `AsyncOperationRepository.ClaimDueByTypes` 领取的 operation，调用：

```go
start, err := repo.StartClaimedOperation(ctx, WorkflowOperationLease{
    OperationID: op.ID,
    Owner: op.LeaseOwner,
    FenceToken: op.FenceToken,
    Generation: 1,
})
```

断言初始 operation 依次产生 `RUN_DISPATCHING`、`RUN_STARTED`，run 进入 `RUNNING`。接着让第二 owner 接管过期 lease，以旧 owner/fence 调 `CommitRuntimeResult`，断言 conflict 且 run/checkpoint/step/event 均不变。

- [ ] **步骤 2：运行红灯**

```bash
go test ./internal/repository -run 'TestWorkflowRepository(StartsClaimedOperationWithGenerationFence|RejectsCheckpointAfterLeaseOwnershipChanges|CommitsCheckpointAndResumeAtomically|CommitsTerminalResultAtomically)' -v
```

预期：编译失败，事务 DTO/API 尚不存在。

- [ ] **步骤 3：定义条件事务接口**

```go
type WorkflowOperationLease struct {
    OperationID int64
    Owner       string
    FenceToken  int64
    Generation  int64
}

type WorkflowStepCommit struct {
    NodeID          string
    NodeType        string
    Attempt         int
    Input           string
    InputHash       string
    Output          string
    ActionKey       string
    Capability      string
    SideEffectStatus string
    Status          string
    ErrorMsg        string
}

type WorkflowRuntimeCommit struct {
    Lease         WorkflowOperationLease
    RuntimeStatus string
    Checkpoint    string
    CurrentNodeID string
    Output        string
    ErrorCode     string
    ErrorMsg      string
    WakeAt        *time.Time
    Steps         []WorkflowStepCommit
    Approval      *WorkflowApprovalCommit
}
```

扩展接口：

```go
StartClaimedOperation(ctx context.Context, lease WorkflowOperationLease) (*model.WorkflowRun, error)
CommitRuntimeResult(ctx context.Context, commit WorkflowRuntimeCommit) (*model.WorkflowRun, error)
```

- [ ] **步骤 4：实现原子提交**

事务内按以下条件锁定 operation：

```sql
status = 'RUNNING'
AND lease_owner = ?
AND fence_token = ?
AND lease_until > NOW()
```

再锁定 run 并校验 `run.generation == commit.Lease.Generation` 和允许的源状态。按 `(run_id,node_id,attempt,deleted=0)` create-or-update step；写 event；完成当前 operation。`CHECKPOINTED` 时 `generation+1`、创建 `WORKFLOW_RUN_RESUME`、run=`DISPATCHING`；`SUCCEEDED/FAILED/UNKNOWN` 时设置终态和 `finished_at`。所有写入必须使用同一个 `tx`。

- [ ] **步骤 5：运行绿灯**

```bash
go test ./internal/repository -run 'TestWorkflowRepository(StartsClaimedOperationWithGenerationFence|RejectsCheckpointAfterLeaseOwnershipChanges|CommitsCheckpointAndResumeAtomically|CommitsTerminalResultAtomically)' -count=1 -v
```

预期：全部 `PASS`。

- [ ] **步骤 6：Commit 检查点**

```bash
git add ai-workspace-backend/internal/repository/workflow_reliable_run.go ai-workspace-backend/internal/repository/workflow_reliable_run_test.go
git commit -m "feat(workflow): 原子提交运行检查点"
```

---

## 任务 4：实现 wait、取消与审批条件迁移

**文件：**
- 修改：`ai-workspace-backend/internal/repository/workflow_reliable_run.go`
- 修改：`ai-workspace-backend/internal/repository/workflow_reliable_run_test.go`
- 修改：`ai-workspace-backend/internal/repository/private_resources.go`

- [ ] **步骤 1：编写 wait/cancel/approval 红灯测试**

新增：

```go
func TestWorkflowRepositoryCommitsWaitWithDueWakeOperation(t *testing.T)
func TestWorkflowRepositoryCancelsRunAndInvalidatesOldGeneration(t *testing.T)
func TestWorkflowRepositoryCancelCannotOverwriteTerminalRun(t *testing.T)
func TestWorkflowRepositoryApprovesOnceAndCreatesResume(t *testing.T)
func TestWorkflowRepositoryRejectsApprovalAndFailsRun(t *testing.T)
```

wait 测试断言 `WORKFLOW_RUN_WAKE.NextRunAt == wakeAt`、run 保持 `WAITING`、下一 generation 已固化。取消测试让 Runtime 完成和 cancel 并发，断言只有一个合法终态且旧 generation 不能再提交。批准测试断言 `APPROVED + DISPATCHING + WORKFLOW_RUN_RESUME` 同事务；拒绝断言 `REJECTED + FAILED/APPROVAL_REJECTED`。

- [ ] **步骤 2：运行红灯**

```bash
go test ./internal/repository -run 'TestWorkflowRepository(CommitsWaitWithDueWakeOperation|CancelsRunAndInvalidatesOldGeneration|CancelCannotOverwriteTerminalRun|ApprovesOnceAndCreatesResume|RejectsApprovalAndFailsRun)' -v
```

预期：编译失败，`CancelRun` 和 `DecideApproval` 的可靠事务接口不存在。

- [ ] **步骤 3：定义并实现接口**

```go
CancelRun(ctx context.Context, runID, userID int64) (*model.WorkflowRun, error)
DecideApproval(ctx context.Context, approvalID, approverID int64, approved bool, comment string) (*model.WorkflowRun, error)
```

`CancelRun` 锁定 owned run，仅允许五种非终态；已 `CANCELLED` 幂等返回，其他终态返回 `common.CodeConflict`；`generation+1`、取消 `PENDING` Workflow operations、approval=`INVALIDATED`、写 `RUN_CANCELLED`。

`DecideApproval` 锁定 approval 与 run；approval 必须 `PENDING`，run 必须 `APPROVAL_REQUIRED`。批准时把审批结果写入 checkpoint `resume_input`，创建下一 generation resume；拒绝写两个事件并终结 run。删除旧 `DecideApproval` 中“批准直接 SUCCESS”的逻辑。

- [ ] **步骤 4：运行绿灯**

```bash
go test ./internal/repository -run 'TestWorkflowRepository(CommitsWaitWithDueWakeOperation|CancelsRunAndInvalidatesOldGeneration|CancelCannotOverwriteTerminalRun|ApprovesOnceAndCreatesResume|RejectsApprovalAndFailsRun)' -count=1 -v
```

预期：全部 `PASS`。

- [ ] **步骤 5：Commit 检查点**

```bash
git add ai-workspace-backend/internal/repository/private_resources.go ai-workspace-backend/internal/repository/workflow_reliable_run.go ai-workspace-backend/internal/repository/workflow_reliable_run_test.go
git commit -m "feat(workflow): 收紧暂停取消与审批迁移"
```

---

## 任务 5：实现 Runtime checkpoint DTO 与可靠串行引擎

**文件：**
- 修改：`ai-service/app/models/workflow.py`
- 修改：`ai-service/app/workflow/engine.py`
- 修改：`ai-service/app/workflow/service.py`
- 修改：`ai-service/app/workflow/router.py`
- 修改：`ai-service/tests/test_workflow_runtime.py`

- [ ] **步骤 1：重写 wait/approval 红灯测试**

把旧 `test_wait_approval_memory_webhook_rag_and_agent_nodes_have_runtime_outputs` 拆分。新增：

```python
async def test_wait_returns_checkpoint_without_sleeping(self): ...
async def test_approval_stops_before_next_node(self): ...
async def test_resume_starts_from_checkpoint_next_node(self): ...
async def test_definition_hash_mismatch_is_rejected(self): ...
async def test_reliable_mode_rejects_parallel_and_loop(self): ...
```

wait 用 `patch("app.workflow.engine.asyncio.sleep")` 并断言 `assert_not_awaited()`；approval 的后继 LLM/HTTP mock 必须 `assert_not_awaited()`；resume 输入：

```python
checkpoint = {
    "next_node_id": "transform-2",
    "variables": {"input": "hello", "transform-1": "saved"},
    "completed_nodes": ["transform-1"],
    "resume_input": {},
}
```

断言只执行 `transform-2` 及后续节点。

- [ ] **步骤 2：运行红灯**

```bash
cd ai-service
uv run python -m unittest \
  tests.test_workflow_runtime.WorkflowRuntimeTest.test_wait_returns_checkpoint_without_sleeping \
  tests.test_workflow_runtime.WorkflowRuntimeTest.test_approval_stops_before_next_node \
  tests.test_workflow_runtime.WorkflowRuntimeTest.test_resume_starts_from_checkpoint_next_node \
  tests.test_workflow_runtime.WorkflowRuntimeTest.test_definition_hash_mismatch_is_rejected \
  tests.test_workflow_runtime.WorkflowRuntimeTest.test_reliable_mode_rejects_parallel_and_loop -v
```

预期：`FAIL`；现有 wait 调用 sleep、approval 继续运行，DTO 无 checkpoint。

- [ ] **步骤 3：定义 Pydantic DTO**

在 `app/models/workflow.py` 使用 `Field(default_factory=...)`，禁止可变默认值：

```python
class WorkflowCheckpoint(BaseModel):
    next_node_id: str | None = None
    variables: dict[str, Any] = Field(default_factory=dict)
    completed_nodes: list[str] = Field(default_factory=list)
    resume_input: dict[str, Any] = Field(default_factory=dict)

class WorkflowRunRequest(BaseModel):
    workflow_id: str
    run_id: str
    operation_id: str
    generation: int
    fencing_token: int
    definition_hash: str
    definition: dict[str, Any]
    inputs: dict[str, Any] = Field(default_factory=dict)
    checkpoint: WorkflowCheckpoint = Field(default_factory=WorkflowCheckpoint)
    model: str | None = None
    memory_context: list[MemoryReference] = Field(default_factory=list)
```

响应包含 `status/checkpoint/steps/output/error/wake_at/approval`；status 用 `Literal` 限制为规格六值。

- [ ] **步骤 4：实现可靠执行入口**

新增：

```python
async def run_reliable_definition(req: WorkflowRunRequest) -> WorkflowRunResponse:
    validate_definition_hash(req.definition, req.definition_hash)
    validate_reliable_control_flow(req.definition)
    # 从 checkpoint.next_node_id 和 variables 恢复；执行到一个持久化边界后返回。
```

保留 `_run_node` 作为单节点执行器，但主循环在 wait/approval 前返回；外部写节点完成后返回 `CHECKPOINTED`。节点 step 记录 `node_id/node_type/attempt/input_hash/action_key/capability/side_effect_status/status/output/error`。

- [ ] **步骤 5：运行 checkpoint 绿灯**

重复步骤 2 命令。预期 5 个测试 `PASS`。

- [ ] **步骤 6：编写副作用能力红灯测试**

新增：

```python
async def test_idempotent_write_reuses_stable_action_key(self): ...
async def test_non_idempotent_timeout_returns_unknown(self): ...
async def test_get_http_node_is_read_only(self): ...
```

对声明 `idempotent: true` 的 HTTP 写断言请求头：

```python
{"Idempotency-Key": "workflow:123:http-1:a1"}
```

普通 POST 超时断言 response `status == "UNKNOWN"` 且 step `side_effect_status == "UNKNOWN"`。

- [ ] **步骤 7：实现 capability 分类与结构化错误**

新增纯函数：

```python
def node_capability(node: dict[str, Any]) -> Literal["PURE", "READ_ONLY", "IDEMPOTENT_WRITE", "NON_IDEMPOTENT_WRITE"]: ...
def action_key(run_id: str, node_id: str, attempt: int) -> str: ...
```

GET/HEAD 为 `READ_ONLY`；显式 `idempotent: true` 的 HTTP/Webhook 写为 `IDEMPOTENT_WRITE`；Agent/MCP 和其他写默认 `NON_IDEMPOTENT_WRITE`。捕获 `httpx.TimeoutException` 时仅非幂等写返回 `UNKNOWN`，不能再由 service 吞成普通 failed。

- [ ] **步骤 8：运行 Runtime 全量测试**

```bash
uv run python -m unittest tests.test_workflow_runtime -v
uv run python -m unittest discover -s tests
```

预期：全部 `OK`；原旧语义测试已按真实暂停行为更新。

- [ ] **步骤 9：Commit 检查点**

```bash
git add ai-service/app/models/workflow.py ai-service/app/workflow/engine.py ai-service/app/workflow/service.py ai-service/app/workflow/router.py ai-service/tests/test_workflow_runtime.py
git commit -m "feat(workflow): 支持运行时检查点恢复"
```

---

## 任务 6：实现 Workflow operation consumer

**文件：**
- 创建：`ai-workspace-backend/internal/service/workflow_async_operation_consumer.go`
- 创建：`ai-workspace-backend/internal/service/workflow_async_operation_consumer_test.go`
- 修改：`ai-workspace-backend/internal/service/testutil_test.go`
- 修改：`ai-workspace-backend/pkg/fastapi/client.go`

- [ ] **步骤 1：编写 dispatch/checkpoint/wait 红灯测试**

参照 `KBAsyncOperationConsumer` fixture，新增：

```go
func TestWorkflowConsumerClaimsOnlyWorkflowOperations(t *testing.T)
func TestWorkflowConsumerDispatchesCheckpointAndCreatesResume(t *testing.T)
func TestWorkflowConsumerCommitsWaitAndDueWake(t *testing.T)
func TestWorkflowConsumerDiscardsResultAfterLeaseLoss(t *testing.T)
func TestWorkflowConsumerMarksUnknownNonIdempotentResult(t *testing.T)
```

fake Runtime 捕获 request body，返回：

```json
{"status":"CHECKPOINTED","checkpoint":{"next_node_id":"node-2","variables":{},"completed_nodes":["node-1"],"resume_input":{}},"steps":[],"output":{},"error":null}
```

断言 request 包含 run/operation/generation/fencing/definition hash；checkpoint 后旧 operation `SUCCEEDED`，新 resume 唯一且 generation+1。

- [ ] **步骤 2：运行红灯**

```bash
cd ai-workspace-backend
go test ./internal/service -run 'TestWorkflowConsumer' -v
```

预期：编译失败，consumer 尚不存在。

- [ ] **步骤 3：实现 consumer 骨架**

```go
var workflowOperationTypes = []string{
    model.WorkflowOperationRunDispatch,
    model.WorkflowOperationRunResume,
    model.WorkflowOperationRunWake,
}

type WorkflowAsyncOperationConsumer struct {
    operations repository.AsyncOperationRepository
    runs       repository.ReliableWorkflowRepository
    runtime    WorkflowRuntimeCaller
    owner      string
    workers    chan struct{}
    wg         sync.WaitGroup
}
```

实现 `Start/Stop/ProcessNext/process/heartbeat`，结构沿用 KB consumer，但并发 semaphore、owner 前缀、operation type 集合完全独立。

- [ ] **步骤 4：实现 Runtime 调用和结果映射**

定义 `WorkflowRuntimeCaller` 使用 `pkg/fastapi` 的 no-retry JSON 调用。consumer 调用 `StartClaimedOperation` 后构造内部 DTO；只在 repository 返回允许时提交。Runtime transport 错误时：当前边界无写 intent可 `Reschedule`；非幂等写 intent 已 `EXECUTING` 则提交 `UNKNOWN`；lease loss 取消 context 并直接返回。

- [ ] **步骤 5：运行 consumer 绿灯**

```bash
go test ./internal/service -run 'TestWorkflowConsumer' -count=1 -v
```

预期：全部 `PASS`。

- [ ] **步骤 6：添加 shutdown 红灯与实现**

新增 `TestWorkflowConsumerStopCancelsInflightRuntimeAndWaits`。fake Runtime 阻塞到 `ctx.Done()`，调用 `Stop()` 后断言 context 已取消、worker 退出、operation 未被旧 owner确认。实现 consumer 内部 root cancel 和 WaitGroup。

- [ ] **步骤 7：运行 service 回归**

```bash
go test ./internal/service -run 'TestWorkflowConsumer|TestWorkflowApproval' -v
go test ./pkg/fastapi -v
```

预期：全部 `PASS`。

- [ ] **步骤 8：Commit 检查点**

```bash
git add ai-workspace-backend/internal/service/workflow_async_operation_consumer.go ai-workspace-backend/internal/service/workflow_async_operation_consumer_test.go ai-workspace-backend/internal/service/testutil_test.go ai-workspace-backend/pkg/fastapi/client.go
git commit -m "feat(workflow): 接入可靠运行消费者"
```

---

## 任务 7：把 Gateway Workflow service 改为异步编排

**文件：**
- 修改：`ai-workspace-backend/internal/service/workflow.go`
- 修改：`ai-workspace-backend/internal/service/workflow_test.go`

- [ ] **步骤 1：编写异步启动红灯测试**

新增：

```go
func TestWorkflowServiceStartsIdempotentRunWithoutCallingRuntime(t *testing.T)
func TestWorkflowServiceReturnsExistingRunForRepeatedKey(t *testing.T)
func TestWorkflowServiceRejectsKeyReuseWithDifferentInput(t *testing.T)
func TestWorkflowServiceRejectsUnsupportedReliableControlFlow(t *testing.T)
```

期望 API：

```go
type StartWorkflowRunRequest struct {
    WorkflowID     int64
    UserID         int64
    IdempotencyKey string
    Input          string
    UseMemory      bool
    MemoryContext  []MemoryReference
}

func (s *WorkflowService) StartRun(ctx context.Context, req StartWorkflowRunRequest) (*model.WorkflowRun, error)
```

断言 `fakeAI` 未收到调用；definition snapshot 不因之后修改 Workflow 而变化。

- [ ] **步骤 2：运行红灯**

```bash
go test ./internal/service -run 'TestWorkflowService(Start|ReturnsExisting|RejectsKey|RejectsUnsupported)' -v
```

预期：编译失败，`StartRun` 尚不存在。

- [ ] **步骤 3：实现 canonical request/hash 与定义校验**

新增私有纯函数：

```go
func canonicalWorkflowRunInput(input string, useMemory bool) (string, error)
func workflowRequestHash(canonicalInput string) string
func workflowDefinitionHash(snapshot string) string
func validateReliableWorkflowDefinition(snapshot string) error
```

JSON canonicalization复用 `AsyncOperation` 的 `UseNumber` 语义，可将通用 canonical helper移入 repository 共享文件而不复制。definition validator 首期拒绝 `parallel`、`loop` 和内部包含它们的 retry child。

- [ ] **步骤 4：实现异步启动、取消和审批 service**

`StartRun` 获取 owned Workflow 后调用 repository `CreateOrGetRun`，不调用 Runtime。`CancelRun`、`Approve`、`Reject` 直接委托可靠 repository。删除旧 `Run`/`RetryRun` 的同步生产入口；显式 retry API 对 `UNKNOWN` 和终态不再复制运行，返回 `409`，用户主动新运行必须使用新 key。

- [ ] **步骤 5：更新现有 approval 测试并运行绿灯**

把批准后的断言改为：approval=`APPROVED`、run=`DISPATCHING`、存在唯一 resume operation；拒绝断言 run=`FAILED`。运行：

```bash
go test ./internal/service -run 'TestWorkflow' -count=1 -v
```

预期：全部 `PASS`。

- [ ] **步骤 6：Commit 检查点**

```bash
git add ai-workspace-backend/internal/service/workflow.go ai-workspace-backend/internal/service/workflow_test.go
git commit -m "feat(workflow): 异步受理幂等运行"
```

---

## 任务 8：实现 202 HTTP 契约与持久化事件 SSE

**文件：**
- 创建：`ai-workspace-backend/internal/handler/workflow_test.go`
- 修改：`ai-workspace-backend/internal/handler/workflow.go`
- 修改：`ai-workspace-backend/internal/router/register.go`
- 修改：`ai-workspace-backend/internal/common/result.go`

- [ ] **步骤 1：编写启动 handler 红灯测试**

用 Gin test router 和 fake service 覆盖：

```go
func TestRunWorkflowRequiresIdempotencyKey(t *testing.T)
func TestRunWorkflowReturnsAcceptedRunDescriptor(t *testing.T)
func TestRunWorkflowReturnsConflictForMismatchedKey(t *testing.T)
```

成功断言 HTTP 202 和标准包装内：

```json
{"runId":123,"status":"PENDING","statusUrl":"/api/workflow/run/123","eventsUrl":"/api/workflow/run/123/events"}
```

key 仅允许 1—128 个可打印非空字符；缺失、空白或超长返回 400。

- [ ] **步骤 2：运行启动红灯**

```bash
cd ai-workspace-backend
go test ./internal/handler -run 'TestRunWorkflow' -v
```

预期：`FAIL`；现有 handler 同步返回 200。

- [ ] **步骤 3：实现 Accepted helper 和启动 handler**

在 `common/result.go` 添加：

```go
func Accepted(c *gin.Context, data any) {
    c.JSON(http.StatusAccepted, Result[any]{Code: CodeOK, Message: "success", Data: data})
}
```

`RunWorkflow` 读取 `Idempotency-Key`、认证 user、body，调用 `StartRun` 并返回 descriptor。不要把 key 写日志。

- [ ] **步骤 4：编写 SSE 红灯测试**

新增：

```go
func TestWorkflowEventsRejectsForeignRun(t *testing.T)
func TestWorkflowEventsReplaysAfterLastEventID(t *testing.T)
func TestWorkflowEventsStopsAfterTerminalEvent(t *testing.T)
func TestWorkflowEventsStopsWhenClientDisconnects(t *testing.T)
```

用 repository fake 分页返回 sequence 2、3，request header `Last-Event-ID: 1`；断言帧包含 `id: 2`、`event: workflow` 和 JSON data，且 terminal 后 handler 退出。

- [ ] **步骤 5：实现 SSE handler 和路由**

新增 `WorkflowRunEvents`：每批最多 100 条；追平后使用可取消 ticker 短轮询；15 秒 keepalive comment；看到终态事件且已追平后结束。注册：

```go
g.GET("/run/:id/events", handler.WorkflowRunEvents)
```

保留 `g.POST("/:id/run", LLMRateLimit, LLMDailyQuota, ModelRateLimit, ...)` 的高成本限流顺序；SSE GET 不重复扣 LLM 额度。

- [ ] **步骤 6：运行 handler/router 绿灯**

```bash
go test ./internal/handler -run 'TestRunWorkflow|TestWorkflowEvents' -count=1 -v
go test ./internal/router -run 'Test.*Workflow' -v
```

预期：全部 `PASS`。

- [ ] **步骤 7：Commit 检查点**

```bash
git add ai-workspace-backend/internal/common/result.go ai-workspace-backend/internal/handler/workflow.go ai-workspace-backend/internal/handler/workflow_test.go ai-workspace-backend/internal/router/register.go
git commit -m "feat(workflow): 提供异步启动与事件流"
```

---

## 任务 9：装配 consumer 并验证服务生命周期

**文件：**
- 修改：`ai-workspace-backend/internal/service/deps.go`
- 修改：`ai-workspace-backend/cmd/server/main.go`
- 修改：`ai-workspace-backend/internal/service/workflow_async_operation_consumer_test.go`

- [ ] **步骤 1：编写装配/lifecycle 红灯测试**

为依赖初始化测试断言 `WorkflowOperationConsumer != nil`，并扩展 consumer 测试：两个 consumer 同时启动时只领取 Workflow types，各自 shutdown 后不再 claim。

- [ ] **步骤 2：运行红灯**

```bash
cd ai-workspace-backend
go test ./internal/service -run 'Test.*Workflow.*(Init|Consumer|Stop)' -v
```

预期：`WorkflowOperationConsumer` 未定义或未装配。

- [ ] **步骤 3：实现装配和启停**

在 `deps.go`：

```go
WorkflowOperationConsumer = NewWorkflowAsyncOperationConsumer(db, WorkflowSvc, fastapi.Client)
```

在 `main.go` 与 KB consumer 使用同一个 server operation context，但独立启动/停止。shutdown 先调用两个 consumer `Stop()`，再取消 root context并关闭 HTTP/DB；不得串行等待一个永久阻塞 consumer。

- [ ] **步骤 4：运行绿灯和 Gateway focused suite**

```bash
go test ./internal/service -run 'TestWorkflow|Test.*Consumer' -count=1 -v
go test ./internal/repository -run 'TestWorkflow|TestAsyncOperation' -count=1 -v
```

预期：全部 `PASS`。

- [ ] **步骤 5：Commit 检查点**

```bash
git add ai-workspace-backend/internal/service/deps.go ai-workspace-backend/cmd/server/main.go ai-workspace-backend/internal/service/workflow_async_operation_consumer_test.go
git commit -m "feat(workflow): 装配可靠运行消费者"
```

---

## 任务 10：补齐 OpenAPI Workflow 契约

**文件：**
- 修改：`openapi/ai-workspace.v1.yaml`
- 修改：`ai-workspace-web/src/api/__tests__/sdk.spec.ts`

- [ ] **步骤 1：编写 OpenAPI 红灯检查**

在 `sdk.spec.ts` 增加文本/解析断言，要求 paths：

```text
/api/workflow/{workflowId}/run
/api/workflow/run/{runId}
/api/workflow/run/{runId}/steps
/api/workflow/run/{runId}/cancel
/api/workflow/run/{runId}/events
/api/workflow/approval/{approvalId}/approve
/api/workflow/approval/{approvalId}/reject
```

并断言启动 operation 声明 required `Idempotency-Key`、202 response，状态 enum 为九个规范状态，events response content 为 `text/event-stream`。

- [ ] **步骤 2：运行红灯**

```bash
cd ai-workspace-web
pnpm vitest run src/api/__tests__/sdk.spec.ts
pnpm run openapi:check
```

预期：`FAIL`，OpenAPI 当前未登记 Workflow paths。

- [ ] **步骤 3：实现 OpenAPI paths 和 schemas**

新增 schemas：

```yaml
WorkflowRunStatus:
  type: string
  enum: [PENDING, DISPATCHING, RUNNING, WAITING, APPROVAL_REQUIRED, SUCCEEDED, FAILED, UNKNOWN, CANCELLED]
WorkflowRunAccepted:
  type: object
  required: [runId, status, statusUrl, eventsUrl]
WorkflowRunEvent:
  type: object
  required: [runId, sequence, type, status, timestamp, data]
```

所有 JSON 响应包裹 `code/message/data`；Secret、checkpoint、definition snapshot、operation lease/fence 不进入公开 schema。

- [ ] **步骤 4：运行契约绿灯**

```bash
pnpm vitest run src/api/__tests__/sdk.spec.ts
pnpm run openapi:check
```

预期：全部通过。

- [ ] **步骤 5：Commit 检查点**

```bash
git add openapi/ai-workspace.v1.yaml ai-workspace-web/src/api/__tests__/sdk.spec.ts
git commit -m "docs(api): 补齐工作流可靠运行契约"
```

---

## 任务 11：实现 Web 异步启动与 Workflow GET SSE 客户端

**文件：**
- 创建：`ai-workspace-web/src/api/__tests__/workflow.spec.ts`
- 修改：`ai-workspace-web/src/api/sse.ts`
- 修改：`ai-workspace-web/src/api/__tests__/sse.spec.ts`
- 修改：`ai-workspace-web/src/api/workflow.ts`

- [ ] **步骤 1：编写 API/SSE 红灯测试**

测试 `runWorkflow` 接受显式 key 并发送：

```ts
request.post(`/workflow/${id}/run`, body, {
  headers: { 'Idempotency-Key': key }
})
```

为 GET event SSE 定义期望 API：

```ts
streamEventSSE(url, {
  lastEventId: 17,
  signal,
  onEvent: event => {},
  onDone: () => {},
  onError: message => {}
})
```

fixture 分片输入 `id: 18\nevent: workflow\ndata: {...}\n\n`，断言解析 id/event/data；keepalive `: ping` 被忽略；header 包含 JWT 与 `Last-Event-ID: 17`；不得发送 body。

- [ ] **步骤 2：运行红灯**

```bash
cd ai-workspace-web
pnpm vitest run src/api/__tests__/workflow.spec.ts src/api/__tests__/sse.spec.ts
```

预期：`FAIL`，`streamEventSSE` 和新签名不存在。

- [ ] **步骤 3：实现类型和 GET SSE helper**

在 `workflow.ts` 定义：

```ts
export type WorkflowRunStatus = 'PENDING' | 'DISPATCHING' | 'RUNNING' | 'WAITING' | 'APPROVAL_REQUIRED' | 'SUCCEEDED' | 'FAILED' | 'UNKNOWN' | 'CANCELLED'
export interface WorkflowRunAccepted { runId: number; status: WorkflowRunStatus; statusUrl: string; eventsUrl: string }
export interface WorkflowRunEvent { runId: number; sequence: number; type: string; status: WorkflowRunStatus; nodeId?: string; timestamp: string; data: Record<string, unknown> }
```

`streamEventSSE` 与现有 `streamSSE` 共享底层增量 decoder/parser helper，但不能改变 Chat/RAG 的 POST、`[DONE]` 和 token extract 行为。

- [ ] **步骤 4：运行 API 绿灯与类型检查**

```bash
pnpm vitest run src/api/__tests__/workflow.spec.ts src/api/__tests__/sse.spec.ts
pnpm exec vue-tsc --noEmit
```

预期：全部通过。

- [ ] **步骤 5：Commit 检查点**

```bash
git add ai-workspace-web/src/api/workflow.ts ai-workspace-web/src/api/sse.ts ai-workspace-web/src/api/__tests__/workflow.spec.ts ai-workspace-web/src/api/__tests__/sse.spec.ts
git commit -m "feat(workflow): 接入幂等启动与事件流客户端"
```

---

## 任务 12：实现 Web 运行状态机、重连与 REST 回退

**文件：**
- 修改：`ai-workspace-web/src/views/workflow/workspace.ts`
- 修改：`ai-workspace-web/src/views/workflow/__tests__/workspace.spec.ts`
- 修改：`ai-workspace-web/src/views/workflow/index.vue`

- [ ] **步骤 1：编写 workspace 红灯测试**

新增：

```ts
it('keeps the same idempotency key until start returns a run id', ...)
it('ignores duplicate and out-of-order workflow events', ...)
it('closes the stream only for terminal states', ...)
it('restores a run snapshot before reconnecting from its sequence', ...)
it('does not expose ordinary retry for UNKNOWN', ...)
```

扩展 state API：

```ts
const attempt = workspace.beginRun(workflowId)
workspace.acceptRun(attempt, accepted)
workspace.applyEvent(event)
workspace.restoreSnapshot(run, steps, lastSequence)
workspace.failStream(message)
```

断言 POST 失败前 attempt key 不变；获得 runId 后不再生成/提交新 key；`sequence <= lastSequence` 不应用；`WAITING/APPROVAL_REQUIRED` 仍视为活跃；四个终态关闭连接；`UNKNOWN` 的 `canRetry` 为 false。

- [ ] **步骤 2：运行红灯**

```bash
cd ai-workspace-web
pnpm vitest run src/views/workflow/__tests__/workspace.spec.ts
```

预期：`FAIL`，新状态方法不存在。

- [ ] **步骤 3：实现纯状态机**

在 `workspace.ts` 增加 `currentRunId/lastSequence/idempotencyKey/streamError/canRetry`。key 使用 `crypto.randomUUID()`；同一个未确认 attempt 复用 key。终态集合固定为：

```ts
const terminalStatuses = new Set<WorkflowRunStatus>(['SUCCEEDED', 'FAILED', 'UNKNOWN', 'CANCELLED'])
```

事件只按严格递增 sequence 应用；未知 event type 设置 REST refresh 标记，而不是猜测 payload。

- [ ] **步骤 4：运行状态机绿灯**

```bash
pnpm vitest run src/views/workflow/__tests__/workspace.spec.ts
```

预期：全部通过。

- [ ] **步骤 5：改造页面编排**

`index.vue` 的运行按钮：创建/复用 key → `runWorkflow` → `acceptRun` → 打开 `eventsUrl`。SSE 出错时调用 `getWorkflowRun` 和 `listWorkflowRunSteps` 恢复快照，再从 `lastSequence` 重连；组件卸载、切换到新 run 或终态时 abort 旧连接。批准/拒绝后不手工宣称完成，等待事件/REST 快照。

- [ ] **步骤 6：运行 Web focused suite**

```bash
pnpm vitest run src/views/workflow/__tests__/workspace.spec.ts src/api/__tests__/workflow.spec.ts src/api/__tests__/sse.spec.ts
pnpm exec vue-tsc --noEmit
```

预期：全部通过。

- [ ] **步骤 7：Commit 检查点**

```bash
git add ai-workspace-web/src/views/workflow/workspace.ts ai-workspace-web/src/views/workflow/__tests__/workspace.spec.ts ai-workspace-web/src/views/workflow/index.vue
git commit -m "feat(workflow): 展示可恢复运行状态"
```

---

## 任务 13：端到端故障回归与全量验证

**文件：**
- 修改：`ai-workspace-backend/internal/repository/workflow_reliable_run_test.go`
- 修改：`ai-workspace-backend/internal/service/workflow_async_operation_consumer_test.go`
- 修改：`ai-service/tests/test_workflow_runtime.py`
- 修改：`ai-workspace-web/src/views/workflow/__tests__/workspace.spec.ts`

- [ ] **步骤 1：添加跨边界故障回归测试**

以各层 fake 组合覆盖四个故障：

1. 相同 key 在 Gateway 响应丢失后重试，只产生一个 run/dispatch；
2. Runtime 已返回但 operation lease 被接管，旧结果不产生 step/event；
3. cancel 与 Runtime terminal commit 并发，只有一个终态；
4. wait/approval 后重启新 consumer，从持久化 operation/checkpoint 恢复。

测试不依赖真实 MySQL/Runtime；repository 并发语义由现有测试数据库支持的行锁/CAS 模式模拟，并在 migration 集成环境补一次真实 MySQL up/down。

- [ ] **步骤 2：运行 focused 故障测试**

```bash
cd ai-workspace-backend
go test ./internal/repository ./internal/service -run 'TestWorkflow.*(Idempotent|Lease|Cancel|Wait|Approval|Recover)' -count=20 -v

cd ../ai-service
uv run python -m unittest tests.test_workflow_runtime -v

cd ../ai-workspace-web
pnpm vitest run src/views/workflow/__tests__/workspace.spec.ts src/api/__tests__/workflow.spec.ts
```

预期：所有重复运行稳定通过，无 flaky failure。

- [ ] **步骤 3：运行 Gateway 全量验证**

```bash
cd ai-workspace-backend
gofmt -l .
go vet ./...
go test ./...
go build ./...
```

预期：`gofmt -l` 无输出；其余命令 exit 0。

- [ ] **步骤 4：运行 Runtime 全量验证**

```bash
cd ai-service
uv sync --frozen
uv run python -m unittest discover -s tests
uv run python -c "import main; print('routes:', len(main.app.routes))"
```

预期：依赖同步 exit 0；测试 `OK`；route import 输出正整数。

- [ ] **步骤 5：运行 Web 全量验证**

```bash
cd ai-workspace-web
pnpm run openapi:check
pnpm exec vue-tsc --noEmit
pnpm test
pnpm build
```

预期：全部 exit 0。

- [ ] **步骤 6：运行 migration 与差异检查**

使用项目显式 migration CLI 对测试 MySQL 执行 000014 up，核对四张表列/索引和 legacy 状态，再执行 down 并确认 archive event table 保留；随后：

```bash
git diff --check
git status --short
git diff --stat
```

预期：无 whitespace error；差异只包含本计划列出的文件，不含 Secret、`.env`、证书或 CI/CD 配置。

- [ ] **步骤 7：请求代码审查并处理阻断项**

调用 `superpowers:requesting-code-review`，审查规格覆盖、repository 原子性、generation/fence、非幂等 `UNKNOWN`、SSE 归属和跨服务契约。先验证每条反馈；修复所有 Critical/Important 后重新运行受影响 focused suite 和全量验证。

- [ ] **步骤 8：最终 Commit 检查点**

先展示完整变更摘要和最新验证证据；只有获得用户明确授权后提交剩余修复：

```bash
git add <本计划中尚未提交的已验证文件>
git commit -m "feat(workflow): 完成可靠运行闭环"
```

不执行 `git push`。
