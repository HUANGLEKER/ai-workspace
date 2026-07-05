# Cost Observability 基础版实现计划

> **面向 AI 代理的工作者：** 必需子技能：使用 superpowers:subagent-driven-development（推荐）或 superpowers:executing-plans 逐任务实现此计划。步骤使用复选框（`- [ ]`）语法来跟踪进度。

**目标：** 增加 LLM 调用日志与成本基础统计，为 AI Workspace v2.0 的 Cost Center 打底。

**架构：** Go 后端管理 `llm_call_log` 与 `model_price`，提供记录、分页、聚合 API；前端新增 Observability 页面消费这些 API。FastAPI 仍不读 MySQL，真实调用点后续通过 Go 后端 service 接入记录能力。

**技术栈：** Go 1.23 + Gin + GORM + MySQL migration；Vue 3 + TypeScript + Tailwind 4 + Vitest。

---

### 任务 1：后端观测模型与服务

**文件：**
- 创建：`ai-workspace-backend/internal/model/observability.go`
- 创建：`ai-workspace-backend/internal/service/observability_test.go`
- 创建：`ai-workspace-backend/internal/service/observability.go`

- [ ] **步骤 1：编写失败的 service 测试**

测试 `RecordCall` 成本计算、用户隔离分页、按日期/模型/模块聚合。

- [ ] **步骤 2：运行测试验证失败**

运行：`go test ./internal/service -run Observability -count=1`
预期：FAIL，提示 `NewObservabilityService` 或模型未定义。

- [ ] **步骤 3：实现最小模型与 service**

新增 `LLMCallLog`、`ModelPrice`、`ObservabilityService`，只实现测试覆盖的行为。

- [ ] **步骤 4：运行测试验证通过**

运行：`go test ./internal/service -run Observability -count=1`
预期：PASS。

### 任务 2：后端 API 与迁移

**文件：**
- 创建：`ai-workspace-backend/internal/handler/observability.go`
- 修改：`ai-workspace-backend/internal/service/deps.go`
- 修改：`ai-workspace-backend/internal/router/register.go`
- 修改：`ai-workspace-backend/internal/router/router.go`
- 创建：`ai-workspace-backend/migrations/000002_observability.up.sql`
- 创建：`ai-workspace-backend/migrations/000002_observability.down.sql`
- 修改：`ai-workspace/sql/init.sql`

- [ ] **步骤 1：注册 service 单例与路由**

新增 `/api/observability/calls/page`、`/api/observability/cost/summary`、`/api/observability/prices`。

- [ ] **步骤 2：新增 migration**

创建 `llm_call_log` 与 `model_price`，字段与 GORM model 对齐。

- [ ] **步骤 3：同步 init.sql**

把两张表加入 Docker 首次初始化快照。

### 任务 3：前端 API、导航和页面

**文件：**
- 创建：`ai-workspace-web/src/api/observability.ts`
- 创建：`ai-workspace-web/src/api/__tests__/observability.spec.ts`
- 修改：`ai-workspace-web/src/layout/navigation.ts`
- 修改：`ai-workspace-web/src/router/index.ts`
- 创建：`ai-workspace-web/src/views/observability/index.vue`

- [ ] **步骤 1：编写失败的 API 契约测试**

测试分页、聚合、价格列表路径。

- [ ] **步骤 2：运行测试验证失败**

运行：`pnpm test src/api/__tests__/observability.spec.ts`
预期：FAIL，提示模块不存在。

- [ ] **步骤 3：实现 API 封装与页面**

页面展示总调用数、总 token、总成本、平均延迟、日志表格。

- [ ] **步骤 4：运行测试验证通过**

运行：`pnpm test src/api/__tests__/observability.spec.ts`
预期：PASS。

### 任务 4：文档与验证

**文件：**
- 修改：`README.md`
- 修改：`CLAUDE.md`
- 修改：`AGENTS.md`
- 修改：`ai-workspace-backend/AGENTS.md`
- 修改：`ai-workspace-web/AGENTS.md`

- [ ] **步骤 1：同步 v2 状态**

记录 Cost / LLM Call Log 基础版的 API、表和页面入口。

- [ ] **步骤 2：运行验证**

运行后端 service 测试、前端 API 测试，以及可承受的格式/编译检查。
