package repository

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"time"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"

	"github.com/aiworkspace/backend/internal/common"
	"github.com/aiworkspace/backend/internal/model"
)

const workflowTransactionAttempts = 3

type CreateWorkflowRunRequest struct {
	WorkflowID         int64
	UserID             int64
	IdempotencyKey     string
	RequestHash        string
	DefinitionHash     string
	DefinitionSnapshot string
	Input              string
}

type workflowOperationPayload struct {
	RunID          int64  `json:"run_id"`
	Generation     int64  `json:"generation"`
	CheckpointHash string `json:"checkpoint_hash,omitempty"`
}

func workflowCheckpointHash(checkpoint string) string {
	normalized := workflowJSONDefault(checkpoint, "{}")
	sum := sha256.Sum256([]byte(normalized))
	return hex.EncodeToString(sum[:])
}

type WorkflowEventPage struct {
	Records   []model.WorkflowRunEvent
	Cursor    int64
	RunStatus string
}

type WorkflowOperationLease struct {
	OperationID int64
	Owner       string
	FenceToken  int64
	Generation  int64
}

type WorkflowStepCommit struct {
	NodeID           string
	NodeType         string
	Attempt          int
	Input            string
	InputHash        string
	Output           string
	ActionKey        string
	Capability       string
	SideEffectStatus string
	Status           string
	ErrorMsg         string
}

type WorkflowApprovalCommit struct {
	NodeID     string
	ApproverID int64
}

type WorkflowRuntimeCommit struct {
	Lease         WorkflowOperationLease
	RuntimeStatus string
	Checkpoint    string
	CurrentNodeID string
	Output        string
	ErrorCode     string
	ErrorMsg      string
	WakeAt        *time.Time
	Steps         []WorkflowStepCommit
	Approval      *WorkflowApprovalCommit
}

type ReliableWorkflowRepository interface {
	CreateOrGetRun(ctx context.Context, req CreateWorkflowRunRequest) (*model.WorkflowRun, bool, error)
	FindRunOwned(ctx context.Context, runID, userID int64) (*model.WorkflowRun, error)
	ListRunSteps(ctx context.Context, runID, userID int64) ([]model.WorkflowRunStep, error)
	ListEventsAfter(ctx context.Context, runID, userID, cursor int64, limit int) (*WorkflowEventPage, error)
	StartClaimedOperation(ctx context.Context, lease WorkflowOperationLease) (*model.WorkflowRun, error)
	MarkSideEffectExecuting(ctx context.Context, lease WorkflowOperationLease, nodeID string, attempt int, actionKey string) error
	CommitSideEffectUnknown(ctx context.Context, lease WorkflowOperationLease, nodeID string, attempt int, actionKey, checkpoint, errorCode, errorMsg string) (*model.WorkflowRun, error)
	ReconcileExhaustedOperations(ctx context.Context, now time.Time, lastError string) (int64, error)
	CommitRuntimeResult(ctx context.Context, commit WorkflowRuntimeCommit) (*model.WorkflowRun, error)
	CancelRun(ctx context.Context, runID, userID int64) (*model.WorkflowRun, error)
	DecideApproval(ctx context.Context, approvalID, approverID int64, approved bool, comment string) (*model.WorkflowRun, error)
}

type gormWorkflowReliableRunRepository struct {
	db *gorm.DB
}

func NewReliableWorkflowRepository(db *gorm.DB) *gormWorkflowReliableRunRepository {
	return &gormWorkflowReliableRunRepository{db: db}
}

func (r *gormWorkflowReliableRunRepository) CreateOrGetRun(ctx context.Context, req CreateWorkflowRunRequest) (*model.WorkflowRun, bool, error) {
	var run *model.WorkflowRun
	var created bool
	var err error
	for range workflowTransactionAttempts {
		run = nil
		created = false
		err = r.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
			workflow, err := findWorkflowOwnedForUpdate(tx, req.WorkflowID, req.UserID)
			if err != nil {
				return err
			}

			existing, err := findWorkflowRunByIdempotency(tx, req)
			if err == nil {
				if existing.RequestHash != req.RequestHash {
					return common.ErrConflict("幂等键对应的工作流运行请求不一致")
				}
				run = existing
				return nil
			}
			if !errors.Is(err, gorm.ErrRecordNotFound) {
				return err
			}
			if workflow.Enabled != 1 {
				return common.NewBizError(common.CodeBadRequest, "工作流未启用")
			}

			candidate := &model.WorkflowRun{
				WorkflowID:         req.WorkflowID,
				UserID:             req.UserID,
				IdempotencyKey:     req.IdempotencyKey,
				RequestHash:        req.RequestHash,
				DefinitionHash:     req.DefinitionHash,
				DefinitionSnapshot: req.DefinitionSnapshot,
				Generation:         1,
				Status:             model.WorkflowRunStatusPending,
				Input:              req.Input,
			}
			initializeWorkflowRunJSON(candidate)
			if err := tx.Create(candidate).Error; err != nil {
				return err
			}

			payload, err := json.Marshal(map[string]any{"run_id": candidate.ID, "generation": candidate.Generation})
			if err != nil {
				return err
			}
			operation := &model.AsyncOperation{
				AggregateType:  model.AsyncAggregateWorkflowRun,
				AggregateID:    candidate.ID,
				OperationType:  model.WorkflowOperationRunDispatch,
				IdempotencyKey: fmt.Sprintf("workflow-run:%d:g%d", candidate.ID, candidate.Generation),
				Payload:        string(payload),
				Status:         model.AsyncOperationStatusPending,
				MaxAttempts:    3,
				NextRunAt:      time.Now(),
			}
			if _, err := CreateOrGetAsyncOperation(ctx, tx, operation); err != nil {
				return err
			}
			if _, err := appendWorkflowRunEvent(tx, candidate.ID, "RUN_CREATED", map[string]any{
				"generation": candidate.Generation,
				"status":     candidate.Status,
			}); err != nil {
				return err
			}
			run = candidate
			created = true
			return nil
		})
		if err == nil {
			return run, created, nil
		}
		if !isUniqueConstraintError(err) {
			return nil, false, err
		}
	}
	return nil, false, err
}

