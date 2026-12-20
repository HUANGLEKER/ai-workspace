package repository

import (
	"errors"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"

	"github.com/aiworkspace/backend/internal/common"
	"github.com/aiworkspace/backend/internal/model"
)

type ChatRepository interface {
	ListSessions(userID int64) ([]model.ChatSession, error)
	CreateSession(sess *model.ChatSession) error
	FindSessionOwned(id, userID int64) (*model.ChatSession, error)
	FindSession(id int64) (*model.ChatSession, error)
	DeleteSessionWithMessages(id int64) error
	DeleteSessionWithMessagesOwned(id, userID int64) error
	UpdateSessionTitle(id int64, title string) error
	UpdateSessionPrompt(id int64, prompt string) error
	UpdateSessionPreferences(id int64, pinned, favorite bool) error
	UpdateSessionSummary(id int64, summary string, uptoID int64) error
	ListMessages(sessionID int64) ([]model.ChatMessage, error)
	RecentMessages(sessionID, uptoID int64, limit int) ([]model.ChatMessage, error)
	CountMessages(sessionID int64) (int64, error)
	SummaryBoundary(sessionID int64, offset int) (*model.ChatMessage, error)
	MessagesBetween(sessionID, afterID, beforeID int64) ([]model.ChatMessage, error)
	CreateMessage(msg *model.ChatMessage) error
	ListEnabledModels() ([]model.ChatModel, error)
	FindEnabledModelByName(modelName string) (*model.ChatModel, error)
	PageModels(pageNum, pageSize int, modelName string) (common.PageResult[model.ChatModel], error)
	UpdateModelStatus(id int64, enabled int8) error
	CreateModel(m *model.ChatModel) error
	FindModelByID(id int64) (*model.ChatModel, error)
	SaveModel(m *model.ChatModel) error
	DeleteModel(id int64) error
}

type gormChatRepo struct {
	db *gorm.DB
}

func NewChatRepository(db *gorm.DB) ChatRepository {
	return &gormChatRepo{db: db}
}

func (r *gormChatRepo) ListSessions(userID int64) ([]model.ChatSession, error) {
	var sessions []model.ChatSession
	err := r.db.Scopes(OwnedScope[model.ChatSession](userID)).Order("create_time DESC, id DESC").Find(&sessions).Error
	return sessions, err
}

func (r *gormChatRepo) CreateSession(sess *model.ChatSession) error {
	return r.db.Create(sess).Error
}

func (r *gormChatRepo) FindSessionOwned(id, userID int64) (*model.ChatSession, error) {
	return NewOwnedRepository[model.ChatSession](r.db).FindOwned(id, userID, "session")
}

func (r *gormChatRepo) FindSession(id int64) (*model.ChatSession, error) {
	return NewOwnedRepository[model.ChatSession](r.db).FindByID(id, "session")
}

func (r *gormChatRepo) DeleteSessionWithMessages(id int64) error {
	return r.db.Transaction(func(tx *gorm.DB) error {
		var sess model.ChatSession
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).First(&sess, id).Error; err != nil && !errors.Is(err, gorm.ErrRecordNotFound) {
			return err
		}
		if err := tx.Where("session_id = ?", id).Delete(&model.ChatMessage{}).Error; err != nil {
			return err
		}
		return tx.Delete(&model.ChatSession{}, id).Error
	})
}

func (r *gormChatRepo) DeleteSessionWithMessagesOwned(id, userID int64) error {
	return r.db.Transaction(func(tx *gorm.DB) error {
		var sess model.ChatSession
		err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).First(&sess, id).Error
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return common.ErrNotFound("session")
		}
		if err != nil {
			return err
		}
		if sess.UserID != userID {
			return common.ErrForbidden()
		}
		if err := tx.Where("session_id = ?", id).Delete(&model.ChatMessage{}).Error; err != nil {
			return err
		}
		return tx.Delete(&model.ChatSession{}, id).Error
	})
}

func (r *gormChatRepo) UpdateSessionTitle(id int64, title string) error {
	return r.db.Model(&model.ChatSession{}).Where("id = ?", id).Update("title", title).Error
}

func (r *gormChatRepo) UpdateSessionPrompt(id int64, prompt string) error {
	return r.db.Model(&model.ChatSession{}).Where("id = ?", id).Update("system_prompt", prompt).Error
}

func (r *gormChatRepo) UpdateSessionPreferences(id int64, pinned, favorite bool) error {
	return r.db.Model(&model.ChatSession{}).Where("id = ?", id).Updates(map[string]any{"pinned": pinned, "favorite": favorite}).Error
}

