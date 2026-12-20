package service

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/jackc/pgx/v5/pgconn"
	"go.uber.org/zap"
	"gorm.io/gorm"

	"github.com/aiworkspace/backend/internal/common"
	"github.com/aiworkspace/backend/internal/model"
	"github.com/aiworkspace/backend/internal/repository"
)

const (
	kbOperationLeaseDuration = 10 * time.Minute
	kbOperationRenewInterval = time.Minute
	kbOperationPollInterval  = time.Second
	kbDeleteWaitDelay        = 5 * time.Second
)

var (
	KBOperationConsumer = (*KBAsyncOperationConsumer)(nil)
	kbOperationTypes    = []string{
		model.KBOperationDocumentBuild,
		model.KBOperationDocumentDelete,
		model.KBOperationDocumentIndexGC,
		model.KBOperationObjectCleanup,
	}
	errGCVersionActive = errors.New("GC target is current active version")
)

type KBAsyncOperationConsumer struct {
	repo          repository.AsyncOperationRepository
	service       *KBService
	owner         string
	workers       chan struct{}
	renewInterval time.Duration
	wg            sync.WaitGroup
}

func NewKBAsyncOperationConsumer(db *gorm.DB, service *KBService) *KBAsyncOperationConsumer {
	return &KBAsyncOperationConsumer{
		repo:          repository.NewAsyncOperationRepository(db),
		service:       service,
		owner:         fmt.Sprintf("kb-operation-%d", time.Now().UnixNano()),
		workers:       make(chan struct{}, maxEmbeddingConcurrency),
		renewInterval: kbOperationRenewInterval,
	}
}

func (c *KBAsyncOperationConsumer) Start(ctx context.Context) {
	c.wg.Add(1)
	go func() {
		defer c.wg.Done()
		ticker := time.NewTicker(kbOperationPollInterval)
		defer ticker.Stop()
		for {
			if err := c.service.RetryLifecycleTasksWithContext(ctx); err != nil && !errors.Is(err, errKBDeleteWaiting) {
				zap.L().Warn("推进知识库生命周期任务失败", zap.Error(err))
			}
			select {
			case <-ctx.Done():
				return
			case <-ticker.C:
			}
		}
	}()
	for worker := 0; worker < maxEmbeddingConcurrency; worker++ {
		c.wg.Add(1)
		go func() {
			defer c.wg.Done()
			ticker := time.NewTicker(kbOperationPollInterval)
			defer ticker.Stop()
			for {
				if !c.ProcessNext(ctx) {
					select {
					case <-ctx.Done():
						return
					case <-ticker.C:
					}
				}
			}
		}()
	}
}

func (c *KBAsyncOperationConsumer) Stop() {
	c.wg.Wait()
}

func (c *KBAsyncOperationConsumer) ProcessNext(ctx context.Context) bool {
	now := time.Now()
	if _, err := c.repo.ReconcileExpiredExhaustedByTypes(ctx, kbOperationTypes, now, "lease expired after final attempt"); err != nil {
		zap.L().Warn("收敛耗尽的 KB 异步操作失败", zap.Error(err))
	}
	op, err := c.repo.ClaimDueByTypes(ctx, c.owner, kbOperationTypes, now, now.Add(kbOperationLeaseDuration))
	if err != nil {
		zap.L().Warn("领取 KB 异步操作失败", zap.Error(err))
		return false
	}
	if op == nil {
		return false
	}
	c.workers <- struct{}{}
	defer func() { <-c.workers }()
	c.process(ctx, op)
	return true
}