func (r *gormWorkflowReliableRunRepository) StartClaimedOperation(ctx context.Context, lease WorkflowOperationLease) (*model.WorkflowRun, error) {
	var run *model.WorkflowRun
	err := r.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		operation, err := lockWorkflowOperation(tx, lease)
		if err != nil {
			return err
		}
		lockedRun, err := lockWorkflowRunByOperation(tx, operation, lease.Generation)
		if err != nil {
			return err
		}
		if err := validateWorkflowOperationStart(operation.OperationType, lockedRun.Status); err != nil {
			return err
		}
		if lockedRun.Status == model.WorkflowRunStatusRunning {
			run = lockedRun
			return nil
		}
		if lockedRun.Status == model.WorkflowRunStatusPending {
			lockedRun.Status = model.WorkflowRunStatusDispatching
			if err := tx.Model(&model.WorkflowRun{}).Where("id = ? AND generation = ?", lockedRun.ID, lease.Generation).
				Update("status", lockedRun.Status).Error; err != nil {
				return err
			}
			if _, err := appendWorkflowRunEvent(tx, lockedRun.ID, "RUN_DISPATCHING", map[string]any{"generation": lease.Generation}); err != nil {
				return err
			}
		} else if lockedRun.Status == model.WorkflowRunStatusWaiting {
			lockedRun.Status = model.WorkflowRunStatusDispatching
			result := tx.Model(&model.WorkflowRun{}).
				Where("id = ? AND generation = ? AND status = ? AND wake_at <= ?", lockedRun.ID, lease.Generation, model.WorkflowRunStatusWaiting, time.Now()).
				Update("status", lockedRun.Status)
			if result.Error != nil {
				return result.Error
			}
			if result.RowsAffected != 1 {
				return common.ErrConflict("工作流尚未到唤醒时间")
			}
			if _, err := appendWorkflowRunEvent(tx, lockedRun.ID, "RUN_DISPATCHING", map[string]any{"generation": lease.Generation}); err != nil {
				return err
			}
		} else if operation.OperationType == model.WorkflowOperationRunWake && lockedRun.WakeAt != nil && lockedRun.WakeAt.After(time.Now()) {
			return common.ErrConflict("工作流尚未到唤醒时间")
		} else if lockedRun.Status != model.WorkflowRunStatusDispatching {
			return common.ErrConflict("工作流运行状态不可开始")
		}
		now := time.Now()
		lockedRun.Status = model.WorkflowRunStatusRunning
		lockedRun.StartedAt = &now
		result := tx.Model(&model.WorkflowRun{}).
			Where("id = ? AND generation = ? AND status = ?", lockedRun.ID, lease.Generation, model.WorkflowRunStatusDispatching).
			Updates(map[string]any{"status": lockedRun.Status, "started_at": now})
		if result.Error != nil {
			return result.Error
		}
		if result.RowsAffected != 1 {
			return common.ErrConflict("工作流运行状态已变化")
		}
		if _, err := appendWorkflowRunEvent(tx, lockedRun.ID, "RUN_STARTED", map[string]any{"generation": lease.Generation}); err != nil {
			return err
		}
		run = lockedRun
		return nil
	})
	return run, err
}

func (r *gormWorkflowReliableRunRepository) MarkSideEffectExecuting(ctx context.Context, lease WorkflowOperationLease, nodeID string, attempt int, actionKey string) error {
	if nodeID == "" || attempt <= 0 || actionKey == "" {
		return common.ErrConflict("工作流副作用 intent 信息不完整")
	}
	return r.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		operation, err := lockWorkflowOperation(tx, lease)
		if err != nil {
			return err
		}
		run, err := lockWorkflowRunByOperation(tx, operation, lease.Generation)
		if err != nil {
			return err
		}
		if run.Status != model.WorkflowRunStatusRunning {
			return common.ErrConflict("工作流运行状态不可执行副作用")
		}
		result := tx.Model(&model.WorkflowRunStep{}).
			Where("run_id = ? AND node_id = ? AND attempt = ? AND action_key = ? AND capability IN ?", run.ID, nodeID, attempt, actionKey,
				[]string{"IDEMPOTENT_WRITE", "NON_IDEMPOTENT_WRITE"}).
			Where("side_effect_status = ? OR (side_effect_status = ? AND capability = ?)",
				model.WorkflowStepSideEffectIntentRecorded, model.WorkflowStepSideEffectExecuting, "IDEMPOTENT_WRITE").
			Updates(map[string]any{
				"operation_id":       operation.ID,
				"fencing_token":      operation.FenceToken,
				"side_effect_status": model.WorkflowStepSideEffectExecuting,
				"status":             model.WorkflowRunStatusRunning,
			})
		if result.Error != nil {
			return result.Error
		}
		if result.RowsAffected != 1 {
			return common.ErrConflict("工作流副作用 intent 不存在或已执行")
		}
		return nil
	})
}

