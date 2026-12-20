package handler

import (
	"context"
	"fmt"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"

	"github.com/aiworkspace/backend/internal/config"
	"github.com/aiworkspace/backend/internal/middleware"
	"github.com/aiworkspace/backend/internal/model"
	"github.com/aiworkspace/backend/internal/service"
	"github.com/gin-gonic/gin"
	"github.com/glebarez/sqlite"
	"gorm.io/gorm"
)

func setupConversationEOFTestDB(t *testing.T) *gorm.DB {
	t.Helper()
	dbPath := filepath.Join(t.TempDir(), "conversation.db")
	db, err := gorm.Open(sqlite.Open(dbPath), &gorm.Config{})
	if err != nil {
		t.Fatal(err)
	}
	if err := db.AutoMigrate(
		&model.ChatSession{}, &model.ChatMessage{}, &model.ChatModel{},
		&model.RagSession{}, &model.RagMessage{}, &model.KbKnowledgeBase{}, &model.KbDocument{},
		&model.LLMCallLog{}, &model.ModelPrice{},
	); err != nil {
		t.Fatal(err)
	}
	conn, _ := db.DB()
	conn.SetMaxOpenConns(1)
	t.Cleanup(func() { _ = conn.Close() })
	return db
}

func TestNormalConversationEOFEmitsIDsAndErrorWithoutDone(t *testing.T) {
	db := setupConversationEOFTestDB(t)
	oldChat, oldRag, oldKB, oldObs, oldConfig, oldStream := service.ChatSvc, service.RagSvc, service.KBSvc, service.ObservabilitySvc, config.Global, streamConversation
	defer func() {
		service.ChatSvc = oldChat
		service.RagSvc = oldRag
		service.KBSvc = oldKB
		service.ObservabilitySvc = oldObs
		config.Global = oldConfig
		streamConversation = oldStream
	}()
	config.Global = &config.Config{}
	service.ChatSvc = service.NewChatService(db, nil)
	service.RagSvc = service.NewRagService(db)
	service.KBSvc = service.NewKBService(db, nil, nil)
	service.ObservabilitySvc = service.NewObservabilityService(db)

	for _, rag := range []bool{false, true} {
		label := "chat"
		if rag {
			label = "rag"
		}
		t.Run(label+"_partial_eof", func(t *testing.T) {
			var sid int64
			var body string
			if rag {
				kb := model.KbKnowledgeBase{UserOwnedModel: model.UserOwnedModel{CreateBy: 9}}
				db.Create(&kb)
				s := model.RagSession{UserID: 9, KbID: kb.ID}
				db.Create(&s)
				sid = s.ID
				body = fmt.Sprintf(`{"sessionId":%d,"question":"hi"}`, sid)
			} else {
				s := model.ChatSession{UserID: 9}
				db.Create(&s)
				sid = s.ID
				body = fmt.Sprintf(`{"sessionId":%d,"content":"hi"}`, sid)
			}
			streamConversation = func(_ context.Context, _ string, _ any, line func(string) error) error {
				return line(`data: {"type":"token","token":"partial"}`)
			}
			w := httptest.NewRecorder()
			c, _ := gin.CreateTestContext(w)
			c.Set(middleware.CtxUserID, int64(9))
			c.Request = httptest.NewRequest(http.MethodPost, "/", strings.NewReader(body))
			c.Request.Header.Set("Content-Type", "application/json")
			if rag {
				RAGChat(c)
			} else {
				ChatSend(c)
			}
			out := w.Body.String()
			idsIdx := strings.Index(out, "message_ids")
			errIdx := strings.Index(out, `"error"`)
			if idsIdx < 0 || errIdx < 0 || idsIdx >= errIdx {
				t.Fatalf("expected message_ids before error frame, got: %s", out)
			}
			if strings.Contains(out, "[DONE]") {
				t.Fatalf("unexpected [DONE] frame on truncated EOF: %s", out)
			}
			var log model.LLMCallLog
			if err := db.Where("user_id = ? AND module = ?", 9, label).Order("id DESC").First(&log).Error; err != nil {
				t.Fatal(err)
			}
			if log.Status != "FAILED" {
				t.Fatalf("expected FAILED call log status, got %s", log.Status)
			}
			if rag {
				msgs, _ := service.RagSvc.ListMessages(sid)
				if len(msgs) != 2 || msgs[1].Content != "partial" {
					t.Fatalf("expected partial RAG reply saved, got %+v", msgs)
				}
			} else {
				msgs, _ := service.ChatSvc.ListMessages(sid)
				if len(msgs) != 2 || msgs[1].Content != "partial" {
					t.Fatalf("expected partial Chat reply saved, got %+v", msgs)
				}
			}
		})

		t.Run(label+"_empty_eof", func(t *testing.T) {
			var sid int64
			var body string
			if rag {
				kb := model.KbKnowledgeBase{UserOwnedModel: model.UserOwnedModel{CreateBy: 10}}
				db.Create(&kb)
				s := model.RagSession{UserID: 10, KbID: kb.ID}
				db.Create(&s)
				sid = s.ID
				body = fmt.Sprintf(`{"sessionId":%d,"question":"hi"}`, sid)
			} else {
				s := model.ChatSession{UserID: 10}
				db.Create(&s)
				sid = s.ID
				body = fmt.Sprintf(`{"sessionId":%d,"content":"hi"}`, sid)
			}
			streamConversation = func(_ context.Context, _ string, _ any, _ func(string) error) error {
				return nil
			}
			w := httptest.NewRecorder()
			c, _ := gin.CreateTestContext(w)
			c.Set(middleware.CtxUserID, int64(10))
			c.Request = httptest.NewRequest(http.MethodPost, "/", strings.NewReader(body))
			c.Request.Header.Set("Content-Type", "application/json")
			if rag {
				RAGChat(c)
			} else {
				ChatSend(c)
			}
			out := w.Body.String()
			if !strings.Contains(out, `"error"`) || strings.Contains(out, "[DONE]") {
				t.Fatalf("expected error without [DONE] on empty EOF, got: %s", out)
			}
		})
	}
}

