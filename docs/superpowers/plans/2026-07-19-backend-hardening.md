# 后端安全加固与架构重构实现计划

> **面向 AI 代理的工作者：** 必需子技能：使用 superpowers:subagent-driven-development（推荐）或 superpowers:executing-plans 逐任务实现此计划。步骤使用复选框（`- [ ]`）语法来跟踪进度。

**目标：** 修复后端评估中的全部已确认问题，并将数据访问、认证、Workflow、异步任务、FastAPI、Webhook、上传和模型限流收敛到可测试的安全边界。

**架构：** 先建立 repository、认证和任务新接口，再逐个迁移消费者并删除旧入口。所有状态变化通过条件更新或事务表达；所有外部调用通过具备明确重试和脱敏策略的客户端；每项行为变更执行红—绿—重构。

**技术栈：** Go 1.x、Gin、GORM、MySQL migrations、Redis、MinIO、FastAPI HTTP/SSE、Vue/TypeScript、OpenAPI。

---

## 文件结构

- `ai-workspace-backend/migrations/000001_init.*.sql`：完整初始 schema 与对称回滚。
- `ai-workspace-backend/migrations/000002_observability.*.sql`：仅保留 v1 后的真实增量。
- `ai-workspace-backend/internal/migration/migration_test.go`：migration 所有权和 init.sql 一致性。
- `ai-workspace-backend/internal/repository/`：唯一 MySQL、ownership 和事务入口。
- `ai-workspace-backend/internal/service/`：业务编排，不再暴露或查询 GORM。
- `ai-workspace-backend/internal/middleware/jwt.go`：短期 JWT 与服务端认证状态校验。
- `ai-workspace-backend/internal/service/auth.go`：登录、刷新、改密和认证版本编排。
- `ai-workspace-backend/internal/model/sys_user.go`：`auth_epoch` 模型字段。
- `ai-workspace-backend/internal/model/kb.go`：持久化后台任务模型。
- `ai-workspace-backend/internal/scheduler/`：可恢复任务执行器。
- `ai-workspace-backend/pkg/fastapi/client.go`：JSON、SSE、幂等请求策略及安全错误。
- `ai-workspace-backend/internal/handler/sse.go`：统一 SSE 解析和收尾。
- `ai-workspace-backend/internal/service/webhook.go`：新版签名、去重和 secret 加密。
- `ai-workspace-backend/internal/middleware/bodylimit.go`：公开请求和上传硬上限。
- `ai-workspace-backend/internal/middleware/ratelimit.go`：可信服务端模型限流。
- `ai-workspace/sql/init.sql`、`openapi/ai-workspace.v1.yaml`、`ai-workspace-web/src/api/`：跨服务契约消费者。

### 任务 1：修复数据库基线和 migration 对称性

**文件：**
- 修改：`ai-workspace-backend/migrations/000001_init.up.sql`
- 修改：`ai-workspace-backend/migrations/000001_init.down.sql`
- 修改：`ai-workspace-backend/migrations/000002_observability.up.sql`
- 修改：`ai-workspace-backend/migrations/000002_observability.down.sql`
- 修改：`ai-workspace/sql/init.sql`
- 测试：`ai-workspace-backend/internal/migration/migration_test.go`

- [ ] **步骤 1：添加失败测试，确保每张表只由一个 up migration 创建且 down 对称**

```go
func TestMigrationTableOwnershipIsUnique(t *testing.T) {
	creates := collectCreateTables(t, "../../migrations/*.up.sql")
	for table, owners := range creates {
		if len(owners) != 1 {
			t.Fatalf("table %s has multiple owners: %v", table, owners)
		}
	}
}

func TestInitialMigrationDownDropsEveryInitialTable(t *testing.T) {
	up := readSQL(t, "../../migrations/000001_init.up.sql")
	down := readSQL(t, "../../migrations/000001_init.down.sql")
	assertCreateDropSymmetry(t, up, down)
}
```

- [ ] **步骤 2：运行测试确认因 `llm_call_log`、`model_price` 重复创建而失败**

运行：`go test ./internal/migration -run 'TestMigrationTableOwnership|TestInitialMigrationDown' -v`

预期：FAIL，指出 v1/v2 重复所有权或 down 缺表。

