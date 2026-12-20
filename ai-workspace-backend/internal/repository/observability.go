package repository

import (
	"context"
	"time"

	"github.com/aiworkspace/backend/internal/common"
	"github.com/aiworkspace/backend/internal/model"
	"gorm.io/gorm"
)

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

type CostSummaryBucket struct {
	PromptTokens      int64
	CompletionTokens  int64
	UnknownCalls      int64
	UsageUnknownCalls int64
	PriceUnknownCalls int64
	Date              string
	ModelName         string
	Module            string
	TotalCalls        int64
	ErrorCalls        int64
	TotalTokens       int64
	TotalCost         float64
	AvgLatency        float64
}

type CurrencyCostRow struct {
	GroupKey  string
	Currency  string
	TotalCost float64
}

type ObservabilityRepository interface {
	FindModelPrice(ctx context.Context, provider, modelName string) (model.ModelPrice, bool, error)
	UpsertModelPrice(ctx context.Context, price *model.ModelPrice) error
	CreateCallLog(ctx context.Context, log *model.LLMCallLog) error
	PageCalls(userID int64, q ObservabilityCallQuery) (common.PageResult[model.LLMCallLog], error)
	SummaryTotal(userID int64, q ObservabilitySummaryQuery) (CostSummaryBucket, error)
	SummaryTotalByCurrency(userID int64, q ObservabilitySummaryQuery) ([]CurrencyCostRow, error)
	SummaryBuckets(userID int64, q ObservabilitySummaryQuery, groupExpr, kind string) ([]CostSummaryBucket, error)
	SummaryBucketsByCurrency(userID int64, q ObservabilitySummaryQuery, groupExpr, kind string) ([]CurrencyCostRow, error)
	ModelRanking(userID int64, q ObservabilitySummaryQuery) ([]CostSummaryBucket, error)
	ModelRankingByCurrency(userID int64, q ObservabilitySummaryQuery) ([]CurrencyCostRow, error)
	ListModelPrices(ctx context.Context) ([]model.ModelPrice, error)
	CreateAuditLog(ctx context.Context, log *model.AuditLog) error
	PageAuditLogs(userID int64, q AuditLogQuery) (common.PageResult[model.AuditLog], error)
}

type gormObservabilityRepo struct {
	db *gorm.DB
}

func NewObservabilityRepository(db *gorm.DB) ObservabilityRepository {
	return &gormObservabilityRepo{db: db}
}

func (r *gormObservabilityRepo) FindModelPrice(ctx context.Context, provider, modelName string) (model.ModelPrice, bool, error) {
	var price model.ModelPrice
	db := r.db.WithContext(ctx).Where("model_name = ?", modelName)
	db = db.Where("provider = ?", provider)
	if err := db.First(&price).Error; err != nil {
		if err == gorm.ErrRecordNotFound {
			return model.ModelPrice{}, false, nil
		}
		return model.ModelPrice{}, false, err
	}
	return price, true, nil
}

func (r *gormObservabilityRepo) UpsertModelPrice(ctx context.Context, price *model.ModelPrice) error {
	var existing model.ModelPrice
	err := r.db.WithContext(ctx).
		Where("provider = ? AND model_name = ?", price.Provider, price.ModelName).
		First(&existing).Error
	if err == nil {
		price.ID = existing.ID
		return r.db.WithContext(ctx).Model(&existing).Updates(map[string]any{
			"input_price_per_1k":  price.InputPricePer1K,
			"output_price_per_1k": price.OutputPricePer1K,
			"currency":            price.Currency,
		}).Error
	}
	if err != gorm.ErrRecordNotFound {
		return err
	}
	return r.db.WithContext(ctx).Create(price).Error
}

func (r *gormObservabilityRepo) CreateCallLog(ctx context.Context, log *model.LLMCallLog) error {
	return r.db.WithContext(ctx).Create(log).Error
}

func (r *gormObservabilityRepo) PageCalls(userID int64, q ObservabilityCallQuery) (common.PageResult[model.LLMCallLog], error) {
	pg := common.PageQuery{PageNum: q.PageNum, PageSize: q.PageSize}
	pg.Normalize()
	db := r.applyCallFilters(r.db.Model(&model.LLMCallLog{}).Where("user_id = ?", userID), q)
	var total int64
	if err := db.Count(&total).Error; err != nil {
		return common.PageResult[model.LLMCallLog]{}, err
	}
	var rows []model.LLMCallLog
	if err := db.Order("create_time DESC, id DESC").Offset(pg.Offset()).Limit(pg.PageSize).Find(&rows).Error; err != nil {
		return common.PageResult[model.LLMCallLog]{}, err
	}
	return common.PageResult[model.LLMCallLog]{
		Total: total, PageNum: pg.PageNum, PageSize: pg.PageSize, List: rows,
	}, nil
}

