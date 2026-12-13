package service

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"gorm.io/gorm"
	"testing"

	"github.com/aiworkspace/backend/internal/common"
	"github.com/aiworkspace/backend/internal/model"
)

func TestAgentTeamServiceListsSystemAndUserTemplates(t *testing.T) {
	svc := NewAgentTeamService(newTestDB(t), &fakeAI{})
	if err := svc.CreateTemplate(&model.AgentTemplate{
		Name:         "Security Reviewer",
		Role:         "reviewer",
		SystemPrompt: "Review code for security risks.",
		Visibility:   model.AgentTemplateVisibilitySystem,
	}, 0); err != nil {
		t.Fatalf("create system template: %v", err)
	}
	if err := svc.CreateTemplate(&model.AgentTemplate{
		Name:         "My Coder",
		Role:         "coder",
		SystemPrompt: "Write code in the local style.",
		Visibility:   model.AgentTemplateVisibilityPrivate,
	}, 7); err != nil {
		t.Fatalf("create private template: %v", err)
	}
	if err := svc.CreateTemplate(&model.AgentTemplate{
		Name:         "Other Private",
		Role:         "planner",
		SystemPrompt: "Plan for another user.",
		Visibility:   model.AgentTemplateVisibilityPrivate,
	}, 8); err != nil {
		t.Fatalf("create other private template: %v", err)
	}

	templates, err := svc.ListTemplates(7)
	if err != nil {
		t.Fatalf("list templates: %v", err)
	}
	if len(templates) != 2 {
		t.Fatalf("templates len = %d, want 2: %+v", len(templates), templates)
	}
}

func TestAgentTeamServiceRejectsCrossUserTeamAccess(t *testing.T) {
	svc := NewAgentTeamService(newTestDB(t), &fakeAI{})
	team := &model.AgentTeam{Name: "Code Team", RoutingMode: "supervisor", Config: `{"agents":[]}`}
	if err := svc.CreateTeam(team, 1); err != nil {
		t.Fatalf("create team: %v", err)
	}

	_, err := svc.GetTeamOwned(team.ID, 2)
	assertBizCode(t, err, common.CodeForbidden)
}

func TestResolveOwnedModelsUsesMemberAgentDefinitions(t *testing.T) {
	db := newTestDB(t)
	svc := NewAgentTeamService(db, &fakeAI{})
	agent1 := model.Agent{UserOwnedModel: model.UserOwnedModel{CreateBy: userA}, Name: "A", Model: "expensive"}
	agent2 := model.Agent{UserOwnedModel: model.UserOwnedModel{CreateBy: userA}, Name: "B", Model: "expensive"}
	if err := db.Create(&agent1).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Create(&agent2).Error; err != nil {
		t.Fatal(err)
	}
	team := model.AgentTeam{Name: "T", RoutingMode: "supervisor", Config: fmt.Sprintf(`{"agents":[%d,{"id":%d}]}`, agent1.ID, agent2.ID)}
	if err := svc.CreateTeam(&team, userA); err != nil {
		t.Fatal(err)
	}
	models, err := svc.ResolveOwnedModels(team.ID, userA)
	if err != nil {
		t.Fatal(err)
	}
	if len(models) != 1 || models[0] != "expensive" {
		t.Fatalf("unexpected models: %v", models)
	}
}

func TestAgentTeamServiceRunPersistsStepsFromFastAPI(t *testing.T) {
	payload := json.RawMessage(`{
		"run_id": 0,
		"output": "done",
		"steps": [
			{"step_no": 1, "agent_id": 11, "step_type": "planner", "input": {"task":"build"}, "output": {"plan":"code"}, "status": "SUCCESS", "latency_ms": 12},
			{"step_no": 2, "agent_id": 12, "step_type": "reviewer", "output": {"review":"ok"}, "status": "SUCCESS"}
		]
	}`)
	ai := &fakeAI{postData: payload}
	db := newTestDB(t)
	svc := NewAgentTeamService(db, ai)
	for _, id := range []int64{11, 12} {
		name := fmt.Sprint(id)
		if err := db.Create(&model.ChatModel{ModelName: name, Provider: "provider" + name, Enabled: 1}).Error; err != nil {
			t.Fatal(err)
		}
		agent := model.Agent{UserOwnedModel: model.UserOwnedModel{BaseModel: model.BaseModel{ID: id}, CreateBy: 5}, Name: name, Model: name, Enabled: 1}
		if err := db.Create(&agent).Error; err != nil {
			t.Fatal(err)
		}
	}
	team := &model.AgentTeam{Name: "Code Team", RoutingMode: "supervisor", Config: `{"agents":[11,12],"max_steps":5}`}
	if err := svc.CreateTeam(team, 5); err != nil {
		t.Fatalf("create team: %v", err)
	}

	result, err := svc.RunTeam(context.Background(), team.ID, 5, "build")
	if err != nil {
		t.Fatalf("run team: %v", err)
	}
	if result.MemberModels[11].Provider != "provider11" || result.MemberModels[12].Name != "12" {
		t.Fatal(result.MemberModels)
	}
	if result.Output != "done" || result.RunID == 0 {
		t.Fatalf("run result mismatch: %+v", result)
	}
	if len(ai.calls) != 1 || ai.calls[0] != "/agent/team/run" {
		t.Fatalf("ai calls mismatch: %#v", ai.calls)
	}
	steps, err := svc.ListRunSteps(result.RunID, 5)
	if err != nil {
		t.Fatalf("list steps: %v", err)
	}
	if len(steps) != 2 || steps[0].StepType != "planner" || steps[1].StepType != "reviewer" {
		t.Fatalf("steps mismatch: %+v", steps)
	}
}

func TestTeamFinalizationIsAtomicAndJSONSafe(t *testing.T) {
	db := newTestDB(t)
	ai := &fakeAI{postData: json.RawMessage("{\"output\":\"done\",\"steps\":[{\"status\":\"SUCCESS\"}]}")}
	svc := NewAgentTeamService(db, ai)
	agent := model.Agent{UserOwnedModel: model.UserOwnedModel{CreateBy: 5}, Name: "member", Enabled: 1}
	if err := db.Create(&agent).Error; err != nil {
		t.Fatal(err)
	}
	team := model.AgentTeam{Name: "team", Config: fmt.Sprintf("{\"agents\":[%d]}", agent.ID)}
	if err := svc.CreateTeam(&team, 5); err != nil {
		t.Fatal(err)
	}
	if err := db.Callback().Create().Before("gorm:create").Register("fail_step", func(tx *gorm.DB) {
		if tx.Statement.Table == "agent_run_step" {
			tx.AddError(errors.New("step storage unavailable"))
		}
	}); err != nil {
		t.Fatal(err)
	}
	if _, err := svc.RunTeam(context.Background(), team.ID, 5, "task"); err == nil {
		t.Fatal("expected storage error")
	}
	var run model.AgentRun
	if err := db.First(&run).Error; err != nil {
		t.Fatal(err)
	}
	if run.Status == model.AgentRunStatusSuccess {
		t.Fatal("success committed without steps")
	}
	if !json.Valid([]byte(run.Output)) {
		t.Fatalf("invalid JSON output %q", run.Output)
	}
	db.Callback().Create().Remove("fail_step")
	result, err := svc.RunTeam(context.Background(), team.ID, 5, "task")
	if err != nil {
		t.Fatal(err)
	}
	for _, step := range result.Steps {
		for _, value := range []string{step.Input, step.Output, step.TokenUsage} {
			if !json.Valid([]byte(value)) {
				t.Fatalf("invalid JSON field %q", value)
			}
		}
	}
}