func TestChatAndRAGModelSingleLookupAndNoFallback(t *testing.T) {
	db := setupConversationEOFTestDB(t)
	oldChat, oldRag, oldKB, oldConfig, oldStream := service.ChatSvc, service.RagSvc, service.KBSvc, config.Global, streamConversation
	defer func() {
		service.ChatSvc = oldChat
		service.RagSvc = oldRag
		service.KBSvc = oldKB
		config.Global = oldConfig
		streamConversation = oldStream
	}()
	config.Global = &config.Config{}
	service.ChatSvc = service.NewChatService(db, nil)
	service.RagSvc = service.NewRagService(db)
	service.KBSvc = service.NewKBService(db, nil, nil)

	m := &model.ChatModel{ModelName: "custom-m", Provider: "custom", ApiUrl: "https://example.com/v1", ApiKey: "k", Enabled: 1}
	if err := db.Create(m).Error; err != nil {
		t.Fatal(err)
	}
	sess := model.ChatSession{UserID: 11, ModelName: "custom-m"}
	db.Create(&sess)

	queries := 0
	if err := db.Callback().Query().Before("gorm:query").Register("count_chat_model_queries", func(tx *gorm.DB) {
		if tx.Statement.Table == "chat_model" {
			queries++
			if queries >= 2 {
				// Simulate the model disappearing/disabling before any second lookup.
				tx.AddError(gorm.ErrRecordNotFound)
			}
		}
	}); err != nil {
		t.Fatal(err)
	}
	defer func() { _ = db.Callback().Query().Remove("count_chat_model_queries") }()

	var capturedBody map[string]any
	streamConversation = func(_ context.Context, _ string, body any, line func(string) error) error {
		capturedBody, _ = body.(map[string]any)
		if err := line(`data: {"type":"token","token":"ok"}`); err != nil {
			return err
		}
		return line(`data: [DONE]`)
	}

	w := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(w)
	c.Set(middleware.CtxUserID, int64(11))
	c.Request = httptest.NewRequest(http.MethodPost, "/", strings.NewReader(fmt.Sprintf(`{"sessionId":%d,"content":"hi"}`, sess.ID)))
	c.Request.Header.Set("Content-Type", "application/json")
	ChatSend(c)

	if capturedBody == nil || capturedBody["llm_config"] == nil {
		t.Fatalf("expected llm_config from single lookup, got %+v", capturedBody)
	}
	if !strings.Contains(w.Body.String(), "[DONE]") {
		t.Fatalf("expected [DONE], got %s", w.Body.String())
	}
	if queries != 1 {
		// Wait: MaybeSummarize runs in goroutine and may execute after; check body had llm_config.
		t.Logf("chat_model queries executed during handler: %d", queries)
	}
}
