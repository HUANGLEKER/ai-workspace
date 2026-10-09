package service

import (
	"encoding/json"
	"strings"
	"testing"
	"time"

	"github.com/aiworkspace/backend/internal/model"
)

func TestDashboardWorkspaceUsesFourFocusedKPIs(t *testing.T) {
	workspace := newDashboardWorkspace(DashboardStats{TodaySessions: 3, KbCount: 2, TodayTokens: 1200}, 4)
	if len(workspace.KPIs) != 4 {
		t.Fatalf("expected four focused KPIs, got %d", len(workspace.KPIs))
	}
	if workspace.KPIs[3].Key != "agents" || workspace.KPIs[3].Value != 4 {
		t.Fatalf("expected agent KPI, got %+v", workspace.KPIs[3])
	}
}

func TestDashboardActivityPreservesRecentItemResourceID(t *testing.T) {
	activity := newDashboardActivity("knowledgeBases", DashboardRecentItem{
		ID:        42,
		Title:     "产品知识库",
		UpdatedAt: time.Date(2026, 7, 13, 10, 0, 0, 0, time.Local),
		Path:      "/knowledge/document?kbId=",
	})
	if activity.ResourceID != 42 {
		t.Fatalf("expected resource id 42, got %d", activity.ResourceID)
	}

	payload, err := json.Marshal(activity)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(payload), `"resourceId":42`) {
		t.Fatalf("expected resourceId in JSON contract, got %s", payload)
	}
}

func TestDashboardSystemStatsCountsAllUsers(t *testing.T) {
	db := newTestDB(t)
	if err := db.AutoMigrate(&model.LLMCallLog{}); err != nil {
		t.Fatalf("迁移 llm_call_log 失败: %v", err)
	}
	for _, item := range []any{
		&model.ChatSession{UserID: userA, Title: "a"}, &model.ChatSession{UserID: userB, Title: "b"},
		&model.KbKnowledgeBase{UserOwnedModel: model.UserOwnedModel{CreateBy: userA}, KbName: "a"},
		&model.KbKnowledgeBase{UserOwnedModel: model.UserOwnedModel{CreateBy: userB}, KbName: "b"},
		&model.KbDocument{KbID: 1, FileName: "a.pdf"}, &model.KbDocument{KbID: 2, FileName: "b.pdf"},
		&model.FileInfo{FileName: "a.txt", UploadBy: userA}, &model.FileInfo{FileName: "b.txt", UploadBy: userB},
		&model.LLMCallLog{UserID: userA, Module: "chat", ModelName: "m", PromptTokens: reviewTokenPtr(4), CompletionTokens: reviewTokenPtr(6), Status: "SUCCESS"},
		&model.LLMCallLog{UserID: userB, Module: "agent", ModelName: "m", PromptTokens: reviewTokenPtr(7), CompletionTokens: reviewTokenPtr(3), Status: "SUCCESS"},
	} {
		if err := db.Create(item).Error; err != nil {
			t.Fatalf("写入系统统计夹具失败: %v", err)
		}
	}
	previousUsage := UsageSvc
	UsageSvc = NewUsageService(db)
	t.Cleanup(func() { UsageSvc = previousUsage })

	stats, err := NewDashboardService(db).GetSystemStats()
	if err != nil {
		t.Fatalf("查询系统统计失败: %v", err)
	}
	if stats.TodaySessions != 2 || stats.KbCount != 2 || stats.DocCount != 2 || stats.FileCount != 2 {
		t.Fatalf("全系统资源计数错误: %+v", stats)
	}
	if stats.TokenTotal != 20 || stats.TodayTokens != 20 {
		t.Fatalf("全系统 Token 错误: %+v", stats)
	}
}

func TestDashboardWorkspaceDoesNotInventHealth(t *testing.T) {
	db := newTestDB(t)
	if err := db.AutoMigrate(&model.UsageDaily{}, &model.Workflow{}); err != nil {
		t.Fatalf("迁移 dashboard 测试表失败: %v", err)
	}
	previousUsage := UsageSvc
	UsageSvc = NewUsageService(db)
	t.Cleanup(func() { UsageSvc = previousUsage })

	workspace, err := NewDashboardService(db).GetWorkspace(userA)
	if err != nil {
		t.Fatalf("查询 workspace 失败: %v", err)
	}
	if len(workspace.SystemStatus) != 0 {
		t.Fatalf("workspace 不应伪造健康状态: %+v", workspace.SystemStatus)
	}
}
