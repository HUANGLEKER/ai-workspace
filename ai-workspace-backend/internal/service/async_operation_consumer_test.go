package service

import (
	"context"
	"encoding/json"
	"errors"
	"strconv"
	"sync/atomic"
	"testing"
	"time"

	"github.com/aiworkspace/backend/internal/model"
	"github.com/aiworkspace/backend/internal/repository"
	"github.com/jackc/pgx/v5/pgconn"
	"gorm.io/gorm"
)

func TestKBAsyncOperationConsumerBuildsDocumentAndFinishesOperation(t *testing.T) {
	db := newTestDB(t)
	ai := &fakeAI{}
	store := &fakeStore{}
	svc := NewKBService(db, ai, store)
	kb := mustCreateKB(t, svc, userA)
	doc := mustCreateDoc(t, svc, kb.ID, model.DocStatusPending)
	ai.postData = successfulBuild(doc)
	payload, err := json.Marshal(map[string]any{
		"document_id":    strconv.FormatInt(doc.ID, 10),
		"kb_id":          strconv.FormatInt(kb.ID, 10),
		"file_path":      doc.FilePath,
		"file_name":      doc.FileName,
		"target_version": doc.DesiredVersion,
	})
	if err != nil {
		t.Fatal(err)
	}
	op, err := repository.NewAsyncOperationRepository(db).CreateOrGet(context.Background(), &model.AsyncOperation{
		AggregateType: "KB_DOCUMENT", AggregateID: doc.ID, OperationType: model.KBOperationDocumentBuild,
		IdempotencyKey: "build-document", Payload: string(payload), MaxAttempts: 1, NextRunAt: time.Now().Add(-time.Minute),
	})
	if err != nil {
		t.Fatalf("create operation: %v", err)
	}
	consumer := NewKBAsyncOperationConsumer(db, svc)
	if !consumer.ProcessNext(context.Background()) {
		t.Fatal("consumer must claim and process build operation")
	}
	if ai.callCount() != 1 || ai.calls[0] != "/embedding/build" {
		t.Fatalf("embedding calls=%v", ai.calls)
	}
	body, ok := ai.lastRequest(t).Body.(map[string]any)
	if !ok {
		t.Fatalf("embedding body type=%T", ai.lastRequest(t).Body)
	}
	if body["operation_id"] != strconv.FormatInt(op.ID, 10) {
		t.Fatalf("operation_id=%v", body["operation_id"])
	}
	if body["content_version"] != float64(doc.DesiredVersion) {
		t.Fatalf("content_version=%v", body["content_version"])
	}
	if body["fencing_token"] != float64(1) {
		t.Fatalf("fencing_token=%v", body["fencing_token"])
	}
	var gotOp model.AsyncOperation
	if err := db.First(&gotOp, op.ID).Error; err != nil {
		t.Fatal(err)
	}
	if gotOp.Status != model.AsyncOperationStatusSucceeded {
		t.Fatalf("operation status=%s", gotOp.Status)
	}
	var gotDoc model.KbDocument
	if err := db.First(&gotDoc, doc.ID).Error; err != nil {
		t.Fatal(err)
	}
	if gotDoc.Status != model.DocStatusDone || gotDoc.IndexedVersion != gotDoc.DesiredVersion {
		t.Fatalf("document=%+v", gotDoc)
	}
}

