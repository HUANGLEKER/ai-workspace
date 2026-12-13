package handler

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/glebarez/sqlite"
	"gorm.io/gorm"

	"github.com/aiworkspace/backend/internal/common"
	"github.com/aiworkspace/backend/internal/config"
	"github.com/aiworkspace/backend/internal/middleware"
	"github.com/aiworkspace/backend/internal/model"
	"github.com/aiworkspace/backend/internal/service"
)

type workflowHandlerRunCaller struct {
	calls int
}

type workflowHandlerMemoryCaller struct {
	calls int
}

func (f *workflowHandlerMemoryCaller) PostForData(context.Context, string, any) (json.RawMessage, error) {
	f.calls++
	return json.RawMessage(`{"memories":[]}`), nil
}

func (f *workflowHandlerMemoryCaller) Send(context.Context, string, any, time.Duration) error {
	return nil
}

func (f *workflowHandlerMemoryCaller) SendMethod(context.Context, string, string, any, time.Duration) error {
	return nil
}

func (f *workflowHandlerRunCaller) PostForDataOnce(context.Context, string, any) (json.RawMessage, error) {
	f.calls++
	return nil, fmt.Errorf("unexpected Runtime call")
}

func newWorkflowHandlerFixture(t *testing.T) (*gorm.DB, *workflowHandlerRunCaller, *model.Workflow) {
	t.Helper()
	dsn := fmt.Sprintf("file:handler-workflow-%s?mode=memory&cache=shared", strings.ReplaceAll(t.Name(), "/", "-"))
	db, err := gorm.Open(sqlite.Open(dsn), &gorm.Config{})
	if err != nil {
		t.Fatalf("open sqlite: %v", err)
	}
	if err := db.AutoMigrate(
		&model.ChatModel{},
		&model.Workflow{},
		&model.WorkflowRun{},
		&model.WorkflowRunStep{},
		&model.WorkflowApproval{},
		&model.WorkflowRunEvent{},
		&model.AsyncOperation{},
	); err != nil {
		t.Fatalf("migrate workflow fixture: %v", err)
	}
	if err := db.Create(&model.ChatModel{ModelName: "workflow-model", Enabled: 1}).Error; err != nil {
		t.Fatal(err)
	}
	caller := &workflowHandlerRunCaller{}
	originalConfig := config.Global
	config.Global = &config.Config{}
	t.Cleanup(func() { config.Global = originalConfig })
	original := service.WorkflowSvc
	service.WorkflowSvc = service.NewWorkflowService(db, caller)
	t.Cleanup(func() { service.WorkflowSvc = original })
	workflow := &model.Workflow{
		Name:       "reliable workflow",
		Definition: `{"nodes":[],"edges":[]}`,
		Model:      "workflow-model",
		Enabled:    1,
	}
	workflow.CreateBy = 10
	if err := db.Create(workflow).Error; err != nil {
		t.Fatalf("create workflow: %v", err)
	}
	return db, caller, workflow
}

func newWorkflowHandlerRouter(userID int64) *gin.Engine {
	gin.SetMode(gin.TestMode)
	router := gin.New()
	router.Use(func(c *gin.Context) {
		c.Set(middleware.CtxUserID, userID)
		c.Next()
	})
	router.POST("/api/workflow/:id/run", RunWorkflow)
	router.GET("/api/workflow/run/:id", GetWorkflowRun)
	router.POST("/api/workflow/run/:id/retry", RetryWorkflowRun)
	return router
}

func performWorkflowStart(router http.Handler, workflowID int64, key, body string) *httptest.ResponseRecorder {
	request := httptest.NewRequest(http.MethodPost, fmt.Sprintf("/api/workflow/%d/run", workflowID), bytes.NewBufferString(body))
	request.Header.Set("Content-Type", "application/json")
	if key != "" {
		request.Header.Set("Idempotency-Key", key)
	}
	response := httptest.NewRecorder()
	router.ServeHTTP(response, request)
	return response
}

func decodeWorkflowResult(t *testing.T, response *httptest.ResponseRecorder) common.Result[json.RawMessage] {
	t.Helper()
	var result common.Result[json.RawMessage]
	if err := json.Unmarshal(response.Body.Bytes(), &result); err != nil {
		t.Fatalf("decode response %q: %v", response.Body.String(), err)
	}
	return result
}

