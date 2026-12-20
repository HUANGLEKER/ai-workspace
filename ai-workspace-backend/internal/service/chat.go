package service

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"

	"go.uber.org/zap"
	"gorm.io/gorm"

	"github.com/aiworkspace/backend/internal/common"
	"github.com/aiworkspace/backend/internal/model"
	"github.com/aiworkspace/backend/internal/repository"
	"github.com/aiworkspace/backend/pkg/crypto"
)

// ChatSvc 是聊天服务单例，由 service.Init() 在基础设施就绪后组装
var ChatSvc *ChatService

// maxContextMessages 发送给 LLM 的最近上下文消息条数上限，防止 token 成本随会话长度无限增长
const maxContextMessages = 20

// summarizeThreshold 会话消息数超过此值时触发滚动摘要（P3-2）：
// 把最近 maxContextMessages 之前的旧消息压缩进 summary，控制长会话 token 成本
const summarizeThreshold = 40

const maxSummarizeConcurrency = 5

// ChatService 聊天业务逻辑；依赖经构造函数注入，便于单测以 sqlite 内存库构造
type ChatService struct {
	conversation *repository.ConversationRepository
	repo         repository.ChatRepository
	ai           RunCaller // 调 FastAPI /summarize 做会话摘要；nil 时跳过摘要（如部分单测）
	summarizeSem chan struct{}
}

// NewChatService 构造聊天服务
func NewChatService(db *gorm.DB, ai RunCaller) *ChatService {
	return &ChatService{conversation: repository.NewConversationRepository(db, false), repo: repository.NewChatRepository(db), ai: ai, summarizeSem: make(chan struct{}, maxSummarizeConcurrency)}
}

func (s *ChatService) tryAcquireSummarizeSlot() (func(), bool) {
	if s.summarizeSem == nil {
		return func() {}, true
	}
	select {
	case s.summarizeSem <- struct{}{}:
		return func() { <-s.summarizeSem }, true
	default:
		return nil, false
	}
}

// ListSessions 查询当前用户的所有会话，按创建时间倒序
func (s *ChatService) ListSessions(userID int64) ([]model.ChatSession, error) {
	return s.repo.ListSessions(userID)
}

// CreateSession 新建会话，强制 UserID 为当前用户，防止伪造归属
func (s *ChatService) CreateSession(sess *model.ChatSession, userID int64) error {
	sess.ID = 0
	sess.UserID = userID
	if sess.Title == "" {
		sess.Title = "新会话"
	}
	return s.repo.CreateSession(sess)
}

// DeleteSession 删除会话前在事务中锁父行并校验归属，同时级联软删除该会话下所有消息
func (s *ChatService) DeleteSession(id, userID int64) error {
	// 事务保证锁顺序、归属校验及会话与消息删除的原子性
	return s.repo.DeleteSessionWithMessagesOwned(id, userID)
}

// defaultSessionTitles 视为「未命名」的标题集合，命中则首条消息可自动生成标题
var defaultSessionTitles = map[string]bool{"": true, "新对话": true, "新会话": true}

