# AI Workspace

AI Workspace 是一套面向个人和小团队的自托管 AI 工作平台。它把对话、知识库与 RAG、长期记忆、Agent、工作流、评测、插件、可观测性和系统管理整合到统一账号、统一权限和统一数据边界下。

> 当前仓库是三服务单体仓库：Vue 前端负责交互，Go Gateway 负责鉴权、业务和持久化，FastAPI 负责全部 LLM 与检索运行时。

## 能力概览

| 产品域 | 主要能力 |
|---|---|
| Chat | 多模型会话、SSE 流式输出、系统提示词、联网搜索、滚动摘要 |
| Knowledge | 文件上传、异步索引、Hybrid Search、RRF、rerank、精确引用、OCR、可选 Graph RAG |
| Memory | 长期记忆抽取、管理、语义召回，注入 Chat/RAG/Agent/Workflow |
| Agent | 私有 Agent、HTTP/MCP 工具、流式运行、模板市场、Agent Team 与步骤轨迹 |
| Workflow | Vue Flow 编排、分支/循环/并行/重试/等待/审批/Webhook 等运行时节点 |
| Evaluation | 数据集、用例、实验、报告与对比，支持精确匹配和 LLM-as-a-judge |
| Plugin | Tool、Plugin Manifest、Webhook、MCP 注册与 OpenAPI SDK 契约 |
| Observability | LLM 调用日志、token/延迟/错误率、模型成本、Trace 与审计日志 |
| System | 用户与模型管理、定时任务、依赖健康检查、每日额度和分层限流 |

## 系统架构

```mermaid
flowchart LR
    Browser["浏览器"] --> Web["Vue 3 / Vite :3000"]
    Web -->|"REST + SSE /api"| Go["Go / Gin :8080"]
    Go -->|"内部 HTTP"| AI["FastAPI :8001"]
    Go --> MySQL[(MySQL 8)]
    Go --> Redis[(Redis DB 0)]
    Go --> MinIO[(MinIO)]
    AI --> RedisAI[(Redis DB 1)]
    AI --> Chroma[(ChromaDB)]
    AI --> Meili[(MeiliSearch)]
    AI -.-> Neo4j[(Neo4j 可选)]
    AI --> Provider["OpenAI-compatible LLM / Embedding / Rerank / OCR"]
```

核心边界：

- Go Gateway 负责 JWT、RBAC、资源归属、业务事务、MySQL、MinIO、限流和审计；不直接调用 LLM。
- FastAPI 负责 Chat、RAG、Embedding、Memory、Agent、Workflow 和 Evaluation 运行时；不直接读取 MySQL。
- 两者只通过 `ai-workspace-backend/pkg/fastapi/` 的内部 HTTP 客户端交互，并传播 `X-Request-ID` 与 W3C `traceparent`。
- RAG 使用 ChromaDB 向量召回与 MeiliSearch 关键词召回，经 RRF 融合后可选 rerank；Neo4j 是可选增强，不是主数据源。

### 现代工作台迁移状态

Web 端已建立统一的现代工作台壳层，由 `ProductRail`、`GlobalHeader` 与 `DomainNav` 分别提供产品域主导航、全局页面上下文和域内入口。布局偏好集中持久化，并覆盖桌面折叠、移动抽屉、键盘操作和焦点管理等适配。

当前页面迁移已覆盖 Dashboard、Chat/RAG、Knowledge、Memory、Agent/Team、Workflow、Evaluation、Extensions、Observability、System、File 与 Profile。各页面复用 `ContextPanel`、`ContentSection`、`StatStrip`、`SplitWorkspace` 和 `MobileActionBar` 等响应式工作区原语，同时保持既有 REST、SSE、RAG 引用、Agent 流式运行与 Workflow 运行契约。管理员入口同时受导航可见性和路由守卫保护，Profile 继续从账户菜单进入。

页面代码迁移完成不等同于最终设计验收。全站仍需在真实浏览器中完成逐页视觉回归、响应式断点、键盘与屏幕阅读器等可访问性验收，发现的问题应作为后续质量收口处理。

## 仓库结构

