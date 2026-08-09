package repository

import (
	"context"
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

type WorkflowEventPage struct {
	Records []model.WorkflowRunEvent
	Cursor  int64
}

type ReliableWorkflowRepository interface {
	CreateOrGetRun(ctx context.Context, req CreateWorkflowRunRequest) (*model.WorkflowRun, bool, error)
	FindRunOwned(ctx context.Context, runID, userID int64) (*model.WorkflowRun, error)
	ListRunSteps(ctx context.Context, runID, userID int64) ([]model.WorkflowRunStep, error)
	ListEventsAfter(ctx context.Context, runID, userID, cursor int64, limit int) (*WorkflowEventPage, error)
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
				MaxAttempts:    1,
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
	if _, err := findWorkflowRunOwned(r.db.WithContext(ctx), runID, userID); err != nil {
		return nil, err
	}
	if limit <= 0 || limit > 500 {
		limit = 100
	}
	page := &WorkflowEventPage{Cursor: cursor}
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
	var sequence int64
	if err := tx.Unscoped().Model(&model.WorkflowRunEvent{}).
		Clauses(clause.Locking{Strength: "UPDATE"}).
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
