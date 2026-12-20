package repository

import (
	"context"
	"errors"
	"fmt"
	"testing"
	"time"

	"github.com/glebarez/sqlite"
	"gorm.io/gorm"
	gormLogger "gorm.io/gorm/logger"

	"github.com/aiworkspace/backend/internal/common"
	"github.com/aiworkspace/backend/internal/model"
)

func newRepoTestDB(t *testing.T) *gorm.DB {
	t.Helper()
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{
		Logger: gormLogger.Default.LogMode(gormLogger.Silent),
	})
	if err != nil {
		t.Fatalf("open sqlite: %v", err)
	}
	if err := db.AutoMigrate(
		&model.ChatSession{}, &model.ChatMessage{}, &model.ChatModel{},
		&model.RagSession{}, &model.RagMessage{},
		&model.KbKnowledgeBase{}, &model.KbDocument{}, &model.KbChunkTask{}, &model.KbLifecycleTask{}, &model.AsyncOperation{},
		&model.KbChunkMetadata{}, &model.KbEntity{}, &model.KbRelation{},
		&model.FileInfo{}, &model.SysUser{}, &model.SysRole{}, &model.SysUserRole{},
		&model.SysJob{}, &model.SysJobLog{}, &model.UsageDaily{},
	); err != nil {
		t.Fatalf("migrate: %v", err)
	}
	sqlDB, err := db.DB()
	if err != nil {
		t.Fatalf("db handle: %v", err)
	}
	sqlDB.SetMaxOpenConns(1)
	return db
}

func TestKBRepositoryCreatesDocumentAndBuildIntentAtomically(t *testing.T) {
	db := newRepoTestDB(t)
	repo := NewKBRepository(db)
	if err := repo.CreateKB(&model.KbKnowledgeBase{UserOwnedModel: model.UserOwnedModel{BaseModel: model.BaseModel{ID: 7}}, KbName: "kb-7", Status: model.KBStatusActive}); err != nil {
		t.Fatal(err)
	}
	doc := &model.KbDocument{KbID: 7, FileName: "a.txt", FilePath: "kb/7/a.txt"}

	op, err := repo.CreateDocumentWithBuildIntent(context.Background(), doc)
	if err != nil {
		t.Fatalf("create document with intent: %v", err)
	}
	if doc.ID == 0 || doc.DesiredVersion != 1 || doc.IndexedVersion != 0 {
		t.Fatalf("unexpected document: %+v", doc)
	}
	if op.AggregateID != doc.ID || op.IdempotencyKey != fmt.Sprintf("kb-document-build:%d:v1", doc.ID) {
		t.Fatalf("unexpected build operation: %+v", op)
	}
	var count int64
	if err := db.Model(&model.AsyncOperation{}).Where("aggregate_id = ?", doc.ID).Count(&count).Error; err != nil || count != 1 {
		t.Fatalf("build intent count = %d, err=%v", count, err)
	}
}

func TestKBRepositoryCreatesStableBuildIntentForExistingDocument(t *testing.T) {
	db := newRepoTestDB(t)
	repo := NewKBRepository(db)
	doc := &model.KbDocument{KbID: 7, FileName: "existing.txt", FilePath: "kb/existing", DesiredVersion: 2, Status: model.DocStatusFailed}
	if err := db.Create(doc).Error; err != nil {
		t.Fatal(err)
	}
	first, err := repo.CreateBuildIntentForExistingDocument(context.Background(), doc.ID, doc.KbID, 2)
	if err != nil {
		t.Fatal(err)
	}
	second, err := repo.CreateBuildIntentForExistingDocument(context.Background(), doc.ID, doc.KbID, 2)
	if err != nil {
		t.Fatal(err)
	}
	if first.ID != second.ID || first.IdempotencyKey != fmt.Sprintf("kb-document-build:%d:v2", doc.ID) {
		t.Fatalf("build intents first=%+v second=%+v", first, second)
	}
}

func TestKBRepositoryDeleteCancelsPendingBuildIntent(t *testing.T) {
	db := newRepoTestDB(t)
	repo := NewKBRepository(db)
	if err := repo.CreateKB(&model.KbKnowledgeBase{UserOwnedModel: model.UserOwnedModel{BaseModel: model.BaseModel{ID: 7}}, KbName: "kb-7", Status: model.KBStatusActive}); err != nil {
		t.Fatal(err)
	}
	doc := &model.KbDocument{KbID: 7, FileName: "a.txt", FilePath: "kb/7/a.txt"}
	build, err := repo.CreateDocumentWithBuildIntent(context.Background(), doc)
	if err != nil {
		t.Fatal(err)
	}
	deleteOp, err := repo.BeginDocumentDeleteWithCleanupIntent(context.Background(), doc.ID)
	if err != nil {
		t.Fatal(err)
	}
	var gotDoc model.KbDocument
	if err := db.First(&gotDoc, doc.ID).Error; err != nil || gotDoc.Status != model.DocStatusDeleting {
		t.Fatalf("document status = %s, err=%v", gotDoc.Status, err)
	}
	var gotBuild model.AsyncOperation
	if err := db.First(&gotBuild, build.ID).Error; err != nil || gotBuild.Status != model.AsyncOperationStatusCancelled {
		t.Fatalf("build status = %s, err=%v", gotBuild.Status, err)
	}
	if deleteOp.OperationType != model.KBOperationDocumentDelete {
		t.Fatalf("unexpected delete operation: %+v", deleteOp)
	}
	repeated, err := repo.BeginDocumentDeleteWithCleanupIntent(context.Background(), doc.ID)
	if err != nil || repeated.ID != deleteOp.ID {
		t.Fatalf("repeated delete returned %+v, err=%v", repeated, err)
	}
}

func TestKBRepositoryDoesNotOverwriteDeletingDocumentStatus(t *testing.T) {
	db := newRepoTestDB(t)
	repo := NewKBRepository(db)
	doc := &model.KbDocument{KbID: 1, FileName: "a.txt", Status: model.DocStatusDeleting}
	if err := repo.CreateDocument(doc); err != nil {
		t.Fatal(err)
	}
	if err := repo.UpdateDocumentStatus(doc.ID, model.DocStatusDone); err != nil {
		t.Fatal(err)
	}
	got, err := repo.FindDocumentByID(doc.ID)
	if err != nil || got.Status != model.DocStatusDeleting {
		t.Fatalf("document status = %s, err=%v", got.Status, err)
	}
}