func TestRunWorkflowRequiresIdempotencyKey(t *testing.T) {
	_, caller, workflow := newWorkflowHandlerFixture(t)
	router := newWorkflowHandlerRouter(10)
	keys := []string{"", "   ", strings.Repeat("a", 129)}
	for _, key := range keys {
		response := performWorkflowStart(router, workflow.ID, key, `{"input":"hello","useMemory":false}`)
		if response.Code != http.StatusBadRequest {
			t.Fatalf("key %q status=%d body=%s", key, response.Code, response.Body.String())
		}
		result := decodeWorkflowResult(t, response)
		if result.Code != common.CodeBadRequest {
			t.Fatalf("key %q code=%d", key, result.Code)
		}
	}
	if caller.calls != 0 {
		t.Fatalf("invalid key called Runtime %d times", caller.calls)
	}
}

func TestRunWorkflowReturnsAcceptedRunDescriptor(t *testing.T) {
	_, caller, workflow := newWorkflowHandlerFixture(t)
	response := performWorkflowStart(newWorkflowHandlerRouter(10), workflow.ID, "workflow-start-1", `{"input":"hello","useMemory":false}`)
	if response.Code != http.StatusAccepted {
		t.Fatalf("status=%d body=%s", response.Code, response.Body.String())
	}
	result := decodeWorkflowResult(t, response)
	if result.Code != common.CodeOK {
		t.Fatalf("code=%d message=%s", result.Code, result.Message)
	}
	var descriptor struct {
		RunID     int64  `json:"runId"`
		Status    string `json:"status"`
		StatusURL string `json:"statusUrl"`
		EventsURL string `json:"eventsUrl"`
	}
	if err := json.Unmarshal(result.Data, &descriptor); err != nil {
		t.Fatalf("decode descriptor: %v", err)
	}
	if descriptor.RunID <= 0 || descriptor.Status != model.WorkflowRunStatusPending {
		t.Fatalf("descriptor=%+v", descriptor)
	}
	if descriptor.StatusURL != fmt.Sprintf("/api/workflow/run/%d", descriptor.RunID) ||
		descriptor.EventsURL != fmt.Sprintf("/api/workflow/run/%d/events", descriptor.RunID) {
		t.Fatalf("descriptor URLs=%+v", descriptor)
	}
	if caller.calls != 0 {
		t.Fatalf("async start called Runtime %d times", caller.calls)
	}
}

func TestRunWorkflowReturnsConflictForMismatchedKey(t *testing.T) {
	_, _, workflow := newWorkflowHandlerFixture(t)
	router := newWorkflowHandlerRouter(10)
	first := performWorkflowStart(router, workflow.ID, "workflow-conflict", `{"input":"first","useMemory":false}`)
	if first.Code != http.StatusAccepted {
		t.Fatalf("first status=%d body=%s", first.Code, first.Body.String())
	}
	response := performWorkflowStart(router, workflow.ID, "workflow-conflict", `{"input":"different","useMemory":false}`)
	if response.Code != http.StatusConflict {
		t.Fatalf("status=%d body=%s", response.Code, response.Body.String())
	}
	result := decodeWorkflowResult(t, response)
	if result.Code != common.CodeConflict {
		t.Fatalf("code=%d message=%s", result.Code, result.Message)
	}
}

func TestRunWorkflowReturnsSameRunForRepeatedRequest(t *testing.T) {
	db, caller, workflow := newWorkflowHandlerFixture(t)
	router := newWorkflowHandlerRouter(10)
	first := performWorkflowStart(router, workflow.ID, strings.Repeat("k", 128), `{"input":"same","useMemory":false}`)
	second := performWorkflowStart(router, workflow.ID, strings.Repeat("k", 128), `{"input":"same","useMemory":false}`)
	if first.Code != http.StatusAccepted || second.Code != http.StatusAccepted {
		t.Fatalf("statuses first=%d second=%d", first.Code, second.Code)
	}
	firstResult := decodeWorkflowResult(t, first)
	secondResult := decodeWorkflowResult(t, second)
	if string(firstResult.Data) != string(secondResult.Data) {
		t.Fatalf("descriptors differ: first=%s second=%s", firstResult.Data, secondResult.Data)
	}
	var runCount, operationCount int64
	if err := db.Model(&model.WorkflowRun{}).Count(&runCount).Error; err != nil {
		t.Fatalf("count runs: %v", err)
	}
	if err := db.Model(&model.AsyncOperation{}).Count(&operationCount).Error; err != nil {
		t.Fatalf("count operations: %v", err)
	}
	if runCount != 1 || operationCount != 1 || caller.calls != 0 {
		t.Fatalf("runs=%d operations=%d runtimeCalls=%d", runCount, operationCount, caller.calls)
	}
}