func TestKBAsyncOperationConsumerDeletesDocumentInExternalOrder(t *testing.T) {
	db := newTestDB(t)
	ai := &fakeAI{}
	store := &fakeStore{}
	svc := NewKBService(db, ai, store)
	kb := mustCreateKB(t, svc, userA)
	doc := mustCreateDoc(t, svc, kb.ID, model.DocStatusDeleting)
	doc.FilePath = "kb/document.txt"
	if err := db.Save(doc).Error; err != nil {
		t.Fatal(err)
	}
	payload, err := json.Marshal(map[string]string{
		"document_id": strconv.FormatInt(doc.ID, 10),
		"kb_id":       strconv.FormatInt(kb.ID, 10),
		"file_path":   doc.FilePath,
	})
	if err != nil {
		t.Fatal(err)
	}
	op, err := repository.NewAsyncOperationRepository(db).CreateOrGet(context.Background(), &model.AsyncOperation{
		AggregateType: "KB_DOCUMENT", AggregateID: doc.ID, OperationType: model.KBOperationDocumentDelete,
		IdempotencyKey: "delete-document", Payload: string(payload), MaxAttempts: 3, NextRunAt: time.Now().Add(-time.Minute),
	})
	if err != nil {
		t.Fatalf("create operation: %v", err)
	}
	consumer := NewKBAsyncOperationConsumer(db, svc)
	if !consumer.ProcessNext(context.Background()) {
		t.Fatal("consumer must claim and process delete operation")
	}
	if ai.callCount() != 1 || ai.calls[0] != "/embedding/delete" {
		t.Fatalf("index delete calls=%v", ai.calls)
	}
	body, ok := ai.lastRequest(t).Body.(map[string]any)
	if !ok {
		t.Fatalf("delete body type=%T", ai.lastRequest(t).Body)
	}
	want := map[string]any{
		"document_id":         strconv.FormatInt(doc.ID, 10),
		"kb_id":               strconv.FormatInt(kb.ID, 10),
		"operation_id":        strconv.FormatInt(op.ID, 10),
		"fencing_token":       float64(1),
		"delete_all_versions": true,
	}
	for key, value := range want {
		if body[key] != value {
			t.Fatalf("delete body[%s]=%v want=%v; body=%v", key, body[key], value, body)
		}
	}
	if len(store.deleted) != 1 || store.deleted[0] != doc.FilePath {
		t.Fatalf("object deletes=%v", store.deleted)
	}
	var count int64
	if err := db.Model(&model.KbDocument{}).Where("id = ?", doc.ID).Count(&count).Error; err != nil || count != 0 {
		t.Fatalf("document count=%d err=%v", count, err)
	}
	var gotOp model.AsyncOperation
	if err := db.First(&gotOp, op.ID).Error; err != nil || gotOp.Status != model.AsyncOperationStatusSucceeded {
		t.Fatalf("operation=%+v err=%v", gotOp, err)
	}
}

func createDeleteOperation(t *testing.T, db *gorm.DB, doc *model.KbDocument, kbID int64) *model.AsyncOperation {
	t.Helper()
	payload, err := json.Marshal(map[string]string{
		"document_id": strconv.FormatInt(doc.ID, 10),
		"kb_id":       strconv.FormatInt(kbID, 10),
		"file_path":   doc.FilePath,
	})
	if err != nil {
		t.Fatal(err)
	}
	op, err := repository.NewAsyncOperationRepository(db).CreateOrGet(context.Background(), &model.AsyncOperation{
		AggregateType: "KB_DOCUMENT", AggregateID: doc.ID, OperationType: model.KBOperationDocumentDelete,
		IdempotencyKey: "delete-document-" + strconv.FormatInt(doc.ID, 10), Payload: string(payload), MaxAttempts: 3, NextRunAt: time.Now().Add(-time.Minute),
	})
	if err != nil {
		t.Fatalf("create delete operation: %v", err)
	}
	return op
}

func createGCOperation(t *testing.T, db *gorm.DB, doc *model.KbDocument, contentVersion int64) *model.AsyncOperation {
	t.Helper()
	payload, err := json.Marshal(map[string]any{
		"document_id":     strconv.FormatInt(doc.ID, 10),
		"kb_id":           strconv.FormatInt(doc.KbID, 10),
		"content_version": contentVersion,
	})
	if err != nil {
		t.Fatal(err)
	}
	op, err := repository.NewAsyncOperationRepository(db).CreateOrGet(context.Background(), &model.AsyncOperation{
		AggregateType: "KB_DOCUMENT", AggregateID: doc.ID, OperationType: model.KBOperationDocumentIndexGC,
		IdempotencyKey: "gc-document-" + strconv.FormatInt(doc.ID, 10), Payload: string(payload), MaxAttempts: 3, NextRunAt: time.Now().Add(-time.Minute),
	})
	if err != nil {
		t.Fatal(err)
	}
	return op
}

