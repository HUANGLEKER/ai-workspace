package service

import (
	"context"
	"encoding/json"
	"github.com/aiworkspace/backend/internal/common"
	"github.com/aiworkspace/backend/internal/model"
)

// Only evaluation controls may come from the browser. Target definitions and
// credentials always come from owned repositories and the model registry.
func (s *evalService) targetConfig(ctx context.Context, exp *model.EvalExperiment, uid int64) (map[string]any, error) {
	input := map[string]any{}
	if exp.Config != "" {
		if err := json.Unmarshal([]byte(exp.Config), &input); err != nil {
			return nil, common.NewBizError(common.CodeBadRequest, "评测配置必须为 JSON 对象")
		}
	}
	cfg := map[string]any{}
	for _, key := range []string{"top_k", "temperature", "model", "judge_model", "enable_web_search"} {
		if value, ok := input[key]; ok {
			cfg[key] = value
		}
	}
	switch exp.TargetType {
	case "prompt":
		p, err := s.prompts.FindOwned(exp.TargetID, uid, "prompt")
		if err != nil {
			return nil, err
		}
		cfg["prompt_template"] = p.Content
	case "rag":
		if _, err := s.kbs.FindKBOwned(exp.TargetID, uid); err != nil {
			return nil, err
		}
		versions, err := s.kbs.ListActiveDocumentVersions(ctx, exp.TargetID)
		if err != nil {
			return nil, err
		}
		cfg["active_versions"] = versions
	case "agent":
		body, err := s.agents.BuildRunBody(exp.TargetID, uid, "", "eval", false, nil)
		if err != nil {
			return nil, err
		}
		for _, key := range []string{"model", "system_prompt", "tools", "mcp_servers", "llm_config"} {
			if v, ok := body[key]; ok {
				if key == "model" {
					if m, _ := cfg["model"].(string); m != "" {
						continue
					}
				}
				cfg[key] = v
			}
		}
	case "workflow":
		w, err := s.workflows.FindOwned(exp.TargetID, uid, "workflow")
		if err != nil {
			return nil, err
		}
		if w.Enabled != 1 {
			return nil, common.NewBizError(common.CodeBadRequest, "工作流已禁用")
		}
		modelName, _ := cfg["model"].(string)
		if modelName == "" {
			modelName = w.Model
		}
		llm, resources, err := s.workflowResources.resolveLegacy(ctx, w.Definition, modelName, uid, "eval")
		if err != nil {
			return nil, err
		}
		if llm != nil {
			cfg["llm_config"] = llm
		}
		cfg["resources"] = resources
		cfg["definition"] = w.Definition
		cfg["model"] = modelName
	default:
		return nil, common.NewBizError(common.CodeBadRequest, "不支持的评测目标")
	}
	for _, pair := range [][2]string{{"model", "llm_config"}, {"judge_model", "judge_llm_config"}} {
		// Workflow resources and the top-level request share the same registry snapshot.
		if exp.TargetType == "workflow" && pair[0] == "model" {
			continue
		}
		name, _ := cfg[pair[0]].(string)
		if name == "" {
			continue
		}
		m, err := s.models.FindEnabledModelByName(name)
		if err != nil {
			return nil, err
		}
		if m == nil {
			return nil, common.NewBizError(common.CodeBadRequest, "评测模型未启用或不存在")
		}
		llm := LlmConfigBody(m)
		if llm != nil && (llm["api_base"] == "" || llm["api_key"] == "") {
			return nil, common.NewBizError(common.CodeBadRequest, "模型 API 地址与密钥必须同时配置")
		}
		if llm != nil {
			cfg[pair[1]] = llm
		} else {
			delete(cfg, pair[1])
		}
	}
	return cfg, nil
}
