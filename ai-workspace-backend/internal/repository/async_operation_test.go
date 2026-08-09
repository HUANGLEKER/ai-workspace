package repository

import (
	"context"
	"testing"
	"time"

	"github.com/aiworkspace/backend/internal/common"
	"github.com/aiworkspace/backend/internal/model"
	"github.com/glebarez/sqlite"
	"gorm.io/gorm"
)

func newAsyncOperationRepository(t *testing.T) AsyncOperationRepository {
	t.Helper()
	db, err := gorm.Open(sqlite.Open("file:"+t.Name()+"?mode=memory&cache=shared"), &gorm.Config{})
	if err != nil {
		t.Fatalf("open sqlite: %v", err)
	}
	if err := db.AutoMigrate(&model.AsyncOperation{}); err != nil {
		t.Fatalf("migrate async operations: %v", err)
	}
	return NewAsyncOperationRepository(db)
}

func createOperation(t *testing.T, repo AsyncOperationRepository, key, payload string) *model.AsyncOperation {
	t.Helper()
	op, err := repo.CreateOrGet(context.Background(), &model.AsyncOperation{
		AggregateType:  "kb_document",
		AggregateID:    42,
		OperationType:  "build_embedding",
		IdempotencyKey: key,
		Payload:        payload,
		MaxAttempts:    3,
		NextRunAt:      time.Now().Add(-time.Minute),
	})
	if err != nil {
		t.Fatalf("create operation: %v", err)
	}
	return op
}

func assertBizCode(t *testing.T, err error, want int) {
	t.Helper()
	if err == nil {
		t.Fatal("expected error")
	}
	bizErr, ok := err.(*common.BusinessError)
	if !ok || bizErr.Code != want {
		t.Fatalf("expected business code %d, got %T: %v", want, err, err)
	}
}

func TestAsyncOperationCreateOrGetReturnsExistingOperationForSameKeyAndPayload(t *testing.T) {
	repo := newAsyncOperationRepository(t)
	first := createOperation(t, repo, "operation-key", `{"documentId":42}`)
	second := createOperation(t, repo, "operation-key", `{"documentId":42}`)

	if second.ID != first.ID {
		t.Fatalf("expected existing operation %d, got %d", first.ID, second.ID)
	}
}

func TestAsyncOperationCreateOrGetRejectsSameKeyWithDifferentPayload(t *testing.T) {
	repo := newAsyncOperationRepository(t)
	createOperation(t, repo, "operation-key", `{"documentId":42}`)

	_, err := repo.CreateOrGet(context.Background(), &model.AsyncOperation{
		AggregateType: "kb_document", AggregateID: 42, OperationType: "build_embedding",
		IdempotencyKey: "operation-key", Payload: `{"documentId":99}`, MaxAttempts: 3, NextRunAt: time.Now(),
	})
	assertBizCode(t, err, common.CodeConflict)
}

func TestAsyncOperationClaimDueDoesNotClaimExhaustedOperation(t *testing.T) {
	repo := newAsyncOperationRepository(t)
	_, err := repo.CreateOrGet(context.Background(), &model.AsyncOperation{
		AggregateType: "kb_document", AggregateID: 42, OperationType: "build_embedding",
		IdempotencyKey: "operation-key", Payload: `{}`, MaxAttempts: 1, NextRunAt: time.Now().Add(-time.Minute),
	})
	if err != nil {
		t.Fatalf("create operation: %v", err)
	}
	claimed, err := repo.ClaimDue(context.Background(), "worker-a", time.Now(), time.Now().Add(time.Minute))
	if err != nil || claimed == nil {
		t.Fatalf("claim operation: operation=%v err=%v", claimed, err)
	}
	if err := repo.Reschedule(context.Background(), claimed.ID, "worker-a", claimed.FenceToken, time.Now().Add(-time.Minute), "retry"); err != nil {
		t.Fatalf("reschedule operation: %v", err)
	}

	reclaimed, err := repo.ClaimDue(context.Background(), "worker-b", time.Now(), time.Now().Add(time.Minute))
	if err != nil {
		t.Fatalf("claim exhausted operation: %v", err)
	}
	if reclaimed != nil {
		t.Fatalf("exhausted operation must not be claimed: %+v", reclaimed)
	}
}