- [ ] **步骤 3：使 v1 成为完整 schema 所有者并修正 v2**

从 `000002_observability.up.sql` 删除 v1 已存在的 `CREATE TABLE llm_call_log` 和 `CREATE TABLE model_price`；同步删除 v2 down 中对应 DROP。按外键反向顺序补齐 v1 down，并保持 `init.sql` 与 v1 一致。

- [ ] **步骤 4：运行 migration 测试和全量 migration 包测试**

运行：`go test ./internal/migration -v`

预期：PASS。

- [ ] **步骤 5：提交**

```bash
git add ai-workspace-backend/migrations ai-workspace-backend/internal/migration/migration_test.go ai-workspace/sql/init.sql
git commit -m "fix(migration): 修复初始数据库基线"
```

### 任务 2：收敛 repository 边界并修复 Evaluation 越权

**文件：**
- 修改：`ai-workspace-backend/internal/repository/private_resources.go`
- 修改：`ai-workspace-backend/internal/repository/user.go`
- 修改：`ai-workspace-backend/internal/service/plugin.go`
- 修改：`ai-workspace-backend/internal/handler/auth.go`
- 修改：`ai-workspace-backend/internal/service/eval.go`
- 测试：`ai-workspace-backend/internal/service/eval_test.go`
- 测试：`ai-workspace-backend/internal/repository/repository_test.go`

- [ ] **步骤 1：添加跨租户 Evaluation 目标失败测试**

```go
func TestRunExperimentRejectsForeignTarget(t *testing.T) {
	svc, db, caller := newEvalEnv(t)
	seedOwnedDataset(t, db, 1, 10)
	seedOwnedAgent(t, db, 9, 99)
	err := svc.RunExperiment(context.Background(), 10, RunExperimentInput{
		DatasetID: 1, TargetType: "agent", TargetID: 9,
	})
	if !errors.Is(err, common.ErrForbidden) && !errors.Is(err, common.ErrNotFound) {
		t.Fatalf("expected ownership rejection, got %v", err)
	}
	if caller.Calls != 0 { t.Fatal("downstream must not be called") }
}
```

- [ ] **步骤 2：运行测试并确认当前代码会调用下游**

运行：`go test ./internal/service -run TestRunExperimentRejectsForeignTarget -v`

预期：FAIL，`caller.Calls == 1` 或未返回归属错误。

- [ ] **步骤 3：扩展 repository 接口并迁移直接 GORM 消费者**

为 Agent、Workflow、KB 增加 `GetOwned(ctx, id, userID)`；为 Plugin 增加 `CountToolsByPlugin(ctx, userID, names)`；为 User 增加 `FindByUsername`。删除 repository 接口的 `DB()`，让 Login、Plugin 和 Evaluation 只调用接口。

- [ ] **步骤 4：按 target type 验证归属**

```go
switch input.TargetType {
case "agent":
	_, err = s.agents.GetOwned(ctx, input.TargetID, userID)
case "workflow":
	_, err = s.workflows.GetOwned(ctx, input.TargetID, userID)
case "rag":
	_, err = s.kbs.GetOwned(ctx, input.TargetID, userID)
default:
	return common.ErrInvalidTargetType
}
```

- [ ] **步骤 5：验证 service/handler 不再直接查询 GORM**

运行：`rg -n 'database\.DB|\.Where\(|\.Transaction\(' ai-workspace-backend/internal/handler ai-workspace-backend/internal/service -g '*.go' -g '!*_test.go'`

预期：除依赖装配和明确允许的兼容代码外无输出；任何残留均迁移后再继续。

- [ ] **步骤 6：运行 repository/service 测试并提交**

运行：`go test ./internal/repository ./internal/service ./internal/handler -v`

```bash
git add ai-workspace-backend/internal/{repository,service,handler}
git commit -m "refactor(backend): 收敛资源访问仓储边界"
```

### 任务 3：重构认证版本、角色状态和生产密钥校验

