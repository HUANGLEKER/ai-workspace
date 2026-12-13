package handler

import (
	"io"
	"net/http"
	"strconv"

	"github.com/gin-gonic/gin"

	"github.com/aiworkspace/backend/internal/common"
	"github.com/aiworkspace/backend/internal/middleware"
	"github.com/aiworkspace/backend/internal/model"
	"github.com/aiworkspace/backend/internal/service"
)

func ListWebhookEndpoints(c *gin.Context) {
	items, err := service.WebhookSvc.ListEndpoints(middleware.CurrentUserID(c))
	if err != nil {
		common.ServerError(c, err.Error())
		return
	}
	common.OK(c, newWebhookEndpointResponses(items))
}

func AddWebhookEndpoint(c *gin.Context) {
	var endpoint model.WebhookEndpoint
	if err := c.ShouldBindJSON(&endpoint); err != nil {
		common.BadRequest(c, err.Error())
		return
	}
	if err := service.WebhookSvc.CreateEndpoint(&endpoint, middleware.CurrentUserID(c)); err != nil {
		handleBizError(c, err)
		return
	}
	common.OK(c, newWebhookEndpointResponse(endpoint))
}

func DeleteWebhookEndpoint(c *gin.Context) {
	id, err := parseID(c)
	if err != nil {
		return
	}
	if err := service.WebhookSvc.DeleteEndpoint(id, middleware.CurrentUserID(c)); err != nil {
		handleBizError(c, err)
		return
	}
	common.OKMsg(c, "删除成功")
}

func PageWebhookEvents(c *gin.Context) {
	result, err := service.WebhookSvc.PageEvents(middleware.CurrentUserID(c), common.ParsePage(c))
	if err != nil {
		common.ServerError(c, err.Error())
		return
	}
	common.OK(c, result)
}

// Both names use the same signature format. Reject ambiguous or duplicate headers.
func webhookSignatureHeader(headers http.Header) string {
	primary, alias := headers.Values("X-AI-Workspace-Signature"), headers.Values("X-Webhook-Signature")
	if len(primary)+len(alias) != 1 {
		return ""
	}
	if len(primary) == 1 {
		return primary[0]
	}
	return alias[0]
}

func TriggerWebhook(c *gin.Context) {
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 1<<20)
	body, err := io.ReadAll(c.Request.Body)
	if err != nil {
		common.BadRequest(c, err.Error())
		return
	}
	timestamp, parseErr := strconv.ParseInt(c.GetHeader("X-AI-Workspace-Timestamp"), 10, 64)
	if parseErr != nil {
		common.BadRequest(c, "Webhook 时间戳无效")
		return
	}
	result, err := service.WebhookSvc.Trigger(c.Request.Context(), c.Param("path"), c.GetHeader("X-Event-Type"), c.GetHeader("X-AI-Workspace-Event-ID"), timestamp, body, webhookSignatureHeader(c.Request.Header))
	if err != nil {
		handleBizError(c, err)
		return
	}
	common.OK(c, result)
}
