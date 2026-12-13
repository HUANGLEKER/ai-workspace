package service

import (
	"context"
	"encoding/json"
	"errors"
	"testing"
	"time"

	"github.com/aiworkspace/backend/internal/common"
	"github.com/aiworkspace/backend/internal/model"
)

func createWorkflowServiceFixture(t *testing.T, definition string) (*WorkflowService, *fakeAI, *model.Workflow) {
	t.Helper()
	db := newTestDB(t)
	if err := db.Create(&model.ChatModel{ModelName: "workflow-model", Enabled: 1}).Error; err != nil {
		t.Fatal(err)
	}
	ai := &fakeAI{}
	svc := NewWorkflowService(db, ai)
	workflow := &model.Workflow{
		Name:       "reliable workflow",
		Definition: definition,
		Model:      "workflow-model",
		Enabled:    1,
	}
	workflow.CreateBy = 10
	if err := db.Create(workflow).Error; err != nil {
		t.Fatalf("create workflow: %v", err)
	}
	return svc, ai, workflow
}

func TestWorkflowServiceStartsIdempotentRunWithoutCallingRuntime(t *testing.T) {
	svc, ai, workflow := createWorkflowServiceFixture(t, `{"edges":[],"nodes":[{"data":{},"id":"start","type":"start"}]}`)
	memoryContext := []MemoryReference{{MemoryID: 7, MemoryType: "FACT", ScopeType: "workflow", ScopeID: workflow.ID, Title: "title", Content: "remember me", Score: 0.9}}

	run, err := svc.StartRun(context.Background(), StartWorkflowRunRequest{
		WorkflowID: workflow.ID, UserID: 10, IdempotencyKey: "workflow-start-1",
		Input: "hello", UseMemory: true, MemoryContext: memoryContext,
	})
	if err != nil {
		t.Fatalf("start run: %v", err)
	}
	if run.Status != model.WorkflowRunStatusPending || run.Generation != 1 {
		t.Fatalf("run status=%s generation=%d", run.Status, run.Generation)
	}
	if len(ai.calls) != 0 {
		t.Fatalf("StartRun called Runtime: %v", ai.calls)
	}

	operation := &model.AsyncOperation{FenceToken: 3}
	operation.ID = 99
	request := workflowRuntimeRequestFrom(run, operation)
	if request.DefinitionSnapshot != run.DefinitionSnapshot {
		t.Fatalf("runtime definition snapshot=%q", request.DefinitionSnapshot)
	}
	if request.Model != workflow.Model {
		t.Fatalf("runtime model=%q", request.Model)
	}
	if len(request.MemoryContext) != 1 || request.MemoryContext[0].Content != "remember me" {
		t.Fatalf("runtime memory context=%+v", request.MemoryContext)
	}
	var inputs map[string]any
	if err := json.Unmarshal(request.Inputs, &inputs); err != nil {
		t.Fatalf("decode runtime inputs: %v", err)
	}
	if inputs["prompt"] != "hello" {
		t.Fatalf("runtime inputs=%v", inputs)
	}

	originalSnapshot := run.DefinitionSnapshot
	workflow.Definition = `{"nodes":[{"id":"changed","type":"end"}],"edges":[]}`
	if err := svc.repo.Save(workflow); err != nil {
		t.Fatalf("update workflow: %v", err)
	}
	stored, err := svc.GetRun(run.ID, 10)
	if err != nil {
		t.Fatalf("get run: %v", err)
	}
	if stored.DefinitionSnapshot != originalSnapshot {
		t.Fatalf("definition snapshot changed: %s", stored.DefinitionSnapshot)
	}
}

func TestWorkflowServiceReturnsExistingRunForRepeatedKey(t *testing.T) {
	svc, ai, workflow := createWorkflowServiceFixture(t, `{"nodes":[],"edges":[]}`)
	req := StartWorkflowRunRequest{
		WorkflowID: workflow.ID, UserID: 10, IdempotencyKey: "workflow-repeat",
		Input: "same", UseMemory: false,
	}

	first, err := svc.StartRun(context.Background(), req)
	if err != nil {
		t.Fatalf("first start: %v", err)
	}
	second, err := svc.StartRun(context.Background(), req)
	if err != nil {
		t.Fatalf("second start: %v", err)
	}
	if second.ID != first.ID {
		t.Fatalf("run IDs differ: first=%d second=%d", first.ID, second.ID)
	}
	if len(ai.calls) != 0 {
		t.Fatalf("StartRun called Runtime: %v", ai.calls)
	}
}

