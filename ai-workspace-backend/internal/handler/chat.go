package handler

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"go.uber.org/zap"

	"github.com/aiworkspace/backend/internal/common"
	"github.com/aiworkspace/backend/internal/middleware"
	"github.com/aiworkspace/backend/internal/model"
	"github.com/aiworkspace/backend/internal/service"
)

// ─── 会话 ─────────────────────────────────────────────────────────────

// ListSessions GET /api/chat/session/list — 查询当前用户的会话列表
func ListSessions(c *gin.Context) {
	userID := middleware.CurrentUserID(c)
	sessions, err := service.ChatSvc.ListSessions(userID)
	if err != nil {
		common.ServerError(c, err.Error())
		return
	}
	common.OK(c, sessions)
}

// AddSession POST /api/chat/session/add — 新建会话
func AddSession(c *gin.Context) {
	var sess model.ChatSession
	if err := c.ShouldBindJSON(&sess); err != nil {
		common.BadRequest(c, err.Error())
		return
	}
	if err := service.ChatSvc.CreateSession(&sess, middleware.CurrentUserID(c)); err != nil {
		handleBizError(c, err)
		return
	}
	common.OK(c, sess)
}

// RenameSession PUT /api/chat/session/:id — 重命名会话
func RenameSession(c *gin.Context) {
	id, err := parseID(c)
	if err != nil {
		return
	}
	var req struct {
		Title string `json:"title" binding:"required"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		common.BadRequest(c, err.Error())
		return
	}
	if err := service.ChatSvc.RenameSession(id, middleware.CurrentUserID(c), req.Title); err != nil {
		handleBizError(c, err)
		return
	}
	common.OKMsg(c, "重命名成功")
}

func UpdateSessionPreferences(c *gin.Context) {
	id, err := parseID(c)
	if err != nil {
		return
	}
	var req struct {
		Pinned   bool `json:"pinned"`
		Favorite bool `json:"favorite"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		common.BadRequest(c, err.Error())
		return
	}
	if err := service.ChatSvc.SetSessionPreferences(id, middleware.CurrentUserID(c), req.Pinned, req.Favorite); err != nil {
		handleBizError(c, err)
		return
	}
	common.OKMsg(c, "会话偏好已更新")
}

