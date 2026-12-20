package repository

import (
	"context"
	"crypto/rand"
	"errors"
	"fmt"
	"net/url"
	"os"
	"path/filepath"
	"runtime"
	"sync"
	"testing"
	"time"

	"github.com/aiworkspace/backend/internal/common"
	"github.com/aiworkspace/backend/internal/migration"
	"github.com/aiworkspace/backend/internal/model"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"gorm.io/driver/postgres"
	"gorm.io/gorm"
	gormLogger "gorm.io/gorm/logger"
)

func openTestPostgres(t *testing.T) *gorm.DB {
	t.Helper()
	dsn := os.Getenv("TEST_POSTGRES_DSN")
	if dsn == "" {
		t.Skip("TEST_POSTGRES_DSN not set; skipping PostgreSQL 18 integration test")
	}

	_, currentFile, _, ok := runtime.Caller(0)
	if !ok {
		t.Fatal("runtime.Caller failed")
	}
	migrationsDir := filepath.Clean(filepath.Join(filepath.Dir(currentFile), "..", "..", "migrations_postgres"))

	u, err := url.Parse(dsn)
	if err != nil || u.Path != "/postgres" || u.Hostname() == "" || (u.Scheme != "postgres" && u.Scheme != "postgresql") || (u.RawQuery != "" && u.RawQuery != "sslmode=disable") {
		t.Fatal("TEST_POSTGRES_DSN must target /postgres on a dedicated test server (optional sslmode=disable)")
	}
	ctx := context.Background()
	admin, err := pgx.Connect(ctx, dsn)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = admin.Close(ctx) })
	var id [16]byte
	rand.Read(id[:])
	name := fmt.Sprintf("workspace_test_%x", id)
	if _, err = admin.Exec(ctx, "CREATE DATABASE "+name+" TEMPLATE template0"); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if _, err := admin.Exec(ctx, "DROP DATABASE "+name+" WITH (FORCE)"); err != nil {
			t.Error(err)
		}
	})
	u.Path = "/" + name
	u.RawPath = ""
	dsn = u.String()
	runner, err := migration.OpenWithDriver("postgres", dsn, migrationsDir)
	if err != nil {
		t.Fatalf("open pg migration runner: %v", err)
	}
	t.Cleanup(func() { _, _ = runner.Close() })
	if err := migration.Run(runner, "up", 0, 0); err != nil {
		t.Fatalf("apply pg baseline up: %v", err)
	}

	db, err := gorm.Open(postgres.Open(dsn), &gorm.Config{
		Logger:                 gormLogger.Default.LogMode(gormLogger.Silent),
		SkipDefaultTransaction: true,
		PrepareStmt:            true,
	})
	if err != nil {
		t.Fatalf("open gorm postgres: %v", err)
	}
	sqlDB, err := db.DB()
	if err != nil {
		t.Fatalf("get sql.DB: %v", err)
	}
	sqlDB.SetMaxOpenConns(10)
	sqlDB.SetMaxIdleConns(5)
	t.Cleanup(func() { _ = sqlDB.Close() })
	return db
}

