# 后端安全加固与架构重构设计

## 目标

在保持 Web → Go Gateway → AI Runtime 服务边界不变的前提下，修复后端评估报告中的全部已确认问题，并通过重构数据访问、认证、工作流状态机、异步任务和 FastAPI 调用边界，消除这些问题的共同根因。

## 范围

本次工作覆盖 `ai-workspace-backend`，并同步受影响的 `ai-workspace/sql/init.sql`、OpenAPI 契约、Web API 客户端和 AI Runtime 内部请求模型。用户已确认 migration 尚未发布，允许直接修正历史 migration。

不引入新的业务产品能力，不改变浏览器只能访问 `/api/*`、Go 不直接调用 LLM、FastAPI 不访问 MySQL等既有边界。

## 总体方案

采用“建立新边界、迁移消费者、删除旧入口”的方式实施。每一阶段保持可编译和可测试，避免一次性替换全部依赖。

1. 以 repository 接口作为唯一 MySQL 与资源归属入口。
2. 以认证版本和集中认证服务统一处理 JWT 生命周期。
3. 以显式状态转换和数据库条件更新实现 Workflow 并发安全。
4. 以持久化、幂等、可重试任务替代关键业务中的裸 goroutine。
5. 为普通 JSON、流式 SSE 和幂等调用定义不同的 FastAPI 策略。
6. 对公开入口、上传和错误输出建立统一安全边界。

## 数据访问与资源归属

Handler 只解析 HTTP 输入和认证上下文，不再引用 `database.DB`。Service 只依赖 repository 接口，不接触 `gorm.DB`、`Where`、`Transaction` 或归属列字面量。Repository 不再通过 `DB()` 暴露底层连接。

每类私有资源提供明确的 `GetOwned`、`ListOwned`、`UpdateOwned`、`DeleteOwned` API。跨资源操作由专用 repository 方法封装完整事务，而不是由 service 拼接多个写操作。Evaluation 根据 `target_type` 分派到 KB、Agent 或 Workflow repository 验证目标归属；未知类型直接拒绝。

## 数据库基线

由于 migration 尚未发布，直接修正历史文件：

- `000001_init` 作为完整初始 schema 的唯一所有者；
- 删除 `000002_observability` 中与初始 schema 重复的建表，或将其改为只包含 v1 未定义的增量；
- down 文件严格按外键反向顺序删除由对应版本创建的对象；
- model、migration、`ai-workspace/sql/init.sql` 的字段、索引、软删除和默认值保持一致；
- 增加 schema 静态一致性测试，并在可用环境中验证空库 up/down/up。

## 认证与密钥

用户表增加 `auth_epoch`。Access token 包含该版本，JWT 中间件在每次请求时通过缓存读取当前用户状态、角色和版本；缓存未命中时查询 repository。用户禁用、密码修改或角色变化时，在数据库事务中递增 `auth_epoch` 并失效认证缓存，使所有旧 token 立即不可用。

Access token 保持短有效期；刷新仍执行用户状态检查和旧 token 吊销。管理员权限使用服务端当前角色，不再信任 token 中长期静态角色。

生产模式启动时拒绝空值、已知默认值和低强度 JWT/字段加密密钥。JWT、字段加密、数据库和对象存储凭据必须独立配置。Webhook secret 使用现有 AES-256-GCM 组件加密落库，读取时只在验签边界解密。

## Workflow 状态机

审批权限由 `workflow_approval.approver_id` 决定，不再复用运行发起人归属。管理员代审若保留，必须作为显式策略并写审计日志。

审批处理由 repository 的单一事务方法完成：

1. 使用 `UPDATE ... WHERE status = 'PENDING'` 或行锁占有审批；
2. 检查当前用户是指定审批人；
3. 更新 Approval 状态；
4. 更新 Run 状态；
5. 任一步失败则整体回滚。

取消、重试和审批均使用合法状态转换表与 `RowsAffected` 检查，保证并发请求最多一个成功。

## 知识库和异步任务

Embedding build、知识库删除和外部索引清理由数据库任务记录驱动。任务包含业务幂等键、状态、尝试次数、最后错误和更新时间。执行器只对满足前置状态的记录进行条件更新，进程重启后可恢复未完成任务。

删除知识库时先进入删除中状态，阻止新 build 和旧任务写回；随后枚举文档，幂等清理 MinIO、ChromaDB、MeiliSearch 和数据库元数据，最终软删知识库。外部系统失败保留可诊断任务，不把资源错误标记为已完全删除。

