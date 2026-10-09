package repository

import (
	"context"
	"errors"
	"fmt"
	"path/filepath"
	"slices"
	"sync"
	"testing"
	"time"

	"github.com/glebarez/sqlite"
	"gorm.io/gorm"
	gormLogger "gorm.io/gorm/logger"

	"github.com/aiworkspace/backend/internal/common"
	"github.com/aiworkspace/backend/internal/model"
)

func newReliableWorkflowRepository(t *testing.T) (*gormWorkflowReliableRunRepository, *gorm.DB) {
	t.Helper()
	db := newRepoTestDB(t)
	if err := db.AutoMigrate(
		&model.Workflow{},
		&model.WorkflowRun{},
		&model.WorkflowRunStep{},
		&model.WorkflowApproval{},
		&model.WorkflowRunEvent{},
	); err != nil {
		t.Fatalf("migrate workflow tables: %v", err)
	}
	return NewReliableWorkflowRepository(db), db
}

func newConcurrentReliableWorkflowRepository(t *testing.T) (*gormWorkflowReliableRunRepository, *gorm.DB) {
	t.Helper()
	dsn := "file:" + filepath.ToSlash(filepath.Join(t.TempDir(), "workflow.db")) + "?_txlock=immediate&_pragma=busy_timeout(10000)&_pragma=journal_mode(WAL)"
	db, err := gorm.Open(sqlite.Open(dsn), &gorm.Config{Logger: gormLogger.Default.LogMode(gormLogger.Silent)})
	if err != nil {
		t.Fatalf("open concurrent sqlite: %v", err)
	}
	if err := db.AutoMigrate(
		&model.Workflow{}, &model.WorkflowRun{}, &model.AsyncOperation{}, &model.WorkflowRunEvent{},
	); err != nil {
		t.Fatalf("migrate concurrent workflow tables: %v", err)
	}
	sqlDB, err := db.DB()
	if err != nil {
		t.Fatalf("db handle: %v", err)
	}
	sqlDB.SetMaxOpenConns(8)
	t.Cleanup(func() {
		if err := sqlDB.Close(); err != nil {
			t.Errorf("close concurrent sqlite: %v", err)
		}
	})
	return NewReliableWorkflowRepository(db), db
}

func createOwnedWorkflow(t *testing.T, db *gorm.DB, userID int64) *model.Workflow {
	t.Helper()
	workflow := &model.Workflow{UserOwnedModel: model.UserOwnedModel{CreateBy: userID}, Name: "reliable", Definition: `{"nodes":[]}`, Enabled: 1}
	if err := db.Create(workflow).Error; err != nil {
		t.Fatalf("create workflow: %v", err)
	}
	return workflow
}

func workflowRunRequest(workflowID, userID int64) CreateWorkflowRunRequest {
	return CreateWorkflowRunRequest{
		WorkflowID:         workflowID,
		UserID:             userID,
		IdempotencyKey:     "run-key-1",
		RequestHash:        "sha256:request",
		DefinitionHash:     "sha256:definition",
		DefinitionSnapshot: `{"nodes":[]}`,
		Input:              `{"prompt":"hello"}`,
	}
}

func TestWorkflowRepositoryCreatesRunAndDispatchAtomically(t *testing.T) {
	repo, db := newReliableWorkflowRepository(t)
	workflow := createOwnedWorkflow(t, db, 42)

	run, created, err := repo.CreateOrGetRun(context.Background(), workflowRunRequest(workflow.ID, 42))
	if err != nil {
		t.Fatalf("create run: %v", err)
	}
	if !created || run.Status != model.WorkflowRunStatusPending || run.Generation != 1 {
		t.Fatalf("unexpected run created=%v run=%+v", created, run)
	}

	var operation model.AsyncOperation
	if err := db.Where("aggregate_type = ? AND aggregate_id = ?", model.AsyncAggregateWorkflowRun, run.ID).First(&operation).Error; err != nil {
		t.Fatalf("find dispatch operation: %v", err)
	}
	if operation.OperationType != model.WorkflowOperationRunDispatch || operation.IdempotencyKey != fmt.Sprintf("workflow-run:%d:g1", run.ID) || operation.Payload != fmt.Sprintf(`{"generation":1,"run_id":%d}`, run.ID) {
		t.Fatalf("unexpected operation: %+v", operation)
	}

	var event model.WorkflowRunEvent
	if err := db.Where("run_id = ?", run.ID).First(&event).Error; err != nil {
		t.Fatalf("find created event: %v", err)
	}
	if event.Sequence != 1 || event.EventType != "RUN_CREATED" {
		t.Fatalf("unexpected event: %+v", event)
	}
}

func TestWorkflowRepositoryReturnsExistingRunForSameIdempotencyRequest(t *testing.T) {
	repo, db := newReliableWorkflowRepository(t)
	workflow := createOwnedWorkflow(t, db, 42)
	request := workflowRunRequest(workflow.ID, 42)

	first, created, err := repo.CreateOrGetRun(context.Background(), request)
	if err != nil || !created {
		t.Fatalf("first create created=%v err=%v", created, err)
	}
	second, created, err := repo.CreateOrGetRun(context.Background(), request)
	if err != nil {
		t.Fatalf("second create: %v", err)
	}
	if created || second.ID != first.ID {
		t.Fatalf("duplicate result created=%v first=%d second=%d", created, first.ID, second.ID)
	}
	assertWorkflowFactCounts(t, db, 1, 1, 1)
}

