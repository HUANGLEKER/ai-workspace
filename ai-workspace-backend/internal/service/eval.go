package service

import (
	"context"
	"encoding/json"
	"fmt"
	"math"
	"sort"
	"strings"
	"time"

	"github.com/aiworkspace/backend/internal/common"
	"github.com/aiworkspace/backend/internal/model"
	"github.com/aiworkspace/backend/internal/repository"
	"go.uber.org/zap"
	"gorm.io/gorm"
)

var EvalSvc EvalService

type EvalService interface {
	PageDataset(userID int64, query repository.EvalDatasetQuery) (*common.PageResult[model.EvalDataset], error)
	CreateDataset(dataset *model.EvalDataset, userID int64) error

	PageCases(datasetID, userID int64, pageNum, pageSize int) (*common.PageResult[model.EvalCase], error)
	CreateCase(c *model.EvalCase, userID int64) error

	PageExperiment(userID int64, query repository.EvalExperimentQuery) (*common.PageResult[model.EvalExperiment], error)
	GetExperimentReport(experimentID, userID int64) (*model.EvalExperiment, []model.EvalResult, error)
	RunExperimentWithModelLimit(ctx context.Context, exp *model.EvalExperiment, userID int64, allow func([]string) bool) (*model.EvalExperiment, error)
	RunExperiment(ctx context.Context, exp *model.EvalExperiment, userID int64) (*model.EvalExperiment, error)
	CompareExperiments(experimentID, baselineExperimentID, userID int64) (*EvalCompareResult, error)
}

const maxEvalConcurrency = 4

var evalStatusRetryDelay = 100 * time.Millisecond

type timedExecutionCaller interface {
	PostForDataWithTimeout(ctx context.Context, path string, body any, timeout time.Duration) (json.RawMessage, error)
}

type evalService struct {
	prompts           repository.OwnedRepository[model.Prompt]
	workflows         repository.OwnedRepository[model.Workflow]
	kbs               repository.KBRepository
	agents            *AgentService
	models            repository.ChatRepository
	repo              repository.EvalRepository
	caller            ExecutionCaller
	workflowResources *workflowResourceResolver
	evalSem           chan struct{}
}

func NewEvalService(db *gorm.DB, caller ExecutionCaller) EvalService {
	return &evalService{
		workflowResources: newWorkflowResourceResolver(db),
		prompts:           repository.NewOwnedRepository[model.Prompt](db), workflows: repository.NewOwnedRepository[model.Workflow](db), kbs: repository.NewKBRepository(db), agents: NewAgentService(db, caller), models: repository.NewChatRepository(db),
		repo:    repository.NewEvalRepository(db),
		caller:  caller,
		evalSem: make(chan struct{}, maxEvalConcurrency),
	}
}

func (s *evalService) acquireEvalSlot() (func(), bool) {
	if s.evalSem == nil {
		return func() {}, true
	}
	select {
	case s.evalSem <- struct{}{}:
		return func() { <-s.evalSem }, true
	default:
		return nil, false
	}
}

func (s *evalService) markExperimentFailed(expID int64, reason string, uncertain bool) {
	trimmed := strings.TrimSpace(reason)
	if len(trimmed) > 500 {
		trimmed = trimmed[:500]
	}
	payload := map[string]any{"error": trimmed}
	if uncertain {
		payload["result_uncertain"] = true
	}
	raw, err := json.Marshal(payload)
	if err != nil {
		raw = []byte(`{"error":"evaluation failed"}`)
	}
	var lastErr error
	for attempt := 0; attempt < 3; attempt++ {
		if err := s.repo.UpdateExperimentStatus(expID, "FAILED", string(raw)); err == nil {
			return
		} else {
			lastErr = err
		}
		if attempt < 2 && evalStatusRetryDelay > 0 {
			time.Sleep(evalStatusRetryDelay * time.Duration(attempt+1))
		}
	}
	zap.L().Error("写入评测失败状态重试耗尽", zap.Int64("experimentId", expID), zap.String("reason", trimmed), zap.Error(lastErr))
}

