package repository

import (
	"context"
	"errors"
	"fmt"
	"path/filepath"
	"slices"
	"sync"
	"testing"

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