func TestKBRepositoryDoesNotOverwriteStaleDocumentVersionStatus(t *testing.T) {
	db := newRepoTestDB(t)
	repo := NewKBRepository(db)
	doc := &model.KbDocument{
		KbID:           1,
		FileName:       "a.txt",
		DesiredVersion: 2,
		Status:         model.DocStatusProcessing,
	}
	if err := repo.CreateDocument(doc); err != nil {
		t.Fatal(err)
	}

	updated, err := repo.UpdateDocumentStatusForVersion(doc.ID, 1, model.DocStatusDone)
	if err != nil {
		t.Fatal(err)
	}
	if updated {
		t.Fatal("stale version must not update document status")
	}
	got, err := repo.FindDocumentByID(doc.ID)
	if err != nil || got.Status != model.DocStatusProcessing {
		t.Fatalf("document status = %s, err=%v", got.Status, err)
	}
}

func TestKBRepositoryStartBuildRejectsChangedPayloadSnapshot(t *testing.T) {
	db := newRepoTestDB(t)
	repo := NewKBRepository(db)
	kb := &model.KbKnowledgeBase{KbName: "snapshot", Status: model.KBStatusActive}
	if err := db.Create(kb).Error; err != nil {
		t.Fatal(err)
	}
	doc := &model.KbDocument{KbID: kb.ID, FileName: "new.txt", FilePath: "kb/new", Status: model.DocStatusPending, DesiredVersion: 1}
	if err := db.Create(doc).Error; err != nil {
		t.Fatal(err)
	}
	payload := fmt.Sprintf(`{"document_id":"%d","kb_id":"%d","file_path":"kb/old","file_name":"old.txt","target_version":1}`, doc.ID, kb.ID)
	op, err := CreateOrGetAsyncOperation(context.Background(), db, &model.AsyncOperation{
		AggregateType: "KB_DOCUMENT", AggregateID: doc.ID, OperationType: model.KBOperationDocumentBuild,
		IdempotencyKey: "snapshot-build", Payload: payload, MaxAttempts: 1, NextRunAt: time.Now().Add(-time.Minute),
	})
	if err != nil {
		t.Fatal(err)
	}
	claimed, err := NewAsyncOperationRepository(db).ClaimDue(context.Background(), "worker", time.Now(), time.Now().Add(time.Minute))
	if err != nil || claimed == nil || claimed.ID != op.ID {
		t.Fatalf("claim=%+v err=%v", claimed, err)
	}
	task := &model.KbChunkTask{DocumentID: doc.ID, TaskStatus: model.TaskStatusRunning}
	err = repo.StartEmbeddingBuildOperation(context.Background(), claimed.ID, "worker", claimed.FenceToken, doc.ID, kb.ID, 1, "kb/old", "old.txt", task)
	assertBizCode(t, err, common.CodeConflict)
	var count int64
	if err := db.Model(&model.KbChunkTask{}).Count(&count).Error; err != nil || count != 0 {
		t.Fatalf("task count=%d err=%v", count, err)
	}
}

func TestKBRepositoryStartBuildRejectsAlreadyActiveTargetVersion(t *testing.T) {
	db := newRepoTestDB(t)
	repo := NewKBRepository(db)
	kb := &model.KbKnowledgeBase{KbName: "active-target", Status: model.KBStatusActive}
	if err := db.Create(kb).Error; err != nil {
		t.Fatal(err)
	}
	doc := &model.KbDocument{
		KbID: kb.ID, FileName: "active.txt", FilePath: "kb/active",
		Status: model.DocStatusDone, DesiredVersion: 2, IndexedVersion: 2, ActiveVersion: 2,
	}
	if err := db.Create(doc).Error; err != nil {
		t.Fatal(err)
	}
	payload := fmt.Sprintf(`{"document_id":"%d","kb_id":"%d","file_path":"%s","file_name":"%s","target_version":2}`, doc.ID, kb.ID, doc.FilePath, doc.FileName)
	op, err := CreateOrGetAsyncOperation(context.Background(), db, &model.AsyncOperation{
		AggregateType: "KB_DOCUMENT", AggregateID: doc.ID, OperationType: model.KBOperationDocumentBuild,
		IdempotencyKey: "already-active-build", Payload: payload, MaxAttempts: 1, NextRunAt: time.Now().Add(-time.Minute),
	})
	if err != nil {
		t.Fatal(err)
	}
	claimed, err := NewAsyncOperationRepository(db).ClaimDue(context.Background(), "worker", time.Now(), time.Now().Add(time.Minute))
	if err != nil || claimed == nil || claimed.ID != op.ID {
		t.Fatalf("claim=%+v err=%v", claimed, err)
	}
	task := &model.KbChunkTask{DocumentID: doc.ID, TaskStatus: model.TaskStatusRunning}
	err = repo.StartEmbeddingBuildOperation(context.Background(), claimed.ID, "worker", claimed.FenceToken, doc.ID, kb.ID, 2, doc.FilePath, doc.FileName, task)
	assertBizCode(t, err, common.CodeConflict)
	var count int64
	if err := db.Model(&model.KbChunkTask{}).Count(&count).Error; err != nil || count != 0 {
		t.Fatalf("task count=%d err=%v", count, err)
	}
}

