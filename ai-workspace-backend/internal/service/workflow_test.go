package service

import (
	"testing"

	"github.com/aiworkspace/backend/internal/common"
	"github.com/aiworkspace/backend/internal/model"
)

func TestWorkflowApprovalRequiresAssignedApprover(t *testing.T) {
	db := newTestDB(t)
	svc := NewWorkflowService(db, &fakeAI{})
	run := &model.WorkflowRun{WorkflowID: 1, UserID: 10, Generation: 1, Status: model.WorkflowRunStatusApprovalRequired}
	if err := db.Create(run).Error; err != nil {
		t.Fatalf("create run: %v", err)
	}
	approval := &model.WorkflowApproval{RunID: run.ID, ApproverID: 20, Status: model.WorkflowApprovalStatusPending}
	if err := db.Create(approval).Error; err != nil {
		t.Fatalf("create approval: %v", err)
	}

	err := svc.Approve(approval.ID, 10, "self approve")
	assertBizCode(t, err, common.CodeNotFound)
	if err := svc.Approve(approval.ID, 20, "approved"); err != nil {
		t.Fatalf("assigned approver was rejected: %v", err)
	}
}

func TestWorkflowApprovalTransitionOnlySucceedsOnce(t *testing.T) {
	db := newTestDB(t)
	svc := NewWorkflowService(db, &fakeAI{})
	run := &model.WorkflowRun{WorkflowID: 1, UserID: 10, Generation: 1, Status: model.WorkflowRunStatusApprovalRequired}
	if err := db.Create(run).Error; err != nil {
		t.Fatalf("create run: %v", err)
	}
	approval := &model.WorkflowApproval{RunID: run.ID, ApproverID: 20, Status: model.WorkflowApprovalStatusPending}
	if err := db.Create(approval).Error; err != nil {
		t.Fatalf("create approval: %v", err)
	}

	if err := svc.Approve(approval.ID, 20, "approved"); err != nil {
		t.Fatalf("first decision: %v", err)
	}
	err := svc.Reject(approval.ID, 20, "late rejection")
	assertBizCode(t, err, common.CodeConflict)
	var stored model.WorkflowApproval
	if err := db.First(&stored, approval.ID).Error; err != nil {
		t.Fatalf("reload approval: %v", err)
	}
	if stored.Status != model.WorkflowApprovalStatusApproved {
		t.Fatalf("status=%s", stored.Status)
	}
}