func TestWorkflowRepositoryReturnsExistingRunAfterWorkflowDisabled(t *testing.T) {
	repo, db := newReliableWorkflowRepository(t)
	workflow := createOwnedWorkflow(t, db, 42)
	request := workflowRunRequest(workflow.ID, 42)
	first, created, err := repo.CreateOrGetRun(context.Background(), request)
	if err != nil || !created {
		t.Fatalf("first create created=%v err=%v", created, err)
	}
	if err := db.Model(&model.Workflow{}).Where("id = ?", workflow.ID).Update("enabled", 0).Error; err != nil {
		t.Fatal(err)
	}

	second, created, err := repo.CreateOrGetRun(context.Background(), request)
	if err != nil {
		t.Fatalf("retry after disable: %v", err)
	}
	if created || second.ID != first.ID {
		t.Fatalf("retry created=%v first=%d second=%d", created, first.ID, second.ID)
	}
	assertWorkflowFactCounts(t, db, 1, 1, 1)
}

func TestWorkflowRepositoryRejectsSameKeyWithDifferentRequestHash(t *testing.T) {
	repo, db := newReliableWorkflowRepository(t)
	workflow := createOwnedWorkflow(t, db, 42)
	request := workflowRunRequest(workflow.ID, 42)
	if _, _, err := repo.CreateOrGetRun(context.Background(), request); err != nil {
		t.Fatal(err)
	}
	request.RequestHash = "sha256:different"

	_, _, err := repo.CreateOrGetRun(context.Background(), request)
	var bizErr *common.BusinessError
	if !errors.As(err, &bizErr) || bizErr.Code != common.CodeConflict {
		t.Fatalf("expected conflict, got %v", err)
	}
	assertWorkflowFactCounts(t, db, 1, 1, 1)
}

func TestWorkflowRepositoryAppendsStrictlyIncreasingEvents(t *testing.T) {
	repo, db := newReliableWorkflowRepository(t)
	workflow := createOwnedWorkflow(t, db, 42)
	run, _, err := repo.CreateOrGetRun(context.Background(), workflowRunRequest(workflow.ID, 42))
	if err != nil {
		t.Fatal(err)
	}
	if _, err := repo.appendRunEvent(context.Background(), run.ID, "RUN_DISPATCHING", map[string]any{"generation": 1}); err != nil {
		t.Fatal(err)
	}
	if _, err := repo.appendRunEvent(context.Background(), run.ID, "RUN_STARTED", map[string]any{"generation": 1}); err != nil {
		t.Fatal(err)
	}

	page, err := repo.ListEventsAfter(context.Background(), run.ID, 42, 0, 10)
	if err != nil {
		t.Fatal(err)
	}
	if len(page.Records) != 3 || page.Records[0].Sequence != 1 || page.Records[1].Sequence != 2 || page.Records[2].Sequence != 3 || page.Cursor != 3 {
		t.Fatalf("unexpected page: %+v", page)
	}
}

func TestWorkflowRepositoryConcurrentSameRequestCreatesOneFactSet(t *testing.T) {
	repo, db := newConcurrentReliableWorkflowRepository(t)
	workflow := createOwnedWorkflow(t, db, 42)
	request := workflowRunRequest(workflow.ID, 42)

	const workers = 4
	var wg sync.WaitGroup
	wg.Add(workers)
	errs := make(chan error, workers)
	ids := make(chan int64, workers)
	for range workers {
		go func() {
			defer wg.Done()
			run, _, err := repo.CreateOrGetRun(context.Background(), request)
			if err != nil {
				errs <- err
				return
			}
			ids <- run.ID
		}()
	}
	wg.Wait()
	close(errs)
	close(ids)
	for err := range errs {
		if err != nil {
			t.Fatalf("concurrent create: %v", err)
		}
	}
	var first int64
	for id := range ids {
		if first == 0 {
			first = id
		} else if id != first {
			t.Fatalf("different run ids: %d and %d", first, id)
		}
	}
	assertWorkflowFactCounts(t, db, 1, 1, 1)
}

func TestWorkflowRepositoryConcurrentEventsHaveContinuousSequence(t *testing.T) {
	repo, db := newConcurrentReliableWorkflowRepository(t)
	workflow := createOwnedWorkflow(t, db, 42)
	run, _, err := repo.CreateOrGetRun(context.Background(), workflowRunRequest(workflow.ID, 42))
	if err != nil {
		t.Fatal(err)
	}

	const workers = 6
	var wg sync.WaitGroup
	wg.Add(workers)
	errs := make(chan error, workers)
	for index := range workers {
		go func() {
			defer wg.Done()
			_, appendErr := repo.appendRunEvent(context.Background(), run.ID, "NODE_CHECKPOINTED", map[string]any{"index": index})
			errs <- appendErr
		}()
	}
	wg.Wait()
	close(errs)
	for err := range errs {
		if err != nil {
			t.Fatalf("concurrent append: %v", err)
		}
	}

	page, err := repo.ListEventsAfter(context.Background(), run.ID, 42, 0, 20)
	if err != nil {
		t.Fatal(err)
	}
	sequences := make([]int64, len(page.Records))
	for index := range page.Records {
		sequences[index] = page.Records[index].Sequence
	}
	slices.Sort(sequences)
	if len(sequences) != workers+1 {
		t.Fatalf("event count=%d want=%d", len(sequences), workers+1)
	}
	for index, sequence := range sequences {
		if want := int64(index + 1); sequence != want {
			t.Fatalf("sequences=%v missing=%d", sequences, want)
		}
	}
}

func claimWorkflowOperation(t *testing.T, db *gorm.DB, now time.Time) (*gormWorkflowReliableRunRepository, *model.WorkflowRun, *model.AsyncOperation) {
	t.Helper()
	repo := NewReliableWorkflowRepository(db)
	workflow := createOwnedWorkflow(t, db, 42)
	run, _, err := repo.CreateOrGetRun(context.Background(), workflowRunRequest(workflow.ID, 42))
	if err != nil {
		t.Fatalf("create run: %v", err)
	}
	operation, err := NewAsyncOperationRepository(db).ClaimDueByTypes(
		context.Background(), "worker-a", []string{model.WorkflowOperationRunDispatch}, now, now.Add(time.Minute),
	)
	if err != nil {
		t.Fatalf("claim operation: %v", err)
	}
	if operation == nil {
		t.Fatal("expected claimed operation")
	}
	return repo, run, operation
}