func (r *gormWorkflowReliableRunRepository) CommitSideEffectUnknown(ctx context.Context, lease WorkflowOperationLease, nodeID string, attempt int, actionKey, checkpoint, errorCode, errorMsg string) (*model.WorkflowRun, error) {
	var committed *model.WorkflowRun
	err := r.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		operation, err := lockWorkflowOperation(tx, lease)
		if err != nil {
			return err
		}
		run, err := lockWorkflowRunByOperation(tx, operation, lease.Generation)
		if err != nil {
			return err
		}
		if run.Status != model.WorkflowRunStatusRunning {
			return common.ErrConflict("工作流运行状态不可提交未知副作用")
		}
		stepUpdate := tx.Model(&model.WorkflowRunStep{}).
			Where("run_id = ? AND node_id = ? AND attempt = ? AND action_key = ? AND capability IN ? AND side_effect_status = ?",
				run.ID, nodeID, attempt, actionKey, []string{"IDEMPOTENT_WRITE", "NON_IDEMPOTENT_WRITE"}, model.WorkflowStepSideEffectExecuting).
			Updates(map[string]any{
				"operation_id": operation.ID, "fencing_token": operation.FenceToken,
				"side_effect_status": model.WorkflowStepSideEffectUnknown,
				"status":             model.WorkflowRunStatusUnknown, "error_msg": errorMsg,
			})
		if stepUpdate.Error != nil {
			return stepUpdate.Error
		}
		if stepUpdate.RowsAffected != 1 {
			return common.ErrConflict("待收敛的写副作用不存在")
		}
		now := time.Now()
		runUpdate := tx.Model(&model.WorkflowRun{}).
			Where("id = ? AND generation = ? AND status = ?", run.ID, lease.Generation, model.WorkflowRunStatusRunning).
			Updates(map[string]any{
				"status": model.WorkflowRunStatusUnknown, "checkpoint": workflowJSONDefault(checkpoint, "{}"),
				"current_node_id": nodeID, "error_code": errorCode, "error_msg": errorMsg, "finished_at": now,
			})
		if runUpdate.Error != nil {
			return runUpdate.Error
		}
		if runUpdate.RowsAffected != 1 {
			return common.ErrConflict("工作流 generation 或状态已变化")
		}
		if _, err := appendWorkflowRunEvent(tx, run.ID, "RUN_UNKNOWN", map[string]any{
			"generation": run.Generation, "status": model.WorkflowRunStatusUnknown, "error_code": errorCode,
		}); err != nil {
			return err
		}
		if err := finishWorkflowOperation(tx, operation, model.WorkflowRunStatusUnknown); err != nil {
			return err
		}
		if err := tx.First(run, run.ID).Error; err != nil {
			return err
		}
		committed = run
		return nil
	})
	return committed, err
}

func workflowOperationAllowsRunStatus(operationType, status string) bool {
	switch operationType {
	case model.WorkflowOperationRunDispatch:
		return status == model.WorkflowRunStatusPending || status == model.WorkflowRunStatusDispatching || status == model.WorkflowRunStatusRunning
	case model.WorkflowOperationRunResume:
		return status == model.WorkflowRunStatusDispatching || status == model.WorkflowRunStatusRunning
	case model.WorkflowOperationRunWake:
		return status == model.WorkflowRunStatusWaiting || status == model.WorkflowRunStatusDispatching || status == model.WorkflowRunStatusRunning
	default:
		return false
	}
}

func workflowRunCanReconcileExhausted(operationType, status string) bool {
	return workflowOperationAllowsRunStatus(operationType, status)
}

