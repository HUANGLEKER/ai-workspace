package service

import (
	"context"
	"encoding/json"
	"testing"
	"time"

	"github.com/aiworkspace/backend/internal/model"
)

func TestEvalServiceRunExperimentPersistsFastAPIResultsByCaseID(t *testing.T) {
	payload := json.RawMessage(`{
		"summary": {"total_cases": 2, "successful_cases": 2, "average_score": 0.75},
		"results": [
			{"caseId": 22, "output": {"result":"second"}, "metrics": {"exact_match": 0.5}, "score": 0.5, "latencyMs": 11, "tokenUsage": {"total_tokens": 3}},
			{"caseId": 11, "output": {"result":"first"}, "metrics": {"exact_match": 1}, "score": 1, "latencyMs": 7, "tokenUsage": {"total_tokens": 2}}
		]
	}`)
	ai := &fakeAI{postData: payload}
	db := newTestDB(t)
	svc := NewEvalService(db, ai)

	dataset := &model.EvalDataset{Name: "Prompt smoke", DatasetType: "prompt"}
	if err := svc.CreateDataset(dataset, 5); err != nil {
		t.Fatalf("create dataset: %v", err)
	}
	if err := svc.CreateCase(&model.EvalCase{BaseModel: model.BaseModel{ID: 11}, DatasetID: dataset.ID, Input: `{"question":"first"}`}, 5); err != nil {
		t.Fatalf("create case 1: %v", err)
	}
	if err := svc.CreateCase(&model.EvalCase{BaseModel: model.BaseModel{ID: 22}, DatasetID: dataset.ID, Input: `{"question":"second"}`}, 5); err != nil {
		t.Fatalf("create case 2: %v", err)
	}
	prompt := &model.Prompt{UserOwnedModel: model.UserOwnedModel{CreateBy: 5}, Title: "Evaluation prompt"}
	if err := db.Create(prompt).Error; err != nil {
		t.Fatalf("create prompt: %v", err)
	}

	exp, err := svc.RunExperiment(context.Background(), &model.EvalExperiment{
		DatasetID:  dataset.ID,
		TargetType: "prompt",
		TargetID:   prompt.ID,
		Config:     `{"prompt_template":"{{question}}"}`,
	}, 5)
	if err != nil {
		t.Fatalf("run experiment: %v", err)
	}
	waitForEvalStatus(t, svc, exp.ID, 5, "SUCCESS")

	report, results, err := svc.GetExperimentReport(exp.ID, 5)
	if err != nil {
		t.Fatalf("report: %v", err)
	}
	if report.Status != "SUCCESS" || len(results) != 2 {
		t.Fatalf("report mismatch: %+v results=%+v", report, results)
	}
	if results[0].CaseID != 22 || results[1].CaseID != 11 {
		t.Fatalf("case IDs should come from FastAPI payload order-independent data: %+v", results)
	}
}

func TestEvalServiceCompareExperimentsReturnsOrderedSummaries(t *testing.T) {
	svc := NewEvalService(newTestDB(t), &fakeAI{})
	dataset := &model.EvalDataset{Name: "Compare", DatasetType: "rag"}
	if err := svc.CreateDataset(dataset, 5); err != nil {
		t.Fatalf("create dataset: %v", err)
	}
	expA := &model.EvalExperiment{DatasetID: dataset.ID, TargetType: "rag", TargetID: 1, Status: "SUCCESS", Summary: `{"average_score":0.8}`}
	expB := &model.EvalExperiment{DatasetID: dataset.ID, TargetType: "rag", TargetID: 2, Status: "SUCCESS", Summary: `{"average_score":0.6}`}
	if err := svc.(*evalService).createExperiment(expA, 5); err != nil {
		t.Fatalf("create exp a: %v", err)
	}
	if err := svc.(*evalService).createExperiment(expB, 5); err != nil {
		t.Fatalf("create exp b: %v", err)
	}

	cmp, err := svc.CompareExperiments(expA.ID, expB.ID, 5)
	if err != nil {
		t.Fatalf("compare: %v", err)
	}
	if cmp.BetterExperimentID != expA.ID || cmp.ScoreDelta != 0.2 {
		t.Fatalf("compare mismatch: %+v", cmp)
	}
}

func TestEvalServiceRunExperimentRejectsForeignTarget(t *testing.T) {
	db := newTestDB(t)
	ai := &fakeAI{}
	svc := NewEvalService(db, ai)
	dataset := &model.EvalDataset{Name: "Private dataset", DatasetType: "agent"}
	if err := svc.CreateDataset(dataset, 5); err != nil {
		t.Fatalf("create dataset: %v", err)
	}
	foreignAgent := &model.Agent{UserOwnedModel: model.UserOwnedModel{CreateBy: 9}, Name: "Foreign agent"}
	if err := db.Create(foreignAgent).Error; err != nil {
		t.Fatalf("create foreign agent: %v", err)
	}

	_, err := svc.RunExperiment(context.Background(), &model.EvalExperiment{
		DatasetID: dataset.ID, TargetType: "agent", TargetID: foreignAgent.ID,
	}, 5)
	assertBizCode(t, err, 403)
	if ai.callCount() != 0 {
		t.Fatalf("foreign target reached FastAPI: calls=%d", ai.callCount())
	}
}

func waitForEvalStatus(t *testing.T, svc EvalService, id, userID int64, want string) {
	t.Helper()
	deadline := time.Now().Add(2 * time.Second)
	for time.Now().Before(deadline) {
		exp, _, err := svc.GetExperimentReport(id, userID)
		if err == nil && exp.Status == want {
			return
		}
		time.Sleep(10 * time.Millisecond)
	}
	exp, _, _ := svc.GetExperimentReport(id, userID)
	t.Fatalf("experiment status = %q, want %q", exp.Status, want)
}
