package repository

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strconv"
	"time"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"

	"github.com/aiworkspace/backend/internal/common"
	"github.com/aiworkspace/backend/internal/model"
)

type KBRepository interface {
	DB() *gorm.DB
	ListByUser(userID int64) ([]model.KbKnowledgeBase, error)
	CreateKB(kb *model.KbKnowledgeBase) error
	SaveKB(kb *model.KbKnowledgeBase) error
	BeginKBDelete(id int64, task *model.KbLifecycleTask) error
	DeleteKB(id int64) error
	DeleteKBCascade(kbID int64, documentIDs []int64) error
	FindKBOwned(id, userID int64) (*model.KbKnowledgeBase, error)
	PageDocuments(kbID int64, pageNum, pageSize int) (common.PageResult[model.KbDocument], error)
	CreateDocument(doc *model.KbDocument) error
	CreateDocumentWithBuildIntent(ctx context.Context, doc *model.KbDocument) (*model.AsyncOperation, error)
	CreateDocumentWithBuildIntentOwned(ctx context.Context, userID int64, doc *model.KbDocument) (*model.AsyncOperation, error)
	EnqueueObjectCleanupOperation(ctx context.Context, kbID int64, objectPath string) (*model.AsyncOperation, error)
	CreateBuildIntentForExistingDocument(ctx context.Context, documentID, kbID, version int64) (*model.AsyncOperation, error)
	AdvanceDocumentVersionWithBuildIntent(ctx context.Context, kbID int64) ([]model.AsyncOperation, error)
	BeginDocumentDeleteWithCleanupIntent(ctx context.Context, documentID int64) (*model.AsyncOperation, error)
	DeleteDeletingDocumentCascade(documentID, kbID int64) (bool, error)
	CompleteDocumentDeleteOperation(ctx context.Context, operationID int64, owner string, fenceToken int64, documentID, kbID int64) (bool, error)
	FindDocumentByID(id int64) (*model.KbDocument, error)
	ListActiveDocumentVersions(ctx context.Context, kbID int64) (map[string]int64, error)
	CanDeleteDocumentIndexVersion(ctx context.Context, documentID, kbID, contentVersion int64) (bool, error)
	DeleteDocument(id int64) error
	ListDocumentsByKB(kbID int64) ([]model.KbDocument, error)
	UpdateDocumentStatus(docID int64, status string) error
	UpdateDocumentStatusForVersion(docID, version int64, status string) (bool, error)
	IsDocumentCurrentVersion(docID, version int64) (bool, error)
	CreateEmbeddingTask(task *model.KbChunkTask) error
	StartEmbeddingBuildOperation(ctx context.Context, operationID int64, owner string, fenceToken int64, documentID, kbID, version int64, filePath, fileName string, task *model.KbChunkTask) error
	UpdateEmbeddingTask(taskID int64, values map[string]any) error
	ReplaceEnterpriseRAGMetadata(kbID, documentID, version int64, chunks []model.KbChunkMetadata, entities []model.KbEntity, relations []model.KbRelation) (bool, error)
	CompleteEmbeddingBuild(kbID, documentID, version, taskID int64, chunks []model.KbChunkMetadata, entities []model.KbEntity, relations []model.KbRelation) (bool, error)
	CompleteEmbeddingBuildOperation(ctx context.Context, operationID int64, owner string, fenceToken int64, kbID, documentID, version, taskID int64, chunks []model.KbChunkMetadata, entities []model.KbEntity, relations []model.KbRelation) (bool, error)
	FailEmbeddingBuildOperation(ctx context.Context, operationID int64, owner string, fenceToken int64, documentID, version, taskID int64, lastError string) error
	RecoverInterruptedTasks() (taskRows, docRows int64, err error)
	ReconcileStuck(maxAge time.Duration) (int64, error)
	CreateLifecycleTask(task *model.KbLifecycleTask) error
	ClaimLifecycleTask(taskID int64, owner string, lease time.Duration) (bool, error)
	RenewLifecycleTaskLease(taskID int64, owner string, lease time.Duration) (bool, error)
	FinishLifecycleTask(taskID int64, owner, status, errorMsg string) error
	ListRetryableLifecycleTasks() ([]model.KbLifecycleTask, error)
	IsKBActive(kbID int64) (bool, error)
	IsKBDeleted(kbID int64) (bool, error)
}

type gormKBRepo struct {
	db *gorm.DB
}

func NewKBRepository(db *gorm.DB) KBRepository {
	return &gormKBRepo{db: db}
}

func (r *gormKBRepo) DB() *gorm.DB { return r.db }

func (r *gormKBRepo) ListByUser(userID int64) ([]model.KbKnowledgeBase, error) {
	var kbs []model.KbKnowledgeBase
	err := r.db.Scopes(OwnedScope[model.KbKnowledgeBase](userID)).Order("create_time DESC, id DESC").Find(&kbs).Error
	return kbs, err
}

func (r *gormKBRepo) CreateKB(kb *model.KbKnowledgeBase) error {
	return r.db.Create(kb).Error
}

