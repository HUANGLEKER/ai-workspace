package handler

import (
	"encoding/json"
	"fmt"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"go.uber.org/zap"

	"github.com/aiworkspace/backend/internal/common"
	"github.com/aiworkspace/backend/internal/middleware"
	"github.com/aiworkspace/backend/internal/model"
	"github.com/aiworkspace/backend/internal/service"
)

// ListWorkflows GET /api/workflow/list
func ListWorkflows(c *gin.Context) {
	wfs, err := service.WorkflowSvc.ListByUser(middleware.CurrentUserID(c))
	if err != nil {
		common.ServerError(c, err.Error())
		return
	}
	common.OK(c, wfs)
}

// GetWorkflow GET /api/workflow/:id
func GetWorkflow(c *gin.Context) {
	id, err := parseID(c)
	if err != nil {
		return
	}
	wf, err := service.WorkflowSvc.GetOwned(id, middleware.CurrentUserID(c))
	if err != nil {
		handleBizError(c, err)
		return
	}
	common.OK(c, wf)
}

// AddWorkflow POST /api/workflow/add
func AddWorkflow(c *gin.Context) {
	var wf model.Workflow
	if err := c.ShouldBindJSON(&wf); err != nil {
		common.BadRequest(c, err.Error())
		return
	}
	if err := service.WorkflowSvc.Create(&wf, middleware.CurrentUserID(c)); err != nil {
		handleBizError(c, err)
		return
	}
	common.OK(c, wf)
}

// UpdateWorkflow PUT /api/workflow/update
func UpdateWorkflow(c *gin.Context) {
	var wf model.Workflow
	if err := c.ShouldBindJSON(&wf); err != nil {
		common.BadRequest(c, err.Error())
		return
	}
	if err := service.WorkflowSvc.Update(&wf, middleware.CurrentUserID(c)); err != nil {
		handleBizError(c, err)
		return
	}
	common.OKMsg(c, "更新成功")
}

// DeleteWorkflow DELETE /api/workflow/delete/:id
func DeleteWorkflow(c *gin.Context) {
	id, err := parseID(c)
	if err != nil {
		return
	}
	if err = service.WorkflowSvc.Delete(id, middleware.CurrentUserID(c)); err != nil {
		handleBizError(c, err)
		return
	}
	common.OKMsg(c, "删除成功")
}

type workflowRunAccepted struct {
	RunID     int64  `json:"runId"`
	Status    string `json:"status"`
	StatusURL string `json:"statusUrl"`
	EventsURL string `json:"eventsUrl"`
}

// RunWorkflow POST /api/workflow/:id/run — 幂等受理可靠工作流运行。
func RunWorkflow(c *gin.Context) {
	id, err := parseWorkflowID(c)
	if err != nil {
		return
	}
	idempotencyKey := c.GetHeader("Idempotency-Key")
	if !validWorkflowIdempotencyKey(idempotencyKey) {
		common.FailStatus(c, http.StatusBadRequest, common.CodeBadRequest, "Idempotency-Key 必须为 1—128 个可见 ASCII 字符")
		return
	}
	var req struct {
		Input     string `json:"input"`
		UseMemory bool   `json:"useMemory"`
	}
	if err = c.ShouldBindJSON(&req); err != nil {
		common.FailStatus(c, http.StatusBadRequest, common.CodeBadRequest, err.Error())
		return
	}
	userID := middleware.CurrentUserID(c)
	workflow, err := service.WorkflowSvc.GetOwned(id, userID)
	if err != nil {
		handleWorkflowHTTPError(c, err)
		return
	}
	startRequest := service.StartWorkflowRunRequest{
		WorkflowID:     id,
		UserID:         userID,
		IdempotencyKey: idempotencyKey,
		Input:          req.Input,
		UseMemory:      req.UseMemory,
	}
	existing, err := service.WorkflowSvc.FindStartedRun(c.Request.Context(), startRequest)
	if err != nil {
		handleWorkflowHTTPError(c, err)
		return
	}
	if existing != nil {
		acceptWorkflowRun(c, existing)
		return
	}
	if !middleware.EnforceModelRateLimits(c, service.WorkflowSvc.CollectModels(workflow)) {
		return
	}
	startRequest.MemoryContext = recallMemoryContext(c.Request.Context(), userID, req.Input, "workflow", id, req.UseMemory)
	run, err := service.WorkflowSvc.StartRun(c.Request.Context(), startRequest)
	if err != nil {
		handleWorkflowHTTPError(c, err)
		return
	}
	acceptWorkflowRun(c, run)
}

func acceptWorkflowRun(c *gin.Context, run *model.WorkflowRun) {
	common.Accepted(c, workflowRunAccepted{
		RunID:     run.ID,
		Status:    run.Status,
		StatusURL: fmt.Sprintf("/api/workflow/run/%d", run.ID),
		EventsURL: fmt.Sprintf("/api/workflow/run/%d/events", run.ID),
	})
}