func TestRunWorkflowReplaySkipsMemoryRecall(t *testing.T) {
	db, _, workflow := newWorkflowHandlerFixture(t)
	memoryCaller := &workflowHandlerMemoryCaller{}
	originalMemorySvc := service.MemorySvc
	service.MemorySvc = service.NewMemoryService(db, memoryCaller)
	t.Cleanup(func() { service.MemorySvc = originalMemorySvc })
	router := newWorkflowHandlerRouter(10)

	first := performWorkflowStart(router, workflow.ID, "workflow-memory-replay", `{"input":"same","useMemory":true}`)
	second := performWorkflowStart(router, workflow.ID, "workflow-memory-replay", `{"input":"same","useMemory":true}`)
	if first.Code != http.StatusAccepted || second.Code != http.StatusAccepted {
		t.Fatalf("statuses first=%d second=%d", first.Code, second.Code)
	}
	if memoryCaller.calls != 1 {
		t.Fatalf("memory recalls=%d, want 1", memoryCaller.calls)
	}
}

func TestRunWorkflowConflictSkipsMemoryRecall(t *testing.T) {
	db, _, workflow := newWorkflowHandlerFixture(t)
	memoryCaller := &workflowHandlerMemoryCaller{}
	originalMemorySvc := service.MemorySvc
	service.MemorySvc = service.NewMemoryService(db, memoryCaller)
	t.Cleanup(func() { service.MemorySvc = originalMemorySvc })
	router := newWorkflowHandlerRouter(10)

	first := performWorkflowStart(router, workflow.ID, "workflow-memory-conflict", `{"input":"first","useMemory":true}`)
	second := performWorkflowStart(router, workflow.ID, "workflow-memory-conflict", `{"input":"different","useMemory":true}`)
	if first.Code != http.StatusAccepted || second.Code != http.StatusConflict {
		t.Fatalf("statuses first=%d second=%d body=%s", first.Code, second.Code, second.Body.String())
	}
	if memoryCaller.calls != 1 {
		t.Fatalf("memory recalls=%d, want 1", memoryCaller.calls)
	}
}

func TestWorkflowReliableEndpointsRejectInvalidIDWithHTTP400(t *testing.T) {
	_, _, _ = newWorkflowHandlerFixture(t)
	router := newWorkflowHandlerRouter(10)
	requests := []*http.Request{
		httptest.NewRequest(http.MethodPost, "/api/workflow/invalid/run", bytes.NewBufferString(`{"input":"hello"}`)),
		httptest.NewRequest(http.MethodGet, "/api/workflow/run/invalid", nil),
		httptest.NewRequest(http.MethodPost, "/api/workflow/run/invalid/retry", nil),
	}
	requests[0].Header.Set("Content-Type", "application/json")
	requests[0].Header.Set("Idempotency-Key", "valid-key")
	for _, request := range requests {
		response := httptest.NewRecorder()
		router.ServeHTTP(response, request)
		if response.Code != http.StatusBadRequest {
			t.Fatalf("%s %s status=%d body=%s", request.Method, request.URL.Path, response.Code, response.Body.String())
		}
	}
}

func TestGetWorkflowRunUsesHTTPBusinessStatus(t *testing.T) {
	db, _, workflow := newWorkflowHandlerFixture(t)
	run := createWorkflowRunWithEvents(t, db, workflow.ID, 20, model.WorkflowRunStatusRunning)
	request := httptest.NewRequest(http.MethodGet, fmt.Sprintf("/api/workflow/run/%d", run.ID), nil)
	response := httptest.NewRecorder()
	newWorkflowHandlerRouter(10).ServeHTTP(response, request)
	if response.Code != http.StatusForbidden {
		t.Fatalf("status=%d body=%s", response.Code, response.Body.String())
	}
}