func TestWorkflowRepositoryTransfersPreparedWriteToCurrentOperation(t *testing.T) {
	_, db := newReliableWorkflowRepository(t)
	now := time.Now().Add(time.Second)
	repo, run, operation := claimWorkflowOperation(t, db, now)
	firstLease := WorkflowOperationLease{OperationID: operation.ID, Owner: operation.LeaseOwner, FenceToken: operation.FenceToken, Generation: run.Generation}
	if _, err := repo.StartClaimedOperation(context.Background(), firstLease); err != nil {
		t.Fatal(err)
	}
	if _, err := repo.CommitRuntimeResult(context.Background(), WorkflowRuntimeCommit{
		Lease: firstLease, RuntimeStatus: "CHECKPOINTED",
		Checkpoint:    `{"next_node_id":"http-1","prepared_actions":["workflow:1:http-1:a1"]}`,
		CurrentNodeID: "http-1",
		Steps: []WorkflowStepCommit{{
			NodeID: "http-1", NodeType: "http", Attempt: 1, Input: `{}`, InputHash: "sha256:input",
			ActionKey: "workflow:1:http-1:a1", Capability: "NON_IDEMPOTENT_WRITE",
			SideEffectStatus: model.WorkflowStepSideEffectIntentRecorded, Status: "PENDING", Output: "null",
		}},
	}); err != nil {
		t.Fatal(err)
	}

	resume, err := NewAsyncOperationRepository(db).ClaimDueByTypes(
		context.Background(), "worker-b", []string{model.WorkflowOperationRunResume}, time.Now().Add(time.Second), time.Now().Add(time.Minute),
	)
	if err != nil || resume == nil {
		t.Fatalf("claim resume=%+v err=%v", resume, err)
	}
	resumeLease := WorkflowOperationLease{OperationID: resume.ID, Owner: resume.LeaseOwner, FenceToken: resume.FenceToken, Generation: 2}
	if _, err := repo.StartClaimedOperation(context.Background(), resumeLease); err != nil {
		t.Fatal(err)
	}
	if err := repo.MarkSideEffectExecuting(context.Background(), resumeLease, "http-1", 1, "workflow:1:http-1:a1"); err != nil {
		t.Fatalf("mark executing: %v", err)
	}
	var step model.WorkflowRunStep
	if err := db.Where("run_id = ? AND node_id = ? AND attempt = ?", run.ID, "http-1", 1).First(&step).Error; err != nil {
		t.Fatal(err)
	}
	if step.OperationID != resume.ID || step.FencingToken != resume.FenceToken || step.SideEffectStatus != model.WorkflowStepSideEffectExecuting {
		t.Fatalf("transferred step=%+v", step)
	}
}

func TestWorkflowRepositoryReconcilesExhaustedOperationAndRun(t *testing.T) {
	_, db := newReliableWorkflowRepository(t)
	now := time.Now().Add(time.Second)
	repo, run, operation := claimWorkflowOperation(t, db, now)
	lease := WorkflowOperationLease{OperationID: operation.ID, Owner: operation.LeaseOwner, FenceToken: operation.FenceToken, Generation: run.Generation}
	if _, err := repo.StartClaimedOperation(context.Background(), lease); err != nil {
		t.Fatal(err)
	}
	if err := db.Model(&model.AsyncOperation{}).Where("id = ?", operation.ID).Updates(map[string]any{
		"attempts": operation.MaxAttempts, "lease_until": time.Now().Add(-time.Second),
	}).Error; err != nil {
		t.Fatal(err)
	}

	count, err := repo.ReconcileExhaustedOperations(context.Background(), time.Now(), "workflow lease exhausted")
	if err != nil || count != 1 {
		t.Fatalf("reconcile count=%d err=%v", count, err)
	}
	var storedRun model.WorkflowRun
	if err := db.First(&storedRun, run.ID).Error; err != nil {
		t.Fatal(err)
	}
	if storedRun.Status != model.WorkflowRunStatusFailed || storedRun.ErrorCode != "OPERATION_LEASE_EXHAUSTED" || storedRun.FinishedAt == nil {
		t.Fatalf("reconciled run=%+v", storedRun)
	}
	var storedOperation model.AsyncOperation
	if err := db.First(&storedOperation, operation.ID).Error; err != nil || storedOperation.Status != model.AsyncOperationStatusFailed || storedOperation.FinishedAt == nil {
		t.Fatalf("reconciled operation=%+v err=%v", storedOperation, err)
	}
}

func TestWorkflowRepositoryReconcilesExhaustedOperationBeforeRunStarts(t *testing.T) {
	_, db := newReliableWorkflowRepository(t)
	now := time.Now().Add(time.Second)
	repo, run, operation := claimWorkflowOperation(t, db, now)
	if err := db.Model(&model.AsyncOperation{}).Where("id = ?", operation.ID).Updates(map[string]any{
		"attempts": operation.MaxAttempts, "lease_until": time.Now().Add(-time.Second),
	}).Error; err != nil {
		t.Fatal(err)
	}

	count, err := repo.ReconcileExhaustedOperations(context.Background(), time.Now(), "workflow lease exhausted before start")
	if err != nil || count != 1 {
		t.Fatalf("reconcile count=%d err=%v", count, err)
	}
	var storedRun model.WorkflowRun
	if err := db.First(&storedRun, run.ID).Error; err != nil {
		t.Fatal(err)
	}
	if storedRun.Status != model.WorkflowRunStatusFailed || storedRun.ErrorCode != "OPERATION_LEASE_EXHAUSTED" || storedRun.FinishedAt == nil {
		t.Fatalf("reconciled pre-start run=%+v", storedRun)
	}
}

