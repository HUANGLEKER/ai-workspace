package service

import (
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"testing"

	"github.com/aiworkspace/backend/internal/common"
	"github.com/aiworkspace/backend/internal/model"
	"gorm.io/gorm"
)

type fakeWorkflowRunner struct {
	calls      int
	workflowID int64
	userID     int64
	input      string
	err        error
}

func (f *fakeWorkflowRunner) Run(_ context.Context, workflowID, userID int64, input string, _ []MemoryReference) (any, error) {
	f.calls++
	f.workflowID = workflowID
	f.userID = userID
	f.input = input
	if f.err != nil {
		return nil, f.err
	}
	return map[string]any{"runId": int64(99)}, nil
}

func webhookDB(s *WebhookService) *gorm.DB {
	return s.repo.(interface{ DB() *gorm.DB }).DB()
}

func webhookSignature(secret string, body []byte) string {
	mac := hmac.New(sha256.New, []byte(secret))
	mac.Write(body)
	return "sha256=" + hex.EncodeToString(mac.Sum(nil))
}

func TestWebhookTriggerVerifiesSignatureAndRunsWorkflow(t *testing.T) {
	runner := &fakeWorkflowRunner{}
	s := NewWebhookService(newTestDB(t), runner)
	endpoint := model.WebhookEndpoint{
		Name:       "GitHub Push",
		Path:       "github-push",
		EventType:  "github.push",
		Secret:     "secret",
		TargetType: "workflow",
		TargetID:   42,
	}
	if err := s.CreateEndpoint(&endpoint, userA); err != nil {
		t.Fatalf("创建 webhook endpoint 失败: %v", err)
	}
	body := []byte(`{"ref":"main"}`)

	result, err := s.Trigger(context.Background(), "github-push", "github.push", body, webhookSignature("secret", body))
	if err != nil {
		t.Fatalf("触发 webhook 应成功: %v", err)
	}

	if runner.calls != 1 || runner.workflowID != 42 || runner.userID != userA {
		t.Fatalf("workflow 触发参数错误: %+v", runner)
	}
	if runner.input != `{"eventType":"github.push","payload":{"ref":"main"}}` {
		t.Fatalf("workflow input 应包含标准化事件，实际 %s", runner.input)
	}
	if result.Event.Status != model.WebhookEventStatusSuccess {
		t.Fatalf("事件状态应为 SUCCESS，实际 %+v", result.Event)
	}
}

func TestWebhookTriggerRejectsInvalidSignature(t *testing.T) {
	runner := &fakeWorkflowRunner{}
	s := NewWebhookService(newTestDB(t), runner)
	endpoint := model.WebhookEndpoint{Name: "Push", Path: "push", EventType: "push", Secret: "secret", TargetType: "workflow", TargetID: 1}
	if err := s.CreateEndpoint(&endpoint, userA); err != nil {
		t.Fatalf("创建 webhook endpoint 失败: %v", err)
	}

	_, err := s.Trigger(context.Background(), "push", "push", []byte(`{"ok":true}`), "sha256=bad")

	assertBizCode(t, err, common.CodeForbidden)
	if runner.calls != 0 {
		t.Fatalf("签名失败不应触发 workflow")
	}
	var event model.WebhookEvent
	if err := webhookDB(s).Where("endpoint_id = ?", endpoint.ID).First(&event).Error; err != nil {
		t.Fatalf("应记录失败事件: %v", err)
	}
	if event.Status != model.WebhookEventStatusFailed {
		t.Fatalf("失败事件状态错误: %+v", event)
	}
}

func TestWebhookEndpointRejectsInvalidTarget(t *testing.T) {
	s := NewWebhookService(newTestDB(t), &fakeWorkflowRunner{})
	err := s.CreateEndpoint(&model.WebhookEndpoint{Name: "Bad", Path: "bad", EventType: "bad", Secret: "s", TargetType: "agent", TargetID: 1}, userA)
	assertBizCode(t, err, common.CodeBadRequest)
}