func TestKBAsyncOperationConsumerGCDeletesOnlyInactiveVersion(t *testing.T) {
	db := newTestDB(t)
	ai := &fakeAI{}
	store := &fakeStore{}
	svc := NewKBService(db, ai, store)
	kb := mustCreateKB(t, svc, userA)
	doc := mustCreateDoc(t, svc, kb.ID, model.DocStatusDone)
	if err := db.Model(doc).Update("active_version", 2).Error; err != nil {
		t.Fatal(err)
	}
	op := createGCOperation(t, db, doc, 1)
	consumer := NewKBAsyncOperationConsumer(db, svc)
	if !consumer.ProcessNext(context.Background()) {
		t.Fatal("consumer must process GC")
	}
	body := ai.lastRequest(t).Body.(map[string]any)
	if body["content_version"] != float64(1) || body["delete_all_versions"] != false || body["operation_id"] != strconv.FormatInt(op.ID, 10) || body["fencing_token"] != float64(1) {
		t.Fatalf("GC body=%v", body)
	}
	if len(store.deleted) != 0 {
		t.Fatalf("GC must not delete object: %v", store.deleted)
	}
	var gotOp model.AsyncOperation
	if err := db.First(&gotOp, op.ID).Error; err != nil || gotOp.Status != model.AsyncOperationStatusSucceeded {
		t.Fatalf("GC operation=%+v err=%v", gotOp, err)
	}
	var count int64
	if err := db.Model(&model.KbDocument{}).Where("id = ?", doc.ID).Count(&count).Error; err != nil || count != 1 {
		t.Fatalf("GC deleted document count=%d err=%v", count, err)
	}
}

func TestKBAsyncOperationConsumerGCCancelsCurrentActiveVersion(t *testing.T) {
	db := newTestDB(t)
	ai := &fakeAI{}
	svc := NewKBService(db, ai, &fakeStore{})
	kb := mustCreateKB(t, svc, userA)
	doc := mustCreateDoc(t, svc, kb.ID, model.DocStatusDone)
	if err := db.Model(doc).Update("active_version", 1).Error; err != nil {
		t.Fatal(err)
	}
	op := createGCOperation(t, db, doc, 1)
	consumer := NewKBAsyncOperationConsumer(db, svc)
	if !consumer.ProcessNext(context.Background()) {
		t.Fatal("consumer must process GC")
	}
	if ai.callCount() != 0 {
		t.Fatalf("active GC called FastAPI: %v", ai.calls)
	}
	var gotOp model.AsyncOperation
	if err := db.First(&gotOp, op.ID).Error; err != nil || gotOp.Status != model.AsyncOperationStatusCancelled || gotOp.LastError == "" {
		t.Fatalf("GC operation=%+v err=%v", gotOp, err)
	}
}

func TestKBAsyncOperationConsumerRetriesDeleteAfterFastAPIFailure(t *testing.T) {
	db := newTestDB(t)
	ai := &fakeAI{sendErr: errors.New("index unavailable")}
	store := &fakeStore{}
	svc := NewKBService(db, ai, store)
	kb := mustCreateKB(t, svc, userA)
	doc := mustCreateDoc(t, svc, kb.ID, model.DocStatusDeleting)
	op := createDeleteOperation(t, db, doc, kb.ID)
	consumer := NewKBAsyncOperationConsumer(db, svc)

	if !consumer.ProcessNext(context.Background()) {
		t.Fatal("consumer must process failed delete")
	}
	var failed model.AsyncOperation
	if err := db.First(&failed, op.ID).Error; err != nil {
		t.Fatal(err)
	}
	if failed.Status != model.AsyncOperationStatusFailed || failed.Attempts != 1 || failed.LastError == "" {
		t.Fatalf("operation after failure=%+v", failed)
	}
	var count int64
	if err := db.Model(&model.KbDocument{}).Where("id = ?", doc.ID).Count(&count).Error; err != nil || count != 1 {
		t.Fatalf("document must remain as retry anchor: count=%d err=%v", count, err)
	}
	if len(store.deleted) != 0 {
		t.Fatalf("MinIO must not run after index failure: deletes=%v", store.deleted)
	}

	ai.sendErr = nil
	if err := db.Model(&model.AsyncOperation{}).Where("id = ?", op.ID).Update("next_run_at", time.Now().Add(-time.Second)).Error; err != nil {
		t.Fatal(err)
	}
	if !consumer.ProcessNext(context.Background()) {
		t.Fatal("consumer must retry due delete")
	}
	if err := db.First(&failed, op.ID).Error; err != nil || failed.Status != model.AsyncOperationStatusSucceeded || failed.Attempts != 2 {
		t.Fatalf("operation after retry=%+v err=%v", failed, err)
	}
	if err := db.Model(&model.KbDocument{}).Where("id = ?", doc.ID).Count(&count).Error; err != nil || count != 0 {
		t.Fatalf("document must be deleted after retry: count=%d err=%v", count, err)
	}
}