func TestKBRepositoryReconcileStuckSkipsDocumentWithActiveBuildLease(t *testing.T) {
	db := newRepoTestDB(t)
	repo := NewKBRepository(db)
	kb := &model.KbKnowledgeBase{KbName: "leased", Status: model.KBStatusActive}
	kb.CreateBy = 1
	if err := db.Create(kb).Error; err != nil {
		t.Fatal(err)
	}
	doc := &model.KbDocument{KbID: kb.ID, FileName: "leased.txt", FilePath: "kb/leased", Status: model.DocStatusProcessing, DesiredVersion: 1}
	if err := db.Create(doc).Error; err != nil {
		t.Fatal(err)
	}
	task := &model.KbChunkTask{DocumentID: doc.ID, TaskStatus: model.TaskStatusRunning}
	if err := db.Create(task).Error; err != nil {
		t.Fatal(err)
	}
	old := time.Now().Add(-time.Hour)
	if err := db.Model(doc).Update("update_time", old).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Model(task).Update("update_time", old).Error; err != nil {
		t.Fatal(err)
	}
	payload := fmt.Sprintf(`{"document_id":"%d","kb_id":"%d","file_path":"%s","target_version":1}`, doc.ID, kb.ID, doc.FilePath)
	op, err := CreateOrGetAsyncOperation(context.Background(), db, &model.AsyncOperation{
		AggregateType: "KB_DOCUMENT", AggregateID: doc.ID, OperationType: model.KBOperationDocumentBuild,
		IdempotencyKey: "active-build-lease", Payload: payload, Status: model.AsyncOperationStatusRunning,
		Attempts: 1, MaxAttempts: 1, LeaseOwner: "worker", LeaseUntil: ptrTime(time.Now().Add(time.Minute)), FenceToken: 1,
	})
	if err != nil || op.ID == 0 {
		t.Fatalf("create operation: op=%+v err=%v", op, err)
	}

	changed, err := repo.ReconcileStuck(10 * time.Minute)
	if err != nil || changed != 0 {
		t.Fatalf("reconcile changed=%d err=%v", changed, err)
	}
	if err := db.First(doc, doc.ID).Error; err != nil || doc.Status != model.DocStatusProcessing {
		t.Fatalf("document=%+v err=%v", doc, err)
	}
	if err := db.First(task, task.ID).Error; err != nil || task.TaskStatus != model.TaskStatusRunning {
		t.Fatalf("task=%+v err=%v", task, err)
	}
}

func ptrTime(value time.Time) *time.Time { return &value }

func TestKBRepositoryCompletesDeleteWhenDocumentAlreadyMissing(t *testing.T) {
	db := newRepoTestDB(t)
	repo := NewKBRepository(db)
	op, err := CreateOrGetAsyncOperation(context.Background(), db, &model.AsyncOperation{
		AggregateType:  "KB_DOCUMENT",
		AggregateID:    404,
		OperationType:  model.KBOperationDocumentDelete,
		IdempotencyKey: "missing-document-delete:404",
		Payload:        `{"document_id":"404","kb_id":"7","file_path":"kb/missing.txt"}`,
		MaxAttempts:    3,
		NextRunAt:      time.Now().Add(-time.Minute),
	})
	if err != nil {
		t.Fatalf("create delete operation: %v", err)
	}
	claimed, err := NewAsyncOperationRepository(db).ClaimDue(context.Background(), "worker", time.Now(), time.Now().Add(time.Minute))
	if err != nil || claimed == nil || claimed.ID != op.ID {
		t.Fatalf("claim delete operation=%+v err=%v", claimed, err)
	}

	completed, err := repo.CompleteDocumentDeleteOperation(
		context.Background(), claimed.ID, "worker", claimed.FenceToken, 404, 7,
	)
	if err != nil || !completed {
		t.Fatalf("missing document must complete idempotently: completed=%v err=%v", completed, err)
	}
	var got model.AsyncOperation
	if err := db.First(&got, claimed.ID).Error; err != nil {
		t.Fatalf("find operation: %v", err)
	}
	if got.Status != model.AsyncOperationStatusSucceeded {
		t.Fatalf("operation status=%s", got.Status)
	}
}

func TestKBRepositoryRejectsDocumentDeleteAfterLeaseOwnershipChanges(t *testing.T) {
	db := newRepoTestDB(t)
	repo := NewKBRepository(db)
	doc := &model.KbDocument{KbID: 7, FileName: "deleting.txt", FilePath: "kb/deleting.txt", Status: model.DocStatusDeleting}
	if err := repo.CreateDocument(doc); err != nil {
		t.Fatalf("create deleting document: %v", err)
	}
	op, err := CreateOrGetAsyncOperation(context.Background(), db, &model.AsyncOperation{
		AggregateType:  "KB_DOCUMENT",
		AggregateID:    doc.ID,
		OperationType:  model.KBOperationDocumentDelete,
		IdempotencyKey: fmt.Sprintf("fenced-delete:%d", doc.ID),
		Payload:        fmt.Sprintf(`{"document_id":"%d","kb_id":"7","file_path":"kb/deleting.txt"}`, doc.ID),
		MaxAttempts:    3,
		NextRunAt:      time.Now().Add(-time.Minute),
	})
	if err != nil {
		t.Fatalf("create delete operation: %v", err)
	}
	claimed, err := NewAsyncOperationRepository(db).ClaimDue(context.Background(), "worker-a", time.Now(), time.Now().Add(time.Minute))
	if err != nil || claimed == nil || claimed.ID != op.ID {
		t.Fatalf("claim delete operation=%+v err=%v", claimed, err)
	}
	if err := db.Model(&model.AsyncOperation{}).Where("id = ?", claimed.ID).Updates(map[string]any{
		"lease_owner": "worker-b",
		"fence_token": claimed.FenceToken + 1,
		"lease_until": time.Now().Add(time.Minute),
	}).Error; err != nil {
		t.Fatalf("transfer operation ownership: %v", err)
	}

	completed, err := repo.CompleteDocumentDeleteOperation(
		context.Background(), claimed.ID, "worker-a", claimed.FenceToken, doc.ID, doc.KbID,
	)
	if err == nil || completed {
		t.Fatalf("stale owner must be rejected: completed=%v err=%v", completed, err)
	}
	if _, err := repo.FindDocumentByID(doc.ID); err != nil {
		t.Fatalf("document must remain after stale completion: %v", err)
	}
	var got model.AsyncOperation
	if err := db.First(&got, claimed.ID).Error; err != nil {
		t.Fatalf("find operation: %v", err)
	}
	if got.Status != model.AsyncOperationStatusRunning || got.LeaseOwner != "worker-b" {
		t.Fatalf("new owner operation changed: %+v", got)
	}
}

