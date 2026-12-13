# 架构与跨层数据流

返回 [文档目录](README.md)。三个业务服务和 Runtime mTLS 代理的源码分别在 [Web](../ai-workspace-web/)、[Gateway](../ai-workspace-backend/)、[Runtime](../ai-service/)、[Proxy](../ai-runtime-proxy/)。

## 层的职责

| 层 | 输入/输出 | 不负责什么 |
|---|---|---|
| Web | 用户交互、REST、token/event SSE、私有状态 | 不持有 provider key，不绕过服务端授权 |
| Gateway handler | HTTP 参数、认证上下文、流生命周期 | 不直接写数据库 |
| Gateway service | 授权后的业务编排、Runtime 调用 | 不直接写 GORM，不直接调用 LLM |
| Gateway repository/model | 归属、事务、软删除、状态机、MySQL | 不执行模型推理 |
| Gateway pkg/fastapi | mTLS、追踪、超时、结构化错误 | 不擅自重放可靠 operation |
| Runtime proxy | 双向 TLS、内网转发、SSE 透传 | 不鉴别最终用户，不替代 JWT/RBAC |
| Runtime | 模型、工具、解析、检索、节点和指标 | 不查询 MySQL，不持久化 Gateway 业务状态 |
| 基础设施 | MySQL、对象存储、缓存与索引 | 索引不替代业务事实源 |

## 关键调用链

**Chat/RAG**：Web 选择所属会话 → Gateway 校验会话和绑定模型 → repository 保存问题/回退分支 → Runtime 流输出 → Gateway 保存完整或部分回答 → message_ids → DONE/错误。Web 用用户版本、会话和生成版本过滤迟到回调。message_ids.userId 指用户消息的 ID。

**知识库**：上传到对象存储并保存文档元数据 → Gateway 异步构建任务 → Runtime 下载、解析、切片与写索引 → Go 保存结果与活动版本。检索带 active_versions，删除同时清理向量和关键词索引。文档状态和索引任务状态分别维护。

**Memory**：Runtime 向量召回候选 → Go 用 MySQL 当前归属、status、scope/type 再过滤 → 上下文注入。include_global 只扩展当前用户的 scope 范围，不能跨用户；残留向量不能绕过禁用状态。

**Team**：Go 加载已授权成员与工具配置 → Runtime 真实调度 → 返回步骤、用量、终态 → Go 事务写入步骤与状态。HTTP 200 不等于执行成功。

**Workflow**：幂等键受理 → 持久化运行和 operation → worker 调用不自动重试的 Runtime 接口 → 保存 checkpoint、事件和副作用状态 → 等待、审批、终态或受控恢复。UNKNOWN 不能当成普通失败随意重跑。旧同步路径仍用于评测，与可靠 operation 类型不同。

**Evaluation**：Go 生成所属目标快照 → Runtime 按 case 执行并单独统计 judge → Go 校验 case 集合并原子持久化 → 前端报告。目标失败不能计成功；缺失用量为 null。过期运行由 Gateway 收敛，不自动重跑外部副作用。

## 契约与失败边界

公开契约见 [OpenAPI](../openapi/README.md)，Runtime 模型见 [app/models](../ai-service/app/models/)。普通 JSON code/message/data 与 Workflow 受理 HTTP 202、事件流和业务 status 需要分别处理。

Redis 限流故障可 fail-open；MeiliSearch、rerank、Neo4j、OCR 等可选增强按各自策略降级。主 LLM/Embedding/ChromaDB 的主流程错误必须显式失败。审计或用量日志保存失败不能掩盖原业务结果。

所有修改沿“UI/API → route/handler → service → repository/Runtime → 响应消费者”核对。涉及 schema 同步 migration 与 init.sql；涉及 SSE 同步两层 nginx；涉及配置同步示例与 Compose。更多约束见 [根代理指南](../AGENTS.md)。

## 执行结果与索引发布

- Workflow 可靠执行器在顶层审批处保存检查点。可靠模式的 Go 与 Python 校验都拒绝 retry 内的审批和等待。同步 Webhook 与 Evaluation 在执行前拒绝含审批的图，避免已产生副作用后才发现无法暂停。
- Webhook 继续同步应答。事件以 endpoint 和事件 ID 去重，运行使用这对值派生的独立幂等键。重复事件返回冲突，流程业务失败时 event.status 为 FAILED。运行遇到不确定的网络结果时保留 UNKNOWN，先核实实际副作用。事件接收和运行收尾是独立写入，进程异常退出后需对账。
- Agent、Team、Evaluation、Webhook 和可靠 Workflow 统一使用单次执行客户端 PostForDataOnce。禁止因重定向、传输异常或 502/503/504 重发整轮执行。此限制不替代外部系统自身的幂等机制。
- Agent 流必须收到非空 answer 和 DONE 才能成功。流内错误、取消和截断均保留已有输出并记 FAILED。用量有缺失时计为未知。Chat/RAG 回答保存 replyToMessageId，回退前在会话锁内核对原问题及受影响范围，避免误删更早回合的迟到回答。
- 图片识别无结果、零切片或响应中版本与切片引用不一致时构建失败，旧 active_version 继续服务。Meilisearch 使用独立主键，引用和 RRF 保留原 chunk_id。Chroma 查询按命中项自身的版本过滤，只有实际缺少字段的旧切片可作为 v1。阻塞查询在线程池执行。