// AutoTitleFromFirstMessage 若会话仍是默认标题，用首条用户消息内容生成标题。
// title 取内容首行并截断到 30 个字符；非默认标题（用户已手动命名）则不覆盖。
// 返回最终标题（未变更时返回原标题），便于上层透传给前端。
func (s *ChatService) AutoTitleFromFirstMessage(sess *model.ChatSession, content string) string {
	if !defaultSessionTitles[sess.Title] {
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

// SetSystemPrompt 设置/清除会话级系统提示词（空串=清除），先校验归属（防 IDOR）
func (s *ChatService) SetSystemPrompt(id, userID int64, prompt string) error {
	if err := s.getOwned(id, userID); err != nil {
		return err
	}
	return s.repo.UpdateSessionPrompt(id, prompt)
}

// RenameSession 重命名会话，先校验归属再更新标题（防 IDOR）
func (s *ChatService) RenameSession(id, userID int64, title string) error {
	if err := s.getOwned(id, userID); err != nil {
		return err
	}
	return s.repo.UpdateSessionTitle(id, title)
}

func (s *ChatService) SetSessionPreferences(id, userID int64, pinned, favorite bool) error {
	if err := s.getOwned(id, userID); err != nil {
		return err
	}
	return s.repo.UpdateSessionPreferences(id, pinned, favorite)
}

// GetOwnedSession 校验会话归属，用于消息读写前的权限检查（防 IDOR）
func (s *ChatService) GetOwnedSession(id, userID int64) (*model.ChatSession, error) {
	return s.repo.FindSessionOwned(id, userID)
}

func (s *ChatService) getOwned(id, userID int64) error {
	_, err := s.GetOwnedSession(id, userID)
	return err
}

// ListMessages 查询会话下所有消息，按时间升序（对话历史展示用）
func (s *ChatService) ListMessages(sessionID int64) ([]model.ChatMessage, error) {
	return s.repo.ListMessages(sessionID)
}

// RecentContextMessages 取 id > uptoID 的最近 N 条消息（已被摘要覆盖的旧消息排除），
// 按时间倒序取 N 条后再正序返回，保证传给 LLM 的消息时序正确。
func (s *ChatService) RecentContextMessages(sessionID, uptoID int64) ([]model.ChatMessage, error) {
	return s.repo.RecentMessages(sessionID, uptoID, maxContextMessages)
}

// ListRecentMessages 取最近 N 条消息（不考虑摘要边界），兼容旧调用方。
func (s *ChatService) ListRecentMessages(sessionID int64) ([]model.ChatMessage, error) {
	return s.RecentContextMessages(sessionID, 0)
}

// MaybeSummarize 滚动摘要（P3-2）：会话消息数超阈值时，把「最近 maxContextMessages 之前、
// 尚未摘要」的旧消息经 FastAPI /summarize 压缩进 session.summary 并推进 summary_upto_id。
// 设计为异步调用（goroutine）：失败或未注入 ai 时静默跳过，下条消息会再次触发，无需持久化任务。
func (s *ChatService) MaybeSummarize(sessionID int64, modelName string, llmConfig map[string]string) {
	// goroutine 内兜底，避免 panic 击穿进程
	defer func() {
		if r := recover(); r != nil {
			zap.L().Warn("会话摘要 panic", zap.Int64("sessionId", sessionID), zap.Any("panic", r))
		}
	}()
	if s.ai == nil {
		return
	}
	release, ok := s.tryAcquireSummarizeSlot()
	if !ok {
		zap.L().Warn("会话摘要并发已满，跳过本轮摘要", zap.Int64("sessionId", sessionID))
		return
	}
	defer release()

	total, err := s.repo.CountMessages(sessionID)
	if err != nil {
		zap.L().Warn("会话摘要统计消息数失败", zap.Int64("sessionId", sessionID), zap.Error(err))
		return
	}
	if total <= summarizeThreshold {
		return
	}

	sess, err := s.repo.FindSession(sessionID)
	if err != nil {
		return
	}
	snapshot, err := s.repo.ListMessages(sessionID)
	if err != nil {
		return
	}
	// 保留窗口起点：最近第 maxContextMessages 条消息（含）之后保持原文，之前的待摘要
	boundary, err := s.repo.SummaryBoundary(sessionID, maxContextMessages-1)
	if err != nil {
		return
	}
	olds, err := s.repo.MessagesBetween(sessionID, sess.SummaryUptoID, boundary.ID)
	if err != nil {
		zap.L().Warn("会话摘要查询旧消息失败", zap.Int64("sessionId", sessionID), zap.Error(err))
		return
	}
	if len(olds) == 0 {
		return
	}

	msgs := make([]map[string]string, 0, len(olds))
	for _, m := range olds {
		msgs = append(msgs, map[string]string{"role": m.Role, "content": m.Content})
	}
	body := map[string]any{
		"session_id": fmt.Sprintf("%d", sessionID),
		"summary":    sess.Summary,
		"messages":   msgs,
		"model":      modelName,
	}
	if llmConfig != nil {
		body["llm_config"] = llmConfig
	}

	data, err := s.ai.PostForData(context.Background(), "/chat/summarize", body)
	if err != nil {
		zap.L().Warn("会话摘要调用失败", zap.Int64("sessionId", sessionID), zap.Error(err))
		return
	}
	var resp struct {
		Summary string `json:"summary"`
	}
	if err := json.Unmarshal(data, &resp); err != nil || resp.Summary == "" {
		return
	}
	newUpto := olds[len(olds)-1].ID
	if err := s.conversation.SaveSummary(sessionID, snapshot, sess.Summary, sess.SummaryUptoID, resp.Summary, newUpto); err != nil {
		zap.L().Warn("会话摘要更新失败", zap.Int64("sessionId", sessionID), zap.Error(err))
		return
	}
	zap.L().Info("会话摘要已更新", zap.Int64("sessionId", sessionID),
		zap.Int("summarized", len(olds)), zap.Int64("uptoId", newUpto))
}

// SaveMessage 持久化一条消息，role 为 "user" 或 "assistant"
func (s *ChatService) SaveMessage(sessionID int64, role, content string) error {
	return s.SaveMessageWithTokens(sessionID, role, content, 0)
}

// SaveMessageWithTokens 持久化消息并记录 token 消耗（P2-1 指标）。
// assistant 消息记 completion_tokens（来自 FastAPI usage 帧），是用量统计的数据源。
func (s *ChatService) SaveMessageWithTokens(sessionID int64, role, content string, tokenCount int) error {
	msg := &model.ChatMessage{
		SessionID:  sessionID,
		Role:       role,
		Content:    content,
		TokenCount: model.NullableTokenCount(tokenCount),
	}
	return s.repo.CreateMessage(msg)
}

// ListModels 查询所有启用的 LLM 模型配置，ApiKey 字段不返回（json:"-"）
func (s *ChatService) ListModels() ([]model.ChatModel, error) {
	return s.repo.ListEnabledModels()
}

// GetModelConfigByName 按模型名查启用的模型配置，用于多模型路由：
// 把 chat_model 表配置的 api_url/api_key 随请求透传给 FastAPI（llm_config），
// 不同会话即可走不同提供方。未配置或未启用时返回 nil（FastAPI 回退 .env 默认配置）。
func (s *ChatService) GetModelConfigByName(modelName string) *model.ChatModel {
	if modelName == "" {
		return nil
	}
	m, err := s.repo.FindEnabledModelByName(modelName)
	if err != nil {
		return nil
	}
	return m
}

// ResolveProvider 返回指定模型配置对应的供应商标识；未找到时返回空字符串。
func (s *ChatService) ResolveProvider(modelName string) string {
	if s == nil {
		return ""
	}
	if m := s.GetModelConfigByName(modelName); m != nil {
		return m.Provider
	}
	return ""
}

// ResolvedModel holds the validated model name, provider, and optional internal llm_config
// obtained from a single repository query per request.
type ResolvedModel struct {
	Name      string
	Provider  string
	LLMConfig map[string]string
}

// ResolveEnabledModel validates an explicitly selected model in a single query.
// Empty model name means the default provider should be used.
func (s *ChatService) ResolveEnabledModel(name string) (*ResolvedModel, error) {
	if name == "" {
		return &ResolvedModel{}, nil
	}
	m, err := s.repo.FindEnabledModelByName(name)
	if err != nil {
		return nil, err
	}
	if m == nil {
		return nil, common.NewBizError(common.CodeBadRequest, "会话模型已禁用或不存在，请选择可用模型新建会话")
	}
	cfg := LlmConfigBody(m)
	if cfg != nil && (cfg["api_base"] == "" || cfg["api_key"] == "") {
		return nil, common.NewBizError(common.CodeBadRequest, "模型 API 地址与密钥必须同时配置")
	}
	return &ResolvedModel{
		Name:      name,
		Provider:  m.Provider,
		LLMConfig: cfg,
	}, nil
}

// Explicitly selected models must remain enabled; only an empty binding uses the default provider.
func (s *ChatService) RequireEnabledModel(name string) error {
	_, err := s.ResolveEnabledModel(name)
	return err
}

// LlmConfigBody 把模型配置转为 FastAPI llm_config 字段；api_url/api_key 均为空时
// 返回 nil（没有可覆盖项，让 FastAPI 直接走默认配置）。密钥仅在服务间内网流转。
func LlmConfigBody(m *model.ChatModel) map[string]string {
	if m == nil || (m.ApiUrl == "" && m.ApiKey == "") {
		return nil
	}
	// api_key 落库加密（P3-6），透传 FastAPI 前解密（历史明文原样返回）
	return map[string]string{"api_base": m.ApiUrl, "api_key": crypto.Decrypt(m.ApiKey)}
}

// PageModels 分页查询全部模型配置（含禁用），供管理员模型管理页使用
func (s *ChatService) PageModels(pageNum, pageSize int, modelName string) (common.PageResult[model.ChatModel], error) {
	return s.repo.PageModels(pageNum, pageSize, modelName)
}

// UpdateModelStatus 启用/禁用模型
func (s *ChatService) UpdateModelStatus(id int64, enabled int8) error {
	return s.repo.UpdateModelStatus(id, enabled)
}

// AddModel 新增 LLM 模型配置，仅管理员可操作；api_key 加密落库
func (s *ChatService) AddModel(m *model.ChatModel) error {
	m.ID = 0
	m.ApiKey = crypto.EncryptIfNeeded(m.ApiKey)
	return s.repo.CreateModel(m)
}

// UpdateModel 更新 LLM 模型配置
func (s *ChatService) UpdateModel(m *model.ChatModel) error {
	if m.ID == 0 {
		return common.NewBizError(common.CodeBadRequest, "模型ID不能为空")
	}
	existing, err := s.repo.FindModelByID(m.ID)
	if err != nil {
		return err
	}
	// ApiKey 的 json tag 为 "-"，请求体不会带入；Save 全字段覆盖前必须回填，否则密钥被清空。
	// 回填用已加密的存量值；新传入的明文则加密后落库（P3-6）
	if m.ApiKey == "" {
		m.ApiKey = existing.ApiKey
	} else {
		m.ApiKey = crypto.EncryptIfNeeded(m.ApiKey)
	}
	m.CreatedAt = existing.CreatedAt
	return s.repo.SaveModel(m)
}

// DeleteModel 删除 LLM 模型配置
func (s *ChatService) DeleteModel(id int64) error {
	return s.repo.DeleteModel(id)
}

func (s *ChatService) BeginTurn(sid, uid, target int64, content string) (*repository.ConversationTurn, error) {
	return s.conversation.Begin(sid, uid, target, content)
}
func (s *ChatService) TurnContext(turn *repository.ConversationTurn, upto int64) ([]model.ChatMessage, error) {
	return s.conversation.Context(turn, upto, maxContextMessages)
}
func (s *ChatService) CommitTurn(sid, uid int64, turn *repository.ConversationTurn, content, sources string, tokens int) (int64, error) {
	return s.conversation.Commit(sid, uid, turn, content, sources, tokens)
}
func (s *ChatService) CommitTurnContext(ctx context.Context, sid, uid int64, turn *repository.ConversationTurn, content, sources string, tokens int) (int64, error) {
	return s.conversation.CommitContext(ctx, sid, uid, turn, content, sources, tokens)
}
func (s *ChatService) FinishTurn(sid, uid, userID int64, content, sources string, tokens int) (int64, error) {
	return s.conversation.Finish(sid, uid, userID, content, sources, tokens)
}
func (s *ChatService) DeleteMessage(sid, uid, id int64) error {
	return s.conversation.Delete(sid, uid, id)
}