func (r *gormChatRepo) UpdateSessionSummary(id int64, summary string, uptoID int64) error {
	return r.db.Model(&model.ChatSession{}).Where("id = ?", id).
		Updates(map[string]any{"summary": summary, "summary_upto_id": uptoID}).Error
}

func (r *gormChatRepo) ListMessages(sessionID int64) ([]model.ChatMessage, error) {
	var messages []model.ChatMessage
	err := r.db.Where("session_id = ?", sessionID).Order("id ASC").Find(&messages).Error
	return messages, err
}

func (r *gormChatRepo) RecentMessages(sessionID, uptoID int64, limit int) ([]model.ChatMessage, error) {
	var messages []model.ChatMessage
	err := r.db.Where("session_id = ? AND id > ?", sessionID, uptoID).
		Order("id DESC").
		Limit(limit).
		Find(&messages).Error
	if err != nil {
		return nil, err
	}
	reverseChatMessages(messages)
	return messages, nil
}

func (r *gormChatRepo) CountMessages(sessionID int64) (int64, error) {
	var total int64
	err := r.db.Model(&model.ChatMessage{}).Where("session_id = ?", sessionID).Count(&total).Error
	return total, err
}

func (r *gormChatRepo) SummaryBoundary(sessionID int64, offset int) (*model.ChatMessage, error) {
	var boundary model.ChatMessage
	err := r.db.Where("session_id = ?", sessionID).
		Order("id DESC").Offset(offset).Limit(1).First(&boundary).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, common.ErrNotFound("message")
	}
	if err != nil {
		return nil, err
	}
	return &boundary, nil
}

func (r *gormChatRepo) MessagesBetween(sessionID, afterID, beforeID int64) ([]model.ChatMessage, error) {
	var messages []model.ChatMessage
	err := r.db.Where("session_id = ? AND id > ? AND id < ?", sessionID, afterID, beforeID).
		Order("id ASC").Find(&messages).Error
	return messages, err
}

func (r *gormChatRepo) CreateMessage(msg *model.ChatMessage) error {
	return r.db.Create(msg).Error
}

func (r *gormChatRepo) ListEnabledModels() ([]model.ChatModel, error) {
	var models []model.ChatModel
	err := r.db.Where("enabled = 1").Find(&models).Error
	return models, err
}

func (r *gormChatRepo) FindEnabledModelByName(modelName string) (*model.ChatModel, error) {
	var m model.ChatModel
	err := r.db.Where("model_name = ? AND enabled = 1", modelName).First(&m).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &m, nil
}

func (r *gormChatRepo) PageModels(pageNum, pageSize int, modelName string) (common.PageResult[model.ChatModel], error) {
	var models []model.ChatModel
	q := r.db.Model(&model.ChatModel{})
	if modelName != "" {
		q = q.Where("model_name "+likeOp(r.db)+" ?", "%"+modelName+"%")
	}
	return paginate(q, pageNum, pageSize, "id DESC", &models)
}

func (r *gormChatRepo) UpdateModelStatus(id int64, enabled int8) error {
	return r.db.Model(&model.ChatModel{}).Where("id = ?", id).Update("enabled", enabled).Error
}

func (r *gormChatRepo) CreateModel(m *model.ChatModel) error {
	return r.db.Create(m).Error
}

func (r *gormChatRepo) FindModelByID(id int64) (*model.ChatModel, error) {
	var m model.ChatModel
	err := r.db.First(&m, id).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, common.ErrNotFound("model")
	}
	if err != nil {
		return nil, err
	}
	return &m, nil
}

func (r *gormChatRepo) SaveModel(m *model.ChatModel) error {
	if m == nil || m.ID <= 0 {
		return common.ErrConflict("模型不存在或已被删除")
	}
	res := r.db.Model(m).
		Select("*").
		Omit("id", "create_time", "deleted").
		Where("id = ? AND deleted = 0", m.ID).
		Updates(m)
	if res.Error != nil {
		return res.Error
	}
	if res.RowsAffected == 0 {
		return common.ErrConflict("模型不存在或已被删除")
	}
	return nil
}

func (r *gormChatRepo) DeleteModel(id int64) error {
	return r.db.Delete(&model.ChatModel{}, id).Error
}

func reverseChatMessages(messages []model.ChatMessage) {
	for i, j := 0, len(messages)-1; i < j; i, j = i+1, j-1 {
		messages[i], messages[j] = messages[j], messages[i]
	}
}
