package service

import (
	"context"
	"github.com/aiworkspace/backend/internal/model"
	"testing"
)

func TestWorkflowResourcesRequireOwnedTargetsAndEnabledModels(t *testing.T) {
	db := newTestDB(t)
	r := newWorkflowResourceResolver(db)
	if _, _, err := r.resolve(context.Background(), `{"nodes":[]}`, "missing", userA, "test"); err == nil {
		t.Fatal("missing model accepted")
	}
	kb := model.KbKnowledgeBase{UserOwnedModel: model.UserOwnedModel{CreateBy: userB}}
	db.Create(&kb)
	if _, _, err := r.resolve(context.Background(), `{"nodes":[{"id":"r","type":"rag","data":{"kbId":1}}]}`, "", userA, "test"); err == nil {
		t.Fatal("foreign KB accepted")
	}
	kb.CreateBy = userA
	db.Save(&kb)
	_, resources, err := r.resolve(context.Background(), `{"nodes":[{"id":"r","type":"rag","data":{"kbId":1}}]}`, "", userA, "test")
	if err != nil {
		t.Fatal(err)
	}
	if resources["r"].(map[string]any)["active_versions"] == nil {
		t.Fatal("missing active versions")
	}
}

func TestWorkflowModelSnapshotIsCompleteAndRejectsPartialOrDisabledConfig(t *testing.T) {
	db := newTestDB(t)
	r := newWorkflowResourceResolver(db)
	m := model.ChatModel{ModelName: "owned-provider", ApiUrl: "https://provider.example/v1", ApiKey: "test-credential", Enabled: 1}
	if err := db.Create(&m).Error; err != nil {
		t.Fatal(err)
	}
	cfg, _, err := r.resolve(context.Background(), `{"nodes":[]}`, m.ModelName, userA, "run")
	if err != nil || cfg["api_key"] != "test-credential" || cfg["api_base"] != m.ApiUrl {
		t.Fatal("provider snapshot missing", err)
	}
	db.Model(&m).Update("api_key", "")
	if _, _, err = r.resolve(context.Background(), `{"nodes":[]}`, m.ModelName, userA, "run"); err == nil {
		t.Fatal("partial provider accepted")
	}
	db.Model(&m).Update("enabled", 0)
	if _, _, err = r.resolve(context.Background(), `{"nodes":[]}`, m.ModelName, userA, "run"); err == nil {
		t.Fatal("disabled model accepted")
	}
}
