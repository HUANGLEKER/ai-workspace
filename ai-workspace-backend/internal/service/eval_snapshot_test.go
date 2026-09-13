package service

import (
	"context"
	"github.com/aiworkspace/backend/internal/model"
	"github.com/aiworkspace/backend/internal/repository"
	"testing"
	"time"
)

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
