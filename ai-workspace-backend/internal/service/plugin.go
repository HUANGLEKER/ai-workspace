package service

import (
	"encoding/json"
	"fmt"
	"strings"

	"gorm.io/gorm"

	"github.com/aiworkspace/backend/internal/common"
	"github.com/aiworkspace/backend/internal/model"
	"github.com/aiworkspace/backend/internal/repository"
)

var PluginSvc *PluginService

type PluginService struct {
	repo repository.PluginRepository
}

func NewPluginService(db *gorm.DB) *PluginService {
	return &PluginService{repo: repository.NewPluginRepository(db)}
}

func (s *PluginService) ListByUser(userID int64) ([]model.Plugin, error) {
	plugins, err := s.repo.ListByUser(userID)
	if err != nil {
		return nil, err
	}
	for index := range plugins {
		var count int64
		_ = s.repo.DB().Model(&model.Tool{}).
			Where("create_by = ? AND config LIKE ?", userID, fmt.Sprintf("%%\"plugin\":\"%s\"%%", plugins[index].Name)).
			Count(&count).Error
		plugins[index].ToolCount = int(count)
	}
	return plugins, nil
}

func (s *PluginService) GetOwned(id, userID int64) (*model.Plugin, error) {
	return s.repo.FindOwned(id, userID)
}

func (s *PluginService) Delete(id, userID int64) error {
	if _, err := s.GetOwned(id, userID); err != nil {
		return err
	}
	return s.repo.DeleteByID(id)
}

func (s *PluginService) ImportManifest(userID int64, manifest model.PluginManifest) (*model.Plugin, error) {
	if err := validatePluginManifest(manifest); err != nil {
		return nil, err
	}
	manifestJSON, err := json.Marshal(manifest)
	if err != nil {
		return nil, err
	}
	plugin := &model.Plugin{
		Name:        strings.TrimSpace(manifest.Name),
		Version:     strings.TrimSpace(manifest.Version),
		Description: manifest.Description,
		Manifest:    string(manifestJSON),
		Status:      1,
	}
	plugin.CreateBy = userID

	tools, err := toolsFromPluginManifest(userID, manifest)
	if err != nil {
		return nil, err
	}
	if err := s.repo.CreateWithTools(plugin, tools); err != nil {
		return nil, err
	}
	plugin.ToolCount = len(tools)
	return plugin, nil
}

func validatePluginManifest(manifest model.PluginManifest) error {
	if strings.TrimSpace(manifest.Name) == "" {
		return common.NewBizError(common.CodeBadRequest, "插件名称不能为空")
	}
	if strings.TrimSpace(manifest.Version) == "" {
		return common.NewBizError(common.CodeBadRequest, "插件版本不能为空")
	}
	if len(manifest.Tools) == 0 {
		return common.NewBizError(common.CodeBadRequest, "插件至少需要一个工具")
	}
	for _, tool := range manifest.Tools {
		if strings.TrimSpace(tool.Name) == "" {
			return common.NewBizError(common.CodeBadRequest, "工具名称不能为空")
		}
		if strings.TrimSpace(tool.URL) == "" {
			return common.NewBizError(common.CodeBadRequest, "工具 URL 不能为空")
		}
	}
	return nil
}

func toolsFromPluginManifest(userID int64, manifest model.PluginManifest) ([]model.Tool, error) {
	tools := make([]model.Tool, 0, len(manifest.Tools))
	for _, spec := range manifest.Tools {
		method := strings.ToUpper(strings.TrimSpace(spec.Method))
		if method == "" {
			method = "GET"
		}
		config := map[string]any{
			"method":  method,
			"headers": spec.Headers,
			"params":  spec.Params,
			"body":    spec.Body,
			"auth":    manifest.Auth,
			"source": map[string]any{
				"kind":    "plugin",
				"plugin":  manifest.Name,
				"version": manifest.Version,
				"tool":    spec.Name,
			},
			"original": spec,
		}
		configJSON, err := json.Marshal(config)
		if err != nil {
			return nil, err
		}
		tools = append(tools, model.Tool{
			Name:        fmt.Sprintf("%s.%s", manifest.Name, spec.Name),
			Description: spec.Description,
			ToolType:    "http",
			Endpoint:    spec.URL,
			Config:      string(configJSON),
			Enabled:     1,
			UserOwnedModel: model.UserOwnedModel{
				CreateBy: userID,
			},
		})
	}
	return tools, nil
}
