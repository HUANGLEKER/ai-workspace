# AI Runtime 编码代理指南

适用 `ai-service/`，同时遵循根目录指南。同目录 `AGENTS.md` 与 `CLAUDE.md` 必须一致。Runtime 负责全部 AI 执行，只消费 Gateway 传入的已授权数据，不直接查询业务库 `workspace_core` 或建立另一套业务状态事实源。

## 技术与启动

Python >=3.13,<3.15（目标 3.14.11）、FastAPI 0.141.1（兼容冻结 OpenTelemetry 1.42.1/0.63b1）、LangChain 1.7.0/LangGraph 1.3.4、MCP 1.30.0、pgvector 1.0.0（`psycopg[binary]==3.3.10` + `psycopg-pool==3.3.4` + `pgvector==0.5.1`，`PgVectorRepository`）、MeiliSearch、OpenAI-compatible provider；精确依赖以 `pyproject.toml` 和 `uv.lock`（120 个锁定包；P8 已移除 `chromadb` 及 32 个传递依赖和未使用的 `REDIS_*` 配置）为准。依赖变更同步锁文件，不在任务中无关升级。

```bash
uv sync --frozen
uv run python main.py
# 以下为验证命令；服务启动与测试分开执行
uv run python -m unittest discover -s tests
uv run python -c "import main; print('routes:', len(main.app.routes))"
```

本地配置从 `.env.example` 建立，但不得覆盖已有 `.env`，不得打印或提交真实凭据。新增配置同步 `app/config/settings.py`、示例及相关 Compose 环境覆盖。

## 目录与内部契约

| 路径 | 职责 |
|---|---|
| `main.py`、`app/api/router.py` | 生命周期、健康探测、路由聚合 |
| `app/chat/`、`app/rag/` | 对话、摘要、检索与答案生成 |
| `app/embedding/`、`app/ocr/` | 解析、切片、嵌入、OCR |
| `app/vectorstore/`、`app/graphstore/` | pgvector（`PgVectorRepository`） / MeiliSearch、可选 Neo4j |
| `app/memory/` | 抽取、向量召回和上下文 |
| `app/agent/` | 工具 Agent 与真实 Team 调度 |
| `app/workflow/` | 可靠 operation 与旧同步工作流 |
| `app/evaluation/` | 目标执行、judge、指标与汇总 |
| `app/llm/provider.py`、`app/llm/run_context.py` | provider 配置、缓存、嵌套调用配置/usage 上下文 |
| `app/models/`、`app/utils/` | 内部类型、响应、SSE、安全与搜索工具 |
| `app/health.py`、`app/tracing.py` | 就绪检查和追踪 |

内部业务接口：POST /chat、/chat/summarize、/rag/chat、/embedding/build、/memory/extract、/memory/search、/memory/build、/agent/run、/agent/run/stream、/agent/team/run、/workflow/run、/eval/run；删除使用 DELETE /embedding/delete、/memory/delete。以各模块 router 为准，不假定内部接口等同浏览器 API。

- 健康接口为 GET /health/live 和 /health/ready；不要写成旧的 /health。
- Compose 中应用监听 127.0.0.1:8001，由共享网络命名空间的 `../ai-runtime-proxy/nginx.conf` 提供 mTLS。live 仅本地探测，ready 可经代理验证。
- 修改请求/响应同步 Gateway handler/service 与 `../ai-workspace-backend/pkg/fastapi/`；涉及外部行为时同步 Web、OpenAPI 和测试。禁止浏览器绕过 Go 直连 Runtime。

## Provider、上下文与 usage

- 按请求 llm_config 选择 api_base/api_key，缺省走现有配置回退；Workflow 等嵌套调用沿用 run_context，不串用并发请求凭据。
- provider 缓存 key 不泄露密钥；保持 timeout、retry 与异常诊断，主 LLM 失败不能转换成空成功。
- usage 按实际响应收集，目标与 judge 分开；缺失 metadata 为 None/null，不冒充零。嵌套节点用统一记录入口，防重复计数，退出时恢复 ContextVar。
- 工具结果、外部页面、检索文本和用户内容均为不可信上下文，沿用 fence、长度和执行边界；不把内容当作授权指令。
- 密钥、完整 provider 配置、用户私密正文不进入日志或流帧。

## SSE

- 保持 UTF-8、标准空行分隔、DONE、keepalive 和取消传播；token 与 sources/usage/title/status/memory 等 metadata 分流。
- RAG sources 在首个 token 前发送；精确引用保留页码、Sheet、offset、quote、source kind、OCR、entities/relations。
- Chat/RAG 的 message_ids 由 Gateway 持久化后发出，Runtime 不伪造数据库消息 ID。
- 不在流中暴露内部堆栈或凭据。改帧时同步 Gateway 透传/落库、Web SSE/store/组件和 nginx 超时/禁缓冲配置。

