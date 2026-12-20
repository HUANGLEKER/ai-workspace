package handler

import (
	"context"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"
	"github.com/glebarez/sqlite"
	"gorm.io/gorm"

	"github.com/aiworkspace/backend/internal/config"
	"github.com/aiworkspace/backend/internal/middleware"
	"github.com/aiworkspace/backend/internal/model"
	"github.com/aiworkspace/backend/internal/service"
)

func TestAgentStreamTerminalState(t *testing.T) {
	const partial = `data: {"type":"step","step":{"type":"llm","content":"partial"}}`
	const answer = `data: {"type":"answer","output":"final"}`
	const usage = `data: {"type":"usage","prompt_tokens":3,"completion_tokens":1}`
	const unknown = `data: {"type":"usage","prompt_tokens":null,"completion_tokens":null}`
	const failure = `data: {"type":"error","error":"failed"}`
	const done = "data: [DONE]"
	for _, tc := range []struct {
		name           string
		lines          []string
		status, output string
		known          bool
	}{
		{"success", []string{usage, usage, answer, done}, "SUCCESS", "final", true},
		{"failed after usage", []string{partial, usage, usage, failure}, "FAILED", "partial", true},
		{"mixed usage", []string{usage, unknown, answer, done}, "SUCCESS", "final", false},
		{"provider failed", []string{partial, failure, done}, "FAILED", "partial", false},
		{"no answer", []string{partial, done}, "FAILED", "partial", false},
		{"truncated", []string{answer}, "FAILED", "final", false},
		{"cancel", []string{partial}, "FAILED", "partial", false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
			if err != nil {
				t.Fatal(err)
			}
			conn, _ := db.DB()
			defer conn.Close()
			if err = db.AutoMigrate(&model.Agent{}, &model.AgentStreamRun{}, &model.LLMCallLog{}, &model.ModelPrice{}, &model.ChatModel{}); err != nil {
				t.Fatal(err)
			}
			if err = db.Create(&model.ChatModel{ModelName: "test-model", Provider: "test-provider", Enabled: 1}).Error; err != nil {
				t.Fatal(err)
			}
			a := model.Agent{UserOwnedModel: model.UserOwnedModel{CreateBy: 7}, Name: "test", Model: "test-model", Tools: "[]", McpServers: "[]", Enabled: 1}
			if err = db.Create(&a).Error; err != nil {
				t.Fatal(err)
			}
			oldAgent, oldObs, oldConfig, oldStream := service.AgentSvc, service.ObservabilitySvc, config.Global, streamConversation
			defer func() {
				service.AgentSvc, service.ObservabilitySvc, config.Global, streamConversation = oldAgent, oldObs, oldConfig, oldStream
			}()
			oldChat := service.ChatSvc
			defer func() { service.ChatSvc = oldChat }()
			service.ChatSvc = service.NewChatService(db, nil)
			service.AgentSvc = service.NewAgentService(db, nil)
			service.ObservabilitySvc = service.NewObservabilityService(db)
			config.Global = &config.Config{}
			ctx, cancel := context.WithCancel(context.Background())
			defer cancel()
			streamConversation = func(_ context.Context, path string, body any, send func(string) error) error {
				for _, line := range tc.lines {
					if err := send(line); err != nil {
						return err
					}
				}
				if tc.name == "cancel" {
					cancel()
					return context.Canceled
				}
				return nil
			}
			w := httptest.NewRecorder()
			c, _ := gin.CreateTestContext(w)
			c.Params = gin.Params{{Key: "id", Value: "1"}}
			c.Set(middleware.CtxUserID, int64(7))
			c.Request = httptest.NewRequest("POST", "/", strings.NewReader(`{"input":"hello"}`)).WithContext(ctx)
			RunAgentStream(c)
			var run model.AgentStreamRun
			var log model.LLMCallLog
			if err = db.First(&run).Error; err != nil {
				t.Fatal(err)
			}
			if err = db.First(&log).Error; err != nil {
				t.Fatal(err)
			}
			if run.Status != tc.status || run.Output != tc.output || log.Status != tc.status || log.ErrorMsg != run.ErrorMsg || (log.TotalTokens != nil) != tc.known {
				t.Fatalf("run=%+v log=%+v", run, log)
			}
			if log.Provider != "test-provider" || log.ModelName != "test-model" || (tc.known && *log.TotalTokens != 8) {
				t.Fatalf("incorrect attribution or accumulated usage: %+v", log)
			}
			if tc.status == "FAILED" && run.ErrorMsg == "" {
				t.Fatal("missing run error")
			}
			if tc.name != "cancel" {
				out := w.Body.String()
				expectedErrors := 0
				if tc.status == "FAILED" {
					expectedErrors = 1
				}
				if strings.Count(out, done) != 1 || !strings.HasSuffix(out, done+"\n\n") || strings.Count(out, `"error":`) != expectedErrors {
					t.Fatal(out)
				}
			}
		})
	}
}

type failingGinWriter struct {
	gin.ResponseWriter
	writes int
}

func (w *failingGinWriter) Write(p []byte) (int, error) {
	w.writes++
	return 0, context.Canceled
}

func (w *failingGinWriter) WriteString(s string) (int, error) {
	w.writes++
	return 0, context.Canceled
}

func TestAgentStreamStopsWritingTerminalFramesOnWriteError(t *testing.T) {
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	if err != nil {
		t.Fatal(err)
	}
	conn, _ := db.DB()
	defer conn.Close()
	if err = db.AutoMigrate(&model.Agent{}, &model.AgentStreamRun{}, &model.LLMCallLog{}, &model.ModelPrice{}, &model.ChatModel{}); err != nil {
		t.Fatal(err)
	}
	db.Create(&model.ChatModel{ModelName: "test-model", Provider: "test-provider", Enabled: 1})
	a := model.Agent{UserOwnedModel: model.UserOwnedModel{CreateBy: 7}, Name: "test", Model: "test-model", Tools: "[]", McpServers: "[]", Enabled: 1}
	db.Create(&a)
	oldAgent, oldObs, oldConfig, oldStream, oldChat := service.AgentSvc, service.ObservabilitySvc, config.Global, streamConversation, service.ChatSvc
	defer func() {
		service.AgentSvc, service.ObservabilitySvc, config.Global, streamConversation, service.ChatSvc = oldAgent, oldObs, oldConfig, oldStream, oldChat
	}()
	service.ChatSvc = service.NewChatService(db, nil)
	service.AgentSvc = service.NewAgentService(db, nil)
	service.ObservabilitySvc = service.NewObservabilityService(db)
	config.Global = &config.Config{}
	streamConversation = func(_ context.Context, _ string, _ any, send func(string) error) error {
		_ = send(`data: {"type":"answer","output":"final"}`)
		_ = send("data: [DONE]")
		return nil
	}
	rec := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(rec)
	fw := &failingGinWriter{ResponseWriter: c.Writer}
	c.Writer = fw
	c.Params = gin.Params{{Key: "id", Value: "1"}}
	c.Set(middleware.CtxUserID, int64(7))
	c.Request = httptest.NewRequest("POST", "/", strings.NewReader(`{"input":"hello"}`))
	RunAgentStream(c)
	var run model.AgentStreamRun
	if err := db.First(&run).Error; err != nil {
		t.Fatal(err)
	}
	if run.Status != model.AgentRunStatusSuccess || run.Output != "final" {
		t.Fatalf("persisted run should stay SUCCESS: %+v", run)
	}
	if fw.writes != 1 {
		t.Fatalf("expected writer to stop after first write error, writes=%d", fw.writes)
	}
}
