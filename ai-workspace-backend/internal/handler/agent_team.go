package handler

import (
	"encoding/json"
	"errors"
	"strconv"
	"time"

	"github.com/gin-gonic/gin"

	"github.com/aiworkspace/backend/internal/common"
	"github.com/aiworkspace/backend/internal/middleware"
	"github.com/aiworkspace/backend/internal/model"
	"github.com/aiworkspace/backend/internal/repository"
	"github.com/aiworkspace/backend/internal/service"
)

func ListAgentTemplates(c *gin.Context) {
	list, err := service.AgentTeamSvc.ListTemplates(middleware.CurrentUserID(c))
	if err != nil {
		common.ServerError(c, err.Error())
		return
	}
	common.OK(c, list)
}

func ImportAgentTemplate(c *gin.Context) {
	var req struct {
		TemplateID int64 `json:"templateId"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		common.BadRequest(c, err.Error())
		return
	}
	agent, err := service.AgentTeamSvc.ImportTemplate(req.TemplateID, middleware.CurrentUserID(c))
	if err != nil {
		handleBizError(c, err)
		return
	}
	common.OK(c, agent)
}

func PageAgentTeams(c *gin.Context) {
	result, err := service.AgentTeamSvc.PageTeams(middleware.CurrentUserID(c), repository.AgentTeamQuery{
		PageNum:  parseIntDefault(c.Query("page"), 1),
		PageSize: parseIntDefault(c.Query("size"), 10),
		Keyword:  c.Query("keyword"),
	})
	if err != nil {
		common.ServerError(c, err.Error())
		return
	}
	common.OK(c, result)
}

func GetAgentTeam(c *gin.Context) {
	id, err := parseID(c)
	if err != nil {
		return
	}
	team, err := service.AgentTeamSvc.GetTeamOwned(id, middleware.CurrentUserID(c))
	if err != nil {
		handleBizError(c, err)
		return
	}
	common.OK(c, team)
}

func AddAgentTeam(c *gin.Context) {
	var req agentTeamPayload
	if err := c.ShouldBindJSON(&req); err != nil {
		common.BadRequest(c, err.Error())
		return
	}
	team := req.toModel()
	if err := service.AgentTeamSvc.CreateTeam(&team, middleware.CurrentUserID(c)); err != nil {
		handleBizError(c, err)
		return
	}
	common.OK(c, team)
}

func UpdateAgentTeam(c *gin.Context) {
	id, err := parseID(c)
	if err != nil {
		return
	}
	var team model.AgentTeam
	var req agentTeamPayload
	if err = c.ShouldBindJSON(&req); err != nil {
		common.BadRequest(c, err.Error())
		return
	}
	team = req.toModel()
	team.ID = id
	if err = service.AgentTeamSvc.UpdateTeam(&team, middleware.CurrentUserID(c)); err != nil {
		handleBizError(c, err)
		return
	}
	common.OKMsg(c, "更新成功")
}

func DeleteAgentTeam(c *gin.Context) {
	id, err := parseID(c)
	if err != nil {
		return
	}
	if err = service.AgentTeamSvc.DeleteTeam(id, middleware.CurrentUserID(c)); err != nil {
		handleBizError(c, err)
		return
	}
	common.OKMsg(c, "删除成功")
}

func RunAgentTeam(c *gin.Context) {
	id, err := parseID(c)
	if err != nil {
		return
	}
	var req struct {
		Input string `json:"input"`
	}
	if err = c.ShouldBindJSON(&req); err != nil {
		common.BadRequest(c, err.Error())
		return
	}
	userID := middleware.CurrentUserID(c)
	models, err := service.AgentTeamSvc.ResolveOwnedModels(id, userID)
	if err != nil {
		handleBizError(c, err)
		return
	}
	if !middleware.EnforceModelRateLimits(c, models) {
		return
	}
	start := time.Now()
	result, err := service.AgentTeamSvc.RunTeam(c.Request.Context(), id, userID, req.Input)
	// Price each executed step with the model from its authorized dispatch snapshot.
	if result != nil && len(result.Steps) > 0 {
		for _, step := range result.Steps {
			snapshot := service.AgentModelSnapshot{Name: "unknown"}
			if step.AgentID != nil {
				if member, ok := result.MemberModels[*step.AgentID]; ok {
					snapshot = member
				}
			}
			var frame map[string]any
			_ = json.Unmarshal([]byte(step.TokenUsage), &frame)
			var usage conversationUsage
			usage.add(frame)
			recordLLMCall(c.Request.Context(), service.LLMCallInput{
				UserID: userID, Module: "agent_team", ModelName: snapshot.Name, Provider: snapshot.Provider,
				PromptTokens: usage.prompt, CompletionTokens: usage.completion, UsageUnknown: !usage.known(),
				PromptKnown: !usage.missingPrompt, CompletionKnown: !usage.missingCompletion,
				LatencyMS: int64(step.LatencyMS), Status: step.Status, ErrorMsg: step.ErrorMsg,
			})
		}
	} else {
		callErr := err
		if result != nil && result.Status == model.AgentRunStatusFailed {
			callErr = errors.New(result.ErrorMsg)
		}
		recordLLMCall(c.Request.Context(), service.LLMCallInput{UserID: userID, Module: "agent_team", ModelName: "unknown", UsageUnknown: true,
			LatencyMS: time.Since(start).Milliseconds(), Status: observabilityStatus(callErr, c.Request.Context()), ErrorMsg: observabilityError(callErr, c.Request.Context())})
	}
	if err != nil {
		handleBizError(c, err)
		return
	}
	common.OK(c, result)
}

func ListAgentRunSteps(c *gin.Context) {
	id, err := parseID(c)
	if err != nil {
		return
	}
	steps, err := service.AgentTeamSvc.ListRunSteps(id, middleware.CurrentUserID(c))
	if err != nil {
		handleBizError(c, err)
		return
	}
	common.OK(c, steps)
}

func parseIntDefault(raw string, fallback int) int {
	if raw == "" {
		return fallback
	}
	n, err := strconv.Atoi(raw)
	if err != nil || n <= 0 {
		return fallback
	}
	return n
}

type agentTeamPayload struct {
	Name        string          `json:"name"`
	Description string          `json:"description"`
	RoutingMode string          `json:"routingMode"`
	Config      json.RawMessage `json:"config"`
}

func (p agentTeamPayload) toModel() model.AgentTeam {
	config := string(p.Config)
	if config == "" || config == "null" {
		config = `{"agents":[],"max_steps":20,"stop_condition":"final_answer"}`
	}
	return model.AgentTeam{
		Name:        p.Name,
		Description: p.Description,
		RoutingMode: p.RoutingMode,
		Config:      config,
	}
}