func (c *KBAsyncOperationConsumer) process(ctx context.Context, op *model.AsyncOperation) {
	workCtx, cancel := context.WithCancel(ctx)
	defer cancel()
	lostOwnership := make(chan struct{})
	var lossOnce sync.Once
	stopHeartbeat := make(chan struct{})
	go c.heartbeat(workCtx, cancel, op, stopHeartbeat, lostOwnership, &lossOnce)
	defer close(stopHeartbeat)

	taskID, retryable, err := c.execute(workCtx, op)
	select {
	case <-lostOwnership:
		zap.L().Warn("KB 异步操作 lease 已失效，停止提交状态", zap.Int64("operationId", op.ID))
		return
	default:
	}
	if err == nil {
		if op.OperationType == model.KBOperationDocumentBuild || op.OperationType == model.KBOperationDocumentDelete {
			return
		}
		if finishErr := c.repo.Finish(ctx, op.ID, c.owner, op.FenceToken, model.AsyncOperationStatusSucceeded, "{}", ""); finishErr != nil {
			zap.L().Warn("完成 KB 异步操作失败", zap.Int64("operationId", op.ID), zap.Error(finishErr))
		}
		return
	}
	if errors.Is(err, repository.ErrBuildAlreadyDispatched) {
		return
	}
	if errors.Is(err, errGCVersionActive) {
		if finishErr := c.repo.Finish(ctx, op.ID, c.owner, op.FenceToken, model.AsyncOperationStatusCancelled, "", err.Error()); finishErr != nil {
			zap.L().Warn("取消当前 active version 的 GC 操作失败", zap.Int64("operationId", op.ID), zap.Error(finishErr))
		}
		return
	}
	if op.OperationType == model.KBOperationDocumentDelete && isWaitingDependencyError(err) {
		nextRunAt := time.Now().Add(kbDeleteWaitDelay)
		if deferErr := c.repo.Defer(ctx, op.ID, c.owner, op.FenceToken, nextRunAt, err.Error()); deferErr != nil {
			zap.L().Warn("推迟等待依赖的 KB 删除操作失败", zap.Int64("operationId", op.ID), zap.Error(deferErr))
		}
		return
	}
	if (op.OperationType == model.KBOperationDocumentDelete || op.OperationType == model.KBOperationDocumentIndexGC) && retryable && op.Attempts < op.MaxAttempts {
		nextRunAt := time.Now().Add(time.Minute)
		if retryErr := c.repo.Reschedule(ctx, op.ID, c.owner, op.FenceToken, nextRunAt, err.Error()); retryErr != nil {
			zap.L().Warn("重调度 KB 删除操作失败", zap.Int64("operationId", op.ID), zap.Error(retryErr))
		}
		return
	}
	if op.OperationType == model.KBOperationDocumentBuild {
		if finishErr := c.service.repo.FailEmbeddingBuildOperation(ctx, op.ID, c.owner, op.FenceToken, op.AggregateID, buildVersion(op), taskID, err.Error()); finishErr != nil {
			zap.L().Warn("标记 KB 构建操作失败", zap.Int64("operationId", op.ID), zap.Error(finishErr))
		}
		return
	}
	if finishErr := c.repo.Finish(ctx, op.ID, c.owner, op.FenceToken, model.AsyncOperationStatusFailed, "", err.Error()); finishErr != nil {
		zap.L().Warn("标记 KB 异步操作失败", zap.Int64("operationId", op.ID), zap.Error(finishErr))
	}
}

func (c *KBAsyncOperationConsumer) heartbeat(ctx context.Context, cancel context.CancelFunc, op *model.AsyncOperation, stop <-chan struct{}, lost chan<- struct{}, once *sync.Once) {
	ticker := time.NewTicker(c.renewInterval)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-stop:
			return
		case <-ticker.C:
			if err := c.repo.RenewLease(ctx, op.ID, c.owner, op.FenceToken, time.Now().Add(kbOperationLeaseDuration)); err != nil {
				once.Do(func() {
					close(lost)
					cancel()
				})
				return
			}
		}
	}
}

type kbBuildOperationPayload struct {
	DocumentID    string `json:"document_id"`
	KBID          string `json:"kb_id"`
	FilePath      string `json:"file_path"`
	FileName      string `json:"file_name"`
	TargetVersion int64  `json:"target_version"`
}

type kbDeleteOperationPayload struct {
	DocumentID string `json:"document_id"`
	KBID       string `json:"kb_id"`
	FilePath   string `json:"file_path"`
}

type kbIndexGCOperationPayload struct {
	DocumentID     string `json:"document_id"`
	KBID           string `json:"kb_id"`
	ContentVersion int64  `json:"content_version"`
}

type kbObjectCleanupPayload struct {
	KBID     string `json:"kb_id"`
	FilePath string `json:"file_path"`
}

type embeddingDeleteRequest struct {
	DocumentID        string `json:"document_id"`
	KBID              string `json:"kb_id"`
	OperationID       string `json:"operation_id"`
	FencingToken      int64  `json:"fencing_token"`
	ContentVersion    *int64 `json:"content_version,omitempty"`
	DeleteAllVersions bool   `json:"delete_all_versions"`
}

