package repository

import (
	"github.com/aiworkspace/backend/internal/common"
	"github.com/aiworkspace/backend/internal/model"
	"gorm.io/gorm"
)

type FileRepository interface {
	Create(info *model.FileInfo) error
	FindOwned(id, userID int64) (*model.FileInfo, error)
	DeleteByID(id int64) error
	PageList(userID int64, pageNum, pageSize int, fileName string) (common.PageResult[model.FileInfo], error)
}

type gormFileRepo struct {
	db *gorm.DB
}

func NewFileRepository(db *gorm.DB) FileRepository {
	return &gormFileRepo{db: db}
}

func (r *gormFileRepo) Create(info *model.FileInfo) error {
	return r.db.Create(info).Error
}

func (r *gormFileRepo) FindOwned(id, userID int64) (*model.FileInfo, error) {
	return NewOwnedRepository[model.FileInfo](r.db).FindOwned(id, userID, "file")
}

func (r *gormFileRepo) DeleteByID(id int64) error {
	return r.db.Delete(&model.FileInfo{}, id).Error
}

func (r *gormFileRepo) PageList(userID int64, pageNum, pageSize int, fileName string) (common.PageResult[model.FileInfo], error) {
	var files []model.FileInfo
	q := r.db.Model(&model.FileInfo{}).Scopes(OwnedScope[model.FileInfo](userID))
	if fileName != "" {
		q = q.Where("file_name "+likeOp(r.db)+" ?", "%"+fileName+"%")
	}
	return paginate(q, pageNum, pageSize, "create_time DESC, id DESC", &files)
}