func (r *gormWorkflowReliableRunRepository) ReconcileExhaustedOperations(ctx context.Context, now time.Time, lastError string) (int64, error) {
	var reconciled int64
	err := r.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var operations []model.AsyncOperation
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).
			Where("aggregate_type = ? AND operation_type IN ? AND status = ? AND attempts >= max_attempts AND lease_until <= ?",
				model.AsyncAggregateWorkflowRun, []string{model.WorkflowOperationRunDispatch, model.WorkflowOperationRunResume, model.WorkflowOperationRunWake},
				model.AsyncOperationStatusRunning, now).
			Find(&operations).Error; err != nil {
			return err
		}
		for index := range operations {
			operation := &operations[index]
			var payload workflowOperationPayload
			if err := json.Unmarshal([]byte(operation.Payload), &payload); err != nil {
				return err
			}
			var run model.WorkflowRun
			runErr := tx.Clauses(clause.Locking{Strength: "UPDATE"}).First(&run, operation.AggregateID).Error
			if runErr != nil && !errors.Is(runErr, gorm.ErrRecordNotFound) {
				return runErr
			}
			if runErr == nil && run.Generation == payload.Generation && workflowRunCanReconcileExhausted(operation.OperationType, run.Status) {
				var uncertainWrites int64
				uncertainWriteWhere := "run_id = ? AND operation_id = ? AND capability IN ? AND side_effect_status = ?"
				uncertainWriteArgs := []any{
					run.ID, operation.ID,
					[]string{"IDEMPOTENT_WRITE", "NON_IDEMPOTENT_WRITE"}, model.WorkflowStepSideEffectExecuting,
				}
				if err := tx.Model(&model.WorkflowRunStep{}).
					Where(uncertainWriteWhere, uncertainWriteArgs...).
					Count(&uncertainWrites).Error; err != nil {
					return err
				}
				runStatus := model.WorkflowRunStatusFailed
				errorCode := "OPERATION_LEASE_EXHAUSTED"
				if uncertainWrites > 0 {
					runStatus = model.WorkflowRunStatusUnknown
					errorCode = "SIDE_EFFECT_RESULT_UNKNOWN"
					stepResult := tx.Model(&model.WorkflowRunStep{}).
						Where(uncertainWriteWhere, uncertainWriteArgs...).
						Updates(map[string]any{
							"side_effect_status": model.WorkflowStepSideEffectUnknown,
							"status":             model.WorkflowRunStatusUnknown,
							"error_msg":          lastError,
						})
					if stepResult.Error != nil {
						return stepResult.Error
					}
					if stepResult.RowsAffected != uncertainWrites {
						return common.ErrConflict("工作流耗尽副作用状态已变化")
					}
				}
				result := tx.Model(&model.WorkflowRun{}).
					Where("id = ? AND generation = ? AND status = ?", run.ID, payload.Generation, run.Status).
					Updates(map[string]any{"status": runStatus, "error_code": errorCode, "error_msg": lastError, "finished_at": now})
				if result.Error != nil {
					return result.Error
				}
				if result.RowsAffected != 1 {
					return common.ErrConflict("工作流耗尽状态已变化")
				}
				if _, err := appendWorkflowRunEvent(tx, run.ID, "RUN_"+runStatus, map[string]any{
					"generation": run.Generation, "status": runStatus, "error_code": errorCode,
				}); err != nil {
					return err
				}
			}
			result := tx.Model(&model.AsyncOperation{}).
				Where("id = ? AND status = ? AND fence_token = ?", operation.ID, model.AsyncOperationStatusRunning, operation.FenceToken).
				Updates(map[string]any{
					"status": model.AsyncOperationStatusFailed, "last_error": lastError,
					"lease_owner": "", "lease_until": nil, "finished_at": now,
				})
			if result.Error != nil {
				return result.Error
			}
			if result.RowsAffected == 1 {
				reconciled++
			}
		}
		return nil
	})
	return reconciled, err
}

func (r *gormWorkflowReliableRunRepository) CommitRuntimeResult(ctx context.Context, commit WorkflowRuntimeCommit) (*model.WorkflowRun, error) {
	var run *model.WorkflowRun
	err := r.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		operation, err := lockWorkflowOperation(tx, commit.Lease)
		if err != nil {
			return err
		}
		lockedRun, err := lockWorkflowRunByOperation(tx, operation, commit.Lease.Generation)
		if err != nil {
			return err
		}
		if lockedRun.Status != model.WorkflowRunStatusRunning {
			return common.ErrConflict("工作流运行状态不可提交")
		}
		for _, step := range commit.Steps {
			if err := upsertWorkflowRunStep(tx, lockedRun.ID, operation, step); err != nil {
				return err
			}
		}

		values := map[string]any{
			"checkpoint":      workflowJSONDefault(commit.Checkpoint, "{}"),
			"current_node_id": commit.CurrentNodeID,
			"output":          workflowJSONDefault(commit.Output, "null"),
			"error_code":      commit.ErrorCode,
			"error_msg":       commit.ErrorMsg,
			"wake_at":         commit.WakeAt,
		}
		checkpointStr := workflowJSONDefault(commit.Checkpoint, "{}")
		if commit.RuntimeStatus == model.WorkflowRunStatusSucceeded || commit.RuntimeStatus == model.WorkflowRunStatusFailed {
			var pendingWrites int64
			if err := tx.Model(&model.WorkflowRunStep{}).
				Where("run_id = ? AND capability IN ? AND side_effect_status = ?",
					lockedRun.ID, []string{"IDEMPOTENT_WRITE", "NON_IDEMPOTENT_WRITE"}, model.WorkflowStepSideEffectExecuting).
				Count(&pendingWrites).Error; err != nil {
				return err
			}
			if pendingWrites > 0 {
				return common.ErrConflict("存在未确认的写副作用步骤")
			}
		}
		eventType := ""
		switch commit.RuntimeStatus {
		case "CHECKPOINTED":
			lockedRun.Generation++
			lockedRun.Status = model.WorkflowRunStatusDispatching
			values["generation"] = lockedRun.Generation
			values["status"] = lockedRun.Status
			if err := createWorkflowOperationWithCheckpoint(ctx, tx, lockedRun.ID, lockedRun.Generation, model.WorkflowOperationRunResume, "workflow-resume", time.Now(), checkpointStr); err != nil {
				return err
			}
			eventType = "RUN_CHECKPOINTED"
		case model.WorkflowRunStatusWaiting:
			if commit.WakeAt == nil {
				return common.ErrConflict("WAITING 状态必须包含 wake_at")
			}
			lockedRun.Generation++
			lockedRun.Status = model.WorkflowRunStatusWaiting
			values["generation"] = lockedRun.Generation
			values["status"] = lockedRun.Status
			if err := createWorkflowOperationWithCheckpoint(ctx, tx, lockedRun.ID, lockedRun.Generation, model.WorkflowOperationRunWake, "workflow-wake", *commit.WakeAt, checkpointStr); err != nil {
				return err
			}
			eventType = "RUN_WAITING"
		case model.WorkflowRunStatusApprovalRequired:
			if commit.Approval == nil || commit.Approval.NodeID == "" || commit.Approval.ApproverID <= 0 {
				return common.ErrConflict("APPROVAL_REQUIRED 状态必须包含合法审批信息")
			}
			if commit.Approval.NodeID != commit.CurrentNodeID {
				return common.ErrConflict("审批节点与当前节点不匹配")
			}
			if err := createOrGetWorkflowApproval(tx, lockedRun.ID, *commit.Approval); err != nil {
				return err
			}
			lockedRun.Status = model.WorkflowRunStatusApprovalRequired
			values["status"] = lockedRun.Status
			eventType = "APPROVAL_REQUIRED"
		case model.WorkflowRunStatusSucceeded, model.WorkflowRunStatusFailed, model.WorkflowRunStatusUnknown:
			now := time.Now()
			lockedRun.Status = commit.RuntimeStatus
			lockedRun.FinishedAt = &now
			values["status"] = lockedRun.Status
			values["finished_at"] = now
			eventType = "RUN_" + commit.RuntimeStatus
		default:
			return common.ErrConflict("Runtime 返回了不支持的工作流状态")
		}
		result := tx.Model(&model.WorkflowRun{}).
			Where("id = ? AND generation = ? AND status = ?", lockedRun.ID, commit.Lease.Generation, model.WorkflowRunStatusRunning).
			Updates(values)
		if result.Error != nil {
			return result.Error
		}
		if result.RowsAffected != 1 {
			return common.ErrConflict("工作流 generation 或状态已变化")
		}
		if _, err := appendWorkflowRunEvent(tx, lockedRun.ID, eventType, map[string]any{
			"generation": lockedRun.Generation, "status": lockedRun.Status,
		}); err != nil {
			return err
		}
		if err := finishWorkflowOperation(tx, operation, commit.RuntimeStatus); err != nil {
			return err
		}
		if err := tx.First(lockedRun, lockedRun.ID).Error; err != nil {
			return err
		}
		run = lockedRun
		return nil
	})
	return run, err
}

