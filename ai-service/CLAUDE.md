# AI Workspace AI Service 编码代理指南

本文件适用于 `ai-service/`。同时遵循仓库根目录的代理指南；本目录 `CLAUDE.md` 与 `AGENTS.md` 内容完全一致。

## 职责与命令

AI Service 使用 Python 3.13+、FastAPI、LangChain、LangGraph、ChromaDB、MeiliSearch 和 OpenAI-compatible provider，负责全部 AI 运行时。它只处理 Go 传入的数据和 metadata，禁止直接访问 MySQL。

```bash
cp .env.example .env
uv sync
uv run python main.py
uv run python -m unittest discover -s tests
uv run python -c "import main; print('routes:', len(main.app.routes))"
```

CI 使用 `uv sync --frozen`；修改依赖后必须同步 `pyproject.toml` 与 `uv.lock`。

## 目录职责

| 路径 | 职责 |
|---|---|
| `app/api/router.py` | 聚合内部子路由 |
| `app/chat/` | Chat 流式生成与摘要 |
| `app/rag/` | Hybrid Search、RRF、rerank、Graph 候选和答案生成 |
| `app/embedding/` | 文件解析、切片、Embedding、索引写入和元数据输出 |
| `app/ocr/` | OpenAI-compatible DeepSeek OCR 适配 |
| `app/graphstore/` | 可选 Neo4j 索引与检索适配 |
| `app/memory/` | 记忆抽取、向量操作、召回和 Context Builder |
| `app/agent/` | HTTP/MCP 工具 Agent 与 Agent Team |
| `app/workflow/` | Workflow 运行时和节点执行 |
| `app/evaluation/` | 目标执行、judge、metrics 与结果汇总 |
| `app/llm/provider.py` | Chat/Embedding provider 与按请求客户端缓存 |
| `app/vectorstore/` | ChromaDB、MeiliSearch 客户端 |
| `app/models/` | 内部请求/响应模型 |
| `app/utils/` | Result、SSE、安全和联网搜索工具 |
| `app/config/settings.py` | Pydantic Settings 与 `.env` 配置 |
| `app/tracing.py` | FastAPI/HTTPX OpenTelemetry |

## 内部 API 边界

FastAPI 路由仅供 Go Gateway 调用，主要包括：

- Chat：`POST /chat`、`POST /chat/summarize`
- RAG：`POST /rag/chat`
- Embedding：`POST /embedding/build`、`DELETE /embedding/delete`
- Memory：`POST /memory/extract|search|build`、`DELETE /memory/delete`
- Agent：`POST /agent/run`、`POST /agent/run/stream`、`POST /agent/team/run`
- Workflow：`POST /workflow/run`
- Evaluation：`POST /eval/run`
- Health：`GET /health`

新增或修改字段时同步 Go `pkg/fastapi/` 请求/响应结构、handler/service、前端消费者和契约测试。不要为方便前端而让浏览器绕过 Go 直连本服务。

## LLM Provider

- Go 可随请求传入 `llm_config {api_base, api_key}`；未提供时回退 `.env` 的 `LLM_*`。
- provider 客户端按有效配置缓存；缓存 key 不得泄露密钥。
- timeout、retry 和 provider 错误保持可诊断，不在底层吞成空字符串。
- token usage 尽可能通过统一响应/SSE metadata 返回 Go，由 Go 持久化成本日志。
- Prompt 输入、工具输出和外部网页内容必须经过现有边界控制，避免无限上下文。

## SSE 契约

- token 帧用于内容；metadata 帧包括 `sources`、`usage`、`title`、`status`、`memory`。
- RAG 在首个 token 前发送 sources。
- 保持标准 SSE 分隔、UTF-8 增量解码和取消传播。
- 修改帧字段必须同步 Go 透传/持久化和前端 `streamSSE`、store、组件测试。
- 不在流中输出 api key、完整 provider 配置或内部异常堆栈。

## RAG 与 Embedding

### 索引

- 从 MinIO 下载文件，在线程池中执行阻塞解析/OCR，避免阻塞事件循环。
- 按批次生成 Embedding 并 upsert ChromaDB；同一批 metadata 写入 MeiliSearch。
- build 返回 chunk、精确引用、表格、OCR、entity 和 relation metadata 供 Go 持久化。
- 删除必须同时清理 ChromaDB 与 MeiliSearch。
- 在验证 Embedding 配置前不得删除现有索引；空值或 `sk-xxx` 占位密钥应快速失败。

### 检索

- 向量候选与关键词候选经 RRF 融合，再按配置可选 rerank。
- MeiliSearch 不可用时降级为纯向量检索。
- rerank 不可用时保留融合顺序并按 top-k 截断。
- 开启 Graph Retrieval 时合并 Neo4j 候选；Neo4j 故障降级为空图候选。
- source metadata 必须保留 `page_no`、`sheet_name`、offset、quote、`source_kind`、OCR 和实体关系字段。