func TestKBAsyncOperationConsumerKeepsDeleteAnchorAfterMinIOFailure(t *testing.T) {
	db := newTestDB(t)
	ai := &fakeAI{}
	store := &fakeStore{deleteErr: errors.New("object unavailable")}
	svc := NewKBService(db, ai, store)
	kb := mustCreateKB(t, svc, userA)
	doc := mustCreateDoc(t, svc, kb.ID, model.DocStatusDeleting)
	op := createDeleteOperation(t, db, doc, kb.ID)
	consumer := NewKBAsyncOperationConsumer(db, svc)

	if !consumer.ProcessNext(context.Background()) {
		t.Fatal("consumer must process failed delete")
	}
	var failed model.AsyncOperation
	if err := db.First(&failed, op.ID).Error; err != nil || failed.Status != model.AsyncOperationStatusFailed || failed.LastError == "" {
		t.Fatalf("operation=%+v err=%v", failed, err)
	}
	var count int64
	if err := db.Model(&model.KbDocument{}).Where("id = ?", doc.ID).Count(&count).Error; err != nil || count != 1 {
		t.Fatalf("document must remain after object failure: count=%d err=%v", count, err)
	}
	if ai.callCount() != 1 || len(store.deleted) != 1 {
		t.Fatalf("external order calls=%v deletes=%v", ai.calls, store.deleted)
	}
}

func TestKBAsyncOperationConsumerDoesNotClaimOtherOperationTypes(t *testing.T) {
	db := newTestDB(t)
	svc := NewKBService(db, &fakeAI{}, &fakeStore{})
	_, err := repository.NewAsyncOperationRepository(db).CreateOrGet(context.Background(), &model.AsyncOperation{
		AggregateType: "WORKFLOW", AggregateID: 1, OperationType: "WORKFLOW_RUN",
		IdempotencyKey: "workflow-run", Payload: `{}`, MaxAttempts: 1, NextRunAt: time.Now().Add(-time.Minute),
	})
	if err != nil {
		t.Fatal(err)
	}

	if NewKBAsyncOperationConsumer(db, svc).ProcessNext(context.Background()) {
		t.Fatal("KB consumer must not process workflow operation")
	}
	var op model.AsyncOperation
	if err := db.Where("idempotency_key = ?", "workflow-run").First(&op).Error; err != nil || op.Status != model.AsyncOperationStatusPending {
		t.Fatalf("workflow operation=%+v err=%v", op, err)
	}
}

func TestKBAsyncOperationConsumerRejectsPayloadDocumentMismatch(t *testing.T) {
	db := newTestDB(t)
	ai := &fakeAI{}
	svc := NewKBService(db, ai, &fakeStore{})
	kb := mustCreateKB(t, svc, userA)
	doc := mustCreateDoc(t, svc, kb.ID, model.DocStatusPending)
	payload, err := json.Marshal(map[string]any{
		"document_id": strconv.FormatInt(doc.ID+1, 10),
		"kb_id":       strconv.FormatInt(kb.ID, 10), "target_version": doc.DesiredVersion,
	})
	if err != nil {
		t.Fatal(err)
	}
	op, err := repository.NewAsyncOperationRepository(db).CreateOrGet(context.Background(), &model.AsyncOperation{
		AggregateType: "KB_DOCUMENT", AggregateID: doc.ID, OperationType: model.KBOperationDocumentBuild,
		IdempotencyKey: "mismatched-build", Payload: string(payload), MaxAttempts: 1, NextRunAt: time.Now().Add(-time.Minute),
	})
	if err != nil {
		t.Fatal(err)
	}

	if !NewKBAsyncOperationConsumer(db, svc).ProcessNext(context.Background()) {
		t.Fatal("consumer must reject claimed malformed operation")
	}
	var got model.AsyncOperation
	if err := db.First(&got, op.ID).Error; err != nil {
		t.Fatal(err)
	}
	if got.Status != model.AsyncOperationStatusFailed || ai.callCount() != 0 {
		t.Fatalf("mismatched operation=%+v calls=%v", got, ai.calls)
	}
}