**文件：**
- 修改：`ai-workspace-backend/internal/model/sys_user.go`
- 修改：`ai-workspace-backend/migrations/000001_init.up.sql`
- 修改：`ai-workspace/sql/init.sql`
- 创建：`ai-workspace-backend/internal/service/auth.go`
- 修改：`ai-workspace-backend/internal/middleware/jwt.go`
- 修改：`ai-workspace-backend/internal/config/config.go`
- 修改：`ai-workspace-backend/cmd/server/main.go`
- 修改：`ai-workspace-backend/config.docker.yaml`
- 测试：`ai-workspace-backend/internal/middleware/jwt_test.go`
- 测试：`ai-workspace-backend/internal/config/config_test.go`
- 测试：`ai-workspace-backend/internal/service/user_test.go`

- [ ] **步骤 1：添加旧 token 在改密、禁用和角色变化后失效的测试**

```go
func TestJWTRejectsTokenWithStaleAuthEpoch(t *testing.T) {
	token := issueToken(t, Claims{UserID: 7, AuthEpoch: 2})
	auth := fakeAuthState{State: AuthState{UserID: 7, Enabled: true, AuthEpoch: 3}}
	resp := performProtectedRequest(token, auth)
	if resp.Code != http.StatusUnauthorized { t.Fatalf("got %d", resp.Code) }
}
```

- [ ] **步骤 2：添加生产默认密钥拒绝测试并验证红灯**

```go
func TestValidateProductionRejectsDefaultSecrets(t *testing.T) {
	cfg := validProductionConfig()
	cfg.JWT.Secret = "ai-workspace-jwt-secret-change-in-production"
	if err := cfg.Validate(); err == nil { t.Fatal("expected unsafe secret rejection") }
}
```

运行：`go test ./internal/middleware ./internal/config ./internal/service -run 'AuthEpoch|DefaultSecrets' -v`

预期：FAIL，因为 `auth_epoch` 和生产校验尚不存在。

- [ ] **步骤 3：增加 `auth_epoch` 并集中认证状态读取**

JWT 只携带用户 ID、token ID、auth epoch 和过期时间。`JWTAuth` 通过 `AuthStateProvider` 获取当前 enabled、roles、auth epoch；不再信任 token 内静态角色。修改密码、状态和角色时调用 repository 条件更新递增 epoch。

- [ ] **步骤 4：实现生产配置安全校验**

`Config.Validate()` 在 release 模式拒绝空值、已知默认值、JWT 与字段加密密钥复用；Docker 示例改为环境变量占位，不提供可工作的默认凭据。

- [ ] **步骤 5：运行认证与配置测试并提交**

运行：`go test ./internal/middleware ./internal/config ./internal/service ./internal/handler -v`

```bash
git add ai-workspace-backend ai-workspace/sql/init.sql
git commit -m "feat(auth): 增加认证版本与生产密钥校验"
```

### 任务 4：实现并发安全的 Workflow 状态机

**文件：**
- 修改：`ai-workspace-backend/internal/repository/private_resources.go`
- 修改：`ai-workspace-backend/internal/service/workflow.go`
- 测试：`ai-workspace-backend/internal/service/workflow_test.go`
- 测试：`ai-workspace-backend/internal/repository/repository_test.go`

- [ ] **步骤 1：添加审批人授权、并发冲突和事务回滚测试**

```go
func TestApprovalRequiresAssignedApprover(t *testing.T) {
	svc, db := newWorkflowEnv(t)
	approvalID := seedPendingApproval(t, db, 10, 20)
	err := svc.Approve(context.Background(), approvalID, 10)
	if !errors.Is(err, common.ErrNotFound) && !errors.Is(err, common.ErrForbidden) {
		t.Fatalf("run owner must not approve for assigned approver: %v", err)
	}
}

func TestApprovalTransitionOnlySucceedsOnce(t *testing.T) {
	repo, db := newWorkflowRepoEnv(t)
	approvalID := seedPendingApproval(t, db, 10, 20)
	results := runConcurrently(
		func() error { return repo.DecideApproval(context.Background(), ApprovalDecision{approvalID, 20, "APPROVED"}) },
		func() error { return repo.DecideApproval(context.Background(), ApprovalDecision{approvalID, 20, "REJECTED"}) },
	)
	if countNil(results) != 1 { t.Fatalf("expected one winner, got %v", results) }
}

func TestApprovalAndRunTransitionRollBackTogether(t *testing.T) {
	repo, db := newWorkflowRepoEnv(t)
	approvalID := seedApprovalWithMissingRun(t, db, 20)
	if err := repo.DecideApproval(context.Background(), ApprovalDecision{approvalID, 20, "APPROVED"}); err == nil {
		t.Fatal("expected run update failure")
	}
	assertApprovalStatus(t, db, approvalID, "PENDING")
}
```

