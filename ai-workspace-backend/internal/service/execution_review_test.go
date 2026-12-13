package service

import (
	"context"
	"encoding/json"
	"fmt"
	"sync"
	"testing"
	"time"

	"github.com/aiworkspace/backend/internal/common"
	"github.com/aiworkspace/backend/internal/model"
	cryptopkg "github.com/aiworkspace/backend/pkg/crypto"
	"github.com/aiworkspace/backend/pkg/fastapi"
)

func newDeliveryFixture(t *testing.T, definition string, ai *fakeAI) (*WebhookService, *model.Workflow) {
	t.Helper()
	db := newTestDB(t)
	if err := cryptopkg.Init("webhook-test-key"); err != nil {
		t.Fatal(err)
	}
	wf := &model.Workflow{UserOwnedModel: model.UserOwnedModel{CreateBy: userA}, Name: "delivery", Definition: definition, Enabled: 1}
	if err := db.Create(wf).Error; err != nil {
		t.Fatal(err)
	}
	hooks := NewWebhookService(db, NewWorkflowService(db, ai))
	for _, path := range []string{"first", "second"} {
		if err := hooks.CreateEndpoint(&model.WebhookEndpoint{Name: path, Path: path, Secret: "secret", TargetType: "workflow", TargetID: wf.ID}, userA); err != nil {
			t.Fatal(err)
		}
	}
	return hooks, wf
}

func triggerDelivery(s *WebhookService, path, eventID string) (*WebhookTriggerResult, error) {
	now, body := time.Now().Unix(), []byte(`{"ok":true}`)
	return s.Trigger(context.Background(), path, "push", eventID, now, body, webhookSignature("secret", now, eventID, body))
}

func TestWebhookDeliveryKeysAndFinalStatus(t *testing.T) {
	ai := &fakeAI{postData: json.RawMessage(`{"status":"completed","outputs":{"vars":{}}}`)}
	hooks, wf := newDeliveryFixture(t, `{"nodes":[{"id":"t","type":"transform"}]}`, ai)
	keys := map[string]bool{}
	for _, input := range [][2]string{{"first", "event-1"}, {"first", "event-2"}, {"second", "event-1"}} {
		result, err := triggerDelivery(hooks, input[0], input[1])
		if err != nil {
			t.Fatal(err)
		}
		var run model.WorkflowRun
		if err := webhookDB(hooks).First(&run, result.Event.RunID).Error; err != nil {
			t.Fatal(err)
		}
		if result.Event.Status != model.WebhookEventStatusSuccess || run.WorkflowID != wf.ID || run.IdempotencyKey == "" || keys[run.IdempotencyKey] {
			t.Errorf("unexpected result: %+v run=%+v", result, run)
		}
		keys[run.IdempotencyKey] = true
	}
	_, err := triggerDelivery(hooks, "first", "event-1")
	assertBizCode(t, err, common.CodeConflict)
	if len(ai.calls) != 3 {
		t.Fatalf("unexpected runtime calls: %v", ai.calls)
	}
	ai.postData = json.RawMessage(`{"status":"failed","outputs":{"error":"failed step"}}`)
	result, err := triggerDelivery(hooks, "first", "event-failed")
	if err != nil {
		t.Fatal(err)
	}
	if result.Event.Status != model.WebhookEventStatusFailed || result.Event.ErrorMsg == "" || result.Event.RunID == 0 {
		t.Fatalf("failed workflow reported as success: %+v", result)
	}
	var stored model.WebhookEvent
	if err := webhookDB(hooks).First(&stored, result.Event.ID).Error; err != nil || stored.Status != model.WebhookEventStatusFailed || stored.RunID != result.Event.RunID {
		t.Fatalf("stored=%+v err=%v", stored, err)
	}
}

