# 架构与跨层数据流

返回 [文档目录](README.md)。三个业务服务和 Runtime mTLS 代理的源码分别在 [Web](../ai-workspace-web/)、[Gateway](../ai-workspace-backend/)、[Runtime](../ai-service/)、[Proxy](../ai-runtime-proxy/)。

## 层的职责

| 层 | 输入/输出 | 不负责什么 |
|---|---|---|
| Web | 用户交互、REST、token/event SSE、私有状态 | 不持有 provider key，不绕过服务端授权 |
| Gateway handler | HTTP 参数、认证上下文、流生命周期 | 不直接写数据库 |
| Gateway service | 授权后的业务编排、Runtime 调用 | 不直接写 GORM，不直接调用 LLM |
| Gateway repository/model | 归属、事务、软删除、状态机、PostgreSQL 18（`workspace_core`） | 不执行模型推理 |
| Gateway pkg/fastapi | mTLS、追踪、超时、结构化错误 | 不擅自重放可靠 operation |
| Runtime proxy | 双向 TLS（`nginx:1.30.9-alpine3.24`，非 root uid 101）、内网转发、SSE 透传 | 不鉴别最终用户，不替代 JWT/RBAC |
| Runtime | 模型、工具、解析、pgvector 1.0.0 检索、节点和指标 | 不查询 `workspace_core`，不持久化 Gateway 业务状态 |
| 基础设施 | PostgreSQL 18.7（双库隔离）、MinIO、Redis（仅 Go Gateway 限流/额度）、MeiliSearch、可选 Neo4j | 索引不替代业务事实源 |

## PostgreSQL 18 双库与角色隔离（P5–P8）

整栈唯一使用单实例 PostgreSQL 18.7（`ai-workspace-postgres`，卷 `postgres-data:/var/lib/postgresql`），通过 [01-init-databases-and-roles.sh](../database/sql/postgres-init/01-init-databases-and-roles.sh) 创建逻辑隔离的双库与六个非特权角色（均无 `SUPERUSER`、`CREATEDB`、`CREATEROLE`、`BYPASSRLS`）：

| 数据库 | Schema | 扩展 | 角色（NOLOGIN 所有者 / 迁移 / 运行时） | 表与用途 |
|---|---|---|---|---|
| `workspace_core` | `core` | 仅 `plpgsql` | `core_owner` / `core_migrator` / `core_app` | 48 张业务表（基线 `migrations_postgres/000001_init_core.{up,down}.sql` + `database/sql/init_postgres.sql`） |
| `workspace_vector` | `vector_store` | `plpgsql`、`vector 1.0.0` | `vector_owner` / `vector_migrator` / `vector_app` | `embedding_spaces`、`kb_chunks`、`memory_vectors`、`memory_revisions`（`ai-service/migrations_vector/000001_init_vector.sql` + `000002_memory_revisions.sql`） |

`core_app` 仅读写 `workspace_core.core`（无 DDL，无法访问 `workspace_vector`）；`vector_app` 仅读写 `workspace_vector.vector_store`（无 DDL，无法访问 `workspace_core`）。P8 已完全退役 MySQL 8.0 与 ChromaDB（含双驱动/双后端开关与 `VECTOR_STORE_SHADOW_READ`）；生产运行栈为 8 个容器（可选 `--profile graph` 启动 `ai-workspace-neo4j`）。

技术栈关键版本：Go 1.27.5（GORM 1.31.2、`gorm.io/driver/postgres` 1.6.3、`pgx/v5` 5.13.0、`migrate/v4` 4.20.1 使用 `pgx5://`、无 `lib/pq` 与 MySQL 驱动；GORM logger 开启 `IgnoreRecordNotFoundError: true`、`SlowThreshold: 200ms`）；Python 3.14.11（`uv.lock` 120 个锁定包；`fastapi==0.141.1` 兼容冻结的 OTel `1.42.1`/`0.63b1`、`langgraph==1.3.4`、`langchain==1.7.0`、`mcp==1.30.0`、`psycopg[binary]==3.3.10`、`psycopg-pool==3.3.4`、`pgvector==0.5.1`；已移除 `unstructured`、`redis` 与 `chromadb` 及其 32 个传递依赖）；Web（Node 26.15.1 LTS、pnpm 12.30.1、Vite 8.4.4、TypeScript 6.0.3、Biome 2.6.11、Zod 4.6.7、Vitest 4.1.12）。

