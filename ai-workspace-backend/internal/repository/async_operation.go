package repository

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"time"

	"github.com/glebarez/go-sqlite"
	"github.com/jackc/pgx/v5/pgconn"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"

	"github.com/aiworkspace/backend/internal/common"
	"github.com/aiworkspace/backend/internal/model"
)

// AsyncOperationRepository owns all persistence transitions for asynchronous operations.
type AsyncOperationRepository interface {
	CreateOrGet(ctx context.Context, operation *model.AsyncOperation) (*model.AsyncOperation, error)
	ClaimDue(ctx context.Context, owner string, now, leaseUntil time.Time) (*model.AsyncOperation, error)
	ClaimDueByTypes(ctx context.Context, owner string, operationTypes []string, now, leaseUntil time.Time) (*model.AsyncOperation, error)
	ReconcileExpiredExhausted(ctx context.Context, now time.Time, lastError string) (int64, error)
	ReconcileExpiredExhaustedByTypes(ctx context.Context, operationTypes []string, now time.Time, lastError string) (int64, error)
	RenewLease(ctx context.Context, id int64, owner string, fenceToken int64, leaseUntil time.Time) error
	Finish(ctx context.Context, id int64, owner string, fenceToken int64, status, result, lastError string) error
	Reschedule(ctx context.Context, id int64, owner string, fenceToken int64, nextRunAt time.Time, lastError string) error
	Defer(ctx context.Context, id int64, owner string, fenceToken int64, nextRunAt time.Time, lastError string) error
	RequeueExhaustedByType(ctx context.Context, id int64, operationType string, nextRunAt time.Time, additionalAttempts int) (bool, error)
	HasActiveOperation(ctx context.Context, aggregateType string, aggregateID int64, operationType string, now time.Time) (bool, error)
}

const defaultFailedRetryDelay = time.Minute

type gormAsyncOperationRepository struct{ db *gorm.DB }

func NewAsyncOperationRepository(db *gorm.DB) AsyncOperationRepository {
	return &gormAsyncOperationRepository{db: db}
}

func (r *gormAsyncOperationRepository) CreateOrGet(ctx context.Context, operation *model.AsyncOperation) (*model.AsyncOperation, error) {
	return CreateOrGetAsyncOperation(ctx, r.db, operation)
}

func CreateOrGetAsyncOperation(ctx context.Context, db *gorm.DB, operation *model.AsyncOperation) (*model.AsyncOperation, error) {
	if operation.IdempotencyKey == "" {
		return nil, common.ErrConflict("幂等键不能为空")
	}
	if operation.Status == "" {
		operation.Status = model.AsyncOperationStatusPending
	}
	if operation.MaxAttempts <= 0 {
		operation.MaxAttempts = 1
	}

	canonicalPayload, err := canonicalJSON(operation.Payload)
	if err != nil {
		return nil, err
	}
	operation.Payload = canonicalPayload

	var existing model.AsyncOperation
	err = db.WithContext(ctx).Where("idempotency_key = ?", operation.IdempotencyKey).First(&existing).Error
	if err == nil {
		return sameOperation(&existing, operation)
	}
	if !errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, err
	}

	if db.Dialector != nil && db.Dialector.Name() == "postgres" {
		result := db.WithContext(ctx).
			Clauses(clause.OnConflict{
				Columns:   []clause.Column{{Name: "idempotency_key"}, {Name: "deleted"}},
				DoNothing: true,
			}).
			Create(operation)
		if result.Error != nil {
			return nil, result.Error
		}
		if result.RowsAffected == 0 {
			if err := db.WithContext(ctx).Where("idempotency_key = ?", operation.IdempotencyKey).First(&existing).Error; err != nil {
				return nil, err
			}
			return sameOperation(&existing, operation)
		}
		return operation, nil
	}

	if err := db.WithContext(ctx).Create(operation).Error; err != nil {
		if !isUniqueConstraintError(err) {
			return nil, err
		}
		if err := db.WithContext(ctx).Where("idempotency_key = ?", operation.IdempotencyKey).First(&existing).Error; err != nil {
			return nil, err
		}
		return sameOperation(&existing, operation)
	}
	return operation, nil
}

func sameOperation(existing, requested *model.AsyncOperation) (*model.AsyncOperation, error) {
	if existing.AggregateType != requested.AggregateType ||
		existing.AggregateID != requested.AggregateID ||
		existing.OperationType != requested.OperationType ||
		existing.Payload != requested.Payload {
		return nil, common.ErrConflict("幂等键对应的操作内容不一致")
	}
	return existing, nil
}