func (r *gormKBRepo) SaveKB(kb *model.KbKnowledgeBase) error {
	if kb == nil || kb.ID <= 0 {
		return common.ErrConflict("知识库不存在或已被删除")
	}
	res := r.db.Model(kb).
		Select("kb_name", "description", "update_time").
		Where("id = ? AND create_by = ? AND deleted = 0 AND status = ?", kb.ID, kb.CreateBy, model.KBStatusActive).
		Updates(kb)
	if res.Error != nil {
		return res.Error
	}
	if res.RowsAffected == 0 {
		return common.ErrConflict("知识库不存在、正在删除或归属已变更")
	}
	return nil
}

func (r *gormKBRepo) BeginKBDelete(id int64, task *model.KbLifecycleTask) error {
	return r.db.Transaction(func(tx *gorm.DB) error {
		var kb model.KbKnowledgeBase
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).
			Where("id = ? AND deleted = 0", id).
			First(&kb).Error; err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return common.ErrNotFound("knowledge base")
			}
			return err
		}
		if kb.Status != model.KBStatusActive {
			return common.NewBizError(common.CodeConflict, "知识库正在删除")
		}
		res := tx.Model(&model.KbKnowledgeBase{}).
			Where("id = ? AND status = ? AND deleted = 0", id, model.KBStatusActive).
			Update("status", model.KBStatusDeleting)
		if res.Error != nil {
			return res.Error
		}
		if res.RowsAffected != 1 {
			return common.NewBizError(common.CodeConflict, "知识库正在删除")
		}
		return tx.Create(task).Error
	})
}

func (r *gormKBRepo) DeleteKB(id int64) error {
	return r.db.Delete(&model.KbKnowledgeBase{}, id).Error
}

func (r *gormKBRepo) DeleteKBCascade(kbID int64, documentIDs []int64) error {
	return r.db.Transaction(func(tx *gorm.DB) error {
		var kb model.KbKnowledgeBase
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).
			Where("id = ? AND deleted = 0", kbID).
			First(&kb).Error; err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return common.ErrNotFound("knowledge base")
			}
			return err
		}
		if len(documentIDs) == 0 {
			var docCount int64
			if err := tx.Model(&model.KbDocument{}).Where("kb_id = ? AND deleted = 0", kbID).Count(&docCount).Error; err != nil {
				return err
			}
			if docCount > 0 {
				return common.ErrConflict("知识库仍有待清理文档")
			}
		} else {
			for _, value := range []any{&model.KbChunkMetadata{}, &model.KbEntity{}, &model.KbRelation{}} {
				if err := tx.Where("kb_id = ?", kbID).Delete(value).Error; err != nil {
					return err
				}
			}
			if err := tx.Where("document_id IN ?", documentIDs).Delete(&model.KbChunkTask{}).Error; err != nil {
				return err
			}
			if err := tx.Where("kb_id = ?", kbID).Delete(&model.KbDocument{}).Error; err != nil {
				return err
			}
		}
		return tx.Delete(&model.KbKnowledgeBase{}, kbID).Error
	})
}

func (r *gormKBRepo) FindKBOwned(id, userID int64) (*model.KbKnowledgeBase, error) {
	return NewOwnedRepository[model.KbKnowledgeBase](r.db).FindOwned(id, userID, "knowledge base")
}

func (r *gormKBRepo) PageDocuments(kbID int64, pageNum, pageSize int) (common.PageResult[model.KbDocument], error) {
	var docs []model.KbDocument
	q := r.db.Model(&model.KbDocument{}).Where("kb_id = ?", kbID)
	return paginate(q, pageNum, pageSize, "create_time DESC, id DESC", &docs)
}

func (r *gormKBRepo) CreateDocument(doc *model.KbDocument) error {
	return r.db.Create(doc).Error
}

func buildDocumentOperation(doc *model.KbDocument) (*model.AsyncOperation, error) {
	payload, err := json.Marshal(map[string]any{
		"document_id":    fmt.Sprint(doc.ID),
		"file_name":      doc.FileName,
		"file_path":      doc.FilePath,
		"kb_id":          fmt.Sprint(doc.KbID),
		"target_version": doc.DesiredVersion,
	})
	if err != nil {
		return nil, err
	}
	return &model.AsyncOperation{
		AggregateType:  "KB_DOCUMENT",
		AggregateID:    doc.ID,
		OperationType:  model.KBOperationDocumentBuild,
		IdempotencyKey: fmt.Sprintf("kb-document-build:%d:v%d", doc.ID, doc.DesiredVersion),
		Payload:        string(payload),
		MaxAttempts:    1,
		NextRunAt:      time.Now(),
	}, nil
}

func deleteDocumentOperation(doc *model.KbDocument) (*model.AsyncOperation, error) {
	payload, err := json.Marshal(map[string]any{
		"document_id": fmt.Sprint(doc.ID),
		"file_path":   doc.FilePath,
		"kb_id":       fmt.Sprint(doc.KbID),
	})
	if err != nil {
		return nil, err
	}
	return &model.AsyncOperation{
		AggregateType:  "KB_DOCUMENT",
		AggregateID:    doc.ID,
		OperationType:  model.KBOperationDocumentDelete,
		IdempotencyKey: fmt.Sprintf("kb-document-delete:%d", doc.ID),
		Payload:        string(payload),
		MaxAttempts:    3,
		NextRunAt:      time.Now(),
	}, nil
}