func TestAsyncOperationClaimDueIncrementsFenceToken(t *testing.T) {
	repo := newAsyncOperationRepository(t)
	created := createOperation(t, repo, "operation-key", `{}`)
	now := time.Now()

	first, err := repo.ClaimDue(context.Background(), "worker-a", now, now.Add(time.Minute))
	if err != nil || first == nil {
		t.Fatalf("first claim: operation=%v err=%v", first, err)
	}
	if first.ID != created.ID || first.FenceToken != 1 || first.Attempts != 1 {
		t.Fatalf("unexpected first claim: %+v", first)
	}

	second, err := repo.ClaimDue(context.Background(), "worker-b", now.Add(2*time.Minute), now.Add(3*time.Minute))
	if err != nil || second == nil {
		t.Fatalf("second claim: operation=%v err=%v", second, err)
	}
	if second.FenceToken != 2 || second.Attempts != 2 || second.LeaseOwner != "worker-b" {
		t.Fatalf("expected monotonic fence and new owner, got %+v", second)
	}
}

func TestAsyncOperationExpiredLeaseCanBeTakenOverAndRejectsStaleFinish(t *testing.T) {
	repo := newAsyncOperationRepository(t)
	createOperation(t, repo, "operation-key", `{}`)
	now := time.Now()
	first, err := repo.ClaimDue(context.Background(), "worker-a", now, now.Add(time.Minute))
	if err != nil || first == nil {
		t.Fatalf("first claim: operation=%v err=%v", first, err)
	}
	second, err := repo.ClaimDue(context.Background(), "worker-b", now.Add(2*time.Minute), now.Add(3*time.Minute))
	if err != nil || second == nil {
		t.Fatalf("take over expired lease: operation=%v err=%v", second, err)
	}

	err = repo.Finish(context.Background(), first.ID, "worker-a", first.FenceToken, model.AsyncOperationStatusSucceeded, "{}", "")
	assertBizCode(t, err, common.CodeConflict)

	if err := repo.Finish(context.Background(), second.ID, "worker-b", second.FenceToken, model.AsyncOperationStatusSucceeded, `{"ok":true}`, ""); err != nil {
		t.Fatalf("finish current lease: %v", err)
	}
}

func TestAsyncOperationExpiredLeaseRejectsMutation(t *testing.T) {
	tests := []struct {
		name   string
		mutate func(AsyncOperationRepository, *model.AsyncOperation) error
	}{
		{"renew", func(repo AsyncOperationRepository, op *model.AsyncOperation) error {
			return repo.RenewLease(context.Background(), op.ID, "worker-a", op.FenceToken, time.Now().Add(time.Minute))
		}},
		{"finish", func(repo AsyncOperationRepository, op *model.AsyncOperation) error {
			return repo.Finish(context.Background(), op.ID, "worker-a", op.FenceToken, model.AsyncOperationStatusSucceeded, "{}", "")
		}},
		{"reschedule", func(repo AsyncOperationRepository, op *model.AsyncOperation) error {
			return repo.Reschedule(context.Background(), op.ID, "worker-a", op.FenceToken, time.Now(), "retry")
		}},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			repo := newAsyncOperationRepository(t)
			createOperation(t, repo, "operation-key", `{}`)
			op, err := repo.ClaimDue(context.Background(), "worker-a", time.Now(), time.Now().Add(-time.Minute))
			if err != nil || op == nil {
				t.Fatalf("claim expired operation: operation=%v err=%v", op, err)
			}
			assertBizCode(t, tt.mutate(repo, op), common.CodeConflict)
		})
	}
}

func TestAsyncOperationFinishFailedIsClaimableWhenAttemptsRemain(t *testing.T) {
	repo := newAsyncOperationRepository(t)
	createOperation(t, repo, "operation-key", `{}`)
	now := time.Now()
	op, err := repo.ClaimDue(context.Background(), "worker-a", now, now.Add(time.Minute))
	if err != nil || op == nil {
		t.Fatalf("claim operation: operation=%v err=%v", op, err)
	}
	if err := repo.Finish(context.Background(), op.ID, "worker-a", op.FenceToken, model.AsyncOperationStatusFailed, "", "retryable failure"); err != nil {
		t.Fatalf("finish failed operation: %v", err)
	}
	beforeDefaultDelay, err := repo.ClaimDue(context.Background(), "worker-b", now.Add(30*time.Second), now.Add(2*time.Minute))
	if err != nil || beforeDefaultDelay != nil {
		t.Fatalf("failed operation must not immediately retry: operation=%v err=%v", beforeDefaultDelay, err)
	}
	claimed, err := repo.ClaimDue(context.Background(), "worker-b", now.Add(2*time.Minute), now.Add(3*time.Minute))
	if err != nil || claimed == nil {
		t.Fatalf("retryable failed operation must be claimed when due: operation=%v err=%v", claimed, err)
	}
}

