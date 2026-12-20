package handler

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"go.uber.org/zap"

	"github.com/aiworkspace/backend/internal/common"
	"github.com/aiworkspace/backend/internal/middleware"
	"github.com/aiworkspace/backend/internal/model"
	"github.com/aiworkspace/backend/internal/service"
)

// ─── 知识库问答会话 ───────────────────────────────────────────────────
//
// 与 chat 会话同构但独立成表（rag_session/rag_message），额外绑定一个知识库。
// 让知识库问答具备「会话历史持久化 + 多轮上下文 + 引用来源落库」能力。

// ListRagSessions GET /api/rag/session/list?kbId= — 查询当前用户的问答会话（可按知识库过滤）
func ListRagSessions(c *gin.Context) {
	kbID, _ := strconv.ParseInt(c.Query("kbId"), 10, 64)
	sessions, err := service.RagSvc.ListSessions(middleware.CurrentUserID(c), kbID)
	if err != nil {
		common.ServerError(c, err.Error())
		return
	}
	common.OK(c, sessions)
}

// AddRagSession POST /api/rag/session/add — 新建问答会话（绑定知识库）
func AddRagSession(c *gin.Context) {
	var sess model.RagSession
	if err := c.ShouldBindJSON(&sess); err != nil {
		common.BadRequest(c, err.Error())
		return
	}
	if sess.KbID <= 0 {
		common.BadRequest(c, "kbId 无效")
		return
	}
	userID := middleware.CurrentUserID(c)
	// 校验知识库归属，防止把会话绑到他人知识库
	if _, err := service.KBSvc.GetOwned(sess.KbID, userID); err != nil {
		handleBizError(c, err)
		return
	}
	if err := service.RagSvc.CreateSession(&sess, userID); err != nil {
		handleBizError(c, err)
		return
	}
	common.OK(c, sess)
}

// RenameRagSession PUT /api/rag/session/:id — 重命名问答会话
func RenameRagSession(c *gin.Context) {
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
	if err := service.RagSvc.RenameSession(id, middleware.CurrentUserID(c), req.Title); err != nil {
		handleBizError(c, err)
		return
	}
	common.OKMsg(c, "重命名成功")
}

func UpdateRagSessionPreferences(c *gin.Context) {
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
	if err := service.RagSvc.SetSessionPreferences(id, middleware.CurrentUserID(c), req.Pinned, req.Favorite); err != nil {
		handleBizError(c, err)
		return
	}
	common.OKMsg(c, "会话偏好已更新")
}

// UpdateRagSessionPrompt PUT /api/rag/session/:id/prompt — 设置/清除会话级系统提示词
// 来自提示词中心的「设为系统提示词」动作；空 systemPrompt 表示清除
func UpdateRagSessionPrompt(c *gin.Context) {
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
	if err := service.RagSvc.SetSystemPrompt(id, middleware.CurrentUserID(c), req.SystemPrompt); err != nil {
		handleBizError(c, err)
		return
	}
	common.OKMsg(c, "已更新系统提示词")
}

// DeleteRagSession DELETE /api/rag/session/:id — 删除问答会话（级联删除消息）
func DeleteRagSession(c *gin.Context) {
	id, err := parseID(c)
	if err != nil {
		return
	}
	if err = service.RagSvc.DeleteSession(id, middleware.CurrentUserID(c)); err != nil {
		handleBizError(c, err)
		return
	}
	common.OKMsg(c, "删除成功")
}

// ClearRagMessages DELETE /api/rag/session/:id/messages — 清空会话消息（保留会话）
func ClearRagMessages(c *gin.Context) {
	id, err := parseID(c)
	if err != nil {
		return
	}
	if err = service.RagSvc.ClearMessages(id, middleware.CurrentUserID(c)); err != nil {
		handleBizError(c, err)
		return
	}
	common.OKMsg(c, "已清空")
}

// ListRagMessages GET /api/rag/session/:id/messages — 查询会话消息历史
func ListRagMessages(c *gin.Context) {
	id, err := parseID(c)
	if err != nil {
		return
	}
	// 校验会话归属，防止越权读取他人消息
	if _, err = service.RagSvc.GetOwnedSession(id, middleware.CurrentUserID(c)); err != nil {
		handleBizError(c, err)
		return
	}
	messages, err := service.RagSvc.ListMessages(id)
	if err != nil {
		common.ServerError(c, err.Error())
		return
	}
	common.OK(c, messages)
}

