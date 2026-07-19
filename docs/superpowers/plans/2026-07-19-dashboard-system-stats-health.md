# Dashboard 全系统用量与健康状态修复实现计划

> **面向 AI 代理的工作者：** 必需子技能：使用 superpowers:subagent-driven-development（推荐）或 superpowers:executing-plans 逐任务实现此计划。步骤使用复选框（`- [ ]`）语法来跟踪进度。

**目标：** 新增管理员专用 `/api/dashboard/system-stats`，展示全系统真实资源用量，并让管理员 Dashboard 展示真实依赖健康状态。

**架构：** Go Gateway 在管理员路由组暴露独立统计接口，Dashboard repository 提供显式全局计数，Usage repository 从 `llm_call_log` 聚合全系统 Token。Monitor service 注入数据库探针并成为唯一健康事实源；Vue Dashboard 根据角色选择个人/系统统计，并仅为管理员加载 `/monitor/health`。

**技术栈：** Go、Gin、GORM、MySQL、Vue 3、TypeScript、Pinia、Vitest 4、OpenAPI、pnpm

---

## 文件结构

- 修改：`ai-workspace-backend/internal/repository/dashboard.go`，增加全系统资源计数。
- 修改：`ai-workspace-backend/internal/repository/usage.go`，增加 `llm_call_log` 全系统 Token 聚合。
- 修改：`ai-workspace-backend/internal/service/usage.go`，暴露带本地日期边界的全系统 Token 汇总。
- 修改：`ai-workspace-backend/internal/service/dashboard.go`，编排 `GetSystemStats` 并移除硬编码状态。
- 修改：`ai-workspace-backend/internal/service/dashboard_test.go`，覆盖全系统统计结果与空状态兼容。
- 修改：`ai-workspace-backend/internal/service/monitor.go`、`monitor_test.go`、`deps.go`，注入并测试 MySQL Ping。
- 修改：`ai-workspace-backend/internal/handler/dashboard.go`、`internal/router/register.go`、`internal/router/router.go`，增加管理员 Handler 与路由。
- 创建：`ai-workspace-backend/internal/router/dashboard_admin_test.go`，验证管理员权限边界。
- 修改：`ai-workspace-web/src/api/dashboard.ts`、`src/api/__tests__/sdk.spec.ts`，增加系统统计客户端契约。
- 修改：`ai-workspace-web/src/views/dashboard/dashboard.ts`、`index.vue` 和相关测试，按角色加载并展示真实健康状态。
- 修改：`openapi/ai-workspace.v1.yaml`，声明新管理员接口。

### 任务 1：全系统统计 repository 与 service

**文件：**
- 修改：`ai-workspace-backend/internal/repository/dashboard.go`
- 修改：`ai-workspace-backend/internal/repository/usage.go`
- 修改：`ai-workspace-backend/internal/service/usage.go`
- 修改：`ai-workspace-backend/internal/service/dashboard.go`
- 修改：`ai-workspace-backend/internal/service/dashboard_test.go`

- [ ] **步骤 1：编写失败测试**

在 `dashboard_test.go` 使用 sqlite 测试数据库写入两个不同用户的 Chat session、KB、文档、文件和不同类型的 `LLMCallLog`，调用 `GetSystemStats()` 后断言所有资源均被累计，且 Token 等于所有日志的 prompt/completion 之和。另加测试断言 `GetWorkspace()` 返回空 `systemStatus`，不再包含硬编码占位值。

- [ ] **步骤 2：运行测试验证失败**

运行：`go test ./internal/service -run 'TestDashboardSystemStats|TestDashboardWorkspaceDoesNotInventHealth' -count=1`

预期：FAIL，`GetSystemStats` 和 repository 全局方法尚不存在，或 workspace 仍返回硬编码状态。

- [ ] **步骤 3：实现全系统计数与 Token 聚合**

在 `DashboardRepository` 增加并实现：

```go
CountAllTodaySessions(start time.Time) (int64, error)
CountAllKnowledgeBases() (int64, error)
CountAllDocuments() (int64, error)
CountAllFiles() (int64, error)
```

在 `UsageRepository` 增加并实现：

