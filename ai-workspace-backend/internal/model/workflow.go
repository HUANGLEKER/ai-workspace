package model

import (
	"time"

	"gorm.io/plugin/soft_delete"
)

const (
	WorkflowRunStatusPending          = "PENDING"
	WorkflowRunStatusDispatching      = "DISPATCHING"
	WorkflowRunStatusRunning          = "RUNNING"
	WorkflowRunStatusWaiting          = "WAITING"
	WorkflowRunStatusApprovalRequired = "APPROVAL_REQUIRED"
	WorkflowRunStatusSucceeded        = "SUCCEEDED"
	WorkflowRunStatusFailed           = "FAILED"
	WorkflowRunStatusUnknown          = "UNKNOWN"
	WorkflowRunStatusCancelled        = "CANCELLED"

	WorkflowApprovalStatusPending     = "PENDING"
	WorkflowApprovalStatusApproved    = "APPROVED"
	WorkflowApprovalStatusRejected    = "REJECTED"
	WorkflowApprovalStatusInvalidated = "INVALIDATED"

	// Legacy aliases keep existing callers compiling until the reliable service path replaces them.
	WorkflowRunStatusSuccess  = WorkflowRunStatusSucceeded
	WorkflowRunStatusCanceled = WorkflowRunStatusCancelled
)

const (
	WorkflowStepSideEffectNone           = "NONE"
	WorkflowStepSideEffectIntentRecorded = "INTENT_RECORDED"
	WorkflowStepSideEffectExecuting      = "EXECUTING"
	WorkflowStepSideEffectSucceeded      = "SUCCEEDED"
	WorkflowStepSideEffectFailed         = "FAILED"
	WorkflowStepSideEffectUnknown        = "UNKNOWN"
)

// Workflow 用户私有工作流定义，对应 workflow 表。
// Definition 字段存储 LangGraph 可解析的 JSON 图结构，由 FastAPI /workflow/run 执行。
type Workflow struct {
	UserOwnedModel
	Name        string `gorm:"column:name;size:100"          json:"name"`
	Description string `gorm:"column:description;size:500"   json:"description"`
	// LangGraph 工作流图定义 JSON，节点与边均在此字段中描述
	Definition string `gorm:"column:definition;type:text"   json:"definition"`
	Model      string `gorm:"column:model;size:100"         json:"model"`
	Enabled    int8   `gorm:"column:enabled;default:1"      json:"enabled"`
}

func (Workflow) TableName() string { return "workflow" }

// WorkflowRun 记录一次 Sprint 13 工作流运行，用 user_id 做归属隔离。
type WorkflowRun struct {
	BaseModel
	WorkflowID         int64      `gorm:"column:workflow_id;index;not null;uniqueIndex:uk_workflow_run_idempotency,priority:2" json:"workflowId"`
	UserID             int64      `gorm:"column:user_id;index;not null;uniqueIndex:uk_workflow_run_idempotency,priority:1" json:"userId"`
	IdempotencyKey     string     `gorm:"column:idempotency_key;size:191;not null;uniqueIndex:uk_workflow_run_idempotency,priority:3" json:"-"`
	RequestHash        string     `gorm:"column:request_hash;size:80;not null" json:"-"`
	DefinitionHash     string     `gorm:"column:definition_hash;size:80;not null" json:"-"`
	DefinitionSnapshot string     `gorm:"column:definition_snapshot;type:json;not null" json:"-"`
	Generation         int64      `gorm:"column:generation;not null;default:0" json:"generation"`
	Checkpoint         string     `gorm:"column:checkpoint;type:json" json:"-"`
	Status             string     `gorm:"column:status;size:32;not null" json:"status"`
	DispatchStatus     string     `gorm:"column:dispatch_status;size:32" json:"dispatchStatus"`
	Input              string     `gorm:"column:input;type:json" json:"input"`
	Output             string     `gorm:"column:output;type:json" json:"output"`
	CurrentNodeID      string     `gorm:"column:current_node_id;size:128" json:"currentNodeId"`
	ErrorCode          string     `gorm:"column:error_code;size:64" json:"errorCode"`
	ErrorMsg           string     `gorm:"column:error_msg;type:text" json:"errorMsg"`
	WakeAt             *time.Time `gorm:"column:wake_at" json:"wakeAt"`
	StartedAt          *time.Time `gorm:"column:started_at" json:"startedAt"`
	FinishedAt         *time.Time `gorm:"column:finished_at" json:"finishedAt"`
	StartTime          *time.Time `gorm:"column:start_time" json:"startTime"`
	EndTime            *time.Time `gorm:"column:end_time" json:"endTime"`
	// Deleted participates in the idempotency key so a soft-deleted run does not block a later request.
	Deleted soft_delete.DeletedAt `gorm:"softDelete:milli;column:deleted;uniqueIndex:uk_workflow_run_idempotency,priority:4" json:"-"`
}