- [ ] **步骤 2：运行新测试确认三种失败**

运行：`go test ./internal/service ./internal/repository -run 'ApprovalRequires|ApprovalTransition|RollBackTogether' -v`

预期：FAIL，分别暴露错误授权、重复成功和非原子更新。

- [ ] **步骤 3：实现 repository 事务 API**

```go
type ApprovalDecision struct { ApprovalID, ApproverID int64; Decision string }
func (r *workflowRepo) DecideApproval(ctx context.Context, in ApprovalDecision) error {
	return r.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		res := tx.Model(&model.WorkflowApproval{}).
			Where("id = ? AND approver_id = ? AND status = ?", in.ApprovalID, in.ApproverID, "PENDING").
			Update("status", in.Decision)
		if res.Error != nil || res.RowsAffected != 1 { return common.ErrConflict }
		return updateRunForDecision(tx, in)
	})
}
```

- [ ] **步骤 4：让 service 只调用状态机 API，并验证完整 Workflow 测试**

运行：`go test ./internal/service ./internal/repository -run Workflow -v`

- [ ] **步骤 5：提交**

```bash
git add ai-workspace-backend/internal/{repository,service}
git commit -m "fix(workflow): 实现原子审批状态转换"
```

### 任务 5：持久化 KB build/delete 任务并实现可恢复清理

**文件：**
- 修改：`ai-workspace-backend/internal/model/kb.go`
- 修改：`ai-workspace-backend/migrations/000001_init.up.sql`
- 修改：`ai-workspace/sql/init.sql`
- 修改：`ai-workspace-backend/internal/repository/kb.go`
- 修改：`ai-workspace-backend/internal/service/kb.go`
- 创建：`ai-workspace-backend/internal/scheduler/kb_task_worker.go`
- 测试：`ai-workspace-backend/internal/service/kb_test.go`
- 测试：`ai-workspace-backend/internal/scheduler/kb_task_worker_test.go`

- [ ] **步骤 1：添加 KB 删除级联、外部失败恢复和旧 build 禁止写回测试**

```go
func TestDeleteKBCleansDocumentsMetadataObjectAndIndexes(t *testing.T) {
	svc, db, objectStore, index := newKBDeleteEnv(t)
	kbID := seedKBGraph(t, db, 7)
	require.NoError(t, svc.RequestDelete(context.Background(), kbID, 7))
	runAllKBTasks(t, svc)
	assertKBGraphDeleted(t, db, kbID)
	assert.Equal(t, expectedObjectNames(kbID), objectStore.Deleted)
	assert.ElementsMatch(t, expectedDocumentIDs(kbID), index.Deleted)
}

func TestDeleteKBLeavesRetryableTaskOnExternalFailure(t *testing.T) {
	svc, db, _, index := newKBDeleteEnv(t)
	index.DeleteErr = errors.New("meili unavailable")
	kbID := seedKBGraph(t, db, 7)
	require.NoError(t, svc.RequestDelete(context.Background(), kbID, 7))
	runOneKBTask(t, svc)
	assertTaskState(t, db, "KB_DELETE", kbID, "FAILED", "meili unavailable")
}

func TestEmbeddingCompletionCannotReviveDeletingKB(t *testing.T) {
	repo, db := newKBRepoEnv(t)
	docID := seedDeletingKBDocument(t, db)
	updated, err := repo.CompleteBuildIfActive(context.Background(), docID)
	require.NoError(t, err)
	assert.False(t, updated)
	assertDocumentStatus(t, db, docID, "DELETING")
}
```

- [ ] **步骤 2：运行测试确认当前只删除 KB 主记录**

运行：`go test ./internal/service ./internal/scheduler -run 'DeleteKB|EmbeddingCompletion' -v`

预期：FAIL。

- [ ] **步骤 3：增加统一后台任务表和 repository claim API**

任务字段：`task_type`、`resource_id`、`idempotency_key`、`status`、`attempts`、`last_error`、`next_run_time`、时间戳和软删除；`idempotency_key + deleted` 唯一。Claim 使用条件更新从 PENDING/FAILED 转 RUNNING。