func TestLegacyApprovalRejectedBeforeDispatch(t *testing.T) {
	for _, definition := range []string{
		`{"nodes":[{"id":"a","type":"approval"}]}`,
		`{"nodes":[{"id":"p","type":"parallel","data":{"branches":[{"node":{"type":"retry","data":{"node":{"data":{"kind":"approval"}}}}}]}}]}`,
	} {
		ai := &fakeAI{postData: json.RawMessage(`{"status":"completed","outputs":{"vars":{}}}`)}
		hooks, wf := newDeliveryFixture(t, definition, ai)
		_, err := triggerDelivery(hooks, "first", "blocked")
		assertBizCode(t, err, common.CodeBadRequest)
		eval := NewEvalService(webhookDB(hooks), ai).(*evalService)
		_, err = eval.targetConfig(context.Background(), &model.EvalExperiment{TargetType: "workflow", TargetID: wf.ID}, userA)
		assertBizCode(t, err, common.CodeBadRequest)
		if len(ai.calls) != 0 {
			t.Fatalf("dispatched unsupported approval: %v", ai.calls)
		}
	}
}

// Model an already-executed write followed by a 502. The ordinary caller
// would dispatch twice, the execution caller must only dispatch once.
type ambiguousExecution struct {
	mu     sync.Mutex
	writes map[string]int
}

func (a *ambiguousExecution) PostForDataOnce(_ context.Context, path string, _ any) (json.RawMessage, error) {
	a.mu.Lock()
	defer a.mu.Unlock()
	a.writes[path]++
	return nil, &fastapi.Error{Path: path, StatusCode: 502}
}

func (a *ambiguousExecution) PostForData(ctx context.Context, path string, body any) (json.RawMessage, error) {
	_, _ = a.PostForDataOnce(ctx, path, body)
	return a.PostForDataOnce(ctx, path, body)
}

func TestExecutionDoesNotReplayOnAmbiguousGatewayFailure(t *testing.T) {
	ctx := context.Background()
	ai := &ambiguousExecution{writes: map[string]int{}}
	hooks, wf := newDeliveryFixture(t, `{"nodes":[{"id":"t","type":"transform"}]}`, &fakeAI{})
	db := webhookDB(hooks)
	hooks.workflow = NewWorkflowService(db, ai)
	if _, err := triggerDelivery(hooks, "first", "evt-1"); err == nil {
		t.Fatal("expected delivery error")
	}
	a := model.Agent{UserOwnedModel: model.UserOwnedModel{CreateBy: userA}, Name: "agent", Enabled: 1}
	if err := db.Create(&a).Error; err != nil {
		t.Fatal(err)
	}
	if _, err := NewAgentService(db, ai).Run(ctx, a.ID, userA, "input", "s", false, nil); err == nil {
		t.Fatal("expected agent error")
	}
	teams := NewAgentTeamService(db, ai)
	team := model.AgentTeam{Name: "team", Config: fmt.Sprintf(`{"agents":[%d]}`, a.ID)}
	if err := teams.CreateTeam(&team, userA); err != nil {
		t.Fatal(err)
	}
	if _, err := teams.RunTeam(ctx, team.ID, userA, "input"); err == nil {
		t.Fatal("expected team error")
	}
	eval := NewEvalService(db, ai)
	dataset := model.EvalDataset{Name: "workflow", DatasetType: "workflow"}
	if err := eval.CreateDataset(&dataset, userA); err != nil {
		t.Fatal(err)
	}
	if err := eval.CreateCase(&model.EvalCase{DatasetID: dataset.ID, Input: "{}"}, userA); err != nil {
		t.Fatal(err)
	}
	exp, err := eval.RunExperiment(ctx, &model.EvalExperiment{DatasetID: dataset.ID, TargetType: "workflow", TargetID: wf.ID}, userA)
	if err != nil {
		t.Fatal(err)
	}
	waitForEvalStatus(t, eval, exp.ID, userA, "FAILED")
	ai.mu.Lock()
	defer ai.mu.Unlock()
	for _, path := range []string{"/workflow/run", "/agent/run", "/agent/team/run", "/eval/run"} {
		if ai.writes[path] != 1 {
			t.Errorf("%s executed %d times", path, ai.writes[path])
		}
	}
	var run model.WorkflowRun
	if err := db.First(&run).Error; err != nil || run.Status != model.WorkflowRunStatusUnknown {
		t.Fatalf("status=%s err=%v", run.Status, err)
	}
}