```text
AI Workspace/
├── ai-workspace-web/          # Vue 3 + TypeScript 前端
├── ai-workspace-backend/      # Go Gateway：Gin + GORM
├── ai-service/                # FastAPI AI 运行时
├── ai-workspace/sql/init.sql  # 新 MySQL 数据卷的 schema 快照和种子数据
├── openapi/                   # 对外 OpenAPI 契约
├── scripts/                   # 契约检查与 SDK 生成脚本
├── sdk/                       # 生成的 TypeScript / Python SDK
├── docker-compose.infra.yml   # MySQL、Redis、MinIO、ChromaDB、MeiliSearch、Neo4j
└── docker-compose.app.yml     # backend、ai-service、web
```

进入任一服务开发前，请先阅读该目录下内容一致的 `CLAUDE.md` 或 `AGENTS.md`。

## 环境要求

| 工具 | 要求 |
|---|---|
| Node.js | 22（CI 使用 Node 22） |
| pnpm | 11.5.0（由 `packageManager` 固定） |
| Go | 以 `ai-workspace-backend/go.mod` 为准，当前为 Go 1.23 |
| Python | 3.13+ |
| uv | 安装和运行 AI 服务依赖 |
| Docker Compose | 启动基础设施或整栈 |

## 本地开发

### 1. 启动基础设施

```bash
docker-compose -f docker-compose.infra.yml up -d
```

默认服务：

| 服务 | 地址 | 备注 |
|---|---|---|
| MySQL | `localhost:3306` | 数据库 `ai_workspace`，root 密码 `123456` |
| Redis | `localhost:6379` | Go 使用 DB 0，AI 服务使用 DB 1 |
| MinIO | API `localhost:9000` | 控制台映射为 `localhost:9011` |
| ChromaDB | `localhost:8000` | 向量索引 |
| MeiliSearch | `localhost:7700` | 关键词索引 |

Neo4j 仅在启用 Graph RAG 时启动：

```bash
docker-compose -f docker-compose.infra.yml --profile graph up -d
```

### 2. 启动 Go Gateway

```bash
cd ai-workspace-backend
make migrate-up
make run
```

服务地址为 `http://localhost:8080`，健康检查为 `GET /health`。

### 3. 启动 AI 服务

```bash
cd ai-service
cp .env.example .env
uv sync
uv run python main.py
```

编辑 `.env` 并至少配置可用的 Chat LLM 和 Embedding 凭据。服务地址为 `http://localhost:8001`，健康检查为 `GET /health`。

### 4. 启动前端

```bash
cd ai-workspace-web
pnpm install
pnpm dev
```

访问 `http://localhost:3000`。开发服务器把 `/api` 代理到 Go Gateway。

默认管理员为 `admin / 123456`，首次登录会要求修改密码。默认凭据只用于本地开发。

## 容器化整栈

```bash
docker-compose -f docker-compose.infra.yml up -d
cp ai-service/.env.example ai-service/.env
# 编辑 ai-service/.env，填入真实密钥
docker-compose -f docker-compose.app.yml up -d --build
```

入口仍为 `http://localhost:3000`。两个 Compose 项目通过外部网络 `ai-workspace-net` 连接，因此必须先启动基础设施。应用 Compose 构建镜像且不挂载源码；代码或依赖变更后需要重新 `--build`。

不要同时运行本机服务与应用容器，它们会占用相同的 `3000`、`8080` 和 `8001` 端口。

## 配置入口

### Go Gateway

- 本地：`ai-workspace-backend/config.yaml`
- 容器：`ai-workspace-backend/config.docker.yaml`
- 主要配置段：`database`、`redis`、`jwt`、`fastapi`、`minio`、`meilisearch`、`ratelimit`、`upload`、`security`、`cors`、`tracing`、`log`
- LLM 高成本路由依次应用用户分钟限流、每日额度和每模型分钟限流；模型由 `X-AI-Workspace-Model` 标识，缺失时使用 `default`。
- Redis 限流故障采用 fail-open，避免缓存故障放大为业务中断。

### AI 服务

