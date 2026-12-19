package repository

import (
	"github.com/aiworkspace/backend/internal/common"
	"gorm.io/gorm"
)

func paginate[T any](q *gorm.DB, pageNum, pageSize int, order string, out *[]T) (common.PageResult[T], error) {
	var total int64
	if err := q.Count(&total).Error; err != nil {
		return common.PageResult[T]{}, err
	}
	pg := common.PageQuery{PageNum: pageNum, PageSize: pageSize}
	pg.Normalize()
	if order != "" {
		q = q.Order(order)
	}
	if err := q.Offset(pg.Offset()).Limit(pg.PageSize).Find(out).Error; err != nil {
		return common.PageResult[T]{}, err
	}
	return common.PageResult[T]{Total: total, PageNum: pg.PageNum, PageSize: pg.PageSize, List: *out}, nil
}

// likeOp returns ILIKE on PostgreSQL (case-insensitive) and LIKE on SQLite unit tests.
func likeOp(db *gorm.DB) string {
	if db != nil && db.Dialector != nil && db.Dialector.Name() == "postgres" {
		return "ILIKE"
	}
	return "LIKE"
}