## 关键调用链

**Chat/RAG**：Web 选择所属会话 → Gateway 校验会话和绑定模型 → 普通发送先保存问题，重新生成只读取原问题和此前上下文 → Runtime 流输出 → 普通发送可保存部分回答，重新生成须完整成功才提交 → message_ids → DONE/错误。Web 用用户版本、会话和生成版本过滤迟到回调。message_ids.userId 指用户消息的 ID。

**知识库**：上传到对象存储并保存文档元数据 → Gateway 异步构建任务 → Runtime 下载、解析、切片与写索引 → Go 保存结果与活动版本。检索带 active_versions，删除同时清理向量和关键词索引。文档状态和索引任务状态分别维护。

**Memory**：Runtime 从 pgvector `memory_vectors` 召回候选 → Go 用业务库（PostgreSQL `workspace_core`）当前归属、status、scope/type 再过滤 → 上下文注入。include_global 只扩展当前用户的 scope 范围，不能跨用户；残留向量不能绕过禁用状态。内部 `/memory/delete` 支持可选 `user_id` 作为二次归属保护。

**Team**：Go 加载已授权成员与工具配置 → Runtime 真实调度 → 返回步骤、用量、终态 → Go 事务写入步骤与状态。HTTP 200 不等于执行成功。

**Workflow**：幂等键受理 → 持久化运行和 operation → worker 调用不自动重试的 Runtime 接口 → 保存 checkpoint、事件和副作用状态 → 等待、审批、终态或受控恢复。UNKNOWN 不能当成普通失败随意重跑。旧同步路径仍用于评测，与可靠 operation 类型不同。

**Evaluation**：Go 生成所属目标快照 → Runtime 按 case 执行并单独统计 judge → Go 校验 case 集合并原子持久化 → 前端报告。目标失败不能计成功；缺失用量为 null。过期运行由 Gateway 收敛，不自动重跑外部副作用。

## 契约与失败边界

公开契约见 [OpenAPI](../openapi/README.md)，Runtime 模型见 [app/models](../ai-service/app/models/)。普通 JSON code/message/data 与 Workflow 受理 HTTP 202、事件流和业务 status 需要分别处理。

Redis 限流故障可 fail-open；MeiliSearch、rerank、Neo4j、OCR 等可选增强按各自策略降级。主 LLM/Embedding/pgvector 主流程错误必须显式失败。审计或用量日志保存失败不能掩盖原业务结果。

所有修改沿“UI/API → route/handler → service → repository/Runtime → 响应消费者”核对。涉及 schema 同步 `migrations_postgres`（见 [迁移说明](../ai-workspace-backend/migrations_postgres/README.md)）和对应 `init_postgres.sql` / `000001_init_vector.sql`；涉及 SSE 同步两层 nginx；涉及配置同步示例与 Compose。更多约束见 [根代理指南](../AGENTS.md)。

## 执行结果与索引发布

### 执行前校验

- Workflow 画布保存连线的分支、条件、端口和附加数据。Gateway 拒绝执行已禁用的定义，运行记录保存请求哈希、规范化定义和定义哈希。内部调用缺少运行键时生成独立键，Webhook 使用稳定的事件键。
- 评测入口依次执行用户分钟限流和每日额度检查。Gateway 校验数据集和目标归属，解析目标与 Judge 的模型，并用同一份授权快照限流和执行。拒绝限流请求时不创建实验。模型覆盖配置须同时提供 API Base 和 API Key。
- 管理员写请求接入通用审计。新建定时任务记录当前用户，更新时先保存到数据库，成功后再替换调度器中的任务。

### 流和用量

