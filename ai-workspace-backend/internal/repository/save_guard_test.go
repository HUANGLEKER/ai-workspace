package repository

import (
	"errors"
	"testing"

	"github.com/aiworkspace/backend/internal/common"
	"github.com/aiworkspace/backend/internal/model"
	"github.com/glebarez/sqlite"
	"gorm.io/gorm"
)

func newSaveGuardTestDB(t *testing.T) *gorm.DB {
	t.Helper()
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	if err != nil {
		t.Fatalf("open sqlite: %v", err)
	}
	if err := db.AutoMigrate(
		&model.Workflow{},
		&model.Agent{},
		&model.Prompt{},
		&model.Tool{},
		&model.McpServer{},
		&model.AgentTeam{},
		&model.KbKnowledgeBase{},
		&model.ChatModel{},
		&model.SysUser{},
		&model.SysJob{},
	); err != nil {
		t.Fatalf("migrate: %v", err)
	}
	return db
}

func assertConflictErr(t *testing.T, err error, label string) {
	t.Helper()
	if err == nil {
		t.Fatalf("%s: expected conflict error, got nil", label)
	}
	var bizErr *common.BusinessError
	if !errors.As(err, &bizErr) || bizErr.Code != common.CodeConflict {
		t.Fatalf("%s: expected 409 BusinessError, got %v", label, err)
	}
}

func assertNotFoundErr(t *testing.T, err error, label string) {
	t.Helper()
	if err == nil {
		t.Fatalf("%s: expected not found error, got nil", label)
	}
	var bizErr *common.BusinessError
	if !errors.As(err, &bizErr) || bizErr.Code != common.CodeNotFound {
		t.Fatalf("%s: expected 404 BusinessError, got %v", label, err)
	}
}

