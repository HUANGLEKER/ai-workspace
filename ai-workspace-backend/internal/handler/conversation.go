package handler

import (
	"context"
	"encoding/json"
	"fmt"
	"github.com/aiworkspace/backend/internal/common"
	"github.com/aiworkspace/backend/internal/middleware"
	"github.com/aiworkspace/backend/internal/service"
	"github.com/aiworkspace/backend/pkg/fastapi"
	"github.com/gin-gonic/gin"
	"strconv"
)

var streamConversation = func(ctx context.Context, path string, body any, onLine func(string) error) error {
	return fastapi.Client.Stream(ctx, path, body, onLine)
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
	fmt.Fprintf(c.Writer, "data: %s\n\n", data)
	c.Writer.Flush()
}
func emitConversationError(c *gin.Context, message string) {
	data, _ := json.Marshal(map[string]string{"error": message})
	fmt.Fprintf(c.Writer, "data: %s\n\n", data)
	c.Writer.Flush()
}
