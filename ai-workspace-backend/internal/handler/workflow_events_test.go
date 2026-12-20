package handler

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/aiworkspace/backend/internal/middleware"
	"github.com/aiworkspace/backend/internal/model"
	"github.com/aiworkspace/backend/internal/service"
	"github.com/gin-gonic/gin"
	"github.com/glebarez/sqlite"
	"gorm.io/gorm"
)

func TestWorkflowEventsStreamIncludesRunStatusAndEmitsErrorOnDBFailure(t *testing.T) {
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	if err != nil {
		t.Fatal(err)
	}
	if err := db.AutoMigrate(&model.Workflow{}, &model.WorkflowRun{}, &model.WorkflowRunEvent{}); err != nil {
		t.Fatal(err)
	}
	oldSvc := service.WorkflowSvc
	defer func() { service.WorkflowSvc = oldSvc }()
	service.WorkflowSvc = service.NewWorkflowService(db, nil)

	run := &model.WorkflowRun{
		WorkflowID:         1,
		UserID:             42,
		IdempotencyKey:     "k-1",
		RequestHash:        "h",
		DefinitionHash:     "dh",
		DefinitionSnapshot: `{"nodes":[],"edges":[]}`,
		Status:             model.WorkflowRunStatusRunning,
		Input:              `{}`,
		Output:             `null`,
		Checkpoint:         `{}`,
	}
	if err := db.Create(run).Error; err != nil {
		t.Fatal(err)
	}

	// Verify ListRunEvents returns RunStatus and enforces ownership.
	page, err := service.WorkflowSvc.ListRunEvents(context.Background(), run.ID, 42, 0, 10)
	if err != nil || page.RunStatus != model.WorkflowRunStatusRunning {
		t.Fatalf("expected RUNNING status, got page=%+v err=%v", page, err)
	}
	if _, err := service.WorkflowSvc.ListRunEvents(context.Background(), run.ID, 99, 0, 10); err == nil {
		t.Fatal("expected forbidden error for another user")
	}

	// Drop event table to simulate query failure during streaming and assert explicit event: error frame.
	if err := db.Migrator().DropTable(&model.WorkflowRunEvent{}); err != nil {
		t.Fatal(err)
	}
	w := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(w)
	c.Set(middleware.CtxUserID, int64(42))
	c.Params = gin.Params{{Key: "id", Value: "1"}}
	c.Request = httptest.NewRequest(http.MethodGet, "/api/workflow/run/1/events", nil)
	WorkflowRunEvents(c)

	out := w.Body.String()
	if !strings.Contains(out, "event: error") || !strings.Contains(out, "读取工作流事件失败") {
		t.Fatalf("expected explicit SSE error event on DB failure, got: %s", out)
	}
}
