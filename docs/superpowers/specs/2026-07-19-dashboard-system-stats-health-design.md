# Dashboard 全系统用量与服务状态修复设计

## 背景与根因

Dashboard 的“服务状态”来自 `DashboardService.GetWorkspace` 中的硬编码数组：MySQL 固定为 `UP`，其余固定为 `UNKNOWN`。前端随后把所有非 `DOWN` 状态统一展示为“状态未探测”，因此该区域没有真实探测能力。

Dashboard 的现有 `/api/dashboard/stats` 按当前用户统计，适合普通用户，但管理员首页需要全系统用量。Token 统计当前只读取普通 Chat 的 `chat_message.token_count`，没有覆盖已经统一记录到 `llm_call_log` 的 RAG、Agent、Agent Team 和 Workflow 调用。

## 目标行为

- 普通用户继续通过 `GET /api/dashboard/stats` 查看个人范围统计。
- 管理员通过新增的 `GET /api/dashboard/system-stats` 查看全系统统计。
- `system-stats` 仅允许管理员访问，非管理员保持现有 403 语义。
- 全系统统计包含今日会话数、知识库数、文档数、文件数、累计 Token 和今日 Token。
- 全系统 Token 以 `llm_call_log.prompt_tokens + completion_tokens` 为统一数据源，覆盖所有已记录的 LLM 调用类型。
- 管理员 Dashboard 展示 MySQL、Redis、FastAPI、MinIO、MeiliSearch 的真实 `UP`/`DOWN` 探测结果。
- 普通用户不展示系统依赖服务状态。
- 任何探测或统计请求失败时显示已有的部分加载错误提示，不伪造 `UP`、`UNKNOWN` 或 `0`。

## API 与权限设计

在管理员路由组新增：

```text
GET /api/dashboard/system-stats
```

响应继续使用标准 `code/message/data` 包装，`data` 复用 `DashboardStats`：

```json
{
  "todaySessions": 12,
  "kbCount": 8,
  "docCount": 42,
  "fileCount": 15,
  "tokenTotal": 123456,
  "todayTokens": 4567
}
```

该接口注册在 `AdminRequired()` 保护的路由组中。现有 `/api/dashboard/stats` 的路径、响应和个人归属语义不变。

## 后端设计

### 全系统资源统计

`DashboardRepository` 增加显式的全系统统计方法。全系统查询不使用 `OwnedScope`，方法命名必须体现 system/global 范围，避免调用者误用。

`DashboardService.GetSystemStats()` 编排这些 repository 查询。Token 通过 Usage repository 从 `llm_call_log` 聚合：累计值不限制日期，今日值使用本地零点区间 `[start, end)`。只汇总已经持久化的真实 token，不从内容长度估算。

### 服务健康探测

`MonitorService` 增加数据库依赖，并通过底层 `sql.DB.PingContext` 探测 MySQL。现有 Redis PING、FastAPI `/health`、MinIO live health 和 MeiliSearch `/health` 探测保持不变。返回结果不暴露凭据；Dashboard 只消费服务名称、状态、延迟和安全消息。

`DashboardWorkspace.systemStatus` 的硬编码赋值被移除。字段暂时保留为空数组以维持现有响应兼容性，真实状态统一由管理员接口 `/api/monitor/health` 提供，避免两套健康事实源。

## 前端设计

`src/api/dashboard.ts` 新增 `getDashboardSystemStats()`，请求 `/dashboard/system-stats`。Dashboard 根据 `authStore.isAdmin` 选择系统统计或个人统计。

管理员加载时并行请求统计、workspace 和 `/monitor/health`；普通用户只请求个人统计和 workspace。服务状态区域仅对管理员展示。前端将 `ServiceHealth` 映射为现有卡片视图：`UP` 显示“正常”与成功样式，`DOWN` 显示“异常”与危险样式，不再把 `UP` 降级成“状态未探测”。

统计或健康请求拒绝时保留 `null`/空状态并显示部分加载错误，不把失败结果渲染为零。

## OpenAPI

在 `openapi/ai-workspace.v1.yaml` 增加 `/dashboard/system-stats` 路径，复用 Dashboard 统计 schema，并标明 bearer auth 与管理员权限。`/monitor/health` 的响应 schema 补充 MySQL 作为可能的服务项不需要修改结构。

## 测试

- Repository 测试：证明 system 方法不应用用户过滤，统计所有会话、知识库、文档和文件。
- Usage repository/service 测试：证明全系统累计与今日 Token 来自 `llm_call_log`，包含不同调用类型且日期边界正确。
- Handler/router 测试：管理员可访问 `/dashboard/system-stats`，普通用户被拒绝。
- Monitor 测试：MySQL Ping 成功映射 `UP`，失败映射 `DOWN`；既有 Redis/HTTP 探测仍保留。
- 前端 API 测试：请求新管理员路径。
- Dashboard 视图模型测试：真实 `UP`/`DOWN` 映射正确。
- Dashboard 页面测试：管理员请求系统统计与健康接口；普通用户请求个人统计且不显示服务状态；失败不显示伪造零值。
- 完成后运行 Go 与 Web 的相关定向测试、全量测试、类型检查、构建和 OpenAPI 检查。

## 范围与兼容性

本次不修改数据库 schema，不新增聚合表，不改变普通用户个人统计，不把健康探测目标或错误中的敏感配置返回给非管理员。AI Runtime 不读取 MySQL，跨服务边界保持不变。