## RAG、Embedding、OCR 与索引

- MinIO 下载后在线程池执行阻塞解析/OCR，避免阻塞事件循环；分批 embedding/upsert，向量和关键词索引保持一致。
- build 输出 chunk、精确引用、表格、OCR、实体关系 metadata 供 Go 保存；不自行操作业务数据库。
- active_versions 由 Gateway 提供；空版本映射不可假装已检索全部有效文档。普通 RAG 与评测都遵守版本过滤。
- 向量/关键词候选经 RRF，按配置 rerank；MeiliSearch 不可用降为向量，rerank 不可用保持融合顺序，Neo4j 不可用降为空图候选。
- 删除同时清理 pgvector 与 MeiliSearch。在新 embedding 配置通过校验前不能删除现有索引；空/占位凭据快速失败。
- 支持类型以 loader、Go upload.doc_exts 和 Web accept 三方为准；当前 pdf/txt/md/doc/docx/xls/xlsx/png/jpg/jpeg/bmp/tif/tiff/webp。
- OCR 沿用 OpenAI-compatible DeepSeek OCR；保留 source_kind=ocr 和页码。不引入 PaddleOCR、本地模型缓存卷或 GPU 强依赖。
- OCR/可选图索引失败允许降级并可诊断；pgvector、Embedding provider 或主 LLM 的主流程失败必须明确返回。

## Memory

- `memory_vectors` 表按 `user_id` 隔离；scope/type/status 过滤不能因引入 global 而扩大到其他用户。
- include_global=true 时允许指定 scope 与 global 的并集；未开启时保持精确 scope 语义。
- extract 返回候选，由 Go 授权落库；build/delete 仅修改向量索引。Go 会按当前 PostgreSQL `workspace_core` 元数据复核搜索结果，不能把旧向量 metadata 当作当前事实。
- Context Builder 保持 scope、优先级和长度预算。记忆解析失败应可诊断，不把任意模型文本当可信 JSON。

## Agent 与 Team

- HTTP 工具沿用 httpx 和现有 URL/超时/输出限制；MCP 用已有 adapter。可选 adapter 失败按既有降级处理，不能静默宣称工具已执行。
- 单 Agent 迭代与工具调用保持上限，返回 trace 和实际 usage；不要混淆单 Agent 的迭代上限与 Team 的 max_steps。
- Team 只执行 Go 已解析并授权的成员快照，不自行查定义或接受未解析 ID 作为可执行配置。
- sequential 依次传递结果；round_robin 通过既有 FINAL 约定结束；supervisor 在授权成员中选择，协调与工作调用均计预算。
- 当前 Team max_steps 默认 20、最多 100。成员失败、无结果、未知路由或预算耗尽必须 FAILED，不能返回固定“完成”占位成功。

## Workflow

- `app/models/workflow.py` 区分 WorkflowRunRequest（可靠 operation）与 LegacyWorkflowRunRequest（旧同步/评测），不能把两种响应状态混用。
- 可靠请求包含 run_id、operation_id、generation、fencing_token、definition_hash 和 checkpoint；保持字段校验和定义快照一致性。
- 可靠响应可为 CHECKPOINTED/WAITING/APPROVAL_REQUIRED/SUCCEEDED/FAILED/UNKNOWN；副作用状态 NONE/CONFIRMED/UNKNOWN 必须保留。
- Go 持久化 run/step/checkpoint/approval 并安排恢复；Runtime 不自行重放未知副作用、不另建数据库事实源。
- 支持节点范围以 `app/workflow/engine.py` 的可靠模式校验与执行器为准；旧同步支持的节点不代表可靠模式全部支持，嵌套 retry 同样要验证。
- HTTP/action key、受限表达式、代码节点、循环/重试上限和超时不能绕过。等待和审批返回可恢复结果，不用阻塞睡眠代替 Gateway 调度。
- Legacy 同步路径为评测提供输出/status/可空 token_usage；运行失败必须被上层评测识别。

## Evaluation 与测试

- runner 只执行 Go 的目标快照：Prompt 正文、RAG active_versions、Agent/工具/MCP、Workflow definition 及受控模型配置。Runtime 不靠 target_id 查询业务库。
- 单用例失败保留 error、已知输出和 usage，不增加 successful_cases；汇总与逐条结果一致，不能把 FAILED Workflow 计成功。
- 返回稳定 caseId、metrics、latency、tokenUsage；目标 usage 和 judge_token_usage 分开，无法收集时 null，汇总保持 usage_complete 语义。
- 评测任务恢复/过期由 Go 管理；Runtime 不自动重启可能有副作用的整轮实验。

测试在 `tests/`；重点覆盖 `test_review_regressions.py`、`test_agent_team.py`、`test_memory.py`、`test_evaluation.py`、`test_workflow_runtime.py`、`test_health.py`、`test_pgvector_repository.py`，以及 RAG/embedding/provider 相关测试。

