package handler

import (
	"encoding/json"
	"strings"
	"testing"

	"github.com/aiworkspace/backend/internal/model"
)

func TestWebhookEndpointResponseNeverSerializesSecret(t *testing.T) {
	response := newWebhookEndpointResponse(model.WebhookEndpoint{
		UserOwnedModel: model.UserOwnedModel{BaseModel: model.BaseModel{ID: 7}},
		Name:           "push", Path: "push", EventType: "github.push", Secret: "top-secret",
		TargetType: "workflow", TargetID: 9, Status: 1,
	})
	body, err := json.Marshal(response)
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(body), "secret") || strings.Contains(string(body), "top-secret") {
		t.Fatalf("webhook response leaked secret: %s", body)
	}
	if !strings.Contains(string(body), `"id":7`) || !strings.Contains(string(body), `"targetId":9`) {
		t.Fatalf("webhook response lost public fields: %s", body)
	}
}

func TestWebhookEndpointListResponseNeverSerializesSecret(t *testing.T) {
	responses := newWebhookEndpointResponses([]model.WebhookEndpoint{{Name: "a", Secret: "one"}, {Name: "b", Secret: "two"}})
	body, err := json.Marshal(responses)
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(body), "secret") || strings.Contains(string(body), "one") || strings.Contains(string(body), "two") {
		t.Fatalf("webhook list response leaked secret: %s", body)
	}
}
