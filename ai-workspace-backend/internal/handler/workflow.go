package handler

import (
	"time"

	"github.com/gin-gonic/gin"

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

// RunWorkflow POST /api/workflow/:id/run — 将工作流定义 POST 给 FastAPI LangGraph 引擎执行
func RunWorkflow(c *gin.Context) {
	id, err := parseID(c)
	if err != nil {
		return
	}
	var req struct {
		Input     string `json:"input"`
		UseMemory bool   `json:"useMemory"`
	}
	if err = c.ShouldBindJSON(&req); err != nil {
		common.BadRequest(c, err.Error())
		return
	}
	userID := middleware.CurrentUserID(c)
	memoryContext := recallMemoryContext(c.Request.Context(), userID, req.Input, "workflow", id, req.UseMemory)
	wf, err := service.WorkflowSvc.GetOwned(id, userID)
	if err != nil {
		handleBizError(c, err)
		return
	}
	modelName := ""
	modelName = wf.Model
	if !middleware.EnforceModelRateLimit(c, modelName) {
		return
	}
	start := time.Now()
	result, err := service.WorkflowSvc.Run(c.Request.Context(), id, userID, req.Input, memoryContext)
	recordLLMCall(c.Request.Context(), service.LLMCallInput{
		UserID:    userID,
		Module:    "workflow",
		ModelName: modelName,
		LatencyMS: time.Since(start).Milliseconds(),
		Status:    observabilityStatus(err, c.Request.Context()),
		ErrorMsg:  observabilityError(err, c.Request.Context()),
	})
	if err != nil {
		handleBizError(c, err)
		return
	}
	common.OK(c, result)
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
	id, err := parseID(c)
	if err != nil {
		return
	}
	run, err := service.WorkflowSvc.GetRun(id, middleware.CurrentUserID(c))
	if err != nil {
		handleBizError(c, err)
		return
	}
	common.OK(c, run)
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
	id, err := parseID(c)
	if err != nil {
		return
	}
	userID := middleware.CurrentUserID(c)
	run, err := service.WorkflowSvc.GetRun(id, userID)
	if err != nil {
		handleBizError(c, err)
		return
	}
	wf, err := service.WorkflowSvc.GetOwned(run.WorkflowID, userID)
	if err != nil {
		handleBizError(c, err)
		return
	}
	if !middleware.EnforceModelRateLimit(c, wf.Model) {
		return
	}
	start := time.Now()
	result, err := service.WorkflowSvc.RetryRun(c.Request.Context(), id, userID, nil)
	recordLLMCall(c.Request.Context(), service.LLMCallInput{
		UserID:    userID,
		Module:    "workflow",
		LatencyMS: time.Since(start).Milliseconds(),
		Status:    observabilityStatus(err, c.Request.Context()),
		ErrorMsg:  observabilityError(err, c.Request.Context()),
	})
	if err != nil {
		handleBizError(c, err)
		return
	}
	common.OK(c, result)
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
