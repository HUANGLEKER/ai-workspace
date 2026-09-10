# AI Workspace 资源与管理页面迁移实现计划


> 2026-09-10 核对：本计划的当前实现、已补齐事项和实际验证结果见 [文档待办执行记录](../../verification/2026-09-10-unfinished-tasks.md)。历史步骤的复选框保留原记录，不据此推断代码缺失或历史测试结果。

> **面向 AI 代理的工作者：** 必需子技能：使用 superpowers:subagent-driven-development 逐任务实现此计划。步骤使用复选框（`- [ ]`）语法跟踪进度。

**目标：** 将 Memory、Evaluation、Extensions、Observability、System、File 与 Profile 全部迁移到已批准的现代 Workspace，并在不改变现有 API、权限和业务能力的前提下完善竞态、错误、响应式与可访问性。

**架构：** 每个产品域继续保留现有路由和 API，以 `PageShell`、`PageHeader`、`AppTabs`、`ContentSection`、`SplitWorkspace`、`ContextPanel` 组织页面。页面请求通过小型、可测试的 presenter/controller 实现 latest-wins、卸载失效和独立 loading/error；mutation 使用白名单 DTO，并只在成功后推进 UI 状态。

**技术栈：** Vue 3、TypeScript、Vue Router、Vitest、Tailwind、现有 `src/components/ui` 原语与 Axios API 层。

---

## 文件结构

- `src/views/<domain>/index.vue`：域页面结构与既有功能编排。
- `src/views/<domain>/workspace.ts`：请求代次、选择/面板、DTO 与展示状态等可测试逻辑。
- `src/views/<domain>/__tests__/workspace.spec.ts`：纯状态和竞态测试。
- `src/views/<domain>/__tests__/*.page.spec.ts`：页面/API mock、可访问性和 mutation 测试。
- `src/layout/navigation.ts`、`src/router/index.ts`：仅在最后整合任务统一校正导航、权限和兼容路由。
- 根与 Web 的 `README.md`、`CLAUDE.md`、`AGENTS.md`：最终同步真实迁移状态。

### 任务 1：Memory 记忆工作区

**文件：** 修改 `ai-workspace-web/src/views/memory/index.vue`；创建 `workspace.ts`、`__tests__/workspace.spec.ts`、必要的页面测试。

- [ ] 先写失败测试，证明关键词/类型/status/分页乱序响应只接受最新请求，编辑后新建 payload 不携带 `id/createTime/userId`，面板切换不清空当前选择。
- [ ] 运行 `pnpm test -- src/views/memory/__tests__`，确认因 presenter/DTO 尚不存在而失败。
- [ ] 实现 `PageShell` + `PageHeader` + `StatStrip` + `SplitWorkspace`，列表承担搜索和筛选，详情/编辑进入 `ContextPanel`；移动端为全高抽屉，保留创建、编辑、禁用、删除、分页和危险确认。
- [ ] 加入 request generation、独立 error/retry、白名单 `{ title, content, memoryType, scopeType, scopeId?, importance?, confidence? }`，mutation 失败不伪成功。
- [ ] 运行定向测试、`vue-tsc --noEmit`、全量测试与 build，提交 `feat(web): 重构记忆中心工作区`。

### 任务 2：Evaluation 评测工作区

**文件：** 修改 `DatasetList.vue`、`ExperimentList.vue`、`ExperimentReport.vue`；创建 `workspace.ts` 与评测页面测试。

- [ ] 先写失败测试覆盖 dataset→cases latest-wins、实验列表独立错误、route id 变化重新加载报告、baseline compare 乱序隔离和 submitting 防重复。
- [ ] 确认红灯后，以 `AppTabs` 统一 Dataset / Experiment / Report 域内导航，Dataset 使用 `SplitWorkspace`，实验报告保留独立路由并以 `ContentSection` 展示指标、样本和 JSON。
- [ ] 将手写 modal/table 迁移到 `AppDialog`/`AppTable`，补真实 loading/error/empty/retry、移动端横向表格和焦点恢复；保留创建数据集、添加 case、运行实验、查看报告和 baseline 比较。
- [ ] 运行定向、类型、全量测试与 build，提交 `feat(web): 重构评测数据与实验工作区`。

### 任务 3：Extensions 扩展中心

**文件：** 修改 `tool/index.vue`、`plugin/index.vue`、`mcp/index.vue`、`webhook/index.vue`；创建 `views/extensions/workspace.ts` 与测试。业务实现阶段不改共享导航。

- [ ] 先写失败测试覆盖四类资源独立 loading/error/retry、latest-wins、Tool/MCP/Webhook 白名单 DTO、transport 切换清理不适用字段、Plugin manifest 校验、Webhook secret 不进入列表/日志展示。
- [ ] 确认红灯后为四条旧路由建立一致的扩展页头、`AppTabs`、筛选区、`ContentSection` 与按需 `ContextPanel`；不合并后端 API，不删除旧路由。
- [ ] 保留 Tool CRUD、Plugin Manifest 导入/删除、MCP SSE/stdio CRUD/测试及非管理员 stdio 限制、Webhook endpoint/event/删除能力；事件具备分页或明确的当前页语义。
- [ ] 补移动端表单/长 Manifest/卡片操作、危险确认、焦点恢复和 mutation rejection 收敛。
- [ ] 运行定向、API、类型、全量测试与 build，提交 `feat(web): 统一扩展中心工作区`。

