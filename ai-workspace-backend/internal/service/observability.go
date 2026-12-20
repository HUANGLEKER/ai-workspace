package service

import (
	"context"
	"encoding/json"
	"math"
	"sort"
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
	PromptKnown, CompletionKnown bool
	UsageUnknown                 bool
	UserID                       int64
	RequestID                    string
	TraceID                      string
	Module                       string
	ModelName                    string
	Provider                     string
	PromptTokens                 int64
	CompletionTokens             int64
	LatencyMS                    int64
	Cost                         float64
	Currency                     string
	Status                       string
	ErrorMsg                     string
	CreatedAt                    time.Time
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

type AuditLogQuery struct {
	PageNum      int
	PageSize     int
	Action       string
	ResourceType string
	From         string
	To           string
}

type CurrencyCost struct {
	Currency  string  `json:"currency"`
	TotalCost float64 `json:"totalCost"`
}

type CostSummaryBucket struct {
	UnknownCalls      int64          `json:"unknownCalls"`
	UsageUnknownCalls int64          `json:"usageUnknownCalls"`
	PriceUnknownCalls int64          `json:"priceUnknownCalls"`
	Date              string         `json:"date,omitempty"`
	ModelName         string         `json:"modelName,omitempty"`
	Module            string         `json:"module,omitempty"`
	TotalCalls        int64          `json:"totalCalls"`
	ErrorCalls        int64          `json:"errorCalls"`
	TotalTokens       int64          `json:"totalTokens"`
	TotalCost         *float64       `json:"totalCost"`
	Currency          string         `json:"currency,omitempty"`
	MixedCurrency     bool           `json:"mixedCurrency,omitempty"`
	CostsByCurrency   []CurrencyCost `json:"costsByCurrency,omitempty"`
	AvgLatency        float64        `json:"avgLatency"`
	ErrorRate         float64        `json:"errorRate"`
	SuccessRate       float64        `json:"successRate"`
}

type CostSummary struct {
	PromptTokens      int64               `json:"promptTokens"`
	CompletionTokens  int64               `json:"completionTokens"`
	FailedCalls       int64               `json:"failedCalls"`
	AvgLatencyMs      float64             `json:"avgLatencyMs"`
	UnknownCalls      int64               `json:"unknownCalls"`
	UsageUnknownCalls int64               `json:"usageUnknownCalls"`
	PriceUnknownCalls int64               `json:"priceUnknownCalls"`
	TotalCalls        int64               `json:"totalCalls"`
	ErrorCalls        int64               `json:"errorCalls"`
	TotalTokens       int64               `json:"totalTokens"`
	TotalCost         *float64            `json:"totalCost"`
	Currency          string              `json:"currency,omitempty"`
	MixedCurrency     bool                `json:"mixedCurrency,omitempty"`
	CostsByCurrency   []CurrencyCost      `json:"costsByCurrency,omitempty"`
	AvgLatency        float64             `json:"avgLatency"`
	ErrorRate         float64             `json:"errorRate"`
	SuccessRate       float64             `json:"successRate"`
	ByDate            []CostSummaryBucket `json:"byDate"`
	ByModel           []CostSummaryBucket `json:"byModel"`
	ByModule          []CostSummaryBucket `json:"byModule"`
}

type TokenUsage struct {
	PromptTokens     int64
	CompletionTokens int64
	TotalTokens      int64
	UsageUnknown     bool
}

type ModelPriceInput struct {
	Provider         string  `json:"provider"`
	ModelName        string  `json:"modelName"`
	InputPricePer1K  float64 `json:"inputPricePer1k"`
	OutputPricePer1K float64 `json:"outputPricePer1k"`
	Currency         string  `json:"currency"`
}

type AuditLogInput struct {
	UserID       int64
	Action       string
	ResourceType string
	ResourceID   int64
	IP           string
	UserAgent    string
	RequestID    string
	Detail       any
}

func normalizeCurrency(raw string) string {
	c := strings.ToUpper(strings.TrimSpace(raw))
	if c == "" {
		return "USD"
	}
	return c
}

func (s *ObservabilityService) UpsertModelPrice(ctx context.Context, price *model.ModelPrice) error {
	price.Currency = normalizeCurrency(price.Currency)
	return s.repo.UpsertModelPrice(ctx, price)
}

func (s *ObservabilityService) SaveModelPrice(ctx context.Context, input ModelPriceInput) (*model.ModelPrice, error) {
	provider := strings.TrimSpace(input.Provider)
	modelName := strings.TrimSpace(input.ModelName)
	currency := normalizeCurrency(input.Currency)
	if provider == "" || modelName == "" {
		return nil, common.NewBizError(common.CodeBadRequest, "供应商和模型名称不能为空")
	}
	if input.InputPricePer1K < 0 || input.OutputPricePer1K < 0 {
		return nil, common.NewBizError(common.CodeBadRequest, "模型单价不能为负数")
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
	currency := normalizeCurrency(input.Currency)
	priceKnown := cost != 0
	if !priceKnown && !input.UsageUnknown {
		if price, ok := s.findPrice(ctx, input.Provider, input.ModelName); ok {
			cost = float64(input.PromptTokens)/1000*price.InputPricePer1K +
				float64(input.CompletionTokens)/1000*price.OutputPricePer1K
			currency = normalizeCurrency(price.Currency)
			priceKnown = true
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
		PromptTokens:     &input.PromptTokens,
		CompletionTokens: &input.CompletionTokens,
		TotalTokens:      &totalTokens,
		LatencyMS:        input.LatencyMS,
		Cost:             nil,
		Currency:         currency,
		Status:           input.Status,
		ErrorMsg:         input.ErrorMsg,
	}
	if input.UsageUnknown {
		if !input.PromptKnown {
			log.PromptTokens = nil
		}
		if !input.CompletionKnown {
			log.CompletionTokens = nil
		}
		log.TotalTokens = nil
	} else if priceKnown {
		v := round6(cost)
		log.Cost = &v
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

func (s *ObservabilityService) RecordAuditFromContext(ctx context.Context, input AuditLogInput) (*model.AuditLog, error) {
	action := strings.TrimSpace(input.Action)
	resourceType := strings.TrimSpace(input.ResourceType)
	if action == "" || resourceType == "" {
		return nil, common.NewBizError(common.CodeBadRequest, "审计操作和资源类型不能为空")
	}
	requestID := input.RequestID
	if requestID == "" {
		requestID = reqid.From(ctx)
	}
	var userID *int64
	if input.UserID > 0 {
		v := input.UserID
		userID = &v
	}
	var resourceID *int64
	if input.ResourceID > 0 {
		v := input.ResourceID
		resourceID = &v
	}
	detail := "{}"
	if input.Detail != nil {
		data, err := json.Marshal(input.Detail)
		if err != nil {
			return nil, common.NewBizError(common.CodeBadRequest, "审计详情必须可序列化为 JSON")
		}
		detail = string(data)
	}
	log := &model.AuditLog{
		UserID:       userID,
		Action:       action,
		ResourceType: resourceType,
		ResourceID:   resourceID,
		IP:           strings.TrimSpace(input.IP),
		UserAgent:    strings.TrimSpace(input.UserAgent),
		RequestID:    requestID,
		Detail:       detail,
	}
	if err := s.repo.CreateAuditLog(ctx, log); err != nil {
		return nil, err
	}
	return log, nil
}

func (s *ObservabilityService) PageAuditLogs(userID int64, q AuditLogQuery) (common.PageResult[model.AuditLog], error) {
	return s.repo.PageAuditLogs(userID, repository.AuditLogQuery(q))
}

func summarizeCurrencies(rows []repository.CurrencyCostRow) (total *float64, currency string, mixed bool, byCurrency []CurrencyCost) {
	if len(rows) == 0 {
		zero := 0.0
		return &zero, "", false, []CurrencyCost{}
	}
	byCurrency = make([]CurrencyCost, 0, len(rows))
	for _, row := range rows {
		byCurrency = append(byCurrency, CurrencyCost{
			Currency:  normalizeCurrency(row.Currency),
			TotalCost: round6(row.TotalCost),
		})
	}
	if len(byCurrency) == 1 {
		v := byCurrency[0].TotalCost
		return &v, byCurrency[0].Currency, false, byCurrency
	}
	return nil, "MIXED", true, byCurrency
}

func groupCurrencyRows(rows []repository.CurrencyCostRow) map[string][]repository.CurrencyCostRow {
	grouped := make(map[string][]repository.CurrencyCostRow)
	for _, row := range rows {
		grouped[row.GroupKey] = append(grouped[row.GroupKey], row)
	}
	return grouped
}

func (s *ObservabilityService) CostSummary(userID int64, q ObservabilitySummaryQuery) (CostSummary, error) {
	total, err := s.repo.SummaryTotal(userID, repository.ObservabilitySummaryQuery(q))
	if err != nil {
		return CostSummary{}, err
	}
	currencyRows, err := s.repo.SummaryTotalByCurrency(userID, repository.ObservabilitySummaryQuery(q))
	if err != nil {
		return CostSummary{}, err
	}
	totalCost, currency, mixed, byCurrency := summarizeCurrencies(currencyRows)
	summary := CostSummary{
		PromptTokens:      total.PromptTokens,
		CompletionTokens:  total.CompletionTokens,
		FailedCalls:       total.ErrorCalls,
		AvgLatencyMs:      round6(total.AvgLatency),
		UnknownCalls:      total.UnknownCalls,
		UsageUnknownCalls: total.UsageUnknownCalls,
		PriceUnknownCalls: total.PriceUnknownCalls,
		TotalCalls:        total.TotalCalls,
		ErrorCalls:        total.ErrorCalls,
		TotalTokens:       total.TotalTokens,
		TotalCost:         totalCost,
		Currency:          currency,
		MixedCurrency:     mixed,
		CostsByCurrency:   byCurrency,
		AvgLatency:        round6(total.AvgLatency),
	}
	summary.ErrorRate, summary.SuccessRate = rates(summary.TotalCalls, summary.ErrorCalls)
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

func (s *ObservabilityService) ModelRanking(userID int64, q ObservabilitySummaryQuery) ([]CostSummaryBucket, error) {
	repoRows, err := s.repo.ModelRanking(userID, repository.ObservabilitySummaryQuery(q))
	if err != nil {
		return nil, err
	}
	currencyRows, err := s.repo.ModelRankingByCurrency(userID, repository.ObservabilitySummaryQuery(q))
	if err != nil {
		return nil, err
	}
	grouped := groupCurrencyRows(currencyRows)
	rows := make([]CostSummaryBucket, len(repoRows))
	for i, row := range repoRows {
		rows[i] = costSummaryBucketFromRepo(row, grouped[row.ModelName])
	}
	// Preserve token count and model name as tie-breakers. Even when each
	// model has one currency, different models may use different currencies.
	mixed := false
	for _, entry := range currencyRows {
		if entry.Currency != currencyRows[0].Currency {
			mixed = true
			break
		}
	}
	sort.SliceStable(rows, func(i, j int) bool {
		if mixed {
			return rows[i].TotalCalls > rows[j].TotalCalls
		}
		return *rows[i].TotalCost > *rows[j].TotalCost
	})
	return normalizeSummaryBuckets(rows), nil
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
	currencyRows, err := s.repo.SummaryBucketsByCurrency(userID, repository.ObservabilitySummaryQuery(q), groupExpr, kind)
	if err != nil {
		return nil, err
	}
	grouped := groupCurrencyRows(currencyRows)
	rows := make([]CostSummaryBucket, len(repoRows))
	for i, row := range repoRows {
		key := row.Date
		if kind == "model" {
			key = row.ModelName
		} else if kind == "module" {
			key = row.Module
		}
		rows[i] = costSummaryBucketFromRepo(row, grouped[key])
	}
	for i := range rows {
		normalizeSummaryBucket(&rows[i])
	}
	return rows, nil
}

func costSummaryBucketFromRepo(row repository.CostSummaryBucket, currencyRows []repository.CurrencyCostRow) CostSummaryBucket {
	totalCost, currency, mixed, byCurrency := summarizeCurrencies(currencyRows)
	return CostSummaryBucket{
		Date:              row.Date,
		ModelName:         row.ModelName,
		Module:            row.Module,
		UnknownCalls:      row.UnknownCalls,
		UsageUnknownCalls: row.UsageUnknownCalls,
		PriceUnknownCalls: row.PriceUnknownCalls,
		TotalCalls:        row.TotalCalls,
		ErrorCalls:        row.ErrorCalls,
		TotalTokens:       row.TotalTokens,
		TotalCost:         totalCost,
		Currency:          currency,
		MixedCurrency:     mixed,
		CostsByCurrency:   byCurrency,
		AvgLatency:        row.AvgLatency,
	}
}

func normalizeSummaryBuckets(rows []CostSummaryBucket) []CostSummaryBucket {
	for i := range rows {
		normalizeSummaryBucket(&rows[i])
	}
	return rows
}

func normalizeSummaryBucket(row *CostSummaryBucket) {
	if row.TotalCost != nil {
		v := round6(*row.TotalCost)
		row.TotalCost = &v
	}
	row.AvgLatency = round6(row.AvgLatency)
	row.ErrorRate, row.SuccessRate = rates(row.TotalCalls, row.ErrorCalls)
}

func rates(totalCalls, errorCalls int64) (float64, float64) {
	if totalCalls == 0 {
		return 0, 0
	}
	errorRate := round6(float64(errorCalls) / float64(totalCalls))
	return errorRate, round6(1 - errorRate)
}

func round6(v float64) float64 {
	return math.Round(v*1_000_000) / 1_000_000
}

func TokenUsageFromAgentSteps(steps []model.AgentRunStep) TokenUsage {
	if len(steps) == 0 {
		return TokenUsage{UsageUnknown: true}
	}
	var usage TokenUsage
	for _, step := range steps {
		trimmed := strings.TrimSpace(step.TokenUsage)
		if trimmed == "" || trimmed == "null" {
			usage.UsageUnknown = true
			continue
		}
		var raw map[string]any
		if err := json.Unmarshal([]byte(trimmed), &raw); err != nil || raw == nil {
			usage.UsageUnknown = true
			continue
		}
		prompt, okP := int64FromTokenMapChecked(raw, "prompt_tokens", "promptTokens")
		completion, okC := int64FromTokenMapChecked(raw, "completion_tokens", "completionTokens")
		if !okP || !okC {
			usage.UsageUnknown = true
			continue
		}
		total, okT := int64FromTokenMapChecked(raw, "total_tokens", "totalTokens")
		if !okT || total == 0 {
			total = prompt + completion
		}
		usage.PromptTokens += prompt
		usage.CompletionTokens += completion
		usage.TotalTokens += total
	}
	return usage
}

func int64FromTokenMapChecked(raw map[string]any, keys ...string) (int64, bool) {
	for _, key := range keys {
		switch v := raw[key].(type) {
		case float64:
			if v >= 0 && math.Trunc(v) == v {
				return int64(v), true
			}
		case int64:
			if v >= 0 {
				return v, true
			}
		case int:
			if v >= 0 {
				return int64(v), true
			}
		case json.Number:
			if n, err := v.Int64(); err == nil && n >= 0 {
				return n, true
			}
		}
	}
	return 0, false
}
