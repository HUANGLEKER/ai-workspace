package service

import (
	"encoding/json"
	"testing"

	"github.com/aiworkspace/backend/internal/common"
	"github.com/aiworkspace/backend/internal/model"
	"gorm.io/gorm"
)

func pluginDB(s *PluginService) *gorm.DB {
	return s.repo.(interface{ DB() *gorm.DB }).DB()
}

func TestImportPluginManifestCreatesPluginAndTools(t *testing.T) {
	s := NewPluginService(newTestDB(t))
	manifest := model.PluginManifest{
		Name:        "github",
		Version:     "1.0.0",
		Description: "GitHub integration",
		Tools: []model.PluginManifestTool{
			{Name: "list_issues", Description: "List issues", Method: "GET", URL: "https://api.github.com/repos/{{owner}}/{{repo}}/issues"},
			{Name: "create_issue", Description: "Create issue", Method: "POST", URL: "https://api.github.com/repos/{{owner}}/{{repo}}/issues"},
		},
	}

	plugin, err := s.ImportManifest(userA, manifest)
	if err != nil {
		t.Fatalf("导入 manifest 应成功: %v", err)
	}

	if plugin.Name != "github" || plugin.Version != "1.0.0" || plugin.CreateBy != userA {
		t.Fatalf("plugin 字段错误: %+v", plugin)
	}
	var tools []model.Tool
	if err := pluginDB(s).Where("create_by = ?", userA).Order("name ASC").Find(&tools).Error; err != nil {
		t.Fatalf("查询生成工具失败: %v", err)
	}
	if len(tools) != 2 {
		t.Fatalf("应生成 2 个工具，实际 %d", len(tools))
	}
	if tools[0].Name != "github.create_issue" || tools[1].Name != "github.list_issues" {
		t.Fatalf("生成工具名称错误: %+v", tools)
	}
	if tools[0].ToolType != "http" || tools[0].Enabled != 1 {
		t.Fatalf("生成工具应为启用的 http 工具: %+v", tools[0])
	}
}

func TestImportPluginManifestRejectsInvalidManifest(t *testing.T) {
	s := NewPluginService(newTestDB(t))
	_, err := s.ImportManifest(userA, model.PluginManifest{Name: "bad", Version: "1.0.0"})
	assertBizCode(t, err, common.CodeBadRequest)
}

func TestImportPluginManifestPreservesAuthAndToolSpec(t *testing.T) {
	s := NewPluginService(newTestDB(t))
	manifest := model.PluginManifest{
		Name:    "linear",
		Version: "1.0.0",
		Auth: model.PluginManifestAuth{
			Type:   "api_key",
			Fields: []string{"LINEAR_API_KEY"},
		},
		Tools: []model.PluginManifestTool{
			{
				Name:    "list_issues",
				Method:  "GET",
				URL:     "https://api.linear.app/graphql",
				Headers: map[string]string{"Authorization": "Bearer {{LINEAR_API_KEY}}"},
				Params:  []model.PluginManifestParam{{Name: "teamId", Type: "string", Required: true}},
			},
		},
	}

	_, err := s.ImportManifest(userA, manifest)
	if err != nil {
		t.Fatalf("导入 manifest 应成功: %v", err)
	}

	var tool model.Tool
	if err := pluginDB(s).Where("name = ?", "linear.list_issues").First(&tool).Error; err != nil {
		t.Fatalf("应生成工具: %v", err)
	}
	var config map[string]any
	if err := json.Unmarshal([]byte(tool.Config), &config); err != nil {
		t.Fatalf("工具 config 应是 JSON: %v", err)
	}
	if config["method"] != "GET" {
		t.Fatalf("method 应保留为 GET，实际 %+v", config)
	}
	auth := config["auth"].(map[string]any)
	if auth["type"] != "api_key" {
		t.Fatalf("auth 应保留: %+v", config)
	}
	source := config["source"].(map[string]any)
	if source["plugin"] != "linear" || source["tool"] != "list_issues" {
		t.Fatalf("source 应保留 plugin/tool: %+v", config)
	}
}
