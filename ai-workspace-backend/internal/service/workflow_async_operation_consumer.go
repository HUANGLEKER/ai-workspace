package service

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"sync"
	"time"

	"go.uber.org/zap"
	"gorm.io/gorm"

	"github.com/aiworkspace/backend/internal/common"
	"github.com/aiworkspace/backend/internal/model"
	"github.com/aiworkspace/backend/internal/repository"
	fastapiClient "github.com/aiworkspace/backend/pkg/fastapi"
)

const (
	workflowOperationLeaseDuration = 10 * time.Minute
	workflowOperationRenewInterval = time.Minute
	workflowOperationPollInterval  = time.Second
	workflowOperationConcurrency   = 4
	workflowOperationRetryDelay    = time.Minute
)

var workflowOperationTypes = []string{
	model.WorkflowOperationRunDispatch,
	model.WorkflowOperationRunResume,
	model.WorkflowOperationRunWake,
}

type WorkflowRuntimeCaller = ExecutionCaller

type WorkflowAsyncOperationConsumer struct {
	operations    repository.AsyncOperationRepository
	runs          repository.ReliableWorkflowRepository
	runtime       WorkflowRuntimeCaller
	resources     *workflowResourceResolver
	owner         string
	workers       chan struct{}
	renewInterval time.Duration

	lifecycleMu sync.Mutex
	cancel      context.CancelFunc
	wg          sync.WaitGroup
}

func NewWorkflowAsyncOperationConsumer(db *gorm.DB, runtime WorkflowRuntimeCaller) *WorkflowAsyncOperationConsumer {
	return &WorkflowAsyncOperationConsumer{
		operations:    repository.NewAsyncOperationRepository(db),
		runs:          repository.NewReliableWorkflowRepository(db),
		runtime:       runtime,
		resources:     newWorkflowResourceResolver(db),
		owner:         fmt.Sprintf("workflow-operation-%d", time.Now().UnixNano()),
		workers:       make(chan struct{}, workflowOperationConcurrency),
		renewInterval: workflowOperationRenewInterval,
	}
}

func (c *WorkflowAsyncOperationConsumer) Start(ctx context.Context) {
	c.lifecycleMu.Lock()
	if c.cancel != nil {
		c.lifecycleMu.Unlock()
		return
	}
	rootCtx, cancel := context.WithCancel(ctx)
	c.cancel = cancel
	c.lifecycleMu.Unlock()

	for range workflowOperationConcurrency {
		c.wg.Add(1)
		go func() {
			defer c.wg.Done()
			ticker := time.NewTicker(workflowOperationPollInterval)
			defer ticker.Stop()
			for {
				if !c.ProcessNext(rootCtx) {
					select {
					case <-rootCtx.Done():
						return
					case <-ticker.C:
					}
				}
			}
		}()
	}
}

func (c *WorkflowAsyncOperationConsumer) Stop() {
	c.lifecycleMu.Lock()
	cancel := c.cancel
	c.lifecycleMu.Unlock()
	if cancel != nil {
		cancel()
	}
	c.wg.Wait()
}

func (c *WorkflowAsyncOperationConsumer) ProcessNext(ctx context.Context) bool {
	now := time.Now()
	if _, err := c.runs.ReconcileExhaustedOperations(ctx, now, "lease expired after final workflow attempt"); err != nil && !errors.Is(err, context.Canceled) {
		zap.L().Warn("收敛耗尽的 Workflow 异步操作失败", zap.Error(err))
	}
	op, err := c.operations.ClaimDueByTypes(ctx, c.owner, workflowOperationTypes, now, now.Add(workflowOperationLeaseDuration))
	if err != nil {
		if !errors.Is(err, context.Canceled) {
			zap.L().Warn("领取 Workflow 异步操作失败", zap.Error(err))
		}
		return false
	}
	if op == nil {
		return false
	}
	select {
	case c.workers <- struct{}{}:
		defer func() { <-c.workers }()
	case <-ctx.Done():
		return true
	}
	c.process(ctx, op)
	return true
}

