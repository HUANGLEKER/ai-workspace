package model

const (
	WebhookEndpointStatusEnabled  int8 = 1
	WebhookEndpointStatusDisabled int8 = 0

	WebhookEventStatusReceived = "RECEIVED"
	WebhookEventStatusSuccess  = "SUCCESS"
	WebhookEventStatusFailed   = "FAILED"
)

type WebhookEndpoint struct {
	UserOwnedModel
	Name       string `gorm:"column:name;size:128"        json:"name"`
	Path       string `gorm:"column:path;size:128;index"  json:"path"`
	EventType  string `gorm:"column:event_type;size:128"  json:"eventType"`
	Secret     string `gorm:"column:secret;size:255"      json:"secret"`
	TargetType string `gorm:"column:target_type;size:32"  json:"targetType"`
	TargetID   int64  `gorm:"column:target_id"            json:"targetId"`
	Status     int8   `gorm:"column:status;default:1"     json:"status"`
}

func (WebhookEndpoint) TableName() string { return "webhook_endpoint" }

type WebhookEvent struct {
	BaseModel
	EndpointID int64  `gorm:"column:endpoint_id;index;not null;uniqueIndex:uk_webhook_event_id" json:"endpointId"`
	EventID    string `gorm:"column:event_id;size:128;not null;uniqueIndex:uk_webhook_event_id" json:"eventId"`
	EventType  string `gorm:"column:event_type;size:128" json:"eventType"`
	Payload    string `gorm:"column:payload;type:json" json:"payload"`
	Status     string `gorm:"column:status;size:32;not null" json:"status"`
	ErrorMsg   string `gorm:"column:error_msg;type:text" json:"errorMsg"`
	RunID      int64  `gorm:"column:run_id" json:"runId"`
}

func (WebhookEvent) TableName() string { return "webhook_event" }