func (r *gormWorkflowReliableRunRepository) CancelRun(ctx context.Context, runID, userID int64) (*model.WorkflowRun, error) {
	var run *model.WorkflowRun
	err := r.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var locked model.WorkflowRun
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).First(&locked, runID).Error; err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return common.ErrNotFound("workflow run")
			}
			return err
		}
		if locked.UserID != userID {
			return common.ErrForbidden()
		}
		if locked.Status == model.WorkflowRunStatusCancelled {
			run = &locked
			return nil
		}
		if !isWorkflowRunCancellable(locked.Status) {
			return common.ErrConflict("工作流终态不可取消")
		}
		now := time.Now()
		locked.Generation++
		locked.Status = model.WorkflowRunStatusCancelled
		locked.FinishedAt = &now
		result := tx.Model(&model.WorkflowRun{}).
			Where("id = ? AND generation = ? AND status IN ?", locked.ID, locked.Generation-1,
				[]string{model.WorkflowRunStatusPending, model.WorkflowRunStatusDispatching, model.WorkflowRunStatusRunning,
					model.WorkflowRunStatusWaiting, model.WorkflowRunStatusApprovalRequired}).
			Updates(map[string]any{"status": locked.Status, "generation": locked.Generation, "finished_at": now})
		if result.Error != nil {
			return result.Error
		}
		if result.RowsAffected != 1 {
			return common.ErrConflict("工作流运行状态已变化")
		}
		if err := tx.Model(&model.AsyncOperation{}).
			Where("aggregate_type = ? AND aggregate_id = ? AND status IN ?", model.AsyncAggregateWorkflowRun, locked.ID,
				[]string{model.AsyncOperationStatusPending, model.AsyncOperationStatusFailed}).
			Updates(map[string]any{"status": model.AsyncOperationStatusCancelled, "finished_at": now}).Error; err != nil {
			return err
		}
		if err := tx.Model(&model.WorkflowApproval{}).
			Where("run_id = ? AND status = ?", locked.ID, model.WorkflowApprovalStatusPending).
			Update("status", model.WorkflowApprovalStatusInvalidated).Error; err != nil {
			return err
		}
		if _, err := appendWorkflowRunEvent(tx, locked.ID, "RUN_CANCELLED", map[string]any{
			"generation": locked.Generation, "status": locked.Status,
		}); err != nil {
			return err
		}
		run = &locked
		return nil
	})
	return run, err
}