- [ ] **步骤 4：迁移 build/delete 到任务执行器**

Service 只创建任务并更新资源状态；Worker 幂等执行 MinIO、Chroma/Meili 和元数据清理。完成写回必须带资源前置状态，删除中的 KB 不接受 build 完成。

- [ ] **步骤 5：运行 KB、scheduler、migration 测试并提交**

运行：`go test ./internal/service ./internal/repository ./internal/scheduler ./internal/migration -v`

```bash
git add ai-workspace-backend ai-workspace/sql/init.sql
git commit -m "refactor(kb): 使用持久化任务协调索引生命周期"
```

### 任务 6：拆分 FastAPI 调用策略并统一 SSE 收尾

**文件：**
- 修改：`ai-workspace-backend/pkg/fastapi/client.go`
- 修改：`ai-workspace-backend/pkg/fastapi/client_test.go`
- 修改：`ai-workspace-backend/internal/handler/sse.go`
- 修改：`ai-workspace-backend/internal/handler/agent.go`
- 测试：`ai-workspace-backend/internal/handler/agent_stream_test.go`

- [ ] **步骤 1：添加 Stream 不重试、错误脱敏和下游 request ID 测试**

```go
func TestStreamDoesNotRetryTransportFailure(t *testing.T) {
	var calls atomic.Int32
	server := newDisconnectingServer(&calls)
	client := newTestClient(server.URL)
	_, err := client.Stream(context.Background(), "/agent/run", map[string]any{"input": "x"})
	require.Error(t, err)
	assert.Equal(t, int32(1), calls.Load())
}

func TestFastAPIErrorRedactsLLMConfig(t *testing.T) {
	err := decodeHTTPError(response(422, `{"llm_config":{"api_key":"sk-secret"}}`, nil))
	assert.NotContains(t, err.Error(), "sk-secret")
	assert.NotContains(t, err.Error(), "llm_config")
}

func TestFastAPIErrorKeepsDownstreamRequestID(t *testing.T) {
	err := decodeHTTPError(response(503, `{"message":"unavailable"}`, map[string]string{"X-Request-ID": "downstream-rid"}))
	var apiErr *fastapi.Error
	require.ErrorAs(t, err, &apiErr)
	assert.Equal(t, "downstream-rid", apiErr.RequestID)
}
```

- [ ] **步骤 2：添加 Agent 断连仍保存部分 answer/usage 的测试**

模拟 answer 和 usage 帧后取消 request context，断言 run、usage 和 LLM log 均由收尾器保存。

- [ ] **步骤 3：运行测试确认失败**

运行：`go test ./pkg/fastapi ./internal/handler -run 'StreamDoesNotRetry|Redacts|RequestID|AgentStreamDisconnect' -v`

- [ ] **步骤 4：实现三类请求路径和安全错误**

`Stream` 直接调用单次请求；JSON 保留有限重试；`Error` 增加 `RequestID` 和安全 `Message`，原始 body 仅经脱敏日志使用。

- [ ] **步骤 5：提取统一 SSE 收尾器并迁移 Agent**

收尾器接收 answer、usage、status frame，使用 `context.WithoutCancel` 加短 timeout 保存结果；业务保存失败只记录警告，不覆盖原 SSE 结果。

- [ ] **步骤 6：运行 FastAPI、handler、Chat/RAG/Agent 测试并提交**

运行：`go test ./pkg/fastapi ./internal/handler ./internal/service -v`

```bash
git add ai-workspace-backend/pkg/fastapi ai-workspace-backend/internal/handler ai-workspace-backend/internal/service
git commit -m "fix(sse): 禁止流式重试并统一安全收尾"
```

### 任务 7：加固 Webhook、上传和可信代理

**文件：**
- 创建：`ai-workspace-backend/internal/middleware/bodylimit.go`
- 修改：`ai-workspace-backend/internal/router/router.go`
- 修改：`ai-workspace-backend/internal/router/register.go`
- 修改：`ai-workspace-backend/internal/handler/webhook.go`
- 修改：`ai-workspace-backend/internal/service/webhook.go`
- 修改：`ai-workspace-backend/internal/model/webhook.go`
- 修改：`ai-workspace-backend/internal/handler/file.go`
- 修改：`ai-workspace-backend/internal/handler/kb.go`
- 修改：`ai-workspace-backend/internal/handler/auth.go`
- 修改：`ai-workspace-backend/cmd/server/main.go`
- 修改：`openapi/ai-workspace.v1.yaml`
- 测试：`ai-workspace-backend/internal/service/webhook_test.go`
- 测试：`ai-workspace-backend/internal/handler/upload_limit_test.go`

