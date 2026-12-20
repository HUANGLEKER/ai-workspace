package repository

import (
	"errors"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"

	"github.com/aiworkspace/backend/internal/common"
	"github.com/aiworkspace/backend/internal/model"
)

type RagRepository interface {
	ListSessions(userID, kbID int64) ([]model.RagSession, error)
	CreateSession(sess *model.RagSession) error
	FindSessionOwned(id, userID int64) (*model.RagSession, error)
	UpdateSessionTitle(id int64, title string) error
	UpdateSessionPrompt(id int64, prompt string) error
	UpdateSessionPreferences(id int64, pinned, favorite bool) error
	DeleteSessionWithMessages(id int64) error
	DeleteSessionWithMessagesOwned(id, userID int64) error
	ClearMessages(id int64) error
	ClearMessagesOwned(id, userID int64) error
	ListMessages(sessionID int64) ([]model.RagMessage, error)
	RecentMessages(sessionID int64, limit int) ([]model.RagMessage, error)
	CreateMessage(msg *model.RagMessage) error
}

type gormRagRepo struct {
	db *gorm.DB
}

func NewRagRepository(db *gorm.DB) RagRepository {
	return &gormRagRepo{db: db}
}

func (r *gormRagRepo) ListSessions(userID, kbID int64) ([]model.RagSession, error) {
	var sessions []model.RagSession
	q := r.db.Scopes(OwnedScope[model.RagSession](userID))
	if kbID > 0 {
		q = q.Where("kb_id = ?", kbID)
	}
	err := q.Order("create_time DESC, id DESC").Find(&sessions).Error
	return sessions, err
}

func (r *gormRagRepo) CreateSession(sess *model.RagSession) error {
	return r.db.Create(sess).Error
}

func (r *gormRagRepo) FindSessionOwned(id, userID int64) (*model.RagSession, error) {
	return NewOwnedRepository[model.RagSession](r.db).FindOwned(id, userID, "rag session")
}

func (r *gormRagRepo) UpdateSessionTitle(id int64, title string) error {
	return r.db.Model(&model.RagSession{}).Where("id = ?", id).Update("title", title).Error
}

func (r *gormRagRepo) UpdateSessionPrompt(id int64, prompt string) error {
	return r.db.Model(&model.RagSession{}).Where("id = ?", id).Update("system_prompt", prompt).Error
}

func (r *gormRagRepo) UpdateSessionPreferences(id int64, pinned, favorite bool) error {
	return r.db.Model(&model.RagSession{}).Where("id = ?", id).Updates(map[string]any{"pinned": pinned, "favorite": favorite}).Error
}

func lockOwnedRagSession(tx *gorm.DB, id, userID int64) error {
	var sess model.RagSession
	err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).First(&sess, id).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return common.ErrNotFound("rag session")
	}
	if err != nil {
		return err
	}
	if sess.UserID != userID {
		return common.ErrForbidden()
	}
	return nil
}

func (r *gormRagRepo) DeleteSessionWithMessages(id int64) error {
	return r.db.Transaction(func(tx *gorm.DB) error {
		var sess model.RagSession
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).First(&sess, id).Error; err != nil && !errors.Is(err, gorm.ErrRecordNotFound) {
			return err
		}
		if err := tx.Where("session_id = ?", id).Delete(&model.RagMessage{}).Error; err != nil {
			return err
		}
		return tx.Delete(&model.RagSession{}, id).Error
	})
}

func (r *gormRagRepo) DeleteSessionWithMessagesOwned(id, userID int64) error {
	return r.db.Transaction(func(tx *gorm.DB) error {
		if err := lockOwnedRagSession(tx, id, userID); err != nil {
			return err
		}
		if err := tx.Where("session_id = ?", id).Delete(&model.RagMessage{}).Error; err != nil {
			return err
		}
		return tx.Delete(&model.RagSession{}, id).Error
	})
}

func (r *gormRagRepo) ClearMessages(id int64) error {
	return r.db.Transaction(func(tx *gorm.DB) error {
		var sess model.RagSession
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).First(&sess, id).Error; err != nil && !errors.Is(err, gorm.ErrRecordNotFound) {
			return err
		}
		return tx.Where("session_id = ?", id).Delete(&model.RagMessage{}).Error
	})
}

func (r *gormRagRepo) ClearMessagesOwned(id, userID int64) error {
	return r.db.Transaction(func(tx *gorm.DB) error {
		if err := lockOwnedRagSession(tx, id, userID); err != nil {
			return err
		}
		return tx.Where("session_id = ?", id).Delete(&model.RagMessage{}).Error
	})
}

func (r *gormRagRepo) ListMessages(sessionID int64) ([]model.RagMessage, error) {
	var messages []model.RagMessage
	err := r.db.Where("session_id = ?", sessionID).Order("id ASC").Find(&messages).Error
	return messages, err
}

func (r *gormRagRepo) RecentMessages(sessionID int64, limit int) ([]model.RagMessage, error) {
	var messages []model.RagMessage
	err := r.db.Where("session_id = ?", sessionID).
		Order("id DESC").
		Limit(limit).
		Find(&messages).Error
	if err != nil {
		return nil, err
	}
	for i, j := 0, len(messages)-1; i < j; i, j = i+1, j-1 {
		messages[i], messages[j] = messages[j], messages[i]
	}
	return messages, nil
}

func (r *gormRagRepo) CreateMessage(msg *model.RagMessage) error {
	return r.db.Create(msg).Error
}