func (c *WorkflowAsyncOperationConsumer) process(ctx context.Context, op *model.AsyncOperation) {
	workCtx, cancel := context.WithCancel(ctx)
	defer cancel()
	lostOwnership := make(chan struct{})
	stopHeartbeat := make(chan struct{})
	heartbeatDone := make(chan struct{})
	go func() {
		defer close(heartbeatDone)
		c.heartbeat(workCtx, cancel, op, stopHeartbeat, lostOwnership)
	}()

	lease := repository.WorkflowOperationLease{
		OperationID: op.ID,
		Owner:       c.owner,
		FenceToken:  op.FenceToken,
		Generation:  workflowOperationGeneration(op),
	}
	run, err := c.runs.StartClaimedOperation(workCtx, lease)
	if err != nil {
		close(stopHeartbeat)
		<-heartbeatDone
		if !ownershipLost(lostOwnership) {
			c.handleOperationStartError(ctx, op, err)
		}
		return
	}

	var steps []model.WorkflowRunStep
	if run.Checkpoint != "" && run.Checkpoint != "{}" {
		steps, err = c.runs.ListRunSteps(workCtx, run.ID, run.UserID)
		if err != nil {
			close(stopHeartbeat)
			<-heartbeatDone
			if !ownershipLost(lostOwnership) {
				c.deferAfterSideEffectLookupError(ctx, op, err)
			}
			return
		}
		for _, step := range steps {
			if step.Capability == "NON_IDEMPOTENT_WRITE" && step.SideEffectStatus == model.WorkflowStepSideEffectExecuting {
				_, err = c.runs.CommitSideEffectUnknown(workCtx, lease, step.NodeID, step.Attempt, step.ActionKey, run.Checkpoint, "SIDE_EFFECT_RESULT_UNKNOWN", "非幂等写已开始执行，禁止自动重放")
				close(stopHeartbeat)
				<-heartbeatDone
				if err != nil && !ownershipLost(lostOwnership) {
					c.deferAfterSideEffectLookupError(ctx, op, err)
				}
				return
			}
		}
	}
	request := workflowRuntimeRequestFrom(run, op)
	request.LlmConfig, request.Resources, err = c.resources.resolve(workCtx, run.DefinitionSnapshot, request.Model, run.UserID, fmt.Sprint(run.ID))
	if err != nil {
		close(stopHeartbeat)
		<-heartbeatDone
		if ownershipLost(lostOwnership) {
			return
		}
		handled, lookupErr := c.handleExecutingWriteUncertainty(
			ctx, op, run, lease, run.Checkpoint,
			"RESOURCE_UNAVAILABLE", "工作流资源不可用或未授权，外部写结果未知", false,
		)
		if lookupErr != nil {
			c.deferAfterSideEffectLookupError(ctx, op, lookupErr)
			return
		}
		if !handled {
			c.commitRuntimeFailure(ctx, lease, "RESOURCE_UNAVAILABLE", "工作流资源不可用或未授权")
		}
		return
	}

	proceed, err := c.prepareRuntimeSideEffect(workCtx, run, lease, steps)
	if err != nil {
		close(stopHeartbeat)
		<-heartbeatDone
		if !ownershipLost(lostOwnership) {
			c.handleSideEffectPreparationError(ctx, op, run, lease, err)
		}
		return
	}
	if !proceed {
		close(stopHeartbeat)
		<-heartbeatDone
		return
	}

	raw, runtimeErr := c.runtime.PostForDataOnce(workCtx, "/workflow/run", request)
	close(stopHeartbeat)
	<-heartbeatDone
	if ownershipLost(lostOwnership) || errors.Is(workCtx.Err(), context.Canceled) {
		zap.L().Warn("Workflow 异步操作 lease 已失效，丢弃 Runtime 结果", zap.Int64("operationId", op.ID))
		return
	}
	if runtimeErr != nil {
		c.handleRuntimeError(ctx, op, run, lease, runtimeErr)
		return
	}
	commit, err := workflowRuntimeCommitFrom(raw, lease)
	if err != nil {
		handled, lookupErr := c.handleExecutingWriteUncertainty(ctx, op, run, lease, run.Checkpoint, "INVALID_RUNTIME_RESPONSE", err.Error(), true)
		if lookupErr != nil {
			c.deferAfterSideEffectLookupError(ctx, op, lookupErr)
			return
		}
		if !handled {
			c.commitRuntimeFailure(ctx, lease, "INVALID_RUNTIME_RESPONSE", err.Error())
		}
		return
	}
	if commit.RuntimeStatus != model.WorkflowRunStatusFailed && commit.RuntimeStatus != model.WorkflowRunStatusUnknown {
		handled, lookupErr := c.handleUnconfirmedExecutingWrite(ctx, op, run, lease, commit)
		if lookupErr != nil {
			c.deferAfterSideEffectLookupError(ctx, op, lookupErr)
			return
		}
		if handled {
			return
		}
	}
	if commit.RuntimeStatus == model.WorkflowRunStatusFailed || commit.RuntimeStatus == model.WorkflowRunStatusUnknown {
		errorCode := "RUNTIME_WRITE_RESULT_UNKNOWN"
		if commit.RuntimeStatus == model.WorkflowRunStatusUnknown && commit.ErrorCode != "" {
			errorCode = commit.ErrorCode
		}
		handled, lookupErr := c.handleExecutingWriteUncertainty(
			ctx, op, run, lease, commit.Checkpoint, errorCode, commit.ErrorMsg,
			commit.RuntimeStatus == model.WorkflowRunStatusFailed,
		)
		if lookupErr != nil {
			c.deferAfterSideEffectLookupError(ctx, op, lookupErr)
			return
		}
		if handled {
			return
		}
	}
	if c.handleRecoverableIdempotentCheckpoint(ctx, op, commit) {
		return
	}
	if _, err := c.runs.CommitRuntimeResult(ctx, commit); err != nil {
		zap.L().Warn("提交 Workflow Runtime 结果失败", zap.Int64("operationId", op.ID), zap.Error(err))
	}
}