func (s *evalService) PageDataset(userID int64, query repository.EvalDatasetQuery) (*common.PageResult[model.EvalDataset], error) {
	return s.repo.PageDataset(userID, query)
}

func (s *evalService) CreateDataset(dataset *model.EvalDataset, userID int64) error {
	dataset.CreateBy = userID
	return s.repo.CreateDataset(dataset)
}

func (s *evalService) createExperiment(exp *model.EvalExperiment, userID int64) error {
	exp.CreateBy = userID
	return s.repo.CreateExperiment(exp)
}

func (s *evalService) PageCases(datasetID, userID int64, pageNum, pageSize int) (*common.PageResult[model.EvalCase], error) {
	// Verify ownership of the dataset first
	_, err := s.repo.FindDatasetOwned(datasetID, userID)
	if err != nil {
		return nil, err
	}
	return s.repo.PageCases(datasetID, pageNum, pageSize)
}

func (s *evalService) CreateCase(c *model.EvalCase, userID int64) error {
	_, err := s.repo.FindDatasetOwned(c.DatasetID, userID)
	if err != nil {
		return err
	}
	for _, field := range []*string{&c.Input, &c.ExpectedOutput, &c.Tags} {
		v := strings.TrimSpace(*field)
		if field == &c.Input && (v == "" || v == "null" || v == `""`) {
			return common.NewBizError(common.CodeBadRequest, "评测输入不能为空")
		}
		switch {
		case v == "":
			*field = "null"
		case json.Valid([]byte(v)):
			*field = v
		case strings.HasPrefix(v, "{") || strings.HasPrefix(v, "["):
			return common.NewBizError(common.CodeBadRequest, "评测结构化字段必须为有效 JSON")
		default:
			encoded, _ := json.Marshal(v)
			*field = string(encoded)
		}
	}
	return s.repo.CreateCase(c)
}

func (s *evalService) PageExperiment(userID int64, query repository.EvalExperimentQuery) (*common.PageResult[model.EvalExperiment], error) {
	return s.repo.PageExperiment(userID, query)
}

func (s *evalService) GetExperimentReport(experimentID, userID int64) (*model.EvalExperiment, []model.EvalResult, error) {
	exp, err := s.repo.FindExperimentOwned(experimentID, userID)
	if err != nil {
		return nil, nil, err
	}
	results, err := s.repo.ListResultsByExperiment(experimentID)
	if err != nil {
		return nil, nil, err
	}
	return exp, results, nil
}

type EvalRunRequest struct {
	ExperimentID int64            `json:"experiment_id"`
	TargetType   string           `json:"target_type"`
	TargetID     int64            `json:"target_id"`
	Config       json.RawMessage  `json:"config"`
	Cases        []model.EvalCase `json:"cases"`
}

func experimentModels(cfg map[string]any, cases []model.EvalCase) []string {
	if len(cases) == 0 {
		return nil
	}
	var names []string
	seen := map[string]bool{}
	add := func(value any) {
		name, _ := value.(string)
		bucket := strings.TrimSpace(name)
		if bucket == "" {
			bucket = "default"
		}
		if !seen[bucket] {
			names = append(names, name)
			seen[bucket] = true
		}
	}
	add(cfg["model"])
	resources, _ := cfg["resources"].(map[string]any)
	var ids []string
	for id := range resources {
		ids = append(ids, id)
	}
	sort.Strings(ids)
	for _, id := range ids {
		if body, ok := resources[id].(map[string]any); ok {
			add(body["model"])
		}
	}
	for _, item := range cases {
		if item.ReferenceAnswer != "" {
			add(cfg["judge_model"])
			break
		}
	}
	return names
}

func (s *evalService) RunExperiment(ctx context.Context, exp *model.EvalExperiment, userID int64) (*model.EvalExperiment, error) {
	return s.RunExperimentWithModelLimit(ctx, exp, userID, nil)
}