func TestWorkflowServiceReturnsExistingRunWhenResolvedContextChanges(t *testing.T) {
	svc, _, workflow := createWorkflowServiceFixture(t, `{"nodes":[],"edges":[]}`)
	req := StartWorkflowRunRequest{
		WorkflowID: workflow.ID, UserID: 10, IdempotencyKey: "workflow-context-repeat",
		Input: "same", UseMemory: true,
		MemoryContext: []MemoryReference{{MemoryID: 1, Content: "first snapshot"}},
	}
	first, err := svc.StartRun(context.Background(), req)
	if err != nil {
		t.Fatalf("first start: %v", err)
	}
	req.MemoryContext = []MemoryReference{{MemoryID: 2, Content: "newly recalled context"}}
	second, err := svc.StartRun(context.Background(), req)
	if err != nil {
		t.Fatalf("repeated start: %v", err)
	}
	if second.ID != first.ID || second.Input != first.Input {
		t.Fatalf("repeated request replaced snapshot: first=%d second=%d", first.ID, second.ID)
	}
}

func TestWorkflowServiceReturnsExistingRunAfterDefinitionBecomesInvalid(t *testing.T) {
	svc, _, workflow := createWorkflowServiceFixture(t, `{"nodes":[],"edges":[]}`)
	req := StartWorkflowRunRequest{
		WorkflowID: workflow.ID, UserID: 10, IdempotencyKey: "workflow-definition-repeat",
		Input: "same", UseMemory: false,
	}
	first, err := svc.StartRun(context.Background(), req)
	if err != nil {
		t.Fatalf("first start: %v", err)
	}
	workflow.Definition = `{invalid`
	if err := svc.repo.Save(workflow); err != nil {
		t.Fatalf("invalidate workflow definition: %v", err)
	}
	second, err := svc.StartRun(context.Background(), req)
	if err != nil {
		t.Fatalf("repeated start: %v", err)
	}
	if second.ID != first.ID || second.DefinitionSnapshot != first.DefinitionSnapshot {
		t.Fatalf("repeated request did not return original run: first=%d second=%d", first.ID, second.ID)
	}
}

func TestWorkflowServiceRejectsKeyReuseWithDifferentInput(t *testing.T) {
	svc, _, workflow := createWorkflowServiceFixture(t, `{"nodes":[],"edges":[]}`)
	base := StartWorkflowRunRequest{WorkflowID: workflow.ID, UserID: 10, IdempotencyKey: "workflow-conflict", Input: "first"}
	if _, err := svc.StartRun(context.Background(), base); err != nil {
		t.Fatalf("first start: %v", err)
	}
	base.Input = "different"
	_, err := svc.StartRun(context.Background(), base)
	assertBizCode(t, err, common.CodeConflict)
}

func TestWorkflowServiceRejectsUnsupportedReliableControlFlow(t *testing.T) {
	tests := []struct {
		name       string
		definition string
	}{
		{name: "parallel", definition: `{"nodes":[{"id":"parallel-1","type":"parallel"}],"edges":[]}`},
		{name: "loop", definition: `{"nodes":[{"id":"loop-1","type":"loop"}],"edges":[]}`},
		{name: "retry child", definition: `{"nodes":[{"id":"retry-1","type":"retry","data":{"node":{"id":"child","type":"parallel"}}}],"edges":[]}`},
		{name: "nested approval", definition: `{"nodes":[{"id":"r","type":"retry","data":{"node":{"type":"retry","data":{"node":{"data":{"kind":"approval"}}}}}}]}`},
		{name: "nested wait", definition: `{"nodes":[{"id":"r","type":"retry","data":{"node":{"type":"wait"}}}]}`},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			svc, ai, workflow := createWorkflowServiceFixture(t, tt.definition)
			_, err := svc.StartRun(context.Background(), StartWorkflowRunRequest{
				WorkflowID: workflow.ID, UserID: 10, IdempotencyKey: "unsupported-" + tt.name, Input: "hello",
			})
			assertBizCode(t, err, common.CodeBadRequest)
			if len(ai.calls) != 0 {
				t.Fatalf("unsupported definition called Runtime: %v", ai.calls)
			}
		})
	}
}

