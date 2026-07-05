package service

import (
	"context"
	"encoding/json"

	"gorm.io/gorm"

	"github.com/aiworkspace/backend/internal/common"
	"github.com/aiworkspace/backend/internal/model"
	"github.com/aiworkspace/backend/internal/repository"
)

var AgentTeamSvc *AgentTeamService

type AgentTeamService struct {
	repo repository.AgentTeamRepository
	ai   RunCaller
}

type AgentTeamRunResult struct {
	RunID  int64                `json:"runId"`
	Output string               `json:"output"`
	Steps  []model.AgentRunStep `json:"steps"`
}

type agentTeamRunResponse struct {
	Output string                 `json:"output"`
	Steps  []agentTeamStepPayload `json:"steps"`
}

type agentTeamStepPayload struct {
	AgentID    *int64           `json:"agent_id"`
	StepNo     int              `json:"step_no"`
	StepType   string           `json:"step_type"`
	Input      json.RawMessage  `json:"input"`
	Output     json.RawMessage  `json:"output"`
	Status     string           `json:"status"`
	LatencyMS  int64            `json:"latency_ms"`
	TokenUsage *json.RawMessage `json:"token_usage"`
	ErrorMsg   string           `json:"error_msg"`
}

func NewAgentTeamService(db *gorm.DB, ai RunCaller) *AgentTeamService {
	return &AgentTeamService{repo: repository.NewAgentTeamRepository(db), ai: ai}
}

func (s *AgentTeamService) ListTemplates(userID int64) ([]model.AgentTemplate, error) {
	return s.repo.ListTemplates(userID)
}

func (s *AgentTeamService) CreateTemplate(t *model.AgentTemplate, userID int64) error {
	if t.Name == "" || t.Role == "" || t.SystemPrompt == "" {
		return common.NewBizError(common.CodeBadRequest, "模板名称、角色和系统提示词不能为空")
	}
	t.ID = 0
	t.CreateBy = userID
	if t.Visibility == "" {
		if userID == 0 {
			t.Visibility = model.AgentTemplateVisibilitySystem
		} else {
			t.Visibility = model.AgentTemplateVisibilityPrivate
		}
	}
	return s.repo.CreateTemplate(t)
}

func (s *AgentTeamService) ImportTemplate(templateID, userID int64) (*model.Agent, error) {
	tpl, err := s.repo.FindTemplateVisible(templateID, userID)
	if err != nil {
		return nil, err
	}
	agent := &model.Agent{
		Name:         tpl.Name,
		Description:  tpl.Description,
		SystemPrompt: tpl.SystemPrompt,
		Tools:        tpl.DefaultTools,
		Enabled:      1,
	}
	if err = AgentSvc.Create(agent, userID); err != nil {
		return nil, err
	}
	return agent, nil
}

func (s *AgentTeamService) PageTeams(userID int64, query repository.AgentTeamQuery) (*common.PageResult[model.AgentTeam], error) {
	return s.repo.PageTeams(userID, query)
}

func (s *AgentTeamService) GetTeamOwned(id, userID int64) (*model.AgentTeam, error) {
	return s.repo.FindTeamOwned(id, userID)
}

func (s *AgentTeamService) CreateTeam(team *model.AgentTeam, userID int64) error {
	if team.Name == "" {
		return common.NewBizError(common.CodeBadRequest, "团队名称不能为空")
	}
	if team.RoutingMode == "" {
		team.RoutingMode = "supervisor"
	}
	if team.Config == "" {
		team.Config = `{"agents":[],"max_steps":20,"stop_condition":"final_answer"}`
	}
	team.ID = 0
	team.CreateBy = userID
	return s.repo.CreateTeam(team)
}

func (s *AgentTeamService) UpdateTeam(team *model.AgentTeam, userID int64) error {
	existing, err := s.GetTeamOwned(team.ID, userID)
	if err != nil {
		return err
	}
	team.CreateBy = existing.CreateBy
	team.CreatedAt = existing.CreatedAt
	if team.RoutingMode == "" {
		team.RoutingMode = existing.RoutingMode
	}
	return s.repo.SaveTeam(team)
}

func (s *AgentTeamService) DeleteTeam(id, userID int64) error {
	if _, err := s.GetTeamOwned(id, userID); err != nil {
		return err
	}
	return s.repo.DeleteTeam(id)
}

func (s *AgentTeamService) RunTeam(ctx context.Context, teamID, userID int64, input string) (*AgentTeamRunResult, error) {
	team, err := s.GetTeamOwned(teamID, userID)
	if err != nil {
		return nil, err
	}
	run := &model.AgentRun{TeamID: teamID, UserID: userID, Input: mustJSON(map[string]string{"input": input}), Status: model.AgentRunStatusRunning}
	if err = s.repo.CreateRun(run); err != nil {
		return nil, err
	}

	raw, err := s.ai.PostForData(ctx, "/agent/team/run", map[string]any{
		"run_id":       run.ID,
		"team_id":      team.ID,
		"input":        input,
		"routing_mode": team.RoutingMode,
		"config":       json.RawMessage(team.Config),
	})
	if err != nil {
		run.Status = model.AgentRunStatusFailed
		run.Output = mustJSON(map[string]string{"error": err.Error()})
		_ = s.repo.SaveRun(run)
		return nil, err
	}

	var resp agentTeamRunResponse
	if len(raw) > 0 {
		if err = json.Unmarshal(raw, &resp); err != nil {
			run.Status = model.AgentRunStatusFailed
			run.Output = mustJSON(map[string]string{"error": err.Error()})
			_ = s.repo.SaveRun(run)
			return nil, err
		}
	}
	run.Status = model.AgentRunStatusSuccess
	run.Output = mustJSON(map[string]string{"output": resp.Output})
	if err = s.repo.SaveRun(run); err != nil {
		return nil, err
	}

	steps := make([]model.AgentRunStep, 0, len(resp.Steps))
	for i, item := range resp.Steps {
		stepNo := item.StepNo
		if stepNo == 0 {
			stepNo = i + 1
		}
		step := model.AgentRunStep{
			RunID:     run.ID,
			AgentID:   item.AgentID,
			StepNo:    stepNo,
			StepType:  item.StepType,
			Input:     string(item.Input),
			Output:    string(item.Output),
			Status:    item.Status,
			LatencyMS: item.LatencyMS,
			ErrorMsg:  item.ErrorMsg,
		}
		if item.TokenUsage != nil {
			step.TokenUsage = string(*item.TokenUsage)
		}
		if step.Status == "" {
			step.Status = model.AgentRunStatusSuccess
		}
		if err = s.repo.CreateRunStep(&step); err != nil {
			return nil, err
		}
		steps = append(steps, step)
	}

	return &AgentTeamRunResult{RunID: run.ID, Output: resp.Output, Steps: steps}, nil
}

func (s *AgentTeamService) ListRunSteps(runID, userID int64) ([]model.AgentRunStep, error) {
	if _, err := s.repo.FindRunOwned(runID, userID); err != nil {
		return nil, err
	}
	return s.repo.ListRunSteps(runID)
}

func mustJSON(v any) string {
	b, err := json.Marshal(v)
	if err != nil {
		return "{}"
	}
	return string(b)
}