func (c *WorkflowAsyncOperationConsumer) heartbeat(ctx context.Context, cancel context.CancelFunc, op *model.AsyncOperation, stop <-chan struct{}, lost chan<- struct{}) {
	ticker := time.NewTicker(c.renewInterval)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-stop:
			return
		case <-ticker.C:
			if err := c.operations.RenewLease(ctx, op.ID, c.owner, op.FenceToken, time.Now().Add(workflowOperationLeaseDuration)); err != nil {
				close(lost)
				cancel()
				return
			}
		}
	}
}

func ownershipLost(lost <-chan struct{}) bool {
	select {
	case <-lost:
		return true
	default:
		return false
	}
}

func workflowOperationGeneration(op *model.AsyncOperation) int64 {
	var payload struct {
		Generation int64 `json:"generation"`
	}
	if json.Unmarshal([]byte(op.Payload), &payload) != nil {
		return 0
	}
	return payload.Generation
}

type workflowRuntimeRequest struct {
	WorkflowID         string            `json:"workflow_id"`
	RunID              string            `json:"run_id"`
	OperationID        string            `json:"operation_id"`
	Generation         int64             `json:"generation"`
	FencingToken       int64             `json:"fencing_token"`
	DefinitionHash     string            `json:"definition_hash"`
	DefinitionSnapshot string            `json:"definition_snapshot"`
	Definition         json.RawMessage   `json:"definition"`
	Inputs             json.RawMessage   `json:"inputs"`
	Checkpoint         json.RawMessage   `json:"checkpoint"`
	LlmConfig          map[string]string `json:"llm_config,omitempty"`
	Resources          map[string]any    `json:"resources"`
	Model              string            `json:"model,omitempty"`
	MemoryContext      []MemoryReference `json:"memory_context,omitempty"`
}