func TestWorkflowServiceRejectsReliableControlFlowCycle(t *testing.T) {
	svc, ai, workflow := createWorkflowServiceFixture(t, `{
		"nodes":[
			{"id":"start","type":"start"},
			{"id":"write","type":"http","data":{"method":"POST","url":"https://example.test"}}
		],
		"edges":[
			{"source":"start","target":"write"},
			{"source":"write","target":"start"}
		]
	}`)
	_, err := svc.StartRun(context.Background(), StartWorkflowRunRequest{
		WorkflowID: workflow.ID, UserID: 10, IdempotencyKey: "cyclic-workflow", Input: "hello",
	})
	assertBizCode(t, err, common.CodeBadRequest)
	if len(ai.calls) != 0 {
		t.Fatalf("cyclic definition called Runtime: %v", ai.calls)
	}
}

func TestWorkflowServiceWebhookRunRemainsSynchronous(t *testing.T) {
	svc, ai, workflow := createWorkflowServiceFixture(t, `{ "nodes": [], "edges": [] }`)
	ai.postData = json.RawMessage(`{"status":"completed","outputs":{"vars":{}}}`)

	result, err := svc.RunWebhook(context.Background(), workflow.ID, 10, "hello", "webhook-key")
	if err != nil {
		t.Fatalf("legacy run: %v", err)
	}
	if len(ai.calls) != 1 || ai.calls[0] != "/workflow/run" {
		t.Fatalf("legacy Runtime calls=%v", ai.calls)
	}
	if result.ID == 0 || result.Output != string(ai.postData) || result.IdempotencyKey != "webhook-key" {
		t.Fatalf("legacy result=%v", result)
	}
	stored, err := svc.GetRun(result.ID, 10)
	if err != nil {
		t.Fatal(err)
	}
	const snapshot = `{"edges":[],"nodes":[]}`
	if stored.IdempotencyKey != "webhook-key" || stored.RequestHash != workflowRequestHash(`{"prompt":"hello"}`) ||
		stored.DefinitionSnapshot != snapshot || stored.DefinitionHash != workflowDefinitionHash(snapshot) ||
		ai.lastRequest(t).Body.(map[string]any)["definition"] != snapshot {
		t.Fatal("webhook key, hashes or dispatched definition do not match the persisted snapshot")
	}
}

func TestWebhookRejectsInvalidSnapshotAndMissingDeliveryKey(t *testing.T) {
	for _, tc := range []struct{ definition, key string }{{`{invalid`, "event"}, {`{"nodes":[]}`, " "}} {
		svc, ai, workflow := createWorkflowServiceFixture(t, tc.definition)
		run, err := svc.RunWebhook(context.Background(), workflow.ID, 10, "input", tc.key)
		assertBizCode(t, err, common.CodeBadRequest)
		if run != nil || ai.callCount() != 0 {
			t.Fatal("invalid delivery should fail before run creation or dispatch")
		}
	}
}

func TestWorkflowApprovalRequiresAssignedApprover(t *testing.T) {
	db := newTestDB(t)
	svc := NewWorkflowService(db, &fakeAI{})
	run := &model.WorkflowRun{WorkflowID: 1, UserID: 10, Generation: 1, Status: model.WorkflowRunStatusApprovalRequired}
	if err := db.Create(run).Error; err != nil {
		t.Fatalf("create run: %v", err)
	}
	approval := &model.WorkflowApproval{RunID: run.ID, NodeID: "approval-1", ApproverID: 20, Status: model.WorkflowApprovalStatusPending}
	if err := db.Create(approval).Error; err != nil {
		t.Fatalf("create approval: %v", err)
	}

	err := svc.Approve(approval.ID, 10, "self approve")
	assertBizCode(t, err, common.CodeNotFound)
	if err := svc.Approve(approval.ID, 20, "approved"); err != nil {
		t.Fatalf("assigned approver was rejected: %v", err)
	}
	stored, err := svc.GetRun(run.ID, 10)
	if err != nil {
		t.Fatalf("reload run: %v", err)
	}
	if stored.Status != model.WorkflowRunStatusDispatching || stored.Generation != 2 {
		t.Fatalf("run status=%s generation=%d", stored.Status, stored.Generation)
	}
	var operations int64
	if err := db.Model(&model.AsyncOperation{}).Where("aggregate_type = ? AND aggregate_id = ? AND operation_type = ?", model.AsyncAggregateWorkflowRun, run.ID, model.WorkflowOperationRunResume).Count(&operations).Error; err != nil {
		t.Fatalf("count resume operations: %v", err)
	}
	if operations != 1 {
		t.Fatalf("resume operation count=%d", operations)
	}
}