- 模板：`ai-service/.env.example`
- 本地私密配置：`ai-service/.env`，不得提交
- 配置分组：LLM、Embedding、Rerank、Web Search、Redis、ChromaDB、MeiliSearch、OCR、Neo4j、MinIO、Tracing
- `EMBEDDING_API_KEY` 或其回退凭据必须真实可用；占位密钥会在删除旧索引前被拒绝。
- 更换 Embedding 模型后必须重建知识库索引，旧向量与新模型不可混用。

## 数据库与索引

`ai-workspace/sql/init.sql` 只在 MySQL 数据卷首次创建时执行。已存在环境必须使用迁移：

```bash
cd ai-workspace-backend
make migrate-version
make migrate-up
```

表结构变更必须同步更新：

1. `internal/model/` 的 GORM model
2. `internal/repository/` 的访问逻辑
3. `migrations/` 的 up/down migration
4. `ai-workspace/sql/init.sql` 的新环境快照
5. 相关测试与对外契约

删除知识库文档或知识库时，ChromaDB 和 MeiliSearch 索引必须同时清理。启用图存储时，Neo4j 同步采用 best-effort；MySQL 中的实体关系元数据仍是持久化事实源。

## 验证

### 前端

```bash
cd ai-workspace-web
pnpm run openapi:check
pnpm exec vue-tsc --noEmit
pnpm test
pnpm build
```

### Go Gateway

```bash
cd ai-workspace-backend
gofmt -l .
go vet ./...
go test ./...
go build ./...
```

### AI 服务

```bash
cd ai-service
uv sync --frozen
uv run python -m unittest discover -s tests
uv run python -c "import main; print('routes:', len(main.app.routes))"
```

CI 位于 `.github/workflows/ci.yml`。前端执行 OpenAPI 契约、类型、测试和构建检查；Go 执行格式、vet、测试和构建；AI 服务执行冻结安装与应用导入冒烟。

## 安全与数据边界

- 生产环境必须替换默认数据库、MinIO、JWT 和管理员凭据。
- `chat_model.api_key` 由 Go 使用 AES-256-GCM 加密后写入 MySQL。
- 用户私有资源必须按当前用户校验归属；service 层不得绕过 repository 手写归属查询。
- 认证后的写请求由 Audit 中间件记录；LLM usage/cost 仍由业务收尾逻辑单次记录，避免重复计费。
- 上传同时校验大小、扩展名与服务端 MIME；知识库允许类型必须在前端、Go 配置和 FastAPI loader 三处保持一致。
- `.env`、真实密钥、本地日志、数据库导出和其他私密运行产物不得提交。
- Webhook Secret 只在创建或轮换时通过受控流程使用；列表、详情及其他常规响应 DTO 和 OpenAPI schema 不得回传 Secret。

## 常见问题

- 知识库索引立即失败：检查 `EMBEDDING_API_KEY` 是否为空或仍为 `sk-xxx`。
- 修改代码后容器行为不变：应用 Compose 不挂载源码，请重新执行 `up -d --build`。
- Hybrid Search 只有向量结果：确认 MeiliSearch 已启动且地址、master key 一致。
- Graph RAG 没有图结果：确认用 `--profile graph` 启动 Neo4j，并启用 `GRAPH_STORE_ENABLED` / `GRAPH_RETRIEVAL_ENABLED`。
- MySQL 表未更新：`init.sql` 不会对已有数据卷重放，请运行 migration。
- SSE 被缓冲：前端必须使用 `fetch` 流式读取；生产 nginx 需要保持 SSE buffering 关闭。

## 文档入口

- 跨服务开发约定：`CLAUDE.md` 或 `AGENTS.md`
- 前端：`ai-workspace-web/CLAUDE.md` 或 `ai-workspace-web/AGENTS.md`
- Go Gateway：`ai-workspace-backend/CLAUDE.md` 或 `ai-workspace-backend/AGENTS.md`
- AI 服务：`ai-service/CLAUDE.md` 或 `ai-service/AGENTS.md`
- OpenAPI：`openapi/ai-workspace.v1.yaml`
- SDK：`sdk/README.md`