func TestKBRepositoryCascadesDeletingDocumentOnly(t *testing.T) {
	db := newRepoTestDB(t)
	repo := NewKBRepository(db)
	deleting := &model.KbDocument{KbID: 7, FileName: "deleting.txt", Status: model.DocStatusDeleting}
	active := &model.KbDocument{KbID: 7, FileName: "active.txt", Status: model.DocStatusDone}
	if err := repo.CreateDocument(deleting); err != nil {
		t.Fatalf("create deleting document: %v", err)
	}
	if err := repo.CreateDocument(active); err != nil {
		t.Fatalf("create active document: %v", err)
	}
	for _, record := range []any{
		&model.KbChunkMetadata{KbID: 7, DocumentID: deleting.ID, ChunkID: "deleting-chunk"},
		&model.KbChunkMetadata{KbID: 7, DocumentID: active.ID, ChunkID: "active-chunk"},
		&model.KbEntity{KbID: 7, DocumentID: deleting.ID, Name: "deleting-entity"},
		&model.KbEntity{KbID: 7, DocumentID: active.ID, Name: "active-entity"},
		&model.KbRelation{KbID: 7, DocumentID: deleting.ID, Source: "a", Target: "b"},
		&model.KbRelation{KbID: 7, DocumentID: active.ID, Source: "a", Target: "b"},
		&model.KbChunkTask{DocumentID: deleting.ID, TaskStatus: model.TaskStatusSuccess},
		&model.KbChunkTask{DocumentID: active.ID, TaskStatus: model.TaskStatusSuccess},
	} {
		if err := db.Create(record).Error; err != nil {
			t.Fatalf("create related record: %v", err)
		}
	}

	deleted, err := repo.DeleteDeletingDocumentCascade(deleting.ID, deleting.KbID)
	if err != nil {
		t.Fatalf("cascade deleting document: %v", err)
	}
	if !deleted {
		t.Fatal("deleting document must be cascaded")
	}
	for _, value := range []any{&model.KbDocument{}, &model.KbChunkMetadata{}, &model.KbEntity{}, &model.KbRelation{}, &model.KbChunkTask{}} {
		var count int64
		query := db.Model(value)
		if _, ok := value.(*model.KbChunkTask); ok {
			query = query.Where("document_id = ?", deleting.ID)
		} else if _, ok := value.(*model.KbDocument); ok {
			query = query.Where("id = ?", deleting.ID)
		} else {
			query = query.Where("document_id = ?", deleting.ID)
		}
		if err := query.Count(&count).Error; err != nil || count != 0 {
			t.Fatalf("%T for deleting document count=%d err=%v", value, count, err)
		}
	}
	var activeDocument model.KbDocument
	if err := db.First(&activeDocument, active.ID).Error; err != nil {
		t.Fatalf("active document must remain: %v", err)
	}
	for _, value := range []any{&model.KbChunkMetadata{}, &model.KbEntity{}, &model.KbRelation{}, &model.KbChunkTask{}} {
		var count int64
		query := db.Model(value)
		if _, ok := value.(*model.KbChunkTask); ok {
			query = query.Where("document_id = ?", active.ID)
		} else {
			query = query.Where("document_id = ?", active.ID)
		}
		if err := query.Count(&count).Error; err != nil || count != 1 {
			t.Fatalf("%T for active document count=%d err=%v", value, count, err)
		}
	}
}

func TestKBRepositoryDoesNotCascadeNonDeletingDocument(t *testing.T) {
	db := newRepoTestDB(t)
	repo := NewKBRepository(db)
	doc := &model.KbDocument{KbID: 7, FileName: "active.txt", Status: model.DocStatusDone}
	if err := repo.CreateDocument(doc); err != nil {
		t.Fatalf("create active document: %v", err)
	}

	deleted, err := repo.DeleteDeletingDocumentCascade(doc.ID, doc.KbID)
	if err != nil {
		t.Fatalf("cascade active document: %v", err)
	}
	if deleted {
		t.Fatal("non-deleting document must not be cascaded")
	}
	if _, err := repo.FindDocumentByID(doc.ID); err != nil {
		t.Fatalf("active document must remain: %v", err)
	}
}

func TestKBRepositoryCompletesCurrentEmbeddingBuildAtomically(t *testing.T) {
	db := newRepoTestDB(t)
	repo := NewKBRepository(db)
	kb := &model.KbKnowledgeBase{KbName: "kb", Status: model.KBStatusActive}
	if err := db.Create(kb).Error; err != nil {
		t.Fatalf("create KB: %v", err)
	}
	doc := &model.KbDocument{KbID: kb.ID, FileName: "a.txt", FilePath: "kb/a.txt", DesiredVersion: 2, IndexedVersion: 1, ActiveVersion: 1, Status: model.DocStatusPending}
	if err := repo.CreateDocument(doc); err != nil {
		t.Fatalf("create document: %v", err)
	}
	op, err := CreateOrGetAsyncOperation(context.Background(), db, &model.AsyncOperation{
		AggregateType:  "KB_DOCUMENT",
		AggregateID:    doc.ID,
		OperationType:  model.KBOperationDocumentBuild,
		IdempotencyKey: fmt.Sprintf("complete-build:%d:v2", doc.ID),
		Payload:        fmt.Sprintf(`{"document_id":"%d","kb_id":"%d","file_path":"kb/a.txt","file_name":"a.txt","target_version":2}`, doc.ID, kb.ID),
		MaxAttempts:    1,
		NextRunAt:      time.Now().Add(-time.Minute),
	})
	if err != nil {
		t.Fatalf("create build operation: %v", err)
	}
	claimed, err := NewAsyncOperationRepository(db).ClaimDue(context.Background(), "worker", time.Now(), time.Now().Add(time.Minute))
	if err != nil || claimed == nil || claimed.ID != op.ID {
		t.Fatalf("claim build operation=%+v err=%v", claimed, err)
	}
	task := &model.KbChunkTask{DocumentID: doc.ID, TaskStatus: model.TaskStatusRunning}
	if err := repo.StartEmbeddingBuildOperation(context.Background(), claimed.ID, "worker", claimed.FenceToken, doc.ID, kb.ID, 2, doc.FilePath, doc.FileName, task); err != nil {
		t.Fatalf("start embedding build: %v", err)
	}
	if err := repo.StartEmbeddingBuildOperation(context.Background(), claimed.ID, "worker", claimed.FenceToken, doc.ID, kb.ID, 2, doc.FilePath, doc.FileName, &model.KbChunkTask{DocumentID: doc.ID}); err == nil {
		t.Fatal("duplicate dispatch accepted")
	}
	if err := db.Create(&model.KbChunkMetadata{KbID: kb.ID, DocumentID: doc.ID, ChunkID: "old"}).Error; err != nil {
		t.Fatalf("create old metadata: %v", err)
	}

	completed, err := repo.CompleteEmbeddingBuildOperation(
		context.Background(),
		claimed.ID,
		"worker",
		claimed.FenceToken,
		kb.ID,
		doc.ID,
		2,
		task.ID,
		[]model.KbChunkMetadata{{KbID: kb.ID, DocumentID: doc.ID, ChunkID: "new"}},
		[]model.KbEntity{{KbID: kb.ID, DocumentID: doc.ID, Name: "entity"}},
		[]model.KbRelation{{KbID: kb.ID, DocumentID: doc.ID, Source: "a", Target: "b"}},
	)
	if err != nil {
		t.Fatalf("complete embedding build: %v", err)
	}
	if !completed {
		t.Fatal("current build must complete")
	}
	var gotDoc model.KbDocument
	if err := db.First(&gotDoc, doc.ID).Error; err != nil {
		t.Fatalf("find document: %v", err)
	}
	if gotDoc.Status != model.DocStatusDone || gotDoc.IndexedVersion != 2 || gotDoc.ActiveVersion != 2 {
		t.Fatalf("published document=%+v", gotDoc)
	}
	var gotTask model.KbChunkTask
	if err := db.First(&gotTask, task.ID).Error; err != nil {
		t.Fatalf("find task: %v", err)
	}
	if gotTask.TaskStatus != model.TaskStatusSuccess {
		t.Fatalf("task status=%s, want SUCCESS", gotTask.TaskStatus)
	}
	var chunks []model.KbChunkMetadata
	if err := db.Where("document_id = ?", doc.ID).Find(&chunks).Error; err != nil || len(chunks) != 1 || chunks[0].ChunkID != "new" {
		t.Fatalf("chunks=%+v err=%v", chunks, err)
	}
}

