package service

import (
	"testing"

	"github.com/aiworkspace/backend/internal/model"
)

func TestAgentStreamRunPersistsPartialOutput(t *testing.T) {
	db := newTestDB(t)
	svc := NewAgentService(db, &fakeAI{})
	run, err := svc.StartStreamRun(8, 5, "hello")
	if err != nil {
		t.Fatalf("start run: %v", err)
	}
	if err := svc.FinishStreamRun(run.ID, "partial answer", model.AgentRunStatusSuccess, ""); err != nil {
		t.Fatalf("finish run: %v", err)
	}
	var stored model.AgentStreamRun
	if err := db.First(&stored, run.ID).Error; err != nil {
		t.Fatalf("reload run: %v", err)
	}
	if stored.Output != "partial answer" || stored.Status != model.AgentRunStatusSuccess {
		t.Fatalf("stored run=%+v", stored)
	}
}
