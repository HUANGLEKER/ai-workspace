package service

import (
	"context"
	"encoding/json"
	"math"
	"strings"
	"time"

	"github.com/aiworkspace/backend/internal/common"
	"github.com/aiworkspace/backend/internal/model"
	"github.com/aiworkspace/backend/internal/repository"
	"github.com/aiworkspace/backend/pkg/reqid"
	"go.opentelemetry.io/otel/trace"
	"gorm.io/gorm"
)

type ObservabilityService struct {
	repo repository.ObservabilityRepository
}

var ObservabilitySvc *ObservabilityService

func NewObservabilityService(db *gorm.DB) *ObservabilityService {
	return &ObservabilityService{repo: repository.NewObservabilityRepository(db)}
}

type LLMCallInput struct {
	UserID           int64
	RequestID        string
	TraceID          string
	Module           string
	ModelName        string
	Provider         string
	PromptTokens     int64
	CompletionTokens int64
	LatencyMS        int64
	Cost             float64
	Currency         string
	Status           string
	ErrorMsg         string
	CreatedAt        time.Time
}

type ObservabilityCallQuery struct {
	PageNum   int
	PageSize  int
	Module    string
	ModelName string
	Status    string
	From      string
	To        string
}

type ObservabilitySummaryQuery struct {
	From string
	To   string
}

type CostSummaryBucket struct {
	Date        string  `json:"date,omitempty"`
	ModelName   string  `json:"modelName,omitempty"`
	Module      string  `json:"module,omitempty"`
	TotalCalls  int64   `json:"totalCalls"`
	ErrorCalls  int64   `json:"errorCalls"`
	TotalTokens int64   `json:"totalTokens"`
	TotalCost   float64 `json:"totalCost"`
	AvgLatency  float64 `json:"avgLatency"`
}

type CostSummary struct {
	TotalCalls  int64               `json:"totalCalls"`
	ErrorCalls  int64               `json:"errorCalls"`
	TotalTokens int64               `json:"totalTokens"`
	TotalCost   float64             `json:"totalCost"`
	AvgLatency  float64             `json:"avgLatency"`
	ByDate      []CostSummaryBucket `json:"byDate"`
	ByModel     []CostSummaryBucket `json:"byModel"`
	ByModule    []CostSummaryBucket `json:"byModule"`
}

type TokenUsage struct {
	PromptTokens     int64
	CompletionTokens int64
	TotalTokens      int64
}

type ModelPriceInput struct {
	Provider         string  `json:"provider"`
	ModelName        string  `json:"modelName"`
	InputPricePer1K  float64 `json:"inputPricePer1k"`
	OutputPricePer1K float64 `json:"outputPricePer1k"`
	Currency         string  `json:"currency"`
}

func (s *ObservabilityService) UpsertModelPrice(ctx context.Context, price *model.ModelPrice) error {
	if price.Currency == "" {
		price.Currency = "USD"
	}
	return s.repo.UpsertModelPrice(ctx, price)
}

func (s *ObservabilityService) SaveModelPrice(ctx context.Context, input ModelPriceInput) (*model.ModelPrice, error) {
	provider := strings.TrimSpace(input.Provider)
	modelName := strings.TrimSpace(input.ModelName)
	currency := strings.TrimSpace(input.Currency)
	if provider == "" || modelName == "" {
		return nil, common.NewBizError(common.CodeBadRequest, "供应商和模型名称不能为空")
	}
	if input.InputPricePer1K < 0 || input.OutputPricePer1K < 0 {
		return nil, common.NewBizError(common.CodeBadRequest, "模型单价不能为负数")
	}
	if currency == "" {
		currency = "USD"
	}
	price := &model.ModelPrice{
		Provider:         provider,
		ModelName:        modelName,
		InputPricePer1K:  input.InputPricePer1K,
		OutputPricePer1K: input.OutputPricePer1K,
		Currency:         currency,
	}
	if err := s.UpsertModelPrice(ctx, price); err != nil {
		return nil, err
	}
	return price, nil
}

func (s *ObservabilityService) RecordCall(ctx context.Context, input LLMCallInput) (*model.LLMCallLog, error) {
	totalTokens := input.PromptTokens + input.CompletionTokens
	cost := input.Cost
	currency := input.Currency
	if currency == "" {
		currency = "USD"
	}
	if cost == 0 {
		if price, ok := s.findPrice(ctx, input.Provider, input.ModelName); ok {
			cost = float64(input.PromptTokens)/1000*price.InputPricePer1K +
				float64(input.CompletionTokens)/1000*price.OutputPricePer1K
			currency = price.Currency
		}
	}
	if input.Status == "" {
		input.Status = "SUCCESS"
	}
	log := &model.LLMCallLog{
		UserID:           input.UserID,
		RequestID:        input.RequestID,
		TraceID:          input.TraceID,
		Module:           input.Module,
		ModelName:        input.ModelName,
		Provider:         input.Provider,
		PromptTokens:     input.PromptTokens,
		CompletionTokens: input.CompletionTokens,
		TotalTokens:      totalTokens,
		LatencyMS:        input.LatencyMS,
		Cost:             round6(cost),
		Currency:         currency,
		Status:           input.Status,
		ErrorMsg:         input.ErrorMsg,
	}
	if !input.CreatedAt.IsZero() {
		log.CreatedAt = input.CreatedAt
	}
	if err := s.repo.CreateCallLog(ctx, log); err != nil {
		return nil, err
	}
	return log, nil
}