func TestWorkflowRepositoryReconcilesExhaustedIdempotentWriteAsUnknown(t *testing.T) {
	_, db := newReliableWorkflowRepository(t)
	now := time.Now().Add(time.Second)
	repo, run, operation := claimWorkflowOperation(t, db, now)
	lease := WorkflowOperationLease{OperationID: operation.ID, Owner: operation.LeaseOwner, FenceToken: operation.FenceToken, Generation: run.Generation}
	if _, err := repo.StartClaimedOperation(context.Background(), lease); err != nil {
		t.Fatal(err)
	}
	if err := db.Create(&model.WorkflowRunStep{
		RunID: run.ID, OperationID: operation.ID, FencingToken: operation.FenceToken,
		NodeID: "http-1", NodeType: "http", Attempt: 1, ActionKey: "workflow:1:http-1:a1",
		Capability: "IDEMPOTENT_WRITE", SideEffectStatus: model.WorkflowStepSideEffectExecuting,
		Status: model.WorkflowRunStatusRunning,
	}).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Model(&model.AsyncOperation{}).Where("id = ?", operation.ID).Updates(map[string]any{
		"attempts": operation.MaxAttempts, "lease_until": time.Now().Add(-time.Second),
		"fence_token": operation.FenceToken + 1,
	}).Error; err != nil {
		t.Fatal(err)
	}

	count, err := repo.ReconcileExhaustedOperations(context.Background(), time.Now(), "workflow lease exhausted")
	if err != nil || count != 1 {
		t.Fatalf("reconcile count=%d err=%v", count, err)
	}
	var storedRun model.WorkflowRun
	if err := db.First(&storedRun, run.ID).Error; err != nil {
		t.Fatal(err)
	}
	if storedRun.Status != model.WorkflowRunStatusUnknown || storedRun.ErrorCode != "SIDE_EFFECT_RESULT_UNKNOWN" {
		t.Fatalf("reconciled run=%+v", storedRun)
	}
	var step model.WorkflowRunStep
	if err := db.Where("run_id = ? AND node_id = ?", run.ID, "http-1").First(&step).Error; err != nil {
		t.Fatal(err)
	}
	if step.Status != model.WorkflowRunStatusUnknown || step.SideEffectStatus != model.WorkflowStepSideEffectUnknown {
		t.Fatalf("reconciled step=%+v", step)
	}
}

func TestWorkflowRepositoryStartsClaimedOperationWithGenerationFence(t *testing.T) {
	_, db := newReliableWorkflowRepository(t)
	now := time.Now().Add(time.Second)
	repo, run, operation := claimWorkflowOperation(t, db, now)

	started, err := repo.StartClaimedOperation(context.Background(), WorkflowOperationLease{
		OperationID: operation.ID,
		Owner:       operation.LeaseOwner,
		FenceToken:  operation.FenceToken,
		Generation:  run.Generation,
	})
	if err != nil {
		t.Fatalf("start operation: %v", err)
	}
	if started.Status != model.WorkflowRunStatusRunning || started.StartedAt == nil {
		t.Fatalf("unexpected started run: %+v", started)
	}
	page, err := repo.ListEventsAfter(context.Background(), run.ID, 42, 0, 10)
	if err != nil {
		t.Fatal(err)
	}
	if len(page.Records) != 3 || page.Records[1].EventType != "RUN_DISPATCHING" || page.Records[2].EventType != "RUN_STARTED" {
		t.Fatalf("unexpected events: %+v", page.Records)
	}
}

func TestWorkflowRepositoryRejectsOperationTypeAndPayloadMismatch(t *testing.T) {
	for _, testCase := range []struct {
		name   string
		update map[string]any
	}{
		{name: "resume cannot start pending run", update: map[string]any{"operation_type": model.WorkflowOperationRunResume}},
		{name: "payload generation must match lease", update: map[string]any{"payload": `{"run_id":1,"generation":99}`}},
	} {
		t.Run(testCase.name, func(t *testing.T) {
			_, db := newReliableWorkflowRepository(t)
			now := time.Now().Add(time.Second)
			repo, run, operation := claimWorkflowOperation(t, db, now)
			if err := db.Model(&model.AsyncOperation{}).Where("id = ?", operation.ID).Updates(testCase.update).Error; err != nil {
				t.Fatal(err)
			}

			_, err := repo.StartClaimedOperation(context.Background(), WorkflowOperationLease{
				OperationID: operation.ID, Owner: operation.LeaseOwner, FenceToken: operation.FenceToken, Generation: run.Generation,
			})
			var bizErr *common.BusinessError
			if !errors.As(err, &bizErr) || bizErr.Code != common.CodeConflict {
				t.Fatalf("expected conflict, got %v", err)
			}
			var stored model.WorkflowRun
			if err := db.First(&stored, run.ID).Error; err != nil {
				t.Fatal(err)
			}
			if stored.Status != model.WorkflowRunStatusPending {
				t.Fatalf("invalid operation changed run: %+v", stored)
			}
			assertWorkflowFactCounts(t, db, 1, 1, 1)
		})
	}
}