// UpdateSessionPrompt PUT /api/chat/session/:id/prompt — 设置/清除会话级系统提示词
// 来自提示词中心的"设为系统提示词"动作；空 systemPrompt 表示清除
func UpdateSessionPrompt(c *gin.Context) {
	id, err := parseID(c)
	if err != nil {
		return
	}
	var req struct {
		SystemPrompt string `json:"systemPrompt"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		common.BadRequest(c, err.Error())
		return
	}
	if err := service.ChatSvc.SetSystemPrompt(id, middleware.CurrentUserID(c), req.SystemPrompt); err != nil {
		handleBizError(c, err)
		return
	}
	common.OKMsg(c, "已更新系统提示词")
}

// DeleteSession DELETE /api/chat/session/:id — 删除会话（级联删除消息）
func DeleteSession(c *gin.Context) {
	id, err := parseID(c)
	if err != nil {
		return
	}
	if err = service.ChatSvc.DeleteSession(id, middleware.CurrentUserID(c)); err != nil {
		handleBizError(c, err)
		return
	}
	common.OKMsg(c, "删除成功")
}

// ListMessages GET /api/chat/session/:id/messages — 查询会话消息历史
func ListMessages(c *gin.Context) {
	id, err := parseID(c)
	if err != nil {
		return
	}
	// 校验会话归属，防止越权读取他人消息
	if _, err = service.ChatSvc.GetOwnedSession(id, middleware.CurrentUserID(c)); err != nil {
		handleBizError(c, err)
		return
	}
	messages, err := service.ChatSvc.ListMessages(id)
	if err != nil {
		common.ServerError(c, err.Error())
		return
	}
	common.OK(c, messages)
}

// ─── SSE 对话 ────────────────────────────────────────────────────────

// ChatSend POST /api/chat/send — SSE 流式发送消息并实时返回 LLM 回复
//
// 流程：
//  1. 校验会话归属（防 IDOR）
//  2. 普通发送保存问题，重新生成记录历史快照
//  3. 取有界上下文历史（最近 20 条，控制 token 成本）
//  4. 代理 FastAPI /chat SSE 流到浏览器
//  5. 持久化回复后再确认消息 ID
func ChatSend(c *gin.Context) {
	var req struct {
		SessionID           int64  `json:"sessionId" binding:"required"`
		Content             string `json:"content"`
		RegenerateMessageID int64  `json:"regenerateMessageId"`
		Model               string `json:"model"`
		WebSearch           bool   `json:"webSearch"` // 可选；开启后 FastAPI 经 LLM tool-calling 联网搜索
		UseMemory           bool   `json:"useMemory"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		common.BadRequest(c, err.Error())
		return
	}

	userID := middleware.CurrentUserID(c)
	// 会话归属校验，越权直接 400/403
	sess, err := service.ChatSvc.GetOwnedSession(req.SessionID, userID)
	if err != nil {
		handleBizError(c, err)
		return
	}
	// 配额与实际调用均使用持久化会话绑定模型，客户端字段只作兼容输入，不能选择限流桶。
	req.Model = sess.ModelName
	resolvedModel, err := service.ChatSvc.ResolveEnabledModel(req.Model)
	if err != nil {
		handleBizError(c, err)
		return
	}
	if !middleware.EnforceModelRateLimit(c, req.Model) {
		return
	}

	turn, err := service.ChatSvc.BeginTurn(req.SessionID, userID, req.RegenerateMessageID, req.Content)
	if err != nil {
		handleBizError(c, err)
		return
	}
	req.Content = turn.Content
	if req.RegenerateMessageID > 0 {
		sess.Summary = ""
		sess.SummaryUptoID = 0
	}

	// 默认标题的会话用首条消息自动生成标题，置于发送 SSE 头之前以便用普通 JSON 错误响应兜底
	oldTitle := sess.Title
	autoTitle := service.ChatSvc.AutoTitleFromFirstMessage(sess, req.Content)
	titleChanged := autoTitle != oldTitle

	// 构建有界上下文：摘要已覆盖的旧消息排除，只取 id > summary_upto_id 的最近消息
	history, err := service.ChatSvc.TurnContext(turn, sess.SummaryUptoID)
	if err != nil {
		common.ServerError(c, err.Error())
		return
	}
	messages := make([]map[string]string, 0, len(history)+2)
	// 会话绑定了系统提示词（来自提示词中心）：拼为上下文首条 system 消息，
	// FastAPI 侧按 role 映射为 SystemMessage，无需任何改动
	if sess.SystemPrompt != "" {
		messages = append(messages, map[string]string{"role": "system", "content": sess.SystemPrompt})
	}
	// Memory（P3-2）：早先对话摘要作为 system 消息注入，让模型保有长会话上文
	if sess.Summary != "" {
		messages = append(messages, map[string]string{"role": "system", "content": "以下是本次对话早先内容的摘要，供你保持上下文连贯：\n" + sess.Summary})
	}
	for _, m := range history {
		messages = append(messages, map[string]string{"role": m.Role, "content": m.Content})
	}
	memoryContext := recallMemoryContext(c.Request.Context(), userID, req.Content, "chat", req.SessionID, req.UseMemory)

	body := map[string]any{
		"session_id":        fmt.Sprintf("%d", req.SessionID),
		"messages":          messages,
		"model":             req.Model,
		"stream":            true,
		"enable_web_search": req.WebSearch,
		"memory_context":    memoryContext,
	}
	// 多模型路由：复用前置单次校验解析的 llm_config 与 provider，避免重复查库与静默回退
	if resolvedModel.LLMConfig != nil {
		body["llm_config"] = resolvedModel.LLMConfig
	}
	provider := resolvedModel.Provider

	// 设置 SSE 响应头并清除写超时（长流不被 server WriteTimeout 截断）
	prepareSSE(c)
	c.Header("Connection", "keep-alive")

	w := c.Writer
	flusher, canFlush := w.(http.Flusher)

	// 标题已自动生成：先推一帧 title 元数据，前端据此实时更新侧边栏会话名
	if titleChanged {
		if titleFrame, mErr := json.Marshal(map[string]string{"type": "title", "title": autoTitle}); mErr == nil {
			_ = writeSSE(w, flusher, canFlush, "data: %s\n\n", titleFrame)
		}
	}
	if len(memoryContext) > 0 {
		if memoryFrame, mErr := json.Marshal(map[string]any{"type": "memory", "memories": memoryContext}); mErr == nil {
			_ = writeSSE(w, flusher, canFlush, "data: %s\n\n", memoryFrame)
		}
	}

	var assistantReply strings.Builder
	var usage conversationUsage
	ctx := c.Request.Context()
	start := time.Now()

	done := false
	streamErr := streamConversation(ctx, "/chat", body, func(line string) error {
		if !strings.HasPrefix(line, "data: ") {
			return nil
		}
		data := strings.TrimPrefix(line, "data: ")
		// [DONE] 哨兵表示流结束，透传给浏览器
		if strings.TrimSpace(data) == "[DONE]" {
			done = true
			// Emit DONE only after durable persistence.
			if canFlush {
				flusher.Flush()
			}
			return nil
		}
		// 解析 token 并追加到 assistantReply 用于持久化
		var payload map[string]any
		if err := json.Unmarshal([]byte(data), &payload); err == nil {
			if message, ok := payload["error"].(string); ok && message != "" {
				return fmt.Errorf("%s", message)
			}
			if token, ok := payload["token"].(string); ok {
				assistantReply.WriteString(token)
			}
			// usage 帧：记录本次回复的 completion_tokens，随 assistant 消息落库
			if t, ok := payload["type"].(string); ok {
				switch t {
				case "usage_round":
					usage.startRound(payload)
				case "usage":
					usage.add(payload)
				}
			}
		}
		// 原样透传 SSE 行到浏览器；写失败时立即中止上游读取，仍保留已缓冲内容
		return writeSSE(w, flusher, canFlush, "%s\n\n", line)
	})

	streamErr, clientDisconnected := resolveConversationStreamError(ctx, streamErr, done, req.RegenerateMessageID > 0, assistantReply.String())
	recordLLMCall(ctx, service.LLMCallInput{
		UserID:           userID,
		Module:           "chat",
		ModelName:        req.Model,
		Provider:         provider,
		PromptTokens:     usage.prompt,
		CompletionTokens: usage.completion,
		UsageUnknown:     !usage.known(),
		PromptKnown:      usage.promptKnown(),
		CompletionKnown:  usage.completionKnown(),
		LatencyMS:        time.Since(start).Milliseconds(),
		Status:           observabilityStatus(streamErr, ctx),
		ErrorMsg:         observabilityError(streamErr, ctx),
	})

	clientDisconnected = clientDisconnected || ctx.Err() != nil
	var saveErr error
	// 普通发送保留部分内容，重新生成仅在收到完整结果且提交前未取消后替换分支。
	if assistantReply.Len() > 0 && (req.RegenerateMessageID == 0 || (streamErr == nil && !clientDisconnected)) {
		var assistantID int64
		commitCtx := context.Background()
		if req.RegenerateMessageID > 0 {
			commitCtx = ctx
		}
		assistantID, saveErr = service.ChatSvc.CommitTurnContext(commitCtx, req.SessionID, userID, turn, assistantReply.String(), "", usage.messageTokens())
		if saveErr != nil {
			if req.RegenerateMessageID > 0 && (errors.Is(saveErr, context.Canceled) || ctx.Err() != nil) {
				clientDisconnected = true
				zap.L().Debug("重新生成提交前已取消，已回滚", zap.Int64("sessionId", req.SessionID))
			} else {
				zap.L().Error("保存 assistant 消息失败", zap.Int64("sessionId", req.SessionID), zap.Error(saveErr))
			}
		}
		if !clientDisconnected {
			if saveErr == nil {
				emitMessageIDs(c, turn.ID, assistantID)
			} else {
				emitConversationError(c, "保存回复失败，请重新加载会话")
			}
		}
		// Memory（P3-2）：异步滚动摘要，消息数超阈值时压缩旧消息控制 token 成本
		if saveErr == nil {
			if sumModel, mErr := service.ChatSvc.ResolveEnabledModel(req.Model); mErr == nil {
				go service.ChatSvc.MaybeSummarize(req.SessionID, req.Model, sumModel.LLMConfig)
			}
		}
	}
	if streamErr != nil {
		if !clientDisconnected {
			// 用 json.Marshal 序列化，避免错误信息中的引号破坏 JSON 帧
			errFrame, _ := json.Marshal(map[string]string{"error": streamErr.Error()})
			_ = writeSSE(w, flusher, canFlush, "data: %s\n\n", errFrame)
		}
		return
	}
	if saveErr == nil && !clientDisconnected {
		_ = writeSSE(w, flusher, canFlush, "data: [DONE]\n\n")
	}
}

