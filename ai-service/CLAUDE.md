# CLAUDE.md —— AI 服务（ai-service）

> 本文件仅覆盖 FastAPI AI 服务子项目。跨服务约定、整体架构见仓库根目录 `CLAUDE.md`。

## 角色

FastAPI 0.115 + LangGraph + LangChain + OpenAI 兼容客户端。承担**所有 LLM 交互**：对话流式、文档嵌入、RAG 检索与生成、Memory 抽取/语义召回、工具调用 Agent、工作流执行。仅由 Go 后端经内网调用，**不直接对客户端暴露**，**不读 MySQL**。依赖 `pyproject.toml` + `uv.lock`（`uv` 管理）。

## 常用命令

```bash
cp .env.example .env          # 首次必做，填 LLM key 与服务配置
uv sync                       # 按 uv.lock 安装依赖
uv add <pkg>                  # 新增依赖（同步更新 uv.lock）
uv run python main.py         # uvicorn 运行于 8001，自动重载
uv run python -m unittest tests.test_rerank tests.test_hybrid_search tests.test_meili_client
uv run python -m unittest tests.test_evaluation
```

无 linter（`pyproject.toml` 未配 ruff/black）；如需格式化手动装后 `uv run ruff check .`。健康检查：`GET http://localhost:8001/health`。

## 关键 .env 变量

- **Chat LLM**：`LLM_API_KEY`、`LLM_API_BASE`、`LLM_MODEL`、`LLM_TIMEOUT`、`LLM_MAX_RETRIES`
- **Embedding（独立）**：`EMBEDDING_API_KEY`、`EMBEDDING_API_BASE`、`EMBEDDING_MODEL`。DeepSeek 无嵌入端点，需单独配 OpenAI 兼容商（推荐硅基流动 `BAAI/bge-m3`）；为空时自动回退 `LLM_*`。
- **Rerank**：`RERANK_ENABLED`、`RERANK_MODEL`、`RERANK_API_KEY`、`RERANK_API_BASE`、`RERANK_RECALL_K`
- **Hybrid Search / MeiliSearch**：`MEILISEARCH_URL`、`MEILISEARCH_MASTER_KEY`、`MEILISEARCH_INDEX`、`HYBRID_SEARCH_ENABLED`、`HYBRID_RRF_K`
- **Enterprise OCR / Graph RAG**：`OCR_ENABLED`、`OCR_API_KEY`、`OCR_API_BASE`、`OCR_MODEL`、`OCR_TIMEOUT`、`GRAPH_STORE_ENABLED`、`GRAPH_RETRIEVAL_ENABLED`、`NEO4J_*`。OCR 默认开启并通过硅基流动 OpenAI-compatible API 调用 DeepSeek-OCR（`deepseek-ai/DeepSeek-OCR`）；`OCR_API_KEY` 为空时依次回退到 `EMBEDDING_API_KEY`、`LLM_API_KEY`。Neo4j 默认关闭；OCR API 调用失败、Neo4j 不可用时均 fail-open，不影响普通 RAG。
- **基础设施**：`REDIS_HOST`、`CHROMA_HOST`、`CHROMA_COLLECTION_PREFIX`、`MINIO_*`、`MINIO_BUCKET`、`WEB_SEARCH_PROVIDER`、`TRACING_ENDPOINT`

FastAPI 用 **Redis DB 1**（Go 后端用 DB 0）。**切换嵌入模型后必须重建知识库索引**（旧向量与新模型不兼容）。嵌入临时文件用 `tempfile.gettempdir()`，跨平台（Windows 原生可跑）。

## 模块结构（`app/`）

