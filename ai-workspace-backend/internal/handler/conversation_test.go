package handler

import (
	"context"
	"fmt"
	"github.com/aiworkspace/backend/internal/config"
	"github.com/aiworkspace/backend/internal/middleware"
	"github.com/aiworkspace/backend/internal/model"
	"github.com/aiworkspace/backend/internal/service"
	"github.com/gin-gonic/gin"
	"github.com/glebarez/sqlite"
	"gorm.io/gorm"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestConversationPreservesOriginalOnErrorAndUsesRewoundHistory(t *testing.T) {
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	if err != nil {
		t.Fatal(err)
	}
	if err = db.AutoMigrate(&model.ChatSession{}, &model.ChatMessage{}, &model.ChatModel{}, &model.RagSession{}, &model.RagMessage{}, &model.KbKnowledgeBase{}, &model.KbDocument{}); err != nil {
		t.Fatal(err)
	}
	conn, _ := db.DB()
	conn.SetMaxOpenConns(1)
	defer conn.Close()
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
	for _, mode := range []string{"before", "partial", "eof", "cancel", "complete"} {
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
				if mode == "complete" {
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
			cancel()
			output := w.Body.String()
			ids := strings.Index(output, "message_ids")
			expected := "old answer"
			if mode == "complete" {
				expected = "partial"
				if ids < 0 {
					t.Fatal(output)
				}
			} else if ids >= 0 || (mode != "cancel" && !strings.Contains(output, "error")) {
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
