package repository

import (
	"context"
	"errors"
	"slices"
	"strings"

	"github.com/aiworkspace/backend/internal/common"
	"github.com/aiworkspace/backend/internal/model"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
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

type ConversationTurn struct {
	model.ChatMessage
	snapshot []int64
}

func (r *ConversationRepository) historyIDs(tx *gorm.DB, sid int64) ([]int64, error) {
	var ids []int64
	err := tx.Model(&model.ChatMessage{}).Table(r.messages()).Where("session_id = ?", sid).Order("id").Pluck("id", &ids).Error
	return ids, err
}

func (r *ConversationRepository) Context(turn *ConversationTurn, upto int64, limit int) ([]model.ChatMessage, error) {
	var rows []model.ChatMessage
	err := r.db.Table(r.messages()).Where("session_id = ? AND id > ? AND id <= ?", turn.SessionID, upto, turn.ID).Order("id DESC").Limit(limit).Find(&rows).Error
	slices.Reverse(rows)
	return rows, err
}

func (r *ConversationRepository) Begin(sid, uid, target int64, content string) (*ConversationTurn, error) {
	var turn ConversationTurn
	user := &turn.ChatMessage
	err := r.db.Transaction(func(tx *gorm.DB) error {
		if err := r.owned(tx, sid, uid); err != nil {
			return err
		}
		if target > 0 {
			var assistant model.ChatMessage
			if err := tx.Table(r.messages()).Where("id = ? AND session_id = ? AND role = ?", target, sid, "assistant").First(&assistant).Error; err != nil {
				return common.ErrNotFound("message")
			}
			// 显式绑定回答和原问题。顺序不能证明归属，尤其是单删或并发生成后。
			if assistant.ReplyToMessageID == nil || *assistant.ReplyToMessageID >= target {
				return common.ErrConflict("无法确定原问题，请新建一轮对话")
			}
			if err := tx.Table(r.messages()).Where("session_id = ? AND id = ? AND role = ?", sid, *assistant.ReplyToMessageID, "user").First(user).Error; err != nil {
				if errors.Is(err, gorm.ErrRecordNotFound) {
					return common.ErrConflict("原问题已删除，无法重新生成")
				}
				return err
			}
			// 回退范围内若包含更早问题的迟到回答，不能按 ID 整段删除。
			var crossing int64
			if err := tx.Model(&model.ChatMessage{}).Table(r.messages()).
				Where("session_id = ? AND id > ? AND role = ? AND (reply_to_message_id IS NULL OR reply_to_message_id < ?)", sid, user.ID, "assistant", user.ID).
				Count(&crossing).Error; err != nil {
				return err
			}
			if crossing > 0 {
				return common.ErrConflict("回合交错或缺少原问题关联，无法安全回退")
			}
			ids, err := r.historyIDs(tx, sid)
			turn.snapshot = ids
			return err
		}
		if strings.TrimSpace(content) == "" {
			return common.NewBizError(common.CodeBadRequest, "消息不能为空")
		}
		*user = model.ChatMessage{SessionID: sid, Role: "user", Content: content}
		return tx.Table(r.messages()).Create(user).Error
	})
	return &turn, err
}
func (r *ConversationRepository) Finish(sid, uid, userID int64, content, sources string, tokens int) (int64, error) {
	return r.Commit(sid, uid, &ConversationTurn{ChatMessage: model.ChatMessage{BaseModel: model.BaseModel{ID: userID}}}, content, sources, tokens)
}
func (r *ConversationRepository) Commit(sid, uid int64, turn *ConversationTurn, content, sources string, tokens int) (int64, error) {
	return r.CommitContext(context.Background(), sid, uid, turn, content, sources, tokens)
}

func (r *ConversationRepository) CommitContext(ctx context.Context, sid, uid int64, turn *ConversationTurn, content, sources string, tokens int) (int64, error) {
	isRegen := turn.snapshot != nil
	txCtx := context.Background()
	if isRegen {
		if ctx == nil {
			ctx = context.Background()
		}
		if err := ctx.Err(); err != nil {
			return 0, err
		}
		txCtx = ctx
	}
	userID := turn.ID
	var id int64
	err := r.db.WithContext(txCtx).Transaction(func(tx *gorm.DB) error {
		if err := r.owned(tx, sid, uid); err != nil {
			return err
		}
		if isRegen {
			if err := txCtx.Err(); err != nil {
				return err
			}
		}
		var user model.ChatMessage
		if err := tx.Table(r.messages()).Where("id = ? AND session_id = ? AND role = ?", userID, sid, "user").First(&user).Error; err != nil {
			return common.ErrConflict("生成所属分支已删除")
		}
		if strings.TrimSpace(content) == "" {
			return common.ErrConflict("回复为空")
		}
		if isRegen {
			ids, err := r.historyIDs(tx, sid)
			if err != nil {
				return err
			}
			if !slices.Equal(ids, turn.snapshot) {
				return common.ErrConflict("会话已变更，请重新加载")
			}
			if err := txCtx.Err(); err != nil {
				return err
			}
			if err := tx.Table(r.messages()).Where("session_id = ? AND id >= ?", sid, userID).Delete(&model.ChatMessage{}).Error; err != nil {
				return err
			}
			if err := r.resetSummary(tx, sid); err != nil {
				return err
			}
			replacement := model.ChatMessage{SessionID: sid, Role: "user", Content: user.Content}
			if err := tx.Table(r.messages()).Create(&replacement).Error; err != nil {
				return err
			}
			userID = replacement.ID
		}
		if r.rag {
			msg := model.RagMessage{SessionID: sid, ReplyToMessageID: &userID, Role: "assistant", Content: content, Sources: sources, TokenCount: model.NullableTokenCount(tokens)}
			err := tx.Create(&msg).Error
			id = msg.ID
			if err != nil {
				return err
			}
		} else {
			msg := model.ChatMessage{SessionID: sid, ReplyToMessageID: &userID, Role: "assistant", Content: content, TokenCount: model.NullableTokenCount(tokens)}
			err := tx.Create(&msg).Error
			id = msg.ID
			if err != nil {
				return err
			}
		}
		if isRegen {
			if err := txCtx.Err(); err != nil {
				return err
			}
		}
		return nil
	})
	if err == nil {
		turn.ID = userID
	}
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
