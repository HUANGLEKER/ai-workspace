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
	CountAgents(userID int64) (int64, error)
	RecentChats(userID int64, limit int) ([]model.ChatSession, error)
	RecentKnowledgeBases(userID int64, limit int) ([]model.KbKnowledgeBase, error)
	RecentWorkflows(userID int64, limit int) ([]model.Workflow, error)
	RecentAgents(userID int64, limit int) ([]model.Agent, error)
	CountAllTodaySessions(start time.Time) (int64, error)
	CountAllKnowledgeBases() (int64, error)
	CountAllDocuments() (int64, error)
	CountAllFiles() (int64, error)
}

func (r *gormDashboardRepo) CountAgents(userID int64) (int64, error) {
	var count int64
	err := r.db.Model(&model.Agent{}).Scopes(OwnedScope[model.Agent](userID)).Count(&count).Error
	return count, err
}

func (r *gormDashboardRepo) RecentChats(userID int64, limit int) (items []model.ChatSession, err error) {
	err = r.db.Scopes(OwnedScope[model.ChatSession](userID)).Order("update_time DESC").Limit(limit).Find(&items).Error
	return
}
func (r *gormDashboardRepo) RecentKnowledgeBases(userID int64, limit int) (items []model.KbKnowledgeBase, err error) {
	err = r.db.Scopes(OwnedScope[model.KbKnowledgeBase](userID)).Order("update_time DESC").Limit(limit).Find(&items).Error
	return
}
func (r *gormDashboardRepo) RecentWorkflows(userID int64, limit int) (items []model.Workflow, err error) {
	err = r.db.Scopes(OwnedScope[model.Workflow](userID)).Order("update_time DESC").Limit(limit).Find(&items).Error
	return
}
func (r *gormDashboardRepo) RecentAgents(userID int64, limit int) (items []model.Agent, err error) {
	err = r.db.Scopes(OwnedScope[model.Agent](userID)).Order("update_time DESC").Limit(limit).Find(&items).Error
	return
}

type gormDashboardRepo struct {
	db *gorm.DB
}

func NewDashboardRepository(db *gorm.DB) DashboardRepository {
	return &gormDashboardRepo{db: db}
}

func (r *gormDashboardRepo) CountAllTodaySessions(start time.Time) (int64, error) {
	var count int64
	err := r.db.Model(&model.ChatSession{}).Where("create_time >= ?", start).Count(&count).Error
	return count, err
}

func (r *gormDashboardRepo) CountAllKnowledgeBases() (int64, error) {
	var count int64
	err := r.db.Model(&model.KbKnowledgeBase{}).Count(&count).Error
	return count, err
}

func (r *gormDashboardRepo) CountAllDocuments() (int64, error) {
	var count int64
	err := r.db.Model(&model.KbDocument{}).Count(&count).Error
	return count, err
}

func (r *gormDashboardRepo) CountAllFiles() (int64, error) {
	var count int64
	err := r.db.Model(&model.FileInfo{}).Count(&count).Error
	return count, err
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
