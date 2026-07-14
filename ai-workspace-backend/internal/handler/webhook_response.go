package handler

import (
	"time"

	"github.com/aiworkspace/backend/internal/model"
)

type webhookEndpointResponse struct {
	ID         int64     `json:"id"`
	Name       string    `json:"name"`
	Path       string    `json:"path"`
	EventType  string    `json:"eventType"`
	TargetType string    `json:"targetType"`
	TargetID   int64     `json:"targetId"`
	Status     int8      `json:"status"`
	CreateBy   int64     `json:"createBy"`
	CreateTime time.Time `json:"createTime"`
	UpdateTime time.Time `json:"updateTime"`
}

func newWebhookEndpointResponse(endpoint model.WebhookEndpoint) webhookEndpointResponse {
	return webhookEndpointResponse{
		ID: endpoint.ID, Name: endpoint.Name, Path: endpoint.Path, EventType: endpoint.EventType,
		TargetType: endpoint.TargetType, TargetID: endpoint.TargetID, Status: endpoint.Status,
		CreateBy: endpoint.CreateBy, CreateTime: endpoint.CreatedAt, UpdateTime: endpoint.UpdatedAt,
	}
}

func newWebhookEndpointResponses(endpoints []model.WebhookEndpoint) []webhookEndpointResponse {
	responses := make([]webhookEndpointResponse, len(endpoints))
	for index := range endpoints {
		responses[index] = newWebhookEndpointResponse(endpoints[index])
	}
	return responses
}
