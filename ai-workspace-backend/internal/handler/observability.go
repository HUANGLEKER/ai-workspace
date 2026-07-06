package handler

import (
	"github.com/gin-gonic/gin"

	"github.com/aiworkspace/backend/internal/common"
	"github.com/aiworkspace/backend/internal/middleware"
	"github.com/aiworkspace/backend/internal/service"
)

func PageLLMCallLogs(c *gin.Context) {
	pg := common.ParsePage(c)
	result, err := service.ObservabilitySvc.PageCalls(middleware.CurrentUserID(c), service.ObservabilityCallQuery{
		PageNum:   pg.PageNum,
		PageSize:  pg.PageSize,
		Module:    c.Query("module"),
		ModelName: c.Query("modelName"),
		Status:    c.Query("status"),
		From:      c.Query("from"),
		To:        c.Query("to"),
	})
	if err != nil {
		common.ServerError(c, err.Error())
		return
	}
	common.OK(c, result)
}

func CostSummary(c *gin.Context) {
	result, err := service.ObservabilitySvc.CostSummary(middleware.CurrentUserID(c), service.ObservabilitySummaryQuery{
		From: c.Query("from"),
		To:   c.Query("to"),
	})
	if err != nil {
		common.ServerError(c, err.Error())
		return
	}
	common.OK(c, result)
}

func ModelRanking(c *gin.Context) {
	result, err := service.ObservabilitySvc.ModelRanking(middleware.CurrentUserID(c), service.ObservabilitySummaryQuery{
		From: c.Query("from"),
		To:   c.Query("to"),
	})
	if err != nil {
		common.ServerError(c, err.Error())
		return
	}
	common.OK(c, result)
}

func PageAuditLogs(c *gin.Context) {
	pg := common.ParsePage(c)
	result, err := service.ObservabilitySvc.PageAuditLogs(middleware.CurrentUserID(c), service.AuditLogQuery{
		PageNum:      pg.PageNum,
		PageSize:     pg.PageSize,
		Action:       c.Query("action"),
		ResourceType: c.Query("resourceType"),
		From:         c.Query("from"),
		To:           c.Query("to"),
	})
	if err != nil {
		common.ServerError(c, err.Error())
		return
	}
	common.OK(c, result)
}

func ListModelPrices(c *gin.Context) {
	prices, err := service.ObservabilitySvc.ListModelPrices(c.Request.Context())
	if err != nil {
		common.ServerError(c, err.Error())
		return
	}
	common.OK(c, prices)
}

func SaveModelPrice(c *gin.Context) {
	var req service.ModelPriceInput
	if err := c.ShouldBindJSON(&req); err != nil {
		common.BadRequest(c, err.Error())
		return
	}
	price, err := service.ObservabilitySvc.SaveModelPrice(c.Request.Context(), req)
	if err != nil {
		handleBizError(c, err)
		return
	}
	_, _ = service.ObservabilitySvc.RecordAuditFromContext(c.Request.Context(), service.AuditLogInput{
		UserID:       middleware.CurrentUserID(c),
		Action:       "model_price.upsert",
		ResourceType: "model_price",
		ResourceID:   price.ID,
		IP:           c.ClientIP(),
		UserAgent:    c.Request.UserAgent(),
		Detail: gin.H{
			"provider":  price.Provider,
			"modelName": price.ModelName,
			"currency":  price.Currency,
		},
	})
	common.OK(c, price)
}
