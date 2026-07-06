package handler

import (
	"context"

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
