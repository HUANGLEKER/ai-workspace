package service

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strconv"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"gorm.io/gorm"

	"github.com/aiworkspace/backend/internal/model"
	"github.com/aiworkspace/backend/internal/repository"
	"github.com/aiworkspace/backend/pkg/fastapi"
)

type fakeWorkflowRuntime struct {
	mu        sync.Mutex
	responses []json.RawMessage
	err       error
	block     chan struct{}
	started   chan struct{}
	requests  []map[string]any
	cancelled atomic.Bool
}

func (f *fakeWorkflowRuntime) PostForDataOnce(ctx context.Context, path string, body any) (json.RawMessage, error) {
	encoded, err := json.Marshal(body)
	if err != nil {
		return nil, err
	}
	var request map[string]any
	if err := json.Unmarshal(encoded, &request); err != nil {
		return nil, err
	}
	f.mu.Lock()
	f.requests = append(f.requests, request)
	started := f.started
	f.started = nil
	f.mu.Unlock()
	if started != nil {
		close(started)
	}
	if path != "/workflow/run" {
		return nil, fmt.Errorf("unexpected path %s", path)
	}
	if f.block != nil {
		select {
		case <-f.block:
		case <-ctx.Done():
			f.cancelled.Store(true)
			return nil, ctx.Err()
		}
	}
	if f.err != nil {
		return nil, f.err
	}
	f.mu.Lock()
	defer f.mu.Unlock()
	if len(f.responses) == 0 {
		return nil, errors.New("missing fake runtime response")
	}
	response := f.responses[0]
	f.responses = f.responses[1:]
	return response, nil
}

func (f *fakeWorkflowRuntime) requestCount() int {
	f.mu.Lock()
	defer f.mu.Unlock()
	return len(f.requests)
}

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