func buildVersion(op *model.AsyncOperation) int64 {
	var payload kbBuildOperationPayload
	if json.Unmarshal([]byte(op.Payload), &payload) != nil {
		return 0
	}
	return payload.TargetVersion
}

func (c *KBAsyncOperationConsumer) execute(ctx context.Context, op *model.AsyncOperation) (taskID int64, retryable bool, err error) {
	switch op.OperationType {
	case model.KBOperationDocumentBuild:
		var payload kbBuildOperationPayload
		if err := json.Unmarshal([]byte(op.Payload), &payload); err != nil {
			return 0, false, fmt.Errorf("parse build operation payload: %w", err)
		}
		payloadDocumentID, err := strconv.ParseInt(payload.DocumentID, 10, 64)
		payloadKBID, kbErr := strconv.ParseInt(payload.KBID, 10, 64)
		if err != nil || kbErr != nil || payloadDocumentID != op.AggregateID || payload.TargetVersion <= 0 {
			return 0, false, common.ErrConflict("文档构建意图与聚合事实不一致")
		}
		doc, err := c.service.repo.FindDocumentByID(op.AggregateID)
		if err != nil {
			return 0, false, err
		}
		if op.AggregateType != "KB_DOCUMENT" || doc.KbID != payloadKBID || doc.FilePath != payload.FilePath || doc.FileName != payload.FileName {
			return 0, false, common.ErrConflict("文档构建意图与聚合事实不一致")
		}
		taskID, err := c.service.executeEmbeddingBuildOperation(ctx, op, c.owner, payloadKBID, payload)
		return taskID, false, err
	case model.KBOperationDocumentDelete:
		var payload kbDeleteOperationPayload
		if err := json.Unmarshal([]byte(op.Payload), &payload); err != nil {
			return 0, false, fmt.Errorf("parse delete operation payload: %w", err)
		}
		payloadDocumentID, err := strconv.ParseInt(payload.DocumentID, 10, 64)
		if err != nil || payloadDocumentID != op.AggregateID || op.AggregateType != "KB_DOCUMENT" {
			return 0, false, common.ErrConflict("文档删除意图与聚合 ID 不一致")
		}
		err = c.executeDelete(ctx, op, payload)
		return 0, isRetryableDeleteError(err), err
	case model.KBOperationDocumentIndexGC:
		var payload kbIndexGCOperationPayload
		if err := json.Unmarshal([]byte(op.Payload), &payload); err != nil {
			return 0, false, fmt.Errorf("parse GC operation payload: %w", err)
		}
		payloadDocumentID, docErr := strconv.ParseInt(payload.DocumentID, 10, 64)
		payloadKBID, kbErr := strconv.ParseInt(payload.KBID, 10, 64)
		if docErr != nil || kbErr != nil || payloadDocumentID != op.AggregateID || payload.ContentVersion <= 0 || op.AggregateType != "KB_DOCUMENT" {
			return 0, false, common.ErrConflict("文档 GC 意图与聚合事实不一致")
		}
		allowed, err := c.service.repo.CanDeleteDocumentIndexVersion(ctx, op.AggregateID, payloadKBID, payload.ContentVersion)
		if err != nil {
			return 0, isRetryableDatabaseError(err), err
		}
		if !allowed {
			return 0, false, errGCVersionActive
		}
		body := embeddingDeleteRequest{
			DocumentID: payload.DocumentID, KBID: payload.KBID,
			OperationID: strconv.FormatInt(op.ID, 10), FencingToken: op.FenceToken,
			ContentVersion: &payload.ContentVersion, DeleteAllVersions: false,
		}
		if err := c.service.ai.SendMethod(ctx, http.MethodDelete, "/embedding/delete", body, 30*time.Second); err != nil {
			err = &retryableDeleteError{fmt.Errorf("delete document index version: %w", err)}
			return 0, true, err
		}
		return 0, false, nil
	case model.KBOperationObjectCleanup:
		var payload kbObjectCleanupPayload
		if err := json.Unmarshal([]byte(op.Payload), &payload); err != nil {
			return 0, false, fmt.Errorf("parse object cleanup payload: %w", err)
		}
		if op.AggregateType != "KB_OBJECT" || payload.FilePath == "" {
			return 0, false, common.ErrConflict("对象清理意图无效")
		}
		if err := c.service.store.Delete(ctx, payload.FilePath); err != nil {
			return 0, true, &retryableDeleteError{fmt.Errorf("delete orphan object: %w", err)}
		}
		return 0, false, nil
	default:
		return 0, false, common.ErrConflict("不支持的 KB 异步操作类型")
	}
}