func canonicalJSON(payload string) (string, error) {
	decoder := json.NewDecoder(bytes.NewReader([]byte(payload)))
	decoder.UseNumber()
	var value any
	if err := decoder.Decode(&value); err != nil {
		return "", fmt.Errorf("invalid async operation payload JSON: %w", err)
	}
	if err := decoder.Decode(new(any)); err != io.EOF {
		if err == nil {
			return "", fmt.Errorf("invalid async operation payload JSON: multiple values")
		}
		return "", fmt.Errorf("invalid async operation payload JSON: %w", err)
	}
	canonical, err := json.Marshal(value)
	if err != nil {
		return "", fmt.Errorf("canonicalize async operation payload JSON: %w", err)
	}
	return string(canonical), nil
}

func isUniqueConstraintError(err error) bool {
	if errors.Is(err, gorm.ErrDuplicatedKey) {
		return true
	}
	var pgErr *pgconn.PgError
	if errors.As(err, &pgErr) && pgErr.Code == "23505" {
		return true
	}
	var sqliteErr *sqlite.Error
	return errors.As(err, &sqliteErr) && sqliteErr.Code() == 2067
}
func (r *gormAsyncOperationRepository) ClaimDue(ctx context.Context, owner string, now, leaseUntil time.Time) (*model.AsyncOperation, error) {
	return r.claimDue(ctx, owner, nil, now, leaseUntil)
}

func (r *gormAsyncOperationRepository) ClaimDueByTypes(ctx context.Context, owner string, operationTypes []string, now, leaseUntil time.Time) (*model.AsyncOperation, error) {
	if len(operationTypes) == 0 {
		return nil, common.ErrConflict("operation types 不能为空")
	}
	return r.claimDue(ctx, owner, operationTypes, now, leaseUntil)
}

func (r *gormAsyncOperationRepository) claimDue(ctx context.Context, owner string, operationTypes []string, now, leaseUntil time.Time) (*model.AsyncOperation, error) {
	if owner == "" {
		return nil, common.ErrConflict("lease owner 不能为空")
	}

	var claimed model.AsyncOperation
	err := r.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var candidate model.AsyncOperation
		candidateQuery := tx.Clauses(clause.Locking{Strength: "UPDATE"}).
			Where("attempts < max_attempts AND ((status IN ? AND next_run_at <= ?) OR (status = ? AND lease_until < ?))",
				[]string{model.AsyncOperationStatusPending, model.AsyncOperationStatusFailed}, now,
				model.AsyncOperationStatusRunning, now)
		if len(operationTypes) > 0 {
			candidateQuery = candidateQuery.Where("operation_type IN ?", operationTypes)
		}
		err := candidateQuery.Order("next_run_at ASC, id ASC").First(&candidate).Error
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil
		}
		if err != nil {
			return err
		}

		claimQuery := tx.Model(&model.AsyncOperation{}).
			Where("id = ? AND fence_token = ? AND attempts < max_attempts AND ((status IN ? AND next_run_at <= ?) OR (status = ? AND lease_until < ?))",
				candidate.ID, candidate.FenceToken,
				[]string{model.AsyncOperationStatusPending, model.AsyncOperationStatusFailed}, now,
				model.AsyncOperationStatusRunning, now)
		if len(operationTypes) > 0 {
			claimQuery = claimQuery.Where("operation_type IN ?", operationTypes)
		}
		result := claimQuery.Updates(map[string]any{
			"status":      model.AsyncOperationStatusRunning,
			"attempts":    gorm.Expr("attempts + 1"),
			"fence_token": gorm.Expr("fence_token + 1"),
			"lease_owner": owner,
			"lease_until": leaseUntil,
			"finished_at": nil,
		})
		if result.Error != nil {
			return result.Error
		}
		if result.RowsAffected == 0 {
			return common.ErrConflict("异步操作领取冲突")
		}
		return tx.First(&claimed, candidate.ID).Error
	})
	if err != nil {
		return nil, err
	}
	if claimed.ID == 0 {
		return nil, nil
	}
	return &claimed, nil
}

func (r *gormAsyncOperationRepository) ReconcileExpiredExhausted(ctx context.Context, now time.Time, lastError string) (int64, error) {
	return r.reconcileExpiredExhausted(ctx, nil, now, lastError)
}

func (r *gormAsyncOperationRepository) ReconcileExpiredExhaustedByTypes(ctx context.Context, operationTypes []string, now time.Time, lastError string) (int64, error) {
	if len(operationTypes) == 0 {
		return 0, common.ErrConflict("operation types 不能为空")
	}
	return r.reconcileExpiredExhausted(ctx, operationTypes, now, lastError)
}

