package model

import (
	"encoding/json"
	"time"
)

// EvalDataset 记录评测数据集元数据
type EvalDataset struct {
	BaseModel
	Name        string `gorm:"column:name;size:128;not null" json:"name"`
	DatasetType string `gorm:"column:dataset_type;size:32;not null" json:"datasetType"`
	Description string `gorm:"column:description;type:text" json:"description"`
	CreateBy    int64  `gorm:"column:create_by;not null;index:idx_eval_dataset_create_by" json:"createBy"`
}

func (EvalDataset) TableName() string { return "eval_dataset" }

// EvalCase 记录评测数据集的具体测试用例
type EvalCase struct {
	BaseModel
	DatasetID       int64  `gorm:"column:dataset_id;not null;index:idx_eval_case_dataset_id" json:"datasetId"`
	Input           string `gorm:"column:input;type:json;not null" json:"input"`
	ExpectedOutput  string `gorm:"column:expected_output;type:json" json:"expectedOutput"`
	ReferenceAnswer string `gorm:"column:reference_answer;type:text" json:"referenceAnswer"`
	Tags            string `gorm:"column:tags;type:json" json:"tags"`
}

func (EvalCase) TableName() string { return "eval_case" }

// EvalExperiment 记录评测实验元数据
type EvalExperiment struct {
	BaseModel
	DatasetID  int64  `gorm:"column:dataset_id;not null;index:idx_eval_experiment_dataset_id" json:"datasetId"`
	TargetType string `gorm:"column:target_type;size:32;not null" json:"targetType"`
	TargetID   int64  `gorm:"column:target_id;not null" json:"targetId"`
	Status     string `gorm:"column:status;size:32;not null" json:"status"`
	Config     string `gorm:"column:config;type:json" json:"config"`
	Summary    string `gorm:"column:summary;type:json" json:"summary"`
	CreateBy   int64  `gorm:"column:create_by;not null;index:idx_eval_experiment_create_by" json:"createBy"`
}

func (EvalExperiment) TableName() string { return "eval_experiment" }

// EvalResult 记录单条测试用例的评测结果
type EvalResult struct {
	ID           int64     `gorm:"primarykey" json:"id"`
	ExperimentID int64     `gorm:"column:experiment_id;not null;index:idx_eval_result_experiment_id" json:"experimentId"`
	CaseID       int64     `gorm:"column:case_id;not null;index:idx_eval_result_case_id" json:"caseId"`
	Output       string    `gorm:"column:output;type:json" json:"output"`
	Metrics      string    `gorm:"column:metrics;type:json" json:"metrics"`
	Score        *float64  `gorm:"column:score;type:decimal(8,4)" json:"score"`
	ErrorMsg     string    `gorm:"column:error_msg;type:text" json:"errorMsg"`
	LatencyMs    *int64    `gorm:"column:latency_ms" json:"latencyMs"`
	TokenUsage   string    `gorm:"column:token_usage;type:json" json:"tokenUsage"`
	CreateTime   time.Time `gorm:"autoCreateTime" json:"-"`
}

func (EvalResult) TableName() string { return "eval_result" }

// Owned implement
func (m EvalDataset) OwnerColumn() string { return "create_by" }
func (m EvalDataset) OwnerID() int64      { return m.CreateBy }

func (m EvalExperiment) OwnerColumn() string { return "create_by" }
func (m EvalExperiment) OwnerID() int64      { return m.CreateBy }

func (r EvalResult) MarshalJSON() ([]byte, error) {
	type fields EvalResult
	return json.Marshal(struct {
		fields
		CreateTime int64 `json:"createTime"`
	}{fields(r), r.CreateTime.UnixMilli()})
}
