package handler

import (
	"io"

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

func TriggerWebhook(c *gin.Context) {
	body, err := io.ReadAll(c.Request.Body)
	if err != nil {
		common.BadRequest(c, err.Error())
		return
	}
	result, err := service.WebhookSvc.Trigger(c.Request.Context(), c.Param("path"), c.GetHeader("X-Event-Type"), body, c.GetHeader("X-AI-Workspace-Signature"))
	if err != nil {
		handleBizError(c, err)
		return
	}
	common.OK(c, result)
}
