# AGENTS.md

This file provides guidance to Codex when working with code in this repository.

## 项目概览

**AI Workspace v1.2** —— 一个集成了 Chat、知识库、RAG、Memory Center、Agent Team、Agent Marketplace、提示词中心、工作流、MCP、工具中心、文件中心与仪表盘的个人 AI 平台。目标是作为个人 AI 中枢，替代 ChatGPT + Dify + OpenWebUI + Notion AI 的组合。

## 子项目文档（先看对应子目录的 AGENTS.md）

本仓库为三服务单体仓库，**改某一层前请先读该层的 `AGENTS.md`**，本根文件只保留跨服务的架构、契约与约定：

| 子项目 | 目录 | 文档 | 职责 |
|---|---|---|---|
| 前端 | `ai-workspace-web/` | [AGENTS.md](ai-workspace-web/AGENTS.md) | Vue3 + TS + Tailwind 4 + Radix Vue |
| Go 后端 | `ai-workspace-backend/` | [AGENTS.md](ai-workspace-backend/AGENTS.md) | 鉴权 / RBAC / 业务逻辑 / 资源归属 |
| AI 服务 | `ai-service/` | [AGENTS.md](ai-service/AGENTS.md) | 所有 LLM 交互（流式/嵌入/RAG/agent/工作流） |

## 技术栈

| 层级 | 技术 |
|---|---|
| 前端 | Vue3 + TypeScript + TailwindCSS 4 + Radix Vue + Lucide（`ai-workspace-web/`） |
| 后端 | Go 1.23 + Gin + GORM（`ai-workspace-backend/`） |
| AI 服务 | FastAPI 0.115 + LangGraph + LangChain + OpenAI（`ai-service/`） |
| 数据库 | MySQL 8 |
| 缓存 | Redis 7（localhost:6379） |
| 向量库 | ChromaDB（localhost:8000） |
| 关键词索引 | MeiliSearch（localhost:7700） |
| 图数据库（可选） | Neo4j（7474/7687，`docker-compose.infra.yml --profile graph`） |
| 对象存储 | MinIO（localhost:9000） |

## 架构

三层架构：Vue3 前端 → Go/Gin 后端（REST API）→ FastAPI AI 服务。Go 层负责鉴权 / RBAC / 业务逻辑；FastAPI 负责所有 LLM 交互。**后端不读 LLM，FastAPI 不读 MySQL**，二者经 `pkg/fastapi/` 统一客户端 HTTP 通信。RAG 本地召回由 ChromaDB 向量检索 + MeiliSearch 关键词检索组成，经 RRF 融合后可再 rerank；Sprint 14 Enterprise RAG 索引阶段生成页码/Sheet/offset/quote 精确引用、表格元数据、OCR 文本段与实体关系，FastAPI 回传后由 Go 持久化到 MySQL，并可选同步 Neo4j 供 Graph RAG 图检索。Memory Center 元数据落 MySQL，语义向量由 FastAPI 写入 ChromaDB 独立 collection，并通过统一 Context Builder 注入 Chat/RAG/Agent/Workflow。

```
Vue3 (3000) → Go/Gin (8080) → FastAPI (8001) → [Redis, ChromaDB, MeiliSearch, MinIO] → LLM
```

## 快速启动

> 各服务的完整命令、配置项、规范见对应子目录 `AGENTS.md`。下表为最小启动序列。

```bash
# 1. 基础设施（MySQL/Redis/MinIO/ChromaDB/MeiliSearch 全 Docker 化）
docker-compose -f docker-compose.infra.yml up -d

# 2. 前端（ai-workspace-web/，pnpm）
pnpm install && pnpm dev            # 3000，代理 /api → :8080

# 3. Go 后端（ai-workspace-backend/）
make run                            # 8080，config.yaml

# 4. AI 服务（ai-service/，uv）
cp .env.example .env && uv sync && uv run python main.py   # 8001
```

默认凭证：MySQL `root/123456`，管理员 `admin/123456`（首登强制改密）。FastAPI 用 Redis DB 1，Go 用 DB 0。**注意**：应用容器与本机开发进程端口冲突（3000/8080/8001），二者择一。

