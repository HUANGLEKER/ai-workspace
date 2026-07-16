package service

import (
	"encoding/json"
	"strings"
	"testing"
	"time"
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
