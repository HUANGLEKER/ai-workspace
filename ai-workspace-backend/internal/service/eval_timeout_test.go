package service

import (
	"context"
	"encoding/json"
	"errors"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/aiworkspace/backend/internal/model"
	"github.com/aiworkspace/backend/internal/repository"
)

type fakeTimedEvalCaller struct {
	calls        atomic.Int32
	lastTimeout  time.Duration
	lastPath     string
	response     json.RawMessage
	err          error
	delay        time.Duration
	usedFallback atomic.Bool
}

func (f *fakeTimedEvalCaller) PostForDataOnce(ctx context.Context, path string, body any) (json.RawMessage, error) {
	f.usedFallback.Store(true)
	f.calls.Add(1)
	return f.response, f.err
}

func (f *fakeTimedEvalCaller) PostForDataWithTimeout(ctx context.Context, path string, body any, timeout time.Duration) (json.RawMessage, error) {
	f.calls.Add(1)
	f.lastPath = path
	f.lastTimeout = timeout
	if f.delay > 0 {
		select {
		case <-time.After(f.delay):
		case <-ctx.Done():
			return nil, ctx.Err()
		}
	}
	return f.response, f.err
}

type flakyEvalRepo struct {
	repository.EvalRepository
	statusAttempts atomic.Int32
	failFirst      bool
}

func (r *flakyEvalRepo) UpdateExperimentStatus(id int64, status string, summary string) error {
	attempt := r.statusAttempts.Add(1)
	if r.failFirst && attempt == 1 {
		return errors.New("db temporarily busy")
	}
	return r.EvalRepository.UpdateExperimentStatus(id, status, summary)
}

func newEvalTestDB(t *testing.T) (*evalService, *model.EvalDataset, *model.Prompt) {
	t.Helper()
	db := newTestDB(t)
	if err := db.AutoMigrate(
		&model.EvalDataset{}, &model.EvalCase{}, &model.EvalExperiment{}, &model.EvalResult{},
		&model.Prompt{}, &model.ChatModel{},
	); err != nil {
		t.Fatal(err)
	}
	ds := &model.EvalDataset{Name: "ds", DatasetType: "prompt", CreateBy: userA}
	if err := db.Create(ds).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Create(&model.EvalCase{DatasetID: ds.ID, Input: `"hi"`, ExpectedOutput: `"hello"`, Tags: "null"}).Error; err != nil {
		t.Fatal(err)
	}
	prompt := &model.Prompt{UserOwnedModel: model.UserOwnedModel{CreateBy: userA}, Title: "p", Content: "{{question}}"}
	if err := db.Create(prompt).Error; err != nil {
		t.Fatal(err)
	}
	svc := NewEvalService(db, nil).(*evalService)
	return svc, ds, prompt
}

func TestEvalUsesDedicatedTimeoutBudgetWithoutReplay(t *testing.T) {
	oldDelay := evalStatusRetryDelay
	evalStatusRetryDelay = time.Millisecond
	defer func() { evalStatusRetryDelay = oldDelay }()

	svc, ds, prompt := newEvalTestDB(t)
	cases, _ := svc.repo.ListCasesByDataset(ds.ID)
	resPayload, _ := json.Marshal(map[string]any{
		"summary": map[string]any{"total_cases": 1, "successful_cases": 1},
		"results": []map[string]any{{"caseId": cases[0].ID, "output": "hello", "metrics": map[string]any{}}},
	})
	caller := &fakeTimedEvalCaller{response: resPayload, delay: 10 * time.Millisecond}
	svc.caller = caller

	exp, err := svc.RunExperiment(context.Background(), &model.EvalExperiment{
		DatasetID: ds.ID, TargetType: "prompt", TargetID: prompt.ID,
	}, userA)
	if err != nil {
		t.Fatal(err)
	}
	deadline := time.Now().Add(2 * time.Second)
	for time.Now().Before(deadline) {
		got, err := svc.repo.FindExperimentOwned(exp.ID, userA)
		if err == nil && got.Status == "SUCCESS" {
			break
		}
		time.Sleep(10 * time.Millisecond)
	}
	got, _ := svc.repo.FindExperimentOwned(exp.ID, userA)
	if got.Status != "SUCCESS" {
		t.Fatalf("expected SUCCESS, got %s (%s)", got.Status, got.Summary)
	}
	if caller.usedFallback.Load() || caller.lastTimeout != evaluationTimeout || caller.calls.Load() != 1 {
		t.Fatalf("expected single PostForDataWithTimeout(%v), got calls=%d timeout=%v fallback=%v",
			evaluationTimeout, caller.calls.Load(), caller.lastTimeout, caller.usedFallback.Load())
	}
}

func TestEvalFailureStatusRetriesAndMarksUncertain(t *testing.T) {
	oldDelay := evalStatusRetryDelay
	evalStatusRetryDelay = time.Millisecond
	defer func() { evalStatusRetryDelay = oldDelay }()

	svc, ds, prompt := newEvalTestDB(t)
	flaky := &flakyEvalRepo{EvalRepository: svc.repo, failFirst: true}
	svc.repo = flaky
	caller := &fakeTimedEvalCaller{err: context.DeadlineExceeded}
	svc.caller = caller

	exp, err := svc.RunExperiment(context.Background(), &model.EvalExperiment{
		DatasetID: ds.ID, TargetType: "prompt", TargetID: prompt.ID,
	}, userA)
	if err != nil {
		t.Fatal(err)
	}
	deadline := time.Now().Add(2 * time.Second)
	for time.Now().Before(deadline) {
		got, err := svc.repo.FindExperimentOwned(exp.ID, userA)
		if err == nil && got.Status == "FAILED" {
			break
		}
		time.Sleep(10 * time.Millisecond)
	}
	got, _ := svc.repo.FindExperimentOwned(exp.ID, userA)
	if got.Status != "FAILED" {
		t.Fatalf("expected FAILED, got %s", got.Status)
	}
	if !strings.Contains(got.Summary, `"result_uncertain":true`) || !strings.Contains(got.Summary, "deadline exceeded") {
		t.Fatalf("expected uncertain flag and cause in summary, got %s", got.Summary)
	}
	if flaky.statusAttempts.Load() < 2 {
		t.Fatalf("expected retry on transient UpdateExperimentStatus error, got %d", flaky.statusAttempts.Load())
	}
	if caller.calls.Load() != 1 {
		t.Fatalf("timeout must not replay /eval/run, got %d calls", caller.calls.Load())
	}
}