type retryableDeleteError struct{ error }

func isRetryableDeleteError(err error) bool {
	var retryable *retryableDeleteError
	return errors.As(err, &retryable)
}

type waitingDependencyError struct{ error }

func isWaitingDependencyError(err error) bool {
	var waiting *waitingDependencyError
	return errors.As(err, &waiting)
}

// DatabaseErrorClass categorizes PostgreSQL errors
// without triggering automatic replay of external side effects.
type DatabaseErrorClass string

const (
	DBErrorUnknown         DatabaseErrorClass = "unknown"
	DBErrorUniqueViolation DatabaseErrorClass = "unique_violation"
	DBErrorConstraint      DatabaseErrorClass = "constraint_violation"
	DBErrorRetryableTx     DatabaseErrorClass = "retryable_tx"
	DBErrorLockUnavailable DatabaseErrorClass = "lock_unavailable"
	DBErrorCancelled       DatabaseErrorClass = "cancelled"
	DBErrorConnection      DatabaseErrorClass = "connection"
)

func ClassifyDatabaseError(err error) DatabaseErrorClass {
	var pgErr *pgconn.PgError
	if errors.As(err, &pgErr) {
		switch {
		case pgErr.Code == "23505":
			return DBErrorUniqueViolation
		case pgErr.Code == "23503" || pgErr.Code == "23514":
			return DBErrorConstraint
		case pgErr.Code == "40001" || pgErr.Code == "40P01":
			return DBErrorRetryableTx
		case pgErr.Code == "55P03":
			return DBErrorLockUnavailable
		case pgErr.Code == "57014":
			return DBErrorCancelled
		case strings.HasPrefix(pgErr.Code, "08"):
			return DBErrorConnection
		default:
			return DBErrorUnknown
		}
	}
	return DBErrorUnknown
}

func isRetryableDatabaseError(err error) bool {
	switch ClassifyDatabaseError(err) {
	case DBErrorRetryableTx, DBErrorLockUnavailable, DBErrorConnection:
		return true
	default:
		return false
	}
}

func (c *KBAsyncOperationConsumer) executeDelete(ctx context.Context, op *model.AsyncOperation, payload kbDeleteOperationPayload) error {
	documentID := op.AggregateID
	buildRunning, err := c.repo.HasActiveOperation(ctx, "KB_DOCUMENT", documentID, model.KBOperationDocumentBuild, time.Now())
	if err != nil {
		if isRetryableDatabaseError(err) {
			return &retryableDeleteError{err}
		}
		return err
	}
	if buildRunning {
		return &waitingDependencyError{common.ErrConflict("文档构建仍在运行")}
	}
	doc, err := c.service.repo.FindDocumentByID(documentID)
	if err != nil {
		var bizErr *common.BusinessError
		if errors.As(err, &bizErr) && bizErr.Code == common.CodeNotFound {
			return nil
		}
		return err
	}
	payloadKBID, err := strconv.ParseInt(payload.KBID, 10, 64)
	if err != nil || doc.KbID != payloadKBID || doc.Status != model.DocStatusDeleting || doc.FilePath != payload.FilePath {
		return common.ErrConflict("文档删除意图已过期")
	}
	body := embeddingDeleteRequest{
		DocumentID:        payload.DocumentID,
		KBID:              payload.KBID,
		OperationID:       strconv.FormatInt(op.ID, 10),
		FencingToken:      op.FenceToken,
		DeleteAllVersions: true,
	}
	if err := c.service.ai.SendMethod(ctx, http.MethodDelete, "/embedding/delete", body, 30*time.Second); err != nil {
		return &retryableDeleteError{fmt.Errorf("delete document index: %w", err)}
	}
	if err := c.service.store.Delete(ctx, payload.FilePath); err != nil {
		return &retryableDeleteError{fmt.Errorf("delete document object: %w", err)}
	}
	completed, err := c.service.repo.CompleteDocumentDeleteOperation(ctx, op.ID, c.owner, op.FenceToken, doc.ID, doc.KbID)
	if err != nil {
		if isRetryableDatabaseError(err) {
			return &retryableDeleteError{err}
		}
		return err
	}
	if !completed {
		return common.ErrConflict("文档删除意图已过期")
	}
	return nil
}
