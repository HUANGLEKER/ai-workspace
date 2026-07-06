# Sprint 16A Plugin Manifest 实现计划

> **面向 AI 代理的工作者：** 必需子技能：使用 superpowers:subagent-driven-development（推荐）或 superpowers:executing-plans 逐任务实现此计划。步骤使用复选框（`- [ ]`）语法来跟踪进度。

**目标：** 实现 Plugin Manifest 导入，并自动生成现有 Tool Center 可用的私有 HTTP 工具。

**架构：** Go 后端新增 `plugin` 私有资源，`PluginService` 校验 manifest 并事务性创建 plugin + generated tools。前端新增插件管理页，作为 Tool Center 的平台化入口。FastAPI 不参与 16A。

**技术栈：** Go/Gin/GORM/MySQL migration、Vue3/TypeScript、Vitest、现有 Tool Center。

---

## 文件结构

- 创建 `ai-workspace-backend/internal/model/plugin.go`：Plugin model 与 manifest DTO。
- 修改 `ai-workspace-backend/internal/repository/private_resources.go`：新增 PluginRepository 和 tool 批量创建能力。
- 创建 `ai-workspace-backend/internal/service/plugin.go`：manifest 校验、plugin 导入、工具生成。
- 创建 `ai-workspace-backend/internal/handler/plugin.go`：插件列表、详情、导入、删除。
- 修改 `ai-workspace-backend/internal/router/router.go`、`internal/service/deps.go`、测试 helper。
- 创建 `ai-workspace-backend/migrations/000006_plugin.up.sql` / `.down.sql`，同步 `ai-workspace/sql/init.sql`。
- 创建 `ai-workspace-web/src/api/plugin.ts`、`src/views/plugin/index.vue`，修改路由。
- 更新 README、CLAUDE、AGENTS 与子项目文档。

## Tasks

### 任务 1：后端 Plugin 导入服务

**文件：**
- 创建：`ai-workspace-backend/internal/model/plugin.go`
- 创建：`ai-workspace-backend/internal/service/plugin.go`
- 修改：`ai-workspace-backend/internal/repository/private_resources.go`
- 修改：`ai-workspace-backend/internal/service/testutil_test.go`
- 测试：`ai-workspace-backend/internal/service/plugin_test.go`

- [ ] **步骤 1：编写失败测试**
  - `TestImportPluginManifestCreatesPluginAndTools`
  - `TestImportPluginManifestRejectsInvalidManifest`
  - `TestImportPluginManifestPreservesAuthAndToolSpec`

- [ ] **步骤 2：运行测试验证失败**
  - `go test ./internal/service -run TestImportPluginManifest -count=1`
  - 预期：构建失败或测试失败，因为 PluginService/model 尚不存在。

- [ ] **步骤 3：实现 model/repository/service**
  - `Plugin` 使用 `UserOwnedModel`。
  - `PluginManifest` 包含 `name/version/description/auth/tools/webhooks`。
  - 生成 Tool：`name=<plugin>.<tool>`，`tool_type=http`，`endpoint=url`，`enabled=1`，`config` JSON 含 method/auth/headers/params/plugin/source。

- [ ] **步骤 4：运行测试验证通过**
  - `go test ./internal/service -run TestImportPluginManifest -count=1`

### 任务 2：后端 API、迁移与路由

**文件：**
- 创建：`ai-workspace-backend/internal/handler/plugin.go`
- 修改：`ai-workspace-backend/internal/router/router.go`
- 修改：`ai-workspace-backend/internal/service/deps.go`
- 创建：`ai-workspace-backend/migrations/000006_plugin.up.sql`
- 创建：`ai-workspace-backend/migrations/000006_plugin.down.sql`
- 修改：`ai-workspace/sql/init.sql`

- [ ] **步骤 1：编写/扩展测试**
  - service/helper AutoMigrate 包含 Plugin。
  - 目标验证命令：`go test ./...`

- [ ] **步骤 2：实现 handler/router/migration**
  - `GET /api/plugin/list`
  - `GET /api/plugin/:id`
  - `POST /api/plugin/import`
  - `DELETE /api/plugin/:id`

- [ ] **步骤 3：运行后端验证**
  - `go test ./...`
  - `go vet ./...`

### 任务 3：前端 Plugin 页面

**文件：**
- 创建：`ai-workspace-web/src/api/plugin.ts`
- 创建：`ai-workspace-web/src/views/plugin/index.vue`
- 修改：`ai-workspace-web/src/router/index.ts`

- [ ] **步骤 1：编写 API 测试**
  - 在现有 API 测试模式下验证 plugin API path。

- [ ] **步骤 2：实现 API 和页面**
  - 列表展示 name/version/status/toolCount/createTime。
  - 导入 modal/textarea 接收 JSON manifest。
  - 删除插件。

- [ ] **步骤 3：运行前端验证**
  - `pnpm exec vue-tsc --noEmit`
  - `pnpm test`
  - `pnpm build`

### 任务 4：文档同步与提交

**文件：**
- 修改：`README.md`、`CLAUDE.md`、`AGENTS.md`
- 修改：`ai-workspace-backend/AGENTS.md`、`ai-workspace-backend/CLAUDE.md`
- 修改：`ai-workspace-web/AGENTS.md`、`ai-workspace-web/CLAUDE.md`

- [ ] **步骤 1：同步文档**
  - Sprint 路线图增加 Sprint 16A。
  - API 与数据库表增加 Plugin Manifest 描述。

- [ ] **步骤 2：完整验证**
  - `go test ./...`
  - `go vet ./...`
  - `pnpm exec vue-tsc --noEmit`
  - `pnpm test`
  - `pnpm build`

- [ ] **步骤 3：提交**
  - `git add ...`
  - `git commit -m "feat: 完成 Sprint 16A 插件清单导入"`