- [ ] **步骤 1：添加 Webhook 重放、过期、密文和超限 body 测试**

```go
func TestWebhookRejectsRepeatedEventID(t *testing.T) {
	svc := newWebhookEnv(t)
	req := signedWebhook(t, svc, "evt-1", time.Now(), []byte(`{"ok":true}`))
	require.NoError(t, svc.Trigger(context.Background(), req))
	assert.ErrorIs(t, svc.Trigger(context.Background(), req), common.ErrConflict)
}

func TestWebhookRejectsExpiredTimestamp(t *testing.T) {
	svc := newWebhookEnv(t)
	req := signedWebhook(t, svc, "evt-2", time.Now().Add(-10*time.Minute), []byte(`{}`))
	assert.ErrorIs(t, svc.Trigger(context.Background(), req), common.ErrUnauthenticated)
}

func TestWebhookStoresEncryptedSecret(t *testing.T) {
	svc, db := newWebhookEnvWithDB(t)
	id, err := svc.CreateEndpoint(context.Background(), 7, CreateWebhookInput{Secret: "plain-secret"})
	require.NoError(t, err)
	assert.NotEqual(t, "plain-secret", readWebhookSecret(t, db, id))
}

func TestWebhookBodyLimitRunsBeforeReadAll(t *testing.T) {
	router, db := newWebhookRouter(t, 32)
	req := httptest.NewRequest(http.MethodPost, "/api/webhook/trigger/x", strings.NewReader(strings.Repeat("x", 33)))
	resp := httptest.NewRecorder()
	router.ServeHTTP(resp, req)
	assert.Equal(t, http.StatusRequestEntityTooLarge, resp.Code)
	assert.Equal(t, int64(0), countWebhookEvents(t, db))
}
```

- [ ] **步骤 2：添加三类上传在 multipart 解析前返回 413 的测试并验证红灯**

运行：`go test ./internal/service ./internal/handler -run 'Webhook|Upload.*Limit' -v`

- [ ] **步骤 3：实现新版签名和原子去重**

签名输入固定为 `v1\n<timestamp>\n<eventID>\n<body>`；repository 在唯一键约束下插入事件 ID，重复返回 conflict。验签成功后才保存 payload 和触发 Workflow。

- [ ] **步骤 4：加密 secret，增加 body limit 和可信代理配置**

新增 body limit middleware；上传使用 `MaxBytesReader`/`LimitReader`。Gin 显式调用 `SetTrustedProxies`，CIDR 从配置读取；无可信代理时禁用 forwarded headers。

- [ ] **步骤 5：同步 OpenAPI、运行相关测试并提交**

运行：`go test ./internal/service ./internal/handler ./internal/middleware ./internal/router -v`

```bash
git add ai-workspace-backend openapi/ai-workspace.v1.yaml
git commit -m "fix(security): 加固 webhook 与上传入口"
```

### 任务 8：改用服务端可信模型执行限流

**文件：**
- 修改：`ai-workspace-backend/internal/middleware/ratelimit.go`
- 修改：`ai-workspace-backend/internal/router/register.go`
- 修改：`ai-workspace-backend/internal/service/chat.go`
- 修改：`ai-workspace-backend/internal/service/rag.go`
- 修改：`ai-workspace-backend/internal/service/agent.go`
- 修改：`ai-workspace-backend/internal/service/workflow.go`
- 修改：`ai-workspace-web/src/api/sse.ts`
- 修改：`ai-workspace-web/src/api/request.ts`
- 测试：`ai-workspace-backend/internal/middleware/ratelimit_test.go`
- 测试：`ai-workspace-backend/internal/router/model_ratelimit_test.go`

- [ ] **步骤 1：添加伪造模型 Header 不改变服务端限流桶的路由测试**

