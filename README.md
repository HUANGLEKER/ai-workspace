# AI Workspace

> 个人 AI 中枢平台 —— 集成 Chat、知识库、RAG、Memory Center、Agent Team、Agent Marketplace、提示词中心、工作流、MCP、工具中心、文件中心与仪表盘，目标是以单一自托管平台替代 **ChatGPT + Dify + OpenWebUI + Notion AI** 的组合。

![version](https://img.shields.io/badge/version-1.2-blue) ![go](https://img.shields.io/badge/Go-1.23-00ADD8) ![vue](https://img.shields.io/badge/Vue-3-42b883) ![python](https://img.shields.io/badge/FastAPI-0.115-009688) ![license](https://img.shields.io/badge/license-private-lightgrey)

---

## 1. 项目介绍

**AI Workspace** 是一个面向个人/小团队的一体化 AI 工作平台。它将分散在多个 SaaS 工具中的 AI 能力收敛到一套自托管系统内，统一鉴权、统一数据归属、统一对接 LLM。

### 业务目标

| 目标 | 说明 |
|---|---|
| **统一 AI 入口** | 一个账号体系（RBAC）下完成对话、检索、内容生成、自动化等全部 AI 任务 |
| **私有知识库 + Enterprise RAG** | 上传文档/扫描件/图片自动向量化，问答时检索增强，答案可溯源；支持页码/Sheet/偏移精确引用、表格 QA 元数据、OCR 文本段与可选 Neo4j Graph RAG |
| **Memory Center** | 抽取长期偏好、项目事实、约束和决策，语义召回后注入 Chat/RAG/Agent/Workflow 上下文 |
| **Agent Team + Marketplace** | 系统角色模板可导入为个人 Agent，Agent Team 可编排多角色运行并持久化 step trace |
| **可编排自动化** | 通过 Agent（工具调用循环）、Workflow 2.0 Runtime（Vue Flow 画布、Run/Step/Approval 持久化、条件/循环/并行/重试/等待/审批等节点）、Cron Job 实现任务自动化 |
| **调用观测与成本治理** | Chat、RAG、Agent、Agent Team、Workflow 记录 LLM 调用日志，按用户查询 token、延迟、错误率、模型排名与基于模型价格的成本估算；管理员可维护 provider+model 单价并产生审计日志 |
| **评测中心** | 提供评测数据集、评测用例、实验运行、报告与实验对比能力，支持 Prompt/RAG/Agent/Workflow 目标评测、LLM-as-a-judge 评分与精确匹配 |
| **可扩展工具生态** | 内置工具中心 + Plugin Manifest 导入 + Webhook 外部触发 + MCP（Model Context Protocol）服务器注册表，按需为 Agent/Workflow 装配能力 |
| **数据自主可控** | 全部数据（MySQL/Redis/MinIO/ChromaDB/MeiliSearch）本地持久化，密钥加密落库，多用户资源严格隔离 |
| **多模型路由** | 任意 OpenAI 兼容提供商可即插即用；按会话/请求动态选择模型 |

### 核心模块

`Chat（SSE 流式）` · `知识库 & RAG` · `Memory Center` · `Agent Team` · `Agent Marketplace` · `提示词中心` · `Agent` · `Workflow` · `Plugin` · `Webhook` · `MCP` · `工具中心` · `文件中心` · `定时任务` · `仪表盘 & 系统监控` · `调用观测` · `评测中心`

---

## 2. 技术架构

三层架构：**Vue3 前端 → Go/Gin 后端（REST + RBAC + 业务逻辑）→ FastAPI AI 服务（全部 LLM 交互）**。Go 层永不直接调用 LLM；FastAPI 永不直接读 MySQL。两者通过内网 HTTP 通信。RAG 本地召回由 ChromaDB 向量检索 + MeiliSearch 关键词检索组成，经 RRF 融合后可再 rerank；Sprint 14 起索引阶段会生成 chunk 精确引用元数据、表格 Sheet/列信息、OCR 文本段与实体关系，FastAPI 将结果回传 Go 后持久化到 MySQL，并可选同步 Neo4j 供 Graph RAG 图检索。Memory Center 元数据落 MySQL，语义向量由 FastAPI 写入 ChromaDB 独立 collection，并通过 Context Builder 注入各类 AI 调用。

### 架构图

```mermaid
graph TB
    subgraph Client["客户端"]
        U[浏览器]
    end

    subgraph Frontend["前端 :3000"]
        WEB[Vue3 + TS + Tailwind4 + Radix Vue<br/>nginx 反代 /api · SSE 透传]
    end

    subgraph Backend["Go 后端 :8080 (Gin + GORM)"]
        MW[中间件: JWT / RBAC / CORS / 限流 / 日志]
        SVC[业务层: auth/chat/kb/memory/file/agent<br/>workflow/job/prompt/tool/mcp/monitor]
        SCH[Cron 调度器 robfig/cron]
    end

    subgraph AI["FastAPI AI 服务 :8001 (LangGraph + LangChain)"]
        CHAT[chat 流式]
        RAG[rag 检索+生成]
        EMB[embedding 嵌入管道]
        MEM[memory 抽取+语义召回]
        AG[agent 工具调用循环<br/>agent team 基础编排]
        WF[workflow 引擎]
        EVAL[evaluation 评测引擎<br/>Prompt/RAG/Agent/Workflow]
    end

    subgraph Infra["基础设施 (Docker)"]
        MYSQL[(MySQL 8)]
        REDIS[(Redis 7)]
        MINIO[(MinIO S3)]
        CHROMA[(ChromaDB)]
        MEILI[(MeiliSearch)]
    end

    LLM[/外部 LLM / Embedding / Rerank<br/>OpenAI 兼容/]

    U --> WEB --> MW --> SVC
    SVC --> SCH
    SVC -->|HTTP 内网| CHAT
    SVC -->|HTTP 内网| RAG
    SVC -->|HTTP 内网| EMB
    SVC -->|HTTP 内网| MEM
    SVC -->|HTTP 内网| AG
    SVC -->|HTTP 内网| WF
    SVC -->|HTTP 内网| EVAL
    SVC --> MYSQL
    SVC --> REDIS
    SVC --> MINIO
    CHAT --> LLM
    RAG --> CHROMA
    RAG --> MEILI
    RAG --> LLM
    EMB --> CHROMA
    EMB --> MEILI
    EMB --> MINIO
    EMB --> LLM
    MEM --> CHROMA
    MEM --> LLM
    AG --> LLM
    WF --> LLM
    EVAL --> LLM
    CHAT --> REDIS
```

### 请求流转（以 RAG 问答为例）

```mermaid
sequenceDiagram
    participant B as 浏览器
    participant G as Go 后端 :8080
    participant F as FastAPI :8001
    participant C as ChromaDB
    participant M as MeiliSearch
    participant L as LLM

    B->>G: POST /api/rag/chat (JWT, fetch SSE)
    G->>G: 鉴权 + 资源归属校验 + 限流
    G->>F: POST /rag/chat (透传 llm_config)
    F->>C: 向量检索
    F->>M: 关键词检索
    C-->>F: 向量候选
    M-->>F: 关键词候选
    F->>F: RRF 融合 + 可选 rerank 精排
    F->>L: prompt + 上下文 → 流式生成
    L-->>F: token 流
    F-->>G: SSE (sources 帧 + content 帧)
    G-->>B: SSE 透传 (proxy_buffering off)
```

---

## 3. 技术栈

| 层级 | 技术 |
|---|---|
| **前端** | Vue 3.5 · TypeScript 5.7 · Vite 6 · TailwindCSS 4（`@tailwindcss/vite` + typography）· Radix Vue（headless 组件）· lucide-vue-next（图标）· Pinia · Vue Router 4 · Vue Flow（工作流画布）· markdown-it + highlight.js + mermaid（解析下放 Web Worker）· DOMPurify · Vitest |
| **后端** | Go 1.23 · Gin · GORM（+ soft_delete 插件）· JWT · robfig/cron v3（动态调度）· zap + lumberjack（日志）· gopsutil（监控）· Viper（配置）· Swagger/swag |
| **AI 服务** | Python · FastAPI 0.115 · LangGraph · LangChain · OpenAI SDK · langchain-mcp-adapters（MCP 工具）· httpx · uv（依赖管理） |
| **数据库** | MySQL 8（utf8mb4，软删除，SQL migration + init 快照）|
| **缓存** | Redis 7（后端 DB 0 / AI 服务 DB 1，AOF 持久化）|
| **向量库** | ChromaDB（HTTP 客户端模式）|
| **关键词索引** | MeiliSearch（Hybrid Search 关键词召回，RRF 融合）|
| **对象存储** | MinIO（S3 兼容）|
| **可观测** | OpenTelemetry（Go `otelgin` + FastAPI 自动埋点，OTLP/HTTP 导出）· W3C traceparent 跨服务串联 · X-Request-ID 文本关联 · LLM Call Log / Cost 基础统计 |
| **DevOps** | Docker Compose（基础设施 + 应用双栈）· nginx（前端反代 + SSE 透传）· GitHub Actions CI |

---

## 4. 项目结构

```
AI Workspace/
├── ai-workspace-web/              # 前端（Vue3 + TS + Tailwind4 + Radix Vue）
│   └── src/
│       ├── api/                   # Axios HTTP 客户端模块（sse.ts 为共用 SSE 工具）
│       ├── views/                 # 页面组件（chat / knowledge / memory / agent / workflow ...）
│       ├── components/ui/         # 统一组件库（AppButton/AppInput/AppDialog… 经 index.ts 出口）
│       ├── components/workflow/   # Vue Flow 工作流画布
│       ├── composables/           # 可复用组合式函数
│       ├── stores/                # Pinia 状态管理
│       ├── router/                # Vue Router + 路由守卫（按角色控制菜单）
│       ├── layout/                # 外壳 / 布局组件
│       └── types/                 # TypeScript 类型定义
│
├── ai-workspace-backend/          # Go 后端（Gin + GORM）
│   ├── cmd/server/                # 程序入口（main.go）
│   ├── cmd/migrate/               # 独立 schema migration CLI（golang-migrate）
│   ├── internal/
│   │   ├── handler/               # Gin handler（各业务模块，含 memory、eval 等）
│   │   ├── service/               # 业务编排层（鉴权后调用 repository / FastAPI / MinIO）
│   │   ├── repository/            # 数据访问层（DAO）：专用 repository + OwnedRepository[T] 统一查询/分页/归属
│   │   ├── model/                 # GORM 模型（软删除 / Owned 接口）
│   │   ├── router/router.go       # 路由分层 public → auth → admin（含 otelgin 追踪中间件）
│   │   ├── middleware/            # JWT / CORS / 限流 / 日志 / Recovery / AdminRequired
│   │   ├── config/                # Viper 配置加载（config.Global）
│   │   ├── scheduler/             # 动态 cron 调度器
│   │   └── common/                # 标准响应包装 + 上传校验
│   ├── migrations/                # SQL migration（000001_init 为当前 schema 基线）
│   ├── pkg/                       # 基础设施客户端：database/redis/minio/logger/fastapi/crypto/tracing
│   ├── config.yaml                # 本地开发配置
│   ├── config.docker.yaml         # 容器内配置（主机名为 compose 服务名）
│   └── Makefile                   # run / build / swag / tidy / migrate-*
│
├── ai-service/                    # FastAPI AI 服务（LangGraph + LangChain）
│   └── app/
│       ├── chat/                  # LLM 调用 + SSE 流式
│       ├── rag/                   # Hybrid Search（向量 + 关键词 + RRF）+ rerank + 答案生成
│       ├── embedding/             # 文档解析 + 切片 + 嵌入 + 写入 ChromaDB/MeiliSearch
│       ├── memory/                # 记忆抽取、语义召回、Context Builder
│       ├── agent/                 # 工具调用 agent（HTTP 工具 + MCP 工具）
│       ├── workflow/              # Workflow 2.0 Runtime（路径执行 + Sprint 13 节点）
│       ├── evaluation/            # 评测引擎（目标执行、LLM-as-a-judge、精确匹配、指标统计）
│       ├── llm/provider.py        # LLM 提供方抽象（LRU 缓存多模型客户端）
│       ├── vectorstore/           # ChromaDB 与 MeiliSearch 客户端
│       ├── tracing.py             # OpenTelemetry 初始化（续接 Go 网关 traceparent）
│       └── config/settings.py     # Pydantic BaseSettings（从 .env 加载）
│
├── ai-workspace/sql/init.sql      # 当前 schema 快照 + 种子数据（MySQL 首次启动自动执行）
├── docker-compose.infra.yml       # 基础设施：MySQL / Redis / MinIO / ChromaDB / MeiliSearch
├── docker-compose.app.yml         # 应用：backend / ai-service / web（nginx）
└── .github/workflows/ci.yml       # CI：Go vet+test+build / 前端 tsc+vitest+build / AI 导入冒烟
```

---

## 5. 快速开始

### 5.1 环境安装

| 运行时 | 版本 | 用途 |
|---|---|---|
| **Go** | 1.23+ | 后端编译运行 |
| **Node.js** | 22+ | 前端构建（CI 锁定 Node 22）|
| **Python + uv** | uv 管理（astral-sh/uv）| AI 服务依赖与运行 |
| **Docker + Compose** | 最新 | 一键拉起全部基础设施 |
| **JDK** | 不需要 | ⚠️ 后端已由 Spring Boot 全面迁移至 Go，**无需 JDK**（历史 Sprint 1/10 遗留说明）|

> 说明：项目早期（Sprint 1）后端为 Spring Boot（需 JDK），自 Sprint 10 起已完整迁移到 Go。当前代码库**不含任何 Java 模块**，无需安装 JDK。

### 5.2 启动顺序（本地开发）

推荐启动顺序：**基础设施（MySQL/Redis/MinIO/ChromaDB/MeiliSearch） → Go 后端 → FastAPI AI 服务 → 前端**。

```mermaid
flowchart LR
    A[1. Docker 基础设施<br/>MySQL · Redis · MinIO · ChromaDB · MeiliSearch] --> B[2. Go 后端 :8080]
    B --> C[3. FastAPI AI 服务 :8001]
    C --> D[4. 前端 :3000]
    D --> E[访问 http://localhost:3000]
```

#### ① 基础设施（MySQL / Redis / MinIO / ChromaDB / MeiliSearch）

```bash
docker-compose -f docker-compose.infra.yml up -d
```

- MySQL 8（3306）：首次启动自动执行 `init.sql` 快照，建表 + 种子数据（admin/123456）；后续 schema 变更用后端 `migrations/`
- Redis 7（6379，AOF 持久化）
- MinIO（9000 S3 API / 9011 控制台，minioadmin/minioadmin）
- ChromaDB（8000）
- MeiliSearch（7700，关键词索引，`MEILISEARCH_MASTER_KEY` 可选）

#### ② Go 后端（:8080）

```bash
cd ai-workspace-backend
go mod tidy
make run            # = go run ./cmd/server -config config.yaml
make migrate-up     # 执行未应用的 SQL migration
make migrate-version # 查看当前 schema migration 版本
# 其他：make build / make swag / go vet ./... / gofmt -l -w .
```

#### ③ FastAPI AI 服务（:8001）

```bash
cd ai-service
cp .env.example .env     # 填入 LLM_API_KEY 等（首次必做）
uv sync                  # 按 uv.lock 安装依赖
uv run python main.py    # uvicorn :8001，开发自动重载
```

#### ④ 前端（:3000）

```bash
cd ai-workspace-web
pnpm install             # 包管理器为 pnpm（corepack enable 可激活 packageManager 锁定版本）
pnpm dev                 # Vite :3000，代理 /api → localhost:8080
# 生产构建：pnpm build （先 vue-tsc 再 vite build）
```

打开 **http://localhost:3000**，使用 `admin / 123456` 登录（首次登录强制改密）。

### 5.3 一键容器化整栈（可选）

```bash
docker-compose -f docker-compose.infra.yml up -d
cp ai-service/.env.example ai-service/.env   # 填入真实 LLM_* / EMBEDDING_*，尤其 EMBEDDING_API_KEY
docker-compose -f docker-compose.app.yml up -d --build
# 入口 http://localhost:3000
```

> ⚠️ 应用容器与本机开发进程端口冲突（3000/8080/8001），二者择一运行。
> `docker-compose.app.yml` 使用镜像构建模式，不挂载应用源码。项目代码、依赖、Dockerfile 或前端构建产物变更后，需要重新执行 `docker-compose -f docker-compose.app.yml up -d --build` 才会进入容器；仅 `ai-service/.env`、后端 `config.docker.yaml` 这类配置变更可通过重启容器生效。两个 compose 显式共享 `ai-workspace-net`，用于兼容 Docker Compose v5 的网络标签校验。OCR 通过外部 DeepSeek-OCR API 执行，不需要本地模型、GPU 或模型缓存卷。`ai-service/.env` 不要提交；`EMBEDDING_API_KEY` 留空或保持 `sk-xxx` 占位值时，知识库索引会在删除旧索引前失败并返回明确配置错误。

---

## 6. 配置中心说明

### 6.1 后端 `config.yaml`（Viper 加载，全局 `config.Global`）

| 配置段 | 关键项 | 说明 |
|---|---|---|
| `server` | `port: 8080` · `mode: debug/release` | 服务端口与运行模式 |
| `database` | `dsn` · 连接池 | MySQL DSN（默认 `root/123456`），连接池上限 |
| `redis` | `addr` · `db: 0` | 后端用 Redis **DB 0** |
| `jwt` | `secret` · `expire: 86400` | JWT 密钥与有效期（24h）**生产务必更换** |
| `fastapi` | `base_url` · `timeout: 120` | FastAPI 内网地址与超时 |
| `minio` | `endpoint` · `access/secret_key` · `bucket` | 对象存储连接 |
| `meilisearch` | `url` | MeiliSearch 健康探测地址，用于系统监控页展示依赖状态 |
| `ratelimit` | `llm_per_minute: 20` · `llm_per_minute_admin: 60` | LLM 端点分级限流（每用户每分钟，≤0 关闭）|
| `upload` | `max_size_mb: 50` · `file_exts` · `doc_exts` | 上传大小上限与扩展名白名单（`doc_exts` 为知识库文档，含 pdf/txt/md/doc/docx/xls/xlsx/png/jpg/jpeg/bmp/tif/tiff/webp；图片需开启 OCR）|
| `security` | `secret_key` | 敏感字段（api_key）AES-256-GCM 加密密钥，留空回退 `jwt.secret` |
| `cors` | `allowed_origins` | 留空/含 `*` 放通；多用户部署填显式白名单 |
| `tracing` | `service_name` · `endpoint` | OpenTelemetry OTLP/HTTP 端点（如 `localhost:4318`），留空则不启用追踪 |
| `log` | `level` · `filename` · 轮转 | zap + lumberjack 日志轮转 |

> 容器内使用 `config.docker.yaml`（主机名替换为 compose 服务名 mysql/redis/minio/meilisearch）。Go 后端加载配置时会为缺失 `charset` 的 MySQL DSN 自动补 `charset=utf8mb4`，避免中文种子数据和运行期写入乱码。

### 6.2 AI 服务 `.env`（Pydantic BaseSettings）

| 分组 | 变量 | 说明 |
|---|---|---|
| **Chat LLM** | `LLM_API_KEY` · `LLM_API_BASE` · `LLM_MODEL` · `LLM_TIMEOUT` · `LLM_MAX_RETRIES` | 任意 OpenAI 兼容接口（示例 DeepSeek）|
| **Embedding** | `EMBEDDING_API_KEY` · `EMBEDDING_API_BASE` · `EMBEDDING_MODEL` | 独立嵌入提供商（DeepSeek 无嵌入端点，推荐硅基流动 `BAAI/bge-m3`）；`EMBEDDING_API_KEY` 留空时回退 `LLM_API_KEY`，但回退后仍为空或为 `sk-xxx` 占位值会拒绝建索引 |
| **Rerank** | `RERANK_ENABLED` · `RERANK_MODEL` · `RERANK_API_KEY` · `RERANK_API_BASE` · `RERANK_RECALL_K` | 召回后精排；关闭时按融合结果截断 |
| **Redis** | `REDIS_HOST/PORT/DB=1` | AI 服务用 **DB 1**（与后端 DB 0 隔离）|
| **ChromaDB** | `CHROMA_HOST/PORT` · `CHROMA_COLLECTION_PREFIX` | 向量库地址与集合前缀（多租户隔离）|
| **MeiliSearch** | `MEILISEARCH_URL` · `MEILISEARCH_MASTER_KEY` · `MEILISEARCH_INDEX` · `HYBRID_SEARCH_ENABLED` · `HYBRID_RRF_K` | 关键词索引与 Hybrid Search/RRF 配置；MeiliSearch 不可用时降级为纯向量召回 |
| **MinIO** | `MINIO_ENDPOINT` · `ACCESS/SECRET_KEY` · `BUCKET` | 嵌入管道下载文档 |
| **App** | `APP_HOST/PORT/DEBUG` · `CORS_ORIGINS` | 服务自身配置，生产 `APP_DEBUG=false` |
| **Tracing** | `TRACING_ENDPOINT` · `TRACING_SERVICE_NAME` | OpenTelemetry OTLP/HTTP 端点（如 `http://localhost:4318`），留空则不启用；续接 Go 网关同一条 trace |

> ⚠️ 切换嵌入模型后**必须重建知识库索引**（旧向量与新模型不兼容）。

### 6.3 Docker Compose

| 文件 | 职责 |
|---|---|
| `docker-compose.infra.yml` | MySQL/Redis/MinIO/ChromaDB/MeiliSearch；命名网络 `ai-workspace-net`；数据持久化到命名卷；`init.sql` 只读挂载 |
| `docker-compose.app.yml` | backend/ai-service/web；以 `external` 方式加入同一网络；AI 服务通过 `ai-service/.env` 加载 LLM/Embedding/Rerank 配置，MeiliSearch master key 可从宿主环境透传；nginx 反代 `/api` 并开启 SSE 透传 |

应用 compose 面向容器化整栈验证和部署，默认通过 Dockerfile 把 backend、ai-service、web 构建进镜像。它不会把本地源码目录 bind mount 到容器内，因此本地项目改动不会自动映射进正在运行的容器。代码或依赖变更后请重新构建应用镜像；只修改 `ai-service/.env`、MeiliSearch master key 或后端 `config.docker.yaml` 时，可重启对应容器让配置生效。

---

## 7. API 文档

所有端点以 `/api/` 为前缀，标准响应包装 `{ code, message, data }`（`internal/common/result.go`）。

### Swagger / OpenAPI

后端集成 **swag** 注解生成 OpenAPI 文档：

```bash
cd ai-workspace-backend
make swag        # = swag init -g cmd/server/main.go -o docs（生成 docs/ 下 OpenAPI spec）
```

Sprint 16C 额外维护面向外部集成的稳定 OpenAPI 源文件 `openapi/ai-workspace.v1.yaml`，并提供 SDK 生成脚本：

```bash
bash scripts/generate-sdk.sh
# 或 Windows PowerShell
pwsh scripts/generate-sdk.ps1
```

### 主要端点一览

| 模块 | 端点 | 备注 |
|---|---|---|
| **Auth** | `POST /api/auth/login` · `/logout` · `GET /api/auth/info` | 返回 roles / mustChangePwd |
| **用户管理** | `/api/user/`（page/add/update/delete/status）| 仅管理员，bcrypt 密码 |
| **Chat** | `POST /api/chat/send`（SSE）· `/api/chat/session/`（CRUD）| 滚动摘要降 token |
| **KB/RAG** | `/api/kb/` · `/api/document/` · `POST /api/rag/chat`（SSE）· `/api/rag/rebuild` · `/api/rag/session/`（CRUD + 历史/清空 + `:id/prompt` 会话提示词）| 问答会话持久化（`rag_session`/`rag_message`）· ChromaDB + MeiliSearch Hybrid Search · RRF 融合 + 可选 rerank · 可选 Neo4j Graph RAG · OCR 扫描件/图片索引 · 多轮上下文 · 提示词中心打通 · 答案带来源引用帧并落库；sources 可携带 `page_no`/`sheet_name`/offset/quote/source_kind/entities/relations |
| **Memory** | `/api/memory/page` · `GET /api/memory/:id` · `POST /api/memory/add` · `PUT /api/memory/:id` · `DELETE /api/memory/:id` · `/extract` · `/search` · `/:id/disable` | 用户私有 `user_id` · 长期记忆/会话记忆/语义记忆 · ChromaDB `memory_center` collection · Chat/RAG/Agent/Workflow `useMemory` |
| **Files** | `/api/file/`（MinIO，presign 1h）| 大小/扩展名/真实 MIME 校验 |
| **Agent** | `/api/agent/`（list/get/add/update/delete）+ `POST /api/agent/{id}/run` + `POST /api/agent/{id}/run/stream` + `/template/*` + `/team/*` + `/run/:id/steps` | 用户私有 · HTTP/MCP 工具循环 · Marketplace 模板导入 · Agent Team 运行轨迹 |
| **Workflow** | `/api/workflow/`（list/get/add/update/delete）+ `POST /api/workflow/{id}/run` + `/run/page` + `/run/:id` + `/run/:id/steps` + cancel/retry + approval list/approve/reject | Sprint 13 Workflow 2.0 Runtime；definition 为 Vue Flow 画布 JSON；FastAPI engine 支持 start/llm/http/search/end + condition/switch/loop/parallel/join/retry/wait/approval/webhook/memory/rag/agent/transform/code；Go 持久化 Run/Step/Approval |
| **Job** | `/api/job/`（+ run/log/clean）| 仅管理员，cron 调度 |
| **Prompt / Tool / Plugin / Webhook / MCP** | `/api/prompt/` · `/api/tool/` · `/api/plugin/` · `/api/webhook/` · `/api/mcp/`（list/get/add/update/delete，Plugin 使用 `/import` 导入 manifest，Webhook 公开触发 `/trigger/:path`，MCP 另有 `test/{id}`）| 用户私有；prompt 经 `/` PromptPicker 打通 chat / 知识库问答；Plugin Manifest 导入后自动生成 Tool Center HTTP 工具；Webhook 以 HMAC 签名触发 Workflow |
| **Monitor/Dashboard** | `GET /api/dashboard/stats` · `/api/monitor/server` · `/api/monitor/health` · `/health` | server/health 仅管理员，依赖探测覆盖 Redis/FastAPI/MinIO/MeiliSearch |
| **Observability** | `/api/observability/calls/page` · `/api/observability/cost/summary` · `/api/observability/models/ranking` · `/api/observability/audit/page` · `GET/PUT /api/observability/prices` | 当前用户 LLM 调用日志、token、错误率、成本估算；管理员可维护模型价格 |
| **Evaluation Center** | `/api/eval/dataset/*` · `/api/eval/case/*` · `/api/eval/experiment/*` | 评测数据集、评测用例和实验；归属 `create_by`；支持 `/api/eval/experiment/run` 执行 Prompt/RAG/Agent/Workflow 评测，`/api/eval/experiment/:id/compare` 对比实验报告 |

现有 CRUD 路径保留兼容；新增资源接口优先使用资源化命名：`GET /:id` 获取详情、`POST /add` 创建、`PUT /:id` 或明确约定的 `PUT /update` 更新、`DELETE /:id` 删除，避免继续新增 `/delete/:id`、`/update` 这类与 HTTP Method 重复表意的路径。

### FastAPI 内部接口（仅后端调用，不对外暴露）

`POST /chat` · `POST /rag/chat` · `POST /embedding/build` · `DELETE /embedding/delete` · `POST /agent/run` · `POST /agent/team/run` · `POST /workflow/run` · `POST /memory/extract` · `POST /memory/search` · `POST /memory/build` · `DELETE /memory/delete` · `POST /eval/run` · `GET /health`（`http://localhost:8001`）。Go 侧统一经 `pkg/fastapi` 调用，透传 `X-Request-ID`/`traceparent`，非流式 JSON 调用对传输错误和 HTTP 502/503/504 重试一次，并用结构化 `fastapi.Error` 暴露 HTTP/业务错误。

### SSE 流式约定

Chat/RAG 用原生 `fetch()`（Axios 不支持 SSE），前端统一走 `api/sse.ts:streamSSE`：处理鉴权头、UTF-8 增量解码、`data: <json>` 解析、`data: [DONE]` 哨兵、`AbortSignal` 取消。Go handler 将 FastAPI 的 SSE 透传到浏览器。旁路帧包括 `{type:'sources'|'usage'|'title'|'status'|'memory'}`；启用 `useMemory` 时，`memory` 帧携带本轮引用的记忆。

---

## 8. 数据库设计

MySQL 8，统一约定：`BIGINT AUTO_INCREMENT` 主键、`deleted BIGINT` 软删除（GORM soft_delete milli 模式：0=未删，非 0=删除毫秒时间戳）、`utf8mb4`、时间戳由 GORM 自动填充。Schema 变更以 `ai-workspace-backend/migrations/` 为主线，`ai-workspace/sql/init.sql` 作为 Docker MySQL 首次初始化快照与种子数据保留。

### 表结构关系

```mermaid
erDiagram
    sys_user ||--o{ sys_user_role : has
    sys_role ||--o{ sys_user_role : has
    sys_role ||--o{ sys_role_menu : has
    sys_menu ||--o{ sys_role_menu : has
    sys_user ||--o{ chat_session : owns
    chat_session ||--o{ chat_message : contains
    chat_model ||..o{ chat_session : routes
    kb_knowledge_base ||--o{ kb_document : contains
    kb_document ||--o{ kb_chunk_task : tracks
    sys_user ||--o{ rag_session : owns
    kb_knowledge_base ||..o{ rag_session : scopes
    rag_session ||--o{ rag_message : contains
    sys_job ||--o{ sys_job_log : logs
    sys_user ||--o{ usage_daily : aggregates
```

### 表清单

| 分类 | 表 | 职责 / 归属列 |
|---|---|---|
| **RBAC** | `sys_user` · `sys_role` · `sys_user_role` · `sys_menu` · `sys_role_menu` | 用户/角色/菜单权限；`role_code` 带 `ROLE_` 前缀；`must_change_pwd` 强制改密；`api_key` 加密存储 |
| **Chat** | `chat_session` · `chat_message` · `chat_model` | 会话/消息（`user_id`）；`summary`+`summary_upto_id` 滚动摘要；`chat_model` 多模型路由（Go 管理）|
| **知识库** | `kb_knowledge_base` · `kb_document` · `kb_chunk_task` · `kb_chunk_metadata` · `kb_entity` · `kb_relation` | RAG 管道（`create_by`）；`status` PENDING→PROCESSING→DONE/FAILED；`task_status` PENDING/RUNNING/SUCCESS/FAILED；嵌入分批防 OOM；同步维护 ChromaDB 向量索引与 MeiliSearch 关键词索引；保存精确引用、OCR bbox/confidence、表格元数据与图谱；可选同步 Neo4j；`embeddingReconcileJob` 对账自愈卡死文档 |
| **知识库问答** | `rag_session` · `rag_message` | 问答会话/消息（`user_id`，每会话绑定 `kb_id`）；与 chat 同构、独立成表；`rag_session.system_prompt` 会话级提示词（来自提示词中心）；`rag_message.sources` 存来源引用 JSON；多轮取最近 N 条历史 |
| **Memory** | `memory_item` · `memory_embedding_task` | 记忆元数据与向量构建状态（`user_id`）；`status` 1=启用、0=禁用；FastAPI 维护 ChromaDB `memory_center` 向量集合 |
| **文件** | `file_info` | 文件中心，归属列 `upload_by` |
| **Agent/Workflow** | `agent` · `agent_template` · `agent_team` · `agent_run` · `agent_run_step` · `workflow` · `workflow_run` · `workflow_run_step` · `workflow_approval` | Agent/Workflow 归属 `create_by`；Agent Team run 与 Workflow Run 归属 `user_id`；Team/Workflow Run 持久化 step trace |
| **自动化** | `sys_job` · `sys_job_log` | cron 任务（`status` 0=运行/1=暂停）；日志**物理删除**、仅 `create_time`、无 `deleted` 列 |
| **能力扩展** | `prompt` · `tool` · `plugin` · `webhook_endpoint` · `webhook_event` · `mcp_server` | 提示词/工具/Plugin/Webhook/MCP 注册表（`create_by`）；`prompt` 经 `/` 唤起的 PromptPicker 打通 chat 与知识库问答；`plugin.manifest` 保存原始清单并生成 Tool Center HTTP 工具；Webhook 事件记录触发状态与 run_id；`mcp_server.transport` sse/stdio |
| **统计与观测** | `usage_daily` · `llm_call_log` · `model_price` · `audit_log` | `usage_daily` 按用户按日用量聚合；`llm_call_log` 记录各模块调用；`model_price` 维护单价；`audit_log` 记录敏感治理操作 |
| **评测中心** | `eval_dataset` · `eval_case` · `eval_experiment` · `eval_result` | 归属 `create_by`；管理评测集、用例、实验与打分详情（`metrics`, `score`, `latency_ms` 等）|

### 资源归属（强约束）

用户私有资源严格隔离，唯一强制入口下沉到 `internal/repository/`：`owned.go` 统一 404/403 与归属列语义，专用 repository 负责查询、分页、状态更新和事务删除；service 层只做业务编排并持有 repository 接口。**禁止在 service 层手写 GORM 查询或 `Where("create_by = ?")` 字面量**。归属列：KB/文档/Agent/Workflow/Prompt/Tool/MCP=`create_by`，Chat/RAG 会话/消息/Memory=`user_id`，文件=`upload_by`。

> 维护约定：任何表结构变更必须同步更新 GORM model、repository、migration、`init.sql` 与必要测试数据。

---

## 9. 部署指南

### 环境矩阵

```mermaid
flowchart TB
    subgraph DEV[开发环境 · 本地进程]
        D1[Docker 基础设施] --> D2[go run / uv run / vite dev]
        D2 --> D3[热重载 · debug 模式 · CORS 放通]
    end
    subgraph TEST[测试环境 · 容器整栈]
        T1[infra compose] --> T2[app compose --build]
        T2 --> T3[nginx 入口 :3000 · GitHub Actions CI 门禁]
    end
    subgraph PROD[生产环境 · 加固]
        P1[独立密钥 · 加密 · 白名单 CORS] --> P2[release 模式 · 限流 · HTTPS]
        P2 --> P3[持久化卷 · 健康检查 · 监控]
    end
    DEV --> TEST --> PROD
```

### 9.1 开发环境

- 基础设施用 Docker，三个应用以本地进程运行（`make run` / `uv run python main.py` / `pnpm dev`）。
- `server.mode=debug`、`APP_DEBUG=true`，热重载开启，CORS 放通便于联调。

### 9.2 测试环境

- 容器化整栈：先 `infra` 后 `app --build`，统一从 nginx 入口 `:3000` 访问。
- **CI 门禁**（`.github/workflows/ci.yml`，push/PR 到 master/main 触发）：
  - **Go**：`gofmt` 检查 → `go vet` → `go test` → `go build`
  - **前端**：`pnpm install --frozen-lockfile` → `pnpm run openapi:check` → `vue-tsc --noEmit` → `vitest run` → `vite build`
  - **AI 服务**：`uv sync --frozen` → 导入冒烟（路由装配 + 配置加载）
- **AI 服务本地回归**：改动 RAG 检索、MeiliSearch 客户端、Memory、Evaluation 或 rerank 逻辑后运行 `uv run python -m unittest tests.test_rerank tests.test_hybrid_search tests.test_meili_client tests.test_memory tests.test_evaluation tests.test_enterprise_rag`。

### 9.3 生产环境（加固清单）

| 项 | 要求 |
|---|---|
| **密钥** | 更换 `jwt.secret`；单独配置 `security.secret_key`（勿回退 jwt）；轮换 MySQL/MinIO 默认口令 |
| **运行模式** | 后端 `server.mode=release`；AI 服务 `APP_DEBUG=false` |
| **网络** | `cors.allowed_origins` 与 `CORS_ORIGINS` 改为显式白名单；前端经 HTTPS（在 nginx 前置 TLS）|
| **限流** | 按需调整 `ratelimit.llm_per_minute(_admin)` |
| **强制改密** | 默认 admin 首登强制改密（`must_change_pwd`），勿保留默认口令 |
| **持久化** | MySQL/Redis(AOF)/MinIO/ChromaDB/MeiliSearch 均挂命名卷；定期备份 |
| **可观测** | `GET /health`（后端/AI）做容器健康检查；`/api/monitor/*` 看服务器与 Redis/FastAPI/MinIO/MeiliSearch 依赖健康；`/api/observability/*` 看当前用户 LLM 调用、token、延迟、错误率、模型排名、审计日志与成本估算，管理员可维护模型价格；配置 `tracing.endpoint`/`TRACING_ENDPOINT` 接入 OTLP 后端（Jaeger/Tempo/Collector）串联全链路 |
| **SSE** | nginx `proxy_buffering off` 保证流式不被缓冲 |

---

## 附录：开发规范要点

- **前端**：禁用 Element Plus / `<style scoped>` / `::v-deep` / `!important`；样式一律 Tailwind utility；统一组件从 `components/ui/index.ts` 出口引入。
- **后端**：持久化访问必走 `internal/repository/`，service 层禁止直接写 GORM 查询和字面量归属 `Where`；表结构变更同步 GORM model、repository、migration、`init.sql` 与必要测试数据；新增基础设施依赖要同步配置结构、监控探测和前端展示。
- **AI 服务**：依赖用 `uv add`；嵌入临时文件已用 `tempfile.gettempdir()`（跨平台），文件解析/OCR 在线程池中执行，按 `EMBED_BATCH_SIZE` 分批嵌入防 OOM；本地 RAG 召回同时维护 ChromaDB 向量索引与 MeiliSearch 关键词索引，并在索引返回中携带 chunk 引用、OCR、表格与图谱元数据；`OCR_ENABLED` 默认开启，通过硅基流动 OpenAI-compatible API 调用 `deepseek-ai/DeepSeek-OCR`，`OCR_API_KEY` 为空时依次回退到 `EMBEDDING_API_KEY`、`LLM_API_KEY`。图片以 base64 data URL 发送，PDF 仅识别可提取的内嵌图片并保留原始页码；API 不可用时 fail-open，不影响普通索引。`GRAPH_STORE_ENABLED`/`GRAPH_RETRIEVAL_ENABLED` 默认关闭；Memory 只处理 Go 传入的内容和 metadata，不直接读 MySQL。
- **分层铁律**：Go 不直接调 LLM，FastAPI 不直接读 MySQL；`llm_config` 仅服务间内网流转，不对客户端暴露。

---

## License
Copyright (c) 2026 Leker Huang. All rights reserved
