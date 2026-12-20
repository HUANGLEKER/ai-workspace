package service

import (
	"context"
	"strings"

	"gorm.io/gorm"

	"github.com/aiworkspace/backend/internal/model"
	"github.com/aiworkspace/backend/internal/repository"
)

// RagSvc 是知识库问答服务单例，由 service.Init() 组装
var RagSvc *RagService

// ragContextMessages 发送给 LLM 的最近上下文消息条数上限（多轮追问用），
// 控制 token 成本；RAG 不做滚动摘要，仅保留最近窗口。
const ragContextMessages = 10

// RagService 知识库问答的会话/消息持久化逻辑。
// 与 ChatService 同构但独立成表，归属按 user_id 隔离（防 IDOR）。
type RagService struct {
	conversation *repository.ConversationRepository
	repo         repository.RagRepository
}

// NewRagService 构造知识库问答服务
func NewRagService(db *gorm.DB) *RagService {
	return &RagService{conversation: repository.NewConversationRepository(db, true), repo: repository.NewRagRepository(db)}
}

// ListSessions 查询当前用户的问答会话；kbID>0 时仅返回该知识库下的会话，按创建时间倒序
func (s *RagService) ListSessions(userID, kbID int64) ([]model.RagSession, error) {
	return s.repo.ListSessions(userID, kbID)
}

// CreateSession 新建会话，强制 UserID 为当前用户，防止伪造归属
func (s *RagService) CreateSession(sess *model.RagSession, userID int64) error {
	sess.ID = 0
	sess.UserID = userID
	if sess.Title == "" {
		sess.Title = "新问答"
	}
	return s.repo.CreateSession(sess)
}

// GetOwnedSession 校验会话归属，用于消息读写前的权限检查（防 IDOR）
func (s *RagService) GetOwnedSession(id, userID int64) (*model.RagSession, error) {
	return s.repo.FindSessionOwned(id, userID)
}

func (s *RagService) getOwned(id, userID int64) error {
	_, err := s.GetOwnedSession(id, userID)
	return err
}

// RenameSession 重命名会话，先校验归属再更新标题（防 IDOR）
func (s *RagService) RenameSession(id, userID int64, title string) error {
	if err := s.getOwned(id, userID); err != nil {
		return err
	}
	return s.repo.UpdateSessionTitle(id, title)
}

func (s *RagService) SetSessionPreferences(id, userID int64, pinned, favorite bool) error {
	if err := s.getOwned(id, userID); err != nil {
		return err
	}
	return s.repo.UpdateSessionPreferences(id, pinned, favorite)
}

// SetSystemPrompt 设置/清除会话级系统提示词（空串=清除），先校验归属（防 IDOR）
func (s *RagService) SetSystemPrompt(id, userID int64, prompt string) error {
	if err := s.getOwned(id, userID); err != nil {
		return err
	}
	return s.repo.UpdateSessionPrompt(id, prompt)
}

// DeleteSession 删除会话前先在事务中锁父行并校验归属，再级联软删除消息与会话
func (s *RagService) DeleteSession(id, userID int64) error {
	return s.repo.DeleteSessionWithMessagesOwned(id, userID)
}

// ClearMessages 清空会话下的全部消息（保留会话本身），在事务中锁父行并校验归属
func (s *RagService) ClearMessages(id, userID int64) error {
	return s.repo.ClearMessagesOwned(id, userID)
}

// ListMessages 查询会话下所有消息，按 id 升序（含 assistant 消息的 sources JSON）
func (s *RagService) ListMessages(sessionID int64) ([]model.RagMessage, error) {
	return s.repo.ListMessages(sessionID)
}

// RecentContextMessages 取最近 N 条消息，按 id 倒序取后再正序返回，供多轮追问的上下文
func (s *RagService) RecentContextMessages(sessionID int64) ([]model.RagMessage, error) {
	return s.repo.RecentMessages(sessionID, ragContextMessages)
}

// ragDefaultTitles 视为「未命名」的标题集合，命中则首条消息可自动生成标题
var ragDefaultTitles = map[string]bool{"": true, "新问答": true, "新对话": true}

// AutoTitleFromFirstMessage 若会话仍是默认标题，用首条用户问题生成标题（截断 30 字）。
// 返回最终标题（未变更时返回原标题），便于上层透传给前端实时更新侧边栏。
func (s *RagService) AutoTitleFromFirstMessage(sess *model.RagSession, content string) string {
	if !ragDefaultTitles[sess.Title] {
		return sess.Title
	}
	title := strings.TrimSpace(content)
	if idx := strings.IndexByte(title, '\n'); idx >= 0 {
		title = strings.TrimSpace(title[:idx])
	}
	r := []rune(title)
	if len(r) > 30 {
		title = string(r[:30]) + "…"
	}
	if title == "" {
		return sess.Title
	}
	if err := s.repo.UpdateSessionTitle(sess.ID, title); err != nil {
		return sess.Title
	}
	sess.Title = title
	return title
}

func (s *RagService) BeginTurn(sid, uid, target int64, content string) (*repository.ConversationTurn, error) {
	return s.conversation.Begin(sid, uid, target, content)
}
func (s *RagService) TurnContext(turn *repository.ConversationTurn, upto int64) ([]model.ChatMessage, error) {
	return s.conversation.Context(turn, upto, ragContextMessages+1)
}
func (s *RagService) CommitTurn(sid, uid int64, turn *repository.ConversationTurn, content, sources string, tokens int) (int64, error) {
	return s.conversation.Commit(sid, uid, turn, content, sources, tokens)
}
func (s *RagService) CommitTurnContext(ctx context.Context, sid, uid int64, turn *repository.ConversationTurn, content, sources string, tokens int) (int64, error) {
	return s.conversation.CommitContext(ctx, sid, uid, turn, content, sources, tokens)
}
func (s *RagService) FinishTurn(sid, uid, userID int64, content, sources string, tokens int) (int64, error) {
	return s.conversation.Finish(sid, uid, userID, content, sources, tokens)
}
func (s *RagService) DeleteMessage(sid, uid, id int64) error {
	return s.conversation.Delete(sid, uid, id)
}