func TestAsyncOperationRescheduleBecomesFailedUntilDue(t *testing.T) {
	repo := newAsyncOperationRepository(t)
	createOperation(t, repo, "operation-key", `{}`)
	now := time.Now()
	op, err := repo.ClaimDue(context.Background(), "worker-a", now, now.Add(time.Minute))
	if err != nil || op == nil {
		t.Fatalf("claim operation: operation=%v err=%v", op, err)
	}
	nextRunAt := now.Add(time.Minute)
	if err := repo.Reschedule(context.Background(), op.ID, "worker-a", op.FenceToken, nextRunAt, "retry"); err != nil {
		t.Fatalf("reschedule operation: %v", err)
	}
	beforeDue, err := repo.ClaimDue(context.Background(), "worker-b", now.Add(30*time.Second), now.Add(2*time.Minute))
	if err != nil || beforeDue != nil {
		t.Fatalf("rescheduled operation must wait until due: operation=%v err=%v", beforeDue, err)
	}
	whenDue, err := repo.ClaimDue(context.Background(), "worker-b", nextRunAt, nextRunAt.Add(time.Minute))
	if err != nil || whenDue == nil {
		t.Fatalf("rescheduled operation must be claimable when due: operation=%v err=%v", whenDue, err)
	}
}

func TestAsyncOperationCreateOrGetConflictsForDifferentAggregateOrOperationType(t *testing.T) {
	repo := newAsyncOperationRepository(t)
	createOperation(t, repo, "operation-key", `{"documentId":42}`)
	_, err := repo.CreateOrGet(context.Background(), &model.AsyncOperation{
		AggregateType: "workflow", AggregateID: 42, OperationType: "build_embedding",
		IdempotencyKey: "operation-key", Payload: `{"documentId":42}`, MaxAttempts: 1, NextRunAt: time.Now(),
	})
	assertBizCode(t, err, common.CodeConflict)
}

func TestAsyncOperationCreateOrGetMatchesEquivalentJSONPayload(t *testing.T) {
	repo := newAsyncOperationRepository(t)
	first := createOperation(t, repo, "operation-key", `{"a":1,"b":2}`)
	second, err := repo.CreateOrGet(context.Background(), &model.AsyncOperation{
		AggregateType: "kb_document", AggregateID: 42, OperationType: "build_embedding",
		IdempotencyKey: "operation-key", Payload: ` { "b" : 2, "a" : 1 } `, MaxAttempts: 1, NextRunAt: time.Now(),
	})
	if err != nil || second.ID != first.ID {
		t.Fatalf("equivalent JSON must return existing operation: operation=%v err=%v", second, err)
	}
}

func TestAsyncOperationCreateOrGetPreservesLargeJSONNumberPrecision(t *testing.T) {
	repo := newAsyncOperationRepository(t)
	first := createOperation(t, repo, "operation-key", `{"id":9007199254740993}`)
	if first.Payload != `{"id":9007199254740993}` {
		t.Fatalf("large JSON number must be preserved, got %s", first.Payload)
	}
	_, err := repo.CreateOrGet(context.Background(), &model.AsyncOperation{
		AggregateType: "kb_document", AggregateID: 42, OperationType: "build_embedding",
		IdempotencyKey: "operation-key", Payload: `{"id":9007199254740994}`, MaxAttempts: 1, NextRunAt: time.Now(),
	})
	assertBizCode(t, err, common.CodeConflict)
}

func TestAsyncOperationCreateOrGetRejectsInvalidJSONPayload(t *testing.T) {
	repo := newAsyncOperationRepository(t)
	_, err := repo.CreateOrGet(context.Background(), &model.AsyncOperation{
		AggregateType: "kb_document", AggregateID: 42, OperationType: "build_embedding",
		IdempotencyKey: "operation-key", Payload: `{invalid`, MaxAttempts: 1, NextRunAt: time.Now(),
	})
	if err == nil {
		t.Fatal("invalid JSON payload must return an error")
	}
}

