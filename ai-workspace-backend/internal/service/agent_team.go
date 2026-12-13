package service

import (
	"context"
	"encoding/json"
	"math"

	"gorm.io/gorm"

	"github.com/aiworkspace/backend/internal/common"
	"github.com/aiworkspace/backend/internal/model"
	"github.com/aiworkspace/backend/internal/repository"
)

var AgentTeamSvc *AgentTeamService

type AgentTeamService struct {
	agents    *AgentService
	repo      repository.AgentTeamRepository
	agentRepo repository.AgentRepository
	ai        ExecutionCaller
}

type AgentTeamRunResult struct {
	MemberModels map[int64]AgentModelSnapshot `json:"-"`
	Status       string                       `json:"status"`
	ErrorMsg     string                       `json:"errorMsg"`
	RunID        int64                        `json:"runId"`
	Output       string                       `json:"output"`
	Steps        []model.AgentRunStep         `json:"steps"`
}

type agentTeamRunResponse struct {
	Status   string                 `json:"status"`
	ErrorMsg string                 `json:"error_msg"`
	Output   string                 `json:"output"`
	Steps    []agentTeamStepPayload `json:"steps"`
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

func NewAgentTeamService(db *gorm.DB, ai ExecutionCaller) *AgentTeamService {
	return &AgentTeamService{agents: NewAgentService(db, ai), repo: repository.NewAgentTeamRepository(db), agentRepo: repository.NewAgentRepository(db), ai: ai}
}

func (s *AgentTeamService) ResolveOwnedModels(teamID, userID int64) ([]string, error) {
	team, err := s.GetTeamOwned(teamID, userID)
	if err != nil {
		return nil, err
	}
	var cfg struct {
		Agents []json.RawMessage `json:"agents"`
	}
	if err := json.Unmarshal([]byte(team.Config), &cfg); err != nil {
		return nil, common.NewBizError(common.CodeBadRequest, "Agent Team 配置无效")
	}
	seen := map[string]bool{}
	models := make([]string, 0)
	for _, raw := range cfg.Agents {
		var id int64
		if json.Unmarshal(raw, &id) != nil {
			var item struct {
				ID int64 `json:"id"`
			}
			if json.Unmarshal(raw, &item) != nil {
				continue
			}
			id = item.ID
		}
		if id <= 0 {
			continue
		}
		agent, err := s.agentRepo.FindOwned(id, userID)
		if err != nil {
			return nil, err
		}
		modelName := agent.Model
		if modelName == "" {
			modelName = "default"
		}
		if !seen[modelName] {
			seen[modelName] = true
			models = append(models, modelName)
		}
	}
	if len(models) == 0 {
		models = append(models, "default")
	}
	return models, nil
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
	var cfg map[string]any
	if err := json.Unmarshal([]byte(team.Config), &cfg); err != nil {
		return nil, common.NewBizError(common.CodeBadRequest, "团队配置无效")
	}
	rawMembers, ok := cfg["agents"].([]any)
	if !ok || len(rawMembers) == 0 {
		return nil, common.NewBizError(common.CodeBadRequest, "团队至少需要一个成员")
	}
	memberModels := make(map[int64]AgentModelSnapshot)
	members := make([]map[string]any, 0, len(rawMembers))
	for _, raw := range rawMembers {
		var id int64
		switch member := raw.(type) {
		case float64:
			if member == math.Trunc(member) && member < math.MaxInt64 {
				id = int64(member)
			}
		case map[string]any:
			if n, ok := member["id"].(float64); ok {
				if n == math.Trunc(n) && n < math.MaxInt64 {
					id = int64(n)
				}
			}
		}
		if id <= 0 {
			return nil, common.NewBizError(common.CodeBadRequest, "团队成员 ID 无效")
		}
		var snapshot AgentModelSnapshot
		body, err := s.agents.buildRunBody(id, userID, input, "team", false, nil, &snapshot)
		if err != nil {
			return nil, err
		}
		memberModels[id] = snapshot
		body["id"] = id
		members = append(members, body)
	}
	cfg["agents"] = members
	run := &model.AgentRun{TeamID: teamID, UserID: userID, Input: mustJSON(map[string]string{"input": input}), Output: "null", Status: model.AgentRunStatusRunning}
	if err = s.repo.CreateRun(run); err != nil {
		return nil, err
	}

	raw, err := s.ai.PostForDataOnce(ctx, "/agent/team/run", map[string]any{
		"run_id":       run.ID,
		"team_id":      team.ID,
		"input":        input,
		"routing_mode": team.RoutingMode,
		"config":       cfg,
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
	if len(raw) == 0 || (resp.Output == "" && len(resp.Steps) == 0) {
		resp.Status = "FAILED"
		resp.ErrorMsg = "运行时未返回执行结果"
	}
	run.Status = model.AgentRunStatusSuccess
	if resp.Status == "FAILED" || resp.ErrorMsg != "" {
		run.Status = model.AgentRunStatusFailed
	}
	for _, step := range resp.Steps {
		if step.Status == "FAILED" {
			run.Status = model.AgentRunStatusFailed
		}
	}
	run.Output = mustJSON(map[string]string{"output": resp.Output, "error": resp.ErrorMsg})

	steps := make([]model.AgentRunStep, 0, len(resp.Steps))
	for i, item := range resp.Steps {
		stepNo := item.StepNo
		if stepNo == 0 {
			stepNo = i + 1
		}
		step := model.AgentRunStep{
			RunID:      run.ID,
			AgentID:    item.AgentID,
			StepNo:     stepNo,
			StepType:   item.StepType,
			Input:      persistedJSON(item.Input),
			Output:     persistedJSON(item.Output),
			TokenUsage: "null",
			Status:     item.Status,
			LatencyMS:  item.LatencyMS,
			ErrorMsg:   item.ErrorMsg,
		}
		if item.TokenUsage != nil {
			step.TokenUsage = persistedJSON(*item.TokenUsage)
		}
		if step.Status == "" {
			step.Status = model.AgentRunStatusSuccess
		}
		steps = append(steps, step)
	}

	if err = s.repo.FinishRun(run, steps); err != nil {
		run.Status = model.AgentRunStatusFailed
		run.Output = mustJSON(map[string]string{"error": err.Error()})
		_ = s.repo.SaveRun(run)
		return nil, err
	}
	return &AgentTeamRunResult{MemberModels: memberModels, RunID: run.ID, Output: resp.Output, Steps: steps, Status: run.Status, ErrorMsg: resp.ErrorMsg}, nil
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