func TestHandleWorkflowHTTPErrorRedactsInternalError(t *testing.T) {
	response := httptest.NewRecorder()
	context, _ := gin.CreateTestContext(response)
	context.Request = httptest.NewRequest(http.MethodGet, "/api/workflow/run/1", nil)
	handleWorkflowHTTPError(context, fmt.Errorf("secret database constraint detail"))
	if response.Code != http.StatusInternalServerError {
		t.Fatalf("status=%d body=%s", response.Code, response.Body.String())
	}
	if strings.Contains(response.Body.String(), "secret database constraint detail") {
		t.Fatalf("internal error leaked: %s", response.Body.String())
	}
}

func TestRunWorkflowRejectsNonVisibleASCIIKey(t *testing.T) {
	_, caller, workflow := newWorkflowHandlerFixture(t)
	response := performWorkflowStart(newWorkflowHandlerRouter(10), workflow.ID, "key\x7f", `{"input":"hello","useMemory":false}`)
	if response.Code != http.StatusBadRequest {
		t.Fatalf("status=%d body=%s", response.Code, response.Body.String())
	}
	if caller.calls != 0 {
		t.Fatalf("invalid key called Runtime %d times", caller.calls)
	}
}

func TestRetryWorkflowRunRejectsLegacySynchronousRetry(t *testing.T) {
	_, caller, workflow := newWorkflowHandlerFixture(t)
	router := newWorkflowHandlerRouter(10)
	accepted := performWorkflowStart(router, workflow.ID, "workflow-retry-source", `{"input":"first","useMemory":false}`)
	result := decodeWorkflowResult(t, accepted)
	var descriptor struct {
		RunID int64 `json:"runId"`
	}
	if err := json.Unmarshal(result.Data, &descriptor); err != nil {
		t.Fatalf("decode accepted run: %v", err)
	}
	request := httptest.NewRequest(http.MethodPost, fmt.Sprintf("/api/workflow/run/%d/retry", descriptor.RunID), nil)
	response := httptest.NewRecorder()
	router.ServeHTTP(response, request)
	if response.Code != http.StatusConflict {
		t.Fatalf("status=%d body=%s", response.Code, response.Body.String())
	}
	if caller.calls != 0 {
		t.Fatalf("legacy retry called Runtime %d times", caller.calls)
	}
}

func newWorkflowEventRouter(userID int64) *gin.Engine {
	gin.SetMode(gin.TestMode)
	router := gin.New()
	router.Use(func(c *gin.Context) {
		c.Set(middleware.CtxUserID, userID)
		c.Next()
	})
	router.GET("/api/workflow/run/:id/events", WorkflowRunEvents)
	return router
}

func createWorkflowRunWithEvents(t *testing.T, db *gorm.DB, workflowID, userID int64, status string, events ...model.WorkflowRunEvent) *model.WorkflowRun {
	t.Helper()
	run := &model.WorkflowRun{
		WorkflowID: workflowID,
		UserID:     userID,
		Status:     status,
		Generation: 1,
	}
	if err := db.Create(run).Error; err != nil {
		t.Fatalf("create workflow run: %v", err)
	}
	for index := range events {
		events[index].RunID = run.ID
		if err := db.Create(&events[index]).Error; err != nil {
			t.Fatalf("create workflow event: %v", err)
		}
	}
	return run
}

func TestWorkflowEventsRejectsInvalidRunIDWithHTTP400(t *testing.T) {
	_, _, _ = newWorkflowHandlerFixture(t)
	request := httptest.NewRequest(http.MethodGet, "/api/workflow/run/invalid/events", nil)
	response := httptest.NewRecorder()
	newWorkflowEventRouter(10).ServeHTTP(response, request)
	if response.Code != http.StatusBadRequest {
		t.Fatalf("status=%d body=%s", response.Code, response.Body.String())
	}
}

func TestWorkflowEventsRejectsForeignRun(t *testing.T) {
	db, _, workflow := newWorkflowHandlerFixture(t)
	run := createWorkflowRunWithEvents(t, db, workflow.ID, 20, model.WorkflowRunStatusRunning)
	request := httptest.NewRequest(http.MethodGet, fmt.Sprintf("/api/workflow/run/%d/events", run.ID), nil)
	response := httptest.NewRecorder()
	newWorkflowEventRouter(10).ServeHTTP(response, request)
	if response.Code != http.StatusForbidden {
		t.Fatalf("status=%d body=%s", response.Code, response.Body.String())
	}
	result := decodeWorkflowResult(t, response)
	if result.Code != common.CodeForbidden {
		t.Fatalf("code=%d message=%s", result.Code, result.Message)
	}
}

