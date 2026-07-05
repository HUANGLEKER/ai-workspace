package service

import (
	"context"
	"testing"
	"time"

	"github.com/aiworkspace/backend/internal/model"
	"gorm.io/gorm"
)

func newObservabilityEnv(t *testing.T) (*ObservabilityService, *gorm.DB) {
	t.Helper()
	db := newTestDB(t)
	if err := db.AutoMigrate(&model.LLMCallLog{}, &model.ModelPrice{}); err != nil {
		t.Fatalf("迁移 observability 表失败: %v", err)
	}
	return NewObservabilityService(db), db
}

func TestObservabilityRecordCallCalculatesCostFromModelPrice(t *testing.T) {
	svc, _ := newObservabilityEnv(t)
	ctx := context.Background()
	if err := svc.UpsertModelPrice(ctx, &model.ModelPrice{
		Provider:         "OpenAI",
		ModelName:        "gpt-test",
		InputPricePer1K:  0.01,
		OutputPricePer1K: 0.03,
		Currency:         "USD",
	}); err != nil {
		t.Fatalf("写入价格失败: %v", err)
	}

	log, err := svc.RecordCall(ctx, LLMCallInput{
		UserID:           userA,
		RequestID:        "req-1",
		TraceID:          "trace-1",
		Module:           "chat",
		ModelName:        "gpt-test",
		Provider:         "OpenAI",
		PromptTokens:     1500,
		CompletionTokens: 500,
		LatencyMS:        240,
		Status:           "SUCCESS",
	})
	if err != nil {
		t.Fatalf("记录调用失败: %v", err)
	}

	if log.TotalTokens != 2000 {
		t.Fatalf("total_tokens 不符: %+v", log)
	}
	if log.Cost != 0.03 {
		t.Fatalf("期望成本 0.03，实际 %.6f", log.Cost)
	}
	if log.Currency != "USD" {
		t.Fatalf("期望 USD，实际 %s", log.Currency)
	}
}

func TestObservabilityPageCallsIsUserScoped(t *testing.T) {
	svc, _ := newObservabilityEnv(t)
	ctx := context.Background()
	_, _ = svc.RecordCall(ctx, LLMCallInput{UserID: userA, Module: "chat", ModelName: "m1", Status: "SUCCESS"})
	_, _ = svc.RecordCall(ctx, LLMCallInput{UserID: userB, Module: "rag", ModelName: "m2", Status: "SUCCESS"})

	page, err := svc.PageCalls(userA, ObservabilityCallQuery{PageNum: 1, PageSize: 10})
	if err != nil {
		t.Fatalf("分页查询失败: %v", err)
	}
	if page.Total != 1 || len(page.List) != 1 {
		t.Fatalf("期望只返回 userA 的 1 条记录，实际 total=%d list=%+v", page.Total, page.List)
	}
	if page.List[0].UserID != userA {
		t.Fatalf("返回了其他用户记录: %+v", page.List[0])
	}
}

func TestObservabilitySummarizesByDateModelAndModule(t *testing.T) {
	svc, _ := newObservabilityEnv(t)
	ctx := context.Background()
	now := time.Date(2026, 7, 5, 10, 30, 0, 0, time.Local)
	_, _ = svc.RecordCall(ctx, LLMCallInput{UserID: userA, Module: "chat", ModelName: "m1", PromptTokens: 10, CompletionTokens: 5, Cost: 0.12, Status: "SUCCESS", CreatedAt: now})
	_, _ = svc.RecordCall(ctx, LLMCallInput{UserID: userA, Module: "chat", ModelName: "m1", PromptTokens: 20, CompletionTokens: 10, Cost: 0.18, Status: "SUCCESS", CreatedAt: now})
	_, _ = svc.RecordCall(ctx, LLMCallInput{UserID: userA, Module: "rag", ModelName: "m2", PromptTokens: 7, CompletionTokens: 3, Cost: 0.05, Status: "FAILED", CreatedAt: now})
	_, _ = svc.RecordCall(ctx, LLMCallInput{UserID: userB, Module: "chat", ModelName: "m1", PromptTokens: 999, CompletionTokens: 1, Cost: 9.99, Status: "SUCCESS", CreatedAt: now})

	summary, err := svc.CostSummary(userA, ObservabilitySummaryQuery{
		From: "2026-07-05",
		To:   "2026-07-05",
	})
	if err != nil {
		t.Fatalf("聚合失败: %v", err)
	}
	if summary.TotalCalls != 3 || summary.TotalTokens != 55 || summary.TotalCost != 0.35 {
		t.Fatalf("总体聚合不符: %+v", summary)
	}
	if len(summary.ByModel) != 2 || summary.ByModel[0].ModelName != "m1" || summary.ByModel[0].TotalCalls != 2 {
		t.Fatalf("模型聚合不符: %+v", summary.ByModel)
	}
	if len(summary.ByModule) != 2 || summary.ByModule[0].Module != "chat" || summary.ByModule[0].TotalTokens != 45 {
		t.Fatalf("模块聚合不符: %+v", summary.ByModule)
	}
	if len(summary.ByDate) != 1 || summary.ByDate[0].Date != "2026-07-05" || summary.ByDate[0].ErrorCalls != 1 {
		t.Fatalf("日期聚合不符: %+v", summary.ByDate)
	}
}
