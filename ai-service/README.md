# AI Runtime 使用与维护

[项目目录](../docs/README.md) · [编码约束](AGENTS.md)

Python/FastAPI 承担模型、解析、检索、Memory、Agent/Team、Workflow 和评测执行，不直接访问业务库 `workspace_core`。路由入口为 [app/api/router.py](app/api/router.py)，请求/响应在 [app/models](app/models/)，模型与用量逻辑在 [app/llm](app/llm/)。

## 配置与启动

Python 3.14（`requires-python = ">=3.13,<3.15"`），依赖由 [pyproject.toml](pyproject.toml) 与 `uv.lock`（120 个锁定包）冻结。仅在不存在时从 [.env.example](.env.example) 创建 `.env`，填写实际 LLM/Embedding 配置并核对 `PGVECTOR_DSN`（可用 `PGVECTOR_PASSWORD` 单独传入原始密码）、MinIO 与 MeiliSearch 地址和凭据。Compose 使用服务名覆盖部分地址，但不会自动同步所有存储密钥。

Windows 本地直接连接 `pgvector` 时，`psycopg` 异步模式需要 `SelectorEventLoop`（不支持默认 `ProactorEventLoop`）；Linux 容器环境默认兼容。

默认使用[阿里云 PyPI 镜像](https://mirrors.aliyun.com/pypi/simple)。本地 `UV_DEFAULT_INDEX` 或 `UV_INDEX_URL` 可能覆盖项目设置。运行 `uv lock --check` 前请确认这些变量未指定其他镜像，避免后续 `uv run` 改写锁文件。

在本目录执行：

```bash
uv sync --frozen
uv run python main.py
```

直接运行默认在本机 loopback:8001；生产 Compose 的 loopback 与 nginx 共享容器网络命名空间。宿主机 Runtime 与 Docker 代理不是同一个 loopback，不能混搭后假定能连通。整栈联调用 [部署指南](../docs/operations/deployment.md)。

## 模块与边界

- chat/rag：输出 token 与旁路帧；sources 在首个 token 前，引用 metadata 完整保留。
- embedding/ocr/vectorstore/graphstore：下载、解析、切片和索引；校验 embedding 配置后才更新索引，删除处理向量与关键词两端。
- memory：向量候选按用户/scope 过滤，最终状态由 Gateway（PostgreSQL `workspace_core`）复核。
- agent：执行已解析工具与成员，Team 有步骤预算和真实失败状态。
- workflow：可靠 operation 与旧同步评测请求分开；Gateway 保存 checkpoint 和审批，不重放未知副作用。
- evaluation：执行 Go 传入的目标快照，失败用例不计成功；目标与 judge 用量分别记录，缺失为 null。

模型 provider 使用请求配置与 run_context，不能把一个请求的凭据泄漏到另一个请求。外部工具/网页属于不可信内容，保持 URL、超时、大小与表达式限制。

## 健康检查与验证

Embedding Space 保留标准 HTTPS `/v1` 的旧标识。其他端点使用含协议、端口、路径、查询参数的部署摘要，升级后须重建相应 KB 和 Memory 索引。显式指定空间仍校验模型和配置。

GET /health/live 仅表示应用存活；GET /health/ready 按 [app/health.py](app/health.py) 无条件检查 `pgvector_dsn` 等必需配置并检查三张向量表及必要读写权限。ready 不通过时日志仅记录脱敏原因，不打印密钥或完整 DSN。

```bash
uv lock --check
uv sync --frozen
uv run --no-sync python -m unittest discover -s tests
uv run --no-sync python -c "import main; print('openapi_paths:', len(main.app.openapi()['paths']))"
```

注意：FastAPI 0.141+ 将 `include_router` 延迟封装在 `app.routes` 中，`len(main.app.routes)` 不再展开子路由，校验全部内部接口请使用 `main.app.openapi()['paths']`。

[CI](../.github/workflows/ci.yml) 使用 Python 3.14 与 uv 0.14.0，依次执行锁校验、frozen 同步、完整 unittest 和应用导入检查。单元测试使用 mock 替代外部模型、工具和存储；真实 pgvector 集成测试通过环境变量 `TEST_PGVECTOR_DSN` 显式启用，必须指向隔离实例的 `postgres` 维护库并允许建库和安装 vector 扩展。每例仅操作独立临时库（`migrations_vector/000001_init_vector.sql`）。

索引失败先查 embedding 凭据与活动版本；TLS 失败查 [代理运维](../ai-runtime-proxy/README.md)；可选检索增强降级与主 LLM 失败分别处理，不吞掉主流程错误。


## 安全边界与用量（2026-10）

用户配置的 HTTP 工具、工作流 HTTP/Webhook 与 SSE MCP 只允许公网目标，内网/loopback/保留 IP 被拒绝，DNS 固定连接且保留 HTTPS 校验。需要内部资源时使用 Gateway 授权的 RAG/Agent 节点；不要填写内部 Runtime URL。工作流不会委托 stdio MCP。

Workflow 在执行前拒绝没有出边的 `condition` 和 `switch` 节点。同步 `parallel` 递归检查分支，包含非幂等写操作时禁止整组自动重试。表达式中带引号的 `{{input}}` 在 AST 解析后按文本替换，保留输入中的引号、反斜杠和换行。直接使用 `input` 可保留原始类型。

代码节点使用受限 AST 表达式：常量、JSON 变量、索引、比较、条件、基础算术及 len/min/max/sum/str/int/float/bool/list/dict/sorted/fail；禁止属性访问、任意调用、幂、推导式，结果最多 16384 项/字符，数值最多 256 bit。retry 为 0—10 次。模型必须启用，API 地址和密钥必须同时配置；密钥仅随内部执行请求传递。

Memory 抽取使用公开 camelCase 请求（兼容原 snake_case），可选 model 只引用注册模型；llm_config 从浏览器传入会被拒绝。该接口执行用户分钟、每日额度和模型限流。

Chat 的 `max_tokens` 只作用于当前请求的每轮模型调用，不改变共享客户端。Chat/RAG 每个 provider 轮次发送一帧 usage，未采集的字段保留 null。RAG 评测会累计完整帧，任一轮用量不完整时该用例总量为 null。调用日志 promptTokens/completionTokens/totalTokens/cost 及消息 tokenCount 可空。成本汇总的 unknownCalls 表示用量未采集调用数，汇总仅包含已知部分。

PG18 基线已包含可空用量列与 `reply_to_message_id`（见 [迁移说明](../ai-workspace-backend/migrations_postgres/README.md)）。

## 执行与索引约束

审批只允许由可靠运行的顶层节点处理。同步执行预检整张图，retry 内禁用 approval 和 wait。Agent SSE 的缺失 usage 以 null 表达，错误帧不包含 provider 异常详情。

Supervisor 可解析普通 JSON 和 Markdown 代码块内的 JSON。路由仍限于 Gateway 提供的成员，每次协调与执行都计入步骤预算。

启用 OCR 时，`deepseek-ai/DeepSeek-OCR` 使用 `Free OCR.` 指令提取图片文字，避免通用提示词导致街景照片返回空文本。路牌箭头等方向信息需对照原图核实。

空切片在清理索引前失败。Meilisearch 的 id 是 kb_id、NUL 分隔符和原 chunk_id 的 SHA-256 十六进制摘要，业务 chunk_id 保持不变。历史缺失关键词索引的活动文档可经 Gateway 重新构建，可能产生 OCR 和 Embedding 费用。pgvector 查询按 `active_versions` 过滤文档与版本。

RRF 融合相同切片时从另一路补齐缺失字段。Meilisearch 请求使用 `MEILISEARCH_TIMEOUT`。删除整库、文档或文档版本时同步尝试清理 Neo4j 索引，可选图索引清理失败会记录警告。

## 2026-12 升级与 P8 退役 ChromaDB

- P0 修复：补齐 `docx2txt`（修复 `Docx2txtLoader` 运行时缺失）；`app/utils/web_search.py` 迁移至 `ddgs` 并在有界线程池（`max_workers=4`）执行同步检索，保留超时、截断与 fail-open 降级；`app/utils/sse.py` 在 `finally` 中取消并等待未完成任务并关闭底层异步生成器，防止断连泄漏上游请求与计费。
- 依赖矩阵：`uv.lock` 精简至 **120** 个锁定包（167 → 153 → 120：先后移除 `unstructured`、`redis` 与 `chromadb` 及其 32 个传递依赖，含 `onnxruntime`、`grpcio`、`kubernetes`、`huggingface-hub`、`tokenizers` 等）。保留 Python 3.14.11（`>=3.13,<3.15`）、FastAPI `0.141.1`（兼容冻结 OpenTelemetry `1.42.1`/`0.63b1`）、Uvicorn `0.58.0`、LangChain `1.7.0`、LangGraph `1.3.4`、MCP `1.30.0` + adapters `0.3.2`、Pydantic `2.14.4`、pypdf `6.21.4`、tiktoken `0.14.0`、PyYAML `6.0.5`。
- 唯一向量后端：`app/vectorstore/pgvector_repository.py`（`PgVectorRepository`）基于 `psycopg[binary]==3.3.10` + `psycopg-pool==3.3.4` + `pgvector==0.5.1`（`register_vector_async`），按 `embedding_spaces` 隔离向量空间，支持任意维度精确检索与 `<=2000` 维可选 HNSW cosine 索引。`kb_chunks` 写入以 `fencing_token <= EXCLUDED.fencing_token` 防止旧任务覆盖新数据；`memory_vectors` 删除支持可选 `user_id` 守卫（向后兼容）。P8 已移除 `chromadb`、`chroma_client.py`、`test_chroma_client.py`、`VECTOR_STORE_BACKEND`、`VECTOR_STORE_SHADOW_READ` 与未使用的 `REDIS_*` 配置。
- 向量库基线与增量 DDL：`migrations_vector/000001_init_vector.sql`、`migrations_vector/000002_memory_revisions.sql`（幂等，`vector_migrator` 执行于 `workspace_vector`；`memory_revisions` 记录记忆最高修订号与删除墓碑）。

使用 SiliconFlow 官方域名时，Embedding 客户端直接提交文本并请求浮点向量，无需下载 OpenAI 分词表。文档切片和查询文本需符合所选模型的长度限制。