func validWorkflowIdempotencyKey(key string) bool {
	if len(key) == 0 || len(key) > 128 || strings.TrimSpace(key) != key {
		return false
	}
	for index := 0; index < len(key); index++ {
		if key[index] < 0x21 || key[index] > 0x7e {
			return false
		}
	}
	return true
}

func parseWorkflowID(c *gin.Context) (int64, error) {
	id, err := strconv.ParseInt(c.Param("id"), 10, 64)
	if err != nil || id <= 0 {
		common.FailStatus(c, http.StatusBadRequest, common.CodeBadRequest, "无效的 ID 格式")
		if err == nil {
			err = fmt.Errorf("ID 必须是正整数")
		}
		return 0, err
	}
	return id, nil
}

func handleWorkflowHTTPError(c *gin.Context, err error) {
	if bizErr, ok := err.(*common.BusinessError); ok {
		common.FailStatus(c, bizErr.Code, bizErr.Code, bizErr.Message)
		return
	}
	zap.L().Error("处理 Workflow HTTP 请求失败",
		zap.String("request_id", c.GetHeader("X-Request-ID")),
		zap.Error(err),
	)
	common.FailStatus(c, http.StatusInternalServerError, common.CodeServerError, "服务器内部错误")
}

// PageWorkflowRuns GET /api/workflow/run/page
func PageWorkflowRuns(c *gin.Context) {
	result, err := service.WorkflowSvc.PageRuns(middleware.CurrentUserID(c), common.ParsePage(c))
	if err != nil {
		common.ServerError(c, err.Error())
		return
	}
	common.OK(c, result)
}

// GetWorkflowRun GET /api/workflow/run/:id
func GetWorkflowRun(c *gin.Context) {
	id, err := parseWorkflowID(c)
	if err != nil {
		return
	}
	run, err := service.WorkflowSvc.GetRun(id, middleware.CurrentUserID(c))
	if err != nil {
		handleWorkflowHTTPError(c, err)
		return
	}
	common.OK(c, run)
}

// WorkflowRunEvents GET /api/workflow/run/:id/events — 按持久化 sequence 回放运行事件。
func WorkflowRunEvents(c *gin.Context) {
	runID, err := parseWorkflowID(c)
	if err != nil {
		return
	}
	cursor, err := workflowEventCursor(c.GetHeader("Last-Event-ID"))
	if err != nil {
		common.FailStatus(c, http.StatusBadRequest, common.CodeBadRequest, err.Error())
		return
	}
	userID := middleware.CurrentUserID(c)
	run, err := service.WorkflowSvc.GetRun(runID, userID)
	if err != nil {
		handleWorkflowHTTPError(c, err)
		return
	}

	prepareSSE(c)
	terminalSeen := isWorkflowTerminalStatus(run.Status)
	const (
		minPollInterval = 250 * time.Millisecond
		maxPollInterval = 2 * time.Second
	)
	pollInterval := minPollInterval
	keepaliveTicker := time.NewTicker(15 * time.Second)
	defer keepaliveTicker.Stop()

	for {
		page, pageErr := service.WorkflowSvc.ListRunEvents(c.Request.Context(), runID, userID, cursor, 100)
		if pageErr != nil {
			zap.L().Warn("读取 Workflow 持久化事件失败", zap.Int64("run_id", runID), zap.Int64("cursor", cursor), zap.Error(pageErr))
			if errFrame, mErr := json.Marshal(map[string]string{"error": "读取工作流事件失败，请重连"}); mErr == nil {
				_, _ = fmt.Fprintf(c.Writer, "event: error\ndata: %s\n\n", errFrame)
				c.Writer.Flush()
			}
			return
		}
		if isWorkflowTerminalStatus(page.RunStatus) {
			terminalSeen = true
		}
		for _, event := range page.Records {
			payload, payloadErr := newWorkflowRunEventResponse(event)
			if payloadErr != nil {
				zap.L().Warn("解析 Workflow 持久化事件失败", zap.Int64("run_id", runID), zap.Int64("sequence", event.Sequence), zap.Error(payloadErr))
				return
			}
			encoded, encodeErr := json.Marshal(payload)
			if encodeErr != nil {
				zap.L().Warn("编码 Workflow 公开事件失败", zap.Int64("run_id", runID), zap.Int64("sequence", event.Sequence), zap.Error(encodeErr))
				return
			}
			if _, writeErr := fmt.Fprintf(c.Writer, "id: %d\nevent: workflow\ndata: %s\n\n", event.Sequence, encoded); writeErr != nil {
				return
			}
			cursor = event.Sequence
			if isWorkflowTerminalStatus(payload.Status) {
				terminalSeen = true
			}
		}
		c.Writer.Flush()
		if terminalSeen && len(page.Records) < 100 {
			return
		}
		if len(page.Records) == 100 {
			pollInterval = minPollInterval
			continue
		}
		if len(page.Records) > 0 {
			pollInterval = minPollInterval
		} else if pollInterval < maxPollInterval {
			pollInterval *= 2
			if pollInterval > maxPollInterval {
				pollInterval = maxPollInterval
			}
		}
		timer := time.NewTimer(pollInterval)
		select {
		case <-c.Request.Context().Done():
			timer.Stop()
			return
		case <-timer.C:
		case <-keepaliveTicker.C:
			timer.Stop()
			if _, writeErr := fmt.Fprint(c.Writer, ": keepalive\n\n"); writeErr != nil {
				return
			}
			c.Writer.Flush()
		}
	}
}