func TestKBRepositoryStaleOrUnownedBuildKeepsActiveVersion(t *testing.T) {
	db := newRepoTestDB(t)
	repo := NewKBRepository(db)
	kb := &model.KbKnowledgeBase{KbName: "kb", Status: model.KBStatusActive}
	if err := db.Create(kb).Error; err != nil {
		t.Fatal(err)
	}
	doc := &model.KbDocument{KbID: kb.ID, FileName: "a.txt", FilePath: "kb/a.txt", DesiredVersion: 2, IndexedVersion: 1, ActiveVersion: 1, Status: model.DocStatusProcessing}
	if err := db.Create(doc).Error; err != nil {
		t.Fatal(err)
	}
	task := &model.KbChunkTask{DocumentID: doc.ID, TaskStatus: model.TaskStatusRunning}
	if err := db.Create(task).Error; err != nil {
		t.Fatal(err)
	}
	op := &model.AsyncOperation{
		AggregateType: "KB_DOCUMENT", AggregateID: doc.ID, OperationType: model.KBOperationDocumentBuild,
		IdempotencyKey: "unowned-build", Payload: `{}`, Status: model.AsyncOperationStatusRunning,
		Attempts: 1, MaxAttempts: 1, LeaseOwner: "worker", FenceToken: 3,
	}
	leaseUntil := time.Now().Add(time.Minute)
	op.LeaseUntil = &leaseUntil
	if err := db.Create(op).Error; err != nil {
		t.Fatal(err)
	}

	completed, err := repo.CompleteEmbeddingBuildOperation(context.Background(), op.ID, "stale-worker", op.FenceToken, kb.ID, doc.ID, 2, task.ID, nil, nil, nil)
	assertBizCode(t, err, common.CodeConflict)
	if completed {
		t.Fatal("unowned build must not complete")
	}
	var gotDoc model.KbDocument
	if err := db.First(&gotDoc, doc.ID).Error; err != nil {
		t.Fatal(err)
	}
	if gotDoc.ActiveVersion != 1 || gotDoc.IndexedVersion != 1 {
		t.Fatalf("unowned build changed document=%+v", gotDoc)
	}
	var gotOp model.AsyncOperation
	if err := db.First(&gotOp, op.ID).Error; err != nil {
		t.Fatal(err)
	}
	if gotOp.Status != model.AsyncOperationStatusRunning {
		t.Fatalf("unowned build changed operation=%+v", gotOp)
	}
}

func TestKBRepositoryPublishRollbackKeepsActiveVersion(t *testing.T) {
	db := newRepoTestDB(t)
	repo := NewKBRepository(db)
	kb := &model.KbKnowledgeBase{KbName: "kb", Status: model.KBStatusActive}
	if err := db.Create(kb).Error; err != nil {
		t.Fatal(err)
	}
	doc := &model.KbDocument{KbID: kb.ID, FileName: "a.txt", FilePath: "kb/a.txt", DesiredVersion: 2, IndexedVersion: 1, ActiveVersion: 1, Status: model.DocStatusProcessing}
	if err := db.Create(doc).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Create(&model.KbChunkMetadata{KbID: kb.ID, DocumentID: doc.ID, ChunkID: "old"}).Error; err != nil {
		t.Fatal(err)
	}
	op := &model.AsyncOperation{
		AggregateType: "KB_DOCUMENT", AggregateID: doc.ID, OperationType: model.KBOperationDocumentBuild,
		IdempotencyKey: "rollback-build", Payload: `{}`, Status: model.AsyncOperationStatusRunning,
		Attempts: 1, MaxAttempts: 1, LeaseOwner: "worker", FenceToken: 4,
	}
	leaseUntil := time.Now().Add(time.Minute)
	op.LeaseUntil = &leaseUntil
	if err := db.Create(op).Error; err != nil {
		t.Fatal(err)
	}

	completed, err := repo.CompleteEmbeddingBuildOperation(context.Background(), op.ID, "worker", op.FenceToken, kb.ID, doc.ID, 2, 9999, []model.KbChunkMetadata{{KbID: kb.ID, DocumentID: doc.ID, ChunkID: "new"}}, nil, nil)
	assertBizCode(t, err, common.CodeConflict)
	if completed {
		t.Fatal("publish with invalid task must not complete")
	}
	var gotDoc model.KbDocument
	if err := db.First(&gotDoc, doc.ID).Error; err != nil {
		t.Fatal(err)
	}
	if gotDoc.ActiveVersion != 1 || gotDoc.IndexedVersion != 1 || gotDoc.Status != model.DocStatusProcessing {
		t.Fatalf("failed publish changed document=%+v", gotDoc)
	}
	var chunks []model.KbChunkMetadata
	if err := db.Where("document_id = ?", doc.ID).Find(&chunks).Error; err != nil || len(chunks) != 1 || chunks[0].ChunkID != "old" {
		t.Fatalf("failed publish metadata=%+v err=%v", chunks, err)
	}
	var gotOp model.AsyncOperation
	if err := db.First(&gotOp, op.ID).Error; err != nil || gotOp.Status != model.AsyncOperationStatusRunning {
		t.Fatalf("failed publish operation=%+v err=%v", gotOp, err)
	}
}