### 容器化整栈（可选）

```bash
docker-compose -f docker-compose.infra.yml up -d
cp ai-service/.env.example ai-service/.env   # 填入真实 LLM_* / EMBEDDING_*，尤其 EMBEDDING_API_KEY
docker-compose -f docker-compose.app.yml up -d --build      # 入口 http://localhost:3000
```

两个 compose 显式共享网络 `ai-workspace-net`（服务均声明该网络，避免 Docker Compose v5 默认网络标签漂移）；后端用 `config.docker.yaml`，AI 服务通过 `docker-compose.app.yml` 的 `env_file` 加载 `ai-service/.env`，并用容器内主机名覆盖 Redis/ChromaDB/MinIO/MeiliSearch 地址；前端 nginx 反代 `/api`（已配 SSE 透传 `proxy_buffering off`）；后端公开 `GET /health` 供健康检查。

`docker-compose.app.yml` 使用镜像构建模式，不挂载应用源码。项目代码、依赖、Dockerfile 或前端构建产物变更后，需要重新执行 `docker-compose -f docker-compose.app.yml up -d --build` 才会进入容器；仅 `ai-service/.env`、后端 `config.docker.yaml` 这类配置变更可通过重启容器生效。`ai-service/.env` 不要提交；`EMBEDDING_API_KEY` 留空或保持 `sk-xxx` 占位值时，知识库索引会在删除旧索引前失败并返回明确配置错误。

### 本地基础设施（`docker-compose.infra.yml`）

MySQL 8（3306，`mysql-data`）、Redis 7（6379，AOF）、MinIO（9000 API / 9011 控制台）、ChromaDB（8000）、MeiliSearch（7700，`meili-data`），各自持久化卷。Neo4j 为可选 Graph RAG 服务，使用 `docker-compose -f docker-compose.infra.yml --profile graph up -d` 启动。

### 数据库

`docker-compose.infra.yml` 把 `ai-workspace/sql/init.sql` 挂为 MySQL 初始化脚本（仅数据卷首次执行），该文件是当前 schema 快照与种子数据。后端 schema 变更以 `ai-workspace-backend/migrations/` 为主线，通过 `make migrate-up` / `make migrate-version` 等命令显式执行；HTTP 服务启动不自动迁移。**维护约定：任何表结构变更必须同步更新 GORM model、repository、migration、init.sql 与必要测试数据**（`docker exec ai-workspace-mysql mysqldump -uroot -p123456 --no-data ai_workspace` 可重导出快照）。

## 测试

- 前端：vitest（`pnpm test`），覆盖 utils/api/composables。
- Go 后端：`go test ./...`，service 层已有覆盖。
- AI 服务：unittest 覆盖 rerank、Hybrid Search/RRF、MeiliSearch 客户端、Memory extract/search/context builder；CI 暂为 uv 冻结安装 + 导入冒烟。
- CI（`.github/workflows/ci.yml`）：Go gofmt/vet/test/build、前端 OpenAPI 契约校验 + vue-tsc/vitest/build、AI 服务 uv 冻结安装 + 导入冒烟。

## 跨服务契约（关键，改任一端都要核对）