func TestWorkflowEventsRejectsInvalidLastEventID(t *testing.T) {
	db, _, workflow := newWorkflowHandlerFixture(t)
	run := createWorkflowRunWithEvents(t, db, workflow.ID, 10, model.WorkflowRunStatusRunning)
	request := httptest.NewRequest(http.MethodGet, fmt.Sprintf("/api/workflow/run/%d/events", run.ID), nil)
	request.Header.Set("Last-Event-ID", "invalid")
	response := httptest.NewRecorder()
	newWorkflowEventRouter(10).ServeHTTP(response, request)
	if response.Code != http.StatusBadRequest {
		t.Fatalf("status=%d body=%s", response.Code, response.Body.String())
	}
}

func TestWorkflowEventsReplaysAfterLastEventID(t *testing.T) {
	db, _, workflow := newWorkflowHandlerFixture(t)
	run := createWorkflowRunWithEvents(t, db, workflow.ID, 10, model.WorkflowRunStatusSucceeded,
		model.WorkflowRunEvent{Sequence: 1, EventType: "RUN_CREATED", Payload: `{"generation":1,"status":"PENDING"}`},
		model.WorkflowRunEvent{Sequence: 2, EventType: "RUN_STARTED", Payload: `{"generation":1,"status":"RUNNING","checkpoint":"secret-checkpoint","operation_id":99,"fencing_token":7}`},
		model.WorkflowRunEvent{Sequence: 3, EventType: "RUN_SUCCEEDED", Payload: `{"generation":1,"status":"SUCCEEDED"}`},
	)
	request := httptest.NewRequest(http.MethodGet, fmt.Sprintf("/api/workflow/run/%d/events", run.ID), nil)
	request.Header.Set("Last-Event-ID", "1")
	response := httptest.NewRecorder()
	newWorkflowEventRouter(10).ServeHTTP(response, request)
	if response.Code != http.StatusOK {
		t.Fatalf("status=%d body=%s", response.Code, response.Body.String())
	}
	if response.Header().Get("Content-Type") != "text/event-stream" || response.Header().Get("Cache-Control") != "no-cache" || response.Header().Get("X-Accel-Buffering") != "no" {
		t.Fatalf("SSE headers=%v", response.Header())
	}
	body := response.Body.String()
	if strings.Contains(body, "id: 1\n") || !strings.Contains(body, "id: 2\n") || !strings.Contains(body, "id: 3\n") {
		t.Fatalf("unexpected event replay: %s", body)
	}
	if strings.Count(body, "event: workflow\n") != 2 {
		t.Fatalf("event names missing: %s", body)
	}
	if !strings.Contains(body, `"sequence":2`) || !strings.Contains(body, `"status":"RUNNING"`) {
		t.Fatalf("public event payload missing fields: %s", body)
	}
	for _, secret := range []string{"checkpoint", "secret-checkpoint", "operation_id", "fencing_token"} {
		if strings.Contains(body, secret) {
			t.Fatalf("public event leaked %q: %s", secret, body)
		}
	}
}

func TestWorkflowEventsReplaysAcrossHundredEventPages(t *testing.T) {
	db, _, workflow := newWorkflowHandlerFixture(t)
	events := make([]model.WorkflowRunEvent, 101)
	for index := range events {
		sequence := int64(index + 1)
		status := model.WorkflowRunStatusRunning
		eventType := "RUN_STARTED"
		if sequence == 101 {
			status = model.WorkflowRunStatusSucceeded
			eventType = "RUN_SUCCEEDED"
		}
		events[index] = model.WorkflowRunEvent{
			Sequence:  sequence,
			EventType: eventType,
			Payload:   fmt.Sprintf(`{"generation":1,"status":%q}`, status),
		}
	}
	run := createWorkflowRunWithEvents(t, db, workflow.ID, 10, model.WorkflowRunStatusSucceeded, events...)
	request := httptest.NewRequest(http.MethodGet, fmt.Sprintf("/api/workflow/run/%d/events", run.ID), nil)
	response := httptest.NewRecorder()
	newWorkflowEventRouter(10).ServeHTTP(response, request)
	body := response.Body.String()
	if strings.Count(body, "event: workflow\n") != 101 || !strings.Contains(body, "id: 101\n") {
		t.Fatalf("paginated replay was incomplete: events=%d", strings.Count(body, "event: workflow\n"))
	}
}

