package model

const (
	MemoryStatusEnabled  int8 = 1
	MemoryStatusDisabled int8 = 0

	MemoryTaskPending = "PENDING"
	MemoryTaskRunning = "RUNNING"
	MemoryTaskSuccess = "SUCCESS"
	MemoryTaskFailed  = "FAILED"
)

// MemoryItem 是 Sprint 11 Memory Center 的用户私有记忆元数据。
// 语义向量由 FastAPI 写入 ChromaDB，本表只保存可审计、可管理的业务记录。
type MemoryItem struct {
	BaseModel
	UserID     int64   `gorm:"column:user_id;not null;index:idx_user_type" json:"userId"`
	MemoryType string  `gorm:"column:memory_type;size:32;not null;index:idx_user_type" json:"memoryType"`
	ScopeType  string  `gorm:"column:scope_type;size:32;not null;index:idx_scope" json:"scopeType"`
	ScopeID    int64   `gorm:"column:scope_id;index:idx_scope" json:"scopeId"`
	Title      string  `gorm:"column:title;size:255" json:"title"`
	Content    string  `gorm:"column:content;type:text;not null" json:"content"`
	SourceType string  `gorm:"column:source_type;size:32" json:"sourceType"`
	SourceID   int64   `gorm:"column:source_id" json:"sourceId"`
	Confidence float64 `gorm:"column:confidence;type:decimal(5,4);default:1.0000" json:"confidence"`
	Status     int8    `gorm:"column:status;default:1" json:"status"`
	Revision   int64   `gorm:"column:revision;not null;default:1" json:"revision"`
}

func (MemoryItem) TableName() string { return "memory_item" }

// MemoryEmbeddingTask 记录 Go 侧触发 FastAPI /memory/build 的状态。
type MemoryEmbeddingTask struct {
	BaseModel
	MemoryID   int64  `gorm:"column:memory_id;not null;index" json:"memoryId"`
	Revision   int64  `gorm:"column:revision;not null;default:0" json:"revision"`
	TaskStatus string `gorm:"column:task_status;size:32;not null" json:"taskStatus"`
	ErrorMsg   string `gorm:"column:error_msg;type:text" json:"errorMsg"`
}

func (MemoryEmbeddingTask) TableName() string { return "memory_embedding_task" }