func TestWorkflowRepositoryRestartsRunningGenerationAfterLeaseTakeover(t *testing.T) {
	_, db := newReliableWorkflowRepository(t)
	now := time.Now().Add(time.Second)
	repo, run, operation := claimWorkflowOperation(t, db, now)
	firstLease := WorkflowOperationLease{OperationID: operation.ID, Owner: operation.LeaseOwner, FenceToken: operation.FenceToken, Generation: run.Generation}
	started, err := repo.StartClaimedOperation(context.Background(), firstLease)
	if err != nil {
		t.Fatal(err)
	}
	if err := db.Model(&model.AsyncOperation{}).Where("id = ?", operation.ID).Update("lease_until", now.Add(-time.Second)).Error; err != nil {
		t.Fatal(err)
	}
	claimed, err := NewAsyncOperationRepository(db).ClaimDueByTypes(context.Background(), "worker-b", []string{model.WorkflowOperationRunDispatch}, now, now.Add(time.Minute))
	if err != nil {
		t.Fatal(err)
	}
	if claimed == nil || claimed.FenceToken == firstLease.FenceToken {
		t.Fatalf("expected new fence, claimed=%+v", claimed)
	}

	restarted, err := repo.StartClaimedOperation(context.Background(), WorkflowOperationLease{
		OperationID: claimed.ID, Owner: claimed.LeaseOwner, FenceToken: claimed.FenceToken, Generation: run.Generation,
	})
	if err != nil {
		t.Fatalf("restart claimed operation: %v", err)
	}
	if restarted.Status != model.WorkflowRunStatusRunning || restarted.StartedAt == nil || !restarted.StartedAt.Equal(*started.StartedAt) {
		t.Fatalf("unexpected restarted run: first=%+v restarted=%+v", started, restarted)
	}
	page, err := repo.ListEventsAfter(context.Background(), run.ID, 42, 0, 10)
	if err != nil {
		t.Fatal(err)
	}
	if len(page.Records) != 3 {
		t.Fatalf("lease takeover duplicated lifecycle events: %+v", page.Records)
	}
}

func TestWorkflowRepositoryRejectsCheckpointAfterLeaseOwnershipChanges(t *testing.T) {
	_, db := newReliableWorkflowRepository(t)
	now := time.Now().Add(time.Second)
	repo, run, operation := claimWorkflowOperation(t, db, now)
	lease := WorkflowOperationLease{OperationID: operation.ID, Owner: operation.LeaseOwner, FenceToken: operation.FenceToken, Generation: run.Generation}
	if _, err := repo.StartClaimedOperation(context.Background(), lease); err != nil {
		t.Fatal(err)
	}
	if err := db.Model(&model.AsyncOperation{}).Where("id = ?", operation.ID).Update("lease_until", now.Add(-time.Second)).Error; err != nil {
		t.Fatal(err)
	}
	claimed, err := NewAsyncOperationRepository(db).ClaimDueByTypes(context.Background(), "worker-b", []string{model.WorkflowOperationRunDispatch}, now, now.Add(time.Minute))
	if err != nil {
		t.Fatal(err)
	}
	if claimed == nil || claimed.FenceToken == lease.FenceToken {
		t.Fatalf("expected new fence, claimed=%+v", claimed)
	}

	_, err = repo.CommitRuntimeResult(context.Background(), WorkflowRuntimeCommit{
		Lease:         lease,
		RuntimeStatus: "CHECKPOINTED",
		Checkpoint:    `{"next_node_id":"node-2"}`,
		CurrentNodeID: "node-1",
	})
	var bizErr *common.BusinessError
	if !errors.As(err, &bizErr) || bizErr.Code != common.CodeConflict {
		t.Fatalf("expected stale lease conflict, got %v", err)
	}
	var stored model.WorkflowRun
	if err := db.First(&stored, run.ID).Error; err != nil {
		t.Fatal(err)
	}
	if stored.Checkpoint != run.Checkpoint || stored.Generation != 1 || stored.Status != model.WorkflowRunStatusRunning {
		t.Fatalf("stale commit changed run: %+v", stored)
	}
	assertWorkflowFactCounts(t, db, 1, 1, 3)
}

func TestWorkflowRepositoryCommitsCheckpointAndResumeAtomically(t *testing.T) {
	_, db := newReliableWorkflowRepository(t)
	now := time.Now().Add(time.Second)
	repo, run, operation := claimWorkflowOperation(t, db, now)
	lease := WorkflowOperationLease{OperationID: operation.ID, Owner: operation.LeaseOwner, FenceToken: operation.FenceToken, Generation: run.Generation}
	if _, err := repo.StartClaimedOperation(context.Background(), lease); err != nil {
		t.Fatal(err)
	}

	committed, err := repo.CommitRuntimeResult(context.Background(), WorkflowRuntimeCommit{
		Lease:         lease,
		RuntimeStatus: "CHECKPOINTED",
		Checkpoint:    `{"next_node_id":"node-2"}`,
		CurrentNodeID: "node-1",
		Steps: []WorkflowStepCommit{{
			NodeID: "node-1", NodeType: "prompt", Attempt: 1, Input: `{"prompt":"hello"}`,
			InputHash: "sha256:input", Output: `{"text":"done"}`, Capability: "PURE",
			SideEffectStatus: model.WorkflowStepSideEffectNone, Status: model.WorkflowRunStatusSucceeded,
		}},
	})
	if err != nil {
		t.Fatalf("commit checkpoint: %v", err)
	}
	if committed.Status != model.WorkflowRunStatusDispatching || committed.Generation != 2 || committed.Checkpoint == "" {
		t.Fatalf("unexpected committed run: %+v", committed)
	}
	var current model.AsyncOperation
	if err := db.First(&current, operation.ID).Error; err != nil {
		t.Fatal(err)
	}
	if current.Status != model.AsyncOperationStatusSucceeded {
		t.Fatalf("current operation status=%s", current.Status)
	}
	var resume model.AsyncOperation
	if err := db.Where("operation_type = ?", model.WorkflowOperationRunResume).First(&resume).Error; err != nil {
		t.Fatal(err)
	}
	if resume.IdempotencyKey != fmt.Sprintf("workflow-resume:%d:g2", run.ID) {
		t.Fatalf("unexpected resume: %+v", resume)
	}
	var step model.WorkflowRunStep
	if err := db.Where("run_id = ?", run.ID).First(&step).Error; err != nil {
		t.Fatal(err)
	}
	if step.OperationID != operation.ID || step.FencingToken != operation.FenceToken {
		t.Fatalf("unexpected step fence: %+v", step)
	}
}