func TestWorkflowEventsStopsAfterTerminalEvent(t *testing.T) {
	terminalStatuses := []string{
		model.WorkflowRunStatusSucceeded,
		model.WorkflowRunStatusFailed,
		model.WorkflowRunStatusUnknown,
		model.WorkflowRunStatusCancelled,
	}
	for _, status := range terminalStatuses {
		t.Run(status, func(t *testing.T) {
			db, _, workflow := newWorkflowHandlerFixture(t)
			run := createWorkflowRunWithEvents(t, db, workflow.ID, 10, status,
				model.WorkflowRunEvent{Sequence: 1, EventType: "RUN_" + status, Payload: fmt.Sprintf(`{"status":%q}`, status)},
			)
			request := httptest.NewRequest(http.MethodGet, fmt.Sprintf("/api/workflow/run/%d/events", run.ID), nil)
			response := httptest.NewRecorder()
			done := make(chan struct{})
			go func() {
				newWorkflowEventRouter(10).ServeHTTP(response, request)
				close(done)
			}()
			select {
			case <-done:
			case <-time.After(time.Second):
				t.Fatal("terminal event stream did not stop")
			}
		})
	}
}

func TestWorkflowEventsPollsAppendedTerminalEvent(t *testing.T) {
	db, _, workflow := newWorkflowHandlerFixture(t)
	run := createWorkflowRunWithEvents(t, db, workflow.ID, 10, model.WorkflowRunStatusRunning,
		model.WorkflowRunEvent{Sequence: 1, EventType: "RUN_STARTED", Payload: `{"status":"RUNNING"}`},
	)
	request := httptest.NewRequest(http.MethodGet, fmt.Sprintf("/api/workflow/run/%d/events", run.ID), nil)
	response := httptest.NewRecorder()
	done := make(chan struct{})
	go func() {
		newWorkflowEventRouter(10).ServeHTTP(response, request)
		close(done)
	}()

	time.Sleep(50 * time.Millisecond)
	terminal := model.WorkflowRunEvent{
		RunID: run.ID, Sequence: 2, EventType: "RUN_SUCCEEDED",
		Payload: `{"generation":1,"status":"SUCCEEDED"}`,
	}
	if err := db.Create(&terminal).Error; err != nil {
		t.Fatalf("append terminal event: %v", err)
	}
	select {
	case <-done:
	case <-time.After(2 * time.Second):
		t.Fatal("event stream did not poll and stop after appended terminal event")
	}
	if !strings.Contains(response.Body.String(), "id: 2\n") {
		t.Fatalf("appended terminal event missing: %s", response.Body.String())
	}
}

func TestWorkflowEventsStopsWhenClientDisconnects(t *testing.T) {
	db, _, workflow := newWorkflowHandlerFixture(t)
	run := createWorkflowRunWithEvents(t, db, workflow.ID, 10, model.WorkflowRunStatusRunning,
		model.WorkflowRunEvent{Sequence: 1, EventType: "RUN_STARTED", Payload: `{"status":"RUNNING"}`},
	)
	ctx, cancel := context.WithCancel(context.Background())
	request := httptest.NewRequest(http.MethodGet, fmt.Sprintf("/api/workflow/run/%d/events", run.ID), nil).WithContext(ctx)
	response := httptest.NewRecorder()
	done := make(chan struct{})
	go func() {
		newWorkflowEventRouter(10).ServeHTTP(response, request)
		close(done)
	}()
	time.Sleep(20 * time.Millisecond)
	cancel()
	select {
	case <-done:
	case <-time.After(time.Second):
		t.Fatal("event stream did not stop after client disconnect")
	}
	if !strings.Contains(response.Body.String(), "id: 1\n") {
		t.Fatalf("stream did not begin before disconnect: %s", response.Body.String())
	}
}
