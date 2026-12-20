package handler

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"strconv"
	"strings"

	"github.com/aiworkspace/backend/internal/common"
	"github.com/aiworkspace/backend/internal/middleware"
	"github.com/aiworkspace/backend/internal/service"
	"github.com/aiworkspace/backend/pkg/fastapi"
	"github.com/gin-gonic/gin"
)

var errClientDisconnected = errors.New("client disconnected")

var streamConversation = func(ctx context.Context, path string, body any, onLine func(string) error) error {
	return fastapi.Client.Stream(ctx, path, body, onLine)
}

func writeSSE(w http.ResponseWriter, flusher http.Flusher, canFlush bool, format string, args ...any) error {
	if _, err := fmt.Fprintf(w, format, args...); err != nil {
		return errClientDisconnected
	}
	if canFlush {
		flusher.Flush()
	}
	return nil
}

func resolveConversationStreamError(ctx context.Context, streamErr error, done bool, regenerate bool, reply string) (finalErr error, disconnected bool) {
	if ctx.Err() != nil || errors.Is(streamErr, errClientDisconnected) {
		return streamErr, true
	}
	if streamErr != nil {
		return streamErr, false
	}
	if !done {
		if regenerate {
			return fmt.Errorf("重新生成未完成，原对话已保留"), false
		}
		return fmt.Errorf("上游流意外中断，未收到结束标志"), false
	}
	if regenerate && strings.TrimSpace(reply) == "" {
		return fmt.Errorf("重新生成未完成，原对话已保留"), false
	}
	return nil, false
}

func deleteConversationMessage(c *gin.Context, rag bool) {
	sid, err := parseID(c)
	if err != nil {
		return
	}
	id, err := strconv.ParseInt(c.Param("messageId"), 10, 64)
	if err != nil || id <= 0 {
		common.BadRequest(c, "消息 ID 无效")
		return
	}
	uid := middleware.CurrentUserID(c)
	if rag {
		err = service.RagSvc.DeleteMessage(sid, uid, id)
	} else {
		err = service.ChatSvc.DeleteMessage(sid, uid, id)
	}
	if err != nil {
		handleBizError(c, err)
		return
	}
	common.OKMsg(c, "已删除")
}
func DeleteChatMessage(c *gin.Context) { deleteConversationMessage(c, false) }
func DeleteRagMessage(c *gin.Context)  { deleteConversationMessage(c, true) }
func emitMessageIDs(c *gin.Context, userID, assistantID int64) {
	data, _ := json.Marshal(map[string]any{"type": "message_ids", "userId": userID, "assistantId": assistantID})
	_, _ = fmt.Fprintf(c.Writer, "data: %s\n\n", data)
	c.Writer.Flush()
}
func emitConversationError(c *gin.Context, message string) {
	data, _ := json.Marshal(map[string]string{"error": message})
	_, _ = fmt.Fprintf(c.Writer, "data: %s\n\n", data)
	c.Writer.Flush()
}
