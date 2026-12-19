package service

import (
	"context"
	"encoding/json"
	"github.com/aiworkspace/backend/internal/model"
	"testing"
	"time"
)

func TestReviewCases(t *testing.T) {
	s := NewEvalService(newTestDB(t), &fakeAI{})
	d := &model.EvalDataset{Name: "cases"}
	if err := s.CreateDataset(d, 7); err != nil {
		t.Fatal(err)
	}
	for _, bad := range []string{"", "null", "{bad"} {
		if s.CreateCase(&model.EvalCase{DatasetID: d.ID, Input: bad}, 7) == nil {
			t.Fatalf("accepted %q", bad)
		}
	}
	c := &model.EvalCase{DatasetID: d.ID, Input: "hello"}
	if err := s.CreateCase(c, 7); err != nil || c.Input != `"hello"` || c.Tags != "null" || c.ExpectedOutput != "null" {
		t.Fatal(c, err)
	}
	r := model.EvalResult{CreateTime: time.UnixMilli(123)}
	b, _ := json.Marshal(r)
	var out struct{ CreateTime int64 }
	if json.Unmarshal(b, &out) != nil || out.CreateTime != 123 {
		t.Fatal(string(b))
	}
}
func TestReviewNumbers(t *testing.T) {
	a, _, err := canonicalWorkflowDefinition(`{"b":[1e-7,1.203e2],"a":9007199254740993}`)
	b, _, _ := canonicalWorkflowDefinition(`{"a":9007199254740993,"b":[0.0000001,120.3]}`)
	c, _, _ := canonicalWorkflowDefinition(`{"a":9007199254740992,"b":[0.0000001,120.3]}`)
	if err != nil || a != b || b == c {
		t.Fatal(a, b, c, err)
	}
}
func TestReviewMemory(t *testing.T) {
	db := newTestDB(t)
	s := NewMemoryService(db, &fakeAI{})
	m := &model.MemoryItem{Content: "old", ScopeType: "global"}
	ctx := context.Background()
	if err := s.Create(ctx, m, 7); err != nil {
		t.Fatal(err)
	}
	if err := s.Disable(ctx, m.ID, 7); err != nil {
		t.Fatal(err)
	}
	db.Model(m).Updates(map[string]any{"content": "new", "scope_type": "chat"})
	if s.Enable(ctx, m.ID, 8) == nil {
		t.Fatal("foreign")
	}
	if err := s.Enable(ctx, m.ID, 7); err != nil {
		t.Fatal(err)
	}
	got, err := s.GetOwned(m.ID, 7)
	if err != nil || got.Status != 1 || got.Content != "new" || got.ScopeType != "chat" {
		t.Fatal(got, err)
	}
}
func TestReviewUsage(t *testing.T) {
	s, cs, db := newUsageEnv(t)
	seedMsgs(t, cs, userA, "m", []int{0, 5})
	db.Model(&model.ChatMessage{}).Where("role=? AND token_count=0", "assistant").Update("token_count", nil)
	if err := s.AggregateDay(time.Now()); err != nil {
		t.Fatal(err)
	}
	var row model.UsageDaily
	if err := db.First(&row).Error; err != nil || row.Tokens != 5 || row.UnknownCount == nil || *row.UnknownCount != 1 {
		t.Fatal(row, err)
	}
}