func (r *gormKBRepo) CreateDocumentWithBuildIntent(ctx context.Context, doc *model.KbDocument) (*model.AsyncOperation, error) {
	return r.CreateDocumentWithBuildIntentOwned(ctx, 0, doc)
}

func (r *gormKBRepo) CreateDocumentWithBuildIntentOwned(ctx context.Context, userID int64, doc *model.KbDocument) (*model.AsyncOperation, error) {
	var operation *model.AsyncOperation
	err := r.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var kb model.KbKnowledgeBase
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).
			Where("id = ? AND deleted = 0", doc.KbID).
			First(&kb).Error; err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return common.ErrNotFound("knowledge base")
			}
			return err
		}
		if userID > 0 && kb.CreateBy != userID {
			return common.ErrForbidden()
		}
		if kb.Status != model.KBStatusActive {
			return common.NewBizError(common.CodeConflict, "知识库正在删除")
		}
		if doc.DesiredVersion == 0 {
			doc.DesiredVersion = 1
		}
		doc.IndexedVersion = 0
		doc.Status = model.DocStatusPending
		if err := tx.Create(doc).Error; err != nil {
			return err
		}
		var err error
		operation, err = buildDocumentOperation(doc)
		if err != nil {
			return err
		}
		operation, err = CreateOrGetAsyncOperation(ctx, tx, operation)
		return err
	})
	if err != nil {
		return nil, err
	}
	return operation, nil
}

func (r *gormKBRepo) EnqueueObjectCleanupOperation(ctx context.Context, kbID int64, objectPath string) (*model.AsyncOperation, error) {
	payload, err := json.Marshal(map[string]any{
		"kb_id":     strconv.FormatInt(kbID, 10),
		"file_path": objectPath,
	})
	if err != nil {
		return nil, err
	}
	var op *model.AsyncOperation
	err = r.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var createErr error
		op, createErr = CreateOrGetAsyncOperation(ctx, tx, &model.AsyncOperation{
			AggregateType:  "KB_OBJECT",
			AggregateID:    kbID,
			OperationType:  model.KBOperationObjectCleanup,
			IdempotencyKey: fmt.Sprintf("kb-object-cleanup:%d:%s", kbID, objectPath),
			Payload:        string(payload),
			MaxAttempts:    5,
			NextRunAt:      time.Now(),
		})
		return createErr
	})
	return op, err
}

func (r *gormKBRepo) CreateBuildIntentForExistingDocument(ctx context.Context, documentID, kbID, version int64) (*model.AsyncOperation, error) {
	var operation *model.AsyncOperation
	err := r.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var document model.KbDocument
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).
			Where("id = ? AND kb_id = ? AND desired_version = ? AND status <> ?", documentID, kbID, version, model.DocStatusDeleting).
			First(&document).Error; err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return common.ErrConflict("文档构建意图已过期")
			}
			return err
		}
		var err error
		operation, err = buildDocumentOperation(&document)
		if err != nil {
			return err
		}
		operation, err = CreateOrGetAsyncOperation(ctx, tx, operation)
		return err
	})
	return operation, err
}

func (r *gormKBRepo) AdvanceDocumentVersionWithBuildIntent(ctx context.Context, kbID int64) ([]model.AsyncOperation, error) {
	operations := make([]model.AsyncOperation, 0)
	err := r.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var docs []model.KbDocument
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).Where("kb_id = ? AND status <> ?", kbID, model.DocStatusDeleting).Find(&docs).Error; err != nil {
			return err
		}
		for index := range docs {
			doc := &docs[index]
			if err := tx.Model(&model.KbDocument{}).Where("id = ? AND desired_version = ? AND status <> ?", doc.ID, doc.DesiredVersion, model.DocStatusDeleting).
				Updates(map[string]any{"desired_version": gorm.Expr("desired_version + 1"), "status": model.DocStatusPending}).Error; err != nil {
				return err
			}
			// Once superseded, an abandoned build cannot publish. Retire
			// its partial writes without touching the current active version.
			if doc.DesiredVersion > 0 && doc.DesiredVersion != doc.ActiveVersion && doc.Status == model.DocStatusFailed {
				gc, err := newKBIndexGCOperation(doc.ID, doc.KbID, doc.DesiredVersion)
				if err != nil {
					return err
				}
				if _, err = CreateOrGetAsyncOperation(ctx, tx, gc); err != nil {
					return err
				}
			}
			doc.DesiredVersion++
			doc.Status = model.DocStatusPending
			op, err := buildDocumentOperation(doc)
			if err != nil {
				return err
			}
			op, err = CreateOrGetAsyncOperation(ctx, tx, op)
			if err != nil {
				return err
			}
			operations = append(operations, *op)
		}
		return nil
	})
	return operations, err
}

