package service

import (
	"context"
	"testing"
	"time"

	"github.com/aiworkspace/backend/internal/model"
	"github.com/aiworkspace/backend/internal/repository"
	"github.com/aiworkspace/backend/pkg/reqid"
	"gorm.io/gorm"
)

func newObservabilityEnv(t *testing.T) (*ObservabilityService, *gorm.DB) {
	t.Helper()
	db := newTestDB(t)
	if err := db.AutoMigrate(&model.LLMCallLog{}, &model.ModelPrice{}, &model.AuditLog{}); err != nil {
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

	if *log.TotalTokens != 2000 {
		t.Fatalf("total_tokens 不符: %+v", log)
	}
	if *log.Cost != 0.03 {
		t.Fatalf("期望成本 0.03，实际 %.6f", *log.Cost)
	}
	if log.Currency != "USD" {
		t.Fatalf("期望 USD，实际 %s", log.Currency)
	}
}

func TestObservabilitySaveModelPriceValidatesAndUpserts(t *testing.T) {
	svc, _ := newObservabilityEnv(t)
	ctx := context.Background()

	if _, err := svc.SaveModelPrice(ctx, ModelPriceInput{
		Provider:         "OpenAI",
		ModelName:        "gpt-test",
		InputPricePer1K:  0.01,
		OutputPricePer1K: 0.03,
	}); err != nil {
		t.Fatalf("保存模型价格失败: %v", err)
	}
	updated, err := svc.SaveModelPrice(ctx, ModelPriceInput{
		Provider:         "OpenAI",
		ModelName:        "gpt-test",
		InputPricePer1K:  0.02,
		OutputPricePer1K: 0.04,
		Currency:         "CNY",
	})
	if err != nil {
		t.Fatalf("更新模型价格失败: %v", err)
	}
	if updated.Currency != "CNY" || updated.InputPricePer1K != 0.02 || updated.OutputPricePer1K != 0.04 {
		t.Fatalf("模型价格未按最新请求覆盖: %+v", updated)
	}

	prices, err := svc.ListModelPrices(ctx)
	if err != nil {
		t.Fatalf("查询模型价格失败: %v", err)
	}
	if len(prices) != 1 {
		t.Fatalf("期望 upsert 后只有 1 条价格，实际 %+v", prices)
	}
	if prices[0].Currency != "CNY" {
		t.Fatalf("期望 currency=CNY，实际 %+v", prices[0])
	}
}

func TestObservabilitySaveModelPriceRejectsInvalidInput(t *testing.T) {
	svc, _ := newObservabilityEnv(t)
	ctx := context.Background()

	cases := []ModelPriceInput{
		{ModelName: "gpt-test", InputPricePer1K: 0.01, OutputPricePer1K: 0.03},
		{Provider: "OpenAI", InputPricePer1K: 0.01, OutputPricePer1K: 0.03},
		{Provider: "OpenAI", ModelName: "gpt-test", InputPricePer1K: -0.01, OutputPricePer1K: 0.03},
		{Provider: "OpenAI", ModelName: "gpt-test", InputPricePer1K: 0.01, OutputPricePer1K: -0.03},
	}
	for _, tc := range cases {
		if _, err := svc.SaveModelPrice(ctx, tc); err == nil {
			t.Fatalf("期望非法价格输入被拒绝: %+v", tc)
		}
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
	_, _ = svc.RecordCall(ctx, LLMCallInput{UserID: userA, Module: "chat", ModelName: "m1", PromptTokens: 10, CompletionTokens: 5, LatencyMS: 90, Cost: 0.12, Status: "SUCCESS", CreatedAt: now})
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
	if summary.PromptTokens != 37 || summary.CompletionTokens != 18 || summary.AvgLatencyMs != 30 || summary.FailedCalls != 1 {
		t.Fatalf("成本接口明细不符: %+v", summary)
	}
	if summary.TotalCalls != 3 || summary.TotalTokens != 55 || summary.TotalCost == nil || *summary.TotalCost != 0.35 || summary.Currency != "USD" || summary.MixedCurrency {
		t.Fatalf("总体聚合不符: %+v", summary)
	}
	if summary.SuccessRate != 0.666667 || summary.ErrorRate != 0.333333 {
		t.Fatalf("成功率/错误率不符: %+v", summary)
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

func TestObservabilityModelRankingOrdersByCost(t *testing.T) {
	svc, _ := newObservabilityEnv(t)
	ctx := context.Background()
	now := time.Date(2026, 7, 5, 10, 30, 0, 0, time.Local)
	_, _ = svc.RecordCall(ctx, LLMCallInput{UserID: userA, Module: "chat", ModelName: "cheap", Cost: 0.01, Status: "SUCCESS", CreatedAt: now})
	_, _ = svc.RecordCall(ctx, LLMCallInput{UserID: userA, Module: "rag", ModelName: "expensive", Cost: 0.30, Status: "SUCCESS", CreatedAt: now})
	_, _ = svc.RecordCall(ctx, LLMCallInput{UserID: userA, Module: "agent", ModelName: "expensive", Cost: 0.20, Status: "FAILED", CreatedAt: now})
	_, _ = svc.RecordCall(ctx, LLMCallInput{UserID: userB, Module: "chat", ModelName: "other-user", Cost: 9.99, Status: "SUCCESS", CreatedAt: now})

	rows, err := svc.ModelRanking(userA, ObservabilitySummaryQuery{From: "2026-07-05", To: "2026-07-05"})
	if err != nil {
		t.Fatalf("模型排名失败: %v", err)
	}
	if len(rows) != 2 || rows[0].ModelName != "expensive" || rows[0].TotalCost == nil || *rows[0].TotalCost != 0.5 || rows[0].ErrorRate != 0.5 {
		t.Fatalf("模型排名不符: %+v", rows)
	}
}

func TestObservabilityMixedCurrencyAndUnknownBreakdown(t *testing.T) {
	svc, _ := newObservabilityEnv(t)
	ctx := context.Background()
	now := time.Date(2026, 7, 6, 10, 0, 0, 0, time.Local)
	_, _ = svc.RecordCall(ctx, LLMCallInput{UserID: userA, Module: "chat", ModelName: "usd-m", PromptTokens: 100, CompletionTokens: 50, Cost: 1.0, Currency: "usd", Status: "SUCCESS", CreatedAt: now})
	_, _ = svc.RecordCall(ctx, LLMCallInput{UserID: userA, Module: "chat", ModelName: "cny-m", PromptTokens: 100, CompletionTokens: 50, Cost: 7.0, Currency: "CNY", Status: "SUCCESS", CreatedAt: now})
	// Missing price (usage known)
	_, _ = svc.RecordCall(ctx, LLMCallInput{UserID: userA, Module: "chat", ModelName: "unpriced-m", PromptTokens: 10, CompletionTokens: 20, Status: "SUCCESS", CreatedAt: now})
	// Missing usage
	_, _ = svc.RecordCall(ctx, LLMCallInput{UserID: userA, Module: "chat", ModelName: "no-usage-m", UsageUnknown: true, Status: "SUCCESS", CreatedAt: now})

	summary, err := svc.CostSummary(userA, ObservabilitySummaryQuery{From: "2026-07-06", To: "2026-07-06"})
	if err != nil {
		t.Fatalf("聚合失败: %v", err)
	}
	if summary.TotalCost != nil || !summary.MixedCurrency || summary.Currency != "MIXED" {
		t.Fatalf("混币种不得直接相加: %+v", summary)
	}
	if len(summary.CostsByCurrency) != 2 ||
		summary.CostsByCurrency[0].Currency != "CNY" || summary.CostsByCurrency[0].TotalCost != 7 ||
		summary.CostsByCurrency[1].Currency != "USD" || summary.CostsByCurrency[1].TotalCost != 1 {
		t.Fatalf("按币种小计不符: %+v", summary.CostsByCurrency)
	}
	if summary.UnknownCalls != 2 || summary.UsageUnknownCalls != 1 || summary.PriceUnknownCalls != 1 {
		t.Fatalf("缺失统计拆分不符: unknown=%d usage=%d price=%d", summary.UnknownCalls, summary.UsageUnknownCalls, summary.PriceUnknownCalls)
	}
}

func TestObservabilityAuditLogIsUserScoped(t *testing.T) {
	svc, _ := newObservabilityEnv(t)
	ctx := reqid.With(context.Background(), "req-audit")

	log, err := svc.RecordAuditFromContext(ctx, AuditLogInput{
		UserID:       userA,
		Action:       "model.update",
		ResourceType: "chat_model",
		ResourceID:   42,
		IP:           "127.0.0.1",
		UserAgent:    "test-agent",
		Detail:       map[string]any{"modelName": "gpt-test"},
	})
	if err != nil {
		t.Fatalf("记录审计日志失败: %v", err)
	}
	if log.RequestID != "req-audit" || log.Detail == "" {
		t.Fatalf("审计日志字段不符: %+v", log)
	}
	_, _ = svc.RecordAuditFromContext(context.Background(), AuditLogInput{
		UserID:       userB,
		Action:       "kb.delete",
		ResourceType: "kb",
		ResourceID:   7,
	})

	page, err := svc.PageAuditLogs(userA, AuditLogQuery{PageNum: 1, PageSize: 10})
	if err != nil {
		t.Fatalf("分页查询审计日志失败: %v", err)
	}
	if page.Total != 1 || len(page.List) != 1 || page.List[0].UserID == nil || *page.List[0].UserID != userA {
		t.Fatalf("审计日志未按用户隔离: %+v", page)
	}
}

func TestObservabilityRecordCallFromContextFillsRequestID(t *testing.T) {
	svc, _ := newObservabilityEnv(t)
	ctx := reqid.With(context.Background(), "req-observe")

	log, err := svc.RecordCallFromContext(ctx, LLMCallInput{
		UserID:           userA,
		Module:           "chat",
		ModelName:        "m1",
		CompletionTokens: 12,
		Status:           "SUCCESS",
	})
	if err != nil {
		t.Fatalf("记录调用失败: %v", err)
	}
	if log.RequestID != "req-observe" {
		t.Fatalf("期望 request_id=req-observe，实际 %q", log.RequestID)
	}
	if *log.TotalTokens != 12 {
		t.Fatalf("total_tokens 不符: %+v", log)
	}
}

func TestObservabilityTokenUsageFromAgentSteps(t *testing.T) {
	usage := TokenUsageFromAgentSteps([]model.AgentRunStep{
		{TokenUsage: `{"prompt_tokens":10,"completion_tokens":5}`},
		{TokenUsage: `{"promptTokens":7,"completionTokens":3,"totalTokens":12}`},
		{TokenUsage: `{bad json}`},
	})

	if usage.PromptTokens != 17 || usage.CompletionTokens != 8 || usage.TotalTokens != 27 {
		t.Fatalf("token usage 汇总不符: %+v", usage)
	}
}

func TestObservabilityUnknownUsageIsNullableAndCounted(t *testing.T) {
	svc, _ := newObservabilityEnv(t)
	log, err := svc.RecordCall(context.Background(), LLMCallInput{UserID: userA, Module: "chat", ModelName: "test", UsageUnknown: true})
	if err != nil {
		t.Fatal(err)
	}
	if log.PromptTokens != nil || log.CompletionTokens != nil || log.TotalTokens != nil || log.Cost != nil {
		t.Fatalf("unknown usage fabricated: %+v", log)
	}
	summary, err := svc.CostSummary(userA, ObservabilitySummaryQuery{})
	if err != nil {
		t.Fatal(err)
	}
	if summary.UnknownCalls != 1 {
		t.Fatalf("unknown calls=%d", summary.UnknownCalls)
	}
}

func TestObservabilityLocalDayUsesExplicitTimeBoundaries(t *testing.T) {
	_, db := newObservabilityEnv(t)
	for _, stamp := range []string{"2026-10-09T15:59:59Z", "2026-10-09T16:00:00Z", "2026-10-10T15:59:59Z", "2026-10-10T16:00:00Z"} {
		at, _ := time.Parse(time.RFC3339, stamp)
		row := model.LLMCallLog{BaseModel: model.BaseModel{CreatedAt: at.In(time.Local)}, UserID: userA, Module: "chat"}
		if err := db.Create(&row).Error; err != nil {
			t.Fatal(err)
		}
	}
	repo := repository.NewObservabilityRepository(db)
	query := repository.ObservabilityCallQuery{From: "2026-10-10T00:00:00+08:00", To: "2026-10-11T00:00:00+08:00"}
	page, err := repo.PageCalls(userA, query)
	if err != nil || page.Total != 2 {
		t.Fatalf("local-day calls=%d err=%v", page.Total, err)
	}
	summary, err := repo.SummaryTotal(userA, repository.ObservabilitySummaryQuery{From: query.From, To: query.To})
	if err != nil || summary.TotalCalls != 2 {
		t.Fatalf("local-day summary=%d err=%v", summary.TotalCalls, err)
	}
	start, _ := time.Parse(time.RFC3339, "2026-10-09T16:00:00Z")
	legacyDay := start.In(time.Local).Format("2006-01-02")
	page, err = repo.PageCalls(userA, repository.ObservabilityCallQuery{From: legacyDay, To: legacyDay})
	if err != nil || page.Total != 2 {
		t.Fatalf("legacy date calls=%d err=%v", page.Total, err)
	}
}

func TestMissingPricePreservesTokens(t *testing.T) {
	svc, _ := newObservabilityEnv(t)
	log, err := svc.RecordCall(context.Background(), LLMCallInput{ModelName: "unpriced", PromptTokens: 5})
	if err != nil || log.Cost != nil || log.TotalTokens == nil || *log.TotalTokens != 5 {
		t.Fatalf("log=%+v err=%v", log, err)
	}
}

func TestKnownFreeModelAndPartialUsage(t *testing.T) {
	svc, _ := newObservabilityEnv(t)
	ctx := context.Background()
	if err := svc.UpsertModelPrice(ctx, &model.ModelPrice{ModelName: "free", Provider: "p", Currency: "USD"}); err != nil {
		t.Fatal(err)
	}
	input := LLMCallInput{UserID: userA, ModelName: "free", Provider: "p", PromptTokens: 5}
	log, err := svc.RecordCall(ctx, input)
	if err != nil || log.Cost == nil || *log.Cost != 0 {
		t.Fatal(log, err)
	}
	input.UsageUnknown = true
	input.PromptKnown = true
	log, err = svc.RecordCall(ctx, input)
	if err != nil || log.Cost != nil || log.TotalTokens != nil || log.CompletionTokens != nil || *log.PromptTokens != 5 {
		t.Fatal(log, err)
	}
	summary, err := svc.CostSummary(userA, ObservabilitySummaryQuery{})
	if err != nil || summary.UnknownCalls != 1 || summary.TotalTokens != 10 {
		t.Fatal(summary, err)
	}
}

func TestObservabilityMixedRankingUsesCalls(t *testing.T) {
	svc, _ := newObservabilityEnv(t)
	for _, item := range []struct {
		name, currency string
		cost           float64
	}{{"rare", "CNY", 100}, {"frequent", "USD", 1}, {"frequent", "USD", 1}} {
		if _, err := svc.RecordCall(context.Background(), LLMCallInput{UserID: userA, Module: "chat", ModelName: item.name, Currency: item.currency, Cost: item.cost, Status: "SUCCESS"}); err != nil {
			t.Fatal(err)
		}
	}
	rows, err := svc.ModelRanking(userA, ObservabilitySummaryQuery{})
	if err != nil || len(rows) != 2 || rows[0].ModelName != "frequent" {
		t.Fatalf("mixed currency order %v: %+v", err, rows)
	}
}