type renewFailOperationRepository struct {
	repository.AsyncOperationRepository
	renewed atomic.Bool
}

func (r *renewFailOperationRepository) RenewLease(context.Context, int64, string, int64, time.Time) error {
	r.renewed.Store(true)
	return errors.New("lease lost")
}

func TestKBAsyncOperationConsumerDoesNotFinishAfterHeartbeatLosesOwnership(t *testing.T) {
	db := newTestDB(t)
	ai := &fakeAI{}
	svc := NewKBService(db, ai, &fakeStore{})
	for i := 0; i < maxEmbeddingConcurrency; i++ {
		svc.embeddingSem <- struct{}{}
	}
	defer func() {
		for i := 0; i < maxEmbeddingConcurrency; i++ {
			<-svc.embeddingSem
		}
	}()
	kb := mustCreateKB(t, svc, userA)
	doc := mustCreateDoc(t, svc, kb.ID, model.DocStatusPending)
	payload, err := json.Marshal(map[string]any{
		"document_id": strconv.FormatInt(doc.ID, 10), "kb_id": strconv.FormatInt(kb.ID, 10),
		"file_path": doc.FilePath, "file_name": doc.FileName, "target_version": doc.DesiredVersion,
	})
	if err != nil {
		t.Fatal(err)
	}
	realRepo := repository.NewAsyncOperationRepository(db)
	op, err := realRepo.CreateOrGet(context.Background(), &model.AsyncOperation{
		AggregateType: "KB_DOCUMENT", AggregateID: doc.ID, OperationType: model.KBOperationDocumentBuild,
		IdempotencyKey: "ownership-build", Payload: string(payload), MaxAttempts: 1, NextRunAt: time.Now().Add(-time.Minute),
	})
	if err != nil {
		t.Fatal(err)
	}
	failingRepo := &renewFailOperationRepository{AsyncOperationRepository: realRepo}
	consumer := NewKBAsyncOperationConsumer(db, svc)
	consumer.repo = failingRepo
	consumer.renewInterval = time.Millisecond

	done := make(chan struct{})
	go func() { consumer.ProcessNext(context.Background()); close(done) }()
	deadline := time.Now().Add(time.Second)
	for !failingRepo.renewed.Load() && time.Now().Before(deadline) {
		time.Sleep(time.Millisecond)
	}
	if !failingRepo.renewed.Load() {
		t.Fatal("heartbeat did not attempt renewal")
	}
	select {
	case <-done:
	case <-time.After(time.Second):
		t.Fatal("consumer did not return")
	}
	var got model.AsyncOperation
	if err := db.First(&got, op.ID).Error; err != nil {
		t.Fatal(err)
	}
	if got.Status != model.AsyncOperationStatusRunning {
		t.Fatalf("lost owner must not finish operation, status=%s", got.Status)
	}
	var gotDoc model.KbDocument
	if err := db.First(&gotDoc, doc.ID).Error; err != nil {
		t.Fatal(err)
	}
	if gotDoc.Status != model.DocStatusPending || gotDoc.IndexedVersion != 0 {
		t.Fatalf("lost owner must not mutate document, document=%+v", gotDoc)
	}
	var taskCount int64
	if err := db.Model(&model.KbChunkTask{}).Where("document_id = ?", doc.ID).Count(&taskCount).Error; err != nil {
		t.Fatal(err)
	}
	if taskCount != 0 {
		t.Fatalf("lost owner must not create task, count=%d", taskCount)
	}
}