func (s *ObservabilityService) RecordCallFromContext(ctx context.Context, input LLMCallInput) (*model.LLMCallLog, error) {
	if input.RequestID == "" {
		input.RequestID = reqid.From(ctx)
	}
	if input.TraceID == "" {
		if spanCtx := trace.SpanContextFromContext(ctx); spanCtx.IsValid() {
			input.TraceID = spanCtx.TraceID().String()
		}
	}
	return s.RecordCall(ctx, input)
}

func (s *ObservabilityService) PageCalls(userID int64, q ObservabilityCallQuery) (common.PageResult[model.LLMCallLog], error) {
	return s.repo.PageCalls(userID, repository.ObservabilityCallQuery(q))
}

func (s *ObservabilityService) CostSummary(userID int64, q ObservabilitySummaryQuery) (CostSummary, error) {
	total, err := s.repo.SummaryTotal(userID, repository.ObservabilitySummaryQuery(q))
	if err != nil {
		return CostSummary{}, err
	}
	summary := CostSummary{
		TotalCalls:  total.TotalCalls,
		ErrorCalls:  total.ErrorCalls,
		TotalTokens: total.TotalTokens,
		TotalCost:   round6(total.TotalCost),
		AvgLatency:  round6(total.AvgLatency),
	}
	if summary.ByDate, err = s.summaryBuckets(userID, q, "date(create_time)", "date"); err != nil {
		return CostSummary{}, err
	}
	if summary.ByModel, err = s.summaryBuckets(userID, q, "model_name", "model"); err != nil {
		return CostSummary{}, err
	}
	if summary.ByModule, err = s.summaryBuckets(userID, q, "module", "module"); err != nil {
		return CostSummary{}, err
	}
	return summary, nil
}

func (s *ObservabilityService) ListModelPrices(ctx context.Context) ([]model.ModelPrice, error) {
	return s.repo.ListModelPrices(ctx)
}

func (s *ObservabilityService) findPrice(ctx context.Context, provider, modelName string) (model.ModelPrice, bool) {
	price, ok, err := s.repo.FindModelPrice(ctx, provider, modelName)
	if err != nil {
		return model.ModelPrice{}, false
	}
	return price, ok
}

func (s *ObservabilityService) summaryBuckets(userID int64, q ObservabilitySummaryQuery, groupExpr, kind string) ([]CostSummaryBucket, error) {
	repoRows, err := s.repo.SummaryBuckets(userID, repository.ObservabilitySummaryQuery(q), groupExpr, kind)
	if err != nil {
		return nil, err
	}
	rows := make([]CostSummaryBucket, len(repoRows))
	for i, row := range repoRows {
		rows[i] = CostSummaryBucket(row)
	}
	for i := range rows {
		rows[i].TotalCost = round6(rows[i].TotalCost)
		rows[i].AvgLatency = round6(rows[i].AvgLatency)
	}
	return rows, nil
}

func round6(v float64) float64 {
	return math.Round(v*1_000_000) / 1_000_000
}

func TokenUsageFromAgentSteps(steps []model.AgentRunStep) TokenUsage {
	var usage TokenUsage
	for _, step := range steps {
		if step.TokenUsage == "" {
			continue
		}
		var raw map[string]any
		if err := json.Unmarshal([]byte(step.TokenUsage), &raw); err != nil {
			continue
		}
		prompt := int64FromTokenMap(raw, "prompt_tokens", "promptTokens")
		completion := int64FromTokenMap(raw, "completion_tokens", "completionTokens")
		total := int64FromTokenMap(raw, "total_tokens", "totalTokens")
		if total == 0 {
			total = prompt + completion
		}
		usage.PromptTokens += prompt
		usage.CompletionTokens += completion
		usage.TotalTokens += total
	}
	return usage
}

func int64FromTokenMap(raw map[string]any, keys ...string) int64 {
	for _, key := range keys {
		switch v := raw[key].(type) {
		case float64:
			return int64(v)
		case int64:
			return v
		case int:
			return int64(v)
		case json.Number:
			n, _ := v.Int64()
			return n
		}
	}
	return 0
}