func TestKBAndWorkflowConsumersShareLifecycleWithoutClaimingEachOthersOperations(t *testing.T) {
	db := newConsumerTestDB(t)
	kbAI := &fakeAI{}
	kbService := NewKBService(db, kbAI, &fakeStore{})
	kb := mustCreateKB(t, kbService, userA)
	document := mustCreateDoc(t, kbService, kb.ID, model.DocStatusPending)
	kbAI.postData = successfulBuild(document)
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
		AggregateType:  "KB_DOCUMENT",
		AggregateID:    document.ID,
		OperationType:  model.KBOperationDocumentBuild,
		IdempotencyKey: "joint-lifecycle-kb-build",
		Payload:        string(payload),
		MaxAttempts:    1,
		NextRunAt:      time.Now().Add(-time.Minute),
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
	t.Cleanup(func() {
		cancel()
		kbConsumer.Stop()
		workflowConsumer.Stop()
	})

	var storedKBOperation model.AsyncOperation
	var storedWorkflowOperation model.AsyncOperation
	deadline := time.Now().Add(2 * time.Second)
	for time.Now().Before(deadline) {
		kbErr := db.First(&storedKBOperation, kbOperation.ID).Error
		workflowErr := db.First(&storedWorkflowOperation, workflowOperation.ID).Error
		if kbErr == nil && workflowErr == nil &&
			storedKBOperation.Status == model.AsyncOperationStatusSucceeded &&
			storedWorkflowOperation.Status == model.AsyncOperationStatusSucceeded {
			break
		}
		time.Sleep(10 * time.Millisecond)
	}
	if storedKBOperation.Status != model.AsyncOperationStatusSucceeded ||
		storedWorkflowOperation.Status != model.AsyncOperationStatusSucceeded {
		var storedDocument model.KbDocument
		documentErr := db.First(&storedDocument, document.ID).Error
		t.Fatalf(
			"operation statuses KB=%s KB error=%q Workflow=%s Workflow error=%q document status=%s document error=%v KB calls=%d",
			storedKBOperation.Status,
			storedKBOperation.LastError,
			storedWorkflowOperation.Status,
			storedWorkflowOperation.LastError,
			storedDocument.Status,
			documentErr,
			kbAI.callCount(),
		)
	}

	cancel()
	stopped := make(chan struct{})
	go func() {
		var waitGroup sync.WaitGroup
		waitGroup.Add(2)
		go func() {
			defer waitGroup.Done()
			kbConsumer.Stop()
		}()
		go func() {
			defer waitGroup.Done()
			workflowConsumer.Stop()
		}()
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

func (f *fakeWorkflowRuntime) lastRequest(t *testing.T) map[string]any {
	t.Helper()
	f.mu.Lock()
	defer f.mu.Unlock()
	if len(f.requests) == 0 {
		t.Fatal("runtime captured no request")
	}
	return f.requests[len(f.requests)-1]
}

func createWorkflowConsumerRun(t *testing.T, db *gorm.DB) (*model.WorkflowRun, *model.AsyncOperation) {
	t.Helper()
	workflow := &model.Workflow{
		UserOwnedModel: model.UserOwnedModel{CreateBy: 42},
		Name:           "consumer-test",
		Definition:     `{"nodes":[{"id":"node-1","type":"start"}]}`,
		Enabled:        1,
	}
	if err := db.Create(workflow).Error; err != nil {
		t.Fatalf("create workflow: %v", err)
	}
	run, _, err := repository.NewReliableWorkflowRepository(db).CreateOrGetRun(context.Background(), repository.CreateWorkflowRunRequest{
		WorkflowID:         workflow.ID,
		UserID:             42,
		IdempotencyKey:     fmt.Sprintf("consumer-run-%d", workflow.ID),
		RequestHash:        "sha256:request",
		DefinitionHash:     "sha256:definition",
		DefinitionSnapshot: workflow.Definition,
		Input:              `{"prompt":"hello"}`,
	})
	if err != nil {
		t.Fatalf("create workflow run: %v", err)
	}
	var operation model.AsyncOperation
	if err := db.Where("aggregate_type = ? AND aggregate_id = ?", model.AsyncAggregateWorkflowRun, run.ID).First(&operation).Error; err != nil {
		t.Fatalf("find workflow operation: %v", err)
	}
	return run, &operation
}

func TestWorkflowConsumerClaimsOnlyWorkflowOperations(t *testing.T) {
	db := newTestDB(t)
	run, _ := createWorkflowConsumerRun(t, db)
	kbOperation, err := repository.NewAsyncOperationRepository(db).CreateOrGet(context.Background(), &model.AsyncOperation{
		AggregateType: "KB_DOCUMENT", AggregateID: 99, OperationType: model.KBOperationDocumentBuild,
		IdempotencyKey: "workflow-consumer-must-ignore-kb", Payload: `{}`, MaxAttempts: 1, NextRunAt: time.Now().Add(-time.Minute),
	})
	if err != nil {
		t.Fatal(err)
	}
	runtime := &fakeWorkflowRuntime{responses: []json.RawMessage{json.RawMessage(`{"status":"SUCCEEDED","checkpoint":{},"steps":[],"output":{}}`)}}
	consumer := NewWorkflowAsyncOperationConsumer(db, runtime)

	if !consumer.ProcessNext(context.Background()) {
		t.Fatal("consumer must claim workflow operation")
	}
	if runtime.requestCount() != 1 {
		t.Fatalf("runtime requests=%d", runtime.requestCount())
	}
	var storedKB model.AsyncOperation
	if err := db.First(&storedKB, kbOperation.ID).Error; err != nil || storedKB.Status != model.AsyncOperationStatusPending {
		t.Fatalf("KB operation=%+v err=%v", storedKB, err)
	}
	var storedRun model.WorkflowRun
	if err := db.First(&storedRun, run.ID).Error; err != nil || storedRun.Status != model.WorkflowRunStatusSucceeded {
		t.Fatalf("workflow run=%+v err=%v", storedRun, err)
	}
}

func TestWorkflowConsumerDispatchesCheckpointAndCreatesResume(t *testing.T) {
	db := newTestDB(t)
	run, operation := createWorkflowConsumerRun(t, db)
	runtime := &fakeWorkflowRuntime{responses: []json.RawMessage{json.RawMessage(`{
		"status":"CHECKPOINTED",
		"checkpoint":{"next_node_id":"node-2","variables":{},"completed_nodes":["node-1"],"resume_input":{}},
		"steps":[],
		"output":{}
	}`)}}
	consumer := NewWorkflowAsyncOperationConsumer(db, runtime)

	if !consumer.ProcessNext(context.Background()) {
		t.Fatal("consumer must process dispatch")
	}
	request := runtime.lastRequest(t)
	if request["run_id"] != fmt.Sprint(run.ID) || request["operation_id"] != fmt.Sprint(operation.ID) || request["generation"] != float64(1) || request["fencing_token"] != float64(1) || request["definition_hash"] != run.DefinitionHash {
		t.Fatalf("runtime request=%v", request)
	}
	var storedRun model.WorkflowRun
	if err := db.First(&storedRun, run.ID).Error; err != nil {
		t.Fatal(err)
	}
	if storedRun.Status != model.WorkflowRunStatusDispatching || storedRun.Generation != 2 || storedRun.Checkpoint == "" {
		t.Fatalf("run after checkpoint=%+v", storedRun)
	}
	var storedOperation model.AsyncOperation
	if err := db.First(&storedOperation, operation.ID).Error; err != nil || storedOperation.Status != model.AsyncOperationStatusSucceeded {
		t.Fatalf("dispatch operation=%+v err=%v", storedOperation, err)
	}
	var resumeCount int64
	if err := db.Model(&model.AsyncOperation{}).Where("aggregate_id = ? AND operation_type = ? AND status = ?", run.ID, model.WorkflowOperationRunResume, model.AsyncOperationStatusPending).Count(&resumeCount).Error; err != nil || resumeCount != 1 {
		t.Fatalf("resume count=%d err=%v", resumeCount, err)
	}
}

func TestWorkflowConsumerCommitsWaitAndDueWake(t *testing.T) {
	db := newTestDB(t)
	run, _ := createWorkflowConsumerRun(t, db)
	wakeAt := time.Now().Add(-time.Second).UTC().Format(time.RFC3339Nano)
	runtime := &fakeWorkflowRuntime{responses: []json.RawMessage{
		json.RawMessage(fmt.Sprintf(`{"status":"WAITING","checkpoint":{"next_node_id":"node-2"},"steps":[],"wake_at":%q}`, wakeAt)),
		json.RawMessage(`{"status":"SUCCEEDED","checkpoint":{},"steps":[],"output":{"done":true}}`),
	}}
	consumer := NewWorkflowAsyncOperationConsumer(db, runtime)

	if !consumer.ProcessNext(context.Background()) {
		t.Fatal("consumer must process wait result")
	}
	var waiting model.WorkflowRun
	if err := db.First(&waiting, run.ID).Error; err != nil || waiting.Status != model.WorkflowRunStatusWaiting || waiting.Generation != 2 || waiting.WakeAt == nil {
		t.Fatalf("waiting run=%+v err=%v", waiting, err)
	}
	if !consumer.ProcessNext(context.Background()) {
		t.Fatal("consumer must process due wake")
	}
	var succeeded model.WorkflowRun
	if err := db.First(&succeeded, run.ID).Error; err != nil || succeeded.Status != model.WorkflowRunStatusSucceeded {
		t.Fatalf("woken run=%+v err=%v", succeeded, err)
	}
	if runtime.requestCount() != 2 {
		t.Fatalf("runtime requests=%d", runtime.requestCount())
	}
}

type workflowRenewFailRepository struct {
	repository.AsyncOperationRepository
	renewed atomic.Bool
}

func (r *workflowRenewFailRepository) RenewLease(context.Context, int64, string, int64, time.Time) error {
	r.renewed.Store(true)
	return errors.New("lease lost")
}

type workflowStartErrorRepository struct {
	repository.ReliableWorkflowRepository
	err error
}

func (r *workflowStartErrorRepository) StartClaimedOperation(context.Context, repository.WorkflowOperationLease) (*model.WorkflowRun, error) {
	return nil, r.err
}

func TestWorkflowConsumerReschedulesTransientStartError(t *testing.T) {
	db := newTestDB(t)
	run, operation := createWorkflowConsumerRun(t, db)
	runtime := &fakeWorkflowRuntime{}
	consumer := NewWorkflowAsyncOperationConsumer(db, runtime)
	consumer.runs = &workflowStartErrorRepository{
		ReliableWorkflowRepository: repository.NewReliableWorkflowRepository(db),
		err:                        errors.New("database temporarily unavailable"),
	}

	if !consumer.ProcessNext(context.Background()) {
		t.Fatal("consumer must claim operation before transient start error")
	}
	if runtime.requestCount() != 0 {
		t.Fatalf("runtime requests=%d", runtime.requestCount())
	}
	var storedOperation model.AsyncOperation
	if err := db.First(&storedOperation, operation.ID).Error; err != nil {
		t.Fatal(err)
	}
	if storedOperation.Status != model.AsyncOperationStatusFailed || storedOperation.FinishedAt != nil || !storedOperation.NextRunAt.After(time.Now()) {
		t.Fatalf("transient start error operation=%+v", storedOperation)
	}
	var storedRun model.WorkflowRun
	if err := db.First(&storedRun, run.ID).Error; err != nil || storedRun.Status != model.WorkflowRunStatusPending {
		t.Fatalf("run after transient start error=%+v err=%v", storedRun, err)
	}
}

type workflowStepLookupErrorRepository struct {
	repository.ReliableWorkflowRepository
	err error
}

func (r *workflowStepLookupErrorRepository) ListRunSteps(context.Context, int64, int64) ([]model.WorkflowRunStep, error) {
	return nil, r.err
}

func TestWorkflowConsumerDoesNotFailFinalAttemptWhenStepLookupFails(t *testing.T) {
	db := newTestDB(t)
	run, operation := createWorkflowConsumerRun(t, db)
	if err := db.Model(&model.AsyncOperation{}).Where("id = ?", operation.ID).
		Update("attempts", gorm.Expr("max_attempts - 1")).Error; err != nil {
		t.Fatal(err)
	}
	runtime := &fakeWorkflowRuntime{err: &fastapi.Error{Path: "/workflow/run", Err: errors.New("connection reset")}}
	consumer := NewWorkflowAsyncOperationConsumer(db, runtime)
	consumer.runs = &workflowStepLookupErrorRepository{
		ReliableWorkflowRepository: repository.NewReliableWorkflowRepository(db),
		err:                        errors.New("step lookup unavailable"),
	}

	if !consumer.ProcessNext(context.Background()) {
		t.Fatal("consumer must process final uncertain transport error")
	}
	var storedRun model.WorkflowRun
	if err := db.First(&storedRun, run.ID).Error; err != nil || storedRun.Status != model.WorkflowRunStatusRunning {
		t.Fatalf("run after failed step lookup=%+v err=%v", storedRun, err)
	}
	var storedOperation model.AsyncOperation
	if err := db.First(&storedOperation, operation.ID).Error; err != nil || storedOperation.Status != model.AsyncOperationStatusRunning || storedOperation.FinishedAt != nil {
		t.Fatalf("operation after failed step lookup=%+v err=%v", storedOperation, err)
	}
}

func TestWorkflowConsumerReschedulesTransientSideEffectPreparationError(t *testing.T) {
	db := newTestDB(t)
	run, _ := createWorkflowConsumerRun(t, db)
	actionKey := "workflow:1:http-1:a1"
	runtime := &fakeWorkflowRuntime{responses: []json.RawMessage{json.RawMessage(fmt.Sprintf(`{
		"status":"CHECKPOINTED",
		"checkpoint":{"next_node_id":"http-1","prepared_actions":[%q]},
		"steps":[{"node_id":"http-1","node_type":"http","attempt":1,"action_key":%q,"capability":"IDEMPOTENT_WRITE","side_effect_status":"INTENT_RECORDED","status":"PENDING"}]
	}`, actionKey, actionKey))}}
	consumer := NewWorkflowAsyncOperationConsumer(db, runtime)
	if !consumer.ProcessNext(context.Background()) {
		t.Fatal("consumer must persist write intent")
	}
	consumer.runs = &workflowStepLookupErrorRepository{
		ReliableWorkflowRepository: repository.NewReliableWorkflowRepository(db),
		err:                        errors.New("database temporarily unavailable"),
	}

	if !consumer.ProcessNext(context.Background()) {
		t.Fatal("consumer must process transient preparation error")
	}
	var storedRun model.WorkflowRun
	if err := db.First(&storedRun, run.ID).Error; err != nil {
		t.Fatal(err)
	}
	if storedRun.Status != model.WorkflowRunStatusRunning || storedRun.ErrorCode != "" {
		t.Fatalf("run after transient preparation error=%+v", storedRun)
	}
	var resume model.AsyncOperation
	if err := db.Where("aggregate_id = ? AND operation_type = ?", run.ID, model.WorkflowOperationRunResume).First(&resume).Error; err != nil {
		t.Fatal(err)
	}
	if resume.Status != model.AsyncOperationStatusFailed || resume.FinishedAt != nil || resume.Attempts != 1 {
		t.Fatalf("resume after transient preparation error=%+v", resume)
	}
}

func TestWorkflowConsumerPreservesFinalLeaseOnTransientSideEffectPreparationError(t *testing.T) {
	db := newTestDB(t)
	run, _ := createWorkflowConsumerRun(t, db)
	actionKey := "workflow:1:http-1:a1"
	runtime := &fakeWorkflowRuntime{responses: []json.RawMessage{json.RawMessage(fmt.Sprintf(`{
		"status":"CHECKPOINTED",
		"checkpoint":{"next_node_id":"http-1","prepared_actions":[%q]},
		"steps":[{"node_id":"http-1","node_type":"http","attempt":1,"action_key":%q,"capability":"IDEMPOTENT_WRITE","side_effect_status":"INTENT_RECORDED","status":"PENDING"}]
	}`, actionKey, actionKey))}}
	consumer := NewWorkflowAsyncOperationConsumer(db, runtime)
	if !consumer.ProcessNext(context.Background()) {
		t.Fatal("consumer must persist final-attempt write intent")
	}
	if err := db.Model(&model.AsyncOperation{}).
		Where("aggregate_id = ? AND operation_type = ?", run.ID, model.WorkflowOperationRunResume).
		UpdateColumn("attempts", gorm.Expr("max_attempts - 1")).Error; err != nil {
		t.Fatal(err)
	}
	consumer.runs = &workflowStepLookupErrorRepository{
		ReliableWorkflowRepository: repository.NewReliableWorkflowRepository(db),
		err:                        errors.New("database temporarily unavailable"),
	}

	if !consumer.ProcessNext(context.Background()) {
		t.Fatal("consumer must process final transient preparation error")
	}
	var storedRun model.WorkflowRun
	if err := db.First(&storedRun, run.ID).Error; err != nil {
		t.Fatal(err)
	}
	if storedRun.Status != model.WorkflowRunStatusRunning || storedRun.ErrorCode != "" {
		t.Fatalf("run after final transient preparation error=%+v", storedRun)
	}
	var resume model.AsyncOperation
	if err := db.Where("aggregate_id = ? AND operation_type = ?", run.ID, model.WorkflowOperationRunResume).First(&resume).Error; err != nil {
		t.Fatal(err)
	}
	if resume.Status != model.AsyncOperationStatusRunning || resume.FinishedAt != nil || resume.Attempts != resume.MaxAttempts {
		t.Fatalf("final resume after transient preparation error=%+v", resume)
	}
}

func TestWorkflowConsumerDoesNotRetryDeterministicRuntimeError(t *testing.T) {
	db := newTestDB(t)
	run, operation := createWorkflowConsumerRun(t, db)
	runtime := &fakeWorkflowRuntime{err: &fastapi.Error{Path: "/workflow/run", StatusCode: 422}}
	consumer := NewWorkflowAsyncOperationConsumer(db, runtime)

	if !consumer.ProcessNext(context.Background()) {
		t.Fatal("consumer must process deterministic Runtime error")
	}
	var storedRun model.WorkflowRun
	if err := db.First(&storedRun, run.ID).Error; err != nil {
		t.Fatal(err)
	}
	if storedRun.Status != model.WorkflowRunStatusFailed || storedRun.ErrorCode != "RUNTIME_REJECTED" {
		t.Fatalf("run after deterministic Runtime error=%+v", storedRun)
	}
	var storedOperation model.AsyncOperation
	if err := db.First(&storedOperation, operation.ID).Error; err != nil {
		t.Fatal(err)
	}
	if storedOperation.Status != model.AsyncOperationStatusSucceeded || storedOperation.Attempts != 1 {
		t.Fatalf("deterministic error operation=%+v", storedOperation)
	}
}

func TestWorkflowConsumerMarksUnknownWhenWriteResponseIsMalformed(t *testing.T) {
	db := newTestDB(t)
	run, _ := createWorkflowConsumerRun(t, db)
	actionKey := "workflow:1:webhook-1:a1"
	runtime := &fakeWorkflowRuntime{responses: []json.RawMessage{
		json.RawMessage(fmt.Sprintf(`{
			"status":"CHECKPOINTED",
			"checkpoint":{"next_node_id":"webhook-1","prepared_actions":[%q]},
			"steps":[{"node_id":"webhook-1","node_type":"webhook","attempt":1,"action_key":%q,"capability":"NON_IDEMPOTENT_WRITE","side_effect_status":"INTENT_RECORDED","status":"PENDING"}]
		}`, actionKey, actionKey)),
		json.RawMessage(`{"status":"WAITING","checkpoint":{"next_node_id":"after-write"},"steps":[]}`),
	}}
	consumer := NewWorkflowAsyncOperationConsumer(db, runtime)

	if !consumer.ProcessNext(context.Background()) {
		t.Fatal("consumer must persist malformed-response write intent")
	}
	if !consumer.ProcessNext(context.Background()) {
		t.Fatal("consumer must process malformed write response")
	}
	var storedRun model.WorkflowRun
	if err := db.First(&storedRun, run.ID).Error; err != nil {
		t.Fatal(err)
	}
	if storedRun.Status != model.WorkflowRunStatusUnknown || storedRun.ErrorCode != "INVALID_RUNTIME_RESPONSE" {
		t.Fatalf("run after malformed write response=%+v", storedRun)
	}
	var step model.WorkflowRunStep
	if err := db.Where("run_id = ? AND node_id = ?", run.ID, "webhook-1").First(&step).Error; err != nil {
		t.Fatal(err)
	}
	if step.Status != model.WorkflowRunStatusUnknown || step.SideEffectStatus != model.WorkflowStepSideEffectUnknown {
		t.Fatalf("step after malformed write response=%+v", step)
	}
}

func TestWorkflowConsumerMarksUnknownWhenRuntimeFailsAfterWriteStarts(t *testing.T) {
	db := newTestDB(t)
	run, _ := createWorkflowConsumerRun(t, db)
	actionKey := "workflow:1:webhook-1:a1"
	runtime := &fakeWorkflowRuntime{responses: []json.RawMessage{
		json.RawMessage(fmt.Sprintf(`{
			"status":"CHECKPOINTED",
			"checkpoint":{"next_node_id":"webhook-1","prepared_actions":[%q]},
			"steps":[{"node_id":"webhook-1","node_type":"webhook","attempt":1,"action_key":%q,"capability":"NON_IDEMPOTENT_WRITE","side_effect_status":"INTENT_RECORDED","status":"PENDING"}]
		}`, actionKey, actionKey)),
		json.RawMessage(`{
			"status":"FAILED","checkpoint":{"next_node_id":"webhook-1"},"steps":[],
			"error":{"code":"NODE_HTTP_ERROR","message":"downstream rejected response","retryable":false,"side_effect":"UNKNOWN","node_id":"webhook-1"}
		}`),
	}}
	consumer := NewWorkflowAsyncOperationConsumer(db, runtime)

	if !consumer.ProcessNext(context.Background()) {
		t.Fatal("consumer must persist failed-response write intent")
	}
	if !consumer.ProcessNext(context.Background()) {
		t.Fatal("consumer must process Runtime failure after write starts")
	}
	var storedRun model.WorkflowRun
	if err := db.First(&storedRun, run.ID).Error; err != nil {
		t.Fatal(err)
	}
	if storedRun.Status != model.WorkflowRunStatusUnknown || storedRun.ErrorCode != "RUNTIME_WRITE_RESULT_UNKNOWN" {
		t.Fatalf("run after Runtime failure following write=%+v", storedRun)
	}
}

func TestWorkflowConsumerMarksUnknownOnRuntimeHTTPErrorAfterWriteStarts(t *testing.T) {
	db := newTestDB(t)
	run, _ := createWorkflowConsumerRun(t, db)
	actionKey := "workflow:1:webhook-1:a1"
	runtime := &fakeWorkflowRuntime{responses: []json.RawMessage{
		json.RawMessage(fmt.Sprintf(`{
			"status":"CHECKPOINTED",
			"checkpoint":{"next_node_id":"webhook-1","prepared_actions":[%q]},
			"steps":[{"node_id":"webhook-1","node_type":"webhook","attempt":1,"action_key":%q,"capability":"NON_IDEMPOTENT_WRITE","side_effect_status":"INTENT_RECORDED","status":"PENDING"}]
		}`, actionKey, actionKey)),
	}}
	consumer := NewWorkflowAsyncOperationConsumer(db, runtime)
	if !consumer.ProcessNext(context.Background()) {
		t.Fatal("consumer must persist HTTP-error write intent")
	}
	runtime.err = &fastapi.Error{StatusCode: 500, Message: "runtime failed after request"}

	if !consumer.ProcessNext(context.Background()) {
		t.Fatal("consumer must process Runtime HTTP error after write starts")
	}
	var storedRun model.WorkflowRun
	if err := db.First(&storedRun, run.ID).Error; err != nil {
		t.Fatal(err)
	}
	if storedRun.Status != model.WorkflowRunStatusUnknown || storedRun.ErrorCode != "RUNTIME_TRANSPORT_UNKNOWN" {
		t.Fatalf("run after Runtime HTTP error following write=%+v", storedRun)
	}
	var step model.WorkflowRunStep
	if err := db.Where("run_id = ? AND node_id = ?", run.ID, "webhook-1").First(&step).Error; err != nil {
		t.Fatal(err)
	}
	if step.Status != model.WorkflowRunStatusUnknown || step.SideEffectStatus != model.WorkflowStepSideEffectUnknown {
		t.Fatalf("step after Runtime HTTP error following write=%+v", step)
	}
}

func TestWorkflowConsumerRejectsSucceededResponseWithExecutingWrite(t *testing.T) {
	db := newTestDB(t)
	run, _ := createWorkflowConsumerRun(t, db)
	actionKey := "workflow:1:webhook-1:a1"
	runtime := &fakeWorkflowRuntime{responses: []json.RawMessage{
		json.RawMessage(fmt.Sprintf(`{
			"status":"CHECKPOINTED",
			"checkpoint":{"next_node_id":"webhook-1","prepared_actions":[%q]},
			"steps":[{"node_id":"webhook-1","node_type":"webhook","attempt":1,"action_key":%q,"capability":"NON_IDEMPOTENT_WRITE","side_effect_status":"INTENT_RECORDED","status":"PENDING"}]
		}`, actionKey, actionKey)),
		json.RawMessage(fmt.Sprintf(`{
			"status":"SUCCEEDED","checkpoint":{},"output":"done",
			"steps":[{"node_id":"webhook-1","node_type":"webhook","attempt":1,"action_key":%q,"capability":"NON_IDEMPOTENT_WRITE","side_effect_status":"EXECUTING","status":"RUNNING"}]
		}`, actionKey)),
	}}
	consumer := NewWorkflowAsyncOperationConsumer(db, runtime)

	if !consumer.ProcessNext(context.Background()) {
		t.Fatal("consumer must persist contradictory successful write intent")
	}
	if !consumer.ProcessNext(context.Background()) {
		t.Fatal("consumer must process contradictory successful write response")
	}
	var storedRun model.WorkflowRun
	if err := db.First(&storedRun, run.ID).Error; err != nil {
		t.Fatal(err)
	}
	if storedRun.Status != model.WorkflowRunStatusUnknown || storedRun.ErrorCode != "INVALID_RUNTIME_RESPONSE" {
		t.Fatalf("run after contradictory successful write response=%+v", storedRun)
	}
	var step model.WorkflowRunStep
	if err := db.Where("run_id = ? AND node_id = ?", run.ID, "webhook-1").First(&step).Error; err != nil {
		t.Fatal(err)
	}
	if step.Status != model.WorkflowRunStatusUnknown || step.SideEffectStatus != model.WorkflowStepSideEffectUnknown {
		t.Fatalf("step after contradictory successful write response=%+v", step)
	}
}

func TestWorkflowConsumerRejectsSucceededResponseMissingExecutingWrite(t *testing.T) {
	db := newTestDB(t)
	run, _ := createWorkflowConsumerRun(t, db)
	actionKey := "workflow:1:webhook-1:a1"
	runtime := &fakeWorkflowRuntime{responses: []json.RawMessage{
		json.RawMessage(fmt.Sprintf(`{
			"status":"CHECKPOINTED",
			"checkpoint":{"next_node_id":"webhook-1","prepared_actions":[%q]},
			"steps":[{"node_id":"webhook-1","node_type":"webhook","attempt":1,"action_key":%q,"capability":"NON_IDEMPOTENT_WRITE","side_effect_status":"INTENT_RECORDED","status":"PENDING"}]
		}`, actionKey, actionKey)),
		json.RawMessage(`{"status":"SUCCEEDED","checkpoint":{},"output":"done","steps":[]}`),
	}}
	consumer := NewWorkflowAsyncOperationConsumer(db, runtime)
	if !consumer.ProcessNext(context.Background()) {
		t.Fatal("consumer must persist omitted successful write intent")
	}
	if !consumer.ProcessNext(context.Background()) {
		t.Fatal("consumer must process omitted successful write response")
	}

	var storedRun model.WorkflowRun
	if err := db.First(&storedRun, run.ID).Error; err != nil {
		t.Fatal(err)
	}
	if storedRun.Status != model.WorkflowRunStatusUnknown || storedRun.ErrorCode != "INVALID_RUNTIME_RESPONSE" {
		t.Fatalf("run after omitted successful write=%+v", storedRun)
	}
	var step model.WorkflowRunStep
	if err := db.Where("run_id = ? AND node_id = ?", run.ID, "webhook-1").First(&step).Error; err != nil {
		t.Fatal(err)
	}
	if step.Status != model.WorkflowRunStatusUnknown || step.SideEffectStatus != model.WorkflowStepSideEffectUnknown {
		t.Fatalf("step after omitted successful write=%+v", step)
	}
}

func TestWorkflowConsumerRejectsWaitingResponseMissingExecutingWrite(t *testing.T) {
	db := newTestDB(t)
	run, _ := createWorkflowConsumerRun(t, db)
	actionKey := "workflow:1:webhook-1:a1"
	runtime := &fakeWorkflowRuntime{responses: []json.RawMessage{
		json.RawMessage(fmt.Sprintf(`{
			"status":"CHECKPOINTED",
			"checkpoint":{"next_node_id":"webhook-1","prepared_actions":[%q]},
			"steps":[{"node_id":"webhook-1","node_type":"webhook","attempt":1,"action_key":%q,"capability":"NON_IDEMPOTENT_WRITE","side_effect_status":"INTENT_RECORDED","status":"PENDING"}]
		}`, actionKey, actionKey)),
		json.RawMessage(`{"status":"WAITING","checkpoint":{"next_node_id":"wait-1"},"wake_at":"2030-01-01T00:00:00Z","steps":[]}`),
	}}
	consumer := NewWorkflowAsyncOperationConsumer(db, runtime)
	if !consumer.ProcessNext(context.Background()) {
		t.Fatal("consumer must persist omitted waiting write intent")
	}
	if !consumer.ProcessNext(context.Background()) {
		t.Fatal("consumer must process omitted waiting write response")
	}

	var storedRun model.WorkflowRun
	if err := db.First(&storedRun, run.ID).Error; err != nil {
		t.Fatal(err)
	}
	if storedRun.Status != model.WorkflowRunStatusUnknown || storedRun.ErrorCode != "INVALID_RUNTIME_RESPONSE" {
		t.Fatalf("run after omitted waiting write=%+v", storedRun)
	}
}

func TestWorkflowRuntimeCommitRejectsContradictoryWriteStates(t *testing.T) {
	tests := []struct {
		name string
		raw  string
	}{
		{
			name: "checkpointed unknown write",
			raw:  `{"status":"CHECKPOINTED","steps":[{"node_id":"write","node_type":"http","action_key":"action-1","capability":"NON_IDEMPOTENT_WRITE","side_effect_status":"UNKNOWN","status":"UNKNOWN"}]}`,
		},
		{
			name: "checkpointed failed write",
			raw:  `{"status":"CHECKPOINTED","steps":[{"node_id":"write","node_type":"http","action_key":"action-1","capability":"IDEMPOTENT_WRITE","side_effect_status":"FAILED","status":"FAILED"}]}`,
		},
		{
			name: "write without side effect state",
			raw:  `{"status":"SUCCEEDED","steps":[{"node_id":"write","node_type":"http","action_key":"action-1","capability":"IDEMPOTENT_WRITE","side_effect_status":"NONE","status":"SUCCEEDED"}]}`,
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if _, err := workflowRuntimeCommitFrom(json.RawMessage(tt.raw), repository.WorkflowOperationLease{}); err == nil {
				t.Fatal("contradictory write state must be rejected")
			}
		})
	}
}

func TestWorkflowConsumerClosesExecutingWriteOnTopLevelUnknown(t *testing.T) {
	db := newTestDB(t)
	run, _ := createWorkflowConsumerRun(t, db)
	actionKey := "workflow:1:webhook-1:a1"
	runtime := &fakeWorkflowRuntime{responses: []json.RawMessage{
		json.RawMessage(fmt.Sprintf(`{
			"status":"CHECKPOINTED",
			"checkpoint":{"next_node_id":"webhook-1","prepared_actions":[%q]},
			"steps":[{"node_id":"webhook-1","node_type":"webhook","attempt":1,"action_key":%q,"capability":"NON_IDEMPOTENT_WRITE","side_effect_status":"INTENT_RECORDED","status":"PENDING"}]
		}`, actionKey, actionKey)),
		json.RawMessage(`{
			"status":"UNKNOWN","checkpoint":{"next_node_id":"webhook-1"},"steps":[],
			"error":{"code":"NODE_EXECUTION_ERROR","message":"result unknown","retryable":false,"side_effect":"UNKNOWN","node_id":"webhook-1"}
		}`),
	}}
	consumer := NewWorkflowAsyncOperationConsumer(db, runtime)
	if !consumer.ProcessNext(context.Background()) {
		t.Fatal("consumer must persist top-level UNKNOWN write intent")
	}
	if !consumer.ProcessNext(context.Background()) {
		t.Fatal("consumer must process top-level UNKNOWN response")
	}

	var storedRun model.WorkflowRun
	if err := db.First(&storedRun, run.ID).Error; err != nil {
		t.Fatal(err)
	}
	if storedRun.Status != model.WorkflowRunStatusUnknown {
		t.Fatalf("run after top-level UNKNOWN=%+v", storedRun)
	}
	var step model.WorkflowRunStep
	if err := db.Where("run_id = ? AND node_id = ?", run.ID, "webhook-1").First(&step).Error; err != nil {
		t.Fatal(err)
	}
	if step.Status != model.WorkflowRunStatusUnknown || step.SideEffectStatus != model.WorkflowStepSideEffectUnknown {
		t.Fatalf("step after top-level UNKNOWN=%+v", step)
	}
}

func TestWorkflowConsumerFailsMalformedRuntimeResponse(t *testing.T) {
	db := newTestDB(t)
	run, _ := createWorkflowConsumerRun(t, db)
	runtime := &fakeWorkflowRuntime{responses: []json.RawMessage{json.RawMessage(`{
		"status":"WAITING","checkpoint":{"next_node_id":"node-2"},"steps":[]
	}`)}}
	consumer := NewWorkflowAsyncOperationConsumer(db, runtime)

	if !consumer.ProcessNext(context.Background()) {
		t.Fatal("consumer must process malformed response")
	}
	var storedRun model.WorkflowRun
	if err := db.First(&storedRun, run.ID).Error; err != nil {
		t.Fatal(err)
	}
	if storedRun.Status != model.WorkflowRunStatusFailed || storedRun.ErrorCode != "INVALID_RUNTIME_RESPONSE" {
		t.Fatalf("run after malformed response=%+v", storedRun)
	}
}

func TestWorkflowConsumerDiscardsResultAfterLeaseLoss(t *testing.T) {
	db := newTestDB(t)
	run, operation := createWorkflowConsumerRun(t, db)
	runtime := &fakeWorkflowRuntime{
		responses: []json.RawMessage{json.RawMessage(`{"status":"SUCCEEDED","checkpoint":{},"steps":[],"output":{}}`)},
		block:     make(chan struct{}),
		started:   make(chan struct{}),
	}
	realOperations := repository.NewAsyncOperationRepository(db)
	failingOperations := &workflowRenewFailRepository{AsyncOperationRepository: realOperations}
	consumer := NewWorkflowAsyncOperationConsumer(db, runtime)
	consumer.operations = failingOperations
	consumer.renewInterval = time.Millisecond

	done := make(chan struct{})
	go func() {
		consumer.ProcessNext(context.Background())
		close(done)
	}()
	select {
	case <-done:
	case <-time.After(time.Second):
		t.Fatal("consumer did not stop after lease loss")
	}
	if !failingOperations.renewed.Load() {
		t.Fatal("consumer did not renew lease")
	}
	var storedRun model.WorkflowRun
	if err := db.First(&storedRun, run.ID).Error; err != nil || (storedRun.Status != model.WorkflowRunStatusPending && storedRun.Status != model.WorkflowRunStatusRunning) {
		t.Fatalf("run after lease loss=%+v err=%v", storedRun, err)
	}
	var storedOperation model.AsyncOperation
	if err := db.First(&storedOperation, operation.ID).Error; err != nil || storedOperation.Status != model.AsyncOperationStatusRunning {
		t.Fatalf("operation after lease loss=%+v err=%v", storedOperation, err)
	}
}

func TestWorkflowConsumerStopCancelsInflightRuntimeAndWaits(t *testing.T) {
	db := newTestDB(t)
	createWorkflowConsumerRun(t, db)
	runtime := &fakeWorkflowRuntime{
		block:   make(chan struct{}),
		started: make(chan struct{}),
	}
	started := runtime.started
	consumer := NewWorkflowAsyncOperationConsumer(db, runtime)
	consumer.Start(context.Background())
	select {
	case <-started:
	case <-time.After(time.Second):
		t.Fatal("runtime call did not start")
	}

	stopped := make(chan struct{})
	go func() {
		consumer.Stop()
		close(stopped)
	}()
	select {
	case <-stopped:
	case <-time.After(time.Second):
		t.Fatal("Stop must cancel inflight runtime and wait for workers")
	}
	if !runtime.cancelled.Load() {
		t.Fatal("Stop must cancel the Runtime context")
	}
}

func TestWorkflowConsumerReschedulesRecoverableIdempotentCheckpoint(t *testing.T) {
	db := newTestDB(t)
	run, _ := createWorkflowConsumerRun(t, db)
	actionKey := "workflow:1:http-1:a1"
	runtime := &fakeWorkflowRuntime{responses: []json.RawMessage{
		json.RawMessage(fmt.Sprintf(`{
			"status":"CHECKPOINTED",
			"checkpoint":{"next_node_id":"http-1","prepared_actions":[%q]},
			"steps":[{"node_id":"http-1","node_type":"http","attempt":1,"action_key":%q,"capability":"IDEMPOTENT_WRITE","side_effect_status":"INTENT_RECORDED","status":"PENDING"}]
		}`, actionKey, actionKey)),
		json.RawMessage(fmt.Sprintf(`{
			"status":"CHECKPOINTED",
			"checkpoint":{"next_node_id":"http-1","prepared_actions":[%q]},
			"steps":[{"node_id":"http-1","node_type":"http","attempt":1,"action_key":%q,"capability":"IDEMPOTENT_WRITE","side_effect_status":"EXECUTING","status":"PENDING","error":"result unknown"}]
		}`, actionKey, actionKey)),
	}}
	consumer := NewWorkflowAsyncOperationConsumer(db, runtime)

	if !consumer.ProcessNext(context.Background()) {
		t.Fatal("consumer must persist idempotent intent")
	}
	if !consumer.ProcessNext(context.Background()) {
		t.Fatal("consumer must process recoverable checkpoint")
	}
	var storedRun model.WorkflowRun
	if err := db.First(&storedRun, run.ID).Error; err != nil {
		t.Fatal(err)
	}
	if storedRun.Status != model.WorkflowRunStatusRunning || storedRun.Generation != 2 {
		t.Fatalf("run after recoverable checkpoint=%+v", storedRun)
	}
	var operations []model.AsyncOperation
	if err := db.Where("aggregate_id = ?", run.ID).Order("id").Find(&operations).Error; err != nil {
		t.Fatal(err)
	}
	if len(operations) != 2 || operations[1].Status != model.AsyncOperationStatusFailed || operations[1].FinishedAt != nil || operations[1].Attempts != 1 {
		t.Fatalf("operations after recoverable checkpoint=%+v", operations)
	}
}

func TestWorkflowConsumerMarksUnknownAfterFinalIdempotentWriteAttempt(t *testing.T) {
	db := newTestDB(t)
	run, _ := createWorkflowConsumerRun(t, db)
	runtime := &fakeWorkflowRuntime{responses: []json.RawMessage{json.RawMessage(`{
		"status":"CHECKPOINTED",
		"checkpoint":{"next_node_id":"http-1","variables":{},"completed_nodes":[],"resume_input":{},"prepared_actions":["workflow:1:http-1:a1"]},
		"steps":[{"node_id":"http-1","node_type":"http","attempt":1,"input_hash":"sha256:input","output":null,"action_key":"workflow:1:http-1:a1","capability":"IDEMPOTENT_WRITE","side_effect_status":"INTENT_RECORDED","status":"PENDING","error":""}],
		"output":null
	}`)}}
	consumer := NewWorkflowAsyncOperationConsumer(db, runtime)

	if !consumer.ProcessNext(context.Background()) {
		t.Fatal("consumer must persist idempotent write intent")
	}
	if err := db.Model(&model.AsyncOperation{}).
		Where("aggregate_id = ? AND operation_type = ? AND status = ?", run.ID, model.WorkflowOperationRunResume, model.AsyncOperationStatusPending).
		Update("attempts", gorm.Expr("max_attempts - 1")).Error; err != nil {
		t.Fatal(err)
	}
	runtime.err = &fastapi.Error{Path: "/workflow/run", Err: errors.New("connection reset")}
	if !consumer.ProcessNext(context.Background()) {
		t.Fatal("consumer must process final transport failure")
	}
	var storedRun model.WorkflowRun
	if err := db.First(&storedRun, run.ID).Error; err != nil {
		t.Fatal(err)
	}
	if storedRun.Status != model.WorkflowRunStatusUnknown || storedRun.ErrorCode != "RUNTIME_TRANSPORT_UNKNOWN" {
		t.Fatalf("run after final uncertain idempotent write=%+v", storedRun)
	}
	var step model.WorkflowRunStep
	if err := db.Where("run_id = ? AND node_id = ?", run.ID, "http-1").First(&step).Error; err != nil {
		t.Fatal(err)
	}
	if step.SideEffectStatus != model.WorkflowStepSideEffectUnknown || step.Status != model.WorkflowRunStatusUnknown {
		t.Fatalf("idempotent side effect was not closed as UNKNOWN: %+v", step)
	}
}

func TestWorkflowConsumerMarksUnknownNonIdempotentResult(t *testing.T) {
	db := newTestDB(t)
	run, _ := createWorkflowConsumerRun(t, db)
	runtime := &fakeWorkflowRuntime{responses: []json.RawMessage{json.RawMessage(`{
		"status":"CHECKPOINTED",
		"checkpoint":{"next_node_id":"webhook-1","variables":{},"completed_nodes":[],"resume_input":{},"prepared_actions":["workflow:1:webhook-1:a1"]},
		"steps":[{"node_id":"webhook-1","node_type":"webhook","attempt":1,"input_hash":"sha256:input","output":null,"action_key":"workflow:1:webhook-1:a1","capability":"NON_IDEMPOTENT_WRITE","side_effect_status":"INTENT_RECORDED","status":"PENDING","error":""}],
		"output":null
	}`)}}
	consumer := NewWorkflowAsyncOperationConsumer(db, runtime)

	if !consumer.ProcessNext(context.Background()) {
		t.Fatal("consumer must persist write intent")
	}
	runtime.err = &fastapi.Error{Path: "/workflow/run", Err: errors.New("connection reset")}
	if !consumer.ProcessNext(context.Background()) {
		t.Fatal("consumer must process transport failure")
	}
	var storedRun model.WorkflowRun
	if err := db.First(&storedRun, run.ID).Error; err != nil {
		t.Fatal(err)
	}
	if storedRun.Status != model.WorkflowRunStatusUnknown || storedRun.ErrorCode != "RUNTIME_TRANSPORT_UNKNOWN" {
		t.Fatalf("run after uncertain write=%+v", storedRun)
	}
	var step model.WorkflowRunStep
	if err := db.Where("run_id = ? AND node_id = ?", run.ID, "webhook-1").First(&step).Error; err != nil {
		t.Fatal(err)
	}
	if step.SideEffectStatus != model.WorkflowStepSideEffectUnknown || step.Status != model.WorkflowRunStatusUnknown {
		t.Fatalf("side effect intent was not closed as UNKNOWN: %+v", step)
	}
}

func TestWorkflowRuntimeSnapshotCanonicalAfterJSONBRoundTrip(t *testing.T) {
	canonical, _, err := canonicalWorkflowDefinition(`{"nodes": [{"type": "code", "id": "task", "data": {"expression": "1"}}], "edges": []}`)
	if err != nil {
		t.Fatal(err)
	}
	run := &model.WorkflowRun{DefinitionHash: workflowDefinitionHash(canonical), DefinitionSnapshot: `{"edges": [], "nodes": [{"id": "task", "data": {"expression": "1"}, "type": "code"}]}`, Input: `{}`}
	req := workflowRuntimeRequestFrom(run, &model.AsyncOperation{})
	if req.DefinitionSnapshot != canonical || workflowDefinitionHash(req.DefinitionSnapshot) != req.DefinitionHash {
		t.Fatal("JSONB formatting changed the execution snapshot hash")
	}
	run.DefinitionSnapshot = `{"nodes": [], "edges": []}`
	req = workflowRuntimeRequestFrom(run, &model.AsyncOperation{})
	if req.DefinitionHash != run.DefinitionHash || workflowDefinitionHash(req.DefinitionSnapshot) == req.DefinitionHash {
		t.Fatal("modified definition must retain its hash mismatch")
	}
}
func TestWorkflowConsumerRecoversWriteBeforeResolvingDisabledModel(t *testing.T) {
	db := newTestDB(t)
	run, _ := createWorkflowConsumerRun(t, db)
	runtime := &fakeWorkflowRuntime{responses: []json.RawMessage{json.RawMessage(`{
		"status":"CHECKPOINTED",
		"checkpoint":{"next_node_id":"webhook-1","variables":{},"completed_nodes":[],"resume_input":{},"prepared_actions":["workflow:1:webhook-1:a1"]},
		"steps":[{"node_id":"webhook-1","node_type":"webhook","attempt":1,"input_hash":"sha256:input","output":null,"action_key":"workflow:1:webhook-1:a1","capability":"NON_IDEMPOTENT_WRITE","side_effect_status":"INTENT_RECORDED","status":"PENDING","error":""}],
		"output":null
	}`)}}
	consumer := NewWorkflowAsyncOperationConsumer(db, runtime)

	if !consumer.ProcessNext(context.Background()) {
		t.Fatal("consumer must persist write intent")
	}
	if err := db.Model(&model.WorkflowRunStep{}).Where("run_id = ?", run.ID).Update("side_effect_status", "EXECUTING").Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Model(run).Update("input", `{"inputs":{"prompt":"test"},"model":"disabled"}`).Error; err != nil {
		t.Fatal(err)
	}
	if !consumer.ProcessNext(context.Background()) || runtime.requestCount() != 1 {
		t.Fatal("uncertain write was replayed")
	}
	var storedRun model.WorkflowRun
	if err := db.First(&storedRun, run.ID).Error; err != nil {
		t.Fatal(err)
	}
	if storedRun.Status != model.WorkflowRunStatusUnknown || storedRun.ErrorCode != "SIDE_EFFECT_RESULT_UNKNOWN" || storedRun.Checkpoint == "{}" {
		t.Fatalf("run after uncertain write=%+v", storedRun)
	}
	var step model.WorkflowRunStep
	if err := db.Where("run_id = ? AND node_id = ?", run.ID, "webhook-1").First(&step).Error; err != nil {
		t.Fatal(err)
	}
	if step.SideEffectStatus != model.WorkflowStepSideEffectUnknown || step.Status != model.WorkflowRunStatusUnknown {
		t.Fatalf("side effect intent was not closed as UNKNOWN: %+v", step)
	}
}

func TestWorkflowConsumerRecoversWakeAfter503AndConvergesOnExhaustion(t *testing.T) {
	t.Run("recovers_after_503", func(t *testing.T) {
		db := newTestDB(t)
		run, _ := createWorkflowConsumerRun(t, db)
		wakeAt := time.Now().Add(-time.Second).UTC().Format(time.RFC3339)
		runtime := &fakeWorkflowRuntime{
			responses: []json.RawMessage{
				json.RawMessage(fmt.Sprintf(`{"status":"WAITING","checkpoint":{"next_node_id":"after-wait","variables":{},"completed_nodes":["wait-1"]},"wake_at":%q,"steps":[]}`, wakeAt)),
			},
		}
		consumer := NewWorkflowAsyncOperationConsumer(db, runtime)
		if !consumer.ProcessNext(context.Background()) {
			t.Fatal("consumer must dispatch waiting workflow")
		}
		// First WAKE returns 503.
		runtime.err = &fastapi.Error{Path: "/workflow/run", StatusCode: 503, Message: "temporary unavailable"}
		if !consumer.ProcessNext(context.Background()) {
			t.Fatal("consumer must process first WAKE")
		}
		// Advance next_run_at and restore Runtime.
		if err := db.Model(&model.AsyncOperation{}).
			Where("aggregate_id = ? AND operation_type = ?", run.ID, model.WorkflowOperationRunWake).
			Update("next_run_at", time.Now().Add(-time.Second)).Error; err != nil {
			t.Fatal(err)
		}
		runtime.err = nil
		runtime.responses = []json.RawMessage{
			json.RawMessage(`{"status":"SUCCEEDED","checkpoint":{"next_node_id":null,"variables":{},"completed_nodes":["wait-1","after-wait"]},"output":{"ok":true},"steps":[]}`),
		}
		if !consumer.ProcessNext(context.Background()) {
			t.Fatal("consumer must retry WAKE after 503")
		}
		var stored model.WorkflowRun
		if err := db.First(&stored, run.ID).Error; err != nil {
			t.Fatal(err)
		}
		if stored.Status != model.WorkflowRunStatusSucceeded {
			t.Fatalf("expected SUCCEEDED after WAKE retry, got %+v", stored)
		}
		var terminalEvents int64
		if err := db.Model(&model.WorkflowRunEvent{}).
			Where("run_id = ? AND event_type IN ?", run.ID, []string{"RUN_SUCCEEDED", "RUN_FAILED", "RUN_UNKNOWN", "RUN_CANCELLED"}).
			Count(&terminalEvents).Error; err != nil {
			t.Fatal(err)
		}
		if terminalEvents != 1 {
			t.Fatalf("expected single terminal event, got %d", terminalEvents)
		}
	})

	t.Run("reconciles_exhausted_wake_once", func(t *testing.T) {
		db := newTestDB(t)
		run, _ := createWorkflowConsumerRun(t, db)
		wakeAt := time.Now().Add(-time.Second).UTC().Format(time.RFC3339)
		runtime := &fakeWorkflowRuntime{
			responses: []json.RawMessage{
				json.RawMessage(fmt.Sprintf(`{"status":"WAITING","checkpoint":{"next_node_id":"after-wait","variables":{},"completed_nodes":["wait-1"]},"wake_at":%q,"steps":[]}`, wakeAt)),
			},
		}
		consumer := NewWorkflowAsyncOperationConsumer(db, runtime)
		if !consumer.ProcessNext(context.Background()) {
			t.Fatal("consumer must dispatch waiting workflow")
		}
		if err := db.Model(&model.AsyncOperation{}).
			Where("aggregate_id = ? AND operation_type = ?", run.ID, model.WorkflowOperationRunWake).
			Updates(map[string]any{
				"status":       model.AsyncOperationStatusRunning,
				"attempts":     3,
				"max_attempts": 3,
				"lease_owner":  "crashed-worker",
				"lease_until":  time.Now().Add(-time.Second),
			}).Error; err != nil {
			t.Fatal(err)
		}
		repo := repository.NewReliableWorkflowRepository(db)
		reconciled, err := repo.ReconcileExhaustedOperations(context.Background(), time.Now(), "lease expired")
		if err != nil || reconciled != 1 {
			t.Fatalf("reconciled=%d err=%v", reconciled, err)
		}
		var stored model.WorkflowRun
		if err := db.First(&stored, run.ID).Error; err != nil {
			t.Fatal(err)
		}
		if stored.Status != model.WorkflowRunStatusFailed {
			t.Fatalf("expected FAILED after exhausted WAKE lease, got %+v", stored)
		}
	})
}

func TestWorkflowConsumerMarksIdempotentExecutingUnknownWhenModelDisabled(t *testing.T) {
	db := newTestDB(t)
	run, _ := createWorkflowConsumerRun(t, db)
	actionKey := "workflow:1:http-1:a1"
	runtime := &fakeWorkflowRuntime{responses: []json.RawMessage{
		json.RawMessage(fmt.Sprintf(`{
			"status":"CHECKPOINTED",
			"checkpoint":{"next_node_id":"http-1","prepared_actions":[%q]},
			"steps":[{"node_id":"http-1","node_type":"http","attempt":1,"action_key":%q,"capability":"IDEMPOTENT_WRITE","side_effect_status":"INTENT_RECORDED","status":"PENDING"}]
		}`, actionKey, actionKey)),
		json.RawMessage(fmt.Sprintf(`{
			"status":"CHECKPOINTED",
			"checkpoint":{"next_node_id":"http-1","prepared_actions":[%q]},
			"steps":[{"node_id":"http-1","node_type":"http","attempt":1,"action_key":%q,"capability":"IDEMPOTENT_WRITE","side_effect_status":"EXECUTING","status":"PENDING","error":"result unknown"}]
		}`, actionKey, actionKey)),
	}}
	consumer := NewWorkflowAsyncOperationConsumer(db, runtime)

	if !consumer.ProcessNext(context.Background()) {
		t.Fatal("consumer must persist idempotent intent")
	}
	if !consumer.ProcessNext(context.Background()) {
		t.Fatal("consumer must persist EXECUTING uncertain response")
	}
	var beforeRun model.WorkflowRun
	if err := db.First(&beforeRun, run.ID).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Model(&model.AsyncOperation{}).
		Where("aggregate_id = ? AND operation_type = ?", run.ID, model.WorkflowOperationRunResume).
		Update("next_run_at", time.Now().Add(-time.Second)).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Model(run).Update("input", `{"inputs":{"prompt":"test"},"model":"disabled"}`).Error; err != nil {
		t.Fatal(err)
	}
	if !consumer.ProcessNext(context.Background()) {
		t.Fatal("consumer must handle disabled model")
	}
	if runtime.requestCount() != 2 {
		t.Fatalf("expected no third runtime call, got %d", runtime.requestCount())
	}
	var storedRun model.WorkflowRun
	if err := db.First(&storedRun, run.ID).Error; err != nil {
		t.Fatal(err)
	}
	if storedRun.Status != model.WorkflowRunStatusUnknown || storedRun.ErrorCode != "RESOURCE_UNAVAILABLE" {
		t.Fatalf("expected UNKNOWN/RESOURCE_UNAVAILABLE, got %+v", storedRun)
	}
	if storedRun.Checkpoint != beforeRun.Checkpoint || storedRun.Checkpoint == "{}" {
		t.Fatalf("checkpoint was lost: before=%s after=%s", beforeRun.Checkpoint, storedRun.Checkpoint)
	}
	var step model.WorkflowRunStep
	if err := db.Where("run_id = ? AND node_id = ?", run.ID, "http-1").First(&step).Error; err != nil {
		t.Fatal(err)
	}
	if step.SideEffectStatus != model.WorkflowStepSideEffectUnknown || step.Status != model.WorkflowRunStatusUnknown || step.ActionKey != actionKey {
		t.Fatalf("idempotent executing step was not converged to UNKNOWN with action_key: %+v", step)
	}
}