func (r *gormWorkflowReliableRunRepository) DecideApproval(ctx context.Context, approvalID, approverID int64, approved bool, comment string) (*model.WorkflowRun, error) {
	var run *model.WorkflowRun
	err := r.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var approval model.WorkflowApproval
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).Where("id = ? AND approver_id = ?", approvalID, approverID).First(&approval).Error; err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return common.ErrNotFound("workflow approval")
			}
			return err
		}
		if approval.Status != model.WorkflowApprovalStatusPending {
			return common.ErrConflict("审批已处理")
		}
		var locked model.WorkflowRun
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).First(&locked, approval.RunID).Error; err != nil {
			return err
		}
		if locked.Status != model.WorkflowRunStatusApprovalRequired {
			return common.ErrConflict("工作流运行状态不可审批")
		}
		approvalStatus := model.WorkflowApprovalStatusRejected
		if approved {
			approvalStatus = model.WorkflowApprovalStatusApproved
		}
		result := tx.Model(&model.WorkflowApproval{}).Where("id = ? AND status = ?", approval.ID, model.WorkflowApprovalStatusPending).
			Updates(map[string]any{"status": approvalStatus, "comment": comment})
		if result.Error != nil {
			return result.Error
		}
		if result.RowsAffected != 1 {
			return common.ErrConflict("审批已处理")
		}

		now := time.Now()
		if approved {
			checkpoint, err := mergeWorkflowApprovalResult(locked.Checkpoint, approval.NodeID, true, comment)
			if err != nil {
				return err
			}
			locked.Generation++
			locked.Status = model.WorkflowRunStatusDispatching
			locked.Checkpoint = checkpoint
			if err := createWorkflowOperationWithCheckpoint(ctx, tx, locked.ID, locked.Generation, model.WorkflowOperationRunResume, "workflow-resume", now, checkpoint); err != nil {
				return err
			}
			update := tx.Model(&model.WorkflowRun{}).Where("id = ? AND generation = ? AND status = ?", locked.ID, locked.Generation-1, model.WorkflowRunStatusApprovalRequired).
				Updates(map[string]any{"status": locked.Status, "generation": locked.Generation, "checkpoint": checkpoint})
			if update.Error != nil {
				return update.Error
			}
			if update.RowsAffected != 1 {
				return common.ErrConflict("工作流运行状态已变化")
			}
			if _, err := appendWorkflowRunEvent(tx, locked.ID, "APPROVAL_APPROVED", map[string]any{"node_id": approval.NodeID}); err != nil {
				return err
			}
		} else {
			locked.Status = model.WorkflowRunStatusFailed
			locked.ErrorCode = "APPROVAL_REJECTED"
			locked.ErrorMsg = comment
			locked.FinishedAt = &now
			update := tx.Model(&model.WorkflowRun{}).Where("id = ? AND generation = ? AND status = ?", locked.ID, locked.Generation, model.WorkflowRunStatusApprovalRequired).
				Updates(map[string]any{"status": locked.Status, "error_code": locked.ErrorCode, "error_msg": comment, "finished_at": now})
			if update.Error != nil {
				return update.Error
			}
			if update.RowsAffected != 1 {
				return common.ErrConflict("工作流运行状态已变化")
			}
			if _, err := appendWorkflowRunEvent(tx, locked.ID, "APPROVAL_REJECTED", map[string]any{"node_id": approval.NodeID}); err != nil {
				return err
			}
			if _, err := appendWorkflowRunEvent(tx, locked.ID, "RUN_FAILED", map[string]any{"status": locked.Status, "error_code": locked.ErrorCode}); err != nil {
				return err
			}
		}
		run = &locked
		return nil
	})
	return run, err
}

func isWorkflowRunCancellable(status string) bool {
	switch status {
	case model.WorkflowRunStatusPending, model.WorkflowRunStatusDispatching, model.WorkflowRunStatusRunning,
		model.WorkflowRunStatusWaiting, model.WorkflowRunStatusApprovalRequired:
		return true
	default:
		return false
	}
}

func mergeWorkflowApprovalResult(checkpoint, nodeID string, approved bool, comment string) (string, error) {
	value := make(map[string]any)
	if checkpoint != "" {
		if err := json.Unmarshal([]byte(checkpoint), &value); err != nil {
			return "", common.ErrConflict("工作流 checkpoint 无效")
		}
	}
	resumeInput, _ := value["resume_input"].(map[string]any)
	if resumeInput == nil {
		resumeInput = make(map[string]any)
	}
	resumeInput[nodeID] = map[string]any{"approved": approved, "comment": comment}
	value["resume_input"] = resumeInput
	encoded, err := json.Marshal(value)
	if err != nil {
		return "", err
	}
	return string(encoded), nil
}

func (r *gormWorkflowReliableRunRepository) FindRunOwned(ctx context.Context, runID, userID int64) (*model.WorkflowRun, error) {
	return findWorkflowRunOwned(r.db.WithContext(ctx), runID, userID)
}

func (r *gormWorkflowReliableRunRepository) ListRunSteps(ctx context.Context, runID, userID int64) ([]model.WorkflowRunStep, error) {
	if _, err := findWorkflowRunOwned(r.db.WithContext(ctx), runID, userID); err != nil {
		return nil, err
	}
	var steps []model.WorkflowRunStep
	err := r.db.WithContext(ctx).Where("run_id = ?", runID).Order("id ASC").Find(&steps).Error
	return steps, err
}

