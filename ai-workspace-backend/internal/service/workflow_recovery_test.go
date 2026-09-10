package service

import (
	"context"
	"encoding/json"
	"fmt"
	"testing"
	"time"

	"github.com/aiworkspace/backend/internal/model"
	"github.com/aiworkspace/backend/internal/repository"
)

func TestWorkflowConsumerRecoversWaitWithNewConsumer(t *testing.T) {
	db := newTestDB(t)
	run, _ := createWorkflowConsumerRun(t, db)
	checkpoint := `{"next_node_id":"node-2","variables":{"saved":"before-restart"},"completed_nodes":["node-1"]}`
	firstRuntime := &fakeWorkflowRuntime{responses: []json.RawMessage{
		json.RawMessage(fmt.Sprintf(`{"status":"WAITING","checkpoint":%s,"steps":[],"wake_at":%q}`, checkpoint, time.Now().Add(-time.Second).UTC().Format(time.RFC3339Nano))),
	}}
	first := NewWorkflowAsyncOperationConsumer(db, firstRuntime)
	if !first.ProcessNext(context.Background()) {
		t.Fatal("dispatch did not run")
	}
	first.Stop()

	secondRuntime := &fakeWorkflowRuntime{responses: []json.RawMessage{
		json.RawMessage(`{"status":"SUCCEEDED","checkpoint":{},"steps":[],"output":{"recovered":true}}`),
	}}
	second := NewWorkflowAsyncOperationConsumer(db, secondRuntime)
	defer second.Stop()
	if !second.ProcessNext(context.Background()) {
		t.Fatal("new consumer did not claim persisted wake")
	}
	request := secondRuntime.lastRequest(t)
	gotCheckpoint := request["checkpoint"].(map[string]any)
	if gotCheckpoint["next_node_id"] != "node-2" || gotCheckpoint["variables"].(map[string]any)["saved"] != "before-restart" {
		t.Fatalf("checkpoint not restored: %v", gotCheckpoint)
	}
	stored, err := repository.NewReliableWorkflowRepository(db).FindRunOwned(context.Background(), run.ID, 42)
	if err != nil || stored.Status != model.WorkflowRunStatusSucceeded || firstRuntime.requestCount() != 1 || secondRuntime.requestCount() != 1 {
		t.Fatalf("recovery result=%+v err=%v", stored, err)
	}
}

func TestWorkflowConsumerRecoversApprovalWithNewConsumer(t *testing.T) {
	db := newTestDB(t)
	run, _ := createWorkflowConsumerRun(t, db)
	firstRuntime := &fakeWorkflowRuntime{responses: []json.RawMessage{
		json.RawMessage(`{"status":"APPROVAL_REQUIRED","checkpoint":{"next_node_id":"node-2","variables":{"saved":"approved-input"}},"steps":[],"approval":{"node_id":"approval-1","approver_id":42}}`),
	}}
	first := NewWorkflowAsyncOperationConsumer(db, firstRuntime)
	if !first.ProcessNext(context.Background()) {
		t.Fatal("dispatch did not run")
	}
	first.Stop()
	var approval model.WorkflowApproval
	if err := db.Where("run_id = ?", run.ID).First(&approval).Error; err != nil {
		t.Fatal(err)
	}
	repo := repository.NewReliableWorkflowRepository(db)
	if _, err := repo.DecideApproval(context.Background(), approval.ID, 42, true, "continue"); err != nil {
		t.Fatal(err)
	}
	secondRuntime := &fakeWorkflowRuntime{responses: []json.RawMessage{
		json.RawMessage(`{"status":"SUCCEEDED","checkpoint":{},"steps":[],"output":{"approved":true}}`),
	}}
	second := NewWorkflowAsyncOperationConsumer(db, secondRuntime)
	defer second.Stop()
	if !second.ProcessNext(context.Background()) {
		t.Fatal("new consumer did not claim approval resume")
	}
	checkpoint := secondRuntime.lastRequest(t)["checkpoint"].(map[string]any)
	if checkpoint["next_node_id"] != "node-2" || checkpoint["variables"].(map[string]any)["saved"] != "approved-input" {
		t.Fatalf("approval checkpoint not restored: %v", checkpoint)
	}
	stored, err := repo.FindRunOwned(context.Background(), run.ID, 42)
	if err != nil || stored.Status != model.WorkflowRunStatusSucceeded {
		t.Fatalf("resumed run=%+v err=%v", stored, err)
	}
	if second.ProcessNext(context.Background()) {
		t.Fatal("approval resume was delivered a second time")
	}
}
