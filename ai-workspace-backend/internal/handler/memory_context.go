package handler

import (
	"context"
	"strings"

	"go.uber.org/zap"

	"github.com/aiworkspace/backend/internal/model"
	"github.com/aiworkspace/backend/internal/service"
)

func recallMemoryContext(ctx context.Context, userID int64, query, scopeType string, scopeID int64, useMemory bool) []service.MemoryReference {
	empty := make([]service.MemoryReference, 0)
	if !useMemory || service.MemorySvc == nil || strings.TrimSpace(query) == "" {
		return empty
	}
	memories, err := service.MemorySvc.Search(ctx, service.MemorySearchInput{
		UserID: userID, Query: query, ScopeType: scopeType, ScopeID: scopeID,
		TopK: 5, Status: model.MemoryStatusEnabled, IncludeGlobal: true,
	})
	if err != nil {
		zap.L().Warn("Memory 召回失败，已降级跳过", zap.String("scopeType", scopeType), zap.Int64("scopeID", scopeID), zap.Error(err))
		return empty
	}
	if memories == nil {
		return empty
	}
	return memories
}
