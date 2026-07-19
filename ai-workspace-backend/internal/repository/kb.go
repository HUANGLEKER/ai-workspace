package repository

import (
	"errors"
	"time"

	"gorm.io/gorm"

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
	FindDocumentByID(id int64) (*model.KbDocument, error)
	DeleteDocument(id int64) error
	ListDocumentsByKB(kbID int64) ([]model.KbDocument, error)
	UpdateDocumentStatus(docID int64, status string) error
	CreateEmbeddingTask(task *model.KbChunkTask) error
	UpdateEmbeddingTask(taskID int64, values map[string]any) error
	ReplaceEnterpriseRAGMetadata(kbID, documentID int64, chunks []model.KbChunkMetadata, entities []model.KbEntity, relations []model.KbRelation) error
	RecoverInterruptedTasks() (taskRows, docRows int64, err error)
	ReconcileStuck(maxAge time.Duration) (int64, error)
	CreateLifecycleTask(task *model.KbLifecycleTask) error
	ClaimLifecycleTask(taskID int64) (bool, error)
	FinishLifecycleTask(taskID int64, status, errorMsg string) error
	ListRetryableLifecycleTasks() ([]model.KbLifecycleTask, error)
	HasActiveDeleteTask(kbID int64) (bool, error)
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
	err := r.db.Scopes(OwnedScope[model.KbKnowledgeBase](userID)).Order("create_time DESC").Find(&kbs).Error
	return kbs, err
}

func (r *gormKBRepo) CreateKB(kb *model.KbKnowledgeBase) error {
	return r.db.Create(kb).Error
}

func (r *gormKBRepo) SaveKB(kb *model.KbKnowledgeBase) error {
	return r.db.Save(kb).Error
}

func (r *gormKBRepo) BeginKBDelete(id int64, task *model.KbLifecycleTask) error {
	return r.db.Transaction(func(tx *gorm.DB) error {
		res := tx.Model(&model.KbKnowledgeBase{}).Where("id = ? AND status = ?", id, model.KBStatusActive).Update("status", model.KBStatusDeleting)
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
		if len(documentIDs) > 0 {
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
	return paginate(q, pageNum, pageSize, "create_time DESC", &docs)
}

func (r *gormKBRepo) CreateDocument(doc *model.KbDocument) error {
	return r.db.Create(doc).Error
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

func (r *gormKBRepo) DeleteDocument(id int64) error {
	return r.db.Delete(&model.KbDocument{}, id).Error
}

func (r *gormKBRepo) ListDocumentsByKB(kbID int64) ([]model.KbDocument, error) {
	var docs []model.KbDocument
	err := r.db.Where("kb_id = ?", kbID).Find(&docs).Error
	return docs, err
}

func (r *gormKBRepo) UpdateDocumentStatus(docID int64, status string) error {
	return r.db.Model(&model.KbDocument{}).Where("id = ?", docID).Update("status", status).Error
}

func (r *gormKBRepo) CreateEmbeddingTask(task *model.KbChunkTask) error {
	return r.db.Create(task).Error
}

func (r *gormKBRepo) UpdateEmbeddingTask(taskID int64, values map[string]any) error {
	return r.db.Model(&model.KbChunkTask{}).Where("id = ?", taskID).Updates(values).Error
}

func (r *gormKBRepo) ReplaceEnterpriseRAGMetadata(kbID, documentID int64, chunks []model.KbChunkMetadata, entities []model.KbEntity, relations []model.KbRelation) error {
	return r.db.Transaction(func(tx *gorm.DB) error {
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
	cutoff := time.Now().Add(-maxAge)
	docRes := r.db.Model(&model.KbDocument{}).
		Where("status = ? AND update_time < ?", model.DocStatusProcessing, cutoff).
		Update("status", model.DocStatusFailed)
	if docRes.Error != nil {
		return 0, docRes.Error
	}
	taskRes := r.db.Model(&model.KbChunkTask{}).
		Where("task_status = ? AND update_time < ?", model.TaskStatusRunning, cutoff).
		Updates(map[string]any{"task_status": model.TaskStatusFailed, "error_msg": "task timed out; reconciled as failed"})
	if taskRes.Error != nil {
		return docRes.RowsAffected, taskRes.Error
	}
	return docRes.RowsAffected, nil
}

func (r *gormKBRepo) CreateLifecycleTask(task *model.KbLifecycleTask) error {
	return r.db.Create(task).Error
}

func (r *gormKBRepo) ClaimLifecycleTask(taskID int64) (bool, error) {
	leaseCutoff := time.Now().Add(-10 * time.Minute)
	res := r.db.Model(&model.KbLifecycleTask{}).Where("id = ? AND (status IN ? OR (status = ? AND update_time < ?))", taskID, []string{model.TaskStatusPending, model.TaskStatusFailed}, model.TaskStatusRunning, leaseCutoff).
		Updates(map[string]any{"status": model.TaskStatusRunning, "error_msg": "", "attempts": gorm.Expr("attempts + 1")})
	return res.RowsAffected == 1, res.Error
}

func (r *gormKBRepo) FinishLifecycleTask(taskID int64, status, errorMsg string) error {
	return r.db.Model(&model.KbLifecycleTask{}).Where("id = ? AND status = ?", taskID, model.TaskStatusRunning).
		Updates(map[string]any{"status": status, "error_msg": errorMsg}).Error
}

func (r *gormKBRepo) ListRetryableLifecycleTasks() ([]model.KbLifecycleTask, error) {
	var tasks []model.KbLifecycleTask
	leaseCutoff := time.Now().Add(-10 * time.Minute)
	err := r.db.Where("status IN ? OR (status = ? AND update_time < ?)", []string{model.TaskStatusPending, model.TaskStatusFailed}, model.TaskStatusRunning, leaseCutoff).
		Order("id ASC").Find(&tasks).Error
	return tasks, err
}

func (r *gormKBRepo) HasActiveDeleteTask(kbID int64) (bool, error) {
	var count int64
	err := r.db.Model(&model.KbLifecycleTask{}).Where("kb_id = ? AND task_type = ? AND status <> ?", kbID, model.KBTaskTypeDelete, model.TaskStatusSuccess).Count(&count).Error
	return count > 0, err
}
