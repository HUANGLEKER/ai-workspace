package service

import (
	"context"
	"fmt"
	"github.com/aiworkspace/backend/internal/common"
	"github.com/aiworkspace/backend/internal/repository"
	"gorm.io/gorm"
	"strconv"
	"strings"
)

// Execution-only snapshots: credentials never enter run input, definition or checkpoint.
type workflowResourceResolver struct {
	models repository.ChatRepository
	kbs    repository.KBRepository
	agents *AgentService
}

func newWorkflowResourceResolver(db *gorm.DB) *workflowResourceResolver {
	return &workflowResourceResolver{repository.NewChatRepository(db), repository.NewKBRepository(db), NewAgentService(db, nil)}
}

func (r *workflowResourceResolver) modelConfig(name string) (map[string]string, error) {
	if name == "" {
		return nil, nil
	}
	m, err := r.models.FindEnabledModelByName(name)
	if err != nil {
		return nil, err
	}
	if m == nil {
		return nil, common.NewBizError(common.CodeBadRequest, "工作流模型已禁用或不存在")
	}
	cfg := LlmConfigBody(m)
	if cfg != nil && (cfg["api_base"] == "" || cfg["api_key"] == "") {
		return nil, common.NewBizError(common.CodeBadRequest, "模型 API 地址与密钥必须同时配置")
	}
	return cfg, nil
}

func (r *workflowResourceResolver) resolve(ctx context.Context, definition, modelName string, userID int64, sessionID string) (map[string]string, map[string]any, error) {
	return r.resolveNodes(ctx, definition, modelName, userID, sessionID, true)
}

func (r *workflowResourceResolver) resolveGraph(ctx context.Context, graph map[string]any, modelName string, userID int64, sessionID string) (map[string]string, map[string]any, error) {
	return r.resolveNodesGraph(ctx, graph, modelName, userID, sessionID, true)
}

// Synchronous evaluation and webhook runs have no checkpoint to resume an approval.
func (r *workflowResourceResolver) resolveLegacy(ctx context.Context, definition, modelName string, userID int64, sessionID string) (map[string]string, map[string]any, error) {
	return r.resolveNodes(ctx, definition, modelName, userID, sessionID, false)
}

func (r *workflowResourceResolver) resolveNodes(ctx context.Context, definition, modelName string, userID int64, sessionID string, reliable bool) (map[string]string, map[string]any, error) {
	_, graph, err := canonicalWorkflowDefinition(definition)
	if err != nil {
		return nil, nil, err
	}
	return r.resolveNodesGraph(ctx, graph, modelName, userID, sessionID, reliable)
}

func (r *workflowResourceResolver) resolveNodesGraph(ctx context.Context, graph map[string]any, modelName string, userID int64, sessionID string, reliable bool) (map[string]string, map[string]any, error) {
	cfg, err := r.modelConfig(modelName)
	if err != nil {
		return nil, nil, err
	}
	resources := map[string]any{}
	var visit func(map[string]any, string, int) error
	visit = func(node map[string]any, parent string, depth int) error {
		if depth > 10 {
			return common.NewBizError(common.CodeBadRequest, "嵌套节点超过上限")
		}
		id, _ := node["id"].(string)
		if id == "" {
			id = parent
		}
		data, _ := node["data"].(map[string]any)
		switch workflowNodeType(node) {
		case "llm":
			rawNodeModel, _ := data["model"].(string)
			nodeModel := strings.TrimSpace(rawNodeModel)
			if nodeModel != "" {
				if _, exists := resources[id]; exists {
					return common.NewBizError(common.CodeBadRequest, "资源节点 ID 重复")
				}
				nodeCfg, err := r.modelConfig(nodeModel)
				if err != nil {
					return err
				}
				resources[id] = map[string]any{"model": nodeModel, "llm_config": nodeCfg}
			}
		case "approval":
			if !reliable || depth > 0 {
				return common.NewBizError(common.CodeBadRequest, "approval 仅支持可靠模式的顶层节点")
			}
		case "retry", "parallel":
			if child, ok := data["node"].(map[string]any); ok {
				if err := visit(child, id, depth+1); err != nil {
					return err
				}
			}
			if branches, ok := data["branches"].([]any); ok {
				for index, raw := range branches {
					branch, _ := raw.(map[string]any)
					if child, ok := branch["node"].(map[string]any); ok {
						if err := visit(child, fmt.Sprintf("%s:%d", id, index), depth+1); err != nil {
							return err
						}
					}
				}
			}
		case "rag":
			if _, exists := resources[id]; exists {
				return common.NewBizError(common.CodeBadRequest, "资源节点 ID 重复")
			}
			if url, _ := data["url"].(string); url != "" {
				return common.NewBizError(common.CodeBadRequest, "RAG 节点不接受自定义 Runtime URL")
			}
			target := workflowInt64FromAny(data["kbId"])
			if target == 0 {
				target = workflowInt64FromAny(data["kb_id"])
			}
			if _, err := r.kbs.FindKBOwned(target, userID); err != nil {
				return err
			}
			versions, err := r.kbs.ListActiveDocumentVersions(ctx, target)
			if err != nil {
				return err
			}
			resources[id] = map[string]any{"session_id": sessionID, "kb_id": strconv.FormatInt(target, 10), "active_versions": versions, "model": modelName, "llm_config": cfg}
		case "agent":
			if _, exists := resources[id]; exists {
				return common.NewBizError(common.CodeBadRequest, "资源节点 ID 重复")
			}
			if url, _ := data["url"].(string); url != "" {
				return common.NewBizError(common.CodeBadRequest, "Agent 节点不接受自定义 Runtime URL")
			}
			target := workflowInt64FromAny(data["agentId"])
			if target == 0 {
				target = workflowInt64FromAny(data["agent_id"])
			}
			// Stdio is never delegated by workflows; direct administrator Agent execution remains gated.
			body, err := r.agents.BuildRunBody(target, userID, "", sessionID, false, nil)
			if err != nil {
				return err
			}
			name, _ := body["model"].(string)
			agentConfig, err := r.modelConfig(name)
			if err != nil {
				return err
			}
			body["llm_config"] = agentConfig
			resources[id] = body
		}
		return nil
	}
	nodes, _ := graph["nodes"].([]any)
	for _, raw := range nodes {
		node, ok := raw.(map[string]any)
		if !ok {
			return nil, nil, fmt.Errorf("invalid workflow node")
		}
		if err := visit(node, "", 0); err != nil {
			return nil, nil, err
		}
	}
	return cfg, resources, nil
}