// ─── 模型管理 ────────────────────────────────────────────────────────

// chatModelReq 模型增改请求体。
// model.ChatModel 的 ApiKey json tag 为 "-"（响应中脱敏），无法直接绑定请求，
// 故用独立 DTO 接收 apiKey 后映射到模型。
type chatModelReq struct {
	ID        int64  `json:"id"`
	ModelName string `json:"modelName"`
	Provider  string `json:"provider"`
	ApiUrl    string `json:"apiUrl"`
	ApiKey    string `json:"apiKey"`
	Enabled   int8   `json:"enabled"`
}

func (r *chatModelReq) toModel() *model.ChatModel {
	return &model.ChatModel{
		BaseModel: model.BaseModel{ID: r.ID},
		ModelName: r.ModelName,
		Provider:  r.Provider,
		ApiUrl:    r.ApiUrl,
		ApiKey:    r.ApiKey,
		Enabled:   r.Enabled,
	}
}

// ListChatModels GET /api/chat/model/list
func ListChatModels(c *gin.Context) {
	models, err := service.ChatSvc.ListModels()
	if err != nil {
		common.ServerError(c, err.Error())
		return
	}
	common.OK(c, models)
}

// PageChatModels GET /api/chat/model/page — 仅管理员，分页查询全部模型（含禁用）
func PageChatModels(c *gin.Context) {
	pg := common.ParsePage(c)
	result, err := service.ChatSvc.PageModels(pg.PageNum, pg.PageSize, c.Query("modelName"))
	if err != nil {
		common.ServerError(c, err.Error())
		return
	}
	common.OK(c, result)
}

