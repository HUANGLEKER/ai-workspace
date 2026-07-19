package service

import (
	"context"
	"encoding/json"
	"fmt"
	"math"

	"github.com/aiworkspace/backend/internal/common"
	"github.com/aiworkspace/backend/internal/model"
	"github.com/aiworkspace/backend/internal/repository"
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
	RunExperiment(ctx context.Context, exp *model.EvalExperiment, userID int64) (*model.EvalExperiment, error)
	CompareExperiments(experimentID, baselineExperimentID, userID int64) (*EvalCompareResult, error)
}

type evalService struct {
	repo   repository.EvalRepository
	caller RunCaller
}

func NewEvalService(db *gorm.DB, caller RunCaller) EvalService {
	return &evalService{
		repo:   repository.NewEvalRepository(db),
		caller: caller,
	}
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

func (s *evalService) RunExperiment(ctx context.Context, exp *model.EvalExperiment, userID int64) (*model.EvalExperiment, error) {
	if _, err := s.repo.FindDatasetOwned(exp.DatasetID, userID); err != nil {
		return nil, err
	}
	if err := s.repo.ValidateTargetOwned(exp.TargetType, exp.TargetID, userID); err != nil {
		return nil, err
	}
	exp.CreateBy = userID
	exp.Status = "RUNNING"
	if err := s.repo.CreateExperiment(exp); err != nil {
		return nil, err
	}

	cases, err := s.repo.ListCasesByDataset(exp.DatasetID)
	if err != nil {
		s.repo.UpdateExperimentStatus(exp.ID, "FAILED", `{"error":"failed to load cases"}`)
		return nil, err
	}

	req := EvalRunRequest{
		ExperimentID: exp.ID,
		TargetType:   exp.TargetType,
		TargetID:     exp.TargetID,
		Config:       json.RawMessage(exp.Config),
		Cases:        cases,
	}

	// Trigger async evaluation in FastAPI, wait for result or FastAPI could just do it synchronously for MVP
	// If cases are too many, we should spawn a goroutine and update DB from Go when done.
	go func() {
		resBytes, callErr := s.caller.PostForData(context.Background(), "/eval/run", req)
		if callErr != nil {
			s.repo.UpdateExperimentStatus(exp.ID, "FAILED", `{"error":"fastapi error"}`)
			return
		}

		var payload struct {
			Summary json.RawMessage `json:"summary"`
			Results []evalResultDTO `json:"results"`
		}
		if err := json.Unmarshal(resBytes, &payload); err != nil {
			s.repo.UpdateExperimentStatus(exp.ID, "FAILED", `{"error":"invalid result payload"}`)
			return
		}
		results := make([]model.EvalResult, 0, len(payload.Results))
		for _, item := range payload.Results {
			if item.CaseID == 0 {
				s.repo.UpdateExperimentStatus(exp.ID, "FAILED", `{"error":"missing caseId in result payload"}`)
				return
			}
			results = append(results, item.toModel(exp.ID))
		}
		if err := s.repo.BatchCreateResults(results); err != nil {
			s.repo.UpdateExperimentStatus(exp.ID, "FAILED", `{"error":"failed to save results"}`)
			return
		}
		s.repo.UpdateExperimentStatus(exp.ID, "SUCCESS", string(payload.Summary))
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
		Output:       rawJSONToString(d.Output),
		Metrics:      rawJSONToString(d.Metrics),
		Score:        d.Score,
		ErrorMsg:     d.ErrorMsg,
		LatencyMs:    d.LatencyMs,
		TokenUsage:   rawJSONToString(d.TokenUsage),
	}
}

func rawJSONToString(raw json.RawMessage) string {
	if len(raw) == 0 || string(raw) == "null" {
		return ""
	}
	var s string
	if err := json.Unmarshal(raw, &s); err == nil {
		return s
	}
	return string(raw)
}

type EvalCompareResult struct {
	ExperimentID         int64                  `json:"experimentId"`
	BaselineExperimentID int64                  `json:"baselineExperimentId"`
	ExperimentSummary    map[string]interface{} `json:"experimentSummary"`
	BaselineSummary      map[string]interface{} `json:"baselineSummary"`
	ScoreDelta           float64                `json:"scoreDelta"`
	LatencyDeltaMs       float64                `json:"latencyDeltaMs"`
	TokenDelta           float64                `json:"tokenDelta"`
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
		TokenDelta:           round4(summaryFloat(expSummary, "total_tokens") - summaryFloat(baseSummary, "total_tokens")),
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