func TestOwnedSaveNeverResurrectsSoftDeletedResources(t *testing.T) {
	db := newSaveGuardTestDB(t)
	const ownerA int64 = 101
	const ownerB int64 = 202

	t.Run("workflow", func(t *testing.T) {
		repo := NewWorkflowRepository(db)
		item := &model.Workflow{UserOwnedModel: model.UserOwnedModel{CreateBy: ownerA}, Name: "wf-1", Enabled: 1}
		if err := repo.Create(item); err != nil {
			t.Fatal(err)
		}
		stale, err := repo.FindOwned(item.ID, ownerA)
		if err != nil {
			t.Fatal(err)
		}
		// Order B: normal update succeeds before delete.
		stale.Name = "wf-updated"
		if err := repo.Save(stale); err != nil {
			t.Fatalf("valid update failed: %v", err)
		}
		// Ownership mismatch must fail.
		wrongOwner := *stale
		wrongOwner.CreateBy = ownerB
		assertConflictErr(t, repo.Save(&wrongOwner), "workflow wrong owner")

		// Soft delete then replay stale snapshot: must conflict and stay deleted.
		if err := repo.DeleteByID(item.ID); err != nil {
			t.Fatal(err)
		}
		_, err = repo.FindOwned(item.ID, ownerA)
		assertNotFoundErr(t, err, "workflow after delete")
		stale.Name = "wf-resurrect"
		assertConflictErr(t, repo.Save(stale), "workflow stale save after delete")
		_, err = repo.FindOwned(item.ID, ownerA)
		assertNotFoundErr(t, err, "workflow must stay deleted")
	})

	t.Run("agent", func(t *testing.T) {
		repo := NewAgentRepository(db)
		item := &model.Agent{UserOwnedModel: model.UserOwnedModel{CreateBy: ownerA}, Name: "ag-1", Enabled: 1}
		if err := repo.Create(item); err != nil {
			t.Fatal(err)
		}
		stale, err := repo.FindOwned(item.ID, ownerA)
		if err != nil {
			t.Fatal(err)
		}
		if err := repo.DeleteByID(item.ID); err != nil {
			t.Fatal(err)
		}
		stale.Name = "ag-resurrect"
		assertConflictErr(t, repo.Save(stale), "agent stale save")
		_, err = repo.FindOwned(item.ID, ownerA)
		assertNotFoundErr(t, err, "agent must stay deleted")
	})

	t.Run("prompt", func(t *testing.T) {
		repo := NewPromptRepository(db)
		item := &model.Prompt{UserOwnedModel: model.UserOwnedModel{CreateBy: ownerA}, Title: "p-1"}
		if err := repo.Create(item); err != nil {
			t.Fatal(err)
		}
		stale, err := repo.FindOwned(item.ID, ownerA)
		if err != nil {
			t.Fatal(err)
		}
		if err := repo.DeleteByID(item.ID); err != nil {
			t.Fatal(err)
		}
		stale.Title = "p-resurrect"
		assertConflictErr(t, repo.Save(stale), "prompt stale save")
		_, err = repo.FindOwned(item.ID, ownerA)
		assertNotFoundErr(t, err, "prompt must stay deleted")
	})

	t.Run("tool", func(t *testing.T) {
		repo := NewToolRepository(db)
		item := &model.Tool{UserOwnedModel: model.UserOwnedModel{CreateBy: ownerA}, Name: "t-1", Enabled: 1}
		if err := repo.Create(item); err != nil {
			t.Fatal(err)
		}
		stale, err := repo.FindOwned(item.ID, ownerA)
		if err != nil {
			t.Fatal(err)
		}
		if err := repo.DeleteByID(item.ID); err != nil {
			t.Fatal(err)
		}
		stale.Name = "t-resurrect"
		assertConflictErr(t, repo.Save(stale), "tool stale save")
		_, err = repo.FindOwned(item.ID, ownerA)
		assertNotFoundErr(t, err, "tool must stay deleted")
	})

	t.Run("mcp_server", func(t *testing.T) {
		repo := NewMCPRepository(db)
		item := &model.McpServer{UserOwnedModel: model.UserOwnedModel{CreateBy: ownerA}, Name: "mcp-1", Transport: "sse", Enabled: 1}
		if err := repo.Create(item); err != nil {
			t.Fatal(err)
		}
		stale, err := repo.FindOwned(item.ID, ownerA)
		if err != nil {
			t.Fatal(err)
		}
		if err := repo.DeleteByID(item.ID); err != nil {
			t.Fatal(err)
		}
		stale.Name = "mcp-resurrect"
		assertConflictErr(t, repo.Save(stale), "mcp stale save")
		_, err = repo.FindOwned(item.ID, ownerA)
		assertNotFoundErr(t, err, "mcp must stay deleted")
	})

	t.Run("agent_team", func(t *testing.T) {
		repo := NewAgentTeamRepository(db)
		item := &model.AgentTeam{UserOwnedModel: model.UserOwnedModel{CreateBy: ownerA}, Name: "team-1", RoutingMode: "sequential", Config: `{"agents":[]}`}
		if err := repo.CreateTeam(item); err != nil {
			t.Fatal(err)
		}
		stale, err := repo.FindTeamOwned(item.ID, ownerA)
		if err != nil {
			t.Fatal(err)
		}
		if err := repo.DeleteTeam(item.ID); err != nil {
			t.Fatal(err)
		}
		stale.Name = "team-resurrect"
		assertConflictErr(t, repo.SaveTeam(stale), "team stale save")
		_, err = repo.FindTeamOwned(item.ID, ownerA)
		assertNotFoundErr(t, err, "team must stay deleted")
	})

	t.Run("kb_chat_model_user", func(t *testing.T) {
		kbRepo := NewKBRepository(db)
		kb := &model.KbKnowledgeBase{UserOwnedModel: model.UserOwnedModel{CreateBy: ownerA}, KbName: "kb-1", Status: model.KBStatusActive}
		if err := kbRepo.CreateKB(kb); err != nil {
			t.Fatal(err)
		}
		kbStale, _ := kbRepo.FindKBOwned(kb.ID, ownerA)
		if err := kbRepo.DeleteKB(kb.ID); err != nil {
			t.Fatal(err)
		}
		assertConflictErr(t, kbRepo.SaveKB(kbStale), "kb stale save")
		_, err := kbRepo.FindKBOwned(kb.ID, ownerA)
		assertNotFoundErr(t, err, "kb must stay deleted")

		chatRepo := NewChatRepository(db)
		cm := &model.ChatModel{ModelName: "m-1", Provider: "openai", Enabled: 1}
		if err := chatRepo.CreateModel(cm); err != nil {
			t.Fatal(err)
		}
		cmStale, _ := chatRepo.FindModelByID(cm.ID)
		if err := chatRepo.DeleteModel(cm.ID); err != nil {
			t.Fatal(err)
		}
		assertConflictErr(t, chatRepo.SaveModel(cmStale), "chat model stale save")
		_, err = chatRepo.FindModelByID(cm.ID)
		assertNotFoundErr(t, err, "chat model must stay deleted")

		userRepo := NewUserRepository(db)
		u := &model.SysUser{Username: "u-1", Status: 1}
		if err := userRepo.Create(u); err != nil {
			t.Fatal(err)
		}
		uStale, _ := userRepo.FindByID(u.ID)
		if err := userRepo.DeleteByID(u.ID); err != nil {
			t.Fatal(err)
		}
		assertConflictErr(t, userRepo.Save(uStale), "user stale save")
		_, err = userRepo.FindByID(u.ID)
		assertNotFoundErr(t, err, "user must stay deleted")
	})

	t.Run("sys_job_missing_cannot_insert", func(t *testing.T) {
		jobRepo := NewJobRepository(db)
		job := &model.SysJob{JobName: "j-1", InvokeTarget: "noop", CronExpression: "0 * * * * *", Status: model.JobStatusPaused}
		if err := jobRepo.CreateJob(job); err != nil {
			t.Fatal(err)
		}
		stale, _ := jobRepo.FindByID(job.ID)
		if err := jobRepo.DeleteJob(job.ID); err != nil {
			t.Fatal(err)
		}
		assertConflictErr(t, jobRepo.SaveJob(stale), "sys_job stale save")
		_, err := jobRepo.FindByID(job.ID)
		assertNotFoundErr(t, err, "sys_job must stay deleted")
	})
}
