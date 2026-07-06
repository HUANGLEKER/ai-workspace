package model

// LLMCallLog 记录一次 LLM 调用的 usage、延迟、成本与链路信息。
type LLMCallLog struct {
	BaseModel
	UserID           int64   `gorm:"column:user_id;index:idx_llm_user_time"         json:"userId"`
	RequestID        string  `gorm:"column:request_id;size:128"                    json:"requestId"`
	TraceID          string  `gorm:"column:trace_id;size:128;index"                json:"traceId"`
	Module           string  `gorm:"column:module;size:64;not null"                json:"module"`
	ModelName        string  `gorm:"column:model_name;size:128;not null"           json:"modelName"`
	Provider         string  `gorm:"column:provider;size:128"                      json:"provider"`
	PromptTokens     int64   `gorm:"column:prompt_tokens;default:0"                json:"promptTokens"`
	CompletionTokens int64   `gorm:"column:completion_tokens;default:0"            json:"completionTokens"`
	TotalTokens      int64   `gorm:"column:total_tokens;default:0"                 json:"totalTokens"`
	LatencyMS        int64   `gorm:"column:latency_ms;default:0"                   json:"latencyMs"`
	Cost             float64 `gorm:"column:cost;type:decimal(12,6);default:0"      json:"cost"`
	Currency         string  `gorm:"column:currency;size:16;default:USD"           json:"currency"`
	Status           string  `gorm:"column:status;size:32;not null"                json:"status"`
	ErrorMsg         string  `gorm:"column:error_msg;type:text"                    json:"errorMsg"`
}

func (LLMCallLog) TableName() string { return "llm_call_log" }

// ModelPrice 维护模型的输入/输出 token 单价，按每 1k token 计价。
type ModelPrice struct {
	BaseModel
	Provider         string  `gorm:"column:provider;size:128;not null"                          json:"provider"`
	ModelName        string  `gorm:"column:model_name;size:128;not null"                         json:"modelName"`
	InputPricePer1K  float64 `gorm:"column:input_price_per_1k;type:decimal(12,8);not null"        json:"inputPricePer1k"`
	OutputPricePer1K float64 `gorm:"column:output_price_per_1k;type:decimal(12,8);not null"       json:"outputPricePer1k"`
	Currency         string  `gorm:"column:currency;size:16;default:USD"                          json:"currency"`
}

func (ModelPrice) TableName() string { return "model_price" }

// AuditLog 记录敏感操作审计信息，用于 Sprint 17 的治理与追踪。
type AuditLog struct {
	BaseModel
	UserID       *int64 `gorm:"column:user_id;index:idx_audit_user_time"             json:"userId"`
	Action       string `gorm:"column:action;size:128;not null"                      json:"action"`
	ResourceType string `gorm:"column:resource_type;size:64;not null;index:idx_audit_resource" json:"resourceType"`
	ResourceID   *int64 `gorm:"column:resource_id;index:idx_audit_resource"          json:"resourceId"`
	IP           string `gorm:"column:ip;size:64"                                    json:"ip"`
	UserAgent    string `gorm:"column:user_agent;size:512"                           json:"userAgent"`
	RequestID    string `gorm:"column:request_id;size:128"                           json:"requestId"`
	Detail       string `gorm:"column:detail;type:json"                              json:"detail"`
}

func (AuditLog) TableName() string { return "audit_log" }