### 任务 4：Observability 观测工作区

**文件：** 修改 `observability/index.vue`、`monitor/index.vue`、必要时 `UsageBar.vue`；创建 `views/observability/workspace.ts` 与测试。

- [ ] 先写失败测试覆盖共享时间/模块/status 筛选、summary/ranking/calls/audit/pricing 独立请求状态、分页 latest-wins、Monitor 自动刷新防重入与卸载失效。
- [ ] 确认红灯后建立 Overview / Calls / Cost / Audit / Monitor 视图；`/monitor` 仍需管理员权限，普通用户不得通过 UI 或路由访问。
- [ ] 使用 `StatStrip`、紧凑表格和 `ContextPanel` 展示 request/trace 详情；部分接口失败只影响对应 section，价格编辑仅管理员可见且 API key/敏感信息不回显。
- [ ] Monitor 的 health 与 machine metrics 独立错误/重试，自动刷新不重叠，卸载后不写状态。
- [ ] 运行定向、API、权限、类型、全量测试与 build，提交 `feat(web): 重构调用观测与系统监控`。

### 任务 5：System 管理工作台

**文件：** 修改 `system/user/index.vue`、`system/model/index.vue`、`system/job/index.vue`；创建 `system/workspace.ts` 与测试。

- [ ] 先写失败测试覆盖三类资源独立 latest-wins/error/retry、User 密码空值不覆盖、Model API key 不回填且空值不覆盖、Job task/log tabs 独立状态与重复 action 防护。
- [ ] 确认红灯后统一 User / Model / Job 管理页头、紧凑筛选表格、详情/编辑 `ContextPanel`；保留所有 `requiresAdmin` 路由语义。
- [ ] 所有新增/更新 payload 使用白名单；secret 只允许显式新值写入；启停、删除、立即运行、清日志有 busy/confirm，失败不刷新成伪成功。
- [ ] Job 日志与任务分页互不覆盖，cron/handler 采用现有后端约束校验，不虚构规则。
- [ ] 运行定向、路由权限、类型、全量测试与 build，提交 `feat(web): 统一系统管理工作台`。

### 任务 6：File 文件中心

**文件：** 修改 `file/index.vue`；创建 `file/workspace.ts` 与测试。

- [ ] 先写失败测试覆盖搜索/分页/上传刷新乱序、下载 URL 失败、删除后页码收敛、上传 accept 与既有契约一致。
- [ ] 确认红灯后使用现代 PageShell/Header/Toolbar/StatStrip/ContentSection，保留上传、搜索、分页、下载、删除和类型展示。
- [ ] 窄屏使用可滚动表格或资源列表，上传/下载/删除有真实 busy/error 状态；签名 URL 不持久化，不在日志中输出。
- [ ] 运行定向、类型、全量测试与 build，提交 `feat(web): 重构文件资源中心`。

### 任务 7：Profile 个人设置

**文件：** 修改 `profile/index.vue`；创建 `profile/workspace.ts` 与测试。

- [ ] 先写失败测试覆盖 auth store 更新不覆盖 dirty form、保存/头像上传独立 busy、头像类型/5MB 校验、密码确认与关闭重置。
- [ ] 确认红灯后使用标准 PageShell/Header 与双栏 ContentSection；头像、资料、账号状态和密码修改在移动端完整可达。
- [ ] 保存成功后才同步 store，失败保留输入；密码使用 AppDialog 并保持强制改密/401 流程不变。
- [ ] 运行定向、auth 相关、类型、全量测试与 build，提交 `feat(web): 重构个人设置页面`。

### 任务 8：导航、文档与全量验收

**文件：** 按需修改 `layout/navigation.ts`、`router/index.ts` 及测试；同步根 `README.md`、`CLAUDE.md`、`AGENTS.md` 与 Web `CLAUDE.md`、`AGENTS.md`。

- [ ] 先写/更新失败测试，确认 Extensions、Evaluation、Observability、System 的 DomainNav 与旧路由可达，admin 页面仍由导航可见性和路由守卫双重保护，Profile 继续由用户菜单进入。
- [ ] 仅做必要导航整合，不改变公开 API；文档准确声明第二阶段页面已迁移，并区分仍未完成的全站可访问性/视觉验收事项。
- [ ] 校验根与 Web 同目录 CLAUDE/AGENTS 完全一致，引用路径存在，过时术语和私密文件无命中。
- [ ] 运行 `pnpm run openapi:check`、`pnpm exec vue-tsc --noEmit`、`pnpm test`、`pnpm build`、`git diff --check`。
- [ ] 提交 `docs(web): 同步资源与管理页面迁移状态`，随后执行整体规格和代码质量审查。

## 计划自检

- 规格覆盖：七个用户指定域和最终导航/文档验收均有独立任务。
- 类型一致：所有页面统一使用 request generation、白名单 DTO、ContextPanel 和既有 UI 原语，不引入第二套 store。
- 范围约束：不改业务语义、不直接暴露 FastAPI、不移除旧路由、不伪造后端状态；后端仅在发现真实契约缺口时另行列明消费者并按跨服务规则变更。
