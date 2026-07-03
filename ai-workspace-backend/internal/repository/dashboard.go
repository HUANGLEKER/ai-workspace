package repository

import (
	"time"

	"gorm.io/gorm"

	"github.com/aiworkspace/backend/internal/model"
)

type DashboardRepository interface {
	CountTodaySessions(userID int64, start time.Time) (int64, error)
	CountKnowledgeBases(userID int64) (int64, error)
	KnowledgeBaseIDs(userID int64) ([]int64, error)
	CountDocumentsByKBIDs(kbIDs []int64) (int64, error)
	CountFiles(userID int64) (int64, error)
}

type gormDashboardRepo struct {
	db *gorm.DB
}

func NewDashboardRepository(db *gorm.DB) DashboardRepository {
	return &gormDashboardRepo{db: db}
}

func (r *gormDashboardRepo) CountTodaySessions(userID int64, start time.Time) (int64, error) {
	var count int64
	err := r.db.Model(&model.ChatSession{}).
		Scopes(OwnedScope[model.ChatSession](userID)).
		Where("create_time >= ?", start).
		Count(&count).Error
	return count, err
}

func (r *gormDashboardRepo) CountKnowledgeBases(userID int64) (int64, error) {
	var count int64
	err := r.db.Model(&model.KbKnowledgeBase{}).
		Scopes(OwnedScope[model.KbKnowledgeBase](userID)).
		Count(&count).Error
	return count, err
}

func (r *gormDashboardRepo) KnowledgeBaseIDs(userID int64) ([]int64, error) {
	var kbIDs []int64
	err := r.db.Model(&model.KbKnowledgeBase{}).
		Scopes(OwnedScope[model.KbKnowledgeBase](userID)).
		Pluck("id", &kbIDs).Error
	return kbIDs, err
}

func (r *gormDashboardRepo) CountDocumentsByKBIDs(kbIDs []int64) (int64, error) {
	if len(kbIDs) == 0 {
		return 0, nil
	}
	var count int64
	err := r.db.Model(&model.KbDocument{}).Where("kb_id IN ?", kbIDs).Count(&count).Error
	return count, err
}

func (r *gormDashboardRepo) CountFiles(userID int64) (int64, error) {
	var count int64
	err := r.db.Model(&model.FileInfo{}).
		Scopes(OwnedScope[model.FileInfo](userID)).
		Count(&count).Error
	return count, err
}