func (r *gormWorkflowReliableRunRepository) ListEventsAfter(ctx context.Context, runID, userID, cursor int64, limit int) (*WorkflowEventPage, error) {
	meta, err := findWorkflowRunMetaOwned(r.db.WithContext(ctx), runID, userID)
	if err != nil {
		return nil, err
	}
	if limit <= 0 || limit > 500 {
		limit = 100
	}
	page := &WorkflowEventPage{Cursor: cursor, RunStatus: meta.Status}
	if err := r.db.WithContext(ctx).Where("run_id = ? AND sequence > ?", runID, cursor).
		Order("sequence ASC").Limit(limit).Find(&page.Records).Error; err != nil {
		return nil, err
	}
	if len(page.Records) > 0 {
		page.Cursor = page.Records[len(page.Records)-1].Sequence
	}
	return page, nil
}

func (r *gormWorkflowReliableRunRepository) appendRunEvent(ctx context.Context, runID int64, eventType string, payload any) (*model.WorkflowRunEvent, error) {
	var event *model.WorkflowRunEvent
	var err error
	for range workflowTransactionAttempts {
		event = nil
		err = r.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
			var appendErr error
			event, appendErr = appendWorkflowRunEvent(tx, runID, eventType, payload)
			return appendErr
		})
		if err == nil {
			return event, nil
		}
		if !isUniqueConstraintError(err) {
			return nil, err
		}
	}
	return nil, err
}

func appendWorkflowRunEvent(tx *gorm.DB, runID int64, eventType string, payload any) (*model.WorkflowRunEvent, error) {
	encoded, err := json.Marshal(payload)
	if err != nil {
		return nil, err
	}
	// PostgreSQL forbids FOR UPDATE with aggregate functions (SQLSTATE 0A000).
	// Lock the parent workflow_run row first to serialize event sequencing.
	var runRow struct{ ID int64 }
	if err := tx.Model(&model.WorkflowRun{}).
		Select("id").
		Clauses(clause.Locking{Strength: "UPDATE"}).
		Where("id = ?", runID).
		Take(&runRow).Error; err != nil && !errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, err
	}
	var sequence int64
	if err := tx.Unscoped().Model(&model.WorkflowRunEvent{}).
		Where("run_id = ?", runID).
		Select("COALESCE(MAX(sequence), 0)").Scan(&sequence).Error; err != nil {
		return nil, err
	}
	event := &model.WorkflowRunEvent{
		RunID:     runID,
		Sequence:  sequence + 1,
		EventType: eventType,
		Payload:   string(encoded),
	}
	if err := tx.Create(event).Error; err != nil {
		return nil, err
	}
	return event, nil
}

func validateWorkflowOperationStart(operationType, runStatus string) error {
	if !workflowOperationAllowsRunStatus(operationType, runStatus) {
		return common.ErrConflict("异步操作类型与工作流运行状态不匹配")
	}
	return nil
}

func lockWorkflowOperation(tx *gorm.DB, lease WorkflowOperationLease) (*model.AsyncOperation, error) {
	var operation model.AsyncOperation
	err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).
		Where("id = ? AND status = ? AND lease_owner = ? AND fence_token = ? AND lease_until > ?",
			lease.OperationID, model.AsyncOperationStatusRunning, lease.Owner, lease.FenceToken, time.Now()).
		First(&operation).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, common.ErrConflict("异步操作 lease 已失效或状态不可变更")
	}
	return &operation, err
}

func lockWorkflowRunByOperation(tx *gorm.DB, operation *model.AsyncOperation, generation int64) (*model.WorkflowRun, error) {
	if operation.AggregateType != model.AsyncAggregateWorkflowRun {
		return nil, common.ErrConflict("异步操作不属于工作流运行")
	}
	var payload workflowOperationPayload
	if err := json.Unmarshal([]byte(operation.Payload), &payload); err != nil {
		return nil, common.ErrConflict("异步操作 payload 无效")
	}
	if payload.RunID != operation.AggregateID || payload.Generation != generation {
		return nil, common.ErrConflict("异步操作 payload 与运行 generation 不匹配")
	}
	var run model.WorkflowRun
	err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).First(&run, operation.AggregateID).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, common.ErrNotFound("workflow run")
	}
	if err != nil {
		return nil, err
	}
	if run.Generation != generation {
		return nil, common.ErrConflict("工作流 generation 已变化")
	}
	if payload.CheckpointHash != "" && workflowCheckpointHash(run.Checkpoint) != payload.CheckpointHash {
		return nil, common.ErrConflict("工作流检查点不匹配")
	}
	return &run, nil
}

func upsertWorkflowRunStep(tx *gorm.DB, runID int64, operation *model.AsyncOperation, step WorkflowStepCommit) error {
	step.Input = workflowJSONDefault(step.Input, "null")
	step.Output = workflowJSONDefault(step.Output, "null")
	if step.Attempt <= 0 {
		step.Attempt = 1
	}
	values := map[string]any{
		"node_type": step.NodeType, "input": step.Input, "input_hash": step.InputHash,
		"output": step.Output, "action_key": step.ActionKey, "capability": step.Capability,
		"side_effect_status": step.SideEffectStatus, "status": step.Status, "error_msg": step.ErrorMsg,
		"operation_id": operation.ID, "fencing_token": operation.FenceToken,
	}
	var existing model.WorkflowRunStep
	err := tx.Where("run_id = ? AND node_id = ? AND attempt = ?", runID, step.NodeID, step.Attempt).First(&existing).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return tx.Create(&model.WorkflowRunStep{
			RunID: runID, NodeID: step.NodeID, NodeType: step.NodeType, Attempt: step.Attempt,
			Input: step.Input, InputHash: step.InputHash, Output: step.Output, ActionKey: step.ActionKey,
			Capability: step.Capability, SideEffectStatus: step.SideEffectStatus, Status: step.Status,
			ErrorMsg: step.ErrorMsg, OperationID: operation.ID, FencingToken: operation.FenceToken,
		}).Error
	}
	if err != nil {
		return err
	}
	if existing.OperationID != operation.ID || existing.FencingToken != operation.FenceToken {
		return common.ErrConflict("工作流节点尝试已由其他 operation 提交")
	}
	return tx.Model(&existing).Updates(values).Error
}