func workflowRuntimeRequestFrom(run *model.WorkflowRun, op *model.AsyncOperation) workflowRuntimeRequest {
	// JSONB normalizes whitespace and object key ordering on storage.
	// Restore the same canonical bytes used at creation without replacing the
	// persisted hash, so a changed definition still fails Runtime validation.
	snapshot := run.DefinitionSnapshot
	if canonical, _, err := canonicalWorkflowDefinition(snapshot); err == nil {
		snapshot = canonical
	}
	checkpoint := json.RawMessage(run.Checkpoint)
	if len(checkpoint) == 0 {
		checkpoint = json.RawMessage(`{}`)
	}
	inputs := json.RawMessage(run.Input)
	var persisted persistedWorkflowRunInput
	if err := json.Unmarshal([]byte(run.Input), &persisted); err == nil && persisted.Inputs != nil {
		if encoded, marshalErr := json.Marshal(persisted.Inputs); marshalErr == nil {
			inputs = encoded
		}
	}
	return workflowRuntimeRequest{
		WorkflowID:         fmt.Sprint(run.WorkflowID),
		RunID:              fmt.Sprint(run.ID),
		OperationID:        fmt.Sprint(op.ID),
		Generation:         run.Generation,
		FencingToken:       op.FenceToken,
		DefinitionHash:     run.DefinitionHash,
		DefinitionSnapshot: snapshot,
		Definition:         json.RawMessage(snapshot),
		Inputs:             inputs,
		Checkpoint:         checkpoint,
		Model:              persisted.Model,
		MemoryContext:      persisted.MemoryContext,
	}
}

type workflowRuntimeResponse struct {
	Status     string                   `json:"status"`
	Checkpoint json.RawMessage          `json:"checkpoint"`
	Steps      []workflowRuntimeStep    `json:"steps"`
	Output     json.RawMessage          `json:"output"`
	Error      *workflowRuntimeError    `json:"error"`
	WakeAt     *time.Time               `json:"wake_at"`
	Approval   *workflowRuntimeApproval `json:"approval"`
}

type workflowRuntimeStep struct {
	NodeID           string          `json:"node_id"`
	NodeType         string          `json:"node_type"`
	Attempt          int             `json:"attempt"`
	InputHash        string          `json:"input_hash"`
	Output           json.RawMessage `json:"output"`
	ActionKey        string          `json:"action_key"`
	Capability       string          `json:"capability"`
	SideEffectStatus string          `json:"side_effect_status"`
	Status           string          `json:"status"`
	Error            string          `json:"error"`
}

type workflowRuntimeError struct {
	Code       string `json:"code"`
	Message    string `json:"message"`
	Retryable  bool   `json:"retryable"`
	SideEffect string `json:"side_effect"`
	NodeID     string `json:"node_id"`
}

type workflowRuntimeApproval struct {
	NodeID     string `json:"node_id"`
	ApproverID int64  `json:"approver_id"`
}