func (WorkflowRun) TableName() string { return "workflow_run" }

// WorkflowRunStep 记录一次运行的节点轨迹。
type WorkflowRunStep struct {
	BaseModel
	RunID            int64      `gorm:"column:run_id;index;not null;uniqueIndex:uk_workflow_run_step_attempt,priority:1" json:"runId"`
	NodeID           string     `gorm:"column:node_id;size:128;not null;uniqueIndex:uk_workflow_run_step_attempt,priority:2" json:"nodeId"`
	NodeType         string     `gorm:"column:node_type;size:64;not null" json:"nodeType"`
	Attempt          int        `gorm:"column:attempt;not null;default:1;uniqueIndex:uk_workflow_run_step_attempt,priority:3" json:"attempt"`
	InputHash        string     `gorm:"column:input_hash;size:80" json:"-"`
	ActionKey        string     `gorm:"column:action_key;size:191" json:"actionKey"`
	Capability       string     `gorm:"column:capability;size:32;not null;default:PURE" json:"capability"`
	SideEffectStatus string     `gorm:"column:side_effect_status;size:32;not null;default:NONE" json:"sideEffectStatus"`
	OperationID      int64      `gorm:"column:operation_id;index" json:"-"`
	FencingToken     int64      `gorm:"column:fencing_token;not null;default:0" json:"-"`
	Status           string     `gorm:"column:status;size:32;not null" json:"status"`
	Input            string     `gorm:"column:input;type:json" json:"input"`
	Output           string     `gorm:"column:output;type:json" json:"output"`
	RetryCount       int        `gorm:"column:retry_count;default:0" json:"retryCount"`
	ErrorMsg         string     `gorm:"column:error_msg;type:text" json:"errorMsg"`
	StartTime        *time.Time `gorm:"column:start_time" json:"startTime"`
	EndTime          *time.Time `gorm:"column:end_time" json:"endTime"`
	// Deleted completes the logical-attempt unique key while retaining milli soft-delete semantics.
	Deleted soft_delete.DeletedAt `gorm:"softDelete:milli;column:deleted;uniqueIndex:uk_workflow_run_step_attempt,priority:4" json:"-"`
}

func (WorkflowRunStep) TableName() string { return "workflow_run_step" }

// WorkflowApproval 记录人工审批节点。
type WorkflowApproval struct {
	BaseModel
	RunID      int64  `gorm:"column:run_id;index;not null;uniqueIndex:uk_workflow_approval_node,priority:1" json:"runId"`
	NodeID     string `gorm:"column:node_id;size:128;not null;uniqueIndex:uk_workflow_approval_node,priority:2" json:"nodeId"`
	ApproverID int64  `gorm:"column:approver_id;index;not null" json:"approverId"`
	Status     string `gorm:"column:status;size:32;not null" json:"status"`
	Comment    string `gorm:"column:comment;type:text" json:"comment"`
	// Deleted permits a later approval fact only after the prior row is soft-deleted.
	Deleted soft_delete.DeletedAt `gorm:"softDelete:milli;column:deleted;uniqueIndex:uk_workflow_approval_node,priority:3" json:"-"`
}

func (WorkflowApproval) TableName() string { return "workflow_approval" }

// WorkflowRunEvent 是 Workflow SSE 的可重放事实记录。
type WorkflowRunEvent struct {
	BaseModel
	RunID     int64  `gorm:"column:run_id;not null;index;uniqueIndex:uk_workflow_run_event_sequence,priority:1" json:"runId"`
	Sequence  int64  `gorm:"column:sequence;not null;uniqueIndex:uk_workflow_run_event_sequence,priority:2" json:"sequence"`
	EventType string `gorm:"column:event_type;size:64;not null" json:"type"`
	Payload   string `gorm:"column:payload;type:json;not null" json:"payload"`
}

func (WorkflowRunEvent) TableName() string { return "workflow_run_event" }