```go
SystemTokens(start, end time.Time) (total int64, today int64, err error)
```

查询 `llm_call_log` 的 `prompt_tokens + completion_tokens`；`total` 聚合所有记录，`today` 限制 `create_time >= start AND create_time < end`。

在 `UsageService` 增加：

```go
func (s *UsageService) SystemTotals() (total int64, today int64, err error)
```

该方法使用 `dayBounds(time.Now())` 生成本地日期边界并调用 repository。

在 `DashboardService` 增加 `GetSystemStats()`，依次调用全局计数与 `UsageSvc.SystemTotals()`；删除 `GetWorkspace` 末尾的硬编码 `SystemStatus` 赋值。

- [ ] **步骤 4：运行定向测试验证通过**

运行：`go test ./internal/service ./internal/repository -run 'Dashboard|SystemTokens' -count=1`

预期：PASS。

### 任务 2：管理员路由与 OpenAPI 契约

**文件：**
- 修改：`ai-workspace-backend/internal/handler/dashboard.go`
- 修改：`ai-workspace-backend/internal/router/register.go`
- 修改：`ai-workspace-backend/internal/router/router.go`
- 创建：`ai-workspace-backend/internal/router/dashboard_admin_test.go`
- 修改：`openapi/ai-workspace.v1.yaml`

- [ ] **步骤 1：编写失败的管理员路由测试**

使用现有 JWT 测试辅助构造普通用户与管理员请求：

```go
GET /api/dashboard/system-stats
```

断言无 token 返回 401、普通用户返回 403、管理员请求能进入 Handler（测试中注入可用 Dashboard service 后返回 200）。

- [ ] **步骤 2：运行测试验证失败**

运行：`go test ./internal/router -run TestDashboardSystemStatsRequiresAdmin -count=1`

预期：FAIL，路由尚未注册或权限语义不符合预期。

- [ ] **步骤 3：实现 Handler 与管理员路由**

新增 `DashboardSystemStats(c *gin.Context)` 调用 `DashboardSvc.GetSystemStats()`。新增 `registerDashboardAdminRoutes`：

```go
func registerDashboardAdminRoutes(rg *gin.RouterGroup) {
    rg.GET("/dashboard/system-stats", handler.DashboardSystemStats)
}
```

在 `router.Setup` 的 `admin := api.Group("", middleware.JWTAuth(), middleware.AdminRequired())` 后注册。OpenAPI 增加 `/api/dashboard/system-stats`，响应复用 `DashboardStatsResponse`，并声明 bearer auth 与管理员说明。

- [ ] **步骤 4：运行权限和契约测试**

运行：

```bash
go test ./internal/router ./internal/handler -run 'DashboardSystemStats' -count=1
cd ../ai-workspace-web && pnpm run openapi:check
```

预期：权限测试 PASS，OpenAPI 检查退出码 0。

### 任务 3：MySQL 真实健康探测

**文件：**
- 修改：`ai-workspace-backend/internal/service/monitor.go`
- 修改：`ai-workspace-backend/internal/service/monitor_test.go`
- 修改：`ai-workspace-backend/internal/service/deps.go`

- [ ] **步骤 1：编写失败测试**

为 Monitor 构造可控 `DatabasePinger` fake，分别返回 nil 与错误，断言 `GetServiceHealth()` 包含名为 `MySQL` 的 `UP`/`DOWN` 项；DOWN 消息只包含安全错误文本，不包含 DSN。

- [ ] **步骤 2：运行测试验证失败**

运行：`go test ./internal/service -run 'TestMonitorHealthIncludesMySQL|TestMonitorHealthReportsMySQLDown' -count=1`

预期：FAIL，Monitor 尚未接受数据库探针且结果中没有 MySQL。

- [ ] **步骤 3：实现数据库探针**

定义最小接口：

```go
type DatabasePinger interface {
    PingContext(context.Context) error
}
```

`NewMonitorService` 接收该接口，`GetServiceHealth` 首项调用 `checkDatabase()`。生产装配从 `database.DB.DB()` 获取底层 `*sql.DB` 并注入；获取失败时注入返回该错误的不可用探针，禁止伪造健康。