### 文档类型

loader/OCR 支持类型必须与 Go `upload.doc_exts` 和前端 `accept` 一致：

`pdf`、`txt`、`md`、`doc`、`docx`、`xls`、`xlsx`、`png`、`jpg`、`jpeg`、`bmp`、`tif`、`tiff`、`webp`。

## OCR 与 Graph RAG

- OCR 使用 OpenAI-compatible chat/completions 调用 `deepseek-ai/DeepSeek-OCR`，不依赖本地模型、GPU 或 PaddleOCR。
- OCR key 依次按专用配置和既有回退规则解析；API 失败返回空 OCR 段，普通文本索引继续。
- OCR 段标记 `source_kind=ocr`，保留页码和可用置信信息。
- Neo4j 只作为可选索引，upsert 和检索采用 best-effort；不能替代 Go/MySQL 的持久化事实。

## Memory

- `memory_center` collection 按 `user_id` 和 metadata 过滤；禁止跨用户召回。
- extract 只返回候选，最终 MySQL 落库和任务状态由 Go 管理。
- build/delete 只修改 ChromaDB，不维护 MySQL 状态。
- Context Builder 按既有优先级、scope 和长度预算注入 Chat/RAG/Agent/Workflow。
- 记忆解析失败提供可诊断结果，不把任意 LLM 文本当成可信 JSON。

## Agent 与 Workflow

- Agent HTTP 工具通过 httpx 执行；MCP 工具通过 `langchain-mcp-adapters` 加载，缺失/连接失败时按现有降级策略处理。
- Agent 循环必须有 `max_steps`，工具输入输出要有大小和超时边界，并返回 step trace。
- Agent Team 按 Go 传入的 team config 编排，不自行查询团队定义。
- Workflow 从 definition JSON 执行 start/llm/http/search/end 及 condition、switch、loop、parallel、join、retry、wait、approval、webhook、memory、rag、agent、transform、code 节点。
- 节点输出按 id 进入变量表；循环、重试、代码和 HTTP 节点必须保持现有安全边界。
- Approval/Wait 等需要持久化状态的决定由 Go 管理，FastAPI 不另建数据库事实源。

## Evaluation

- runner 根据 Go 传入的 dataset/case/target config 执行 Prompt、RAG、Agent 或 Workflow。
- `judge.py` 负责 LLM-as-a-judge，`metrics.py` 负责精确匹配和目标指标。
- 单用例失败应进入结果，不应无条件中断整个实验；汇总必须与逐条结果一致。
- 返回稳定的 `caseId`、metrics、latency、token 和 error 信息供 Go 持久化。

## 配置与降级

配置以 `.env.example` 和 `app/config/settings.py` 为准，分组包括 LLM、Embedding、Rerank、Web Search、Redis、ChromaDB、MeiliSearch、OCR、Neo4j、MinIO、App 和 Tracing。

允许的 fail-open / 降级必须明确且可观测：

| 依赖 | 降级 |
|---|---|
| MeiliSearch | 纯向量召回 |
| Rerank | 保留 RRF 顺序 |
| Neo4j | 不返回图候选 |
| OCR API | 跳过 OCR 段，继续普通解析 |
| Web Search | 返回空网页上下文 |
| MCP optional adapter/tool | 跳过不可用工具或返回工具错误 |

ChromaDB、Embedding provider 或主 LLM 对相关主流程不是可忽略依赖；失败必须明确返回错误。

## 测试规则

- RAG/rerank/MeiliSearch：`test_rerank.py`、`test_hybrid_search.py`、`test_meili_client.py`、`test_enterprise_rag.py`
- Embedding 配置：`test_embedding_config.py`
- Memory：`test_memory.py`
- Agent Team：`test_agent_team.py`
- Workflow：`test_workflow_runtime.py`
- Evaluation：`test_evaluation.py`

异步代码使用对应 async 测试模式；外部 LLM、Redis、MinIO、ChromaDB、MeiliSearch、Neo4j 和 MCP 应使用 fake/mock 验证契约与降级，不让单元测试依赖真实服务。

## 禁止事项

- 不读取 MySQL，不持久化 Go 负责的业务状态。
- 不把同步解析/OCR/重 CPU 操作直接放在事件循环。
- 不在验证新 Embedding 配置前删除旧索引。
- 不静默吞掉主流程依赖错误，也不让可选增强故障中断主流程。
- 不把 `.env`、真实 key、用户内容或 provider 密钥写入日志和仓库。
- 不重新引入 PaddleOCR、本地模型缓存卷或 GPU 强依赖。

## 完成前检查

1. `uv sync --frozen`
2. `uv run python -m unittest discover -s tests`
3. `uv run python -c "import main; print('routes:', len(main.app.routes))"`
4. 检查 Go 请求/响应模型与 SSE 消费者
5. 检查可选依赖降级和主依赖错误传播
6. 配置变化同步 `.env.example`、settings 和 Compose 覆盖项
