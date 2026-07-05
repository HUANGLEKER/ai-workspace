package model

import "time"

const (
	WorkflowRunStatusPending          = "PENDING"
	WorkflowRunStatusRunning          = "RUNNING"
	WorkflowRunStatusWaiting          = "WAITING"
	WorkflowRunStatusApprovalRequired = "APPROVAL_REQUIRED"
	WorkflowRunStatusSuccess          = "SUCCESS"
	WorkflowRunStatusFailed           = "FAILED"
	WorkflowRunStatusCanceled         = "CANCELED"

	WorkflowApprovalStatusPending  = "PENDING"
	WorkflowApprovalStatusApproved = "APPROVED"
	WorkflowApprovalStatusRejected = "REJECTED"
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
	WorkflowID    int64      `gorm:"column:workflow_id;index;not null" json:"workflowId"`
	UserID        int64      `gorm:"column:user_id;index;not null" json:"userId"`
	Status        string     `gorm:"column:status;size:32;not null" json:"status"`
	Input         string     `gorm:"column:input;type:json" json:"input"`
	Output        string     `gorm:"column:output;type:json" json:"output"`
	CurrentNodeID string     `gorm:"column:current_node_id;size:128" json:"currentNodeId"`
	ErrorMsg      string     `gorm:"column:error_msg;type:text" json:"errorMsg"`
	StartTime     *time.Time `gorm:"column:start_time" json:"startTime"`
	EndTime       *time.Time `gorm:"column:end_time" json:"endTime"`
}

func (WorkflowRun) TableName() string { return "workflow_run" }

// WorkflowRunStep 记录一次运行的节点轨迹。
type WorkflowRunStep struct {
	BaseModel
	RunID      int64      `gorm:"column:run_id;index;not null" json:"runId"`
	NodeID     string     `gorm:"column:node_id;size:128;not null" json:"nodeId"`
	NodeType   string     `gorm:"column:node_type;size:64;not null" json:"nodeType"`
	Status     string     `gorm:"column:status;size:32;not null" json:"status"`
	Input      string     `gorm:"column:input;type:json" json:"input"`
	Output     string     `gorm:"column:output;type:json" json:"output"`
	RetryCount int        `gorm:"column:retry_count;default:0" json:"retryCount"`
	ErrorMsg   string     `gorm:"column:error_msg;type:text" json:"errorMsg"`
	StartTime  *time.Time `gorm:"column:start_time" json:"startTime"`
	EndTime    *time.Time `gorm:"column:end_time" json:"endTime"`
}

func (WorkflowRunStep) TableName() string { return "workflow_run_step" }

// WorkflowApproval 记录人工审批节点。
type WorkflowApproval struct {
	BaseModel
	RunID      int64  `gorm:"column:run_id;index;not null" json:"runId"`
	NodeID     string `gorm:"column:node_id;size:128;not null" json:"nodeId"`
	ApproverID int64  `gorm:"column:approver_id;index;not null" json:"approverId"`
	Status     string `gorm:"column:status;size:32;not null" json:"status"`
	Comment    string `gorm:"column:comment;type:text" json:"comment"`
}

func (WorkflowApproval) TableName() string { return "workflow_approval" }