func TestAsyncOperationExhaustedFailedOperationIsNotClaimable(t *testing.T) {
	repo := newAsyncOperationRepository(t)
	_, err := repo.CreateOrGet(context.Background(), &model.AsyncOperation{
		AggregateType: "kb_document", AggregateID: 42, OperationType: "build_embedding",
		IdempotencyKey: "operation-key", Payload: `{}`, Attempts: 1, MaxAttempts: 1, Status: model.AsyncOperationStatusFailed, NextRunAt: time.Now().Add(-time.Minute),
	})
	if err != nil {
		t.Fatalf("create exhausted failed operation: %v", err)
	}
	claimed, err := repo.ClaimDue(context.Background(), "worker-a", time.Now(), time.Now().Add(time.Minute))
	if err != nil || claimed != nil {
		t.Fatalf("exhausted failed operation must not be claimed: operation=%v err=%v", claimed, err)
	}
}

func TestAsyncOperationCancelledOperationIsNotClaimable(t *testing.T) {
	repo := newAsyncOperationRepository(t)
	_, err := repo.CreateOrGet(context.Background(), &model.AsyncOperation{
		AggregateType: "kb_document", AggregateID: 42, OperationType: "build_embedding",
		IdempotencyKey: "operation-key", Payload: `{}`, Status: model.AsyncOperationStatusCancelled,
		MaxAttempts: 2, NextRunAt: time.Now().Add(-time.Minute),
	})
	if err != nil {
		t.Fatalf("create cancelled operation: %v", err)
	}
	claimed, err := repo.ClaimDue(context.Background(), "worker-a", time.Now(), time.Now().Add(time.Minute))
	if err != nil || claimed != nil {
		t.Fatalf("cancelled operation must not be claimed: operation=%v err=%v", claimed, err)
	}
}

func TestAsyncOperationTerminalOperationsCannotBeClaimed(t *testing.T) {
	repo := newAsyncOperationRepository(t)
	createOperation(t, repo, "operation-key", `{}`)
	now := time.Now()
	claimed, err := repo.ClaimDue(context.Background(), "worker-a", now, now.Add(time.Minute))
	if err != nil || claimed == nil {
		t.Fatalf("claim: operation=%v err=%v", claimed, err)
	}
	if err := repo.Finish(context.Background(), claimed.ID, "worker-a", claimed.FenceToken, model.AsyncOperationStatusSucceeded, "{}", ""); err != nil {
		t.Fatalf("finish: %v", err)
	}

	reclaimed, err := repo.ClaimDue(context.Background(), "worker-b", now.Add(2*time.Minute), now.Add(3*time.Minute))
	if err != nil {
		t.Fatalf("claim terminal operation: %v", err)
	}
	if reclaimed != nil {
		t.Fatalf("terminal operation must not be claimed: %+v", reclaimed)
	}
}

func TestAsyncOperationClaimDueByTypesSkipsOtherOperationTypes(t *testing.T) {
	repo := newAsyncOperationRepository(t)
	createOperation(t, repo, "workflow-operation", `{}`)
	kb, err := repo.CreateOrGet(context.Background(), &model.AsyncOperation{
		AggregateType: "kb_document", AggregateID: 43, OperationType: model.KBOperationDocumentBuild,
		IdempotencyKey: "kb-operation", Payload: `{}`, MaxAttempts: 1, NextRunAt: time.Now().Add(-time.Minute),
	})
	if err != nil {
		t.Fatalf("create KB operation: %v", err)
	}

	claimed, err := repo.ClaimDueByTypes(context.Background(), "worker-a", []string{model.KBOperationDocumentBuild}, time.Now(), time.Now().Add(time.Minute))
	if err != nil || claimed == nil {
		t.Fatalf("claim typed operation: operation=%v err=%v", claimed, err)
	}
	if claimed.ID != kb.ID {
		t.Fatalf("claimed operation ID=%d, want KB operation ID=%d", claimed.ID, kb.ID)
	}
}