// RunExperimentWithModelLimit checks the same owned snapshot sent to Runtime,
// before creating an experiment or launching its worker.
func (s *evalService) RunExperimentWithModelLimit(ctx context.Context, exp *model.EvalExperiment, userID int64, allow func([]string) bool) (*model.EvalExperiment, error) {
	if _, err := s.repo.FindDatasetOwned(exp.DatasetID, userID); err != nil {
		return nil, err
	}
	if err := s.repo.ValidateTargetOwned(exp.TargetType, exp.TargetID, userID); err != nil {
		return nil, err
	}
	cfg, err := s.targetConfig(ctx, exp, userID)
	if err != nil {
		return nil, err
	}
	cases, err := s.repo.ListCasesByDataset(exp.DatasetID)
	if err != nil {
		return nil, err
	}
	if allow != nil && !allow(experimentModels(cfg, cases)) {
		return nil, common.NewBizError(common.CodeTooManyRequests, "评测模型请求过于频繁")
	}
	releaseSlot, acquired := s.acquireEvalSlot()
	if !acquired {
		return nil, common.NewBizError(common.CodeTooManyRequests, "当前在途评测任务过多，请稍后重试")
	}
	configBytes, err := json.Marshal(cfg)
	if err != nil {
		releaseSlot()
		return nil, err
	}
	publicConfig := map[string]any{}
	for _, key := range []string{"top_k", "temperature", "model", "judge_model", "enable_web_search"} {
		if value, ok := cfg[key]; ok {
			publicConfig[key] = value
		}
	}
	publicBytes, _ := json.Marshal(publicConfig)
	exp.Config = string(publicBytes)
	exp.Summary = "{}"
	exp.ID = 0
	exp.CreateBy = userID
	exp.Status = "RUNNING"
	if err := s.repo.CreateExperiment(exp); err != nil {
		releaseSlot()
		return nil, err
	}

	req := EvalRunRequest{
		ExperimentID: exp.ID,
		TargetType:   exp.TargetType,
		TargetID:     exp.TargetID,
		Config:       configBytes,
		Cases:        cases,
	}

	// Trigger async evaluation in FastAPI using a dedicated single-attempt timeout budget.
	go func() {
		defer releaseSlot()
		defer func() {
			if r := recover(); r != nil {
				s.markExperimentFailed(exp.ID, fmt.Sprintf("evaluation worker interrupted: %v", r), true)
			}
		}()
		runCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), evaluationTimeout)
		defer cancel()
		var resBytes json.RawMessage
		var callErr error
		if timed, ok := s.caller.(timedExecutionCaller); ok {
			resBytes, callErr = timed.PostForDataWithTimeout(runCtx, "/eval/run", req, evaluationTimeout)
		} else {
			resBytes, callErr = s.caller.PostForDataOnce(runCtx, "/eval/run", req)
		}
		if callErr != nil {
			s.markExperimentFailed(exp.ID, fmt.Sprintf("runtime eval failed: %v", callErr), true)
			return
		}

		var payload struct {
			Summary json.RawMessage `json:"summary"`
			Results []evalResultDTO `json:"results"`
		}
		if err := json.Unmarshal(resBytes, &payload); err != nil {
			s.markExperimentFailed(exp.ID, "invalid result payload", false)
			return
		}
		allowed := map[int64]bool{}
		for _, c := range cases {
			allowed[c.ID] = true
		}
		if len(payload.Results) != len(cases) {
			s.markExperimentFailed(exp.ID, "result count mismatch", false)
			return
		}
		results := make([]model.EvalResult, 0, len(payload.Results))
		for _, item := range payload.Results {
			if !allowed[item.CaseID] {
				s.markExperimentFailed(exp.ID, "missing caseId in result payload", false)
				return
			}
			delete(allowed, item.CaseID)
			results = append(results, item.toModel(exp.ID))
		}
		if err := s.repo.CompleteExperiment(exp.ID, string(payload.Summary), results); err != nil {
			zap.L().Warn("保存评测结果失败", zap.Int64("experimentId", exp.ID), zap.Error(err))
			s.markExperimentFailed(exp.ID, fmt.Sprintf("failed to save results: %v", err), false)
			return
		}
	}()

	return exp, nil
}