```go
func TestModelRateLimitUsesResolvedResourceModel(t *testing.T) {
	// Header=cheap，Agent definition=expensive；断言 Redis key 使用 expensive。
}
```

- [ ] **步骤 2：运行测试确认当前使用 Header/`default` 而失败**

运行：`go test ./internal/middleware ./internal/router -run ModelRateLimitUsesResolved -v`

- [ ] **步骤 3：增加可信模型解析器并重组高成本路由**

组合中间件先从已授权会话/资源解析模型写入 Gin context，再按既有顺序执行用户分钟限流、每日额度和模型限流。Header 只在无持久化资源的明确端点作为提示，并经过允许模型校验。

- [ ] **步骤 4：同步前端提示 Header，但不把它作为安全边界**

SSE 与 Axios 客户端在已有模型参数时发送 Header，用于诊断；后端测试继续证明伪造 Header 无法绕过资源模型桶。

- [ ] **步骤 5：运行后端限流与前端类型测试并提交**

运行：`go test ./internal/middleware ./internal/router ./internal/service -v`

运行：`pnpm exec vue-tsc --noEmit`

```bash
git add ai-workspace-backend ai-workspace-web/src/api
git commit -m "fix(ratelimit): 使用服务端模型执行配额控制"
```

### 任务 9：清理旧入口、格式化并执行跨服务验收

**文件：**
- 修改：前述任务涉及的所有 Go 文件
- 修改：`ai-workspace-backend/AGENTS.md`（仅当公开契约或新任务机制需要说明）
- 修改：`ai-service` 受影响的内部请求模型和测试（仅当契约检查证明需要）

- [ ] **步骤 1：扫描旧架构入口和敏感输出**

运行：

```bash
rg -n 'database\.DB|repo\.DB\(\)|llm_config.*Error|io\.ReadAll' ai-workspace-backend/internal -g '*.go' -g '!*_test.go'
rg -n 'ai-workspace-jwt-secret-change-in-production|minioadmin' ai-workspace-backend/config.docker.yaml
```

预期：不存在直接 DB、原始错误泄露、无界公开请求读取或可工作默认密钥；合理的受限 `ReadAll` 必须紧邻 `LimitReader` 并有测试。

- [ ] **步骤 2：格式化全部 Go 变更并验证无残留**

运行：`gofmt -w ai-workspace-backend`

运行：`gofmt -l ai-workspace-backend`

预期：无输出。

- [ ] **步骤 3：执行后端完整验证**

```bash
cd ai-workspace-backend
go vet ./...
go test ./...
go build ./...
```

预期：全部退出码 0。

- [ ] **步骤 4：执行跨服务契约验证**

```bash
cd ai-workspace-web
pnpm run openapi:check
pnpm exec vue-tsc --noEmit
pnpm test
pnpm build
```

若 AI Runtime 契约有变化：

```bash
cd ai-service
uv sync --frozen
uv run python -m unittest discover -s tests
uv run python -c "import main; print('routes:', len(main.app.routes))"
```

- [ ] **步骤 5：核对差异与敏感文件**

运行：`git diff --check && git status --short && git diff --stat`

预期：只包含计划内文件，无 `.env`、凭据、日志、数据库导出或构建产物。

- [ ] **步骤 6：提交最终清理**

```bash
git add ai-workspace-backend ai-workspace-web openapi ai-workspace ai-service
git commit -m "refactor(backend): 完成安全加固与架构收敛"
```

### 任务 10：最终规格与代码质量审查

**文件：**
- 审查：本分支相对 `main` 的全部差异

- [ ] **步骤 1：逐条映射设计规格到提交和测试**

建立检查表，确认 migration、repository、认证、Workflow、KB 任务、FastAPI/SSE、Webhook/上传、模型限流和跨服务契约均有实现与测试证据。

- [ ] **步骤 2：请求规格合规审查**

审查者只检查是否完整实现规格、是否存在越界功能。发现缺口交回对应实现者修复并重新审查。

- [ ] **步骤 3：请求代码质量审查**

在规格审查通过后检查安全、并发、事务、错误处理、测试有效性和可维护性。所有重要问题修复后重新执行任务 9 的完整验证。

- [ ] **步骤 4：使用 `finishing-a-development-branch` 完成分支交付**

不得在未通过最终验证时合并、推送或声明完成。