func TestWorkflowRepositoryDoesNotOverwriteCommittedStepFromAnotherOperation(t *testing.T) {
	_, db := newReliableWorkflowRepository(t)
	now := time.Now().Add(time.Second)
	repo, run, operation := claimWorkflowOperation(t, db, now)
	lease := WorkflowOperationLease{OperationID: operation.ID, Owner: operation.LeaseOwner, FenceToken: operation.FenceToken, Generation: run.Generation}
	if _, err := repo.StartClaimedOperation(context.Background(), lease); err != nil {
		t.Fatal(err)
	}
	if _, err := repo.CommitRuntimeResult(context.Background(), WorkflowRuntimeCommit{
		Lease: lease, RuntimeStatus: "CHECKPOINTED", Checkpoint: `{"next_node_id":"node-2"}`,
		Steps: []WorkflowStepCommit{{
			NodeID: "node-1", NodeType: "prompt", Attempt: 1, Output: `{"text":"original"}`,
			Capability: "PURE", SideEffectStatus: model.WorkflowStepSideEffectSucceeded, Status: model.WorkflowRunStatusSucceeded,
		}},
	}); err != nil {
		t.Fatal(err)
	}
	resume, err := NewAsyncOperationRepository(db).ClaimDueByTypes(
		context.Background(), "worker-b", []string{model.WorkflowOperationRunResume}, time.Now().Add(time.Second), time.Now().Add(time.Minute),
	)
	if err != nil || resume == nil {
		t.Fatalf("claim resume: operation=%+v err=%v", resume, err)
	}
	resumeLease := WorkflowOperationLease{OperationID: resume.ID, Owner: resume.LeaseOwner, FenceToken: resume.FenceToken, Generation: 2}
	if _, err := repo.StartClaimedOperation(context.Background(), resumeLease); err != nil {
		t.Fatal(err)
	}

	_, err = repo.CommitRuntimeResult(context.Background(), WorkflowRuntimeCommit{
		Lease: resumeLease, RuntimeStatus: model.WorkflowRunStatusSucceeded,
		Steps: []WorkflowStepCommit{{
			NodeID: "node-1", NodeType: "prompt", Attempt: 1, Output: `{"text":"changed"}`,
			Capability: "PURE", SideEffectStatus: model.WorkflowStepSideEffectSucceeded, Status: model.WorkflowRunStatusSucceeded,
		}},
	})
	var bizErr *common.BusinessError
	if !errors.As(err, &bizErr) || bizErr.Code != common.CodeConflict {
		t.Fatalf("expected committed step conflict, got %v", err)
	}
	var step model.WorkflowRunStep
	if err := db.Where("run_id = ? AND node_id = ? AND attempt = ?", run.ID, "node-1", 1).First(&step).Error; err != nil {
		t.Fatal(err)
	}
	if step.Output != `{"text":"original"}` || step.OperationID != operation.ID {
		t.Fatalf("committed step was overwritten: %+v", step)
	}
}

func TestWorkflowRepositoryCommitsTerminalResultAtomically(t *testing.T) {
	_, db := newReliableWorkflowRepository(t)
	now := time.Now().Add(time.Second)
	repo, run, operation := claimWorkflowOperation(t, db, now)
	lease := WorkflowOperationLease{OperationID: operation.ID, Owner: operation.LeaseOwner, FenceToken: operation.FenceToken, Generation: run.Generation}
	if _, err := repo.StartClaimedOperation(context.Background(), lease); err != nil {
		t.Fatal(err)
	}

	committed, err := repo.CommitRuntimeResult(context.Background(), WorkflowRuntimeCommit{
		Lease: lease, RuntimeStatus: model.WorkflowRunStatusSucceeded, Output: `{"answer":"ok"}`,
	})
	if err != nil {
		t.Fatalf("commit terminal: %v", err)
	}
	if committed.Status != model.WorkflowRunStatusSucceeded || committed.FinishedAt == nil || committed.Output != `{"answer":"ok"}` {
		t.Fatalf("unexpected terminal run: %+v", committed)
	}
	var current model.AsyncOperation
	if err := db.First(&current, operation.ID).Error; err != nil {
		t.Fatal(err)
	}
	if current.Status != model.AsyncOperationStatusSucceeded {
		t.Fatalf("current operation status=%s", current.Status)
	}
	var operationCount int64
	if err := db.Model(&model.AsyncOperation{}).Count(&operationCount).Error; err != nil || operationCount != 1 {
		t.Fatalf("operation count=%d err=%v", operationCount, err)
	}
}

