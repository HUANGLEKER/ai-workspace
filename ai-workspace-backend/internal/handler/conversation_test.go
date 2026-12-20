package handler

import (
	"context"
	"fmt"
	"github.com/aiworkspace/backend/internal/config"
	"github.com/aiworkspace/backend/internal/middleware"
	"github.com/aiworkspace/backend/internal/model"
	"github.com/aiworkspace/backend/internal/service"
	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestConversationPreservesOriginalOnErrorAndUsesRewoundHistory(t *testing.T) {
	db := setupConversationEOFTestDB(t)
	oldObs := service.ObservabilitySvc
	defer func() { service.ObservabilitySvc = oldObs }()
	service.ObservabilitySvc = service.NewObservabilityService(db)
	var cancelDuringLog context.CancelFunc
	if err := db.Callback().Create().Before("gorm:create").Register("test:cancel_during_log", func(tx *gorm.DB) {
		if _, ok := tx.Statement.Dest.(*model.LLMCallLog); ok && cancelDuringLog != nil {
			cancelDuringLog()
		}
	}); err != nil {
		t.Fatal(err)
	}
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
	for _, mode := range []string{"before", "partial", "eof", "cancel", "cancelDuringLog", "complete"} {
		for _, rag := range []bool{false, true} {
			var sid int64
			if rag {
				kb := model.KbKnowledgeBase{UserOwnedModel: model.UserOwnedModel{CreateBy: 7}}
				db.Create(&kb)
				s := model.RagSession{UserID: 7, KbID: kb.ID}
				db.Create(&s)
				sid = s.ID
			} else {
				s := model.ChatSession{UserID: 7}
				db.Create(&s)
				sid = s.ID
			}
			var target int64
			if rag {
				u, _ := service.RagSvc.BeginTurn(sid, 7, 0, "question")
				target, _ = service.RagSvc.FinishTurn(sid, 7, u.ID, "old answer", "[]", 0)
			} else {
				u, _ := service.ChatSvc.BeginTurn(sid, 7, 0, "question")
				target, _ = service.ChatSvc.FinishTurn(sid, 7, u.ID, "old answer", "", 0)
			}
			requestCtx, cancel := context.WithCancel(context.Background())
			if mode == "cancelDuringLog" {
				cancelDuringLog = cancel
			}
			streamConversation = func(ctx context.Context, path string, body any, line func(string) error) error {
				text := fmt.Sprint(body)
				if strings.Contains(text, "old answer") {
					t.Fatal("obsolete branch in Runtime input")
				}
				if mode == "before" {
					return fmt.Errorf("provider failed")
				}
				if err := line(`data: {"type":"token","token":"partial"}`); err != nil {
					return err
				}
				if mode == "cancel" {
					cancel()
					return line("data: [DONE]")
				}
				if mode == "eof" {
					return nil
				}
				if mode == "complete" || mode == "cancelDuringLog" {
					return line("data: [DONE]")
				}
				return line(`data: {"error":"provider failed"}`)
			}
			w := httptest.NewRecorder()
			c, _ := gin.CreateTestContext(w)
			c.Set(middleware.CtxUserID, int64(7))
			c.Request = httptest.NewRequest("POST", "/", strings.NewReader(fmt.Sprintf(`{"sessionId":%d,"regenerateMessageId":%d}`, sid, target)))
			c.Request = c.Request.WithContext(requestCtx)
			c.Request.Header.Set("Content-Type", "application/json")
			if rag {
				RAGChat(c)
			} else {
				ChatSend(c)
			}
			cancelDuringLog = nil
			if mode == "cancelDuringLog" && requestCtx.Err() == nil {
				t.Error("log callback did not cancel request")
			}
			cancel()
			output := w.Body.String()
			ids := strings.Index(output, "message_ids")
			expected := "old answer"
			if mode == "complete" {
				expected = "partial"
				if ids < 0 {
					t.Fatal(output)
				}
			} else if ids >= 0 || (mode != "cancel" && mode != "cancelDuringLog" && !strings.Contains(output, "error")) {
				t.Fatalf("failed replacement must not emit IDs: %s", output)
			}
			if rag {
				history, _ := service.RagSvc.ListMessages(sid)
				if len(history) != 2 || history[1].Content != expected {
					t.Fatalf("%+v", history)
				}
			} else {
				history, _ := service.ChatSvc.ListMessages(sid)
				if len(history) != 2 || history[1].Content != expected {
					t.Fatalf("%+v", history)
				}
			}
		}
	}
}

func TestConversationRegenerateRollsBackWhenCancelledInsideTransaction(t *testing.T) {
	db := setupConversationEOFTestDB(t)
	oldObs := service.ObservabilitySvc
	oldChat, oldRag, oldKB, oldConfig, oldStream := service.ChatSvc, service.RagSvc, service.KBSvc, config.Global, streamConversation
	defer func() {
		service.ObservabilitySvc = oldObs
		service.ChatSvc = oldChat
		service.RagSvc = oldRag
		service.KBSvc = oldKB
		config.Global = oldConfig
		streamConversation = oldStream
	}()
	service.ObservabilitySvc = service.NewObservabilityService(db)
	config.Global = &config.Config{}
	service.ChatSvc = service.NewChatService(db, nil)
	service.RagSvc = service.NewRagService(db)
	service.KBSvc = service.NewKBService(db, nil, nil)

	var cancelBeforeDelete context.CancelFunc
	if err := db.Callback().Delete().Before("gorm:delete").Register("test:cancel_before_delete", func(tx *gorm.DB) {
		if cancelBeforeDelete != nil {
			cancelBeforeDelete()
		}
	}); err != nil {
		t.Fatal(err)
	}

	for _, rag := range []bool{false, true} {
		var sid, target int64
		if rag {
			kb := model.KbKnowledgeBase{UserOwnedModel: model.UserOwnedModel{CreateBy: 7}}
			db.Create(&kb)
			s := model.RagSession{UserID: 7, KbID: kb.ID}
			db.Create(&s)
			sid = s.ID
			u, _ := service.RagSvc.BeginTurn(sid, 7, 0, "question")
			target, _ = service.RagSvc.FinishTurn(sid, 7, u.ID, "old answer", "[]", 0)
		} else {
			s := model.ChatSession{UserID: 7}
			db.Create(&s)
			sid = s.ID
			u, _ := service.ChatSvc.BeginTurn(sid, 7, 0, "question")
			target, _ = service.ChatSvc.FinishTurn(sid, 7, u.ID, "old answer", "", 0)
		}
		requestCtx, cancel := context.WithCancel(context.Background())
		cancelBeforeDelete = cancel
		streamConversation = func(ctx context.Context, path string, body any, line func(string) error) error {
			if err := line(`data: {"type":"token","token":"replacement"}`); err != nil {
				return err
			}
			return line("data: [DONE]")
		}
		w := httptest.NewRecorder()
		c, _ := gin.CreateTestContext(w)
		c.Set(middleware.CtxUserID, int64(7))
		c.Request = httptest.NewRequest("POST", "/", strings.NewReader(fmt.Sprintf(`{"sessionId":%d,"regenerateMessageId":%d}`, sid, target)))
		c.Request = c.Request.WithContext(requestCtx)
		c.Request.Header.Set("Content-Type", "application/json")
		if rag {
			RAGChat(c)
		} else {
			ChatSend(c)
		}
		cancelBeforeDelete = nil
		if requestCtx.Err() == nil {
			t.Fatal("expected delete callback to cancel context")
		}
		if strings.Contains(w.Body.String(), "message_ids") {
			t.Fatalf("cancelled regeneration must not emit message_ids: %s", w.Body.String())
		}
		if rag {
			history, err := service.RagSvc.ListMessages(sid)
			if err != nil {
				t.Fatalf("list rag history: %v", err)
			}
			if len(history) != 2 || history[1].Content != "old answer" {
				t.Fatalf("rag history was overwritten despite tx cancel: %+v", history)
			}
		} else {
			history, err := service.ChatSvc.ListMessages(sid)
			if err != nil {
				t.Fatalf("list chat history: %v", err)
			}
			if len(history) != 2 || history[1].Content != "old answer" {
				t.Fatalf("chat history was overwritten despite tx cancel: %+v", history)
			}
		}
	}
}

func TestConversationUsageMarksIncompleteSecondRoundUnknown(t *testing.T) {
	var u conversationUsage
	u.startRound(map[string]any{"type": "usage_round", "round": float64(1), "status": "started"})
	u.add(map[string]any{"type": "usage", "round": float64(1), "prompt_tokens": float64(9), "completion_tokens": float64(2)})
	if !u.known() || u.messageTokens() != 2 {
		t.Fatalf("first completed round should be known: %+v", u)
	}
	u.startRound(map[string]any{"type": "usage_round", "round": float64(2), "status": "started"})
	if u.known() || u.promptKnown() || u.completionKnown() || u.messageTokens() != -1 {
		t.Fatalf("open second round must mark total usage unknown: %+v", u)
	}
	u.add(map[string]any{"type": "usage", "round": float64(2), "prompt_tokens": float64(5), "completion_tokens": float64(3)})
	if !u.known() || u.prompt != 14 || u.completion != 5 || u.messageTokens() != 5 {
		t.Fatalf("completed second round should sum totals: %+v", u)
	}
}