## FastAPI 与 SSE

FastAPI 客户端分为三条调用路径：

- 非流式 JSON：仅传输错误和 502/503/504 重试一次；
- SSE Stream：默认只发送一次，不自动重试；
- 显式幂等调用：必须携带幂等键后才可按策略重试。

`fastapi.Error` 保存下游状态、脱敏后的安全消息和 request ID。原始响应体不得直接返回浏览器；服务端日志同样递归脱敏 `api_key`、`llm_config`、Authorization 和 secret。

Agent SSE 与 Chat/RAG 使用统一收尾器，解析 answer、usage 和状态帧，缓冲已生成内容，并使用不受客户端取消影响的短生命周期上下文完成运行记录、usage 和调用日志持久化。

## Webhook 与上传安全

Webhook 签名覆盖版本、时间戳、事件 ID 和原始 body。入口拒绝超出时间窗的请求，并以 endpoint + event ID 原子去重。专用限流在读取 body 前执行，请求体使用 `MaxBytesReader` 限制；只有验签成功后才保存完整事件，失败请求只记录限长摘要和指标。

文件、知识库文档和头像上传均在 multipart 解析前设置请求体硬上限，并使用受限流或流式方式上传对象存储。扩展名、MIME 和业务大小限制继续由现有公共校验组件统一处理。

## 模型限流

浏览器提供的 `X-AI-Workspace-Model` 只作为请求提示。计费和模型级限流使用服务端解析结果：Chat/RAG 从会话或请求模型解析，Agent/Team/Workflow 从已验证定义解析。可信模型在进入高成本操作前写入上下文，并用于限流键、usage 和日志标识。

若某个端点无法在 handler 前解析模型，则由组合中间件先执行轻量资源解析，再依次执行用户分钟限流、每日额度和模型限流。

## 兼容与契约

Webhook 新签名协议属于有意的内部/外部契约变更，将同步 handler、service、OpenAPI 和调用文档。新增 `auth_epoch` 只影响服务端和 token，不回传不必要字段。FastAPI 错误、安全消息与 SSE 帧维持现有公开 envelope，新增字段必须向后兼容。

所有 API 或 SSE 变化同步检查 Go handler/router/model、Web `src/api` 与类型、OpenAPI、FastAPI 请求模型及 nginx SSE 配置。

## 测试策略

每个行为修改严格执行 TDD：先添加能复现当前缺陷的失败测试，确认失败原因正确，再做最小实现并运行相关回归测试。

重点测试包括：

- migration 表所有权、up/down 对称性与 init.sql 一致性；
- repository ownership、Evaluation 跨租户拒绝；
- Workflow 非审批人拒绝、并发 approve/reject、事务回滚；
- JWT 禁用、改密、角色变化后的旧 token 失效；
- Webhook 重放、过期、重复事件、请求体上限和 secret 密文；
- SSE 不重试、错误脱敏、request ID、Agent 断连收尾；
- KB 删除的外部失败重试、任务恢复和并发 build 阻断；
- 服务端模型解析及真实路由限流键；
- 上传在读取前拒绝超限请求。

最终执行 `gofmt -l .`、`go vet ./...`、`go test ./...`、`go build ./...`，并按契约影响执行 Web 类型检查、OpenAPI 检查和 AI Runtime 测试。

## 实施顺序

1. 修复 migration 基线并建立一致性测试。
2. 建立 repository 新接口并迁移直接 GORM 消费者。
3. 重构认证版本、角色解析和安全配置。
4. 重构 Workflow 状态机与 Evaluation 目标授权。
5. 建立持久化异步任务并迁移 KB build/delete。
6. 拆分 FastAPI 调用策略并统一 SSE 收尾。
7. 加固 Webhook、上传和模型限流。
8. 同步跨服务契约，清理旧入口和格式化全库。
9. 执行全量验证与最终代码审查。

## 完成标准

- 评估报告中的全部已确认问题均有回归测试和对应修复；
- Handler/Service 不再直接访问 GORM，Repository 不暴露 `DB()`；
- migration、model 和 init.sql 一致；
- 关键状态转换具备并发与失败恢复测试；
- 不在响应或日志中泄露密钥及下游原始错误体；
- 所有规定验证命令通过，工作区只包含预期变更。
