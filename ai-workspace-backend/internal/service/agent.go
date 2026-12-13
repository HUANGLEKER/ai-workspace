package service

import (
	"context"
	"encoding/json"
	"strings"

	"gorm.io/gorm"

	"github.com/aiworkspace/backend/internal/common"
	"github.com/aiworkspace/backend/internal/model"
	"github.com/aiworkspace/backend/internal/repository"
)

// AgentSvc 是 Agent 服务全局单例
var AgentSvc *AgentService

// AgentService 业务逻辑层；持久化经 repository 完成（P0 分层重构），ai 经构造函数注入
type AgentService struct {
	tools  *ToolService
	mcp    *MCPService
	models repository.ChatRepository
	repo   repository.AgentRepository
	ai     ExecutionCaller
}

// NewAgentService 构造服务
func NewAgentService(db *gorm.DB, ai ExecutionCaller) *AgentService {
	return &AgentService{tools: NewToolService(db), mcp: NewMCPService(db), models: repository.NewChatRepository(db), repo: repository.NewAgentRepository(db), ai: ai}
}

// ListByUser 查询当前用户拥有的所有 Agent
func (s *AgentService) ListByUser(userID int64) ([]model.Agent, error) {
	return s.repo.ListByUser(userID)
}

// Create 新建 Agent，强制 CreateBy 为当前用户
func (s *AgentService) Create(a *model.Agent, userID int64) error {
	if a.Name == "" {
		return common.NewBizError(common.CodeBadRequest, "Agent 名称不能为空")
	}
	a.ID = 0
	a.CreateBy = userID
	if a.Enabled == 0 {
		a.Enabled = 1
	}
	return s.repo.Create(a)
}

// Update 更新 Agent，回填 CreateBy 防止归属被篡改
func (s *AgentService) Update(a *model.Agent, userID int64) error {
	existing, err := s.GetOwned(a.ID, userID)
	if err != nil {
		return err
	}
	a.CreateBy = existing.CreateBy
	// Save 全字段覆盖，回填创建时间防止 create_time 被写成零值
	a.CreatedAt = existing.CreatedAt
	return s.repo.Save(a)
}

// Delete 校验归属后删除 Agent
func (s *AgentService) Delete(id, userID int64) error {
	if _, err := s.GetOwned(id, userID); err != nil {
		return err
	}
	return s.repo.DeleteByID(id)
}

// GetOwned 校验 Agent 归属，防止 IDOR
func (s *AgentService) GetOwned(id, userID int64) (*model.Agent, error) {
	return s.repo.FindOwned(id, userID)
}

// BuildRunBody 校验归属、解析工具与 MCP 服务器，组装发给 FastAPI 的请求体。
// 一次性运行（Run）与流式运行（handler 直连 FastAPI Stream）共用此方法，保证规格一致。
func (s *AgentService) BuildRunBody(agentID, userID int64, input, sessionID string, isAdmin bool, memoryContext []MemoryReference) (map[string]any, error) {
	return s.buildRunBody(agentID, userID, input, sessionID, isAdmin, memoryContext, nil)
}

type AgentModelSnapshot struct{ Name, Provider string }

func (s *AgentService) buildRunBody(agentID, userID int64, input, sessionID string, isAdmin bool, memoryContext []MemoryReference, snapshot *AgentModelSnapshot) (map[string]any, error) {
	agent, err := s.GetOwned(agentID, userID)
	if err != nil {
		return nil, err
	}

	if agent.Enabled != 1 {
		return nil, common.NewBizError(common.CodeBadRequest, "Agent 已禁用")
	}
	tools, err := s.tools.ResolveForAgent(userID, agent.Tools)
	if err != nil {
		return nil, err
	}

	mcpServers, err := s.mcp.ResolveForAgent(userID, agent.McpServers, isAdmin)
	if err != nil {
		return nil, err
	}

	// FastAPI AgentRunRequest 的 session_id 为必填字符串
	if sessionID == "" {
		sessionID = "default"
	}

	var llmConfig map[string]string
	if agent.Model != "" {
		m, err := s.models.FindEnabledModelByName(agent.Model)
		if err != nil {
			return nil, err
		}
		if m == nil {
			return nil, common.NewBizError(common.CodeBadRequest, "Agent 模型已禁用或不存在")
		}
		cfg := LlmConfigBody(m)
		if cfg != nil && (cfg["api_base"] == "" || cfg["api_key"] == "") {
			return nil, common.NewBizError(common.CodeBadRequest, "模型 API 地址与密钥必须同时配置")
		}
		llmConfig = cfg
		if snapshot != nil {
			snapshot.Name = agent.Model
			snapshot.Provider = m.Provider
		}
	}
	if memoryContext == nil {
		memoryContext = []MemoryReference{}
	}
	return map[string]any{
		"llm_config":     llmConfig,
		"agent_id":       agentID,
		"input":          input,
		"session_id":     sessionID,
		"model":          agent.Model,
		"system_prompt":  agent.SystemPrompt,
		"tools":          tools,
		"mcp_servers":    mcpServers,
		"memory_context": memoryContext,
	}, nil
}

// Run 解析 Agent 引用的工具与 MCP 服务器，组装完整规格后 POST 给 FastAPI 执行工具调用循环
func (s *AgentService) Run(ctx context.Context, agentID, userID int64, input, sessionID string, isAdmin bool, memoryContext []MemoryReference) (any, error) {
	body, err := s.BuildRunBody(agentID, userID, input, sessionID, isAdmin, memoryContext)
	if err != nil {
		return nil, err
	}
	data, err := s.ai.PostForDataOnce(ctx, "/agent/run", body)
	if err != nil {
		return nil, err
	}
	var result struct {
		Output string `json:"output"`
	}
	if json.Unmarshal(data, &result) != nil || strings.TrimSpace(result.Output) == "" {
		return nil, common.NewBizError(common.CodeBadRequest, "Agent 未返回有效答案")
	}
	return data, nil
}

func (s *AgentService) StartStreamRun(agentID, userID int64, input string) (*model.AgentStreamRun, error) {
	run := &model.AgentStreamRun{AgentID: agentID, UserID: userID, Input: input, Status: model.AgentRunStatusRunning}
	if err := s.repo.CreateStreamRun(run); err != nil {
		return nil, err
	}
	return run, nil
}

func (s *AgentService) FinishStreamRun(id int64, output, status, errorMsg string) error {
	return s.repo.FinishStreamRun(id, output, status, errorMsg)
}