// AddChatModel POST /api/chat/model/add — 仅管理员
func AddChatModel(c *gin.Context) {
	var req chatModelReq
	if err := c.ShouldBindJSON(&req); err != nil {
		common.BadRequest(c, err.Error())
		return
	}
	m := req.toModel()
	if err := service.ChatSvc.AddModel(m); err != nil {
		handleBizError(c, err)
		return
	}
	recordAuditLog(c, service.AuditLogInput{
		UserID:       middleware.CurrentUserID(c),
		Action:       "chat_model.add",
		ResourceType: "chat_model",
		ResourceID:   m.ID,
		Detail: gin.H{
			"modelName": m.ModelName,
			"provider":  m.Provider,
		},
	})
	common.OK(c, m)
}

// UpdateChatModel PUT /api/chat/model/update — 仅管理员；apiKey 留空表示保持原值
func UpdateChatModel(c *gin.Context) {
	var req chatModelReq
	if err := c.ShouldBindJSON(&req); err != nil {
		common.BadRequest(c, err.Error())
		return
	}
	if err := service.ChatSvc.UpdateModel(req.toModel()); err != nil {
		handleBizError(c, err)
		return
	}
	recordAuditLog(c, service.AuditLogInput{
		UserID:       middleware.CurrentUserID(c),
		Action:       "chat_model.update",
		ResourceType: "chat_model",
		ResourceID:   req.ID,
		Detail: gin.H{
			"modelName": req.ModelName,
			"provider":  req.Provider,
		},
	})
	common.OKMsg(c, "更新成功")
}

// UpdateChatModelStatus PUT /api/chat/model/status — 仅管理员，启用/禁用模型
func UpdateChatModelStatus(c *gin.Context) {
	var req struct {
		ID      int64 `json:"id" binding:"required"`
		Enabled int8  `json:"enabled"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		common.BadRequest(c, err.Error())
		return
	}
	if err := service.ChatSvc.UpdateModelStatus(req.ID, req.Enabled); err != nil {
		handleBizError(c, err)
		return
	}
	recordAuditLog(c, service.AuditLogInput{
		UserID:       middleware.CurrentUserID(c),
		Action:       "chat_model.status",
		ResourceType: "chat_model",
		ResourceID:   req.ID,
		Detail: gin.H{
			"enabled": req.Enabled,
		},
	})
	common.OKMsg(c, "状态更新成功")
}

// DeleteChatModel DELETE /api/chat/model/:id — 仅管理员
func DeleteChatModel(c *gin.Context) {
	id, err := parseID(c)
	if err != nil {
		return
	}
	if err = service.ChatSvc.DeleteModel(id); err != nil {
		handleBizError(c, err)
		return
	}
	recordAuditLog(c, service.AuditLogInput{
		UserID:       middleware.CurrentUserID(c),
		Action:       "chat_model.delete",
		ResourceType: "chat_model",
		ResourceID:   id,
	})
	common.OKMsg(c, "删除成功")
}