func TestWorkflowRepositoryCommitsWaitWithDueWakeOperation(t *testing.T) {
	_, db := newReliableWorkflowRepository(t)
	now := time.Now().Add(time.Second)
	repo, run, operation := claimWorkflowOperation(t, db, now)
	lease := WorkflowOperationLease{OperationID: operation.ID, Owner: operation.LeaseOwner, FenceToken: operation.FenceToken, Generation: run.Generation}
	if _, err := repo.StartClaimedOperation(context.Background(), lease); err != nil {
		t.Fatal(err)
	}
	wakeAt := now.Add(time.Hour).UTC().Truncate(time.Millisecond)

	waiting, err := repo.CommitRuntimeResult(context.Background(), WorkflowRuntimeCommit{
		Lease: lease, RuntimeStatus: model.WorkflowRunStatusWaiting, Checkpoint: `{"next_node_id":"node-2"}`,
		CurrentNodeID: "wait-1", WakeAt: &wakeAt,
	})
	if err != nil {
		t.Fatalf("commit wait: %v", err)
	}
	if waiting.Status != model.WorkflowRunStatusWaiting || waiting.Generation != 2 || waiting.WakeAt == nil || !waiting.WakeAt.Equal(wakeAt) {
		t.Fatalf("unexpected waiting run: %+v", waiting)
	}
	var wake model.AsyncOperation
	if err := db.Where("operation_type = ?", model.WorkflowOperationRunWake).First(&wake).Error; err != nil {
		t.Fatal(err)
	}
	if wake.IdempotencyKey != fmt.Sprintf("workflow-wake:%d:g2", run.ID) || !wake.NextRunAt.Equal(wakeAt) {
		t.Fatalf("unexpected wake operation: %+v", wake)
	}
}

func TestWorkflowRepositoryStartsDueWakeOperation(t *testing.T) {
	_, db := newReliableWorkflowRepository(t)
	now := time.Now().Add(time.Second)
	repo, run, operation := claimWorkflowOperation(t, db, now)
	lease := WorkflowOperationLease{OperationID: operation.ID, Owner: operation.LeaseOwner, FenceToken: operation.FenceToken, Generation: run.Generation}
	if _, err := repo.StartClaimedOperation(context.Background(), lease); err != nil {
		t.Fatal(err)
	}
	wakeAt := time.Now().Add(-time.Second)
	waiting, err := repo.CommitRuntimeResult(context.Background(), WorkflowRuntimeCommit{
		Lease: lease, RuntimeStatus: model.WorkflowRunStatusWaiting, Checkpoint: `{"next_node_id":"node-2"}`, WakeAt: &wakeAt,
	})
	if err != nil {
		t.Fatal(err)
	}
	wake, err := NewAsyncOperationRepository(db).ClaimDueByTypes(
		context.Background(), "worker-b", []string{model.WorkflowOperationRunWake}, wakeAt.Add(time.Second), wakeAt.Add(time.Minute),
	)
	if err != nil || wake == nil {
		t.Fatalf("claim wake: operation=%+v err=%v", wake, err)
	}

	started, err := repo.StartClaimedOperation(context.Background(), WorkflowOperationLease{
		OperationID: wake.ID, Owner: wake.LeaseOwner, FenceToken: wake.FenceToken, Generation: waiting.Generation,
	})
	if err != nil {
		t.Fatalf("start wake: %v", err)
	}
	if started.Status != model.WorkflowRunStatusRunning || started.Generation != waiting.Generation {
		t.Fatalf("unexpected woken run: %+v", started)
	}
}

func TestWorkflowRepositoryCommitsApprovalRequiredAtomically(t *testing.T) {
	_, db := newReliableWorkflowRepository(t)
	now := time.Now().Add(time.Second)
	repo, run, operation := claimWorkflowOperation(t, db, now)
	lease := WorkflowOperationLease{OperationID: operation.ID, Owner: operation.LeaseOwner, FenceToken: operation.FenceToken, Generation: run.Generation}
	if _, err := repo.StartClaimedOperation(context.Background(), lease); err != nil {
		t.Fatal(err)
	}

	pending, err := repo.CommitRuntimeResult(context.Background(), WorkflowRuntimeCommit{
		Lease: lease, RuntimeStatus: model.WorkflowRunStatusApprovalRequired,
		Checkpoint: `{"next_node_id":"node-2","resume_input":{}}`, CurrentNodeID: "approval-1",
		Approval: &WorkflowApprovalCommit{NodeID: "approval-1", ApproverID: 42},
	})
	if err != nil {
		t.Fatalf("commit approval requirement: %v", err)
	}
	if pending.Status != model.WorkflowRunStatusApprovalRequired || pending.Generation != 1 {
		t.Fatalf("unexpected approval run: %+v", pending)
	}
	var approval model.WorkflowApproval
	if err := db.Where("run_id = ? AND node_id = ?", run.ID, "approval-1").First(&approval).Error; err != nil {
		t.Fatal(err)
	}
	if approval.Status != model.WorkflowApprovalStatusPending || approval.ApproverID != 42 {
		t.Fatalf("unexpected approval: %+v", approval)
	}
	var current model.AsyncOperation
	if err := db.First(&current, operation.ID).Error; err != nil || current.Status != model.AsyncOperationStatusSucceeded {
		t.Fatalf("operation=%+v err=%v", current, err)
	}
}

func TestWorkflowRepositoryCancelsRunAndInvalidatesOldGeneration(t *testing.T) {
	_, db := newReliableWorkflowRepository(t)
	now := time.Now().Add(time.Second)
	repo, run, operation := claimWorkflowOperation(t, db, now)
	lease := WorkflowOperationLease{OperationID: operation.ID, Owner: operation.LeaseOwner, FenceToken: operation.FenceToken, Generation: run.Generation}
	if _, err := repo.StartClaimedOperation(context.Background(), lease); err != nil {
		t.Fatal(err)
	}
	approval := &model.WorkflowApproval{RunID: run.ID, NodeID: "approval-1", ApproverID: 42, Status: model.WorkflowApprovalStatusPending}
	if err := db.Create(approval).Error; err != nil {
		t.Fatal(err)
	}

	cancelled, err := repo.CancelRun(context.Background(), run.ID, 42)
	if err != nil {
		t.Fatalf("cancel run: %v", err)
	}
	if cancelled.Status != model.WorkflowRunStatusCancelled || cancelled.Generation != 2 || cancelled.FinishedAt == nil {
		t.Fatalf("unexpected cancelled run: %+v", cancelled)
	}
	if _, err := repo.CommitRuntimeResult(context.Background(), WorkflowRuntimeCommit{Lease: lease, RuntimeStatus: model.WorkflowRunStatusSucceeded}); err == nil {
		t.Fatal("expected old generation commit to fail")
	}
	if err := db.First(approval, approval.ID).Error; err != nil {
		t.Fatal(err)
	}
	if approval.Status != model.WorkflowApprovalStatusInvalidated {
		t.Fatalf("approval status=%s", approval.Status)
	}
	repeated, err := repo.CancelRun(context.Background(), run.ID, 42)
	if err != nil || repeated.Generation != cancelled.Generation {
		t.Fatalf("idempotent cancel run=%+v err=%v", repeated, err)
	}
}

