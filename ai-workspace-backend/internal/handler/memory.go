package handler

import (
	"context"
	"encoding/json"
	"strconv"

	"github.com/gin-gonic/gin"

	"github.com/aiworkspace/backend/internal/common"
	"github.com/aiworkspace/backend/internal/middleware"
	"github.com/aiworkspace/backend/internal/model"
	"github.com/aiworkspace/backend/internal/repository"
	"github.com/aiworkspace/backend/internal/service"
)

func PageMemories(c *gin.Context) {
	pg := common.ParsePage(c)
	var status *int8
	if s := c.Query("status"); s != "" {
		v, err := strconv.ParseInt(s, 10, 8)
		if err != nil {
			common.BadRequest(c, "status 无效")
			return
		}
		st := int8(v)
		status = &st
	}
	result, err := service.MemorySvc.Page(middleware.CurrentUserID(c), repository.MemoryQuery{
		PageNum: pg.PageNum, PageSize: pg.PageSize, Keyword: c.Query("keyword"),
		MemoryType: c.Query("memoryType"), ScopeType: c.Query("scopeType"), Status: status,
	})
	if err != nil {
		common.ServerError(c, err.Error())
		return
	}
	common.OK(c, result)
}

func GetMemory(c *gin.Context) {
	id, err := parseID(c)
	if err != nil {
		return
	}
	item, err := service.MemorySvc.GetOwned(id, middleware.CurrentUserID(c))
	if err != nil {
		handleBizError(c, err)
		return
	}
	common.OK(c, item)
}

func AddMemory(c *gin.Context) {
	var item model.MemoryItem
	if err := c.ShouldBindJSON(&item); err != nil {
		common.BadRequest(c, err.Error())
		return
	}
	if err := service.MemorySvc.Create(c.Request.Context(), &item, middleware.CurrentUserID(c)); err != nil {
		handleBizError(c, err)
		return
	}
	common.OK(c, item)
}

func UpdateMemory(c *gin.Context) {
	id, err := parseID(c)
	if err != nil {
		return
	}
	var item model.MemoryItem
	if err := c.ShouldBindJSON(&item); err != nil {
		common.BadRequest(c, err.Error())
		return
	}
	item.ID = id
	if err := service.MemorySvc.Update(c.Request.Context(), &item, middleware.CurrentUserID(c)); err != nil {
		handleBizError(c, err)
		return
	}
	common.OKMsg(c, "更新成功")
}

func DeleteMemory(c *gin.Context) {
	id, err := parseID(c)
	if err != nil {
		return
	}
	if err = service.MemorySvc.Delete(c.Request.Context(), id, middleware.CurrentUserID(c)); err != nil {
		handleBizError(c, err)
		return
	}
	common.OKMsg(c, "删除成功")
}

func EnableMemory(c *gin.Context) {
	id, err := parseID(c)
	if err != nil {
		return
	}
	if err = service.MemorySvc.Enable(c.Request.Context(), id, middleware.CurrentUserID(c)); err != nil {
		handleBizError(c, err)
		return
	}
	common.OKMsg(c, "已启用")
}

func DisableMemory(c *gin.Context) {
	id, err := parseID(c)
	if err != nil {
		return
	}
	if err = service.MemorySvc.Disable(c.Request.Context(), id, middleware.CurrentUserID(c)); err != nil {
		handleBizError(c, err)
		return
	}
	common.OKMsg(c, "已禁用")
}

func ExtractMemory(c *gin.Context) {
	var input struct {
		ScopeType      string                  `json:"scopeType"`
		ScopeID        int64                   `json:"scopeId"`
		SourceType     string                  `json:"sourceType"`
		SourceID       int64                   `json:"sourceId"`
		Messages       []service.MemoryMessage `json:"messages"`
		Model          string                  `json:"model"`
		Provider       json.RawMessage         `json:"llm_config"`
		LegacyScope    string                  `json:"scope_type"`
		LegacyScopeID  int64                   `json:"scope_id"`
		LegacySource   string                  `json:"source_type"`
		LegacySourceID int64                   `json:"source_id"`
	}
	if err := c.ShouldBindJSON(&input); err != nil {
		common.BadRequest(c, err.Error())
		return
	}
	if len(input.Provider) > 0 {
		common.BadRequest(c, "不能从浏览器指定模型供应商配置")
		return
	}
	if input.ScopeType == "" {
		input.ScopeType = input.LegacyScope
	}
	if input.ScopeID == 0 {
		input.ScopeID = input.LegacyScopeID
	}
	if input.SourceType == "" {
		input.SourceType = input.LegacySource
	}
	if input.SourceID == 0 {
		input.SourceID = input.LegacySourceID
	}
	req := service.ExtractMemoryInput{ScopeType: input.ScopeType, ScopeID: input.ScopeID, SourceType: input.SourceType, SourceID: input.SourceID, Messages: input.Messages, Model: input.Model}
	req.UserID = middleware.CurrentUserID(c)
	req.LlmConfig = nil // Public clients never supply provider credentials or URLs.
	if err := service.ChatSvc.RequireEnabledModel(req.Model); err != nil {
		handleBizError(c, err)
		return
	}
	if !middleware.EnforceModelRateLimit(c, req.Model) {
		return
	}
	if cfg := service.LlmConfigBody(service.ChatSvc.GetModelConfigByName(req.Model)); cfg != nil {
		req.LlmConfig = map[string]any{"api_key": cfg["api_key"], "api_base": cfg["api_base"]}
	}
	items, err := service.MemorySvc.Extract(context.WithoutCancel(c.Request.Context()), req)
	if err != nil {
		handleBizError(c, err)
		return
	}
	common.OK(c, items)
}

func SearchMemory(c *gin.Context) {
	var req service.MemorySearchInput
	if err := c.ShouldBindJSON(&req); err != nil {
		common.BadRequest(c, err.Error())
		return
	}
	req.UserID = middleware.CurrentUserID(c)
	memories, err := service.MemorySvc.Search(c.Request.Context(), req)
	if err != nil {
		handleBizError(c, err)
		return
	}
	common.OK(c, memories)
}