func workflowRuntimeCommitFrom(raw json.RawMessage, lease repository.WorkflowOperationLease) (repository.WorkflowRuntimeCommit, error) {
	var response workflowRuntimeResponse
	if err := json.Unmarshal(raw, &response); err != nil {
		return repository.WorkflowRuntimeCommit{}, fmt.Errorf("解析 Workflow Runtime 响应失败: %w", err)
	}
	if response.Status == "" {
		return repository.WorkflowRuntimeCommit{}, errors.New("Workflow Runtime 响应缺少 status")
	}
	allowedStatus := map[string]bool{
		"CHECKPOINTED":                          true,
		model.WorkflowRunStatusWaiting:          true,
		model.WorkflowRunStatusApprovalRequired: true,
		model.WorkflowRunStatusSucceeded:        true,
		model.WorkflowRunStatusFailed:           true,
		model.WorkflowRunStatusUnknown:          true,
	}
	if !allowedStatus[response.Status] {
		return repository.WorkflowRuntimeCommit{}, fmt.Errorf("Workflow Runtime 返回未知状态 %q", response.Status)
	}
	if response.Status == model.WorkflowRunStatusWaiting && response.WakeAt == nil {
		return repository.WorkflowRuntimeCommit{}, errors.New("WAITING 响应缺少 wake_at")
	}
	if response.Status == model.WorkflowRunStatusApprovalRequired && (response.Approval == nil || response.Approval.NodeID == "" || response.Approval.ApproverID <= 0) {
		return repository.WorkflowRuntimeCommit{}, errors.New("APPROVAL_REQUIRED 响应缺少合法 approval")
	}
	allowedCapabilities := map[string]bool{"PURE": true, "READ_ONLY": true, "IDEMPOTENT_WRITE": true, "NON_IDEMPOTENT_WRITE": true}
	allowedSideEffects := map[string]bool{
		model.WorkflowStepSideEffectNone: true, model.WorkflowStepSideEffectIntentRecorded: true,
		model.WorkflowStepSideEffectExecuting: true, model.WorkflowStepSideEffectSucceeded: true,
		model.WorkflowStepSideEffectFailed: true, model.WorkflowStepSideEffectUnknown: true,
	}
	for _, step := range response.Steps {
		if step.NodeID == "" || step.NodeType == "" || !allowedCapabilities[step.Capability] || !allowedSideEffects[step.SideEffectStatus] {
			return repository.WorkflowRuntimeCommit{}, fmt.Errorf("Workflow Runtime step 契约无效: node_id=%q", step.NodeID)
		}
		if err := validateWorkflowRuntimeStep(response.Status, step); err != nil {
			return repository.WorkflowRuntimeCommit{}, err
		}
	}
	checkpoint := string(response.Checkpoint)
	if checkpoint == "" || checkpoint == "null" {
		checkpoint = `{}`
	}
	output := string(response.Output)
	if output == "" {
		output = "null"
	}
	commit := repository.WorkflowRuntimeCommit{
		Lease: lease, RuntimeStatus: response.Status, Checkpoint: checkpoint, Output: output, WakeAt: response.WakeAt,
	}
	var checkpointValue struct {
		NextNodeID string `json:"next_node_id"`
	}
	_ = json.Unmarshal(response.Checkpoint, &checkpointValue)
	commit.CurrentNodeID = checkpointValue.NextNodeID
	for _, step := range response.Steps {
		attempt := step.Attempt
		if attempt <= 0 {
			attempt = 1
		}
		stepOutput := string(step.Output)
		if stepOutput == "" {
			stepOutput = "null"
		}
		commit.Steps = append(commit.Steps, repository.WorkflowStepCommit{
			NodeID: step.NodeID, NodeType: step.NodeType, Attempt: attempt, Input: `{}`, InputHash: step.InputHash,
			Output: stepOutput, ActionKey: step.ActionKey, Capability: step.Capability,
			SideEffectStatus: step.SideEffectStatus, Status: step.Status, ErrorMsg: step.Error,
		})
	}
	if response.Error != nil {
		commit.ErrorCode = response.Error.Code
		commit.ErrorMsg = response.Error.Message
		if response.Error.NodeID != "" {
			commit.CurrentNodeID = response.Error.NodeID
		}
	}
	if response.Approval != nil {
		commit.CurrentNodeID = response.Approval.NodeID
		commit.Approval = &repository.WorkflowApprovalCommit{NodeID: response.Approval.NodeID, ApproverID: response.Approval.ApproverID}
	}
	return commit, nil
}

func validateWorkflowRuntimeStep(runtimeStatus string, step workflowRuntimeStep) error {
	isWrite := step.Capability == "IDEMPOTENT_WRITE" || step.Capability == "NON_IDEMPOTENT_WRITE"
	if isWrite && step.ActionKey == "" {
		return fmt.Errorf("Workflow Runtime 写 step 缺少 action_key: node_id=%q", step.NodeID)
	}
	switch step.SideEffectStatus {
	case model.WorkflowStepSideEffectNone:
		if isWrite {
			return fmt.Errorf("Workflow Runtime 写 step 缺少副作用状态: node_id=%q", step.NodeID)
		}
	case model.WorkflowStepSideEffectIntentRecorded:
		if !isWrite || runtimeStatus != "CHECKPOINTED" || step.Status != model.WorkflowRunStatusPending {
			return fmt.Errorf("Workflow Runtime intent step 状态矛盾: node_id=%q", step.NodeID)
		}
	case model.WorkflowStepSideEffectExecuting:
		if step.Capability != "IDEMPOTENT_WRITE" || runtimeStatus != "CHECKPOINTED" || step.Status != model.WorkflowRunStatusPending {
			return fmt.Errorf("Workflow Runtime executing step 状态矛盾: node_id=%q", step.NodeID)
		}
	case model.WorkflowStepSideEffectSucceeded:
		if !isWrite || step.Status != model.WorkflowRunStatusSucceeded {
			return fmt.Errorf("Workflow Runtime succeeded step 状态矛盾: node_id=%q", step.NodeID)
		}
	case model.WorkflowStepSideEffectFailed:
		if !isWrite || runtimeStatus != model.WorkflowRunStatusFailed || step.Status != model.WorkflowRunStatusFailed {
			return fmt.Errorf("Workflow Runtime failed step 状态矛盾: node_id=%q", step.NodeID)
		}
	case model.WorkflowStepSideEffectUnknown:
		if !isWrite || runtimeStatus != model.WorkflowRunStatusUnknown || step.Status != model.WorkflowRunStatusUnknown {
			return fmt.Errorf("Workflow Runtime unknown step 状态矛盾: node_id=%q", step.NodeID)
		}
	}
	if runtimeStatus == model.WorkflowRunStatusSucceeded && isWrite &&
		(step.Status != model.WorkflowRunStatusSucceeded || step.SideEffectStatus != model.WorkflowStepSideEffectSucceeded) {
		return fmt.Errorf("Workflow Runtime 成功响应包含未完成写 step: node_id=%q", step.NodeID)
	}
	return nil
}

