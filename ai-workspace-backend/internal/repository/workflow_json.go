package repository

import (
	"fmt"
	"strings"
	"sync/atomic"
	"time"

	"github.com/aiworkspace/backend/internal/model"
)

var internalWorkflowRunSeq atomic.Uint64

// JSON null preserves an unknown result; an empty SQL string is invalid MySQL JSON.
func workflowJSONDefault(value, fallback string) string {
	if strings.TrimSpace(value) == "" {
		return fallback
	}
	return value
}

func initializeWorkflowRunJSON(run *model.WorkflowRun) {
	if strings.TrimSpace(run.IdempotencyKey) == "" {
		run.IdempotencyKey = fmt.Sprintf("internal-%d-%d", time.Now().UnixNano(), internalWorkflowRunSeq.Add(1))
	}
	run.DefinitionSnapshot = workflowJSONDefault(run.DefinitionSnapshot, "{}")
	run.Checkpoint = workflowJSONDefault(run.Checkpoint, "{}")
	run.Input = workflowJSONDefault(run.Input, "null")
	run.Output = workflowJSONDefault(run.Output, "null")
}

func initializeWorkflowStepJSON(step *model.WorkflowRunStep) {
	step.Input = workflowJSONDefault(step.Input, "null")
	step.Output = workflowJSONDefault(step.Output, "null")
}