func (r *gormObservabilityRepo) SummaryTotal(userID int64, q ObservabilitySummaryQuery) (CostSummaryBucket, error) {
	base := r.applySummaryDateFilters(r.db.Model(&model.LLMCallLog{}).Where("user_id = ?", userID), q)
	var total CostSummaryBucket
	err := base.Select(`
		COUNT(*) AS total_calls,
		SUM(CASE WHEN total_tokens IS NULL OR cost IS NULL THEN 1 ELSE 0 END) AS unknown_calls,
		SUM(CASE WHEN total_tokens IS NULL THEN 1 ELSE 0 END) AS usage_unknown_calls,
		SUM(CASE WHEN total_tokens IS NOT NULL AND cost IS NULL THEN 1 ELSE 0 END) AS price_unknown_calls,
		COALESCE(SUM(prompt_tokens), 0) AS prompt_tokens,
		COALESCE(SUM(completion_tokens), 0) AS completion_tokens,
		SUM(CASE WHEN status = 'FAILED' THEN 1 ELSE 0 END) AS error_calls,
		COALESCE(SUM(COALESCE(total_tokens, COALESCE(prompt_tokens, 0) + COALESCE(completion_tokens, 0))), 0) AS total_tokens,
		COALESCE(SUM(cost), 0) AS total_cost,
		COALESCE(AVG(latency_ms), 0) AS avg_latency`,
	).Scan(&total).Error
	return total, err
}

func (r *gormObservabilityRepo) SummaryTotalByCurrency(userID int64, q ObservabilitySummaryQuery) ([]CurrencyCostRow, error) {
	base := r.applySummaryDateFilters(
		r.db.Model(&model.LLMCallLog{}).Where("user_id = ? AND cost IS NOT NULL", userID),
		q,
	)
	var rows []CurrencyCostRow
	currencyExpr := "COALESCE(NULLIF(UPPER(currency), ''), 'USD')"
	err := base.Select(currencyExpr + " AS currency, COALESCE(SUM(cost), 0) AS total_cost").
		Group(currencyExpr).
		Order("currency ASC").
		Scan(&rows).Error
	return rows, err
}

func (r *gormObservabilityRepo) effectiveBucketGroupExpr(groupExpr, kind string) string {
	if kind == "date" && r.db.Dialector != nil && r.db.Dialector.Name() == "postgres" {
		return "TO_CHAR(create_time AT TIME ZONE 'UTC', 'YYYY-MM-DD')"
	}
	return groupExpr
}

func (r *gormObservabilityRepo) SummaryBuckets(userID int64, q ObservabilitySummaryQuery, groupExpr, kind string) ([]CostSummaryBucket, error) {
	base := r.applySummaryDateFilters(r.db.Model(&model.LLMCallLog{}).Where("user_id = ?", userID), q)
	var rows []CostSummaryBucket
	groupColumn := "date"
	effectiveGroup := r.effectiveBucketGroupExpr(groupExpr, kind)
	if kind == "model" {
		groupColumn = "model_name"
	}
	if kind == "module" {
		groupColumn = "module"
	}
	selects := effectiveGroup + ` AS ` + groupColumn + `,
		COUNT(*) AS total_calls,
		SUM(CASE WHEN total_tokens IS NULL OR cost IS NULL THEN 1 ELSE 0 END) AS unknown_calls,
		SUM(CASE WHEN total_tokens IS NULL THEN 1 ELSE 0 END) AS usage_unknown_calls,
		SUM(CASE WHEN total_tokens IS NOT NULL AND cost IS NULL THEN 1 ELSE 0 END) AS price_unknown_calls,
		SUM(CASE WHEN status = 'FAILED' THEN 1 ELSE 0 END) AS error_calls,
		COALESCE(SUM(COALESCE(total_tokens, COALESCE(prompt_tokens, 0) + COALESCE(completion_tokens, 0))), 0) AS total_tokens,
		COALESCE(SUM(cost), 0) AS total_cost,
		COALESCE(AVG(latency_ms), 0) AS avg_latency`
	err := base.Select(selects).Group(effectiveGroup).Order(effectiveGroup).Scan(&rows).Error
	return rows, err
}

func (r *gormObservabilityRepo) SummaryBucketsByCurrency(userID int64, q ObservabilitySummaryQuery, groupExpr, kind string) ([]CurrencyCostRow, error) {
	base := r.applySummaryDateFilters(
		r.db.Model(&model.LLMCallLog{}).Where("user_id = ? AND cost IS NOT NULL", userID),
		q,
	)
	effectiveGroup := r.effectiveBucketGroupExpr(groupExpr, kind)
	currencyExpr := "COALESCE(NULLIF(UPPER(currency), ''), 'USD')"
	var rows []CurrencyCostRow
	err := base.Select(effectiveGroup + " AS group_key, " + currencyExpr + " AS currency, COALESCE(SUM(cost), 0) AS total_cost").
		Group(effectiveGroup + ", " + currencyExpr).
		Order(effectiveGroup + " ASC, currency ASC").
		Scan(&rows).Error
	return rows, err
}