func (r *gormKBRepo) BeginDocumentDeleteWithCleanupIntent(ctx context.Context, documentID int64) (*model.AsyncOperation, error) {
	var operation *model.AsyncOperation
	err := r.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var doc model.KbDocument
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).First(&doc, documentID).Error; err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return common.ErrNotFound("document")
			}
			return err
		}
		if doc.Status == model.DocStatusDeleting {
			var err error
			operation, err = deleteDocumentOperation(&doc)
			if err != nil {
				return err
			}
			operation, err = CreateOrGetAsyncOperation(ctx, tx, operation)
			return err
		}
		if err := tx.Model(&doc).Update("status", model.DocStatusDeleting).Error; err != nil {
			return err
		}
		if err := tx.Model(&model.AsyncOperation{}).
			Where("aggregate_type = ? AND aggregate_id = ? AND operation_type = ? AND status IN ?", "KB_DOCUMENT", documentID, model.KBOperationDocumentBuild, []string{model.AsyncOperationStatusPending, model.AsyncOperationStatusFailed}).
			Updates(map[string]any{"status": model.AsyncOperationStatusCancelled, "finished_at": time.Now()}).Error; err != nil {
			return err
		}
		var err error
		operation, err = deleteDocumentOperation(&doc)
		if err != nil {
			return err
		}
		operation, err = CreateOrGetAsyncOperation(ctx, tx, operation)
		return err
	})
	if err != nil {
		return nil, err
	}
	return operation, nil
}

func (r *gormKBRepo) DeleteDeletingDocumentCascade(documentID, kbID int64) (bool, error) {
	deleted := false
	err := r.db.Transaction(func(tx *gorm.DB) error {
		var document model.KbDocument
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).
			Where("id = ? AND kb_id = ? AND status = ?", documentID, kbID, model.DocStatusDeleting).
			First(&document).Error; err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return nil
			}
			return err
		}
		for _, value := range []any{&model.KbChunkMetadata{}, &model.KbEntity{}, &model.KbRelation{}} {
			if err := tx.Where("kb_id = ? AND document_id = ?", kbID, documentID).Delete(value).Error; err != nil {
				return err
			}
		}
		if err := tx.Where("document_id = ?", documentID).Delete(&model.KbChunkTask{}).Error; err != nil {
			return err
		}
		result := tx.Where("id = ? AND kb_id = ? AND status = ?", documentID, kbID, model.DocStatusDeleting).Delete(&model.KbDocument{})
		if result.Error != nil {
			return result.Error
		}
		deleted = result.RowsAffected == 1
		return nil
	})
	return deleted, err
}

func (r *gormKBRepo) CompleteDocumentDeleteOperation(ctx context.Context, operationID int64, owner string, fenceToken int64, documentID, kbID int64) (bool, error) {
	completed := false
	err := r.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		now := time.Now()
		var operation model.AsyncOperation
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).
			Where("id = ? AND status = ? AND lease_owner = ? AND fence_token = ? AND lease_until > ?", operationID, model.AsyncOperationStatusRunning, owner, fenceToken, now).
			First(&operation).Error; err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return common.ErrConflict("异步操作 lease 已失效")
			}
			return err
		}
		if operation.AggregateType != "KB_DOCUMENT" || operation.AggregateID != documentID || operation.OperationType != model.KBOperationDocumentDelete {
			return common.ErrConflict("文档删除意图与聚合事实不一致")
		}
		var document model.KbDocument
		documentMissing := false
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).
			Where("id = ? AND kb_id = ? AND status = ?", documentID, kbID, model.DocStatusDeleting).
			First(&document).Error; err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				documentMissing = true
			} else {
				return err
			}
		}
		if !documentMissing {
			for _, value := range []any{&model.KbChunkMetadata{}, &model.KbEntity{}, &model.KbRelation{}} {
				if err := tx.Where("kb_id = ? AND document_id = ?", kbID, documentID).Delete(value).Error; err != nil {
					return err
				}
			}
			if err := tx.Where("document_id = ?", documentID).Delete(&model.KbChunkTask{}).Error; err != nil {
				return err
			}
			result := tx.Where("id = ? AND kb_id = ? AND status = ?", documentID, kbID, model.DocStatusDeleting).Delete(&model.KbDocument{})
			if result.Error != nil {
				return result.Error
			}
			if result.RowsAffected != 1 {
				return common.ErrConflict("文档删除意图已过期")
			}
		}
		operationResult := tx.Model(&model.AsyncOperation{}).
			Where("id = ? AND status = ? AND lease_owner = ? AND fence_token = ? AND lease_until > ?", operationID, model.AsyncOperationStatusRunning, owner, fenceToken, now).
			Updates(map[string]any{"status": model.AsyncOperationStatusSucceeded, "result": "{}", "last_error": "", "lease_owner": "", "lease_until": nil, "finished_at": now})
		if operationResult.Error != nil {
			return operationResult.Error
		}
		if operationResult.RowsAffected != 1 {
			return common.ErrConflict("异步操作 lease 已失效")
		}
		completed = true
		return nil
	})
	return completed, err
}

func (r *gormKBRepo) FindDocumentByID(id int64) (*model.KbDocument, error) {
	var doc model.KbDocument
	err := r.db.First(&doc, id).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, common.ErrNotFound("document")
	}
	if err != nil {
		return nil, err
	}
	return &doc, nil
}