func TestKBAsyncOperationConsumerWaitsForRunningBuildBeforeDelete(t *testing.T) {
	db := newTestDB(t)
	ai := &fakeAI{}
	store := &fakeStore{}
	svc := NewKBService(db, ai, store)
	kb := mustCreateKB(t, svc, userA)
	doc := mustCreateDoc(t, svc, kb.ID, model.DocStatusDeleting)
	buildPayload, err := json.Marshal(map[string]any{
		"document_id": strconv.FormatInt(doc.ID, 10), "kb_id": strconv.FormatInt(kb.ID, 10),
		"file_path": doc.FilePath, "file_name": doc.FileName, "target_version": doc.DesiredVersion,
	})
	if err != nil {
		t.Fatal(err)
	}
	opRepo := repository.NewAsyncOperationRepository(db)
	build, err := opRepo.CreateOrGet(context.Background(), &model.AsyncOperation{
		AggregateType: "KB_DOCUMENT", AggregateID: doc.ID, OperationType: model.KBOperationDocumentBuild,
		IdempotencyKey: "running-build-before-delete", Payload: string(buildPayload), MaxAttempts: 1, NextRunAt: time.Now().Add(-2 * time.Minute),
	})
	if err != nil {
		t.Fatal(err)
	}
	claimed, err := opRepo.ClaimDueByTypes(context.Background(), "build-worker", []string{model.KBOperationDocumentBuild}, time.Now(), time.Now().Add(time.Minute))
	if err != nil || claimed == nil || claimed.ID != build.ID {
		t.Fatalf("claim build=%+v err=%v", claimed, err)
	}
	deleteOp := createDeleteOperation(t, db, doc, kb.ID)

	if !NewKBAsyncOperationConsumer(db, svc).ProcessNext(context.Background()) {
		t.Fatal("consumer must defer delete")
	}
	var got model.AsyncOperation
	if err := db.First(&got, deleteOp.ID).Error; err != nil {
		t.Fatal(err)
	}
	if got.Status != model.AsyncOperationStatusPending || got.Attempts != 0 {
		t.Fatalf("waiting delete operation must be deferred without consuming budget: %+v", got)
	}
	if ai.callCount() != 0 || len(store.deleted) != 0 {
		t.Fatalf("delete must not run while build is running: calls=%v deletes=%v", ai.calls, store.deleted)
	}

	// Simulate repeated waits across more than max_attempts; budget must remain intact.
	consumer := NewKBAsyncOperationConsumer(db, svc)
	for range 4 {
		if err := db.Model(&model.AsyncOperation{}).Where("id = ?", deleteOp.ID).Update("next_run_at", time.Now().Add(-time.Second)).Error; err != nil {
			t.Fatal(err)
		}
		if !consumer.ProcessNext(context.Background()) {
			t.Fatal("consumer must defer delete repeatedly while build is active")
		}
		if err := db.First(&got, deleteOp.ID).Error; err != nil {
			t.Fatal(err)
		}
		if got.Status != model.AsyncOperationStatusPending || got.Attempts != 0 {
			t.Fatalf("waiting drained delete budget: %+v", got)
		}
	}

	// Failing the stale build must succeed on the operation without reverting DELETING doc status.
	if err := svc.repo.FailEmbeddingBuildOperation(context.Background(), claimed.ID, claimed.LeaseOwner, claimed.FenceToken, doc.ID, doc.DesiredVersion, 0, "stale build failed"); err != nil {
		t.Fatalf("stale build failure must commit cleanly: %v", err)
	}
	var docAfterFail model.KbDocument
	if err := db.First(&docAfterFail, doc.ID).Error; err != nil {
		t.Fatal(err)
	}
	if docAfterFail.Status != model.DocStatusDeleting {
		t.Fatalf("stale build must not overwrite DELETING status: %+v", docAfterFail)
	}

	// Once build is finished, delete must proceed and complete cleanup automatically.
	if err := db.Model(&model.AsyncOperation{}).Where("id = ?", deleteOp.ID).Update("next_run_at", time.Now().Add(-time.Second)).Error; err != nil {
		t.Fatal(err)
	}
	if !consumer.ProcessNext(context.Background()) {
		t.Fatal("consumer must execute delete after build ends")
	}
	if err := db.First(&got, deleteOp.ID).Error; err != nil {
		t.Fatal(err)
	}
	if got.Status != model.AsyncOperationStatusSucceeded {
		t.Fatalf("delete did not succeed: %+v", got)
	}
	if ai.callCount() != 1 || len(store.deleted) != 1 {
		t.Fatalf("expected index and object cleanup, calls=%v deletes=%v", ai.calls, store.deleted)
	}
}