- Chat、RAG 的多轮用量在页面累计。任一轮缺少完整计数时显示未知。重新生成期间保留原消息，收到持久化 ID 后更新分支，缺少确认时从服务端重新同步。
- Agent 先持久化终态再发布最终答案。失败和取消同样记录已知用量，未知部分保留空值。单模型调用记录模型及 Provider。Team 的步骤缺少完整用量时整次标注未知。
- 成本汇总只累计已采集的 Token。unknownCalls 包含缺用量和仅缺价格的调用，分别由 usageUnknownCalls 和 priceUnknownCalls 统计。模型排行跨币种时按调用数降序，金额分币种展示。avgLatencyMs 与 avgLatency 均为毫秒，failedCalls 与 errorCalls 均为失败调用数。
- pgvector 查询和混合检索融合保留实体与关系。pgvector 使用无维度约束 `vector` 列支持 1536/3072 等任意维度（仅维度 `<=2000` 可建 HNSW 索引），并以 `fencing_token <= EXCLUDED.fencing_token` 单调约束防乱序覆盖。MeiliSearch 使用自身的超时配置。删除文档或知识库也清理可选 Neo4j 索引，清理失败记录警告。

### 运行与故障处理

- Workflow 可靠执行器在顶层审批处保存检查点。可靠模式的 Go 与 Python 校验都拒绝 retry 内的审批和等待。同步 Webhook 与 Evaluation 在执行前拒绝含审批的图，避免已产生副作用后才发现无法暂停。
- Webhook 继续同步应答。事件以 endpoint 和事件 ID 去重，运行使用这对值派生的独立幂等键。重复事件返回冲突，流程业务失败时 event.status 为 FAILED。运行遇到不确定的网络结果时保留 UNKNOWN，先核实实际副作用。事件接收和运行收尾是独立写入，进程异常退出后需对账。
- Agent、Team、Evaluation、Webhook 和可靠 Workflow 统一使用单次执行客户端 PostForDataOnce。禁止因重定向、传输异常或 502/503/504 重发整轮执行。此限制不替代外部系统自身的幂等机制。
- Agent 流必须收到非空 answer 和 DONE 才能成功。流内错误、取消和截断均保留已有输出并记 FAILED。用量有缺失时计为未知。Chat/RAG 回答保存 replyToMessageId，回退前在会话锁内核对原问题及受影响范围，避免误删更早回合的迟到回答。
- 图片识别无结果、零切片或响应中版本与切片引用不一致时构建失败，旧 active_version 继续服务。Meilisearch 使用独立主键，引用和 RRF 保留原 chunk_id。pgvector 查询按 `active_versions` 过滤文档与版本；阻塞解析在线程池执行。

## 并发与失败处理

- 重新生成时，Gateway 在会话锁内记录有效消息 ID 序列。模型请求在事务外执行。收到非空答案和结束帧后重新加锁，历史未变才在同一事务内替换原问题及后续消息、清空旧摘要并保存新回复。并发新增或删除导致提交冲突，客户端应重新读取历史。
- Webhook 按运行 ID、generation 和 RUNNING 条件写入终态，步骤与终态共同提交。恢复可靠工作流时先处理处于 EXECUTING 的非幂等写入，保留检查点并标为 UNKNOWN，禁止重放。
- 工作流边优先读取顶层 branch、condition、case，其次为 data 中的同名字段，最后兼容 sourceHandle 和 label。条件支持 true/yes/1 与 false/no/0。默认分支支持 default、else、*。重复、空值或无匹配且无默认分支都会阻止选路。嵌套 Agent 使用自己的模型配置，未覆盖时使用全局默认。
- 评测在创建实验前读取一次用例和授权快照，按顶层及嵌套模型去重限流。存在参考答案才计入评审模型，包括默认模型。
- 构建开始时在操作记录中预留任务、版本和租约代次。Runtime 不预删目标版本。Gateway 在发布事务内核对租约、任务和目标版本。失败版本在后续重建推进版本时进入清理队列。逐文档删除后，整库索引清理成功才删除知识库记录。Neo4j 按可选依赖处理。Meilisearch 使用跨批次排名分数合并结果。
- Agent 流在唯一非空答案和结束帧齐备后完成。Team 每个执行步骤按派发时的模型和供应商记录。输入、输出用量分别保留，未知价格的成本为 null。unknownCalls 统计用量或费用缺失的调用，汇总只累计已知部分。
