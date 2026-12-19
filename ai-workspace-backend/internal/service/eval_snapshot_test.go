package service

import (
	"context"
	"encoding/json"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/aiworkspace/backend/internal/common"
	"github.com/aiworkspace/backend/internal/model"
	"github.com/aiworkspace/backend/internal/repository"
)

func TestEvalWorkflowChecksModelsAndRunsSameAuthorizedSnapshot(t *testing.T) {
	ctx := context.Background()
	db := newTestDB(t)
	ai := &fakeAI{postData: json.RawMessage(`{"summary":{},"results":[{"caseId":1}]}`)}
	svc := NewEvalService(db, ai)
	dataset := &model.EvalDataset{Name: "workflow", DatasetType: "workflow"}
	if err := svc.CreateDataset(dataset, userA); err != nil {
		t.Fatal(err)
	}
	if err := svc.CreateCase(&model.EvalCase{DatasetID: dataset.ID, Input: "{}", ReferenceAnswer: "ref"}, userA); err != nil {
		t.Fatal(err)
	}
	w := &model.Workflow{UserOwnedModel: model.UserOwnedModel{CreateBy: userA}, Model: "original", Enabled: 1, Definition: `{"nodes":[]}`}
	for _, item := range []any{
		w,
		&model.ChatModel{ModelName: "override", Enabled: 1, ApiUrl: "https://example.test", ApiKey: "test-only"},
		&model.ChatModel{ModelName: "judge", Enabled: 1},
		&model.ChatModel{ModelName: "partial", Enabled: 1, ApiUrl: "https://example.test"},
	} {
		if err := db.Create(item).Error; err != nil {
			t.Fatal(err)
		}
	}
	exp := &model.EvalExperiment{DatasetID: dataset.ID, TargetType: "workflow", TargetID: w.ID}
	exp.Config = `{"model":"override","judge_model":"partial"}`
	_, err := svc.RunExperiment(ctx, exp, userA)
	assertBizCode(t, err, common.CodeBadRequest)
	exp.Config = `{"model":"override","judge_model":"judge","llm_config":{"api_key":"forged"}}`
	_, err = svc.RunExperimentWithModelLimit(ctx, exp, userA, func(models []string) bool {
		if !slices.Equal(models, []string{"override", "judge"}) {
			t.Fatalf("unexpected rate limit models: %v", models)
		}
		return false
	})
	assertBizCode(t, err, common.CodeTooManyRequests)
	if exp.ID != 0 || ai.callCount() != 0 {
		t.Fatal("denied evaluation created or dispatched")
	}
	created, err := svc.RunExperimentWithModelLimit(ctx, exp, userA, func(models []string) bool {
		if err := db.Model(&model.ChatModel{}).Where("model_name = ?", "override").Update("api_key", "rotated").Error; err != nil {
			t.Fatal(err)
		}
		return true
	})
	if err != nil {
		t.Fatal(err)
	}
	waitForEvalStatus(t, svc, created.ID, userA, "SUCCESS")
	cfg := ai.lastRequest(t).Body.(map[string]any)["config"].(map[string]any)
	if cfg["model"] != "override" || cfg["judge_model"] != "judge" || cfg["definition"] != `{"nodes":[]}` ||
		cfg["llm_config"].(map[string]any)["api_key"] != "test-only" || strings.Contains(created.Config, "llm_config") {
		t.Fatal("runtime or public config did not preserve the authorized snapshot")
	}
	if err := db.Model(w).Update("enabled", 0).Error; err != nil {
		t.Fatal(err)
	}
	_, err = svc.RunExperiment(ctx, exp, userA)
	assertBizCode(t, err, common.CodeBadRequest)
	if ai.callCount() != 1 {
		t.Fatal("disabled evaluation reached runtime")
	}
}

func TestEvaluationSnapshotUsesOwnedResourceNotBrowserDefinition(t *testing.T) {
	db := newTestDB(t)
	svc := NewEvalService(db, &fakeAI{}).(*evalService)
	prompt := model.Prompt{UserOwnedModel: model.UserOwnedModel{CreateBy: 7}, Content: "saved {{question}}"}
	db.Create(&prompt)
	cfg, err := svc.targetConfig(context.Background(), &model.EvalExperiment{TargetType: "prompt", TargetID: prompt.ID, Config: `{"prompt_template":"forged","llm_config":{"api_key":"forged"}}`}, 7)
	if err != nil {
		t.Fatal(err)
	}
	if cfg["prompt_template"] != "saved {{question}}" {
		t.Fatal(cfg)
	}
	if _, ok := cfg["llm_config"]; ok {
		t.Fatal("browser supplied credentials accepted")
	}
	workflow := model.Workflow{UserOwnedModel: model.UserOwnedModel{CreateBy: 7}, Definition: `{"nodes":[]}`}
	db.Create(&workflow)
	cfg, err = svc.targetConfig(context.Background(), &model.EvalExperiment{TargetType: "workflow", TargetID: workflow.ID, Config: `{"definition":"forged"}`}, 7)
	if err != nil || cfg["definition"] != workflow.Definition {
		t.Fatalf("%v %v", cfg, err)
	}
}

func TestExpiredEvaluationCannotBeCompletedByLateWorker(t *testing.T) {
	db := newTestDB(t)
	repo := repository.NewEvalRepository(db)
	exp := model.EvalExperiment{BaseModel: model.BaseModel{CreatedAt: time.Now().Add(-time.Hour)}, CreateBy: 7, Status: "RUNNING"}
	if err := repo.CreateExperiment(&exp); err != nil {
		t.Fatal(err)
	}
	if err := repo.ExpireRunning(time.Now().Add(-15 * time.Minute)); err != nil {
		t.Fatal(err)
	}
	if err := repo.CompleteExperiment(exp.ID, "{}", nil); err == nil {
		t.Fatal("late worker overwrote expired state")
	}
	loaded, err := repo.FindExperimentOwned(exp.ID, 7)
	if err != nil || loaded.Status != "FAILED" {
		t.Fatalf("%+v %v", loaded, err)
	}
}

func TestEvalLimitIncludesNestedAndOnlyActiveJudge(t *testing.T) {
	cfg := map[string]any{"model": "parent", "resources": map[string]any{"agent": map[string]any{"model": "child"}, "rag": map[string]any{"model": "parent"}}}
	cases := []model.EvalCase{{ReferenceAnswer: "ref"}}
	if got := experimentModels(cfg, cases); !slices.Equal(got, []string{"parent", "child", ""}) {
		t.Fatal(got)
	}
	cfg["judge_model"] = "other"
	cases[0].ReferenceAnswer = ""
	if got := experimentModels(cfg, cases); !slices.Equal(got, []string{"parent", "child"}) {
		t.Fatal(got)
	}
}
