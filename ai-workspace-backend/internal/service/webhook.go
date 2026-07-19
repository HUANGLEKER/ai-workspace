package service

import (
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"strings"
	"time"

	"gorm.io/gorm"

	"github.com/aiworkspace/backend/internal/common"
	"github.com/aiworkspace/backend/internal/model"
	"github.com/aiworkspace/backend/internal/repository"
	cryptopkg "github.com/aiworkspace/backend/pkg/crypto"
)

var WebhookSvc *WebhookService

type WorkflowRunner interface {
	Run(ctx context.Context, workflowID, userID int64, input string, memoryContext []MemoryReference) (any, error)
}

type WebhookService struct {
	repo     repository.WebhookRepository
	workflow WorkflowRunner
}

type WebhookTriggerResult struct {
	Event  model.WebhookEvent `json:"event"`
	Result any                `json:"result"`
}

func NewWebhookService(db *gorm.DB, workflow WorkflowRunner) *WebhookService {
	return &WebhookService{repo: repository.NewWebhookRepository(db), workflow: workflow}
}

func (s *WebhookService) ListEndpoints(userID int64) ([]model.WebhookEndpoint, error) {
	return s.repo.ListEndpoints(userID)
}

func (s *WebhookService) GetEndpointOwned(id, userID int64) (*model.WebhookEndpoint, error) {
	return s.repo.FindEndpointOwned(id, userID)
}

func (s *WebhookService) CreateEndpoint(endpoint *model.WebhookEndpoint, userID int64) error {
	if strings.TrimSpace(endpoint.Name) == "" {
		return common.NewBizError(common.CodeBadRequest, "Webhook 名称不能为空")
	}
	if strings.TrimSpace(endpoint.Path) == "" {
		return common.NewBizError(common.CodeBadRequest, "Webhook Path 不能为空")
	}
	if strings.TrimSpace(endpoint.Secret) == "" {
		return common.NewBizError(common.CodeBadRequest, "Webhook Secret 不能为空")
	}
	if endpoint.TargetType != "workflow" || endpoint.TargetID <= 0 {
		return common.NewBizError(common.CodeBadRequest, "Webhook 仅支持触发 workflow")
	}
	endpoint.ID = 0
	endpoint.CreateBy = userID
	endpoint.Secret = cryptopkg.EncryptIfNeeded(endpoint.Secret)
	if endpoint.Status == 0 {
		endpoint.Status = model.WebhookEndpointStatusEnabled
	}
	return s.repo.CreateEndpoint(endpoint)
}

func (s *WebhookService) DeleteEndpoint(id, userID int64) error {
	if _, err := s.GetEndpointOwned(id, userID); err != nil {
		return err
	}
	return s.repo.DeleteEndpoint(id)
}

func (s *WebhookService) PageEvents(userID int64, page common.PageQuery) (*common.PageResult[model.WebhookEvent], error) {
	return s.repo.PageEvents(userID, page)
}

func (s *WebhookService) Trigger(ctx context.Context, path, eventType, eventID string, timestamp int64, body []byte, signature string) (*WebhookTriggerResult, error) {
	endpoint, err := s.repo.FindEndpointByPath(path)
	if err != nil {
		return nil, err
	}
	if strings.TrimSpace(eventID) == "" || timestamp <= 0 || time.Since(time.Unix(timestamp, 0)) > 5*time.Minute || time.Until(time.Unix(timestamp, 0)) > 5*time.Minute {
		return nil, common.NewBizError(common.CodeBadRequest, "Webhook 时间戳或事件 ID 无效")
	}
	if !VerifyWebhookSignature(cryptopkg.Decrypt(endpoint.Secret), timestamp, eventID, body, signature) {
		return nil, common.ErrForbidden()
	}
	event := &model.WebhookEvent{
		EndpointID: endpoint.ID,
		EventID:    eventID,
		EventType:  eventType,
		Payload:    string(body),
		Status:     model.WebhookEventStatusReceived,
	}
	if err := s.repo.CreateEvent(event); err != nil {
		if strings.Contains(strings.ToLower(err.Error()), "duplicate") || strings.Contains(strings.ToLower(err.Error()), "unique constraint") {
			return nil, common.NewBizError(common.CodeConflict, "Webhook 事件已处理")
		}
		return nil, err
	}
	normalized := normalizeWebhookInput(eventType, body)
	result, err := s.workflow.Run(ctx, endpoint.TargetID, endpoint.CreateBy, normalized, nil)
	if err != nil {
		event.Status = model.WebhookEventStatusFailed
		event.ErrorMsg = err.Error()
		_ = s.repo.SaveEvent(event)
		return nil, err
	}
	event.Status = model.WebhookEventStatusSuccess
	if resultMap, ok := result.(map[string]any); ok {
		event.RunID = workflowInt64FromAny(resultMap["runId"])
	}
	if err := s.repo.SaveEvent(event); err != nil {
		return nil, err
	}
	return &WebhookTriggerResult{Event: *event, Result: result}, nil
}

func VerifyWebhookSignature(secret string, timestamp int64, eventID string, body []byte, signature string) bool {
	signature = strings.TrimSpace(signature)
	if !strings.HasPrefix(signature, "sha256=") {
		return false
	}
	mac := hmac.New(sha256.New, []byte(secret))
	_, _ = fmt.Fprintf(mac, "v1\n%d\n%s\n", timestamp, eventID)
	_, _ = mac.Write(body)
	expected := "sha256=" + hex.EncodeToString(mac.Sum(nil))
	return hmac.Equal([]byte(expected), []byte(signature))
}

func normalizeWebhookInput(eventType string, body []byte) string {
	var payload any
	if err := json.Unmarshal(body, &payload); err != nil {
		payload = string(body)
	}
	data, _ := json.Marshal(map[string]any{"eventType": eventType, "payload": payload})
	return string(data)
}
