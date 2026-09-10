# 文档待办核对与执行记录

核对日期：2026-09-10。范围为 `docs/` 中的 44 份设计、实现计划和运维文档，并结合当前实现与测试判断状态。历史计划中未勾选的步骤不等同于代码缺失；历史提交和红灯记录不作推断。

## 本轮补齐的实现

| 文档任务 | 核对结果与本轮处理 |
|---|---|
| P0-2 Workflow 任务 1—9、consumer 生产装配计划 | Gateway、Runtime、migration 和生产启停代码已存在；本轮复验，并增加独立 consumer 恢复测试。 |
| P0-2 Workflow 任务 10 | 补齐启动、快照、步骤、取消、事件、审批、运行分页及已停用重试入口的 OpenAPI 契约，扩展契约门禁。 |
| P0-2 Workflow 任务 11 | 启动发送 `Idempotency-Key`，消费 `202` 受理响应；增加带鉴权和 `Last-Event-ID` 的 GET SSE。 |
| P0-2 Workflow 任务 12 | 保存未确认请求的键和输入；事件去重；断线 REST 回退及重连；终态关闭连接；通过 URL 的 runId 在刷新后恢复；屏蔽 UNKNOWN 的普通重放。 |
| P0-2 Workflow 任务 13 | 新增取消与成功提交并发、等待和审批后换 consumer 恢复测试，重复运行 20 次；执行真实 MySQL migration 升降级。 |
| 全站现代工作台、资源管理页面的浏览器验收 | 使用真实 Chrome 和隔离 API 测试数据，扫描 22 个页面的桌面、平板、手机布局，定位并修复共享控件缺陷。 |
| 中文界面计划的状态与错误展示 | 补齐 Workflow、审批、健康状态映射；运行步骤、表格和相关页面使用中文状态；翻译已知网络和超时错误。 |
| 后端加固计划的格式检查 | 工作区 Go 文件的换行格式已归一；`gofmt -l .` 无输出，未产生无关业务差异。 |

其他既有计划涉及的 migration 工具链、调用观测、Plugin/Webhook、API 门禁、Dashboard、欢迎提示词、KB 版本栅栏和 mTLS 实现均有对应代码；本轮通过三服务测试复核，不重复开发，也不追溯勾选无法证明的历史执行步骤。

## 契约与实现说明

- Go 继续拥有运行、步骤、审批和事件事实；浏览器只访问 `/api`。本轮未改变 Runtime 帧结构、数据库 schema、认证归属或模型调用边界。
- 部分持久化事件实际没有 `status`，所以公开事件类型和 OpenAPI 将该字段标为可选；未知事件触发 REST 刷新，不推测其载荷含义。
- GET 事件和既有 POST token 流共用增量 UTF-8/行解析。POST 的 token、旁路 metadata 和 `[DONE]` 语义保留，并修复 CRLF 结束帧识别。
- 未确认的启动请求按工作流保留原键及输入，切换工作流后仍可恢复；历史运行选择使用独立代次，迟到响应不能覆盖新选择。
- 共享 AppFormItem 为输入框、文本域和下拉框提供关联标签；独立下拉框提供名称；表格区域支持键盘聚焦；按钮、标签、页签和深色欢迎页提高文字对比度。
- Chat/RAG 手机会话列表默认收起，通过已有 ContextPanel 展示；会话列表开关始终可达，避免固定宽度侧栏挤压正文或收起后无法重新展开。

## 已取得的验证证据

- Workflow 新增三类 Gateway 故障回归各重复 20 次：repository 和 service 均通过。
- Runtime：`uv sync --frozen` 成功；`unittest discover` 输出 `Ran 88 tests`、`OK`；应用导入输出 `routes: 20`。
- OpenAPI：YAML 解析成功，共 23 条路径；契约门禁覆盖 20 条关键路径、18 个 schema。
- 真实 MySQL 8.0：从 migration 1—13 基线注入模拟历史状态和重复步骤/审批，再执行 14 up、down、up，最终 `version=14 dirty=false`。
- migration 验证：SUCCESS→SUCCEEDED，CANCELED→CANCELLED，历史活跃状态→UNKNOWN/LEGACY_STATE_UNKNOWN；重复步骤和审批分别只保留一条有效记录；down 后保留 1 条事件归档，checkpoint 列移除；升级后的四张 Workflow 表与 `init.sql` 列结构差异为 0。
- Workflow Chrome 场景：丢失启动响应后两次 POST 使用相同键和相同输入；SSE 游标依次为 `0`、`2`；刷新只恢复快照、不新增 POST；UNKNOWN 的运行按钮禁用；对话框键盘焦点保持在内部，Escape 可关闭；三个尺寸无横向溢出或页面异常。

- Gateway：`gofmt -l .` 无输出；`go vet ./...`、`go test ./... -count=1`、`go build ./...` 均 exit 0，最终输出 `Gateway checks: PASS`。
- Web：契约门禁和 `vue-tsc --noEmit` exit 0；最终全量测试输出 `Test Files 56 passed (56)`、`Tests 417 passed (417)`；生产构建输出 `4112 modules transformed`、`built in 19.83s`，exit 0。
- 浏览器全站扫描：22 个页面 × 3 种尺寸 × 浅/深色主题，共 132 组检查。初次扫描发现的问题完成修复后，对受影响页面复查；最终无 axe WCAG A/AA 违规、页面异常或横向溢出。截图另行发现的手机会话侧栏挤压问题也纳入修复，不能以自动扫描替代视觉核对。
- 真实 MySQL 验证结束后，已删除本轮专用容器与临时凭据；未更改既有数据库。

浏览器报告归档：[浅色 66 组](2026-09-10-browser/light.json)、[深色 66 组](2026-09-10-browser/dark.json)、[Workflow 故障交互](2026-09-10-browser/workflow.json)。浅/深色报告以受影响页面的最终复查替换初扫结果，其余页面沿用本轮通过结果。截图抽查示例：[手机对话页](2026-09-10-browser/chat-mobile-dark.png)、[Workflow 恢复结果](2026-09-10-browser/workflow-desktop.png)。手机 Chat/RAG 另验证正文宽度至少 350px、打开会话列表及 Escape 关闭。

## 验收边界

- 浏览器检查使用隔离的模拟 API 数据，不调用外部 LLM，不等同于生产账号及全部真实业务数据的端到端验收。
- 所有页面的空态/基础布局与 Workflow 故障交互已有浏览器覆盖；真实业务数据才能触发的上传、审批权限差异、外部副作用和完整屏幕阅读器朗读，不能仅依据自动扫描宣称完成。
- 全站截图已生成，本轮进行了关键页面截图抽查；全部页面、全部状态的人工视觉验收和 mTLS Compose 联调未在本轮执行，仍需后续验收，不能将全部历史计划一律标为完成。
- 本轮没有提交或推送 Git；保留此前用户要求删除 Superpowers 技能的工作区变更。
