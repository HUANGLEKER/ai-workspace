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
	ai        ExecutionCaller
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
func NewWorkflowService(db *gorm.DB, ai ExecutionCaller) *WorkflowService {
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
	definitionSnapshot, definitionMap, err := canonicalWorkflowDefinition(workflow.Definition)
	if err != nil {
		return nil, common.NewBizError(common.CodeBadRequest, err.Error())
	}
	if err := validateReliableWorkflowDefinitionValue(definitionMap); err != nil {
		return nil, err
	}
	if _, _, err := s.resources.resolveGraph(ctx, definitionMap, workflow.Model, req.UserID, "workflow"); err != nil {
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

// RunWebhook preserves the synchronous webhook response. Only the reliable
// StartRun path can pause, resume or replay workflow execution.
func (s *WorkflowService) RunWebhook(ctx context.Context, workflowID, userID int64, input, key string) (*model.WorkflowRun, error) {
	if strings.TrimSpace(key) == "" {
		return nil, common.NewBizError(common.CodeBadRequest, "Webhook 运行幂等键不能为空")
	}
	workflow, err := s.GetOwned(workflowID, userID)
	if err != nil {
		return nil, err
	}
	if workflow.Enabled != 1 {
		return nil, common.NewBizError(common.CodeBadRequest, "工作流已禁用")
	}
	now := time.Now()
	inputJSON := workflowMustJSON(map[string]any{"prompt": input})
	definitionSnapshot, definitionMap, err := canonicalWorkflowDefinition(workflow.Definition)
	if err != nil {
		return nil, common.NewBizError(common.CodeBadRequest, err.Error())
	}
	if err := validateWorkflowEdgesValue(definitionMap); err != nil {
		return nil, err
	}
	run := &model.WorkflowRun{
		WorkflowID:         workflowID,
		UserID:             userID,
		IdempotencyKey:     key,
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
		"definition":     definitionSnapshot,
		"memory_context": []MemoryReference{},
	}
	cfg, resources, err := s.resources.resolveLegacy(ctx, definitionSnapshot, workflow.Model, userID, fmt.Sprint(run.ID))
	if err != nil {
		finished := time.Now()
		run.Status = model.WorkflowRunStatusFailed
		run.ErrorMsg = err.Error()
		run.EndTime = &finished
		if saveErr := s.repo.SaveRun(run); saveErr != nil {
			return run, saveErr
		}
		return run, err
	}
	body["llm_config"] = cfg
	body["resources"] = resources
	var steps []model.WorkflowRunStep
	data, err := s.ai.PostForDataOnce(ctx, "/workflow/run", body)
	finished := time.Now()
	run.EndTime = &finished
	if err != nil {
		run.Status = model.WorkflowRunStatusFailed
		if isUncertainWorkflowRuntimeError(err) {
			run.Status = model.WorkflowRunStatusUnknown
			run.ErrorCode = "SIDE_EFFECT_RESULT_UNKNOWN"
		}
		run.ErrorMsg = err.Error()
	} else if !json.Valid(data) {
		run.Status = model.WorkflowRunStatusUnknown
		run.ErrorCode = "INVALID_RUNTIME_RESPONSE"
		err = fmt.Errorf("工作流响应无效，执行结果未知")
		run.ErrorMsg = err.Error()
	} else {
		run.Output = string(data)
		if err = decodeRunSteps(run, data, &steps); err != nil {
			run.Status = model.WorkflowRunStatusFailed
			run.ErrorMsg = err.Error()
		}
	}
	if saveErr := s.repo.SaveRun(run, steps...); saveErr != nil {
		return run, saveErr
	}
	return run, err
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

func decodeRunSteps(run *model.WorkflowRun, data []byte, steps *[]model.WorkflowRunStep) error {
	var response struct {
		Status  string `json:"status"`
		Outputs struct {
			Error string         `json:"error"`
			Vars  map[string]any `json:"vars"`
		} `json:"outputs"`
	}
	if err := json.Unmarshal(data, &response); err != nil {
		return err
	}
	// A Legacy execution cannot pause. Only a top-level completed response
	// confirms success. Node outputs may contain arbitrary user JSON.
	run.Status = model.WorkflowRunStatusSucceeded
	if response.Status != "completed" {
		run.Status = model.WorkflowRunStatusFailed
		run.ErrorMsg = response.Outputs.Error
		if run.ErrorMsg == "" {
			run.ErrorMsg = "工作流未成功完成"
		}
	}
	for nodeID, output := range response.Outputs.Vars {
		status := model.WorkflowRunStatusSuccess
		nodeType := "node"
		retryCount := 0
		if outputMap, ok := output.(map[string]any); ok {
			retryCount = int(workflowInt64FromAny(outputMap["retry_count"]))
		}
		*steps = append(*steps, model.WorkflowRunStep{
			RunID: run.ID, NodeID: nodeID, NodeType: nodeType, Status: status,
			Output: workflowMustJSON(output), RetryCount: retryCount,
		})
	}
	if len(response.Outputs.Vars) == 0 {
		*steps = append(*steps, model.WorkflowRunStep{
			RunID: run.ID, NodeID: "workflow", NodeType: "runtime", Status: run.Status,
			Input: run.Input, Output: string(data),
		})
	}
	return nil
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
	budget := 4 << 20
	if _, err := normalizeWorkflowNumbers(definition, &budget); err != nil {
		return "", nil, err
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

// CollectModels returns the deduplicated set of model names referenced by a workflow
// (its top-level model plus any per-node llm data.model overrides) for rate limiting.
func (s *WorkflowService) CollectModels(w *model.Workflow) []string {
	seen := make(map[string]bool)
	models := make([]string, 0, 2)
	add := func(raw string) {
		name := strings.TrimSpace(raw)
		if name == "" {
			name = "default"
		}
		if !seen[name] {
			seen[name] = true
			models = append(models, name)
		}
	}
	add(w.Model)
	if _, graph, err := canonicalWorkflowDefinition(w.Definition); err == nil {
		if nodes, ok := graph["nodes"].([]any); ok {
			var visit func(map[string]any)
			visit = func(node map[string]any) {
				data, _ := node["data"].(map[string]any)
				if workflowNodeType(node) == "llm" {
					if m, ok := data["model"].(string); ok && strings.TrimSpace(m) != "" {
						add(m)
					}
				}
				if child, ok := data["node"].(map[string]any); ok {
					visit(child)
				}
			}
			for _, raw := range nodes {
				if node, ok := raw.(map[string]any); ok {
					visit(node)
				}
			}
		}
	}
	return models
}

func validateReliableWorkflowDefinitionValue(definition map[string]any) error {
	nodes, ok := definition["nodes"].([]any)
	if !ok && definition["nodes"] != nil {
		return common.NewBizError(common.CodeBadRequest, "工作流 definition.nodes 必须是数组")
	}
	indegree := make(map[string]int, len(nodes))
	adjacency := make(map[string][]string, len(nodes))
	nodeTypes := make(map[string]string, len(nodes))
	outgoing := make(map[string][]map[string]any, len(nodes))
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
		nodeTypes[nodeID] = workflowNodeType(node)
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
		outgoing[source] = append(outgoing[source], edge)
		indegree[target]++
	}
	if err := validateWorkflowOutgoingEdges(nodeTypes, outgoing); err != nil {
		return err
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

func validateWorkflowEdgesValue(definition map[string]any) error {
	nodes, ok := definition["nodes"].([]any)
	if !ok || len(nodes) == 0 {
		return nil
	}
	nodeTypes := make(map[string]string, len(nodes))
	for _, rawNode := range nodes {
		if node, ok := rawNode.(map[string]any); ok {
			if id, _ := node["id"].(string); id != "" {
				nodeTypes[id] = workflowNodeType(node)
			}
		}
	}
	edges, _ := definition["edges"].([]any)
	outgoing := make(map[string][]map[string]any, len(nodes))
	for _, rawEdge := range edges {
		edge, ok := rawEdge.(map[string]any)
		if !ok {
			continue
		}
		source, _ := edge["source"].(string)
		target, _ := edge["target"].(string)
		if _, ok := nodeTypes[source]; !ok {
			continue
		}
		if _, ok := nodeTypes[target]; !ok {
			continue
		}
		outgoing[source] = append(outgoing[source], edge)
	}
	return validateWorkflowOutgoingEdges(nodeTypes, outgoing)
}

func workflowEdgeBranch(edge map[string]any) string {
	data, _ := edge["data"].(map[string]any)
	sources := []struct {
		m    map[string]any
		keys []string
	}{
		{edge, []string{"branch", "condition", "case"}},
		{data, []string{"branch", "condition", "case"}},
		{edge, []string{"sourceHandle", "label"}},
	}
	for _, src := range sources {
		if src.m == nil {
			continue
		}
		for _, key := range src.keys {
			val, exists := src.m[key]
			if !exists || val == nil {
				continue
			}
			text := strings.TrimSpace(fmt.Sprint(val))
			if text != "" {
				return strings.ToLower(text)
			}
		}
	}
	return ""
}

func validateWorkflowOutgoingEdges(nodeTypes map[string]string, outgoing map[string][]map[string]any) error {
	for nodeID, nodeType := range nodeTypes {
		outs := outgoing[nodeID]
		if nodeType != "condition" && nodeType != "switch" {
			if len(outs) > 1 {
				return common.NewBizError(common.CodeBadRequest, fmt.Sprintf("普通节点 %s 最多允许一条出边", nodeID))
			}
			continue
		}
		if len(outs) == 0 {
			return common.NewBizError(common.CodeBadRequest, fmt.Sprintf("分支节点 %s 缺少出边", nodeID))
		}
		seen := make(map[string]bool, len(outs))
		for _, edge := range outs {
			key := workflowEdgeBranch(edge)
			if key == "else" || key == "*" {
				key = "default"
			}
			if nodeType == "condition" {
				switch key {
				case "yes", "1":
					key = "true"
				case "no", "0":
					key = "false"
				}
				if key != "true" && key != "false" && key != "default" {
					return common.NewBizError(common.CodeBadRequest, "条件分支必须指定 true、false 或 default")
				}
			}
			target, _ := edge["target"].(string)
			if key == "" || seen[key] || target == "" {
				return common.NewBizError(common.CodeBadRequest, "分支为空、重复或缺少目标")
			}
			seen[key] = true
		}
		if nodeType == "condition" && !((seen["true"] && seen["false"]) || seen["default"]) {
			return common.NewBizError(common.CodeBadRequest, "条件节点必须同时覆盖 true/false 分支或提供 default 分支")
		}
	}
	return nil
}

func workflowNodeNonIdempotentWrite(node map[string]any) bool {
	nodeType := workflowNodeType(node)
	data, _ := node["data"].(map[string]any)
	switch nodeType {
	case "agent":
		return true
	case "http", "webhook":
		method, _ := data["method"].(string)
		if method == "" {
			if nodeType == "webhook" {
				method = "POST"
			} else {
				method = "GET"
			}
		}
		upper := strings.ToUpper(method)
		if upper == "GET" || upper == "HEAD" {
			return false
		}
		idempotent, _ := data["idempotent"].(bool)
		return !idempotent
	default:
		return false
	}
}

func workflowNodeMaxRetries(node map[string]any) (int64, error) {
	data, _ := node["data"].(map[string]any)
	if data == nil {
		return 0, nil
	}
	raw, exists := data["maxRetries"]
	if !exists || raw == nil || raw == "" {
		raw, exists = data["max_retries"]
	}
	if !exists || raw == nil || raw == "" {
		return 0, nil
	}
	var retries int64
	switch v := raw.(type) {
	case json.Number:
		n, err := v.Int64()
		if err != nil {
			return 0, common.NewBizError(common.CodeBadRequest, "重试次数必须为 0—10 的整数")
		}
		retries = n
	case int:
		retries = int64(v)
	case int64:
		retries = v
	case float64:
		if v != float64(int64(v)) {
			return 0, common.NewBizError(common.CodeBadRequest, "重试次数必须为 0—10 的整数")
		}
		retries = int64(v)
	case string:
		n, err := strconv.ParseInt(strings.TrimSpace(v), 10, 64)
		if err != nil {
			return 0, common.NewBizError(common.CodeBadRequest, "重试次数必须为 0—10 的整数")
		}
		retries = n
	default:
		return 0, common.NewBizError(common.CodeBadRequest, "重试次数必须为 0—10 的整数")
	}
	if retries < 0 || retries > 10 {
		return 0, common.NewBizError(common.CodeBadRequest, "重试次数必须为 0—10")
	}
	return retries, nil
}

func validateReliableWorkflowNode(node map[string]any) error {
	nodeType := workflowNodeType(node)
	if nodeType == "parallel" || nodeType == "loop" || nodeType == "join" {
		return common.NewBizError(common.CodeBadRequest, fmt.Sprintf("可靠模式不支持 %s 节点", nodeType))
	}
	if nodeType != "retry" {
		retries, err := workflowNodeMaxRetries(node)
		if err != nil {
			return err
		}
		if retries > 0 && workflowNodeNonIdempotentWrite(node) {
			return common.NewBizError(common.CodeBadRequest, "非幂等写节点禁止配置自动重试")
		}
		return nil
	}
	data, _ := node["data"].(map[string]any)
	child, ok := data["node"].(map[string]any)
	if !ok {
		return nil
	}
	switch workflowNodeType(child) {
	case "approval", "wait":
		return common.NewBizError(common.CodeBadRequest, "retry 不支持需要暂停的 approval 或 wait 节点")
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

// JSONB expands exponents to decimal without rounding large integers.
// Bound the cumulative expansion of small inputs such as 1e99999.
func normalizeWorkflowNumbers(value any, budget *int) (any, error) {
	switch v := value.(type) {
	case map[string]any:
		for k, item := range v {
			n, err := normalizeWorkflowNumbers(item, budget)
			if err != nil {
				return nil, err
			}
			v[k] = n
		}
	case []any:
		for i, item := range v {
			n, err := normalizeWorkflowNumbers(item, budget)
			if err != nil {
				return nil, err
			}
			v[i] = n
		}
	case json.Number:
		raw := v.String()
		sign := ""
		if strings.HasPrefix(raw, "-") {
			sign = "-"
			raw = raw[1:]
		}
		mantissa, exponent, hasExp := strings.Cut(strings.ToLower(raw), "e")
		shift := 0
		if hasExp {
			n, err := strconv.Atoi(exponent)
			if err != nil || n > 131072 || n < -16383 {
				return nil, fmt.Errorf("工作流数字超出范围")
			}
			shift = n
		}
		whole, fraction, _ := strings.Cut(mantissa, ".")
		digits := whole + fraction
		point := len(whole) + shift
		padding := max(0, 1-point, point-len(digits))
		*budget -= padding
		if *budget < 0 {
			return nil, fmt.Errorf("工作流数字展开过长")
		}
		if point < 1 {
			digits = strings.Repeat("0", padding) + digits
			point = 1
		} else if point > len(digits) {
			digits += strings.Repeat("0", padding)
		}
		if strings.Trim(digits, "0") == "" {
			sign = ""
		}
		integer := strings.TrimLeft(digits[:point], "0")
		if integer == "" {
			integer = "0"
		}
		if point < len(digits) {
			integer += "." + digits[point:]
		}
		return json.Number(sign + integer), nil
	}
	return value, nil
}
