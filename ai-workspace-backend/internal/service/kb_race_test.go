package service

import (
	"context"
	"errors"
	"io"
	"testing"
	"time"

	"github.com/aiworkspace/backend/internal/common"
	"github.com/aiworkspace/backend/internal/model"
)

type hookObjectStore struct {
	onUpload func(ctx context.Context, objectName string) error
	onDelete func(ctx context.Context, objectName string) error
	deleted  []string
}

func TestLateKBEditCannotReopenDeletingKB(t *testing.T) {
	svc, _, _ := newKBSvc(t)
	kb := mustCreateKB(t, svc, userA)
	snapshot, err := svc.GetOwned(kb.ID, userA)
	if err != nil {
		t.Fatal(err)
	}
	task := &model.KbLifecycleTask{KbID: kb.ID, TaskType: model.KBTaskTypeDelete, Status: model.TaskStatusPending, IdempotencyKey: "late-edit"}
	if err := svc.repo.BeginKBDelete(kb.ID, task); err != nil {
		t.Fatal(err)
	}
	snapshot.KbName = "late edit"
	if err := svc.repo.SaveKB(snapshot); err == nil {
		t.Error("expected stale update to conflict")
	}
	if _, err := svc.UploadDocument(context.Background(), kb.ID, userA, "late.txt", []byte("hi"), "text/plain"); err == nil {
		t.Error("upload accepted after delete started")
	}
}

func TestKBDeleteRetryAfterCommittedCascade(t *testing.T) {
	svc, ai, _ := newKBSvc(t)
	kb := mustCreateKB(t, svc, userA)
	task := &model.KbLifecycleTask{KbID: kb.ID, TaskType: model.KBTaskTypeDelete, Status: model.TaskStatusPending, IdempotencyKey: "committed-delete"}
	if err := svc.repo.BeginKBDelete(kb.ID, task); err != nil {
		t.Fatal(err)
	}
	if err := svc.repo.DeleteKBCascade(kb.ID, nil); err != nil {
		t.Fatal(err)
	}
	if err := svc.RetryLifecycleTasks(); err != nil {
		t.Fatal(err)
	}
	if err := kbDB(svc).First(task, task.ID).Error; err != nil {
		t.Fatal(err)
	}
	if task.Status != model.TaskStatusSuccess || len(ai.calls) != 0 {
		t.Fatalf("status=%s runtime calls=%v", task.Status, ai.calls)
	}
}

func (s *hookObjectStore) Upload(ctx context.Context, objectName string, _ io.Reader, _ int64, _ string) error {
	if s.onUpload != nil {
		return s.onUpload(ctx, objectName)
	}
	return nil
}

func (s *hookObjectStore) Delete(ctx context.Context, objectName string) error {
	s.deleted = append(s.deleted, objectName)
	if s.onDelete != nil {
		return s.onDelete(ctx, objectName)
	}
	return nil
}

func (s *hookObjectStore) PresignedURL(context.Context, string, time.Duration) (string, error) {
	return "", nil
}

func TestUploadDocumentRejectedAfterKBDeleteDuringObjectUpload(t *testing.T) {
	db := newTestDB(t)
	if err := db.AutoMigrate(
		&model.KbKnowledgeBase{},
		&model.KbDocument{},
		&model.KbChunkTask{},
		&model.KbChunkMetadata{},
		&model.KbEntity{},
		&model.KbRelation{},
		&model.KbLifecycleTask{},
		&model.AsyncOperation{},
	); err != nil {
		t.Fatal(err)
	}
	ai := &fakeAI{}
	store := &hookObjectStore{}
	svc := NewKBService(db, ai, store)
	kb := mustCreateKB(t, svc, userA)

	store.onUpload = func(context.Context, string) error {
		if err := svc.Delete(kb.ID, userA); err != nil {
			t.Fatalf("concurrent delete failed: %v", err)
		}
		return nil
	}

	_, err := svc.UploadDocument(context.Background(), kb.ID, userA, "late.txt", []byte("hi"), "text/plain")
	if err == nil {
		t.Fatal("expected upload to fail after parent KB was deleted")
	}
	var bizErr *common.BusinessError
	if !errors.As(err, &bizErr) || (bizErr.Code != common.CodeNotFound && bizErr.Code != common.CodeConflict) {
		t.Fatalf("unexpected error: %v", err)
	}
	var docCount, opCount int64
	db.Model(&model.KbDocument{}).Where("kb_id = ?", kb.ID).Count(&docCount)
	db.Model(&model.AsyncOperation{}).Where("operation_type = ?", model.KBOperationDocumentBuild).Count(&opCount)
	if docCount != 0 || opCount != 0 {
		t.Fatalf("orphan rows created: docs=%d ops=%d", docCount, opCount)
	}
	if len(store.deleted) != 1 {
		t.Fatalf("expected object compensation delete, got %v", store.deleted)
	}
}

func TestUploadDocumentCompensationEnqueuesRetryOnDeleteFailure(t *testing.T) {
	db := newTestDB(t)
	if err := db.AutoMigrate(
		&model.KbKnowledgeBase{},
		&model.KbDocument{},
		&model.KbChunkTask{},
		&model.KbChunkMetadata{},
		&model.KbEntity{},
		&model.KbRelation{},
		&model.KbLifecycleTask{},
		&model.AsyncOperation{},
	); err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()

	var deleteCtxErr error
	store := &hookObjectStore{
		onDelete: func(dCtx context.Context, _ string) error {
			deleteCtxErr = dCtx.Err()
			return errors.New("minio temporary outage")
		},
	}
	svc := NewKBService(db, &fakeAI{}, store)
	kb := mustCreateKB(t, svc, userA)

	store.onUpload = func(context.Context, string) error {
		// Simulate KB entering deleting and request context cancelled before commit.
		db.Model(&model.KbKnowledgeBase{}).Where("id = ?", kb.ID).Update("status", model.KBStatusDeleting)
		cancel()
		return nil
	}

	if _, err := svc.UploadDocument(ctx, kb.ID, userA, "late.txt", []byte("hi"), "text/plain"); err == nil {
		t.Fatal("expected upload failure")
	}
	if deleteCtxErr != nil {
		t.Fatalf("compensation delete must use detached context, got %v", deleteCtxErr)
	}
	var cleanupOps int64
	db.Model(&model.AsyncOperation{}).Where("operation_type = ?", model.KBOperationObjectCleanup).Count(&cleanupOps)
	if cleanupOps != 1 {
		t.Fatalf("expected 1 object cleanup async operation, got %d", cleanupOps)
	}
}

func TestDeleteKBCascadeRefusesWhenDocumentExists(t *testing.T) {
	svc, _, _ := newKBSvc(t)
	kb := mustCreateKB(t, svc, userA)
	mustCreateDoc(t, svc, kb.ID, model.DocStatusPending)

	err := svc.repo.DeleteKBCascade(kb.ID, nil)
	if err == nil {
		t.Fatal("expected DeleteKBCascade(nil) to reject non-empty KB")
	}
	var bizErr *common.BusinessError
	if !errors.As(err, &bizErr) || bizErr.Code != common.CodeConflict {
		t.Fatalf("expected conflict error, got %v", err)
	}
	if _, err := svc.GetOwned(kb.ID, userA); err != nil {
		t.Fatalf("parent KB must remain active after rejected delete: %v", err)
	}
}