type activeDocumentVersionRow struct {
	ID            int64
	ActiveVersion int64
}

func (r *gormKBRepo) ListActiveDocumentVersions(ctx context.Context, kbID int64) (map[string]int64, error) {
	var rows []activeDocumentVersionRow
	if err := r.db.WithContext(ctx).Model(&model.KbDocument{}).
		Select("id, active_version").
		Where("kb_id = ? AND active_version > 0 AND status <> ?", kbID, model.DocStatusDeleting).
		Scan(&rows).Error; err != nil {
		return nil, err
	}
	versions := make(map[string]int64, len(rows))
	for _, row := range rows {
		versions[strconv.FormatInt(row.ID, 10)] = row.ActiveVersion
	}
	return versions, nil
}

func (r *gormKBRepo) CanDeleteDocumentIndexVersion(ctx context.Context, documentID, kbID, contentVersion int64) (bool, error) {
	if contentVersion <= 0 {
		return false, common.ErrConflict("索引版本必须为正数")
	}
	var document model.KbDocument
	err := r.db.WithContext(ctx).Where("id = ?", documentID).First(&document).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return true, nil
	}
	if err != nil {
		return false, err
	}
	if document.KbID != kbID {
		return false, common.ErrConflict("文档与知识库不匹配")
	}
	return document.ActiveVersion != contentVersion, nil
}

func (r *gormKBRepo) DeleteDocument(id int64) error {
	return r.db.Delete(&model.KbDocument{}, id).Error
}

func (r *gormKBRepo) ListDocumentsByKB(kbID int64) ([]model.KbDocument, error) {
	var docs []model.KbDocument
	err := r.db.Where("kb_id = ?", kbID).Find(&docs).Error
	return docs, err
}

func (r *gormKBRepo) UpdateDocumentStatus(docID int64, status string) error {
	return r.db.Model(&model.KbDocument{}).Where("id = ? AND status <> ?", docID, model.DocStatusDeleting).Update("status", status).Error
}

func (r *gormKBRepo) UpdateDocumentStatusForVersion(docID, version int64, status string) (bool, error) {
	result := r.db.Model(&model.KbDocument{}).
		Where("id = ? AND desired_version = ? AND status <> ?", docID, version, model.DocStatusDeleting).
		Update("status", status)
	return result.RowsAffected == 1, result.Error
}

func (r *gormKBRepo) IsDocumentCurrentVersion(docID, version int64) (bool, error) {
	var count int64
	err := r.db.Model(&model.KbDocument{}).
		Where("id = ? AND desired_version = ? AND status <> ?", docID, version, model.DocStatusDeleting).
		Count(&count).Error
	return count == 1, err
}

func (r *gormKBRepo) CreateEmbeddingTask(task *model.KbChunkTask) error {
	return r.db.Create(task).Error
}

var ErrBuildAlreadyDispatched = errors.New("embedding build already dispatched")

type buildReservation struct {
	Fence   int64 `json:"fence"`
	Task    int64 `json:"task"`
	Version int64 `json:"version"`
}

func (r *gormKBRepo) StartEmbeddingBuildOperation(ctx context.Context, operationID int64, owner string, fenceToken int64, documentID, kbID, version int64, filePath, fileName string, task *model.KbChunkTask) error {
	return r.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		now := time.Now()
		var operation model.AsyncOperation
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).
			Where("id = ? AND status = ? AND lease_owner = ? AND fence_token = ? AND lease_until > ?", operationID, model.AsyncOperationStatusRunning, owner, fenceToken, now).
			First(&operation).Error; err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return common.ErrConflict("异步操作 lease 已失效")
			}
			return err
		}
		// Reserve once per operation under the lease lock. A new build must
		// advance desired_version instead of reusing a possibly live namespace.
		if operation.AggregateID != documentID || operation.OperationType != model.KBOperationDocumentBuild {
			return common.ErrConflict("构建意图不匹配")
		}
		if operation.Result != "" && operation.Result != "{}" {
			var prior buildReservation
			if json.Unmarshal([]byte(operation.Result), &prior) == nil && prior.Fence == fenceToken {
				return ErrBuildAlreadyDispatched
			}
			return common.ErrConflict("构建已投递，请使用新版本重建")
		}
		documentResult := tx.Model(&model.KbDocument{}).
			Where("id = ? AND kb_id = ? AND desired_version = ? AND active_version <> ? AND status <> ? AND file_path = ? AND file_name = ?", documentID, kbID, version, version, model.DocStatusDeleting, filePath, fileName).
			Update("status", model.DocStatusProcessing)
		if documentResult.Error != nil {
			return documentResult.Error
		}
		if documentResult.RowsAffected != 1 {
			return common.ErrConflict("文档构建状态已变更")
		}
		if err := tx.Create(task).Error; err != nil {
			return err
		}
		marker, err := json.Marshal(buildReservation{Fence: fenceToken, Task: task.ID, Version: version})
		if err != nil {
			return err
		}
		return tx.Model(&operation).Update("result", string(marker)).Error
	})
}

