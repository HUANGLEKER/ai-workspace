package service

import (
	"context"
	"encoding/json"
	"strconv"
	"time"

	"gorm.io/gorm"

	"github.com/aiworkspace/backend/internal/common"
	"github.com/aiworkspace/backend/internal/model"
	"github.com/aiworkspace/backend/internal/repository"
)

// WorkflowSvc 是工作流服务全局单例
var WorkflowSvc *WorkflowService

// WorkflowService 业务逻辑层；持久化经 repository 完成（P0 分层重构），ai 经构造函数注入
type WorkflowService struct {
	repo repository.WorkflowRepository
	ai   RunCaller
}

// NewWorkflowService 构造服务
func NewWorkflowService(db *gorm.DB, ai RunCaller) *WorkflowService {
	return &WorkflowService{repo: repository.NewWorkflowRepository(db), ai: ai}
}

// ListByUser 查询当前用户拥有的所有工作流
func (s *WorkflowService) ListByUser(userID int64) ([]model.Workflow, error) {
	return s.repo.ListByUser(userID)
}

// GetByID 按 ID 查询工作流
func (s *WorkflowService) GetByID(id int64) (*model.Workflow, error) {
	return s.repo.FindByID(id)
}

// Create 新建工作流，强制 CreateBy 为当前用户
func (s *WorkflowService) Create(w *model.Workflow, userID int64) error {
	if w.Name == "" {
		return common.NewBizError(common.CodeBadRequest, "工作流名称不能为空")
	}
	w.ID = 0
	w.CreateBy = userID
	if w.Enabled == 0 {
		w.Enabled = 1
	}
	return s.repo.Create(w)
}

// Update 更新工作流，回填 CreateBy 防止归属被篡改
func (s *WorkflowService) Update(w *model.Workflow, userID int64) error {
	existing, err := s.GetOwned(w.ID, userID)
	if err != nil {
		return err
	}
	w.CreateBy = existing.CreateBy
	// Save 全字段覆盖，回填创建时间防止 create_time 被写成零值
	w.CreatedAt = existing.CreatedAt
	return s.repo.Save(w)
}

// Delete 校验归属后删除工作流
func (s *WorkflowService) Delete(id, userID int64) error {
	if _, err := s.GetOwned(id, userID); err != nil {
		return err
	}
	return s.repo.DeleteByID(id)
}

// GetOwned 校验工作流归属，防止 IDOR
func (s *WorkflowService) GetOwned(id, userID int64) (*model.Workflow, error) {
	return s.repo.FindOwned(id, userID)
}

// Run 执行工作流：校验归属后将 definition 与输入 POST 给 FastAPI /workflow/run
func (s *WorkflowService) Run(ctx context.Context, workflowID, userID int64, input string, memoryContext []MemoryReference) (any, error) {
	wf, err := s.GetOwned(workflowID, userID)
	if err != nil {
		return nil, err
	}
	now := time.Now()
	inputJSON := workflowMustJSON(map[string]any{"prompt": input})
	run := &model.WorkflowRun{
		WorkflowID: workflowID,
		UserID:     userID,
		Status:     model.WorkflowRunStatusRunning,
		Input:      inputJSON,
		StartTime:  &now,
	}
	if err = s.repo.CreateRun(run); err != nil {
		return nil, err
	}
	// 契约对齐 FastAPI WorkflowRunRequest：workflow_id 为字符串，
	// session_id 必填，输入为 inputs 字典（默认图从 inputs.prompt 取提示词）
	body := map[string]any{
		"workflow_id":    strconv.FormatInt(workflowID, 10),
		"session_id":     strconv.FormatInt(run.ID, 10),
		"inputs":         map[string]any{"prompt": input},
		"model":          wf.Model,
		"definition":     wf.Definition,
		"memory_context": memoryContext,
	}
	data, err := s.ai.PostForData(ctx, "/workflow/run", body)
	if err != nil {
		finished := time.Now()
		run.Status = model.WorkflowRunStatusFailed
		run.ErrorMsg = err.Error()
		run.EndTime = &finished
		_ = s.repo.SaveRun(run)
		return nil, err
	}
	run.Output = string(data)
	run.Status = workflowStatusFromFastAPI(data)
	if run.Status != model.WorkflowRunStatusApprovalRequired && run.Status != model.WorkflowRunStatusWaiting {
		finished := time.Now()
		run.EndTime = &finished
	}
	if err = s.persistRunSteps(run, data); err != nil {
		run.Status = model.WorkflowRunStatusFailed
		run.ErrorMsg = err.Error()
		_ = s.repo.SaveRun(run)
		return nil, err
	}
	if err = s.repo.SaveRun(run); err != nil {
		return nil, err
	}
	var payload any
	if err = json.Unmarshal(data, &payload); err != nil {
		payload = string(data)
	}
	return map[string]any{"runId": run.ID, "result": payload}, nil
}

func (s *WorkflowService) PageRuns(userID int64, page common.PageQuery) (*common.PageResult[model.WorkflowRun], error) {
	return s.repo.PageRuns(userID, page)
}

func (s *WorkflowService) GetRun(runID, userID int64) (*model.WorkflowRun, error) {
	return s.repo.FindRunOwned(runID, userID)
}

func (s *WorkflowService) ListRunSteps(runID, userID int64) ([]model.WorkflowRunStep, error) {
	if _, err := s.repo.FindRunOwned(runID, userID); err != nil {
		return nil, err
	}
	return s.repo.ListRunSteps(runID)
}