func TestWorkflowApprovalTransitionOnlySucceedsOnce(t *testing.T) {
	db := newTestDB(t)
	svc := NewWorkflowService(db, &fakeAI{})
	run := &model.WorkflowRun{WorkflowID: 1, UserID: 10, Generation: 1, Status: model.WorkflowRunStatusApprovalRequired}
	if err := db.Create(run).Error; err != nil {
		t.Fatalf("create run: %v", err)
	}
	approval := &model.WorkflowApproval{RunID: run.ID, NodeID: "approval-1", ApproverID: 20, Status: model.WorkflowApprovalStatusPending}
	if err := db.Create(approval).Error; err != nil {
		t.Fatalf("create approval: %v", err)
	}

	if err := svc.Approve(approval.ID, 20, "approved"); err != nil {
		t.Fatalf("first decision: %v", err)
	}
	err := svc.Reject(approval.ID, 20, "late rejection")
	assertBizCode(t, err, common.CodeConflict)
	var stored model.WorkflowApproval
	if err := db.First(&stored, approval.ID).Error; err != nil {
		t.Fatalf("reload approval: %v", err)
	}
	if stored.Status != model.WorkflowApprovalStatusApproved {
		t.Fatalf("status=%s", stored.Status)
	}
}

func TestWorkflowRejectionFailsRun(t *testing.T) {
	db := newTestDB(t)
	svc := NewWorkflowService(db, &fakeAI{})
	run := &model.WorkflowRun{WorkflowID: 1, UserID: 10, Generation: 1, Status: model.WorkflowRunStatusApprovalRequired}
	if err := db.Create(run).Error; err != nil {
		t.Fatalf("create run: %v", err)
	}
	approval := &model.WorkflowApproval{RunID: run.ID, NodeID: "approval-1", ApproverID: 20, Status: model.WorkflowApprovalStatusPending}
	if err := db.Create(approval).Error; err != nil {
		t.Fatalf("create approval: %v", err)
	}
	if err := svc.Reject(approval.ID, 20, "rejected"); err != nil {
		t.Fatalf("reject: %v", err)
	}
	stored, err := svc.GetRun(run.ID, 10)
	if err != nil {
		t.Fatalf("reload run: %v", err)
	}
	if stored.Status != model.WorkflowRunStatusFailed || stored.ErrorCode != "APPROVAL_REJECTED" {
		t.Fatalf("run status=%s errorCode=%s", stored.Status, stored.ErrorCode)
	}
}

func TestWorkflowServiceInternalRunAssignsUniqueIdempotencyKeysAndChecksEnabled(t *testing.T) {
	svc, ai, workflow := createWorkflowServiceFixture(t, `{"nodes":[],"edges":[]}`)
	ai.postData = json.RawMessage(`{"status":"completed","outputs":{"result":"ok","vars":{}}}`)

	// The fallback applies only to internal records. Webhooks require a stable event key.
	run1 := &model.WorkflowRun{WorkflowID: workflow.ID, UserID: 10}
	run2 := &model.WorkflowRun{WorkflowID: workflow.ID, UserID: 10}
	for _, run := range []*model.WorkflowRun{run1, run2} {
		if err := svc.repo.CreateRun(run); err != nil {
			t.Fatal(err)
		}
	}
	if run1.IdempotencyKey == "" || run2.IdempotencyKey == "" || run1.IdempotencyKey == run2.IdempotencyKey {
		t.Fatalf("expected distinct non-empty idempotency keys, got %q and %q", run1.IdempotencyKey, run2.IdempotencyKey)
	}

	workflow.Enabled = 0
	if err := svc.repo.Save(workflow); err != nil {
		t.Fatal(err)
	}
	_, err := svc.RunWebhook(context.Background(), workflow.ID, 10, "disabled", "webhook-disabled")
	assertBizCode(t, err, common.CodeBadRequest)
	_, err = svc.StartRun(context.Background(), StartWorkflowRunRequest{WorkflowID: workflow.ID, UserID: 10, IdempotencyKey: "reliable-disabled"})
	assertBizCode(t, err, common.CodeBadRequest)
	if ai.callCount() != 0 {
		t.Fatal("disabled workflow dispatched")
	}
}