func TestKBRepositoryPublishCreatesStableGCIntent(t *testing.T) {
	db := newRepoTestDB(t)
	repo := NewKBRepository(db)
	kb := &model.KbKnowledgeBase{KbName: "kb", Status: model.KBStatusActive}
	if err := db.Create(kb).Error; err != nil {
		t.Fatal(err)
	}
	doc := &model.KbDocument{KbID: kb.ID, FileName: "a.txt", DesiredVersion: 2, IndexedVersion: 1, ActiveVersion: 1, Status: model.DocStatusProcessing}
	if err := db.Create(doc).Error; err != nil {
		t.Fatal(err)
	}
	task := &model.KbChunkTask{DocumentID: doc.ID, TaskStatus: model.TaskStatusRunning}
	if err := db.Create(task).Error; err != nil {
		t.Fatal(err)
	}
	op := &model.AsyncOperation{
		AggregateType: "KB_DOCUMENT", AggregateID: doc.ID, OperationType: model.KBOperationDocumentBuild,
		IdempotencyKey: "gc-source-build", Payload: `{}`, Status: model.AsyncOperationStatusRunning,
		Attempts: 1, MaxAttempts: 1, LeaseOwner: "worker", FenceToken: 1,
	}
	leaseUntil := time.Now().Add(time.Minute)
	op.LeaseUntil = &leaseUntil
	if err := db.Create(op).Error; err != nil {
		t.Fatal(err)
	}

	completed, err := repo.CompleteEmbeddingBuildOperation(context.Background(), op.ID, "worker", op.FenceToken, kb.ID, doc.ID, 2, task.ID, nil, nil, nil)
	assertBizCode(t, err, common.CodeConflict)
	if completed {
		t.Fatal("empty build must not switch the active version")
	}
	chunks := []model.KbChunkMetadata{{KbID: kb.ID, DocumentID: doc.ID, ChunkID: "new"}}
	completed, err = repo.CompleteEmbeddingBuildOperation(context.Background(), op.ID, "worker", op.FenceToken, kb.ID, doc.ID, 2, task.ID, chunks, nil, nil)
	if err != nil || !completed {
		t.Fatalf("publish completed=%v err=%v", completed, err)
	}
	var gc model.AsyncOperation
	if err := db.Where("idempotency_key = ?", fmt.Sprintf("kb-document-index-gc:%d:v1", doc.ID)).First(&gc).Error; err != nil {
		t.Fatalf("find GC intent: %v", err)
	}
	if gc.OperationType != model.KBOperationDocumentIndexGC || gc.AggregateID != doc.ID {
		t.Fatalf("GC operation=%+v", gc)
	}
	wantPayload := fmt.Sprintf(`{"content_version":1,"document_id":"%d","kb_id":"%d"}`, doc.ID, doc.KbID)
	if gc.Payload != wantPayload {
		t.Fatalf("GC payload=%s want=%s", gc.Payload, wantPayload)
	}
}

func TestKBRepositoryPublishFromVersionZeroDoesNotCreateGCIntent(t *testing.T) {
	db := newRepoTestDB(t)
	repo := NewKBRepository(db)
	kb := &model.KbKnowledgeBase{KbName: "kb", Status: model.KBStatusActive}
	if err := db.Create(kb).Error; err != nil {
		t.Fatal(err)
	}
	doc := &model.KbDocument{KbID: kb.ID, FileName: "a.txt", DesiredVersion: 1, ActiveVersion: 0, Status: model.DocStatusProcessing}
	if err := db.Create(doc).Error; err != nil {
		t.Fatal(err)
	}
	task := &model.KbChunkTask{DocumentID: doc.ID, TaskStatus: model.TaskStatusRunning}
	if err := db.Create(task).Error; err != nil {
		t.Fatal(err)
	}
	op := &model.AsyncOperation{
		AggregateType: "KB_DOCUMENT", AggregateID: doc.ID, OperationType: model.KBOperationDocumentBuild,
		IdempotencyKey: "v0-source-build", Payload: `{}`, Status: model.AsyncOperationStatusRunning,
		Attempts: 1, MaxAttempts: 1, LeaseOwner: "worker", FenceToken: 1,
	}
	leaseUntil := time.Now().Add(time.Minute)
	op.LeaseUntil = &leaseUntil
	if err := db.Create(op).Error; err != nil {
		t.Fatal(err)
	}

	chunks := []model.KbChunkMetadata{{KbID: kb.ID, DocumentID: doc.ID, ChunkID: "first"}}
	completed, err := repo.CompleteEmbeddingBuildOperation(context.Background(), op.ID, "worker", op.FenceToken, kb.ID, doc.ID, 1, task.ID, chunks, nil, nil)
	if err != nil || !completed {
		t.Fatalf("publish completed=%v err=%v", completed, err)
	}
	var count int64
	if err := db.Model(&model.AsyncOperation{}).Where("operation_type = ?", model.KBOperationDocumentIndexGC).Count(&count).Error; err != nil || count != 0 {
		t.Fatalf("GC intent count=%d err=%v", count, err)
	}
}