func createOrGetWorkflowApproval(tx *gorm.DB, runID int64, commit WorkflowApprovalCommit) error {
	var approval model.WorkflowApproval
	err := tx.Where("run_id = ? AND node_id = ?", runID, commit.NodeID).First(&approval).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return tx.Create(&model.WorkflowApproval{
			RunID: runID, NodeID: commit.NodeID, ApproverID: commit.ApproverID, Status: model.WorkflowApprovalStatusPending,
		}).Error
	}
	if err != nil {
		return err
	}
	if approval.ApproverID != commit.ApproverID || approval.Status != model.WorkflowApprovalStatusPending {
		return common.ErrConflict("工作流审批事实已变化")
	}
	return nil
}

func createWorkflowOperation(ctx context.Context, tx *gorm.DB, runID, generation int64, operationType, keyPrefix string, nextRunAt time.Time) error {
	return createWorkflowOperationWithCheckpoint(ctx, tx, runID, generation, operationType, keyPrefix, nextRunAt, "")
}

func createWorkflowOperationWithCheckpoint(ctx context.Context, tx *gorm.DB, runID, generation int64, operationType, keyPrefix string, nextRunAt time.Time, checkpoint string) error {
	payloadMap := map[string]any{"run_id": runID, "generation": generation}
	if checkpoint != "" {
		payloadMap["checkpoint_hash"] = workflowCheckpointHash(checkpoint)
	}
	payload, err := json.Marshal(payloadMap)
	if err != nil {
		return err
	}
	_, err = CreateOrGetAsyncOperation(ctx, tx, &model.AsyncOperation{
		AggregateType: model.AsyncAggregateWorkflowRun, AggregateID: runID, OperationType: operationType,
		IdempotencyKey: fmt.Sprintf("%s:%d:g%d", keyPrefix, runID, generation), Payload: string(payload),
		Status: model.AsyncOperationStatusPending, MaxAttempts: 3, NextRunAt: nextRunAt,
	})
	return err
}

func finishWorkflowOperation(tx *gorm.DB, operation *model.AsyncOperation, runtimeStatus string) error {
	result, err := json.Marshal(map[string]any{"runtime_status": runtimeStatus})
	if err != nil {
		return err
	}
	now := time.Now()
	update := tx.Model(&model.AsyncOperation{}).
		Where("id = ? AND status = ? AND lease_owner = ? AND fence_token = ? AND lease_until > ?",
			operation.ID, model.AsyncOperationStatusRunning, operation.LeaseOwner, operation.FenceToken, now).
		Updates(map[string]any{
			"status": model.AsyncOperationStatusSucceeded, "result": string(result), "last_error": "",
			"lease_owner": "", "lease_until": nil, "finished_at": now,
		})
	if update.Error != nil {
		return update.Error
	}
	if update.RowsAffected != 1 {
		return common.ErrConflict("异步操作 lease 已失效或状态不可变更")
	}
	return nil
}

func findWorkflowOwnedForUpdate(tx *gorm.DB, workflowID, userID int64) (*model.Workflow, error) {
	var workflow model.Workflow
	err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).First(&workflow, workflowID).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, common.ErrNotFound("workflow")
	}
	if err != nil {
		return nil, err
	}
	if workflow.CreateBy != userID {
		return nil, common.ErrForbidden()
	}
	return &workflow, nil
}

func findWorkflowRunByIdempotency(tx *gorm.DB, req CreateWorkflowRunRequest) (*model.WorkflowRun, error) {
	var run model.WorkflowRun
	err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).
		Where("user_id = ? AND workflow_id = ? AND idempotency_key = ?", req.UserID, req.WorkflowID, req.IdempotencyKey).
		First(&run).Error
	return &run, err
}

type workflowRunMeta struct {
	ID     int64
	UserID int64
	Status string
}

func findWorkflowRunMetaOwned(db *gorm.DB, runID, userID int64) (*workflowRunMeta, error) {
	var meta workflowRunMeta
	err := db.Model(&model.WorkflowRun{}).Select("id", "user_id", "status").First(&meta, runID).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, common.ErrNotFound("workflow run")
	}
	if err != nil {
		return nil, err
	}
	if meta.UserID != userID {
		return nil, common.ErrForbidden()
	}
	return &meta, nil
}

func findWorkflowRunOwned(db *gorm.DB, runID, userID int64) (*model.WorkflowRun, error) {
	var run model.WorkflowRun
	err := db.First(&run, runID).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, common.ErrNotFound("workflow run")
	}
	if err != nil {
		return nil, err
	}
	if run.UserID != userID {
		return nil, common.ErrForbidden()
	}
	return &run, nil
}
