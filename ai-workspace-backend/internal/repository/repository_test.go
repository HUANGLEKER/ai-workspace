package repository

import (
	"errors"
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
		&model.KbKnowledgeBase{}, &model.KbDocument{}, &model.KbChunkTask{}, &model.KbLifecycleTask{},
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
	if total != 25 {
		t.Fatalf("total = %d, want 25", total)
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
