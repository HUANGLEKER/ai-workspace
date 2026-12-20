package model

import "time"

// KbKnowledgeBase 知识库，对应 kb_knowledge_base 表。
// 用户私有资源，按 CreateBy 隔离，作为文档的逻辑容器。
type KbKnowledgeBase struct {
	UserOwnedModel
	KbName      string `gorm:"column:kb_name;size:100"        json:"kbName"`
	Description string `gorm:"column:description;size:500"    json:"description"`
	Status      string `gorm:"column:status;size:20;not null;default:ACTIVE" json:"status"`
}

func (KbKnowledgeBase) TableName() string { return "kb_knowledge_base" }

// KbDocument 知识库文档元数据，对应 kb_document 表。
// 文件实体存储于 MinIO，路径格式：kb/{kbId}/{uuid}.{ext}；
// 向量数据存储于 ChromaDB，通过 FastAPI /embedding 端点管理。
type KbDocument struct {
	BaseModel
	KbID     int64  `gorm:"column:kb_id;index"           json:"kbId"`
	FileName string `gorm:"column:file_name;size:255"    json:"fileName"`
	// MinIO 对象路径，格式：kb/{kbId}/{uuid}.{ext}
	FilePath       string `gorm:"column:file_path;size:500"    json:"filePath"`
	FileSize       int64  `gorm:"column:file_size"             json:"fileSize"`
	FileType       string `gorm:"column:file_type;size:50"     json:"fileType"`
	DesiredVersion int64  `gorm:"column:desired_version;not null;default:1" json:"desiredVersion"`
	IndexedVersion int64  `gorm:"column:indexed_version;not null;default:0" json:"indexedVersion"`
	ActiveVersion  int64  `gorm:"column:active_version;not null;default:0" json:"activeVersion"`
	// 嵌入状态机：PENDING → PROCESSING → DONE / FAILED / DELETING
	Status string `gorm:"column:status;size:20;default:PENDING" json:"status"`
}

func (KbDocument) TableName() string { return "kb_document" }

// KbChunkTask 异步嵌入任务审计记录，对应 kb_chunk_task 表。
// 每次触发文档嵌入（含重建）都写入一条记录，失败时保存错误信息用于排查。
type KbChunkTask struct {
	BaseModel
	DocumentID int64 `gorm:"column:document_id;index"      json:"documentId"`
	// 任务状态：PENDING / RUNNING / SUCCESS / FAILED
	TaskStatus string `gorm:"column:task_status;size:20"    json:"taskStatus"`
	ErrorMsg   string `gorm:"column:error_msg;type:text"    json:"errorMsg"`
}

func (KbChunkTask) TableName() string { return "kb_chunk_task" }

const (
	KBTaskTypeDelete           = "KB_DELETE"
	KBTaskTypeBuild            = "KB_BUILD"
	KBOperationDocumentBuild   = "KB_DOCUMENT_BUILD"
	KBOperationDocumentDelete  = "KB_DOCUMENT_DELETE"
	KBOperationDocumentIndexGC = "KB_DOCUMENT_INDEX_GC"
	KBOperationObjectCleanup   = "KB_OBJECT_CLEANUP"
	KBStatusActive             = "ACTIVE"
	KBStatusDeleting           = "DELETING"
)

type KbLifecycleTask struct {
	BaseModel
	KbID           int64      `gorm:"column:kb_id;index;not null" json:"kbId"`
	DocumentID     int64      `gorm:"column:document_id;index" json:"documentId"`
	TaskType       string     `gorm:"column:task_type;size:32;not null" json:"taskType"`
	IdempotencyKey string     `gorm:"column:idempotency_key;size:128;not null;uniqueIndex:uk_kb_lifecycle_task" json:"idempotencyKey"`
	Status         string     `gorm:"column:status;size:20;not null" json:"status"`
	Attempts       int        `gorm:"column:attempts;not null;default:0" json:"attempts"`
	ErrorMsg       string     `gorm:"column:error_msg;type:text" json:"errorMsg"`
	LeaseOwner     string     `gorm:"column:lease_owner;size:128" json:"-"`
	LeaseUntil     *time.Time `gorm:"column:lease_until" json:"-"`
}

func (KbLifecycleTask) TableName() string { return "kb_lifecycle_task" }

// KbChunkMetadata 保存每个 RAG chunk 的精确引用信息，由 FastAPI 索引完成后回传。
type KbChunkMetadata struct {
	BaseModel
	KbID         int64  `gorm:"column:kb_id;index"                 json:"kbId"`
	DocumentID   int64  `gorm:"column:document_id;index"           json:"documentId"`
	ChunkID      string `gorm:"column:chunk_id;size:100;index"     json:"chunkId"`
	ChunkIndex   int    `gorm:"column:chunk_index"                 json:"chunkIndex"`
	FileName     string `gorm:"column:file_name;size:255"          json:"fileName"`
	PageNo       *int   `gorm:"column:page_no"                     json:"pageNo"`
	SheetName    string `gorm:"column:sheet_name;size:255"         json:"sheetName"`
	SectionTitle string `gorm:"column:section_title;size:255"      json:"sectionTitle"`
	StartOffset  *int   `gorm:"column:start_offset"                json:"startOffset"`
	EndOffset    *int   `gorm:"column:end_offset"                  json:"endOffset"`
	TokenCount   int    `gorm:"column:token_count"                 json:"tokenCount"`
	Quote        string `gorm:"column:quote;type:text"             json:"quote"`
	SourceKind   string `gorm:"column:source_kind;size:50"         json:"sourceKind"`
	Metadata     string `gorm:"column:metadata;type:json"          json:"metadata"`
}

func (KbChunkMetadata) TableName() string { return "kb_chunk_metadata" }

// KbEntity 保存索引期抽取的轻量实体，用于 Graph RAG 的后续扩展与审计。
type KbEntity struct {
	BaseModel
	KbID       int64  `gorm:"column:kb_id;index"             json:"kbId"`
	DocumentID int64  `gorm:"column:document_id;index"       json:"documentId"`
	ChunkID    string `gorm:"column:chunk_id;size:100;index" json:"chunkId"`
	Name       string `gorm:"column:name;size:255;index"     json:"name"`
	EntityType string `gorm:"column:entity_type;size:50"     json:"entityType"`
	Metadata   string `gorm:"column:metadata;type:json"      json:"metadata"`
}

func (KbEntity) TableName() string { return "kb_entity" }

// KbRelation 保存索引期抽取的轻量实体关系。
type KbRelation struct {
	BaseModel
	KbID         int64  `gorm:"column:kb_id;index"             json:"kbId"`
	DocumentID   int64  `gorm:"column:document_id;index"       json:"documentId"`
	ChunkID      string `gorm:"column:chunk_id;size:100;index" json:"chunkId"`
	Source       string `gorm:"column:source;size:255;index"   json:"source"`
	Target       string `gorm:"column:target;size:255;index"   json:"target"`
	RelationType string `gorm:"column:relation_type;size:50"   json:"relationType"`
	Metadata     string `gorm:"column:metadata;type:json"      json:"metadata"`
}

func (KbRelation) TableName() string { return "kb_relation" }

// 文档状态常量
const (
	DocStatusPending    = "PENDING"
	DocStatusProcessing = "PROCESSING"
	DocStatusDone       = "DONE"
	DocStatusFailed     = "FAILED"
	DocStatusDeleting   = "DELETING"
)

// 任务状态常量
const (
	TaskStatusPending = "PENDING"
	TaskStatusRunning = "RUNNING"
	TaskStatusSuccess = "SUCCESS"
	TaskStatusFailed  = "FAILED"
)