- **SSE 流式**：Chat/RAG 用原生 `fetch()`（Axios 不支持 SSE）。前端共用 `api/sse.ts:streamSSE`；FastAPI 产出 token 帧 + 旁路帧 `{type:'sources'|'usage'|'title'|'status'|'memory'}`；Go handler 透传到浏览器。RAG 须先发 `sources` 帧再逐 token，流尾补 `{type:'usage'}`。启用 `useMemory` 时，Go 先召回当前用户记忆并下发 `{type:'memory'}` 帧。
- **Memory Center**：Go 负责 `/api/memory/*`、MySQL 元数据、`user_id` 归属、抽取结果落库与 `memory_embedding_task` 状态；FastAPI 负责 `/memory/extract`、`/memory/build`、`/memory/search`、`/memory/delete`，只处理 Go 传入的内容和 metadata，不直接读 MySQL。
- **Agent Team / Marketplace**：Go 负责 `/api/agent/template/*`、`/api/agent/team/*`、`/api/agent/run/:id/steps`、模板可见性、Team `create_by` 归属、`agent_run` 与 `agent_run_step` 持久化；FastAPI 负责内部 `POST /agent/team/run`，按 Go 传入的 team config 执行并返回 step trace，不直接读 MySQL。
- **多模型路由**：Go 按会话/请求模型名查 `chat_model`，把 `api_url`/`api_key` 以 `llm_config {api_base, api_key}` 随 `/chat`、`/rag/chat` 透传，FastAPI 按请求构建（LRU 缓存）客户端；未配置回退 `.env` 的 `LLM_*`。`llm_config` 仅内网流转。
- **嵌入管道**：Go 异步调 FastAPI `POST /embedding/build`；FastAPI 写入 ChromaDB 向量索引与 MeiliSearch 关键词索引，删除文档/知识库时两套索引必须一起清理；状态流转 `kb_document.status`：PENDING→PROCESSING→DONE/FAILED；`kb_chunk_task.task_status`：PENDING/RUNNING/SUCCESS/FAILED。文档类型白名单须三处对齐：后端 `config.yaml` 的 `doc_exts`（pdf/txt/md/doc/docx/xls/xlsx/png/jpg/jpeg/bmp/tif/tiff/webp）、FastAPI 嵌入 loader、前端 `accept`。OCR 默认通过硅基流动 OpenAI-compatible API 调用 `deepseek-ai/DeepSeek-OCR`，无需本地模型、GPU 或模型缓存卷；文件解析/OCR 在线程池中执行，避免图片索引阻塞 FastAPI 事件循环；扫描 PDF/图片会生成 `source_kind=ocr` 的可引用文本段，OCR API 失败时 fail-open 降级。
- **链路追踪**：OpenTelemetry 串联 Gin→FastAPI，W3C `traceparent` 传播；两端经端点开关（Go `config.tracing.endpoint`、FastAPI `TRACING_ENDPOINT`），留空 no-op。与既有 `X-Request-ID` 并存。
- **FastAPI 内部接口**（不对客户端暴露）：`POST /chat`、`/rag/chat`、`/embedding/build`、`/agent/run`、`/agent/team/run`、`/workflow/run`、`/memory/extract`、`/memory/search`、`/memory/build`，`DELETE /embedding/delete`、`/memory/delete`。健康检查 `GET :8001/health`。Go 统一经 `pkg/fastapi` 调用，透传 `X-Request-ID` 与 `traceparent`，按调用类型分级 timeout；非流式 JSON 调用只对传输错误和 HTTP 502/503/504 重试一次，并以 `fastapi.Error` 返回结构化错误。

## 资源归属（防 IDOR，Go 后端强约束）

用户私有资源按当前用户隔离。归属列名不一致：KB/文档/Agent/Workflow/Prompt/Tool/MCP→`create_by`；Chat/RAG 会话/消息/Memory→`user_id`；文件→`upload_by`。**唯一强制入口**下沉在 `internal/repository/`：`owned.go` 统一 404/403 与归属列语义，Chat/KB/File/User/Usage/Dashboard/Job/RAG/Agent/Prompt/Tool/MCP/Workflow/Memory 等专用 repository 封装查询、分页、状态更新与事务删除；service 层只做业务编排并持有 repository 接口。**禁止在 service 层手写 GORM 查询或 `Where("create_by = ?")` 字面量**。详见后端 AGENTS.md。

## RBAC / 鉴权

JWT Claims：`userID`、`username`、`roles`（带 `ROLE_` 前缀）。中间件注入 `gin.Context`，`AdminRequired()` 校验 `ROLE_ADMIN`。前端从 `/auth/info` 的 roles 暴露 `isAdmin`，隐藏系统菜单、路由守卫加载用户信息。`chat_model.api_key` AES-256-GCM 加密落库；CORS 白名单、限流分级、强制改密详见后端 AGENTS.md。

## 关键 API 约定