func TestPostgresIntegrationSuite(t *testing.T) {
	db := openTestPostgres(t)
	ctx := context.Background()

	t.Run("BaselineSeedAndIdentitySequences", func(t *testing.T) {
		var tableCount int64
		if err := db.Raw(`SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = current_schema() AND table_type = 'BASE TABLE' AND table_name <> 'schema_migrations'`).Scan(&tableCount).Error; err != nil {
			t.Fatal(err)
		}
		if tableCount != 48 {
			t.Fatalf("tableCount = %d, want 48", tableCount)
		}

		var admin model.SysUser
		if err := db.Where("username = ?", "admin").First(&admin).Error; err != nil {
			t.Fatalf("seed admin missing: %v", err)
		}
		if admin.Nickname != "管理员" {
			t.Fatalf("seed admin nickname UTF-8 mismatch: %q", admin.Nickname)
		}

		userRepo := NewUserRepository(db)
		roles, err := userRepo.ListRoleCodes(admin.ID)
		if err != nil || len(roles) != 1 || roles[0] != "ROLE_ADMIN" {
			t.Fatalf("seed roles = %v err=%v", roles, err)
		}

		var tplCount, jobCount, modelCount int64
		db.Model(&model.AgentTemplate{}).Count(&tplCount)
		db.Model(&model.SysJob{}).Count(&jobCount)
		db.Model(&model.ChatModel{}).Count(&modelCount)
		if tplCount != 5 || jobCount != 2 || modelCount != 1 {
			t.Fatalf("seed counts mismatch: templates=%d jobs=%d models=%d", tplCount, jobCount, modelCount)
		}

		// Verify sequence reset: inserting a user without explicit ID must succeed with id > 1.
		newUser := &model.SysUser{Username: "seq_check", Password: "hash", Status: 1}
		if err := userRepo.Create(newUser); err != nil {
			t.Fatalf("sequence check insert failed: %v", err)
		}
		if newUser.ID <= 1 {
			t.Fatalf("expected new user ID > 1, got %d", newUser.ID)
		}
	})

	t.Run("SoftDeleteRecreateAndSQLState", func(t *testing.T) {
		userRepo := NewUserRepository(db)
		u1 := &model.SysUser{Username: "recreate_me", Password: "pw1", Status: 1}
		if err := userRepo.Create(u1); err != nil {
			t.Fatal(err)
		}
		// Real PG 23505 unique violation.
		if n, err := userRepo.CountByUsername("RECREATE_ME"); err != nil || n != 1 {
			t.Fatalf("case insensitive count=%d err=%v", n, err)
		}
		if row, err := userRepo.FindByUsername("Recreate_me"); err != nil || row.ID != u1.ID {
			t.Fatalf("case insensitive login: %v", err)
		}
		dup := &model.SysUser{Username: "RECREATE_ME", Password: "pw2", Status: 1}
		err := userRepo.Create(dup)
		var pgErr *pgconn.PgError
		if !errors.As(err, &pgErr) || pgErr.Code != "23505" {
			t.Fatalf("expected PG 23505 unique violation, got %v", err)
		}
		// Real PG 23514 CHECK violation on status IN (0,1).
		badStatus := db.Exec(`INSERT INTO sys_user (username, password, status, deleted) VALUES ('bad_status', 'pw', 2, 0)`).Error
		if !errors.As(badStatus, &pgErr) || pgErr.Code != "23514" {
			t.Fatalf("expected PG 23514 CHECK violation, got %v", badStatus)
		}
		// Soft-delete and recreate same username.
		if err := userRepo.DeleteByID(u1.ID); err != nil {
			t.Fatal(err)
		}
		u2 := &model.SysUser{Username: "Recreate_me", Password: "pw3", Status: 1}
		if err := userRepo.Create(u2); err != nil {
			t.Fatalf("recreate after soft delete failed: %v", err)
		}
		if u2.ID == u1.ID {
			t.Fatalf("expected new ID after recreate")
		}
	})

	t.Run("AsyncOperationIdempotencyInsideTx", func(t *testing.T) {
		err := db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
			first, err := CreateOrGetAsyncOperation(ctx, tx, &model.AsyncOperation{
				AggregateType: "KB_DOCUMENT", AggregateID: 100, OperationType: "BUILD",
				IdempotencyKey: "pg-idem-tx-1", Payload: `{"b":2,"a":1}`, MaxAttempts: 2, NextRunAt: time.Now().UTC(),
			})
			if err != nil {
				return err
			}
			// Equivalent JSON payload inside same tx must return existing without aborting tx.
			same, err := CreateOrGetAsyncOperation(ctx, tx, &model.AsyncOperation{
				AggregateType: "KB_DOCUMENT", AggregateID: 100, OperationType: "BUILD",
				IdempotencyKey: "pg-idem-tx-1", Payload: `{"a":1,"b":2}`, MaxAttempts: 2, NextRunAt: time.Now().UTC(),
			})
			if err != nil {
				return fmt.Errorf("same payload failed: %w", err)
			}
			if same.ID != first.ID {
				return fmt.Errorf("expected same op ID %d, got %d", first.ID, same.ID)
			}
			// Conflicting payload must return Conflict while keeping the PG transaction usable.
			_, conflictErr := CreateOrGetAsyncOperation(ctx, tx, &model.AsyncOperation{
				AggregateType: "KB_DOCUMENT", AggregateID: 100, OperationType: "BUILD",
				IdempotencyKey: "pg-idem-tx-1", Payload: `{"a":9,"b":2}`, MaxAttempts: 2, NextRunAt: time.Now().UTC(),
			})
			var bizErr *common.BusinessError
			if !errors.As(conflictErr, &bizErr) || bizErr.Code != common.CodeConflict {
				return fmt.Errorf("expected conflict error, got %v", conflictErr)
			}
			// Verify the transaction is NOT aborted (no SQLSTATE 25P02).
			var check int
			return tx.Raw("SELECT 1").Scan(&check).Error
		})
		if err != nil {
			t.Fatalf("tx idempotency failed: %v", err)
		}
	})

	t.Run("AsyncOperationConcurrentForUpdateClaim", func(t *testing.T) {
		repo := NewAsyncOperationRepository(db)
		op, err := repo.CreateOrGet(ctx, &model.AsyncOperation{
			AggregateType: "JOB", AggregateID: 7, OperationType: "PG_LOCK_TEST",
			IdempotencyKey: "pg-lock-claim-1", Payload: `{"ok":true}`, MaxAttempts: 1, NextRunAt: time.Now().UTC().Add(-time.Minute),
		})
		if err != nil {
			t.Fatal(err)
		}
		var wg sync.WaitGroup
		results := make(chan *model.AsyncOperation, 2)
		errs := make(chan error, 2)
		for i := range 2 {
			wg.Add(1)
			go func(idx int) {
				defer wg.Done()
				now := time.Now().UTC()
				claimed, claimErr := repo.ClaimDueByTypes(ctx, fmt.Sprintf("worker-%d", idx), []string{"PG_LOCK_TEST"}, now, now.Add(time.Minute))
				if claimErr != nil {
					errs <- claimErr
					return
				}
				results <- claimed
			}(i)
		}
		wg.Wait()
		close(results)
		close(errs)
		for e := range errs {
			t.Fatalf("unexpected claim error: %v", e)
		}
		claimedCount := 0
		for res := range results {
			if res != nil {
				if res.ID != op.ID {
					t.Fatalf("claimed wrong op %d, want %d", res.ID, op.ID)
				}
				claimedCount++
			}
		}
		if claimedCount != 1 {
			t.Fatalf("claimedCount = %d, want 1", claimedCount)
		}
	})

	t.Run("WorkflowReliableRunAndEventSequence", func(t *testing.T) {
		wfRepo := NewWorkflowRepository(db)
		wf := &model.Workflow{Name: "pg-wf", Definition: `{"nodes":[],"edges":[]}`, Enabled: 1}
		wf.CreateBy = 1
		if err := wfRepo.Create(wf); err != nil {
			t.Fatal(err)
		}
		run, created, err := wfRepo.CreateOrGetRun(ctx, CreateWorkflowRunRequest{
			WorkflowID: wf.ID, UserID: 1, IdempotencyKey: "pg-wf-key-1",
			RequestHash: "sha256:req1", DefinitionHash: "sha256:def1",
			DefinitionSnapshot: `{"nodes":[],"edges":[]}`, Input: `{"q":"hello"}`,
		})
		if err != nil || !created {
			t.Fatalf("CreateOrGetRun created=%v err=%v", created, err)
		}
		// Replay same key returns existing.
		replay, created2, err := wfRepo.CreateOrGetRun(ctx, CreateWorkflowRunRequest{
			WorkflowID: wf.ID, UserID: 1, IdempotencyKey: "pg-wf-key-1",
			RequestHash: "sha256:req1", DefinitionHash: "sha256:def1",
			DefinitionSnapshot: `{"nodes":[],"edges":[]}`, Input: `{"q":"hello"}`,
		})
		if err != nil || created2 || replay.ID != run.ID {
			t.Fatalf("replay run mismatch: created=%v id=%d err=%v", created2, replay.ID, err)
		}
		// Verify appendWorkflowRunEvent works cleanly without FOR UPDATE aggregate error.
		relRepo := NewReliableWorkflowRepository(db)
		ev, err := relRepo.appendRunEvent(ctx, run.ID, "CUSTOM_STEP", map[string]any{"k": "v"})
		if err != nil || ev.Sequence != 2 {
			t.Fatalf("appendRunEvent seq=%v err=%v", ev, err)
		}
		page, err := wfRepo.ListEventsAfter(ctx, run.ID, 1, 0, 10)
		if err != nil || len(page.Records) != 2 || page.Cursor != 2 {
			t.Fatalf("ListEventsAfter page=%+v err=%v", page, err)
		}
	})

	t.Run("KBFencingAndActiveVersions", func(t *testing.T) {
		kbRepo := NewKBRepository(db)
		kb := &model.KbKnowledgeBase{KbName: "pg-kb", Status: model.KBStatusActive}
		kb.CreateBy = 1
		if err := kbRepo.CreateKB(kb); err != nil {
			t.Fatal(err)
		}
		doc := &model.KbDocument{KbID: kb.ID, FileName: "spec.pdf", FilePath: "kb/spec.pdf", DesiredVersion: 1}
		op, err := kbRepo.CreateDocumentWithBuildIntent(ctx, doc)
		if err != nil {
			t.Fatal(err)
		}
		opRepo := NewAsyncOperationRepository(db)
		claimed, err := opRepo.ClaimDueByTypes(ctx, "kb-w1", []string{model.KBOperationDocumentBuild}, time.Now().UTC().Add(time.Second), time.Now().UTC().Add(time.Minute))
		if err != nil || claimed == nil || claimed.ID != op.ID {
			t.Fatalf("claim build op failed: %+v err=%v", claimed, err)
		}
		task := &model.KbChunkTask{DocumentID: doc.ID, TaskStatus: model.TaskStatusRunning}
		if err := kbRepo.StartEmbeddingBuildOperation(ctx, op.ID, "kb-w1", claimed.FenceToken, doc.ID, kb.ID, 1, doc.FilePath, doc.FileName, task); err != nil {
			t.Fatal(err)
		}
		// Zero chunks MUST be rejected.
		if _, err := kbRepo.CompleteEmbeddingBuildOperation(ctx, op.ID, "kb-w1", claimed.FenceToken, kb.ID, doc.ID, 1, task.ID, nil, nil, nil); err == nil {
			t.Fatal("zero chunks must be rejected")
		}
		chunks := []model.KbChunkMetadata{{KbID: kb.ID, DocumentID: doc.ID, ChunkID: "c1", Metadata: `{"page":1}`}}
		completed, err := kbRepo.CompleteEmbeddingBuildOperation(ctx, op.ID, "kb-w1", claimed.FenceToken, kb.ID, doc.ID, 1, task.ID, chunks, nil, nil)
		if err != nil || !completed {
			t.Fatalf("complete build completed=%v err=%v", completed, err)
		}
		versions, err := kbRepo.ListActiveDocumentVersions(ctx, kb.ID)
		if err != nil || versions[fmt.Sprint(doc.ID)] != 1 {
			t.Fatalf("active versions = %v err=%v", versions, err)
		}
	})

	t.Run("EvaluationJSONAndTimestamp", func(t *testing.T) {
		r := NewEvalRepository(db)
		d := &model.EvalDataset{Name: "postgres", DatasetType: "prompt", CreateBy: 1}
		if err := r.CreateDataset(d); err != nil {
			t.Fatal(err)
		}
		c := &model.EvalCase{DatasetID: d.ID, Input: `"hello"`, ExpectedOutput: "null", Tags: "null"}
		if err := r.CreateCase(c); err != nil {
			t.Fatal(err)
		}
		cases, err := r.ListCasesByDataset(d.ID)
		if err != nil || len(cases) != 1 || cases[0].Input != c.Input {
			t.Fatal(cases, err)
		}
		exp := &model.EvalExperiment{DatasetID: d.ID, CreateBy: 1, TargetType: "prompt", TargetID: 1, Status: "RUNNING", Config: "{}", Summary: "{}"}
		if err := r.CreateExperiment(exp); err != nil {
			t.Fatal(err)
		}
		if err := r.CompleteExperiment(exp.ID, "{}", []model.EvalResult{{ExperimentID: exp.ID, CaseID: c.ID, Output: "{}", Metrics: "{}", TokenUsage: "null"}}); err != nil {
			t.Fatal(err)
		}
		rows, err := r.ListResultsByExperiment(exp.ID)
		if err != nil || len(rows) != 1 || rows[0].CreateTime.IsZero() {
			t.Fatal(rows, err)
		}
	})
	t.Run("NullableUsageCostAndUTCBucketing", func(t *testing.T) {
		obsRepo := NewObservabilityRepository(db)
		at := time.Date(2026, 12, 18, 23, 30, 0, 0, time.UTC)
		unknownLog := &model.LLMCallLog{
			BaseModel: model.BaseModel{CreatedAt: at},
			UserID:    1, Module: "chat", ModelName: "deepseek-chat", Status: "SUCCESS",
		}
		if err := obsRepo.CreateCallLog(ctx, unknownLog); err != nil {
			t.Fatal(err)
		}
		prompt, completion, totalTokens, cost := int64(10), int64(20), int64(30), 0.012345
		knownLog := &model.LLMCallLog{
			BaseModel: model.BaseModel{CreatedAt: at},
			UserID:    1, Module: "chat", ModelName: "deepseek-chat", Status: "SUCCESS",
			PromptTokens: &prompt, CompletionTokens: &completion, TotalTokens: &totalTokens, Cost: &cost,
		}
		if err := obsRepo.CreateCallLog(ctx, knownLog); err != nil {
			t.Fatal(err)
		}
		summary, err := obsRepo.SummaryTotal(1, ObservabilitySummaryQuery{
			From: "2026-12-18T23:00:00Z", To: "2026-12-19T00:00:00Z",
		})
		if err != nil {
			t.Fatal(err)
		}
		if summary.TotalCalls != 2 || summary.UnknownCalls != 1 || summary.TotalTokens != 30 {
			t.Fatalf("unexpected summary: %+v", summary)
		}
		buckets, err := obsRepo.SummaryBuckets(1, ObservabilitySummaryQuery{}, "date(create_time)", "date")
		if err != nil || len(buckets) != 1 || buckets[0].Date != "2026-12-18" {
			t.Fatalf("ByDate buckets = %+v err=%v", buckets, err)
		}

		// Usage: NULL token_count in chat_message must aggregate cleanly without scan errors.
		chatRepo := NewChatRepository(db)
		sess := &model.ChatSession{UserID: 1, Title: "pg-chat", ModelName: "deepseek-chat"}
		if err := chatRepo.CreateSession(sess); err != nil {
			t.Fatal(err)
		}
		if err := chatRepo.UpdateSessionPreferences(sess.ID, true, true); err != nil {
			t.Fatalf("boolean pinned/favorite update failed: %v", err)
		}
		gotSess, err := chatRepo.FindSessionOwned(sess.ID, 1)
		if err != nil || !gotSess.Pinned || !gotSess.Favorite {
			t.Fatalf("boolean pinned/favorite mismatch: %+v err=%v", gotSess, err)
		}
		convRepo := NewConversationRepository(db, false)
		turn, err := convRepo.Begin(sess.ID, 1, 0, "hello pg")
		if err != nil {
			t.Fatal(err)
		}
		assistantID, err := convRepo.Commit(sess.ID, 1, turn, "hi pg", "", -1)
		if err != nil || assistantID <= 0 {
			t.Fatalf("conversation commit failed: id=%d err=%v", assistantID, err)
		}
		usageRepo := NewUsageRepository(db)
		rows, err := usageRepo.AggregateAssistantRows(time.Now().UTC().Add(-time.Hour), time.Now().UTC().Add(time.Hour))
		if err != nil {
			t.Fatalf("AggregateAssistantRows with NULL tokens failed: %v", err)
		}
		if len(rows) != 1 || rows[0].Tokens != 0 || rows[0].UnknownCount != 1 {
			t.Fatalf("unexpected usage rows: %+v", rows)
		}
		if err := usageRepo.ReplaceDay("2026-12-19", rows); err != nil {
			t.Fatalf("ReplaceDay failed: %v", err)
		}
	})

	t.Run("MemoryILIKEAndIsolationAndPluginLike", func(t *testing.T) {
		memRepo := NewMemoryRepository(db)
		item := &model.MemoryItem{UserID: 1, MemoryType: "preference", ScopeType: "global", Title: "GoLang", Content: "Prefer PG18", Status: model.MemoryStatusEnabled, Confidence: 0.9}
		if err := memRepo.Create(item); err != nil {
			t.Fatal(err)
		}
		page, err := memRepo.Page(1, MemoryQuery{Keyword: "golang"})
		if err != nil || page.Total != 1 {
			t.Fatalf("ILIKE memory search failed: total=%d err=%v", page.Total, err)
		}
		cross, err := memRepo.ListCandidatesOwned(2, []int64{item.ID})
		if err != nil || len(cross) != 0 {
			t.Fatalf("cross-user memory leaked: %+v err=%v", cross, err)
		}

		toolRepo := NewToolRepository(db)
		tool := &model.Tool{Name: "pg-tool", ToolType: "http", Config: `{"plugin":"weather"}`, Enabled: 1}
		tool.CreateBy = 1
		if err := toolRepo.Create(tool); err != nil {
			t.Fatal(err)
		}
		pluginRepo := NewPluginRepository(db)
		count, err := pluginRepo.CountToolsByPlugin(1, "weather")
		if err != nil || count != 1 {
			t.Fatalf("CountToolsByPlugin on TEXT config failed: count=%d err=%v", count, err)
		}
	})

	t.Run("RagClearSerializesWithLateCommitAndRegenCancels", func(t *testing.T) {
		ragRepo := NewRagRepository(db)
		conv := NewConversationRepository(db, true)
		sess := &model.RagSession{UserID: 1, Title: "clear-race"}
		if err := ragRepo.CreateSession(sess); err != nil {
			t.Fatal(err)
		}
		turn, err := conv.Begin(sess.ID, 1, 0, "first question")
		if err != nil {
			t.Fatal(err)
		}
		aID, err := conv.Finish(sess.ID, 1, turn.ID, "first answer", "[]", 2)
		if err != nil {
			t.Fatal(err)
		}

		// Clear first then late commit of regenerate must fail and leave 0 rows.
		regenTurn, err := conv.Begin(sess.ID, 1, aID, "")
		if err != nil {
			t.Fatal(err)
		}
		if err := ragRepo.ClearMessagesOwned(sess.ID, 1); err != nil {
			t.Fatal(err)
		}
		if _, err := conv.CommitContext(context.Background(), sess.ID, 1, regenTurn, "late regen", "[]", 3); err == nil {
			t.Fatal("late regenerate commit succeeded after clear")
		}
		msgs, err := ragRepo.ListMessages(sess.ID)
		if err != nil || len(msgs) != 0 {
			t.Fatalf("expected 0 messages after clear, got %+v err=%v", msgs, err)
		}

		// Cancelled regeneration context must leave original messages intact.
		t2, err := conv.Begin(sess.ID, 1, 0, "second question")
		if err != nil {
			t.Fatal(err)
		}
		a2, err := conv.Finish(sess.ID, 1, t2.ID, "second answer", "[]", 2)
		if err != nil {
			t.Fatal(err)
		}
		regen2, err := conv.Begin(sess.ID, 1, a2, "")
		if err != nil {
			t.Fatal(err)
		}
		cancelCtx, cancel := context.WithCancel(context.Background())
		cancel()
		if _, err := conv.CommitContext(cancelCtx, sess.ID, 1, regen2, "cancelled", "[]", 1); err == nil {
			t.Fatal("cancelled regeneration committed")
		}
		msgs, err = ragRepo.ListMessages(sess.ID)
		if err != nil || len(msgs) != 2 || msgs[1].Content != "second answer" {
			t.Fatalf("cancelled regeneration mutated history: %+v err=%v", msgs, err)
		}
	})
}
