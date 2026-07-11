# Dashboard 工作台聚合接口实现计划

> **面向 AI 代理的工作者：** 必需子技能：使用 `superpowers:subagent-driven-development`（推荐）或 `superpowers:executing-plans` 逐任务实现此计划。步骤使用复选框（`- [ ]`）语法来跟踪进度。

**目标：** 提供当前用户隔离的 Dashboard 工作台聚合数据，支持核心 KPI、最近工作、时间线与真实依赖状态。

**架构：** 保留 `/dashboard/stats` 兼容；新增 `/dashboard/workspace` 调用 DashboardService，由 repository 按资源归属查询。依赖健康复用 MonitorService，无法独立探测的状态明确返回 `UNKNOWN`。

**技术栈：** Go、Gin、GORM、Vue 3、TypeScript、Vitest。

---

### 任务 1：定义聚合响应并添加失败测试

**文件：**
- 创建：`ai-workspace-backend/internal/service/dashboard_test.go`
- 修改：`ai-workspace-backend/internal/service/dashboard.go`

- [ ] 编写 fake repository 测试，断言聚合结果只包含传入用户的最近资源、四项 KPI 与稳定的状态 key。
- [ ] 运行 `go test ./internal/service -run DashboardWorkspace`，预期因 `GetWorkspace` 未定义而失败。
- [ ] 实现 `DashboardWorkspace`、`RecentWorkItem`、`ActivityItem` 和 `GetWorkspace(userID)`。
- [ ] 重跑同一命令，预期 PASS。

### 任务 2：扩展 repository 和路由契约

**文件：**
- 修改：`ai-workspace-backend/internal/repository/dashboard.go`
- 修改：`ai-workspace-backend/internal/handler/dashboard.go`
- 修改：`ai-workspace-backend/internal/router/register.go`
- 修改：`ai-workspace-web/src/api/dashboard.ts`

- [ ] 编写 handler/route 契约测试，覆盖认证用户可读取 `/api/dashboard/workspace`。
- [ ] 实现按 `user_id` / `create_by` 归属查询的最近资源、Agent 数量和启用模型状态。
- [ ] 注册 `GET /dashboard/workspace` 并更新前端类型与客户端。
- [ ] 运行 Go service/router 测试和 `pnpm run openapi:check`。
