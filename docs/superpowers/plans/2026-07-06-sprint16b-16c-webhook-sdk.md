# Sprint 16B/16C Webhook 与 SDK 实现计划

> **面向 AI 代理的工作者：** 必需子技能：使用 superpowers:subagent-driven-development（推荐）或 superpowers:executing-plans 逐任务实现此计划。步骤使用复选框（`- [ ]`）语法来跟踪进度。

**目标：** 完成 Webhook 外部触发能力，并补齐 OpenAPI/SDK 生成入口。

**架构：** Go 后端新增 Webhook endpoint/event 私有资源，公开 trigger endpoint 使用 HMAC 签名校验后触发 Workflow。SDK 不手写业务逻辑，使用 OpenAPI spec + 脚本生成 TypeScript/Python 客户端，保持后续 API 演进可维护。

**技术栈：** Go/Gin/GORM/MySQL、HMAC-SHA256、Vue3/TypeScript、OpenAPI 3.0、openapi-generator。

---

## Tasks

### 任务 1：Webhook 后端服务

**文件：**
- 创建：`ai-workspace-backend/internal/model/webhook.go`
- 创建：`ai-workspace-backend/internal/service/webhook.go`
- 修改：`ai-workspace-backend/internal/repository/private_resources.go`
- 测试：`ai-workspace-backend/internal/service/webhook_test.go`

- [ ] 编写失败测试：签名校验成功触发 workflow、签名错误拒绝并记录失败事件、无效 target 拒绝。
- [ ] 运行：`go test ./internal/service -run TestWebhook -count=1`，预期失败。
- [ ] 实现 service/repository/model。
- [ ] 重跑目标测试通过。

### 任务 2：Webhook API、迁移与前端

**文件：**
- 创建：`ai-workspace-backend/internal/handler/webhook.go`
- 修改：`ai-workspace-backend/internal/router/router.go`
- 修改：`ai-workspace-backend/internal/router/register.go`
- 修改：`ai-workspace-backend/internal/service/deps.go`
- 创建：`ai-workspace-backend/migrations/000007_webhook.up.sql`
- 创建：`ai-workspace-backend/migrations/000007_webhook.down.sql`
- 修改：`ai-workspace/sql/init.sql`
- 创建：`ai-workspace-web/src/api/webhook.ts`
- 创建：`ai-workspace-web/src/api/__tests__/webhook.spec.ts`
- 创建：`ai-workspace-web/src/views/webhook/index.vue`
- 修改：`ai-workspace-web/src/router/index.ts`
- 修改：`ai-workspace-web/src/layout/navigation.ts`

- [ ] 编写前端 API 失败测试。
- [ ] 实现 API/page/route/nav。
- [ ] 运行后端和前端目标测试。

### 任务 3：OpenAPI 与 SDK

**文件：**
- 创建：`openapi/ai-workspace.v1.yaml`
- 创建：`scripts/generate-sdk.ps1`
- 创建：`scripts/generate-sdk.sh`
- 创建：`sdk/README.md`
- 创建：`ai-workspace-web/src/api/__tests__/sdk.spec.ts`

- [ ] 编写测试确认 OpenAPI spec 覆盖 plugin/webhook，并且 SDK 脚本引用 openapi-generator。
- [ ] 实现 spec 与脚本。
- [ ] 运行前端/脚本文本测试。

### 任务 4：文档、验证与提交

- [ ] 同步 README、CLAUDE、AGENTS 与子项目文档。
- [ ] 运行 `go test ./...`、`go vet ./...`、`pnpm exec vue-tsc --noEmit`、`pnpm test`、`pnpm build`。
- [ ] 隐私扫描。
- [ ] 提交：`feat: 完成 Sprint 16B 16C Webhook 与 SDK`