func TestModelProviderOverrideRequiresBothURLAndKeyAndAgentRejectsDisabledModel(t *testing.T) {
	db := newTestDB(t)
	chatSvc := NewChatService(db, &fakeAI{})
	if err := chatSvc.AddModel(&model.ChatModel{ModelName: "partial-url", Provider: "openai", ApiUrl: "https://api.example.com/v1", Enabled: 1}); err != nil {
		t.Fatal(err)
	}
	if err := chatSvc.AddModel(&model.ChatModel{ModelName: "partial-key", Provider: "openai", ApiKey: "sk-secret", Enabled: 1}); err != nil {
		t.Fatal(err)
	}
	if err := chatSvc.RequireEnabledModel("partial-url"); err == nil {
		t.Fatal("expected RequireEnabledModel with ApiUrl only to fail")
	}
	if err := chatSvc.RequireEnabledModel("partial-key"); err == nil {
		t.Fatal("expected RequireEnabledModel with ApiKey only to fail")
	}

	agentSvc := NewAgentService(db, &fakeAI{})
	agent := &model.Agent{UserOwnedModel: model.UserOwnedModel{CreateBy: 10}, Name: "bound", Model: "missing-model", Enabled: 1}
	if err := db.Create(agent).Error; err != nil {
		t.Fatal(err)
	}
	if _, err := agentSvc.BuildRunBody(agent.ID, 10, "hi", "s1", false, nil); err == nil {
		t.Fatal("expected missing/disabled agent model to be rejected")
	}
	partialAgent := &model.Agent{UserOwnedModel: model.UserOwnedModel{CreateBy: 10}, Name: "partial", Model: "partial-url", Enabled: 1}
	if err := db.Create(partialAgent).Error; err != nil {
		t.Fatal(err)
	}
	if _, err := agentSvc.BuildRunBody(partialAgent.ID, 10, "hi", "s1", false, nil); err == nil {
		t.Fatal("expected partial provider override in AgentService.BuildRunBody to be rejected")
	}
}

func TestTokenUsageFromAgentStepsMarksUnknownWhenStepsEmptyOrNull(t *testing.T) {
	if u := TokenUsageFromAgentSteps(nil); !u.UsageUnknown {
		t.Fatalf("empty steps must be UsageUnknown, got %+v", u)
	}
	if u := TokenUsageFromAgentSteps([]model.AgentRunStep{{TokenUsage: "null"}}); !u.UsageUnknown {
		t.Fatalf("null step usage must be UsageUnknown, got %+v", u)
	}
	known := TokenUsageFromAgentSteps([]model.AgentRunStep{{TokenUsage: `{"prompt_tokens":12,"completion_tokens":8,"total_tokens":20}`}})
	if known.UsageUnknown || known.PromptTokens != 12 || known.CompletionTokens != 8 || known.TotalTokens != 20 {
		t.Fatalf("unexpected known usage: %+v", known)
	}
}

func TestWebhookLateResponsesCannotReplaceCancelledRun(t *testing.T) {
	for _, lateErr := range []error{nil, errors.New("timeout")} {
		svc, ai, w := createWorkflowServiceFixture(t, `{"nodes":[],"edges":[]}`)
		ai.postData = json.RawMessage(`{"status":"completed","outputs":{"vars":{"a":1}}}`)
		ai.postErr = lateErr
		ai.sendBlock = make(chan struct{})
		result := make(chan *model.WorkflowRun, 1)
		go func() { r, _ := svc.RunWebhook(context.Background(), w.ID, 10, "input", "key"); result <- r }()
		if !ai.waitStarted(1, time.Second) {
			close(ai.sendBlock)
			t.Fatal("dispatch missing")
		}
		run, err := svc.repo.FindRunByIdempotency(context.Background(), w.ID, 10, "key")
		if err != nil {
			close(ai.sendBlock)
			t.Fatal(err)
		}
		err = svc.CancelRun(run.ID, 10)
		close(ai.sendBlock)
		if err != nil {
			t.Fatal(err)
		}
		got := <-result
		if got.Status != "CANCELLED" || got.Generation != run.Generation+1 {
			t.Fatal(got)
		}
		steps, err := svc.ListRunSteps(run.ID, 10)
		if err != nil || len(steps) > 0 {
			t.Fatal(steps, err)
		}
	}
}