func (r *gormKBRepo) UpdateEmbeddingTask(taskID int64, values map[string]any) error {
	return r.db.Model(&model.KbChunkTask{}).Where("id = ?", taskID).Updates(values).Error
}

func (r *gormKBRepo) ReplaceEnterpriseRAGMetadata(kbID, documentID, version int64, chunks []model.KbChunkMetadata, entities []model.KbEntity, relations []model.KbRelation) (bool, error) {
	updated := false
	err := r.db.Transaction(func(tx *gorm.DB) error {
		var document model.KbDocument
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).
			Where("id = ? AND kb_id = ? AND desired_version = ? AND status <> ?", documentID, kbID, version, model.DocStatusDeleting).
			First(&document).Error; err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return nil
			}
			return err
		}
		var kb model.KbKnowledgeBase
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).Where("id = ? AND status = ?", kbID, model.KBStatusActive).First(&kb).Error; err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return common.NewBizError(common.CodeConflict, "知识库正在删除")
			}
			return err
		}
		if err := tx.Where("kb_id = ? AND document_id = ?", kbID, documentID).Delete(&model.KbChunkMetadata{}).Error; err != nil {
			return err
		}
		if err := tx.Where("kb_id = ? AND document_id = ?", kbID, documentID).Delete(&model.KbEntity{}).Error; err != nil {
			return err
		}
		if err := tx.Where("kb_id = ? AND document_id = ?", kbID, documentID).Delete(&model.KbRelation{}).Error; err != nil {
			return err
		}
		if len(chunks) > 0 {
			if err := tx.Create(&chunks).Error; err != nil {
				return err
			}
		}
		if len(entities) > 0 {
			if err := tx.Create(&entities).Error; err != nil {
				return err
			}
		}
		if len(relations) > 0 {
			if err := tx.Create(&relations).Error; err != nil {
				return err
			}
		}
		updated = true
		return nil
	})
	return updated, err
}

func (r *gormKBRepo) CompleteEmbeddingBuild(kbID, documentID, version, taskID int64, chunks []model.KbChunkMetadata, entities []model.KbEntity, relations []model.KbRelation) (bool, error) {
	return r.completeEmbeddingBuild(context.Background(), 0, "", 0, kbID, documentID, version, taskID, chunks, entities, relations)
}

func (r *gormKBRepo) CompleteEmbeddingBuildOperation(ctx context.Context, operationID int64, owner string, fenceToken int64, kbID, documentID, version, taskID int64, chunks []model.KbChunkMetadata, entities []model.KbEntity, relations []model.KbRelation) (bool, error) {
	return r.completeEmbeddingBuild(ctx, operationID, owner, fenceToken, kbID, documentID, version, taskID, chunks, entities, relations)
}

type kbIndexGCOperationPayload struct {
	DocumentID     string `json:"document_id"`
	KBID           string `json:"kb_id"`
	ContentVersion int64  `json:"content_version"`
}

func newKBIndexGCOperation(documentID, kbID, version int64) (*model.AsyncOperation, error) {
	payload, err := json.Marshal(kbIndexGCOperationPayload{
		DocumentID:     strconv.FormatInt(documentID, 10),
		KBID:           strconv.FormatInt(kbID, 10),
		ContentVersion: version,
	})
	if err != nil {
		return nil, err
	}
	return &model.AsyncOperation{
		AggregateType:  "KB_DOCUMENT",
		AggregateID:    documentID,
		OperationType:  model.KBOperationDocumentIndexGC,
		IdempotencyKey: fmt.Sprintf("kb-document-index-gc:%d:v%d", documentID, version),
		Payload:        string(payload),
		Status:         model.AsyncOperationStatusPending,
		MaxAttempts:    3,
		NextRunAt:      time.Now(),
	}, nil
}