// ─── SSE 知识库问答 ──────────────────────────────────────────────────

type ragChatRequest struct {
	SessionID           int64  `json:"sessionId" binding:"required"`
	Question            string `json:"question"`
	RegenerateMessageID int64  `json:"regenerateMessageId"`
	TopK                int    `json:"topK"`
	Model               string `json:"model"`
	WebSearch           bool   `json:"webSearch"`
	UseMemory           bool   `json:"useMemory"`
}

func buildRAGFastAPIBody(
	sess *model.RagSession,
	req ragChatRequest,
	history []map[string]string,
	memoryContext any,
	activeVersions map[string]int64,
) map[string]any {
	return map[string]any{
		"kb_id":             strconv.FormatInt(sess.KbID, 10),
		"question":          req.Question,
		"session_id":        strconv.FormatInt(req.SessionID, 10),
		"top_k":             req.TopK,
		"stream":            true,
		"enable_web_search": req.WebSearch,
		"history":           history,
		"memory_context":    memoryContext,
		"active_versions":   activeVersions,
	}
}

// RAGChat POST /api/rag/chat — SSE 流式 RAG 问答，代理 FastAPI /rag/chat
//
// 流程（对齐 chat 的持久化 + 断连保存）：
//  1. 校验会话与知识库归属（防 IDOR）
//  2. 组装多轮上下文历史（最近 N 条），再持久化本轮用户问题
//  3. 默认标题会话用首条问题自动起名，先推 title 元数据帧
//  4. 代理 FastAPI /rag/chat SSE 流到浏览器，沿途缓冲答案 + 来源 + token
//  5. 流结束/断连后持久化 assistant 回复（含 sources JSON）
func RAGChat(c *gin.Context) {
	var req ragChatRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		common.BadRequest(c, err.Error())
		return
	}

	userID := middleware.CurrentUserID(c)
	// 校验问答会话归属
	sess, err := service.RagSvc.GetOwnedSession(req.SessionID, userID)
	if err != nil {
		handleBizError(c, err)
		return
	}
	// 校验绑定的知识库仍归属当前用户，防止越权检索
	if _, err := service.KBSvc.GetOwned(sess.KbID, userID); err != nil {
		handleBizError(c, err)
		return
	}

	activeVersions, err := service.KBSvc.ActiveDocumentVersions(c.Request.Context(), sess.KbID, userID)
	if err != nil {
		handleBizError(c, err)
		return
	}

	if req.TopK <= 0 {
		req.TopK = 4
	}
	// 配额与实际调用均使用持久化会话绑定模型，禁止客户端伪造模型切换限流桶。
	req.Model = sess.ModelName
	resolvedModel, err := service.ChatSvc.ResolveEnabledModel(req.Model)
	if err != nil {
		handleBizError(c, err)
		return
	}
	if !middleware.EnforceModelRateLimit(c, req.Model) {
		return
	}
	turn, err := service.RagSvc.BeginTurn(req.SessionID, userID, req.RegenerateMessageID, req.Question)
	if err != nil {
		handleBizError(c, err)
		return
	}
	req.Question = turn.Content
	memoryContext := recallMemoryContext(c.Request.Context(), userID, req.Question, "rag", req.SessionID, req.UseMemory)

	// 多轮上下文：取本轮之前的历史消息，再持久化当前问题（避免把当前问题混入 history）
	history, err := service.RagSvc.TurnContext(turn, 0)
	if err != nil {
		common.ServerError(c, err.Error())
		return
	}
	historyMsgs := make([]map[string]string, 0, len(history))
	for _, m := range history {
		if m.ID >= turn.ID {
			continue
		}
		historyMsgs = append(historyMsgs, map[string]string{"role": m.Role, "content": m.Content})
	}

	// 默认标题会话用首条问题自动起名，置于发送 SSE 头之前以便普通 JSON 错误兜底
	oldTitle := sess.Title
	autoTitle := service.RagSvc.AutoTitleFromFirstMessage(sess, req.Question)
	titleChanged := autoTitle != oldTitle

	// FastAPI 的 Pydantic 模型要求 kb_id 为字符串，传整数会触发 422 校验错误
	body := buildRAGFastAPIBody(sess, req, historyMsgs, memoryContext, activeVersions)
	// 会话绑定了系统提示词（来自提示词中心）：透传给 FastAPI，与 RAG 引用规则
	// 一并注入为 system 消息，让回答符合提示词设定的风格/角色
	if sess.SystemPrompt != "" {
		body["system_prompt"] = sess.SystemPrompt
	}
	if req.Model != "" {
		body["model"] = req.Model
		if resolvedModel.LLMConfig != nil {
			body["llm_config"] = resolvedModel.LLMConfig
		}
	}
	provider := resolvedModel.Provider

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

	var answer strings.Builder
	var sourcesJSON string
	var usage conversationUsage
	ctx := c.Request.Context()
	start := time.Now()

	done := false
	streamErr := streamConversation(ctx, "/rag/chat", body, func(line string) error {
		if strings.TrimSpace(line) == "" {
			return nil
		}
		if strings.HasPrefix(line, "data: ") {
			data := strings.TrimPrefix(line, "data: ")
			if strings.TrimSpace(data) == "[DONE]" {
				done = true
				return nil
			}
			if strings.TrimSpace(data) != "[DONE]" {
				var payload map[string]any
				if err := json.Unmarshal([]byte(data), &payload); err == nil {
					if message, ok := payload["error"].(string); ok && message != "" {
						return fmt.Errorf("%s", message)
					}
					if token, ok := payload["token"].(string); ok {
						answer.WriteString(token)
					}
					switch payload["type"] {
					case "sources":
						// 缓存最新一版 sources（结束前会重发带 cited 的修订版），随 assistant 落库
						if raw, mErr := json.Marshal(payload["sources"]); mErr == nil {
							sourcesJSON = string(raw)
						}
					case "usage_round":
						usage.startRound(payload)
					case "usage":
						usage.add(payload)
					}
				}
			}
		}
		// 原样透传 SSE 行到浏览器，由前端 streamSSE.extract / onMeta 分拣；写失败中止上游转发
		return writeSSE(w, flusher, canFlush, "%s\n\n", line)
	})
	streamErr, clientDisconnected := resolveConversationStreamError(ctx, streamErr, done, req.RegenerateMessageID > 0, answer.String())
	recordLLMCall(ctx, service.LLMCallInput{
		UserID:           userID,
		Module:           "rag",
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
	// 普通发送保留部分内容和来源，重新生成仅在提交前未取消时保存完整结果。
	if answer.Len() > 0 && (req.RegenerateMessageID == 0 || (streamErr == nil && !clientDisconnected)) {
		var assistantID int64
		commitCtx := context.Background()
		if req.RegenerateMessageID > 0 {
			commitCtx = ctx
		}
		assistantID, saveErr = service.RagSvc.CommitTurnContext(commitCtx, req.SessionID, userID, turn, answer.String(), sourcesJSON, usage.messageTokens())
		if saveErr != nil {
			if req.RegenerateMessageID > 0 && (errors.Is(saveErr, context.Canceled) || ctx.Err() != nil) {
				clientDisconnected = true
				zap.L().Debug("RAG 重新生成提交前已取消，已回滚", zap.Int64("sessionId", req.SessionID))
			} else {
				zap.L().Error("保存 RAG assistant 消息失败", zap.Int64("sessionId", req.SessionID), zap.Error(saveErr))
			}
		}
		if !clientDisconnected {
			if saveErr == nil {
				emitMessageIDs(c, turn.ID, assistantID)
			} else {
				emitConversationError(c, "保存回复失败，请重新加载会话")
			}
		}
	}
	if streamErr != nil {
		if !clientDisconnected {
			zap.L().Error("RAG 流式调用失败", zap.Int64("sessionId", req.SessionID), zap.Error(streamErr))
			errFrame, _ := json.Marshal(map[string]string{"error": streamErr.Error()})
			_ = writeSSE(w, flusher, canFlush, "data: %s\n\n", errFrame)
		}
		return
	}
	if saveErr == nil && !clientDisconnected {
		_ = writeSSE(w, flusher, canFlush, "data: [DONE]\n\n")
	}

}
