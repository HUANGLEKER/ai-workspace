package model

// Plugin 外部插件清单，对应 plugin 表。
// 用户私有资源，导入后会生成同属用户的 Tool Center 工具。
type Plugin struct {
	UserOwnedModel
	Name        string `gorm:"column:name;size:128"          json:"name"`
	Version     string `gorm:"column:version;size:32"        json:"version"`
	Description string `gorm:"column:description;size:500"   json:"description"`
	Manifest    string `gorm:"column:manifest;type:json"     json:"manifest"`
	Status      int8   `gorm:"column:status;default:1"       json:"status"`
	ToolCount   int    `gorm:"-"                             json:"toolCount"`
}

func (Plugin) TableName() string { return "plugin" }

type PluginManifest struct {
	Name        string                  `json:"name"`
	Version     string                  `json:"version"`
	Description string                  `json:"description"`
	Auth        PluginManifestAuth      `json:"auth"`
	Tools       []PluginManifestTool    `json:"tools"`
	Webhooks    []PluginManifestWebhook `json:"webhooks"`
}

type PluginManifestAuth struct {
	Type   string   `json:"type"`
	Fields []string `json:"fields"`
}

type PluginManifestTool struct {
	Name        string                `json:"name"`
	Description string                `json:"description"`
	Method      string                `json:"method"`
	URL         string                `json:"url"`
	Headers     map[string]string     `json:"headers"`
	Params      []PluginManifestParam `json:"params"`
	Body        map[string]any        `json:"body"`
}

type PluginManifestParam struct {
	Name        string `json:"name"`
	Type        string `json:"type"`
	Required    bool   `json:"required"`
	Description string `json:"description"`
}

type PluginManifestWebhook struct {
	Event string `json:"event"`
	Path  string `json:"path"`
}