- [ ] **步骤 4：运行 Monitor 测试**

运行：`go test ./internal/service -run 'Monitor|ServiceHealth' -count=1`

预期：PASS，MySQL 与既有 Redis/FastAPI/MinIO/MeiliSearch 均有覆盖。

### 任务 4：前端管理员统计与健康状态

**文件：**
- 修改：`ai-workspace-web/src/api/dashboard.ts`
- 修改：`ai-workspace-web/src/api/__tests__/sdk.spec.ts`
- 修改：`ai-workspace-web/src/views/dashboard/dashboard.ts`
- 修改：`ai-workspace-web/src/views/dashboard/index.vue`
- 修改：`ai-workspace-web/src/views/dashboard/__tests__/dashboard.spec.ts`
- 修改：`ai-workspace-web/src/views/dashboard/__tests__/dashboard.page.spec.ts`

- [ ] **步骤 1：编写失败的 API 与视图模型测试**

断言 `getDashboardSystemStats()` 请求 `/dashboard/system-stats`。把服务映射测试改为：`UP -> 正常/success`、`DOWN -> 异常/danger`，并使用 `ServiceHealth.name` 生成稳定 key。

- [ ] **步骤 2：编写失败的页面行为测试**

管理员场景断言调用 `getDashboardSystemStats` 与 `getServiceHealth`，不调用 `getDashboardStats`，并显示真实全系统数值和“正常/异常”；普通用户场景断言只调用个人 stats，不调用管理员接口/健康接口，且不渲染服务状态卡。健康请求失败时断言出现“部分工作台数据暂时不可用”，且不出现伪造的状态项。

- [ ] **步骤 3：运行测试验证失败**

运行：

```bash
pnpm exec vitest run src/views/dashboard/__tests__/dashboard.spec.ts src/views/dashboard/__tests__/dashboard.page.spec.ts src/api/__tests__/sdk.spec.ts
```

预期：FAIL，新 API、角色分流和真实状态映射尚未实现。

- [ ] **步骤 4：实现最小前端改动**

在 Dashboard API 增加：

```ts
export const getDashboardSystemStats = () =>
  request.get<unknown, DashboardStats>('/dashboard/system-stats')
```

Dashboard 页根据 `authStore.isAdmin` 选择 stats loader；仅管理员把 `getServiceHealth()` 加入并行加载。用独立 `healthLoading/healthError` 结果或统一 settled 结果收敛错误。服务卡加 `v-if="authStore.isAdmin"`，`mapDashboardService` 接收 `ServiceHealth` 并保留真实 UP/DOWN。

- [ ] **步骤 5：运行定向测试与类型检查**

运行：

```bash
pnpm exec vitest run src/views/dashboard/__tests__/dashboard.spec.ts src/views/dashboard/__tests__/dashboard.page.spec.ts src/api/__tests__/sdk.spec.ts
pnpm exec vue-tsc --noEmit
```

预期：全部 PASS，类型检查退出码 0。

### 任务 5：完整验证与提交

**文件：**
- 验证：`ai-workspace-backend/`
- 验证：`ai-workspace-web/`
- 验证：`openapi/ai-workspace.v1.yaml`

- [ ] **步骤 1：格式化并验证 Go**

运行：

```bash
gofmt -l .
go vet ./...
go test ./...
go build ./...
```

预期：`gofmt -l .` 无输出，其余退出码 0。

- [ ] **步骤 2：验证 Web**

运行：

```bash
pnpm run openapi:check
pnpm exec vue-tsc --noEmit
pnpm test
pnpm build
```

预期：全部退出码 0，无失败测试。

- [ ] **步骤 3：检查范围**

运行：

```bash
git diff --check
git status --short
git diff --stat
```

预期：没有空白错误或任务范围外修改。

- [ ] **步骤 4：提交**

```bash
git add ai-workspace-backend ai-workspace-web openapi/ai-workspace.v1.yaml docs/superpowers/plans/2026-07-19-dashboard-system-stats-health.md
git commit -m "fix(dashboard): 修复系统用量与服务状态"
```
