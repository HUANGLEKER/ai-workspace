package service

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"testing"

	"github.com/aiworkspace/backend/internal/common"
	"github.com/aiworkspace/backend/internal/model"
)

func TestMemorySearchRevalidatesDisabledAndStaleIndex(t *testing.T) {
	ai := &fakeAI{}
	db := newTestDB(t)
	svc := NewMemoryService(db, ai)
	item := &model.MemoryItem{ScopeType: "global", Content: "current"}
	if err := svc.Create(context.Background(), item, 7); err != nil {
		t.Fatal(err)
	}
	ai.sendErr = errors.New("index unavailable")
	if err := svc.Disable(context.Background(), item.ID, 7); err == nil {
		t.Fatal("expected deletion failure")
	}
	ai.sendErr = nil
	ai.postData = json.RawMessage(fmt.Sprintf(`{"memories":[{"memory_id":%d,"content":"stale","scope_type":"chat","scope_id":1}]}`, item.ID))
	refs, err := svc.Search(context.Background(), MemorySearchInput{UserID: 7, Query: "test", ScopeType: "chat", ScopeID: 1, IncludeGlobal: true})
	if err != nil || len(refs) != 0 {
		t.Fatalf("disabled memory leaked: %+v %v", refs, err)
	}
	item.Status = 1
	db.Save(item)
	refs, err = svc.Search(context.Background(), MemorySearchInput{UserID: 7, Query: "test", ScopeType: "chat", ScopeID: 1, IncludeGlobal: true})
	if err != nil || len(refs) != 1 || refs[0].Content != "current" || refs[0].ScopeType != "global" {
		t.Fatalf("stale index not replaced: %+v %v", refs, err)
	}
	refs, err = svc.Search(context.Background(), MemorySearchInput{UserID: 8, Query: "test", IncludeGlobal: true})
	if err != nil || len(refs) != 0 {
		t.Fatal("foreign memory leaked")
	}
}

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
	body, ok := ai.lastRequest(t).Body.(map[string]any)
	if !ok || body["memory_id"] != float64(item.ID) || body["user_id"] != float64(3) {
		t.Fatalf("delete payload mismatch: %#v", ai.lastRequest(t).Body)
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

func TestMemoryServiceIncrementsRevisionAcrossLifecycle(t *testing.T) {
	ai := &fakeAI{}
	svc := NewMemoryService(newTestDB(t), ai)
	item := &model.MemoryItem{MemoryType: "preference", ScopeType: "global", Content: "v1"}
	if err := svc.Create(context.Background(), item, 42); err != nil {
		t.Fatalf("create: %v", err)
	}
	if item.Revision != 1 {
		t.Fatalf("create revision = %d, want 1", item.Revision)
	}
	body := ai.lastRequest(t).Body.(map[string]any)
	if body["revision"] != float64(1) {
		t.Fatalf("build revision = %#v, want 1", body["revision"])
	}

	item.Content = "v2"
	if err := svc.Update(context.Background(), item, 42); err != nil {
		t.Fatalf("update: %v", err)
	}
	if item.Revision != 2 {
		t.Fatalf("update revision = %d, want 2", item.Revision)
	}
	body = ai.lastRequest(t).Body.(map[string]any)
	if body["revision"] != float64(2) {
		t.Fatalf("update build revision = %#v, want 2", body["revision"])
	}

	if err := svc.Disable(context.Background(), item.ID, 42); err != nil {
		t.Fatalf("disable: %v", err)
	}
	body = ai.lastRequest(t).Body.(map[string]any)
	if body["revision"] != float64(3) || body["user_id"] != float64(42) {
		t.Fatalf("disable delete payload mismatch: %#v", body)
	}

	if err := svc.Enable(context.Background(), item.ID, 42); err != nil {
		t.Fatalf("enable: %v", err)
	}
	body = ai.lastRequest(t).Body.(map[string]any)
	if body["revision"] != float64(4) {
		t.Fatalf("enable build revision = %#v, want 4", body["revision"])
	}

	if err := svc.Delete(context.Background(), item.ID, 42); err != nil {
		t.Fatalf("delete: %v", err)
	}
	body = ai.lastRequest(t).Body.(map[string]any)
	if body["revision"] != float64(5) || body["user_id"] != float64(42) {
		t.Fatalf("delete payload mismatch: %#v", body)
	}
}