func (r *gormAsyncOperationRepository) reconcileExpiredExhausted(ctx context.Context, operationTypes []string, now time.Time, lastError string) (int64, error) {
	query := r.db.WithContext(ctx).Model(&model.AsyncOperation{}).
		Where("status = ? AND attempts >= max_attempts AND lease_until <= ?", model.AsyncOperationStatusRunning, now)
	if len(operationTypes) > 0 {
		query = query.Where("operation_type IN ?", operationTypes)
	}
	result := query.Updates(map[string]any{
		"status":      model.AsyncOperationStatusFailed,
		"last_error":  lastError,
		"lease_owner": "",
		"lease_until": nil,
		"finished_at": now,
	})
	return result.RowsAffected, result.Error
}

func (r *gormAsyncOperationRepository) RenewLease(ctx context.Context, id int64, owner string, fenceToken int64, leaseUntil time.Time) error {
	return r.requireRunningOwnerFence(ctx, id, owner, fenceToken, map[string]any{"lease_until": leaseUntil})
}

func (r *gormAsyncOperationRepository) Finish(ctx context.Context, id int64, owner string, fenceToken int64, status, result, lastError string) error {
	if status != model.AsyncOperationStatusSucceeded && status != model.AsyncOperationStatusFailed && status != model.AsyncOperationStatusCancelled {
		return common.ErrConflict("异步操作只能完成为终态")
	}
	now := time.Now()
	values := map[string]any{
		"status":      status,
		"result":      result,
		"last_error":  lastError,
		"lease_owner": "",
		"lease_until": nil,
		"finished_at": now,
	}
	if status == model.AsyncOperationStatusFailed {
		// Finish has no retry-time parameter. A fixed delay prevents a failed
		// worker from being immediately reclaimed in a tight retry loop.
		values["next_run_at"] = now.Add(defaultFailedRetryDelay)
	}
	return r.requireRunningOwnerFence(ctx, id, owner, fenceToken, values)
}

func (r *gormAsyncOperationRepository) Reschedule(ctx context.Context, id int64, owner string, fenceToken int64, nextRunAt time.Time, lastError string) error {
	return r.requireRunningOwnerFence(ctx, id, owner, fenceToken, map[string]any{
		"status":      model.AsyncOperationStatusFailed,
		"next_run_at": nextRunAt,
		"last_error":  lastError,
		"lease_owner": "",
		"lease_until": nil,
	})
}

func (r *gormAsyncOperationRepository) Defer(ctx context.Context, id int64, owner string, fenceToken int64, nextRunAt time.Time, lastError string) error {
	return r.requireRunningOwnerFence(ctx, id, owner, fenceToken, map[string]any{
		"status":      model.AsyncOperationStatusPending,
		"attempts":    gorm.Expr("CASE WHEN attempts > 0 THEN attempts - 1 ELSE 0 END"),
		"next_run_at": nextRunAt,
		"last_error":  lastError,
		"lease_owner": "",
		"lease_until": nil,
	})
}

func (r *gormAsyncOperationRepository) RequeueExhaustedByType(ctx context.Context, id int64, operationType string, nextRunAt time.Time, additionalAttempts int) (bool, error) {
	if additionalAttempts <= 0 {
		return false, common.ErrConflict("追加尝试次数必须为正数")
	}
	result := r.db.WithContext(ctx).Model(&model.AsyncOperation{}).
		Where("id = ? AND operation_type = ? AND status = ? AND attempts >= max_attempts", id, operationType, model.AsyncOperationStatusFailed).
		Updates(map[string]any{
			"status": model.AsyncOperationStatusPending, "max_attempts": gorm.Expr("max_attempts + ?", additionalAttempts),
			"next_run_at": nextRunAt, "last_error": "", "finished_at": nil,
		})
	return result.RowsAffected == 1, result.Error
}

func (r *gormAsyncOperationRepository) HasActiveOperation(ctx context.Context, aggregateType string, aggregateID int64, operationType string, now time.Time) (bool, error) {
	var count int64
	err := r.db.WithContext(ctx).Model(&model.AsyncOperation{}).
		Where("aggregate_type = ? AND aggregate_id = ? AND operation_type = ?", aggregateType, aggregateID, operationType).
		Where("status = ? AND lease_until > ?", model.AsyncOperationStatusRunning, now).
		Count(&count).Error
	return count > 0, err
}

func (r *gormAsyncOperationRepository) requireRunningOwnerFence(ctx context.Context, id int64, owner string, fenceToken int64, values map[string]any) error {
	now := time.Now()
	result := r.db.WithContext(ctx).Model(&model.AsyncOperation{}).
		Where("id = ? AND status = ? AND lease_owner = ? AND fence_token = ? AND lease_until > ?", id, model.AsyncOperationStatusRunning, owner, fenceToken, now).
		Updates(values)
	if result.Error != nil {
		return result.Error
	}
	if result.RowsAffected == 0 {
		return common.ErrConflict("异步操作 lease 已失效或状态不可变更")
	}
	return nil
}