func (c *WorkflowAsyncOperationConsumer) prepareRuntimeSideEffect(ctx context.Context, run *model.WorkflowRun, lease repository.WorkflowOperationLease, steps []model.WorkflowRunStep) (bool, error) {
	var checkpoint struct {
		NextNodeID      string   `json:"next_node_id"`
		PreparedActions []string `json:"prepared_actions"`
	}
	if run.Checkpoint == "" {
		return true, nil
	}
	if err := json.Unmarshal([]byte(run.Checkpoint), &checkpoint); err != nil {
		return false, fmt.Errorf("解析工作流 checkpoint 失败: %w", err)
	}
	if checkpoint.NextNodeID == "" || len(checkpoint.PreparedActions) == 0 {
		return true, nil
	}
	for _, step := range steps {
		if step.NodeID != checkpoint.NextNodeID || !containsString(checkpoint.PreparedActions, step.ActionKey) {
			continue
		}
		if err := c.runs.MarkSideEffectExecuting(ctx, lease, step.NodeID, step.Attempt, step.ActionKey); err != nil {
			return false, err
		}
		return true, nil
	}
	return false, common.ErrConflict("checkpoint 引用的副作用 intent 不存在")
}

func (c *WorkflowAsyncOperationConsumer) handleSideEffectPreparationError(
	ctx context.Context,
	op *model.AsyncOperation,
	run *model.WorkflowRun,
	lease repository.WorkflowOperationLease,
	cause error,
) {
	if isDeterministicWorkflowStartError(cause) {
		handled, lookupErr := c.handleExecutingWriteUncertainty(
			ctx, op, run, lease, run.Checkpoint,
			"INVALID_SIDE_EFFECT_INTENT", cause.Error(), false,
		)
		if lookupErr != nil {
			c.deferAfterSideEffectLookupError(ctx, op, lookupErr)
			return
		}
		if !handled {
			c.commitRuntimeFailure(ctx, lease, "INVALID_SIDE_EFFECT_INTENT", cause.Error())
		}
		return
	}
	c.deferAfterSideEffectLookupError(ctx, op, cause)
}

func containsString(values []string, target string) bool {
	for _, value := range values {
		if value == target {
			return true
		}
	}
	return false
}

func isUncertainWorkflowRuntimeError(err error) bool {
	var apiErr *fastapiClient.Error
	if !errors.As(err, &apiErr) {
		return false
	}
	if apiErr.Err != nil {
		return true
	}
	switch apiErr.StatusCode {
	case 502, 503, 504:
		return true
	default:
		return false
	}
}