所有端点以 `/api/` 为前缀，标准响应包装（`code`/`message`/`data`）来自 `internal/common/result.go`。现有 CRUD 路径保留兼容；新增资源接口优先使用资源化命名：`GET /:id` 获取详情、`POST /add` 创建、`PUT /:id` 或明确约定的 `PUT /update` 更新、`DELETE /:id` 删除，避免继续新增与 HTTP Method 重复表意的动词路径。

- **Auth**：`POST /api/auth/login`、`/logout`、`GET /api/auth/info`
- **用户管理**：`/api/user/`（page/add/update/delete/status）—— 仅管理员；bcrypt，更新时用户名不可变
- **Chat**：`POST /api/chat/send`（SSE），会话 CRUD `/api/chat/session/`
- **KB/RAG**：`/api/kb/`、`/api/document/`、`/api/rag/chat`（SSE）、`/api/rag/rebuild`。问答会话独立持久化（`rag_session`/`rag_message`，归属 `user_id`，每会话绑一个 `kb_id`），路由 `/api/rag/session/`（list?kbId=/add/`:id` 改名/`:id/prompt`/`:id` 删/`:id/messages` 历史与清空）。`RAGChat` 以 `sessionId` 为键，持久化问题+断连保存回复（含 `sources` JSON）、首问自动起名（`{type:'title'}` 帧）、透传会话 `system_prompt`。本地召回支持 ChromaDB + MeiliSearch Hybrid Search，并用 RRF 融合排序；开启 `GRAPH_RETRIEVAL_ENABLED=true` 时并入 Neo4j 图检索候选；sources 可携带 `page_no`/`sheet_name`/offset/quote/source_kind/entities/relations，用于精确引用、OCR、表格 QA 与 Graph RAG 展示。
- **Memory**：`/api/memory/page`、`GET /:id`、`POST /add`、`PUT /:id`、`DELETE /:id`、`POST /extract`、`POST /search`、`POST /:id/disable`。元数据私有归属 `user_id`；语义向量由 FastAPI 写入 ChromaDB `memory_center` collection；Chat/RAG/Agent/Workflow 请求可用 `useMemory` 召回并注入上下文。
- **Files**：`/api/file/`（MinIO）。服务端校验大小上限与扩展名白名单（`upload.file_exts`/`doc_exts`），存储用 `http.DetectContentType` 嗅探真实 MIME；presign 过期 1h；校验逻辑在 `internal/common/upload.go`。
- **Monitor / Observability**：`GET /api/dashboard/stats`（按用户计数）；`/api/monitor/server`、`/api/monitor/health`、`/health` —— server/health 仅管理员，指标取自 `gopsutil`，探测 Redis/FastAPI/MinIO/MeiliSearch；`/api/observability/calls/page`、`/api/observability/cost/summary`、`/api/observability/models/ranking`、`/api/observability/audit/page`、`GET/PUT /api/observability/prices` 返回当前用户 LLM 调用日志、token/latency/status/error_rate、模型排名、审计日志与模型价格成本估算，模型价格写入仅管理员并记录审计。Chat/RAG SSE 收尾记录日志，Agent/Agent Team/Workflow 同步运行记录日志，记录失败不影响原请求。
- **Agent**：`/api/agent/`（list/get/add/update/delete + `POST /{id}/run` + `POST /{id}/run/stream`）—— 私有 `create_by`。Sprint 12 新增 Marketplace 与 Team：`GET /template/list`、`POST /template/import`、`GET /team/page`、`GET /team/:id`、`POST /team/add`、`PUT /team/:id`、`DELETE /team/:id`、`POST /team/:id/run`、`GET /run/:id/steps`。
- **Workflow**：`/api/workflow/`（list/get/add/update/delete + `POST /{id}/run`）—— 私有。Sprint 13 Workflow 2.0 Runtime：`definition` 为 Vue Flow 画布 JSON，FastAPI `engine.py` 支持 start/llm/http/search/end 与 condition/switch/loop/parallel/join/retry/wait/approval/webhook/memory/rag/agent/transform/code；Go 持久化 `workflow_run`、`workflow_run_step`、`workflow_approval`，并提供 `/run/page`、`/run/:id`、`/run/:id/steps`、cancel/retry、approval list/approve/reject。Run 按 `user_id` 私有隔离，Workflow 定义按 `create_by` 归属。
- **Job**：`/api/job/`（page/handlers/add/update/delete/status + `run/{id}`、`log/page`、`log/clean`）—— 仅管理员；`robfig/cron/v3`
- **Prompt**：`/api/prompt/`（list/get/add/update/delete）—— 私有。与 chat/RAG 打通：输入框 `/` 唤起 `PromptPicker`，可插入或「设为会话系统提示词」（写 `chat_session`/`rag_session` 的 `system_prompt`）
- **Tool / Plugin / Webhook / SDK**：`/api/tool/`（list/get/add/update/delete）—— 私有；`tool_type` http/builtin，`config` 为 JSON。Sprint 16A 新增 `/api/plugin/list`、`GET /api/plugin/:id`、`POST /api/plugin/import`、`DELETE /api/plugin/:id`，导入 Plugin Manifest 后自动生成 Tool Center HTTP 工具（名称 `<plugin>.<tool>`）。Sprint 16B 新增 `/api/webhook/endpoint/*`、`/api/webhook/event/page` 与公开触发 `POST /api/webhook/trigger/:path`，使用 `X-AI-Workspace-Signature: sha256=<hmac>` 校验后触发 Workflow。Sprint 16C 维护 `openapi/ai-workspace.v1.yaml` 与 `scripts/generate-sdk.*` 生成 TS/Python SDK。
- **MCP**：`/api/mcp/`（list/get/add/update/delete + `POST /test/{id}`）—— 私有；`transport` sse/stdio
- **Evaluation Center**：`/api/eval/`（dataset/page, dataset/add, case/page, case/add, experiment/page, experiment/:id/report, experiment/:id/compare, experiment/run）—— 评测数据集、用例和实验；私有归属 `create_by`；Go 异步调用 FastAPI `/eval/run` 执行 Prompt/RAG/Agent/Workflow 目标评测，支持 LLM-as-a-judge、精确匹配、目标指标、报告与实验对比。

