package repository

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/aiworkspace/backend/internal/common"
	"github.com/aiworkspace/backend/internal/model"
)

func TestWorkflowRepositoryCancelRacesTerminalCommit(t *testing.T) {
	_, db := newConcurrentReliableWorkflowRepository(t)
	if err := db.AutoMigrate(&model.WorkflowRunStep{}, &model.WorkflowApproval{}); err != nil {
		t.Fatal(err)
	}
	repo, run, operation := claimWorkflowOperation(t, db, time.Now().Add(time.Second))
	lease := WorkflowOperationLease{OperationID: operation.ID, Owner: operation.LeaseOwner, FenceToken: operation.FenceToken, Generation: run.Generation}
	if _, err := repo.StartClaimedOperation(context.Background(), lease); err != nil {
		t.Fatal(err)
	}
	start := make(chan struct{})
	results := make(chan error, 2)
	go func() {
		<-start
		_, err := repo.CancelRun(context.Background(), run.ID, 42)
		results <- err
	}()
	go func() {
		<-start
		_, err := repo.CommitRuntimeResult(context.Background(), WorkflowRuntimeCommit{Lease: lease, RuntimeStatus: model.WorkflowRunStatusSucceeded, Checkpoint: `{}`, Output: `{"done":true}`})
		results <- err
	}()
	close(start)
	winners := 0
	for range 2 {
		select {
		case err := <-results:
			if err == nil {
				winners++
			} else {
				var business *common.BusinessError
				if !errors.As(err, &business) || business.Code != common.CodeConflict {
					t.Fatalf("unexpected race error: %v", err)
				}
			}
		case <-time.After(5 * time.Second):
			t.Fatal("terminal race did not finish")
		}
	}
	if winners != 1 {
		t.Fatalf("terminal transition winners=%d, want 1", winners)
	}
	stored, err := repo.FindRunOwned(context.Background(), run.ID, 42)
	if err != nil || (stored.Status != model.WorkflowRunStatusSucceeded && stored.Status != model.WorkflowRunStatusCancelled) {
		t.Fatalf("terminal result=%+v err=%v", stored, err)
	}
	var terminalEvents int64
	if err := db.Model(&model.WorkflowRunEvent{}).Where("run_id = ? AND event_type IN ?", run.ID, []string{"RUN_SUCCEEDED", "RUN_CANCELLED"}).Count(&terminalEvents).Error; err != nil || terminalEvents != 1 {
		t.Fatalf("terminal event count=%d err=%v", terminalEvents, err)
	}
}
