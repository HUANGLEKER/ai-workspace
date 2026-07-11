package service

import "testing"

func TestDashboardWorkspaceUsesFourFocusedKPIs(t *testing.T) {
	workspace := newDashboardWorkspace(DashboardStats{TodaySessions: 3, KbCount: 2, TodayTokens: 1200}, 4)
	if len(workspace.KPIs) != 4 {
		t.Fatalf("expected four focused KPIs, got %d", len(workspace.KPIs))
	}
	if workspace.KPIs[3].Key != "agents" || workspace.KPIs[3].Value != 4 {
		t.Fatalf("expected agent KPI, got %+v", workspace.KPIs[3])
	}
}