func (r *gormKBRepo) completeEmbeddingBuild(ctx context.Context, operationID int64, owner string, fenceToken int64, kbID, documentID, version, taskID int64, chunks []model.KbChunkMetadata, entities []model.KbEntity, relations []model.KbRelation) (bool, error) {
	completed := false
	err := r.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if operationID > 0 {
			var operation model.AsyncOperation
			if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).
				Where("id = ? AND status = ? AND lease_owner = ? AND fence_token = ? AND lease_until > ?", operationID, model.AsyncOperationStatusRunning, owner, fenceToken, time.Now()).
				First(&operation).Error; err != nil {
				if errors.Is(err, gorm.ErrRecordNotFound) {
					return common.ErrConflict("异步操作 lease 已失效")
				}
				return err
			}
			if operation.Result != "" && operation.Result != "{}" {
				var marker buildReservation
				if json.Unmarshal([]byte(operation.Result), &marker) != nil || marker != (buildReservation{Fence: fenceToken, Task: taskID, Version: version}) || operation.AggregateID != documentID {
					return common.ErrConflict("构建代次不匹配")
				}
			}
		}
		var document model.KbDocument
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).
			Where("id = ? AND kb_id = ? AND desired_version = ? AND status <> ?", documentID, kbID, version, model.DocStatusDeleting).
			First(&document).Error; err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return nil
			}
			return err
		}
		var kb model.KbKnowledgeBase
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).
			Where("id = ? AND status = ?", kbID, model.KBStatusActive).
			First(&kb).Error; err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return nil
			}
			return err
		}
		if len(chunks) == 0 {
			return common.ErrConflict("不可发布空索引")
		}
		for _, value := range []any{&model.KbChunkMetadata{}, &model.KbEntity{}, &model.KbRelation{}} {
			if err := tx.Where("kb_id = ? AND document_id = ?", kbID, documentID).Delete(value).Error; err != nil {
				return err
			}
		}
		if err := tx.Create(&chunks).Error; err != nil {
			return err
		}
		if len(entities) > 0 {
			if err := tx.Create(&entities).Error; err != nil {
				return err
			}
		}
		if len(relations) > 0 {
			if err := tx.Create(&relations).Error; err != nil {
				return err
			}
		}
		documentResult := tx.Model(&model.KbDocument{}).
			Where("id = ? AND kb_id = ? AND desired_version = ? AND status <> ?", documentID, kbID, version, model.DocStatusDeleting).
			Updates(map[string]any{"indexed_version": version, "active_version": version, "status": model.DocStatusDone})
		if documentResult.Error != nil {
			return documentResult.Error
		}
		if documentResult.RowsAffected != 1 {
			return common.ErrConflict("文档构建状态已变更")
		}
		if taskID > 0 {
			taskResult := tx.Model(&model.KbChunkTask{}).Where("id = ? AND document_id = ? AND task_status = ?", taskID, documentID, model.TaskStatusRunning).
				Updates(map[string]any{"task_status": model.TaskStatusSuccess, "error_msg": ""})
			if taskResult.Error != nil {
				return taskResult.Error
			}
			if taskResult.RowsAffected != 1 {
				return common.ErrConflict("嵌入任务状态已变更")
			}
		}
		if operationID > 0 {
			operationResult := tx.Model(&model.AsyncOperation{}).
				Where("id = ? AND status = ? AND lease_owner = ? AND fence_token = ? AND lease_until > ?", operationID, model.AsyncOperationStatusRunning, owner, fenceToken, time.Now()).
				Updates(map[string]any{"status": model.AsyncOperationStatusSucceeded, "result": "{}", "last_error": "", "lease_owner": "", "lease_until": nil, "finished_at": time.Now()})
			if operationResult.Error != nil {
				return operationResult.Error
			}
			if operationResult.RowsAffected != 1 {
				return common.ErrConflict("异步操作 lease 已失效")
			}
			if document.ActiveVersion > 0 && document.ActiveVersion != version {
				gcOperation, err := newKBIndexGCOperation(documentID, kbID, document.ActiveVersion)
				if err != nil {
					return err
				}
				if _, err := CreateOrGetAsyncOperation(ctx, tx, gcOperation); err != nil {
					return err
				}
			}
		}
		completed = true
		return nil
	})
	return completed, err
}

func (r *gormKBRepo) FailEmbeddingBuildOperation(ctx context.Context, operationID int64, owner string, fenceToken int64, documentID, version, taskID int64, lastError string) error {
	return r.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		now := time.Now()
		operationResult := tx.Model(&model.AsyncOperation{}).
			Where("id = ? AND status = ? AND lease_owner = ? AND fence_token = ? AND lease_until > ?", operationID, model.AsyncOperationStatusRunning, owner, fenceToken, now).
			Updates(map[string]any{"status": model.AsyncOperationStatusFailed, "last_error": lastError, "lease_owner": "", "lease_until": nil, "finished_at": now})
		if operationResult.Error != nil {
			return operationResult.Error
		}
		if operationResult.RowsAffected != 1 {
			return common.ErrConflict("异步操作 lease 已失效")
		}
		var doc model.KbDocument
		docErr := tx.Clauses(clause.Locking{Strength: "UPDATE"}).Where("id = ?", documentID).First(&doc).Error
		if docErr != nil && !errors.Is(docErr, gorm.ErrRecordNotFound) {
			return docErr
		}
		if docErr == nil && doc.DesiredVersion == version && doc.Status != model.DocStatusDeleting {
			if err := tx.Model(&model.KbDocument{}).
				Where("id = ? AND desired_version = ? AND status <> ?", documentID, version, model.DocStatusDeleting).
				Update("status", model.DocStatusFailed).Error; err != nil {
				return err
			}
		}
		if taskID > 0 {
			if err := tx.Model(&model.KbChunkTask{}).
				Where("id = ? AND document_id = ? AND task_status = ?", taskID, documentID, model.TaskStatusRunning).
				Updates(map[string]any{"task_status": model.TaskStatusFailed, "error_msg": lastError}).Error; err != nil {
				return err
			}
		}
		return nil
	})
}

