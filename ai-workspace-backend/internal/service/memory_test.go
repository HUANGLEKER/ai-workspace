package service

import (
	"context"
	"encoding/json"
	"testing"

	"github.com/aiworkspace/backend/internal/common"
	"github.com/aiworkspace/backend/internal/model"
)

func TestMemoryServiceCreatesItemAndBuildsEmbedding(t *testing.T) {
	ai := &fakeAI{}
	svc := NewMemoryService(newTestDB(t), ai)

	item := &model.MemoryItem{
		MemoryType: "preference",
		ScopeType:  "global",
		Title:      "代码偏好",
		Content:    "技术问题优先使用 Python 给出代码。",
		SourceType: "manual",
		Confidence: 0.95,
	}
	if err := svc.Create(context.Background(), item, 7); err != nil {
		t.Fatalf("create memory: %v", err)
	}
	if item.ID == 0 || item.UserID != 7 || item.Status != model.MemoryStatusEnabled {
		t.Fatalf("created item not normalized: %+v", item)
	}
	if len(ai.calls) != 1 || ai.calls[0] != "/memory/build" {
		t.Fatalf("build call mismatch: %#v", ai.calls)
	}

	task, err := svc.LatestEmbeddingTask(item.ID)
	if err != nil {
		t.Fatalf("latest task: %v", err)
	}
	if task.TaskStatus != model.MemoryTaskSuccess {
		t.Fatalf("task status = %s, want SUCCESS", task.TaskStatus)
	}
}

func TestMemoryServiceDisablesOwnedItemAndDeletesEmbedding(t *testing.T) {
	ai := &fakeAI{}
	svc := NewMemoryService(newTestDB(t), ai)
	item := &model.MemoryItem{MemoryType: "project", ScopeType: "project", Content: "AI Workspace v2 优先做 Memory。"}
	if err := svc.Create(context.Background(), item, 3); err != nil {
		t.Fatalf("create: %v", err)
	}
	ai.calls = nil

	if err := svc.Disable(context.Background(), item.ID, 3); err != nil {
		t.Fatalf("disable: %v", err)
	}
	got, err := svc.GetOwned(item.ID, 3)
	if err != nil {
		t.Fatalf("get: %v", err)
	}
	if got.Status != model.MemoryStatusDisabled {
		t.Fatalf("status = %d, want disabled", got.Status)
	}
	if len(ai.calls) != 1 || ai.calls[0] != "/memory/delete" {
		t.Fatalf("delete call mismatch: %#v", ai.calls)
	}
}

func TestMemoryServiceRejectsCrossUserAccess(t *testing.T) {
	svc := NewMemoryService(newTestDB(t), &fakeAI{})
	item := &model.MemoryItem{MemoryType: "profile", ScopeType: "global", Content: "用户是软件工程师。"}
	if err := svc.Create(context.Background(), item, 1); err != nil {
		t.Fatalf("create: %v", err)
	}

	_, err := svc.GetOwned(item.ID, 2)
	assertBizCode(t, err, common.CodeForbidden)
}

func TestMemoryServiceExtractStoresMemoriesAndBuildsEmbeddings(t *testing.T) {
	payload := json.RawMessage(`{"memories":[{"type":"preference","title":"语言偏好","content":"用户偏好中文回答。","confidence":0.91}]}`)
	ai := &fakeAI{postData: payload}
	svc := NewMemoryService(newTestDB(t), ai)

	items, err := svc.Extract(context.Background(), ExtractMemoryInput{
		UserID:     9,
		ScopeType:  "chat",
		ScopeID:    100,
		SourceType: "chat_session",
		SourceID:   100,
		Messages:   []MemoryMessage{{Role: "user", Content: "以后请用中文回答"}},
	})
	if err != nil {
		t.Fatalf("extract: %v", err)
	}
	if len(items) != 1 {
		t.Fatalf("items len = %d, want 1", len(items))
	}
	if items[0].UserID != 9 || items[0].MemoryType != "preference" || items[0].ScopeType != "chat" {
		t.Fatalf("stored item mismatch: %+v", items[0])
	}
	if len(ai.calls) != 2 || ai.calls[0] != "/memory/extract" || ai.calls[1] != "/memory/build" {
		t.Fatalf("calls mismatch: %#v", ai.calls)
	}
}
