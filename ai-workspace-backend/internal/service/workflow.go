package service

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"strconv"
	"strings"
	"time"

	"gorm.io/gorm"

	"github.com/aiworkspace/backend/internal/common"
	"github.com/aiworkspace/backend/internal/model"
	"github.com/aiworkspace/backend/internal/repository"
)

// WorkflowSvc 是工作流服务全局单例
var WorkflowSvc *WorkflowService

// WorkflowService 业务逻辑层；持久化经 repository 完成。
type WorkflowService struct {
	repo      repository.WorkflowRepository
	ai        RunCaller
	resources *workflowResourceResolver
}

// StartWorkflowRunRequest 是可靠工作流的异步受理请求。
type StartWorkflowRunRequest struct {
	WorkflowID     int64
	UserID         int64
	IdempotencyKey string
	Input          string
	UseMemory      bool
	MemoryContext  []MemoryReference
}

type persistedWorkflowRunInput struct {
	Inputs        map[string]any    `json:"inputs"`
	Model         string            `json:"model,omitempty"`
	UseMemory     bool              `json:"use_memory"`
	MemoryContext []MemoryReference `json:"memory_context,omitempty"`
}

// NewWorkflowService 构造服务。
func NewWorkflowService(db *gorm.DB, ai RunCaller) *WorkflowService {
	return &WorkflowService{repo: repository.NewWorkflowRepository(db), ai: ai, resources: newWorkflowResourceResolver(db)}
}

// ListByUser 查询当前用户拥有的所有工作流。
func (s *WorkflowService) ListByUser(userID int64) ([]model.Workflow, error) {
	return s.repo.ListByUser(userID)
}

// Create 新建工作流，强制 CreateBy 为当前用户。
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

// Update 更新工作流，回填 CreateBy 防止归属被篡改。
func (s *WorkflowService) Update(w *model.Workflow, userID int64) error {
	existing, err := s.GetOwned(w.ID, userID)
	if err != nil {
		return err
	}
	w.CreateBy = existing.CreateBy
	w.CreatedAt = existing.CreatedAt
	return s.repo.Save(w)
}

// Delete 校验归属后删除工作流。
func (s *WorkflowService) Delete(id, userID int64) error {
	if _, err := s.GetOwned(id, userID); err != nil {
		return err
	}
	return s.repo.DeleteByID(id)
}

// GetOwned 校验工作流归属，防止 IDOR。
func (s *WorkflowService) GetOwned(id, userID int64) (*model.Workflow, error) {
	return s.repo.FindOwned(id, userID)
}

// FindStartedRun 查找幂等启动请求；同键不同请求返回冲突。
func (s *WorkflowService) FindStartedRun(ctx context.Context, req StartWorkflowRunRequest) (*model.WorkflowRun, error) {
	canonicalRequest, err := canonicalWorkflowRunInput(req.Input, req.UseMemory)
	if err != nil {
		return nil, common.NewBizError(common.CodeBadRequest, err.Error())
	}
	requestHash := workflowRequestHash(canonicalRequest)
	existing, err := s.repo.FindRunByIdempotency(ctx, req.WorkflowID, req.UserID, req.IdempotencyKey)
	if err != nil || existing == nil {
		return existing, err
	}
	if existing.RequestHash != requestHash {
		return nil, common.ErrConflict("幂等键对应的工作流运行请求不一致")
	}
	return existing, nil
}

// StartRun 原子创建或取得幂等运行及其 dispatch operation，不直接调用 Runtime。
func (s *WorkflowService) StartRun(ctx context.Context, req StartWorkflowRunRequest) (*model.WorkflowRun, error) {
	if strings.TrimSpace(req.IdempotencyKey) == "" {
		return nil, common.NewBizError(common.CodeBadRequest, "Idempotency-Key 不能为空")
	}
	canonicalRequest, err := canonicalWorkflowRunInput(req.Input, req.UseMemory)
	if err != nil {
		return nil, common.NewBizError(common.CodeBadRequest, err.Error())
	}
	requestHash := workflowRequestHash(canonicalRequest)
	existing, err := s.FindStartedRun(ctx, req)
	if err != nil {
		return nil, err
	}
	if existing != nil {
		return existing, nil
	}
	workflow, err := s.GetOwned(req.WorkflowID, req.UserID)
	if err != nil {
		return nil, err
	}
	if workflow.Enabled != 1 {
		return nil, common.NewBizError(common.CodeBadRequest, "工作流已禁用")
	}
	definitionSnapshot, _, err := canonicalWorkflowDefinition(workflow.Definition)
	if err != nil {
		return nil, common.NewBizError(common.CodeBadRequest, err.Error())
	}
	if err := validateReliableWorkflowDefinition(definitionSnapshot); err != nil {
		return nil, err
	}
	if _, _, err := s.resources.resolve(ctx, definitionSnapshot, workflow.Model, req.UserID, "workflow"); err != nil {
		return nil, err
	}
	canonicalInput, err := canonicalWorkflowRunPayload(req.Input, workflow.Model, req.UseMemory, req.MemoryContext)
	if err != nil {
		return nil, common.NewBizError(common.CodeBadRequest, err.Error())
	}
	definitionHash := workflowDefinitionHash(definitionSnapshot)
	run, _, err := s.repo.CreateOrGetRun(ctx, repository.CreateWorkflowRunRequest{
		WorkflowID:         req.WorkflowID,
		UserID:             req.UserID,
		IdempotencyKey:     req.IdempotencyKey,
		RequestHash:        requestHash,
		DefinitionHash:     definitionHash,
		DefinitionSnapshot: definitionSnapshot,
		Input:              canonicalInput,
	})
	return run, err
}

