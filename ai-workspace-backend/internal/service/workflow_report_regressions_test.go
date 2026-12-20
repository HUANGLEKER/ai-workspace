package service

import (
	"context"
	"testing"

	"github.com/aiworkspace/backend/internal/model"
)

func TestWorkflowEdgeAndRetryValidation(t *testing.T) {
	// Ordinary node with multiple outgoing edges must be rejected.
	multiOut := `{"nodes":[{"id":"start","type":"start"},{"id":"a","type":"transform"},{"id":"b","type":"transform"}],"edges":[{"source":"start","target":"a"},{"source":"start","target":"b"}]}`
	if err := validateReliableWorkflowDefinition(multiOut); err == nil {
		t.Fatal("expected multi-out normal node to be rejected")
	}

	// Condition missing false/default must be rejected.
	incompleteCond := `{"nodes":[{"id":"c","type":"condition"},{"id":"a","type":"transform"}],"edges":[{"source":"c","target":"a","branch":"true"}]}`
	if err := validateReliableWorkflowDefinition(incompleteCond); err == nil {
		t.Fatal("expected incomplete condition to be rejected")
	}

	// Complete condition with branch/sourceHandle must succeed.
	validCond := `{"nodes":[{"id":"c","type":"condition"},{"id":"a","type":"transform"},{"id":"b","type":"transform"}],"edges":[{"source":"c","target":"a","branch":"true"},{"source":"c","target":"b","branch":"false"}]}`
	if err := validateReliableWorkflowDefinition(validCond); err != nil {
		t.Fatalf("expected valid condition graph, got %v", err)
	}

	// Non-idempotent write with maxRetries > 0 must be rejected.
	unsafeRetry := `{"nodes":[{"id":"w","type":"http","data":{"method":"POST","url":"https://example.com","maxRetries":2}}],"edges":[]}`
	if err := validateReliableWorkflowDefinition(unsafeRetry); err == nil {
		t.Fatal("expected non-idempotent POST with maxRetries>0 to be rejected")
	}
}

func TestWorkflowNodeModelResolutionAndCollectModels(t *testing.T) {
	db := newTestDB(t)
	if err := db.AutoMigrate(&model.ChatModel{}, &model.KbKnowledgeBase{}, &model.Agent{}, &model.Workflow{}); err != nil {
		t.Fatal(err)
	}
	if err := db.Create(&model.ChatModel{
		ModelName: "chosen",
		Provider:  "custom",
		ApiUrl:    "https://example.com/v1",
		ApiKey:    "secret-key",
		Enabled:   1,
	}).Error; err != nil {
		t.Fatal(err)
	}
	svc := NewWorkflowService(db, nil)
	wf := &model.Workflow{
		Model:      "",
		Definition: `{"nodes":[{"id":"llm-1","type":"llm","data":{"model":"chosen","prompt":"hi"}}],"edges":[]}`,
	}
	models := svc.CollectModels(wf)
	if len(models) != 2 || models[0] != "default" || models[1] != "chosen" {
		t.Fatalf("unexpected collected models: %v", models)
	}
	_, resources, err := svc.resources.resolve(context.Background(), wf.Definition, wf.Model, 1, "s1")
	if err != nil {
		t.Fatalf("resolve failed: %v", err)
	}
	entry, ok := resources["llm-1"].(map[string]any)
	if !ok || entry["model"] != "chosen" {
		t.Fatalf("expected resolved llm-1 snapshot for chosen, got %+v", resources)
	}
}

func TestWorkflowBranchRequiresOutgoingEdge(t *testing.T) {
	for _, kind := range []string{"condition", "switch"} {
		graph := map[string]any{"nodes": []any{map[string]any{"id": "n", "type": kind}}}
		if validateReliableWorkflowDefinitionValue(graph) == nil || validateWorkflowEdgesValue(graph) == nil {
			t.Errorf("%s without edges must be rejected", kind)
		}
	}
}