- `chat/` —— LLM 调用、SSE 流式（`POST /chat`）；流尾补 `{type:'usage'}` 帧
- `rag/` —— Hybrid Search + 答案生成（`POST /rag/chat`）。检索由 `graph.py` 的 **LangGraph StateGraph** 编排：`recall`（本地召回：ChromaDB 向量召回 + MeiliSearch 关键词召回，RRF 融合）、`graph`（可选 Neo4j 图检索）与 `web`（联网搜索，按 `enable_web_search` 短路）并行 fan-out → `merge`（合并 + `rerank.py` 精排）产出 `sources`。sources 兼容旧索引，并可带 `page_no`、`sheet_name`、`start_offset`、`end_offset`、`quote`、`source_kind`、`entities`、`relations`。生成在图外做 token 流式，保住「先发 sources 帧再逐 token」契约。`service.py` 负责上下文拼接 / 流式生成 / 引用对齐。注入顺序：`system_prompt`（角色/风格）→ RAG 引用规则+上下文 → history → 当前问题（引用规则离问题最近）。检索仅用当前 `question`，history 仅注入生成阶段。
- `embedding/` —— 切片、嵌入、写 ChromaDB 与 MeiliSearch（`POST /embedding/build`、`DELETE /embedding/delete`）。`service.py:_load_document` 按扩展名分发 loader：pdf→`PyPDFLoader`、doc/docx→`Docx2txtLoader`、xls/xlsx→自定义 `_load_excel`（xlsx 用 openpyxl 只读、xls 用 xlrd，并输出 table-aware markdown、Sheet/列/行数元数据），图片→OCR 段，其余按纯文本；PDF/Office 可在原解析之外追加 OCR 段。文件解析/OCR 通过线程池执行，避免图片索引阻塞 FastAPI 事件循环和 `/health`。Sprint 14 起响应回传 `chunks`/`entities`/`relations`，包含精确引用、OCR、表格 QA 与 Graph RAG 元数据，供 Go 持久化。**支持的扩展名须与后端 `config.yaml` 的 `doc_exts` 白名单及前端 `accept` 三处对齐**。按 `EMBED_BATCH_SIZE`(64) 分批嵌入 + 分批 upsert 防 OOM。
- `ocr/` —— DeepSeek OCR API 适配层；`deepseek_ocr_provider` 通过硅基流动 OpenAI-compatible chat/completions API 调用 `deepseek-ai/DeepSeek-OCR` VLM 模型。图片以 base64 data URL 发送；PDF 仅识别可提取的内嵌图片，并保留原始 PDF 页码。API 调用失败时返回空段，普通索引继续执行。OCR 段写入 `source_kind=ocr`、`ocr_confidence`、`page_no`。不依赖 PaddleOCR、本地模型、GPU 或模型缓存卷。
- `graphstore/` —— 可选 Neo4j Graph RAG 适配层；索引期 best-effort upsert entity/relation，检索期输出 `source_kind=graph` 的 `SourceDocument`。Neo4j 不可用时降级为空结果，MySQL entity/relation 仍是 Go 侧持久化事实源。
- `memory/` —— Memory Center 内部能力（`POST /memory/extract`、`/memory/search`、`/memory/build`，`DELETE /memory/delete`）：抽取候选记忆、写入/删除 ChromaDB `memory_center` collection、按 `user_id`/scope/status 语义召回，并通过 `context_builder.py` 注入 Chat/RAG/Agent/Workflow。FastAPI 不读 MySQL，只处理 Go 传入的内容和 metadata。
- `agent/` —— 工具调用 agent（`POST /agent/run`）：绑定 `HttpToolSpec` 构建的 HTTP 工具（`httpx` 执行）+ 经 `langchain-mcp-adapters`（`MultiServerMCPClient`）从 SSE MCP 加载的工具，跑有界 think→act 循环，返回答案与 `steps` 轨迹。Sprint 12 另提供 `POST /agent/team/run`，按 Go 传入的 team config 产出多 Agent step trace。MCP 导入做保护，缺库时服务仍可运行。
- `workflow/` —— Workflow 2.0 Runtime（`POST /workflow/run`）。`engine.py` 从入口沿出边执行画布图 JSON，支持 start/llm/http/search/end 以及 Sprint 13 节点 condition/switch/loop/parallel/join/retry/wait/approval/webhook/memory/rag/agent/transform/code；节点输出以 id 存变量表供下游 `{{nodeId}}` 引用，definition 为空回退默认单节点 LLM。
- `evaluation/` —— 评测引擎（`POST /eval/run`，统一 `Result` 包装）。执行数据集用例对 Prompt/RAG/Agent/Workflow 目标的评测：Prompt 调 LLM，RAG/Agent/Workflow 复用现有运行时；`runner.py` 调度，`judge.py` 做 LLM-as-a-judge，`metrics.py` 做 JSON-aware 精确匹配与目标指标，向 Go 端返回 summary 与带 `caseId` 的单条结果。
- `llm/provider.py` —— LLM 提供方抽象（LangChain 接 OpenAI）。多模型路由：Go 把 `llm_config {api_base, api_key}` 随请求透传，按请求构建（LRU 缓存）客户端；未配置回退 `.env` 的 `LLM_*`。
- `vectorstore/chroma_client.py` —— ChromaDB HTTP 客户端
- `vectorstore/meili_client.py` —— MeiliSearch 关键词索引客户端，负责切片 upsert、按文档/知识库删除和关键词搜索
- `utils/web_search.py` —— 联网搜索层：provider 可插拔（`WEB_SEARCH_PROVIDER`，默认 duckduckgo，预留 tavily），统一三项防御（`asyncio.wait_for` 硬超时 / 正文截断 / 全异常 fail-open 降级）。暴露 `search_web_results`（结构化 `SourceDocument`，供 RAG 图与 workflow `search` 节点）与 `@tool web_search`（供 Chat 侧 tool-calling）
- `config/settings.py` —— Pydantic `BaseSettings`，从 `.env` 加载
- `api/router.py` —— 聚合各模块子路由，供 `main.py` 一次性挂载
- `tracing.py` —— OpenTelemetry（`FastAPIInstrumentor` + `HTTPXClientInstrumentor`），续接 Go 侧 W3C `traceparent`；`TRACING_ENDPOINT` 留空即 no-op

