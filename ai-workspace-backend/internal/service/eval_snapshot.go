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
				cfg[key] = v
			}
		}
	case "workflow":
		w, err := s.workflows.FindOwned(exp.TargetID, uid, "workflow")
		if err != nil {
			return nil, err
		}
		_, resources, err := s.workflowResources.resolveLegacy(ctx, w.Definition, w.Model, uid, "eval")
		if err != nil {
			return nil, err
		}
		cfg["resources"] = resources
		cfg["definition"] = w.Definition
		cfg["model"] = w.Model
	default:
		return nil, common.NewBizError(common.CodeBadRequest, "不支持的评测目标")
	}
	for _, pair := range [][2]string{{"model", "llm_config"}, {"judge_model", "judge_llm_config"}} {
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
		if llm := LlmConfigBody(m); llm != nil {
			cfg[pair[1]] = llm
		}
	}
	return cfg, nil
}
