package repository

import (
	"errors"
	"github.com/aiworkspace/backend/internal/common"
	"github.com/aiworkspace/backend/internal/model"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
	"strings"
)

// ConversationRepository owns history edits and fences replies from removed branches.
// The table names are internal constants, never supplied by an HTTP caller.
type ConversationRepository struct {
	db  *gorm.DB
	rag bool
}

func NewConversationRepository(db *gorm.DB, rag bool) *ConversationRepository {
	return &ConversationRepository{db: db, rag: rag}
}
func (r *ConversationRepository) messages() string {
	if r.rag {
		return "rag_message"
	}
	return "chat_message"
}
func (r *ConversationRepository) owned(tx *gorm.DB, sid, uid int64) error {
	var resource any = &model.ChatSession{}
	if r.rag {
		resource = &model.RagSession{}
	}
	err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).Where("id = ? AND user_id = ?", sid, uid).First(resource).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return common.ErrForbidden()
	}
	return err
}
func (r *ConversationRepository) resetSummary(tx *gorm.DB, sid int64) error {
	if r.rag {
		return nil
	}
	return tx.Model(&model.ChatSession{}).Where("id = ?", sid).Updates(map[string]any{"summary": "", "summary_upto_id": 0}).Error
}
func (r *ConversationRepository) Begin(sid, uid, target int64, content string) (*model.ChatMessage, error) {
	var user model.ChatMessage
	err := r.db.Transaction(func(tx *gorm.DB) error {
		if err := r.owned(tx, sid, uid); err != nil {
			return err
		}
		if target > 0 {
			var assistant model.ChatMessage
			if err := tx.Table(r.messages()).Where("id = ? AND session_id = ? AND role = ?", target, sid, "assistant").First(&assistant).Error; err != nil {
				return common.ErrNotFound("message")
			}
			if err := tx.Table(r.messages()).Where("session_id = ? AND id < ? AND role = ?", sid, target, "user").Order("id DESC").First(&user).Error; err != nil {
				return common.ErrNotFound("message")
			}
			content = user.Content
			if err := tx.Table(r.messages()).Where("session_id = ? AND id >= ?", sid, user.ID).Delete(&model.ChatMessage{}).Error; err != nil {
				return err
			}
			if err := r.resetSummary(tx, sid); err != nil {
				return err
			}
		}
		if strings.TrimSpace(content) == "" {
			return common.NewBizError(common.CodeBadRequest, "消息不能为空")
		}
		user = model.ChatMessage{SessionID: sid, Role: "user", Content: content}
		return tx.Table(r.messages()).Create(&user).Error
	})
	return &user, err
}
func (r *ConversationRepository) Finish(sid, uid, userID int64, content, sources string, tokens int) (int64, error) {
	var id int64
	err := r.db.Transaction(func(tx *gorm.DB) error {
		if err := r.owned(tx, sid, uid); err != nil {
			return err
		}
		var user model.ChatMessage
		if err := tx.Table(r.messages()).Where("id = ? AND session_id = ? AND role = ?", userID, sid, "user").First(&user).Error; err != nil {
			return common.ErrConflict("生成所属分支已删除")
		}
		if content == "" {
			return nil
		}
		if r.rag {
			msg := model.RagMessage{SessionID: sid, Role: "assistant", Content: content, Sources: sources, TokenCount: model.NullableTokenCount(tokens)}
			err := tx.Create(&msg).Error
			id = msg.ID
			return err
		}
		msg := model.ChatMessage{SessionID: sid, Role: "assistant", Content: content, TokenCount: model.NullableTokenCount(tokens)}
		err := tx.Create(&msg).Error
		id = msg.ID
		return err
	})
	return id, err
}
func (r *ConversationRepository) Delete(sid, uid, id int64) error {
	return r.db.Transaction(func(tx *gorm.DB) error {
		if err := r.owned(tx, sid, uid); err != nil {
			return err
		}
		result := tx.Table(r.messages()).Where("id = ? AND session_id = ?", id, sid).Delete(&model.ChatMessage{})
		if result.Error != nil {
			return result.Error
		}
		if result.RowsAffected == 0 {
			return common.ErrNotFound("message")
		}
		return r.resetSummary(tx, sid)
	})
}

// An asynchronous summary must not reintroduce text removed during its LLM call.
func (r *ConversationRepository) SaveSummary(sid int64, snapshot []model.ChatMessage, previous string, cursor int64, summary string, upto int64) error {
	return r.db.Transaction(func(tx *gorm.DB) error {
		var session model.ChatSession
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).First(&session, sid).Error; err != nil {
			return err
		}
		if session.Summary != previous || session.SummaryUptoID != cursor {
			return nil
		}
		ids := make([]int64, 0, len(snapshot))
		for _, m := range snapshot {
			ids = append(ids, m.ID)
		}
		var count int64
		if err := tx.Model(&model.ChatMessage{}).Where("session_id = ? AND id IN ?", sid, ids).Count(&count).Error; err != nil {
			return err
		}
		if count != int64(len(ids)) {
			return nil
		}
		return tx.Model(&model.ChatSession{}).Where("id = ?", sid).Updates(map[string]any{"summary": summary, "summary_upto_id": upto}).Error
	})
}
