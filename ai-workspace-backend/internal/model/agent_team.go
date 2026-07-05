package model

const (
	AgentTemplateVisibilitySystem  = "system"
	AgentTemplateVisibilityPublic  = "public"
	AgentTemplateVisibilityPrivate = "private"

	AgentRunStatusRunning = "RUNNING"
	AgentRunStatusSuccess = "SUCCESS"
	AgentRunStatusFailed  = "FAILED"
)

// AgentTemplate 是 Agent Marketplace 中可导入的角色模板。
type AgentTemplate struct {
	BaseModel
	Name         string `gorm:"column:name;size:128;not null" json:"name"`
	Description  string `gorm:"column:description;type:text" json:"description"`
	Role         string `gorm:"column:role;size:64;not null" json:"role"`
	SystemPrompt string `gorm:"column:system_prompt;type:text;not null" json:"systemPrompt"`
	DefaultTools string `gorm:"column:default_tools;type:json" json:"defaultTools"`
	Visibility   string `gorm:"column:visibility;size:32;default:system" json:"visibility"`
	CreateBy     int64  `gorm:"column:create_by" json:"createBy"`
}

func (AgentTemplate) TableName() string { return "agent_template" }

// AgentTeam 是用户私有的多 Agent 编排配置。
type AgentTeam struct {
	UserOwnedModel
	Name        string `gorm:"column:name;size:128;not null" json:"name"`
	Description string `gorm:"column:description;type:text" json:"description"`
	RoutingMode string `gorm:"column:routing_mode;size:32;not null" json:"routingMode"`
	Config      string `gorm:"column:config;type:json;not null" json:"config"`
}

func (AgentTeam) TableName() string { return "agent_team" }

// AgentRun 记录一次 Agent Team 执行，用于按用户隔离 step 查询。
type AgentRun struct {
	BaseModel
	TeamID int64  `gorm:"column:team_id;index;not null" json:"teamId"`
	UserID int64  `gorm:"column:user_id;index;not null" json:"userId"`
	Input  string `gorm:"column:input;type:json" json:"input"`
	Output string `gorm:"column:output;type:json" json:"output"`
	Status string `gorm:"column:status;size:32;not null" json:"status"`
}

func (AgentRun) TableName() string { return "agent_run" }

// AgentRunStep 是 Sprint 12 的多 Agent 执行轨迹。
type AgentRunStep struct {
	BaseModel
	RunID      int64  `gorm:"column:run_id;index;not null" json:"runId"`
	AgentID    *int64 `gorm:"column:agent_id" json:"agentId"`
	StepNo     int    `gorm:"column:step_no;not null" json:"stepNo"`
	StepType   string `gorm:"column:step_type;size:32" json:"stepType"`
	Input      string `gorm:"column:input;type:json" json:"input"`
	Output     string `gorm:"column:output;type:json" json:"output"`
	Status     string `gorm:"column:status;size:32" json:"status"`
	LatencyMS  int64  `gorm:"column:latency_ms" json:"latencyMs"`
	TokenUsage string `gorm:"column:token_usage;type:json" json:"tokenUsage"`
	ErrorMsg   string `gorm:"column:error_msg;type:text" json:"errorMsg"`
}

func (AgentRunStep) TableName() string { return "agent_run_step" }