// Run 保留 Webhook 可靠投递迁移前的同步内部入口。
func (s *WorkflowService) Run(ctx context.Context, workflowID, userID int64, input string, memoryContext []MemoryReference) (any, error) {
	workflow, err := s.GetOwned(workflowID, userID)
	if err != nil {
		return nil, err
	}
	if workflow.Enabled != 1 {
		return nil, common.NewBizError(common.CodeBadRequest, "工作流已禁用")
	}
	now := time.Now()
	inputJSON := workflowMustJSON(map[string]any{"prompt": input})
	definitionSnapshot := workflow.Definition
	if canonical, _, defErr := canonicalWorkflowDefinition(workflow.Definition); defErr == nil {
		definitionSnapshot = canonical
	}
	run := &model.WorkflowRun{
		WorkflowID:         workflowID,
		UserID:             userID,
		RequestHash:        workflowRequestHash(inputJSON),
		DefinitionHash:     workflowDefinitionHash(definitionSnapshot),
		DefinitionSnapshot: definitionSnapshot,
		Status:             model.WorkflowRunStatusRunning,
		Input:              inputJSON,
		StartTime:          &now,
	}
	if err = s.repo.CreateRun(run); err != nil {
		return nil, err
	}
	body := map[string]any{
		"workflow_id":    strconv.FormatInt(workflowID, 10),
		"session_id":     strconv.FormatInt(run.ID, 10),
		"inputs":         map[string]any{"prompt": input},
		"model":          workflow.Model,
		"definition":     workflow.Definition,
		"memory_context": memoryContext,
	}
	cfg, resources, err := s.resources.resolve(ctx, workflow.Definition, workflow.Model, userID, fmt.Sprint(run.ID))
	if err != nil {
		finished := time.Now()
		run.Status = model.WorkflowRunStatusFailed
		run.ErrorMsg = err.Error()
		run.EndTime = &finished
		if saveErr := s.repo.SaveRun(run); saveErr != nil {
			return nil, saveErr
		}
		return nil, err
	}
	body["llm_config"] = cfg
	body["resources"] = resources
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

func (s *WorkflowService) ListRunEvents(ctx context.Context, runID, userID, cursor int64, limit int) (*repository.WorkflowEventPage, error) {
	return s.repo.ListEventsAfter(ctx, runID, userID, cursor, limit)
}

func (s *WorkflowService) ListRunSteps(runID, userID int64) ([]model.WorkflowRunStep, error) {
	if _, err := s.repo.FindRunOwned(runID, userID); err != nil {
		return nil, err
	}
	return s.repo.ListRunSteps(runID)
}

func (s *WorkflowService) CancelRun(runID, userID int64) error {
	_, err := s.repo.CancelRun(context.Background(), runID, userID)
	return err
}

func (s *WorkflowService) ListApprovals(userID int64, status string) ([]model.WorkflowApproval, error) {
	return s.repo.ListApprovals(userID, status)
}

func (s *WorkflowService) Approve(approvalID, userID int64, comment string) error {
	return s.updateApproval(approvalID, userID, true, comment)
}

func (s *WorkflowService) Reject(approvalID, userID int64, comment string) error {
	return s.updateApproval(approvalID, userID, false, comment)
}

func (s *WorkflowService) updateApproval(approvalID, userID int64, approved bool, comment string) error {
	_, err := s.repo.DecideApproval(context.Background(), approvalID, userID, approved, comment)
	return err
}

func (s *WorkflowService) persistRunSteps(run *model.WorkflowRun, data []byte) error {
	var response struct {
		Status  string `json:"status"`
		Outputs struct {
			Result any            `json:"result"`
			Vars   map[string]any `json:"vars"`
		} `json:"outputs"`
	}
	if err := json.Unmarshal(data, &response); err != nil {
		return err
	}
	for nodeID, output := range response.Outputs.Vars {
		status := model.WorkflowRunStatusSuccess
		nodeType := "node"
		retryCount := 0
		if outputMap, ok := output.(map[string]any); ok {
			if rawStatus, ok := outputMap["status"].(string); ok && rawStatus != "" {
				status = rawStatus
				if rawStatus == model.WorkflowRunStatusApprovalRequired {
					nodeType = "approval"
					run.Status = model.WorkflowRunStatusApprovalRequired
					if err := s.repo.CreateApproval(&model.WorkflowApproval{
						RunID:      run.ID,
						NodeID:     nodeID,
						ApproverID: workflowInt64FromAny(outputMap["approver_id"]),
						Status:     model.WorkflowApprovalStatusPending,
					}); err != nil {
						return err
					}
				}
			}
			retryCount = int(workflowInt64FromAny(outputMap["retry_count"]))
		}
		if err := s.repo.CreateRunStep(&model.WorkflowRunStep{
			RunID: run.ID, NodeID: nodeID, NodeType: nodeType, Status: status,
			Output: workflowMustJSON(output), RetryCount: retryCount,
		}); err != nil {
			return err
		}
	}
	if len(response.Outputs.Vars) == 0 {
		return s.repo.CreateRunStep(&model.WorkflowRunStep{
			RunID: run.ID, NodeID: "workflow", NodeType: "runtime", Status: run.Status,
			Input: run.Input, Output: string(data),
		})
	}
	return nil
}

func workflowStatusFromFastAPI(data []byte) string {
	var response struct {
		Status  string `json:"status"`
		Outputs struct {
			Vars map[string]any `json:"vars"`
		} `json:"outputs"`
	}
	if err := json.Unmarshal(data, &response); err != nil {
		return model.WorkflowRunStatusFailed
	}
	for _, output := range response.Outputs.Vars {
		if outputMap, ok := output.(map[string]any); ok {
			if outputMap["status"] == model.WorkflowRunStatusApprovalRequired {
				return model.WorkflowRunStatusApprovalRequired
			}
			if outputMap["status"] == model.WorkflowRunStatusWaiting {
				return model.WorkflowRunStatusWaiting
			}
		}
	}
	if response.Status == "completed" {
		return model.WorkflowRunStatusSuccess
	}
	return model.WorkflowRunStatusFailed
}

func workflowMustJSON(value any) string {
	data, err := json.Marshal(value)
	if err != nil {
		return "{}"
	}
	return string(data)
}

func canonicalWorkflowRunInput(input string, useMemory bool) (string, error) {
	return canonicalWorkflowJSON(persistedWorkflowRunInput{
		Inputs:    map[string]any{"prompt": input},
		UseMemory: useMemory,
	})
}

func canonicalWorkflowRunPayload(input, modelName string, useMemory bool, memoryContext []MemoryReference) (string, error) {
	return canonicalWorkflowJSON(persistedWorkflowRunInput{
		Inputs:        map[string]any{"prompt": input},
		Model:         modelName,
		UseMemory:     useMemory,
		MemoryContext: memoryContext,
	})
}

func workflowRequestHash(canonicalInput string) string {
	return workflowSHA256(canonicalInput)
}

func workflowDefinitionHash(snapshot string) string {
	return workflowSHA256(snapshot)
}

func workflowSHA256(value string) string {
	digest := sha256.Sum256([]byte(value))
	return "sha256:" + hex.EncodeToString(digest[:])
}

func canonicalWorkflowDefinition(snapshot string) (string, map[string]any, error) {
	value, err := decodeWorkflowJSON(snapshot)
	if err != nil {
		return "", nil, fmt.Errorf("工作流 definition 不是合法 JSON: %w", err)
	}
	definition, ok := value.(map[string]any)
	if !ok {
		return "", nil, fmt.Errorf("工作流 definition 必须是 JSON 对象")
	}
	canonical, err := canonicalWorkflowJSON(definition)
	return canonical, definition, err
}

func validateReliableWorkflowDefinition(snapshot string) error {
	_, definition, err := canonicalWorkflowDefinition(snapshot)
	if err != nil {
		return common.NewBizError(common.CodeBadRequest, err.Error())
	}
	return validateReliableWorkflowDefinitionValue(definition)
}

func validateReliableWorkflowDefinitionValue(definition map[string]any) error {
	nodes, ok := definition["nodes"].([]any)
	if !ok && definition["nodes"] != nil {
		return common.NewBizError(common.CodeBadRequest, "工作流 definition.nodes 必须是数组")
	}
	indegree := make(map[string]int, len(nodes))
	adjacency := make(map[string][]string, len(nodes))
	for _, rawNode := range nodes {
		node, ok := rawNode.(map[string]any)
		if !ok {
			return common.NewBizError(common.CodeBadRequest, "工作流节点必须是 JSON 对象")
		}
		nodeID, _ := node["id"].(string)
		if nodeID == "" {
			return common.NewBizError(common.CodeBadRequest, "工作流节点 id 不能为空")
		}
		if _, exists := indegree[nodeID]; exists {
			return common.NewBizError(common.CodeBadRequest, fmt.Sprintf("工作流节点 id 重复: %s", nodeID))
		}
		indegree[nodeID] = 0
		if err := validateReliableWorkflowNode(node); err != nil {
			return err
		}
	}
	edges, ok := definition["edges"].([]any)
	if !ok && definition["edges"] != nil {
		return common.NewBizError(common.CodeBadRequest, "工作流 definition.edges 必须是数组")
	}
	for _, rawEdge := range edges {
		edge, ok := rawEdge.(map[string]any)
		if !ok {
			return common.NewBizError(common.CodeBadRequest, "工作流边必须是 JSON 对象")
		}
		source, _ := edge["source"].(string)
		target, _ := edge["target"].(string)
		if _, exists := indegree[source]; !exists {
			return common.NewBizError(common.CodeBadRequest, fmt.Sprintf("工作流边引用不存在的源节点: %s", source))
		}
		if _, exists := indegree[target]; !exists {
			return common.NewBizError(common.CodeBadRequest, fmt.Sprintf("工作流边引用不存在的目标节点: %s", target))
		}
		adjacency[source] = append(adjacency[source], target)
		indegree[target]++
	}
	queue := make([]string, 0, len(nodes))
	for nodeID, degree := range indegree {
		if degree == 0 {
			queue = append(queue, nodeID)
		}
	}
	visited := 0
	for len(queue) > 0 {
		nodeID := queue[0]
		queue = queue[1:]
		visited++
		for _, target := range adjacency[nodeID] {
			indegree[target]--
			if indegree[target] == 0 {
				queue = append(queue, target)
			}
		}
	}
	if visited != len(nodes) {
		return common.NewBizError(common.CodeBadRequest, "可靠模式不支持有向环")
	}
	return nil
}

func validateReliableWorkflowNode(node map[string]any) error {
	nodeType := workflowNodeType(node)
	if nodeType == "parallel" || nodeType == "loop" || nodeType == "join" {
		return common.NewBizError(common.CodeBadRequest, fmt.Sprintf("可靠模式不支持 %s 节点", nodeType))
	}
	if nodeType != "retry" {
		return nil
	}
	data, _ := node["data"].(map[string]any)
	child, ok := data["node"].(map[string]any)
	if !ok {
		return nil
	}
	return validateReliableWorkflowNode(child)
}

func workflowNodeType(node map[string]any) string {
	if nodeType, ok := node["type"].(string); ok && nodeType != "" {
		return nodeType
	}
	data, _ := node["data"].(map[string]any)
	nodeType, _ := data["kind"].(string)
	return nodeType
}

func canonicalWorkflowJSON(value any) (string, error) {
	var buffer bytes.Buffer
	encoder := json.NewEncoder(&buffer)
	encoder.SetEscapeHTML(false)
	if err := encoder.Encode(value); err != nil {
		return "", err
	}
	return strings.TrimSuffix(buffer.String(), "\n"), nil
}

func decodeWorkflowJSON(value string) (any, error) {
	decoder := json.NewDecoder(strings.NewReader(value))
	decoder.UseNumber()
	var decoded any
	if err := decoder.Decode(&decoded); err != nil {
		return nil, err
	}
	var trailing any
	if err := decoder.Decode(&trailing); err != io.EOF {
		if err == nil {
			return nil, fmt.Errorf("包含多个 JSON 值")
		}
		return nil, err
	}
	return decoded, nil
}

func workflowInt64FromAny(value any) int64 {
	switch typed := value.(type) {
	case int:
		return int64(typed)
	case int64:
		return typed
	case float64:
		return int64(typed)
	case json.Number:
		number, _ := typed.Int64()
		return number
	case string:
		number, _ := strconv.ParseInt(typed, 10, 64)
		return number
	default:
		return 0
	}
}
