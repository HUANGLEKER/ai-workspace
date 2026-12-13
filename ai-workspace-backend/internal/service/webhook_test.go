package service

import (
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"testing"
	"time"

	"github.com/aiworkspace/backend/internal/common"
	"github.com/aiworkspace/backend/internal/model"
	cryptopkg "github.com/aiworkspace/backend/pkg/crypto"
	"gorm.io/gorm"
)

type fakeWorkflowRunner struct {
	calls      int
	workflowID int64
	userID     int64
	input      string
	err        error
}

func (f *fakeWorkflowRunner) RunWebhook(_ context.Context, workflowID, userID int64, input, key string) (*model.WorkflowRun, error) {
	f.calls++
	f.workflowID = workflowID
	f.userID = userID
	f.input = input
	if f.err != nil {
		return nil, f.err
	}
	return &model.WorkflowRun{BaseModel: model.BaseModel{ID: 99}, Status: model.WorkflowRunStatusSucceeded, IdempotencyKey: key, Output: "{}"}, nil
}

func webhookDB(s *WebhookService) *gorm.DB {
	return s.repo.(interface{ DB() *gorm.DB }).DB()
}

func webhookSignature(secret string, timestamp int64, eventID string, body []byte) string {
	mac := hmac.New(sha256.New, []byte(secret))
	_, _ = fmt.Fprintf(mac, "v1\n%d\n%s\n", timestamp, eventID)
	mac.Write(body)
	return "sha256=" + hex.EncodeToString(mac.Sum(nil))
}

func TestWebhookTriggerVerifiesSignatureAndRunsWorkflow(t *testing.T) {
	runner := &fakeWorkflowRunner{}
	s := NewWebhookService(newTestDB(t), runner)
	_ = cryptopkg.Init("webhook-test-key")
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
	timestamp := time.Now().Unix()

	result, err := s.Trigger(context.Background(), "github-push", "github.push", "evt-1", timestamp, body, webhookSignature("secret", timestamp, "evt-1", body))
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
	_ = cryptopkg.Init("webhook-test-key")
	endpoint := model.WebhookEndpoint{Name: "Push", Path: "push", EventType: "push", Secret: "secret", TargetType: "workflow", TargetID: 1}
	if err := s.CreateEndpoint(&endpoint, userA); err != nil {
		t.Fatalf("创建 webhook endpoint 失败: %v", err)
	}

	_, err := s.Trigger(context.Background(), "push", "push", "evt-bad", time.Now().Unix(), []byte(`{"ok":true}`), "sha256=bad")

	assertBizCode(t, err, common.CodeForbidden)
	if runner.calls != 0 {
		t.Fatalf("签名失败不应触发 workflow")
	}
	var count int64
	webhookDB(s).Model(&model.WebhookEvent{}).Where("endpoint_id = ?", endpoint.ID).Count(&count)
	if count != 0 {
		t.Fatalf("签名验证前不应持久化请求体")
	}
}

func TestWebhookTriggerRejectsReplayAndExpiredTimestamp(t *testing.T) {
	runner := &fakeWorkflowRunner{}
	s := NewWebhookService(newTestDB(t), runner)
	_ = cryptopkg.Init("webhook-test-key")
	endpoint := model.WebhookEndpoint{Name: "Push", Path: "replay", EventType: "push", Secret: "secret", TargetType: "workflow", TargetID: 1}
	if err := s.CreateEndpoint(&endpoint, userA); err != nil {
		t.Fatal(err)
	}
	if endpoint.Secret == "secret" {
		t.Fatal("secret 应加密存储")
	}
	body, now := []byte(`{"ok":true}`), time.Now().Unix()
	sig := webhookSignature("secret", now, "evt-replay", body)
	if _, err := s.Trigger(context.Background(), "replay", "push", "evt-replay", now, body, sig); err != nil {
		t.Fatal(err)
	}
	_, err := s.Trigger(context.Background(), "replay", "push", "evt-replay", now, body, sig)
	assertBizCode(t, err, common.CodeConflict)
	old := time.Now().Add(-6 * time.Minute).Unix()
	if _, err := s.Trigger(context.Background(), "replay", "push", "evt-old", old, body, webhookSignature("secret", old, "evt-old", body)); err == nil {
		t.Fatal("过期时间戳应被拒绝")
	}
}

func TestWebhookEndpointRejectsInvalidTarget(t *testing.T) {
	s := NewWebhookService(newTestDB(t), &fakeWorkflowRunner{})
	err := s.CreateEndpoint(&model.WebhookEndpoint{Name: "Bad", Path: "bad", EventType: "bad", Secret: "s", TargetType: "agent", TargetID: 1}, userA)
	assertBizCode(t, err, common.CodeBadRequest)
}