func TestWorkflowRepositoryCancelCannotOverwriteTerminalRun(t *testing.T) {
	_, db := newReliableWorkflowRepository(t)
	now := time.Now().Add(time.Second)
	repo, run, operation := claimWorkflowOperation(t, db, now)
	lease := WorkflowOperationLease{OperationID: operation.ID, Owner: operation.LeaseOwner, FenceToken: operation.FenceToken, Generation: run.Generation}
	if _, err := repo.StartClaimedOperation(context.Background(), lease); err != nil {
		t.Fatal(err)
	}
	if _, err := repo.CommitRuntimeResult(context.Background(), WorkflowRuntimeCommit{Lease: lease, RuntimeStatus: model.WorkflowRunStatusSucceeded}); err != nil {
		t.Fatal(err)
	}

	_, err := repo.CancelRun(context.Background(), run.ID, 42)
	var bizErr *common.BusinessError
	if !errors.As(err, &bizErr) || bizErr.Code != common.CodeConflict {
		t.Fatalf("expected terminal conflict, got %v", err)
	}
	stored, err := repo.FindRunOwned(context.Background(), run.ID, 42)
	if err != nil || stored.Status != model.WorkflowRunStatusSucceeded {
		t.Fatalf("terminal run changed: run=%+v err=%v", stored, err)
	}
}

func TestWorkflowRepositoryApprovesOnceAndCreatesResume(t *testing.T) {
	repo, db, run, approval := createApprovalRequiredRun(t)

	approved, err := repo.DecideApproval(context.Background(), approval.ID, 42, true, "ok")
	if err != nil {
		t.Fatalf("approve: %v", err)
	}
	if approved.Status != model.WorkflowRunStatusDispatching || approved.Generation != 2 {
		t.Fatalf("unexpected approved run: %+v", approved)
	}
	if _, err := repo.DecideApproval(context.Background(), approval.ID, 42, true, "again"); err == nil {
		t.Fatal("expected duplicate approval conflict")
	}
	var stored model.WorkflowApproval
	if err := db.First(&stored, approval.ID).Error; err != nil || stored.Status != model.WorkflowApprovalStatusApproved {
		t.Fatalf("approval=%+v err=%v", stored, err)
	}
	var resumes int64
	if err := db.Model(&model.AsyncOperation{}).Where("operation_type = ? AND aggregate_id = ?", model.WorkflowOperationRunResume, run.ID).Count(&resumes).Error; err != nil || resumes != 1 {
		t.Fatalf("resume count=%d err=%v", resumes, err)
	}
}

func TestWorkflowRepositoryRejectsApprovalAndFailsRun(t *testing.T) {
	repo, db, _, approval := createApprovalRequiredRun(t)

	rejected, err := repo.DecideApproval(context.Background(), approval.ID, 42, false, "no")
	if err != nil {
		t.Fatalf("reject: %v", err)
	}
	if rejected.Status != model.WorkflowRunStatusFailed || rejected.ErrorCode != "APPROVAL_REJECTED" || rejected.FinishedAt == nil {
		t.Fatalf("unexpected rejected run: %+v", rejected)
	}
	var operations int64
	if err := db.Model(&model.AsyncOperation{}).Count(&operations).Error; err != nil || operations != 1 {
		t.Fatalf("operation count=%d err=%v", operations, err)
	}
}

func createApprovalRequiredRun(t *testing.T) (*gormWorkflowReliableRunRepository, *gorm.DB, *model.WorkflowRun, *model.WorkflowApproval) {
	t.Helper()
	repo, db := newReliableWorkflowRepository(t)
	workflow := createOwnedWorkflow(t, db, 42)
	run, _, err := repo.CreateOrGetRun(context.Background(), workflowRunRequest(workflow.ID, 42))
	if err != nil {
		t.Fatal(err)
	}
	checkpoint := `{"next_node_id":"node-2","resume_input":{}}`
	if err := db.Model(&model.WorkflowRun{}).Where("id = ?", run.ID).Updates(map[string]any{
		"status": model.WorkflowRunStatusApprovalRequired, "checkpoint": checkpoint,
	}).Error; err != nil {
		t.Fatal(err)
	}
	approval := &model.WorkflowApproval{RunID: run.ID, NodeID: "approval-1", ApproverID: 42, Status: model.WorkflowApprovalStatusPending}
	if err := db.Create(approval).Error; err != nil {
		t.Fatal(err)
	}
	return repo, db, run, approval
}

func assertWorkflowFactCounts(t *testing.T, db *gorm.DB, runs, operations, events int64) {
	t.Helper()
	for name, check := range map[string]struct {
		model any
		want  int64
	}{
		"runs":       {&model.WorkflowRun{}, runs},
		"operations": {&model.AsyncOperation{}, operations},
		"events":     {&model.WorkflowRunEvent{}, events},
	} {
		var got int64
		if err := db.Model(check.model).Count(&got).Error; err != nil {
			t.Fatalf("count %s: %v", name, err)
		}
		if got != check.want {
			t.Fatalf("%s count=%d want=%d", name, got, check.want)
		}
	}
}