func TestKBRepositoryPublishRollbackDoesNotCreateGCIntent(t *testing.T) {
	db := newRepoTestDB(t)
	repo := NewKBRepository(db)
	kb := &model.KbKnowledgeBase{KbName: "kb", Status: model.KBStatusActive}
	if err := db.Create(kb).Error; err != nil {
		t.Fatal(err)
	}
	doc := &model.KbDocument{KbID: kb.ID, FileName: "a.txt", DesiredVersion: 2, IndexedVersion: 1, ActiveVersion: 1, Status: model.DocStatusProcessing}
	if err := db.Create(doc).Error; err != nil {
		t.Fatal(err)
	}
	op := &model.AsyncOperation{
		AggregateType: "KB_DOCUMENT", AggregateID: doc.ID, OperationType: model.KBOperationDocumentBuild,
		IdempotencyKey: "rollback-gc-source", Payload: `{}`, Status: model.AsyncOperationStatusRunning,
		Attempts: 1, MaxAttempts: 1, LeaseOwner: "worker", FenceToken: 1,
	}
	leaseUntil := time.Now().Add(time.Minute)
	op.LeaseUntil = &leaseUntil
	if err := db.Create(op).Error; err != nil {
		t.Fatal(err)
	}

	chunks := []model.KbChunkMetadata{{KbID: kb.ID, DocumentID: doc.ID, ChunkID: "new"}}
	completed, err := repo.CompleteEmbeddingBuildOperation(context.Background(), op.ID, "worker", op.FenceToken, kb.ID, doc.ID, 2, 9999, chunks, nil, nil)
	assertBizCode(t, err, common.CodeConflict)
	if completed {
		t.Fatal("failed publish must not complete")
	}
	var count int64
	if err := db.Model(&model.AsyncOperation{}).Where("operation_type = ?", model.KBOperationDocumentIndexGC).Count(&count).Error; err != nil || count != 0 {
		t.Fatalf("rolled back GC intent count=%d err=%v", count, err)
	}
}

func TestKBRepositoryDoesNotCompleteStaleEmbeddingBuild(t *testing.T) {
	db := newRepoTestDB(t)
	repo := NewKBRepository(db)
	kb := &model.KbKnowledgeBase{KbName: "kb", Status: model.KBStatusActive}
	if err := db.Create(kb).Error; err != nil {
		t.Fatalf("create KB: %v", err)
	}
	doc := &model.KbDocument{KbID: kb.ID, FileName: "a.txt", DesiredVersion: 3, IndexedVersion: 1, Status: model.DocStatusProcessing}
	if err := repo.CreateDocument(doc); err != nil {
		t.Fatalf("create document: %v", err)
	}
	task := &model.KbChunkTask{DocumentID: doc.ID, TaskStatus: model.TaskStatusRunning}
	if err := repo.CreateEmbeddingTask(task); err != nil {
		t.Fatalf("create embedding task: %v", err)
	}

	completed, err := repo.CompleteEmbeddingBuild(kb.ID, doc.ID, 2, task.ID, nil, nil, nil)
	if err != nil {
		t.Fatalf("complete stale embedding build: %v", err)
	}
	if completed {
		t.Fatal("stale build must not complete")
	}
	var gotDoc model.KbDocument
	if err := db.First(&gotDoc, doc.ID).Error; err != nil {
		t.Fatalf("find document: %v", err)
	}
	if gotDoc.Status != model.DocStatusProcessing || gotDoc.IndexedVersion != 1 {
		t.Fatalf("stale build changed document: %+v", gotDoc)
	}
}

func TestKBRepositoryListsActiveVersionsAcrossDocumentStatuses(t *testing.T) {
	db := newRepoTestDB(t)
	repo := NewKBRepository(db)
	kb := &model.KbKnowledgeBase{KbName: "active-map", Status: model.KBStatusActive}
	if err := db.Create(kb).Error; err != nil {
		t.Fatal(err)
	}
	docs := []model.KbDocument{
		{KbID: kb.ID, FileName: "done", ActiveVersion: 1, Status: model.DocStatusDone},
		{KbID: kb.ID, FileName: "processing", ActiveVersion: 1, Status: model.DocStatusProcessing},
		{KbID: kb.ID, FileName: "failed", ActiveVersion: 2, Status: model.DocStatusFailed},
		{KbID: kb.ID, FileName: "deleting", ActiveVersion: 1, Status: model.DocStatusDeleting},
		{KbID: kb.ID, FileName: "zero", ActiveVersion: 0, Status: model.DocStatusDone},
	}
	if err := db.Create(&docs).Error; err != nil {
		t.Fatal(err)
	}

	got, err := repo.ListActiveDocumentVersions(context.Background(), kb.ID)
	if err != nil {
		t.Fatal(err)
	}
	want := map[string]int64{
		fmt.Sprint(docs[0].ID): 1,
		fmt.Sprint(docs[1].ID): 1,
		fmt.Sprint(docs[2].ID): 2,
	}
	if len(got) != len(want) {
		t.Fatalf("active versions=%v want=%v", got, want)
	}
	for id, version := range want {
		if got[id] != version {
			t.Fatalf("active versions=%v want=%v", got, want)
		}
	}
}

func TestKBRepositoryGCRejectsCurrentActiveVersion(t *testing.T) {
	db := newRepoTestDB(t)
	repo := NewKBRepository(db)
	doc := &model.KbDocument{KbID: 7, FileName: "active", ActiveVersion: 2, Status: model.DocStatusDone}
	if err := db.Create(doc).Error; err != nil {
		t.Fatal(err)
	}
	allowed, err := repo.CanDeleteDocumentIndexVersion(context.Background(), doc.ID, doc.KbID, doc.ActiveVersion)
	if err != nil {
		t.Fatal(err)
	}
	if allowed {
		t.Fatal("current active version must not be GC eligible")
	}
}

func TestKBRepositoryGCAllowsInactiveOrDeletedDocumentVersion(t *testing.T) {
	db := newRepoTestDB(t)
	repo := NewKBRepository(db)
	doc := &model.KbDocument{KbID: 7, FileName: "active", ActiveVersion: 2, Status: model.DocStatusDone}
	if err := db.Create(doc).Error; err != nil {
		t.Fatal(err)
	}
	allowed, err := repo.CanDeleteDocumentIndexVersion(context.Background(), doc.ID, doc.KbID, 1)
	if err != nil || !allowed {
		t.Fatalf("inactive version allowed=%v err=%v", allowed, err)
	}
	allowed, err = repo.CanDeleteDocumentIndexVersion(context.Background(), doc.ID+999, doc.KbID, 1)
	if err != nil || !allowed {
		t.Fatalf("deleted document version allowed=%v err=%v", allowed, err)
	}
	if _, err := repo.CanDeleteDocumentIndexVersion(context.Background(), doc.ID, doc.KbID+1, 1); err == nil {
		t.Fatal("mismatched KB must return conflict")
	}
	if _, err := repo.CanDeleteDocumentIndexVersion(context.Background(), doc.ID, doc.KbID, 0); err == nil {
		t.Fatal("non-positive version must return conflict")
	}
}