type evalResultDTO struct {
	CaseID     int64           `json:"caseId"`
	Output     json.RawMessage `json:"output"`
	Metrics    json.RawMessage `json:"metrics"`
	Score      *float64        `json:"score"`
	ErrorMsg   string          `json:"errorMsg"`
	LatencyMs  *int64          `json:"latencyMs"`
	TokenUsage json.RawMessage `json:"tokenUsage"`
}

func (d evalResultDTO) toModel(experimentID int64) model.EvalResult {
	return model.EvalResult{
		ExperimentID: experimentID,
		CaseID:       d.CaseID,
		Output:       persistedJSON(d.Output),
		Metrics:      persistedJSON(d.Metrics),
		Score:        d.Score,
		ErrorMsg:     d.ErrorMsg,
		LatencyMs:    d.LatencyMs,
		TokenUsage:   persistedJSON(d.TokenUsage),
	}
}

type EvalCompareResult struct {
	ExperimentID         int64                  `json:"experimentId"`
	BaselineExperimentID int64                  `json:"baselineExperimentId"`
	ExperimentSummary    map[string]interface{} `json:"experimentSummary"`
	BaselineSummary      map[string]interface{} `json:"baselineSummary"`
	ScoreDelta           float64                `json:"scoreDelta"`
	LatencyDeltaMs       float64                `json:"latencyDeltaMs"`
	TokenDelta           *float64               `json:"tokenDelta"`
	BetterExperimentID   int64                  `json:"betterExperimentId"`
}

func (s *evalService) CompareExperiments(experimentID, baselineExperimentID, userID int64) (*EvalCompareResult, error) {
	exp, err := s.repo.FindExperimentOwned(experimentID, userID)
	if err != nil {
		return nil, err
	}
	base, err := s.repo.FindExperimentOwned(baselineExperimentID, userID)
	if err != nil {
		return nil, err
	}
	expSummary, err := parseSummary(exp.Summary)
	if err != nil {
		return nil, err
	}
	baseSummary, err := parseSummary(base.Summary)
	if err != nil {
		return nil, err
	}
	scoreDelta := round4(summaryFloat(expSummary, "average_score") - summaryFloat(baseSummary, "average_score"))
	betterID := exp.ID
	if scoreDelta < 0 {
		betterID = base.ID
	}
	return &EvalCompareResult{
		ExperimentID:         exp.ID,
		BaselineExperimentID: base.ID,
		ExperimentSummary:    expSummary,
		BaselineSummary:      baseSummary,
		ScoreDelta:           scoreDelta,
		LatencyDeltaMs:       round4(summaryFloat(expSummary, "average_latency_ms") - summaryFloat(baseSummary, "average_latency_ms")),
		TokenDelta:           tokenDifference(expSummary, baseSummary),
		BetterExperimentID:   betterID,
	}, nil
}

func parseSummary(raw string) (map[string]interface{}, error) {
	if raw == "" {
		return map[string]interface{}{}, nil
	}
	var summary map[string]interface{}
	if err := json.Unmarshal([]byte(raw), &summary); err != nil {
		return nil, fmt.Errorf("invalid experiment summary: %w", err)
	}
	return summary, nil
}

func summaryFloat(summary map[string]interface{}, key string) float64 {
	switch v := summary[key].(type) {
	case float64:
		return v
	case int:
		return float64(v)
	case json.Number:
		f, _ := v.Float64()
		return f
	default:
		return 0
	}
}

func round4(v float64) float64 {
	return math.Round(v*10000) / 10000
}

func tokenDifference(a, b map[string]interface{}) *float64 {
	if a["total_tokens"] == nil || b["total_tokens"] == nil {
		return nil
	}
	delta := round4(summaryFloat(a, "total_tokens") - summaryFloat(b, "total_tokens"))
	return &delta
}

func persistedJSON(raw json.RawMessage) string {
	if len(raw) == 0 {
		return "null"
	}
	return string(raw)
}