func (r *gormKBRepo) RecoverInterruptedTasks() (int64, int64, error) {
	taskRes := r.db.Model(&model.KbChunkTask{}).
		Where("task_status = ?", model.TaskStatusRunning).
		Updates(map[string]any{"task_status": model.TaskStatusFailed, "error_msg": "service restarted; task interrupted"})
	if taskRes.Error != nil {
		return 0, 0, taskRes.Error
	}
	docRes := r.db.Model(&model.KbDocument{}).
		Where("status = ?", model.DocStatusProcessing).
		Update("status", model.DocStatusFailed)
	if docRes.Error != nil {
		return taskRes.RowsAffected, 0, docRes.Error
	}
	return taskRes.RowsAffected, docRes.RowsAffected, nil
}

func (r *gormKBRepo) ReconcileStuck(maxAge time.Duration) (int64, error) {
	now := time.Now()
	cutoff := now.Add(-maxAge)
	activeBuild := r.db.Model(&model.AsyncOperation{}).
		Select("1").
		Where("async_operation.aggregate_id = kb_document.id").
		Where("async_operation.aggregate_type = ? AND async_operation.operation_type = ?", "KB_DOCUMENT", model.KBOperationDocumentBuild).
		Where("async_operation.status = ? AND async_operation.lease_until > ?", model.AsyncOperationStatusRunning, now)
	docRes := r.db.Model(&model.KbDocument{}).
		Where("status = ? AND update_time < ?", model.DocStatusProcessing, cutoff).
		Where("NOT EXISTS (?)", activeBuild).
		Update("status", model.DocStatusFailed)
	if docRes.Error != nil {
		return 0, docRes.Error
	}
	activeTaskBuild := r.db.Model(&model.AsyncOperation{}).
		Select("1").
		Where("async_operation.aggregate_id = kb_chunk_task.document_id").
		Where("async_operation.aggregate_type = ? AND async_operation.operation_type = ?", "KB_DOCUMENT", model.KBOperationDocumentBuild).
		Where("async_operation.status = ? AND async_operation.lease_until > ?", model.AsyncOperationStatusRunning, now)
	taskRes := r.db.Model(&model.KbChunkTask{}).
		Where("task_status = ? AND update_time < ?", model.TaskStatusRunning, cutoff).
		Where("NOT EXISTS (?)", activeTaskBuild).
		Updates(map[string]any{"task_status": model.TaskStatusFailed, "error_msg": "task timed out; reconciled as failed"})
	if taskRes.Error != nil {
		return docRes.RowsAffected, taskRes.Error
	}
	return docRes.RowsAffected, nil
}

func (r *gormKBRepo) CreateLifecycleTask(task *model.KbLifecycleTask) error {
	return r.db.Create(task).Error
}

func (r *gormKBRepo) ClaimLifecycleTask(taskID int64, owner string, lease time.Duration) (bool, error) {
	now := time.Now()
	res := r.db.Model(&model.KbLifecycleTask{}).Where("id = ? AND (status IN ? OR (status = ? AND lease_until < ?))", taskID, []string{model.TaskStatusPending, model.TaskStatusFailed}, model.TaskStatusRunning, now).
		Updates(map[string]any{"status": model.TaskStatusRunning, "error_msg": "", "attempts": gorm.Expr("attempts + 1"), "lease_owner": owner, "lease_until": now.Add(lease)})
	return res.RowsAffected == 1, res.Error
}

func (r *gormKBRepo) RenewLifecycleTaskLease(taskID int64, owner string, lease time.Duration) (bool, error) {
	res := r.db.Model(&model.KbLifecycleTask{}).Where("id = ? AND status = ? AND lease_owner = ?", taskID, model.TaskStatusRunning, owner).Update("lease_until", time.Now().Add(lease))
	return res.RowsAffected == 1, res.Error
}

func (r *gormKBRepo) FinishLifecycleTask(taskID int64, owner, status, errorMsg string) error {
	res := r.db.Model(&model.KbLifecycleTask{}).Where("id = ? AND status = ? AND lease_owner = ?", taskID, model.TaskStatusRunning, owner).
		Updates(map[string]any{"status": status, "error_msg": errorMsg, "lease_owner": "", "lease_until": nil})
	if res.Error != nil {
		return res.Error
	}
	if res.RowsAffected != 1 {
		return common.NewBizError(common.CodeConflict, "任务租约已失效")
	}
	return nil
}

func (r *gormKBRepo) ListRetryableLifecycleTasks() ([]model.KbLifecycleTask, error) {
	var tasks []model.KbLifecycleTask
	err := r.db.Where("status IN ? OR (status = ? AND lease_until < ?)", []string{model.TaskStatusPending, model.TaskStatusFailed}, model.TaskStatusRunning, time.Now()).
		Order("id ASC").Find(&tasks).Error
	return tasks, err
}

func (r *gormKBRepo) IsKBDeleted(kbID int64) (bool, error) {
	var count int64
	err := r.db.Unscoped().Model(&model.KbKnowledgeBase{}).Where("id = ? AND deleted <> 0", kbID).Count(&count).Error
	return count == 1, err
}

func (r *gormKBRepo) IsKBActive(kbID int64) (bool, error) {
	var count int64
	err := r.db.Model(&model.KbKnowledgeBase{}).Where("id = ? AND status = ?", kbID, model.KBStatusActive).Count(&count).Error
	return count == 1, err
}