## 数据库关键表

- `sys_user`/`sys_role`/`sys_user_role`（+ `sys_menu`/`sys_role_menu`）—— RBAC（`role_code` 带 `ROLE_` 前缀）
- `usage_daily` —— 按用户/日聚合的用量统计，仪表盘数据源
- `llm_call_log`/`model_price`/`audit_log` —— v2 Observability / Audit / Cost 基础版；`llm_call_log.user_id` 隔离当前用户调用记录，记录 Chat/RAG/Agent/Agent Team/Workflow 的 module/model/token/latency/status/request_id/trace_id；`model_price` 按 provider+model 维护每 1k token 输入/输出价格，可由管理员在调用观测页维护，未配置价格时成本回退 0；`audit_log` 记录敏感治理操作（如模型价格维护）的 action/resource/ip/user_agent/request_id/detail
- `chat_session`/`chat_message`/`chat_model` —— chat。`chat_session.summary`+`summary_upto_id` 为滚动摘要（超 `summarizeThreshold`(40) 时 Go 异步调 FastAPI `/chat/summarize` 压缩旧消息）；上下文 = system prompt + summary + id>summary_upto_id 的最近消息。`chat_model` 由 Go 完全管理，FastAPI 不读 MySQL。
- `kb_knowledge_base`/`kb_document`/`kb_chunk_task`/`kb_chunk_metadata`/`kb_entity`/`kb_relation` —— 知识库 + Enterprise RAG 管道；chunk metadata 保存页码、Sheet、offset、quote、source_kind 与 OCR bbox/confidence，entity/relation 保存 Graph RAG 元数据；Neo4j 为可选图检索索引
- `rag_session`/`rag_message` —— 知识库问答（与 chat 同构独立成表，归属 `user_id`、绑 `kb_id`、`system_prompt`、`sources` JSON）；多轮取最近 N 条历史，不做滚动摘要
- `memory_item`/`memory_embedding_task` —— Memory Center（归属 `user_id`）；长期偏好、画像、项目事实、约束、决策和会话记忆；`status` 1=启用、0=禁用；构建任务 `PENDING/RUNNING/SUCCESS/FAILED`
- `file_info` —— 文件中心（`upload_by`）
- `agent`（`tools` JSON 数组）、`agent_template`、`agent_team`、`agent_run`、`agent_run_step` —— Agent / Agent Team / Marketplace（Team 归属 `create_by`，Run 归属 `user_id`，step trace 可查询）
- `workflow`（`definition` JSON）
- `sys_job`/`sys_job_log` —— cron + 日志（`sys_job.status` 0=运行/1=暂停；`sys_job_log` 无 `deleted`、物理删除、仅 `create_time`）
- `prompt`、`tool`、`plugin`、`webhook_endpoint`、`webhook_event`、`mcp_server`（`transport` sse/stdio）
- `eval_dataset`/`eval_case`/`eval_experiment`/`eval_result` —— 评测中心数据（归属 `create_by`，`eval_experiment.status` RUNNING/SUCCESS/FAILED，`eval_result` 存储 metrics 评分）