func TestKBAsyncOperationConsumerDoesNotRetryInvalidDeleteIntent(t *testing.T) {
	db := newTestDB(t)
	svc := NewKBService(db, &fakeAI{}, &fakeStore{})
	op, err := repository.NewAsyncOperationRepository(db).CreateOrGet(context.Background(), &model.AsyncOperation{
		AggregateType: "KB_DOCUMENT", AggregateID: 1, OperationType: model.KBOperationDocumentDelete,
		IdempotencyKey: "invalid-delete", Payload: `{"document_id":"2","kb_id":"1","file_path":"kb/x"}`,
		MaxAttempts: 3, NextRunAt: time.Now().Add(-time.Minute),
	})
	if err != nil {
		t.Fatal(err)
	}

	if !NewKBAsyncOperationConsumer(db, svc).ProcessNext(context.Background()) {
		t.Fatal("consumer must terminally reject invalid intent")
	}
	var got model.AsyncOperation
	if err := db.First(&got, op.ID).Error; err != nil {
		t.Fatal(err)
	}
	if got.Status != model.AsyncOperationStatusFailed || got.Attempts != 1 || got.FinishedAt == nil {
		t.Fatalf("invalid delete must be terminal after one attempt: %+v", got)
	}
}

func TestKBAsyncOperationConsumerStopReturnsAfterCancellation(t *testing.T) {
	db := newConsumerTestDB(t)
	ai := &fakeAI{sendBlock: make(chan struct{}), respectContext: true}
	svc := NewKBService(db, ai, &fakeStore{})
	kb := mustCreateKB(t, svc, userA)
	doc := mustCreateDoc(t, svc, kb.ID, model.DocStatusPending)
	payload, err := json.Marshal(map[string]any{
		"document_id": strconv.FormatInt(doc.ID, 10), "kb_id": strconv.FormatInt(kb.ID, 10),
		"file_path": doc.FilePath, "file_name": doc.FileName, "target_version": doc.DesiredVersion,
	})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := repository.NewAsyncOperationRepository(db).CreateOrGet(context.Background(), &model.AsyncOperation{
		AggregateType: "KB_DOCUMENT", AggregateID: doc.ID, OperationType: model.KBOperationDocumentBuild,
		IdempotencyKey: "blocked-build", Payload: string(payload), MaxAttempts: 1, NextRunAt: time.Now().Add(-time.Minute),
	}); err != nil {
		t.Fatal(err)
	}
	consumer := NewKBAsyncOperationConsumer(db, svc)
	ctx, cancel := context.WithCancel(context.Background())
	consumer.Start(ctx)
	started := ai.waitInFlight(1, time.Second)
	cancel()
	done := make(chan struct{})
	go func() { consumer.Stop(); close(done) }()
	select {
	case <-done:
		if !started {
			t.Fatal("build did not start")
		}
		ai.mu.Lock()
		defer ai.mu.Unlock()
		if ai.inFlight != 0 {
			t.Fatal("embedding request still running after Stop")
		}
	case <-time.After(time.Second):
		t.Fatal("Stop must return after context cancellation")
	}
}

func TestClassifyAndRetryableDatabaseErrors(t *testing.T) {
	cases := []struct {
		name      string
		err       error
		wantClass DatabaseErrorClass
		wantRetry bool
	}{
		{"pg unique 23505", &pgconn.PgError{Code: "23505"}, DBErrorUniqueViolation, false},
		{"pg fk 23503", &pgconn.PgError{Code: "23503"}, DBErrorConstraint, false},
		{"pg check 23514", &pgconn.PgError{Code: "23514"}, DBErrorConstraint, false},
		{"pg serialization 40001", &pgconn.PgError{Code: "40001"}, DBErrorRetryableTx, true},
		{"pg deadlock 40P01", &pgconn.PgError{Code: "40P01"}, DBErrorRetryableTx, true},
		{"pg lock_not_available 55P03", &pgconn.PgError{Code: "55P03"}, DBErrorLockUnavailable, true},
		{"pg query_canceled 57014", &pgconn.PgError{Code: "57014"}, DBErrorCancelled, false},
		{"pg connection_failure 08006", &pgconn.PgError{Code: "08006"}, DBErrorConnection, true},
		{"pg connection_does_not_exist 08003", &pgconn.PgError{Code: "08003"}, DBErrorConnection, true},
		{"unknown", errors.New("boom"), DBErrorUnknown, false},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if got := ClassifyDatabaseError(tc.err); got != tc.wantClass {
				t.Fatalf("ClassifyDatabaseError = %q, want %q", got, tc.wantClass)
			}
			if got := isRetryableDatabaseError(tc.err); got != tc.wantRetry {
				t.Fatalf("isRetryableDatabaseError = %v, want %v", got, tc.wantRetry)
			}
		})
	}
}