## SSE 契约

token 帧文本供前端 `extract` 取用；旁路帧 `{type:'sources'|'usage'|'title'|'status'|'memory'}` 由前端 `onMeta` 分拣。RAG 必须先发 `sources` 帧再逐 token。启用 `useMemory` 时，Go 会先召回记忆并把 `memory_context` 传入 FastAPI；所有流式响应经 Go 后端透传到浏览器。

## 测试

当前 unittest 覆盖：

- `tests.test_rerank`：rerank 降级与排序行为
- `tests.test_hybrid_search`：RRF 融合、关键词召回失败时降级为纯向量召回
- `tests.test_meili_client`：MeiliSearch 写入、删除与过滤表达式
- `tests.test_memory`：Memory 抽取 JSON 解析、ChromaDB build/search/delete、Context Builder 注入顺序
- `tests.test_agent_team`：Agent Team 基础编排、max_steps 与 step trace 契约
- `tests.test_workflow_runtime`：Workflow 2.0 condition/switch/loop/parallel/join/retry/wait/approval/webhook/memory/rag/agent/transform/code 节点运行时契约
- `tests.test_evaluation`：Prompt/RAG/Agent/Workflow 评测目标调用、summary/result 契约与指标
- `tests.test_enterprise_rag`：Sprint 14 精确引用、表格段解析、OCR 段、Neo4j fail-open 与 Graph RAG source 映射

改动 Workflow 2.0 Runtime 后请跑：

```bash
uv run python -m unittest tests.test_workflow_runtime
```

改动 RAG 检索、MeiliSearch 客户端或 rerank 逻辑后请跑：

```bash
uv run python -m unittest tests.test_rerank tests.test_hybrid_search tests.test_meili_client tests.test_enterprise_rag
```

改动 Evaluation Center 后请跑：

```bash
uv run python -m unittest tests.test_evaluation
```
