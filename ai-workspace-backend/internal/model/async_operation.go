package model

import (
	"time"

	"gorm.io/plugin/soft_delete"
)

const (
	AsyncOperationStatusPending   = "PENDING"
	AsyncOperationStatusRunning   = "RUNNING"
	AsyncOperationStatusSucceeded = "SUCCEEDED"
	AsyncOperationStatusFailed    = "FAILED"
	AsyncOperationStatusCancelled = "CANCELLED"

	AsyncAggregateWorkflowRun    = "WORKFLOW_RUN"
	WorkflowOperationRunDispatch = "WORKFLOW_RUN_DISPATCH"
	WorkflowOperationRunResume   = "WORKFLOW_RUN_RESUME"
	WorkflowOperationRunWake     = "WORKFLOW_RUN_WAKE"
)

// AsyncOperation 是可被多个 worker 安全领取的通用异步操作记录。
// FenceToken 在每次领取时递增，防止过期 lease 的 worker 提交陈旧结果。
type AsyncOperation struct {
	BaseModel
	AggregateType  string     `gorm:"column:aggregate_type;size:100;not null;index:idx_async_operation_aggregate,priority:1" json:"aggregateType"`
	AggregateID    int64      `gorm:"column:aggregate_id;not null;index:idx_async_operation_aggregate,priority:2" json:"aggregateId"`
	OperationType  string     `gorm:"column:operation_type;size:100;not null" json:"operationType"`
	IdempotencyKey string     `gorm:"column:idempotency_key;size:191;not null;uniqueIndex:uk_async_operation_idempotency_deleted" json:"idempotencyKey"`
	Payload        string     `gorm:"column:payload;type:longtext;not null" json:"payload"`
	Status         string     `gorm:"column:status;size:20;not null;default:PENDING;index:idx_async_operation_status_next_run,priority:1" json:"status"`
	Attempts       int        `gorm:"column:attempts;not null;default:0" json:"attempts"`
	MaxAttempts    int        `gorm:"column:max_attempts;not null;default:1" json:"maxAttempts"`
	NextRunAt      time.Time  `gorm:"column:next_run_at;not null;index:idx_async_operation_status_next_run,priority:2" json:"nextRunAt"`
	LeaseOwner     string     `gorm:"column:lease_owner;size:191" json:"leaseOwner"`
	LeaseUntil     *time.Time `gorm:"column:lease_until;index:idx_async_operation_lease_until" json:"leaseUntil"`
	FenceToken     int64      `gorm:"column:fence_token;not null;default:0" json:"fenceToken"`
	LastError      string     `gorm:"column:last_error;type:text" json:"lastError"`
	Result         string     `gorm:"column:result;type:longtext" json:"result"`
	FinishedAt     *time.Time `gorm:"column:finished_at" json:"finishedAt"`
	// Deleted participates in the idempotency unique key so a soft-deleted row
	// does not prevent a later operation with the same idempotency key.
	Deleted soft_delete.DeletedAt `gorm:"softDelete:milli;column:deleted;uniqueIndex:uk_async_operation_idempotency_deleted" json:"-"`
}

func (AsyncOperation) TableName() string { return "async_operation" }