所有表用 `BIGINT AUTO_INCREMENT` 主键、`deleted BIGINT` 软删除（GORM soft_delete **milli 模式**：0=未删，非 0=删除毫秒时间戳）、`utf8mb4`。`sys_user`/`sys_role` 唯一键为复合 `(username, deleted)`/`(role_code, deleted)`，软删后可重建同名。时间戳由 GORM 自动填充（`sys_job_log` 例外）。

## Sprint 路线图

1. Sprint 1 ✓ —— JWT 认证、RBAC（Spring Boot 已废弃，见 S10）
2. Sprint 2 ✓ —— SSE 流式 + Markdown 的 Chat
3. Sprint 3 ✓ —— 文件中心（MinIO）+ 知识库 CRUD + 文档管理
4. Sprint 4 ✓ —— RAG 管道：异步嵌入；SSE 代理
5. Sprint 5 ✓ —— 仪表盘统计
6. Sprint 6 ✓ —— 系统监控；Agent + Workflow；动态 cron 调度
7. Sprint 7 ✓ —— 提示词中心、工具中心、MCP 注册表；MCP 连通性检测
8. Sprint 8 ✓ —— Agent 运行时工具使用：真实 HTTP 工具 + SSE MCP 工具加载
9. Sprint 9 ✓ —— 架构优化：统一 FastApiClient、线程池隔离、上下文有界化、前端 streamSSE（Element Plus 已废弃，UI 栈迁移至 Tailwind 4 + Radix Vue）
10. Sprint 10 ✓ —— 后端迁移至 Go（Gin + GORM），替换 Spring Boot
11. Sprint 11 ✓ —— Memory Center：长期记忆、语义召回、Context Builder、Chat/RAG/Agent/Workflow `useMemory`
12. Sprint 12 ✓ —— Multi-Agent 与 Agent Marketplace：系统角色模板、模板导入、Agent Team CRUD、基础 Team Run 与 step trace
13. Sprint 13 ✓ —— Workflow 2.0 Runtime：Run/Step/Approval 持久化、条件/分支/循环/并行/重试/等待/审批/Webhook/Memory/RAG/Agent/Transform/Code 节点、取消/重试/审批流
14. Sprint 14 ✓ —— Enterprise RAG：精确引用（页码/Sheet/offset/quote）、表格 QA 元数据、OCR 扫描件/图片索引、Graph RAG entity/relation 持久化、可选 Neo4j 图数据库检索与 sources 展示
15. Sprint 15 ✓ —— Evaluation Center：评测数据集、评测用例、评测实验、Prompt/RAG/Agent/Workflow 目标执行、LLM-as-a-judge、精确匹配、实验报告与对比
16. Sprint 16 ✓ —— Plugin / Webhook / SDK：Plugin Manifest 导入、Webhook HMAC 签名触发 Workflow、OpenAPI spec 与 TS/Python SDK 生成脚本
17. Sprint 17 ✓ —— Observability / Audit / Cost Center：调用日志、模型价格、审计日志、错误率/成功率、模型排名、用户维度成本汇总 API 与前端“调用观测”页面
18. Sprint 18A ✓ —— Contract Gates：`pnpm run openapi:check` 校验 OpenAPI、Plugin/Webhook 外部路径与 SDK 生成脚本，并接入 CI
19. Sprint 18B/18C ✓ —— Docker / DB Hardening：Compose v5 显式网络、MySQL DSN 自动 utf8mb4、种子数据中文乱码修复迁移
20. Sprint 19A ✓ —— API Contract Upgrade：Go→FastAPI 内部契约补齐 request_id、traceparent、timeout 分级、瞬时错误 retry 与 structured error

