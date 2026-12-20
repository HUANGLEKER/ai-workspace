package repository

import (
	"github.com/aiworkspace/backend/internal/common"
	"github.com/aiworkspace/backend/internal/model"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

type MemoryQuery struct {
	PageNum    int
	PageSize   int
	Keyword    string
	MemoryType string
	ScopeType  string
	Status     *int8
}

type MemoryRepository interface {
	ListCandidatesOwned(userID int64, ids []int64) ([]model.MemoryItem, error)
	Page(userID int64, query MemoryQuery) (*common.PageResult[model.MemoryItem], error)
	FindOwned(id, userID int64) (*model.MemoryItem, error)
	Create(item *model.MemoryItem) error
	SetStatusOwned(id, userID int64, status int8) (*model.MemoryItem, error)
	Save(item *model.MemoryItem) error
	DeleteByID(id int64) error
	CreateEmbeddingTask(task *model.MemoryEmbeddingTask) error
	UpdateEmbeddingTask(task *model.MemoryEmbeddingTask) error
	LatestEmbeddingTask(memoryID int64) (*model.MemoryEmbeddingTask, error)
}

func (r *memoryRepo) ListCandidatesOwned(userID int64, ids []int64) ([]model.MemoryItem, error) {
	items := make([]model.MemoryItem, 0)
	if len(ids) == 0 {
		return items, nil
	}
	err := r.db.Where("user_id = ? AND id IN ?", userID, ids).Find(&items).Error
	return items, err
}

type memoryRepo struct {
	repo OwnedRepository[model.MemoryItem]
	db   *gorm.DB
}

func NewMemoryRepository(db *gorm.DB) MemoryRepository {
	return &memoryRepo{repo: NewOwnedRepository[model.MemoryItem](db), db: db}
}

func (r *memoryRepo) Page(userID int64, query MemoryQuery) (*common.PageResult[model.MemoryItem], error) {
	if query.PageNum <= 0 {
		query.PageNum = 1
	}
	if query.PageSize <= 0 || query.PageSize > 100 {
		query.PageSize = 10
	}
	q := r.db.Model(&model.MemoryItem{}).Where("user_id = ?", userID)
	if query.Keyword != "" {
		like := "%" + query.Keyword + "%"
		op := likeOp(r.db)
		q = q.Where("title "+op+" ? OR content "+op+" ?", like, like)
	}
	if query.MemoryType != "" {
		q = q.Where("memory_type = ?", query.MemoryType)
	}
	if query.ScopeType != "" {
		q = q.Where("scope_type = ?", query.ScopeType)
	}
	if query.Status != nil {
		q = q.Where("status = ?", *query.Status)
	}
	var total int64
	if err := q.Count(&total).Error; err != nil {
		return nil, err
	}
	var list []model.MemoryItem
	err := q.Order("create_time DESC, id DESC").
		Offset((query.PageNum - 1) * query.PageSize).
		Limit(query.PageSize).
		Find(&list).Error
	if err != nil {
		return nil, err
	}
	return &common.PageResult[model.MemoryItem]{
		Total: total, PageNum: query.PageNum, PageSize: query.PageSize, List: list,
	}, nil
}

func (r *memoryRepo) FindOwned(id, userID int64) (*model.MemoryItem, error) {
	return r.repo.FindOwned(id, userID, "memory")
}

func (r *memoryRepo) Create(item *model.MemoryItem) error { return r.repo.Create(item) }
func (r *memoryRepo) Save(item *model.MemoryItem) error   { return r.repo.Save(item) }
func (r *memoryRepo) DeleteByID(id int64) error           { return r.repo.DeleteByID(id) }

func (r *memoryRepo) CreateEmbeddingTask(task *model.MemoryEmbeddingTask) error {
	return r.db.Create(task).Error
}

func (r *memoryRepo) UpdateEmbeddingTask(task *model.MemoryEmbeddingTask) error {
	if task == nil || task.ID <= 0 {
		return common.ErrConflict("记忆嵌入任务不存在或已被删除")
	}
	res := r.db.Model(task).
		Select("*").
		Omit("id", "create_time", "deleted").
		Where("id = ? AND deleted = 0", task.ID).
		Updates(task)
	if res.Error != nil {
		return res.Error
	}
	if res.RowsAffected == 0 {
		return common.ErrConflict("记忆嵌入任务不存在或已被删除")
	}
	return nil
}

func (r *memoryRepo) LatestEmbeddingTask(memoryID int64) (*model.MemoryEmbeddingTask, error) {
	var task model.MemoryEmbeddingTask
	err := r.db.Where("memory_id = ?", memoryID).Order("id DESC").First(&task).Error
	if err != nil {
		return nil, err
	}
	return &task, nil
}

func (r *memoryRepo) SetStatusOwned(id, userID int64, status int8) (*model.MemoryItem, error) {
	var item model.MemoryItem
	result := r.db.Model(&item).Clauses(clause.Returning{}).Where("id = ? AND user_id = ?", id, userID).Update("status", status)
	if result.Error != nil {
		return nil, result.Error
	}
	if result.RowsAffected == 0 {
		if _, err := r.FindOwned(id, userID); err != nil {
			return nil, err
		}
		return nil, common.ErrNotFound("memory")
	}
	return &item, nil
}