func TestAsyncOperationReconcileExpiredExhaustedSkipsOtherOperationTypes(t *testing.T) {
	repo := newAsyncOperationRepository(t)
	other, err := repo.CreateOrGet(context.Background(), &model.AsyncOperation{
		AggregateType: "workflow", AggregateID: 42, OperationType: "WORKFLOW_RUN",
		IdempotencyKey: "workflow-operation", Payload: `{}`, MaxAttempts: 1, NextRunAt: time.Now().Add(-time.Minute),
	})
	if err != nil {
		t.Fatalf("create workflow operation: %v", err)
	}
	claimed, err := repo.ClaimDue(context.Background(), "worker-a", time.Now(), time.Now().Add(-time.Minute))
	if err != nil || claimed == nil {
		t.Fatalf("claim workflow operation: operation=%v err=%v", claimed, err)
	}
	count, err := repo.ReconcileExpiredExhaustedByTypes(context.Background(), []string{model.KBOperationDocumentBuild}, time.Now(), "lease expired")
	if err != nil {
		t.Fatalf("reconcile KB operations: %v", err)
	}
	if count != 0 {
		t.Fatalf("reconciled=%d, want 0", count)
	}
	if other.ID != claimed.ID {
		t.Fatalf("claimed wrong operation: %+v", claimed)
	}
}

func TestAsyncOperationRepositoryRequeuesOnlyExhaustedDeleteOperation(t *testing.T) {
	repo := newAsyncOperationRepository(t)
	deleteOp, err := repo.CreateOrGet(context.Background(), &model.AsyncOperation{
		AggregateType: "KB_DOCUMENT", AggregateID: 42, OperationType: model.KBOperationDocumentDelete,
		IdempotencyKey: "exhausted-delete", Payload: `{}`, Status: model.AsyncOperationStatusFailed,
		Attempts: 3, MaxAttempts: 3, NextRunAt: time.Now().Add(-time.Minute), LastError: "failed",
	})
	if err != nil {
		t.Fatal(err)
	}
	nextRunAt := time.Now().Add(time.Minute)
	requeued, err := repo.RequeueExhaustedByType(context.Background(), deleteOp.ID, model.KBOperationDocumentDelete, nextRunAt, 3)
	if err != nil || !requeued {
		t.Fatalf("requeue exhausted delete=%v err=%v", requeued, err)
	}
	if requeued, err := repo.RequeueExhaustedByType(context.Background(), deleteOp.ID, model.KBOperationDocumentDelete, nextRunAt, 3); err != nil || requeued {
		t.Fatalf("pending delete requeued=%v err=%v", requeued, err)
	}
	if _, err := repo.RequeueExhaustedByType(context.Background(), deleteOp.ID, model.KBOperationDocumentDelete, nextRunAt, 0); err == nil {
		t.Fatal("non-positive additional attempts must fail")
	}
}

func TestAsyncOperationReconcileExpiredExhaustedRunningOperation(t *testing.T) {
	repo := newAsyncOperationRepository(t)
	created, err := repo.CreateOrGet(context.Background(), &model.AsyncOperation{
		AggregateType: "kb_document", AggregateID: 42, OperationType: model.KBOperationDocumentBuild,
		IdempotencyKey: "operation-key", Payload: `{}`, MaxAttempts: 1, NextRunAt: time.Now().Add(-time.Minute),
	})
	if err != nil {
		t.Fatalf("create operation: %v", err)
	}
	claimed, err := repo.ClaimDue(context.Background(), "worker-a", time.Now(), time.Now().Add(-time.Minute))
	if err != nil || claimed == nil {
		t.Fatalf("claim operation: operation=%v err=%v", claimed, err)
	}
	if claimed.ID != created.ID {
		t.Fatalf("claimed operation ID=%d, want=%d", claimed.ID, created.ID)
	}

	count, err := repo.ReconcileExpiredExhausted(context.Background(), time.Now(), "lease expired after final attempt")
	if err != nil {
		t.Fatalf("reconcile expired operation: %v", err)
	}
	if count != 1 {
		t.Fatalf("reconciled=%d, want 1", count)
	}
	if reclaimed, err := repo.ClaimDue(context.Background(), "worker-b", time.Now(), time.Now().Add(time.Minute)); err != nil || reclaimed != nil {
		t.Fatalf("exhausted reconciled operation must not be reclaimed: operation=%v err=%v", reclaimed, err)
	}
}