func TestChatRepositoryDeletesSessionWithMessages(t *testing.T) {
	repo := NewChatRepository(newRepoTestDB(t))
	sess := &model.ChatSession{UserID: 1, Title: "mine"}
	if err := repo.CreateSession(sess); err != nil {
		t.Fatalf("create session: %v", err)
	}
	if err := repo.CreateMessage(&model.ChatMessage{SessionID: sess.ID, Role: "user", Content: "hi"}); err != nil {
		t.Fatalf("create message: %v", err)
	}

	if err := repo.DeleteSessionWithMessages(sess.ID); err != nil {
		t.Fatalf("delete session: %v", err)
	}
	messages, err := repo.ListMessages(sess.ID)
	if err != nil {
		t.Fatalf("list messages: %v", err)
	}
	if len(messages) != 0 {
		t.Fatalf("messages were not cascaded: %d", len(messages))
	}
}

func TestKBRepositoryReconcilesStuckEmbeddingRows(t *testing.T) {
	repo := NewKBRepository(newRepoTestDB(t))
	old := time.Now().Add(-20 * time.Minute)
	doc := &model.KbDocument{KbID: 1, FileName: "a.txt", Status: model.DocStatusProcessing}
	if err := repo.CreateDocument(doc); err != nil {
		t.Fatalf("create doc: %v", err)
	}
	if err := repo.DB().Model(doc).Update("update_time", old).Error; err != nil {
		t.Fatalf("age doc: %v", err)
	}
	task := &model.KbChunkTask{DocumentID: doc.ID, TaskStatus: model.TaskStatusRunning}
	if err := repo.CreateEmbeddingTask(task); err != nil {
		t.Fatalf("create task: %v", err)
	}
	if err := repo.DB().Model(task).Update("update_time", old).Error; err != nil {
		t.Fatalf("age task: %v", err)
	}

	changed, err := repo.ReconcileStuck(10 * time.Minute)
	if err != nil {
		t.Fatalf("reconcile: %v", err)
	}
	if changed != 1 {
		t.Fatalf("changed docs = %d, want 1", changed)
	}
	gotDoc, err := repo.FindDocumentByID(doc.ID)
	if err != nil {
		t.Fatalf("find doc: %v", err)
	}
	if gotDoc.Status != model.DocStatusFailed {
		t.Fatalf("doc status = %s, want FAILED", gotDoc.Status)
	}
}

func TestFileRepositoryPagesOnlyOwnedFiles(t *testing.T) {
	repo := NewFileRepository(newRepoTestDB(t))
	_ = repo.Create(&model.FileInfo{FileName: "mine.txt", UploadBy: 1})
	_ = repo.Create(&model.FileInfo{FileName: "other.txt", UploadBy: 2})

	page, err := repo.PageList(1, 1, 10, "")
	if err != nil {
		t.Fatalf("page files: %v", err)
	}
	if page.Total != 1 || len(page.List) != 1 || page.List[0].UploadBy != 1 {
		t.Fatalf("owned page mismatch: %+v", page)
	}
}

func TestUsageRepositoryReplacesOneDayAtomically(t *testing.T) {
	repo := NewUsageRepository(newRepoTestDB(t))
	date := time.Now().Format("2006-01-02")
	rows := []DailyUsageRow{{UserID: 1, ModelName: "m1", Tokens: 10, MsgCount: 1}}
	if err := repo.ReplaceDay(date, rows); err != nil {
		t.Fatalf("replace day: %v", err)
	}
	rows[0].Tokens = 25
	if err := repo.ReplaceDay(date, rows); err != nil {
		t.Fatalf("replace day again: %v", err)
	}
	total, err := repo.HistoricalTokens(1, "2999-01-01")
	if err != nil {
		t.Fatalf("historical tokens: %v", err)
	}
	if total.Known != 25 {
		t.Fatalf("total = %+v, want 25", total)
	}
}

func TestUserRepositoryFindByIDReturnsNotFound(t *testing.T) {
	repo := NewUserRepository(newRepoTestDB(t))
	_, err := repo.FindByID(404)
	if err == nil {
		t.Fatal("expected not found")
	}
	var bizErr *common.BusinessError
	if !errors.As(err, &bizErr) || bizErr.Code != common.CodeNotFound {
		t.Fatalf("expected not found business error, got %v", err)
	}
}

func TestKBLifecycleTaskClaimIsConditionalAndAttemptsCountClaims(t *testing.T) {
	db := newRepoTestDB(t)
	repo := NewKBRepository(db)
	task := &model.KbLifecycleTask{KbID: 1, TaskType: model.KBTaskTypeBuild, IdempotencyKey: "claim-once", Status: model.TaskStatusPending}
	if err := repo.CreateLifecycleTask(task); err != nil {
		t.Fatal(err)
	}
	claimed, err := repo.ClaimLifecycleTask(task.ID, "owner-1", time.Minute)
	if err != nil || !claimed {
		t.Fatalf("first claim: claimed=%v err=%v", claimed, err)
	}
	claimed, err = repo.ClaimLifecycleTask(task.ID, "owner-2", time.Minute)
	if err != nil || claimed {
		t.Fatalf("second claim: claimed=%v err=%v", claimed, err)
	}
	if err := db.Model(&model.KbLifecycleTask{}).Where("id = ?", task.ID).Update("lease_until", time.Now().Add(-time.Minute)).Error; err != nil {
		t.Fatal(err)
	}
	claimed, err = repo.ClaimLifecycleTask(task.ID, "owner-2", time.Minute)
	if err != nil || !claimed {
		t.Fatalf("expired lease reclaim: claimed=%v err=%v", claimed, err)
	}
	if err := repo.FinishLifecycleTask(task.ID, "owner-1", model.TaskStatusSuccess, ""); err == nil {
		t.Fatal("stale owner must not finish reclaimed task")
	}
	if err := repo.FinishLifecycleTask(task.ID, "owner-2", model.TaskStatusSuccess, ""); err != nil {
		t.Fatal(err)
	}
	var got model.KbLifecycleTask
	if err := db.First(&got, task.ID).Error; err != nil {
		t.Fatal(err)
	}
	if got.Attempts != 2 || got.Status != model.TaskStatusSuccess {
		t.Fatalf("unexpected task: %+v", got)
	}
}