func (r *gormObservabilityRepo) ModelRanking(userID int64, q ObservabilitySummaryQuery) ([]CostSummaryBucket, error) {
	base := r.applySummaryDateFilters(r.db.Model(&model.LLMCallLog{}).Where("user_id = ?", userID), q)
	var rows []CostSummaryBucket
	err := base.Select(`
		model_name,
		COUNT(*) AS total_calls,
		SUM(CASE WHEN total_tokens IS NULL OR cost IS NULL THEN 1 ELSE 0 END) AS unknown_calls,
		SUM(CASE WHEN total_tokens IS NULL THEN 1 ELSE 0 END) AS usage_unknown_calls,
		SUM(CASE WHEN total_tokens IS NOT NULL AND cost IS NULL THEN 1 ELSE 0 END) AS price_unknown_calls,
		SUM(CASE WHEN status = 'FAILED' THEN 1 ELSE 0 END) AS error_calls,
		COALESCE(SUM(COALESCE(total_tokens, COALESCE(prompt_tokens, 0) + COALESCE(completion_tokens, 0))), 0) AS total_tokens,
		COALESCE(SUM(cost), 0) AS total_cost,
		COALESCE(AVG(latency_ms), 0) AS avg_latency`,
	).Group("model_name").Order("total_cost DESC, total_tokens DESC, model_name").Scan(&rows).Error
	return rows, err
}

func (r *gormObservabilityRepo) ModelRankingByCurrency(userID int64, q ObservabilitySummaryQuery) ([]CurrencyCostRow, error) {
	return r.SummaryBucketsByCurrency(userID, q, "model_name", "model")
}

func (r *gormObservabilityRepo) ListModelPrices(ctx context.Context) ([]model.ModelPrice, error) {
	var prices []model.ModelPrice
	err := r.db.WithContext(ctx).Order("provider, model_name").Find(&prices).Error
	return prices, err
}

func (r *gormObservabilityRepo) CreateAuditLog(ctx context.Context, log *model.AuditLog) error {
	return r.db.WithContext(ctx).Create(log).Error
}

func (r *gormObservabilityRepo) PageAuditLogs(userID int64, q AuditLogQuery) (common.PageResult[model.AuditLog], error) {
	pg := common.PageQuery{PageNum: q.PageNum, PageSize: q.PageSize}
	pg.Normalize()
	db := r.applyAuditFilters(r.db.Model(&model.AuditLog{}).Where("user_id = ?", userID), q)
	var total int64
	if err := db.Count(&total).Error; err != nil {
		return common.PageResult[model.AuditLog]{}, err
	}
	var rows []model.AuditLog
	if err := db.Order("create_time DESC, id DESC").Offset(pg.Offset()).Limit(pg.PageSize).Find(&rows).Error; err != nil {
		return common.PageResult[model.AuditLog]{}, err
	}
	return common.PageResult[model.AuditLog]{
		Total: total, PageNum: pg.PageNum, PageSize: pg.PageSize, List: rows,
	}, nil
}

func (r *gormObservabilityRepo) applyCallFilters(db *gorm.DB, q ObservabilityCallQuery) *gorm.DB {
	if q.Module != "" {
		db = db.Where("module = ?", q.Module)
	}
	if q.ModelName != "" {
		db = db.Where("model_name = ?", q.ModelName)
	}
	if q.Status != "" {
		db = db.Where("status = ?", q.Status)
	}
	return r.applySummaryDateFilters(db, ObservabilitySummaryQuery{From: q.From, To: q.To})
}

func (r *gormObservabilityRepo) applySummaryDateFilters(db *gorm.DB, q ObservabilitySummaryQuery) *gorm.DB {
	isPG := db.Dialector != nil && db.Dialector.Name() == "postgres"
	if q.From != "" {
		if bound, err := time.Parse(time.RFC3339Nano, q.From); err == nil {
			if isPG {
				db = db.Where("create_time >= ?", bound.UTC())
			} else {
				db = db.Where("create_time >= ?", bound.In(time.Local).Format("2006-01-02 15:04:05.999999"))
			}
		} else {
			if isPG {
				db = db.Where("date(create_time AT TIME ZONE 'UTC') >= ?", q.From)
			} else {
				db = db.Where("date(create_time) >= ?", q.From)
			}
		}
	}
	if q.To != "" {
		if bound, err := time.Parse(time.RFC3339Nano, q.To); err == nil {
			// Timestamp upper bounds are exclusive; legacy calendar dates are inclusive.
			if isPG {
				db = db.Where("create_time < ?", bound.UTC())
			} else {
				db = db.Where("create_time < ?", bound.In(time.Local).Format("2006-01-02 15:04:05.999999"))
			}
		} else {
			if isPG {
				db = db.Where("date(create_time AT TIME ZONE 'UTC') <= ?", q.To)
			} else {
				db = db.Where("date(create_time) <= ?", q.To)
			}
		}
	}
	return db
}

func (r *gormObservabilityRepo) applyAuditFilters(db *gorm.DB, q AuditLogQuery) *gorm.DB {
	if q.Action != "" {
		db = db.Where("action = ?", q.Action)
	}
	if q.ResourceType != "" {
		db = db.Where("resource_type = ?", q.ResourceType)
	}
	return r.applySummaryDateFilters(db, ObservabilitySummaryQuery{From: q.From, To: q.To})
}
