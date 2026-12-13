package repository

import (
	"context"
	"fmt"
	"testing"
	"time"

	"github.com/aiworkspace/backend/internal/model"
)

func TestWorkflowWritesValidJSONForUninitializedResults(t *testing.T) {
	repo, db := newReliableWorkflowRepository(t)
	for table, fields := range map[string][]string{
		"workflow_run":      {"definition_snapshot", "checkpoint", "input", "output"},
		"workflow_run_step": {"input", "output"},
	} {
		for _, field := range fields {
			for _, event := range []string{"INSERT", "UPDATE"} {
				statement := fmt.Sprintf(`CREATE TRIGGER validate_%s_%s_%s BEFORE %s ON %s WHEN NEW.%s IS NOT NULL AND json_valid(NEW.%s)=0 BEGIN SELECT RAISE(ABORT, 'invalid JSON'); END`, table, field, event, event, table, field, field)
				if err := db.Exec(statement).Error; err != nil {
					t.Fatal(err)
				}
			}
		}
	}
	workflow := createOwnedWorkflow(t, db, 42)
	run, _, err := repo.CreateOrGetRun(context.Background(), workflowRunRequest(workflow.ID, 42))
	if err != nil {
		t.Fatalf("reliable create rejected by JSON constraints: %v", err)
	}
	operation := &model.AsyncOperation{BaseModel: model.BaseModel{ID: 1}, FenceToken: 1}
	step := WorkflowStepCommit{NodeID: "task", NodeType: "code", Status: "SUCCEEDED", Capability: "PURE", SideEffectStatus: "NONE"}
	if err = upsertWorkflowRunStep(db, run.ID, operation, step); err != nil {
		t.Fatalf("step create: %v", err)
	}
	if err = upsertWorkflowRunStep(db, run.ID, operation, step); err != nil {
		t.Fatalf("step update: %v", err)
	}
	legacy := NewWorkflowRepository(db)
	oldRun := &model.WorkflowRun{WorkflowID: workflow.ID, UserID: 42, Status: "RUNNING"}
	if err = legacy.CreateRun(oldRun); err != nil {
		t.Fatalf("legacy create: %v", err)
	}
	oldRun.Status = "FAILED"
	if err = legacy.SaveRun(oldRun); err != nil {
		t.Fatalf("legacy save: %v", err)
	}
	if err = legacy.CreateRunStep(&model.WorkflowRunStep{RunID: oldRun.ID, NodeID: "task", NodeType: "code", Status: "FAILED"}); err != nil {
		t.Fatalf("legacy step: %v", err)
	}
	reliable, pending, claimed := claimWorkflowOperation(t, db, time.Now().Add(time.Second))
	lease := WorkflowOperationLease{OperationID: claimed.ID, Owner: claimed.LeaseOwner, FenceToken: claimed.FenceToken, Generation: pending.Generation}
	if _, err = reliable.StartClaimedOperation(context.Background(), lease); err != nil {
		t.Fatal(err)
	}
	if _, err = reliable.CommitRuntimeResult(context.Background(), WorkflowRuntimeCommit{Lease: lease, RuntimeStatus: "FAILED"}); err != nil {
		t.Fatalf("empty failed result update: %v", err)
	}

}

func TestLateWebhookCannotOverwriteCancellation(t *testing.T) {
	_, db := newReliableWorkflowRepository(t)
	repo := NewWorkflowRepository(db)
	run := &model.WorkflowRun{WorkflowID: 1, UserID: 7, Status: "RUNNING"}
	if err := repo.CreateRun(run); err != nil {
		t.Fatal(err)
	}
	db.Model(run).Updates(map[string]any{"status": "CANCELLED", "generation": 1})
	run.Generation = 0
	run.Status = "SUCCEEDED"
	if err := repo.SaveRun(run); err == nil {
		t.Fatal("late result committed")
	}
}