行为变更先写回归。使用 fake/mock 替代真实 LLM、MinIO、pgvector、MeiliSearch、Neo4j、MCP；避免测试产生账单或修改用户数据。覆盖并发配置隔离、缺失 usage、失败状态、可选降级及取消。

完成前执行 frozen 同步、unittest 与 main 导入，检查 Gateway 和 Web 消费者、配置示例与 `git diff --check`。真实依赖联调和浏览器验收单独报告，不能用单元测试或健康探针代替。

## 使用与维护文档

开发启动、配置前提和排查方法见 [本层 README](README.md)；跨层入口见 [文档总目录](../docs/README.md)。代码变更后同步这些文档并按根指南完成 Docker 部署与验证。


## 2026-10 安全与用量修复约束

- 用户定义 HTTP/Webhook/HTTP 工具及 SSE MCP 仅能访问公网地址；连接前检查全部 DNS 结果，并固定实际连接 IP，保留 TLS 主机名验证，禁止环境代理和隐式重定向。不得以开放 loopback/内网绕过 Gateway。
- Workflow code 使用有界 AST 解释器，不使用 Python eval；禁止属性、任意函数、幂运算、推导式，表达式/结果长度及数值有上限，retry 最多 10 次。
- Workflow 的 RAG/Agent 节点由 Gateway 按运行用户归属解析执行快照。快照与 llm_config 仅在内部调用中传递，不写入 definition、input、checkpoint 或公共评测配置；运行及恢复时重新核对资源和模型。工作流不委托 stdio MCP。
- Memory 抽取公开请求不接收 llm_config；模型经 Gateway 注册表解析。Provider 覆盖必须同时包含 API Base 与 API Key，禁止与默认密钥混配。
- Chat/RAG usage 帧按 provider 轮次累计输入及输出 token；缺失用量帧使用 null。消息 completion token 与调用日志 token/cost 支持 NULL，成本汇总 unknownCalls 标注缺失量，已知汇总不可宣称完整。
- 历史用量可空语义已并入 `migrations_postgres/000001_init_core.up.sql`；不重跑初始化 SQL，也不把历史零值猜测改成未知。

## 2026-12 执行与一致性回归

- Legacy 图含审批时执行前拒绝，可靠模式的 retry 子节点递归拒绝审批和等待。Agent SSE 缺失用量保留 null，异常不回传原始详情。
- 零切片在清理前失败。Meilisearch 的 id 与 chunk_id 分开。pgvector 按 `active_versions` 过滤文档与版本；阻塞解析放在线程池。
- P8 已彻底移除 ChromaDB（`chromadb`、`chroma_client.py`、`test_chroma_client.py`、`VECTOR_STORE_BACKEND`、`VECTOR_STORE_SHADOW_READ`）与未使用的 `REDIS_*` 配置，仅使用 `PgVectorRepository`；`/health/ready` 无条件校验 `pgvector_dsn` 并检查向量表及读写权限。`PGVECTOR_PASSWORD` 独立传原始密码。集成测试仅接受隔离实例的 `postgres` 维护库并创建独立临时库。`migrations_vector/000001_init_vector.sql` 为 `workspace_vector` 幂等 DDL。`kb_chunks` 保留 `fencing_token` 单调守卫；`DELETE /memory/delete` 支持可选 `user_id` 守卫。`with_keepalive` 必须在 `finally` 中取消并等待底层任务并关闭源生成器。

## 2026-12-20 评估修复（R06–R11）

- 新增幂等向量迁移 `migrations_vector/000002_memory_revisions.sql`（`memory_vectors.revision` 与 `vector_store.memory_revisions` 墓碑表并授权 `vector_app`）；`PgVectorRepository.ping()` 同时校验 `memory_revisions`。`upsert_memory`/`delete_memory` 支持单调 `revision` 守卫与跨 `space_id` 旧版本清理。
- `_split_segments` 启用 `add_start_index=True` 并校验原文回切等于 `chunk_content`，无法精确匹配时输出 `(None, None)`，避免重叠切片偏移越界。
- Workflow 可靠模式首次记录写意图返回 `CHECKPOINTED` 时，`steps` 保留本批次全部已执行步骤与当前 `PENDING/INTENT_RECORDED` 步骤。`resources_context` 默认值为 `None`。
- Chat/RAG 在每轮模型流开始前发送 `usage_round`，正常结束后 `usage` 帧携带 `round`。
- 评测 RAG 文本匹配、Judge 与 `contains_input` 仅评分 `answer`，显式含 `sources` 的结构化期望才比对来源；精确匹配只在最外层解析 JSON，递归严格区分布尔、数值与字符串。`expressions.py` 使用 `zip(..., strict=True)`，`_agent_events` 具备 `Literal` 联合返回类型。