type workflowRunEventResponse struct {
	RunID     int64          `json:"runId"`
	Sequence  int64          `json:"sequence"`
	Type      string         `json:"type"`
	Status    string         `json:"status,omitempty"`
	Timestamp time.Time      `json:"timestamp"`
	Data      map[string]any `json:"data"`
}

func workflowEventCursor(value string) (int64, error) {
	if value == "" {
		return 0, nil
	}
	cursor, err := strconv.ParseInt(value, 10, 64)
	if err != nil || cursor < 0 {
		return 0, fmt.Errorf("Last-Event-ID 必须是非负整数")
	}
	return cursor, nil
}

func newWorkflowRunEventResponse(event model.WorkflowRunEvent) (workflowRunEventResponse, error) {
	payload := make(map[string]any)
	if err := json.Unmarshal([]byte(event.Payload), &payload); err != nil {
		return workflowRunEventResponse{}, err
	}
	publicData := make(map[string]any)
	for _, key := range []string{"generation", "status", "error_code", "node_id"} {
		if value, exists := payload[key]; exists {
			publicData[key] = value
		}
	}
	status, _ := publicData["status"].(string)
	return workflowRunEventResponse{
		RunID:     event.RunID,
		Sequence:  event.Sequence,
		Type:      event.EventType,
		Status:    status,
		Timestamp: event.CreatedAt,
		Data:      publicData,
	}, nil
}

func isWorkflowTerminalStatus(status string) bool {
	switch status {
	case model.WorkflowRunStatusSucceeded, model.WorkflowRunStatusFailed,
		model.WorkflowRunStatusUnknown, model.WorkflowRunStatusCancelled:
		return true
	default:
		return false
	}
}

// ListWorkflowRunSteps GET /api/workflow/run/:id/steps
func ListWorkflowRunSteps(c *gin.Context) {
	id, err := parseID(c)
	if err != nil {
		return
	}
	steps, err := service.WorkflowSvc.ListRunSteps(id, middleware.CurrentUserID(c))
	if err != nil {
		handleBizError(c, err)
		return
	}
	common.OK(c, steps)
}

// CancelWorkflowRun POST /api/workflow/run/:id/cancel
func CancelWorkflowRun(c *gin.Context) {
	id, err := parseID(c)
	if err != nil {
		return
	}
	if err = service.WorkflowSvc.CancelRun(id, middleware.CurrentUserID(c)); err != nil {
		handleBizError(c, err)
		return
	}
	common.OKMsg(c, "取消成功")
}

// RetryWorkflowRun POST /api/workflow/run/:id/retry
func RetryWorkflowRun(c *gin.Context) {
	id, err := parseWorkflowID(c)
	if err != nil {
		return
	}
	if _, err = service.WorkflowSvc.GetRun(id, middleware.CurrentUserID(c)); err != nil {
		handleWorkflowHTTPError(c, err)
		return
	}
	common.FailStatus(c, http.StatusConflict, common.CodeConflict, "可靠工作流不支持重放现有运行，请使用新的 Idempotency-Key 创建运行")
}

// ListWorkflowApprovals GET /api/workflow/approval/list
func ListWorkflowApprovals(c *gin.Context) {
	list, err := service.WorkflowSvc.ListApprovals(middleware.CurrentUserID(c), c.Query("status"))
	if err != nil {
		common.ServerError(c, err.Error())
		return
	}
	common.OK(c, list)
}

// ApproveWorkflowApproval POST /api/workflow/approval/:id/approve
func ApproveWorkflowApproval(c *gin.Context) {
	updateWorkflowApproval(c, true)
}

// RejectWorkflowApproval POST /api/workflow/approval/:id/reject
func RejectWorkflowApproval(c *gin.Context) {
	updateWorkflowApproval(c, false)
}

func updateWorkflowApproval(c *gin.Context, approve bool) {
	id, err := parseID(c)
	if err != nil {
		return
	}
	var req struct {
		Comment string `json:"comment"`
	}
	if err = c.ShouldBindJSON(&req); err != nil {
		common.BadRequest(c, err.Error())
		return
	}
	if approve {
		err = service.WorkflowSvc.Approve(id, middleware.CurrentUserID(c), req.Comment)
	} else {
		err = service.WorkflowSvc.Reject(id, middleware.CurrentUserID(c), req.Comment)
	}
	if err != nil {
		handleBizError(c, err)
		return
	}
	common.OKMsg(c, "处理成功")
}
