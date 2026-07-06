package handler

import (
	"context"

	"github.com/gin-gonic/gin"
	"go.uber.org/zap"

	"github.com/aiworkspace/backend/internal/service"
)

func recordLLMCall(ctx context.Context, input service.LLMCallInput) {
	if service.ObservabilitySvc == nil {
		return
	}
	if _, err := service.ObservabilitySvc.RecordCallFromContext(context.WithoutCancel(ctx), input); err != nil {
		zap.L().Warn("记录 LLM 调用日志失败", zap.String("module", input.Module), zap.Error(err))
	}
}

func observabilityStatus(err error, ctx context.Context) string {
	if err != nil && ctx.Err() == nil {
		return "FAILED"
	}
	return "SUCCESS"
}

func observabilityError(err error, ctx context.Context) string {
	if err != nil && ctx.Err() == nil {
		return err.Error()
	}
	return ""
}

func recordAuditLog(c *gin.Context, input service.AuditLogInput) {
	if service.ObservabilitySvc == nil {
		return
	}
	input.IP = c.ClientIP()
	input.UserAgent = c.Request.UserAgent()
	if _, err := service.ObservabilitySvc.RecordAuditFromContext(c.Request.Context(), input); err != nil {
		zap.L().Warn("记录审计日志失败", zap.String("action", input.Action), zap.Error(err))
	}
}