func (c *WorkflowAsyncOperationConsumer) handleRecoverableIdempotentCheckpoint(ctx context.Context, op *model.AsyncOperation, commit repository.WorkflowRuntimeCommit) bool {
	if commit.RuntimeStatus != "CHECKPOINTED" {
		return false
	}
	for _, step := range commit.Steps {
		if step.Capability != "IDEMPOTENT_WRITE" || step.SideEffectStatus != model.WorkflowStepSideEffectExecuting || step.Status != model.WorkflowRunStatusPending {
			continue
		}
		if op.Attempts < op.MaxAttempts {
			if err := c.operations.Reschedule(ctx, op.ID, c.owner, op.FenceToken, time.Now().Add(workflowOperationRetryDelay), step.ErrorMsg); err != nil {
				zap.L().Warn("重调度 Workflow 幂等写恢复失败", zap.Int64("operationId", op.ID), zap.Error(err))
			}
			return true
		}
		if _, err := c.runs.CommitSideEffectUnknown(
			ctx, commit.Lease, step.NodeID, step.Attempt, step.ActionKey, commit.Checkpoint,
			"IDEMPOTENT_WRITE_RETRY_EXHAUSTED", step.ErrorMsg,
		); err != nil {
			zap.L().Warn("标记 Workflow 幂等写恢复耗尽失败", zap.Int64("operationId", op.ID), zap.Error(err))
		}
		return true
	}
	return false
}

func (c *WorkflowAsyncOperationConsumer) handleUnconfirmedExecutingWrite(
	ctx context.Context,
	op *model.AsyncOperation,
	run *model.WorkflowRun,
	lease repository.WorkflowOperationLease,
	commit repository.WorkflowRuntimeCommit,
) (bool, error) {
	steps, err := c.runs.ListRunSteps(ctx, run.ID, run.UserID)
	if err != nil {
		return false, err
	}
	for _, stored := range steps {
		if stored.SideEffectStatus != model.WorkflowStepSideEffectExecuting ||
			(stored.Capability != "IDEMPOTENT_WRITE" && stored.Capability != "NON_IDEMPOTENT_WRITE") {
			continue
		}
		confirmed := false
		for _, returned := range commit.Steps {
			if returned.NodeID != stored.NodeID || returned.Attempt != stored.Attempt || returned.ActionKey != stored.ActionKey {
				continue
			}
			confirmed = returned.Status == model.WorkflowRunStatusSucceeded &&
				returned.SideEffectStatus == model.WorkflowStepSideEffectSucceeded
			if commit.RuntimeStatus == "CHECKPOINTED" && stored.Capability == "IDEMPOTENT_WRITE" {
				confirmed = confirmed || (returned.Status == model.WorkflowRunStatusPending &&
					returned.SideEffectStatus == model.WorkflowStepSideEffectExecuting)
			}
			break
		}
		if confirmed {
			continue
		}
		message := "Workflow Runtime 响应未确认已执行写 step"
		if stored.Capability == "IDEMPOTENT_WRITE" && op.Attempts < op.MaxAttempts {
			if err := c.operations.Reschedule(ctx, op.ID, c.owner, op.FenceToken, time.Now().Add(workflowOperationRetryDelay), message); err != nil {
				return true, err
			}
			return true, nil
		}
		_, err := c.runs.CommitSideEffectUnknown(
			ctx, lease, stored.NodeID, stored.Attempt, stored.ActionKey, run.Checkpoint,
			"INVALID_RUNTIME_RESPONSE", message,
		)
		return true, err
	}
	return false, nil
}

func (c *WorkflowAsyncOperationConsumer) handleExecutingWriteUncertainty(
	ctx context.Context,
	op *model.AsyncOperation,
	run *model.WorkflowRun,
	lease repository.WorkflowOperationLease,
	checkpoint, errorCode, errorMsg string,
	retryIdempotent bool,
) (bool, error) {
	steps, err := c.runs.ListRunSteps(ctx, run.ID, run.UserID)
	if err != nil {
		return false, err
	}
	for _, step := range steps {
		if step.SideEffectStatus != model.WorkflowStepSideEffectExecuting ||
			(step.Capability != "IDEMPOTENT_WRITE" && step.Capability != "NON_IDEMPOTENT_WRITE") {
			continue
		}
		if step.Capability == "IDEMPOTENT_WRITE" && retryIdempotent && op.Attempts < op.MaxAttempts {
			if err := c.operations.Reschedule(ctx, op.ID, c.owner, op.FenceToken, time.Now().Add(workflowOperationRetryDelay), errorMsg); err != nil {
				return true, err
			}
			return true, nil
		}
		_, err := c.runs.CommitSideEffectUnknown(
			ctx, lease, step.NodeID, step.Attempt, step.ActionKey, checkpoint,
			errorCode, errorMsg,
		)
		return true, err
	}
	return false, nil
}