func (s *WorkflowService) CancelRun(runID, userID int64) error {
	run, err := s.repo.FindRunOwned(runID, userID)
	if err != nil {
		return err
	}
	if run.Status == model.WorkflowRunStatusSuccess || run.Status == model.WorkflowRunStatusFailed {
		return common.NewBizError(common.CodeBadRequest, "已结束的运行不能取消")
	}
	now := time.Now()
	run.Status = model.WorkflowRunStatusCanceled
	run.EndTime = &now
	return s.repo.SaveRun(run)
}

func (s *WorkflowService) RetryRun(ctx context.Context, runID, userID int64, memoryContext []MemoryReference) (any, error) {
	run, err := s.repo.FindRunOwned(runID, userID)
	if err != nil {
		return nil, err
	}
	var input map[string]any
	_ = json.Unmarshal([]byte(run.Input), &input)
	prompt, _ := input["prompt"].(string)
	return s.Run(ctx, run.WorkflowID, userID, prompt, memoryContext)
}

func (s *WorkflowService) ListApprovals(userID int64, status string) ([]model.WorkflowApproval, error) {
	return s.repo.ListApprovals(userID, status)
}

func (s *WorkflowService) Approve(approvalID, userID int64, comment string) error {
	return s.updateApproval(approvalID, userID, model.WorkflowApprovalStatusApproved, comment)
}

func (s *WorkflowService) Reject(approvalID, userID int64, comment string) error {
	return s.updateApproval(approvalID, userID, model.WorkflowApprovalStatusRejected, comment)
}

func (s *WorkflowService) updateApproval(approvalID, userID int64, status, comment string) error {
	approval, err := s.repo.FindApprovalOwned(approvalID, userID)
	if err != nil {
		return err
	}
	if approval.Status != model.WorkflowApprovalStatusPending {
		return common.NewBizError(common.CodeBadRequest, "审批已处理")
	}
	approval.Status = status
	approval.Comment = comment
	if err = s.repo.SaveApproval(approval); err != nil {
		return err
	}
	run, err := s.repo.FindRunOwned(approval.RunID, userID)
	if err != nil {
		return err
	}
	now := time.Now()
	if status == model.WorkflowApprovalStatusRejected {
		run.Status = model.WorkflowRunStatusFailed
		run.ErrorMsg = "审批拒绝: " + comment
	} else {
		run.Status = model.WorkflowRunStatusSuccess
	}
	run.EndTime = &now
	return s.repo.SaveRun(run)
}

func (s *WorkflowService) persistRunSteps(run *model.WorkflowRun, data []byte) error {
	var resp struct {
		Status  string `json:"status"`
		Outputs struct {
			Result any            `json:"result"`
			Vars   map[string]any `json:"vars"`
		} `json:"outputs"`
	}
	if err := json.Unmarshal(data, &resp); err != nil {
		return err
	}
	for nodeID, output := range resp.Outputs.Vars {
		status := model.WorkflowRunStatusSuccess
		nodeType := "node"
		retryCount := 0
		if outMap, ok := output.(map[string]any); ok {
			if rawStatus, ok := outMap["status"].(string); ok && rawStatus != "" {
				status = rawStatus
				if rawStatus == model.WorkflowRunStatusApprovalRequired {
					nodeType = "approval"
					run.Status = model.WorkflowRunStatusApprovalRequired
					if err := s.repo.CreateApproval(&model.WorkflowApproval{
						RunID:      run.ID,
						NodeID:     nodeID,
						ApproverID: workflowInt64FromAny(outMap["approver_id"]),
						Status:     model.WorkflowApprovalStatusPending,
					}); err != nil {
						return err
					}
				}
			}
			retryCount = int(workflowInt64FromAny(outMap["retry_count"]))
		}
		if err := s.repo.CreateRunStep(&model.WorkflowRunStep{
			RunID:      run.ID,
			NodeID:     nodeID,
			NodeType:   nodeType,
			Status:     status,
			Output:     workflowMustJSON(output),
			RetryCount: retryCount,
		}); err != nil {
			return err
		}
	}
	if len(resp.Outputs.Vars) == 0 {
		return s.repo.CreateRunStep(&model.WorkflowRunStep{
			RunID:    run.ID,
			NodeID:   "workflow",
			NodeType: "runtime",
			Status:   run.Status,
			Input:    run.Input,
			Output:   string(data),
		})
	}
	return nil
}

func workflowStatusFromFastAPI(data []byte) string {
	var resp struct {
		Status  string `json:"status"`
		Outputs struct {
			Vars map[string]any `json:"vars"`
		} `json:"outputs"`
	}
	if err := json.Unmarshal(data, &resp); err != nil {
		return model.WorkflowRunStatusFailed
	}
	for _, output := range resp.Outputs.Vars {
		if outMap, ok := output.(map[string]any); ok {
			if outMap["status"] == model.WorkflowRunStatusApprovalRequired {
				return model.WorkflowRunStatusApprovalRequired
			}
			if outMap["status"] == model.WorkflowRunStatusWaiting {
				return model.WorkflowRunStatusWaiting
			}
		}
	}
	if resp.Status == "completed" {
		return model.WorkflowRunStatusSuccess
	}
	return model.WorkflowRunStatusFailed
}

func workflowMustJSON(v any) string {
	data, err := json.Marshal(v)
	if err != nil {
		return "{}"
	}
	return string(data)
}

func workflowInt64FromAny(v any) int64 {
	switch t := v.(type) {
	case int:
		return int64(t)
	case int64:
		return t
	case float64:
		return int64(t)
	case json.Number:
		n, _ := t.Int64()
		return n
	default:
		return 0
	}
}
