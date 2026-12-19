package repository

import (
	"fmt"
	"time"

	"gorm.io/gorm"

	"github.com/aiworkspace/backend/internal/model"
)

type DailyUsageRow struct {
	UserID       int64
	ModelName    string
	Tokens       int64
	UnknownCount int64
	MsgCount     int64
}

type TokenSummary struct {
	Known      int64
	Incomplete bool
}
type UsageRepository interface {
	AggregateAssistantRows(start, end time.Time) ([]DailyUsageRow, error)
	ReplaceDay(date string, rows []DailyUsageRow) error
	HistoricalTokens(userID int64, today string) (TokenSummary, error)
	TodayTokens(userID int64, start, end time.Time) (TokenSummary, error)
	SystemTokens(start, end time.Time) (total TokenSummary, today TokenSummary, err error)
}

func (r *gormUsageRepo) SystemTokens(start, end time.Time) (total TokenSummary, today TokenSummary, err error) {
	if err = r.db.Model(&model.LLMCallLog{}).
		Select("COALESCE(SUM(COALESCE(prompt_tokens, 0) + COALESCE(completion_tokens, 0)), 0) AS known, COUNT(*) > COUNT(prompt_tokens + completion_tokens) AS incomplete").Scan(&total).Error; err != nil {
		return total, today, err
	}
	err = r.db.Model(&model.LLMCallLog{}).
		Where("create_time >= ? AND create_time < ?", start, end).
		Select("COALESCE(SUM(COALESCE(prompt_tokens, 0) + COALESCE(completion_tokens, 0)), 0) AS known, COUNT(*) > COUNT(prompt_tokens + completion_tokens) AS incomplete").Scan(&today).Error
	return total, today, err
}

type gormUsageRepo struct {
	db *gorm.DB
}

func NewUsageRepository(db *gorm.DB) UsageRepository {
	return &gormUsageRepo{db: db}
}

func (r *gormUsageRepo) AggregateAssistantRows(start, end time.Time) ([]DailyUsageRow, error) {
	if r.db.Dialector != nil && r.db.Dialector.Name() == "postgres" {
		start, end = start.UTC(), end.UTC()
	}
	var rows []DailyUsageRow
	err := r.db.Raw(`
		SELECT cs.user_id AS user_id,
		       COALESCE(NULLIF(cs.model_name, ''), '(default)') AS model_name,
		       COALESCE(SUM(cm.token_count), 0) AS tokens,
		       COUNT(*) - COUNT(cm.token_count) AS unknown_count, COUNT(*) AS msg_count
		FROM chat_message cm
		JOIN chat_session cs ON cs.id = cm.session_id
		WHERE cm.role = 'assistant'
		  AND cm.create_time >= ? AND cm.create_time < ?
		GROUP BY cs.user_id, COALESCE(NULLIF(cs.model_name, ''), '(default)')`,
		start, end).Scan(&rows).Error
	if err != nil {
		return nil, fmt.Errorf("aggregate usage rows: %w", err)
	}
	return rows, nil
}

func (r *gormUsageRepo) ReplaceDay(date string, rows []DailyUsageRow) error {
	return r.db.Transaction(func(tx *gorm.DB) error {
		if tx.Dialector != nil && tx.Dialector.Name() == "postgres" {
			// Serialize delete+insert per stat_date under READ COMMITTED.
			if err := tx.Exec("SELECT pg_advisory_xact_lock(hashtextextended(?::text, 0))", "usage_daily:"+date).Error; err != nil {
				return err
			}
		}
		if err := tx.Where("stat_date = ?", date).Delete(&model.UsageDaily{}).Error; err != nil {
			return err
		}
		for _, row := range rows {
			rec := &model.UsageDaily{
				UserID:       row.UserID,
				StatDate:     date,
				ModelName:    row.ModelName,
				Tokens:       row.Tokens,
				UnknownCount: &row.UnknownCount, MsgCount: row.MsgCount,
			}
			if err := tx.Create(rec).Error; err != nil {
				return err
			}
		}
		return nil
	})
}

func (r *gormUsageRepo) HistoricalTokens(userID int64, today string) (TokenSummary, error) {
	var total TokenSummary
	err := r.db.Model(&model.UsageDaily{}).
		Where("user_id = ? AND stat_date < ?", userID, today).
		Select("COALESCE(SUM(tokens), 0) AS known, COUNT(*) > COUNT(CASE WHEN unknown_count = 0 THEN 1 END) AS incomplete").Scan(&total).Error
	return total, err
}

func (r *gormUsageRepo) TodayTokens(userID int64, start, end time.Time) (TokenSummary, error) {
	var today TokenSummary
	err := r.db.Raw(`
		SELECT COALESCE(SUM(cm.token_count), 0) AS known, COUNT(*) > COUNT(cm.token_count) AS incomplete
		FROM chat_message cm
		JOIN chat_session cs ON cs.id = cm.session_id
		WHERE cs.user_id = ? AND cm.role = 'assistant'
		  AND cm.create_time >= ? AND cm.create_time < ?`,
		userID, start, end).Scan(&today).Error
	return today, err
}