# Superpowers-ZH 中文增强版

本项目已安装 superpowers-zh 技能框架（20 个 skills）。

## 核心规则

1. **收到任务时，先检查是否有匹配的 skill** —— 哪怕只有 1% 的可能性也要检查
2. **设计先于编码** —— 收到功能需求时，先用 brainstorming skill 做需求分析
3. **测试先于实现** —— 写代码前先写测试（TDD）
4. **验证先于完成** —— 声称完成前必须运行验证命令

## 可用 Skills

Skills 位于 `.claude/skills/` 目录，每个 skill 有独立的 `SKILL.md` 文件。

- **brainstorming**: 在任何创造性工作之前必须使用此技能——创建功能、构建组件、添加功能或修改行为。在实现之前先探索用户意图、需求和设计。
- **chinese-code-review**: 中文 review 沟通参考——话术模板、分级标注、国内团队常见反模式应对。仅在用户显式 /chinese-code-review 时调用。
- **chinese-commit-conventions**: 中文 commit 与 changelog 配置参考。仅在用户显式 /chinese-commit-conventions 时调用。
- **chinese-documentation**: 中文文档排版参考——中英文空格、全半角标点、术语保留。仅在用户显式 /chinese-documentation 时调用。
- **chinese-git-workflow**: 国内 Git 平台配置参考——Gitee、Coding.net、极狐 GitLab、CNB。仅在用户显式 /chinese-git-workflow 时调用。
- **dispatching-parallel-agents**: 当面对 2 个以上可以独立进行、无共享状态或顺序依赖的任务时使用
- **executing-plans**: 当你有一份书面实现计划需要在单独的会话中执行，并设有审查检查点时使用
- **finishing-a-development-branch**: 当实现完成、所有测试通过、需要决定如何集成工作时使用
- **mcp-builder**: MCP 服务器构建方法论 —— 系统化构建生产级 MCP 工具
- **receiving-code-review**: 收到代码审查反馈后、实施建议之前使用
- **requesting-code-review**: 完成任务、实现重要功能或合并前使用，用于验证工作成果是否符合要求
- **subagent-driven-development**: 当在当前会话中执行包含独立任务的实现计划时使用
- **systematic-debugging**: 遇到任何 bug、测试失败或异常行为时使用，在提出修复方案之前执行
- **test-driven-development**: 在实现任何功能或修复 bug 时使用，在编写实现代码之前
- **using-git-worktrees**: 当需要开始与当前工作区隔离的功能开发，或在执行实现计划之前使用
- **using-superpowers**: 在开始任何对话时使用——确立如何查找和使用技能
- **verification-before-completion**: 在宣称工作完成、已修复或测试通过之前使用，必须运行验证命令并确认输出
- **workflow-runner**: 在 Codex / OpenClaw / Cursor 中直接运行 agency-orchestrator YAML 工作流
- **writing-plans**: 当你有规格说明或需求用于多步骤任务时使用，在动手写代码之前
- **writing-skills**: 当创建新技能、编辑现有技能或在部署前验证技能是否有效时使用

## 如何使用

当任务匹配某个 skill 时，使用 `Skill` 工具加载对应 skill 并严格遵循其流程。绝不要用 Read 工具读取 SKILL.md 文件。

如果你认为哪怕只有 1% 的可能性某个 skill 适用于你正在做的事情，你必须调用该 skill 检查。