func (c *WorkflowAsyncOperationConsumer) deferAfterSideEffectLookupError(ctx context.Context, op *model.AsyncOperation, cause error) {
	if op.Attempts < op.MaxAttempts {
		if err := c.operations.Reschedule(ctx, op.ID, c.owner, op.FenceToken, time.Now().Add(workflowOperationRetryDelay), cause.Error()); err != nil {
			zap.L().Warn("副作用查询失败后重调度 Workflow 操作失败", zap.Int64("operationId", op.ID), zap.Error(err))
		}
		return
	}
	zap.L().Warn("Workflow 副作用查询失败且操作已耗尽，等待 lease 收敛", zap.Int64("operationId", op.ID), zap.Error(cause))
}

func (c *WorkflowAsyncOperationConsumer) handleRuntimeError(ctx context.Context, op *model.AsyncOperation, run *model.WorkflowRun, lease repository.WorkflowOperationLease, runtimeErr error) {
	handled, lookupErr := c.handleExecutingWriteUncertainty(
		ctx, op, run, lease, run.Checkpoint,
		"RUNTIME_TRANSPORT_UNKNOWN", runtimeErr.Error(), true,
	)
	if lookupErr != nil {
		c.deferAfterSideEffectLookupError(ctx, op, lookupErr)
		return
	}
	if handled {
		return
	}
	if !isUncertainWorkflowRuntimeError(runtimeErr) {
		c.commitRuntimeFailure(ctx, lease, "RUNTIME_REJECTED", runtimeErr.Error())
		return
	}
	if op.Attempts < op.MaxAttempts {
		if err := c.operations.Reschedule(ctx, op.ID, c.owner, op.FenceToken, time.Now().Add(workflowOperationRetryDelay), runtimeErr.Error()); err != nil {
			zap.L().Warn("重调度 Workflow 异步操作失败", zap.Int64("operationId", op.ID), zap.Error(err))
		}
		return
	}
	c.commitRuntimeFailure(ctx, lease, "RUNTIME_TRANSPORT_ERROR", runtimeErr.Error())
}

func (c *WorkflowAsyncOperationConsumer) commitRuntimeFailure(ctx context.Context, lease repository.WorkflowOperationLease, code, message string) {
	if _, err := c.runs.CommitRuntimeResult(ctx, repository.WorkflowRuntimeCommit{
		Lease: lease, RuntimeStatus: model.WorkflowRunStatusFailed, Checkpoint: `{}`, ErrorCode: code, ErrorMsg: message,
	}); err != nil {
		zap.L().Warn("标记 Workflow Runtime 失败", zap.Int64("operationId", lease.OperationID), zap.Error(err))
	}
}

func isDeterministicWorkflowStartError(err error) bool {
	var bizErr *common.BusinessError
	if errors.As(err, &bizErr) {
		return true
	}
	var syntaxErr *json.SyntaxError
	return errors.As(err, &syntaxErr)
}

func (c *WorkflowAsyncOperationConsumer) handleOperationStartError(ctx context.Context, op *model.AsyncOperation, cause error) {
	if isDeterministicWorkflowStartError(cause) {
		c.finishInvalidOperation(ctx, op, cause)
		return
	}
	if op.Attempts < op.MaxAttempts {
		if err := c.operations.Reschedule(ctx, op.ID, c.owner, op.FenceToken, time.Now().Add(workflowOperationRetryDelay), cause.Error()); err != nil {
			zap.L().Warn("重调度 Workflow 启动失败操作失败", zap.Int64("operationId", op.ID), zap.Error(err))
		}
		return
	}
	zap.L().Warn("Workflow 启动失败操作已耗尽，等待 lease 收敛", zap.Int64("operationId", op.ID), zap.Error(cause))
}

func (c *WorkflowAsyncOperationConsumer) finishInvalidOperation(ctx context.Context, op *model.AsyncOperation, cause error) {
	if err := c.operations.Finish(ctx, op.ID, c.owner, op.FenceToken, model.AsyncOperationStatusFailed, "", cause.Error()); err != nil {
		zap.L().Warn("终止无效 Workflow 异步操作失败", zap.Int64("operationId", op.ID), zap.Error(err))
	}
}
