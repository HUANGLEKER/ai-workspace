# AI Workspace

面向个人和小团队的自托管 AI 工作平台，提供 Chat、知识库/RAG、长期记忆、Agent/Team、Workflow、Evaluation、扩展、可观测性和系统管理。

## 架构与边界

```mermaid
flowchart LR
    Browser[浏览器] --> Web[Web nginx :3000]
    Web -->|/api REST 与 SSE| Gateway[Go Gateway :8080]
    Gateway -->|mTLS :8443| Proxy[Runtime nginx]
    Proxy -->|共享网络命名空间 127.0.0.1:8001| Runtime[FastAPI]
    Gateway --> MySQL[(MySQL)]
    Gateway --> Redis[(Redis)]
    Gateway --> MinIO[(MinIO)]
    Runtime --> Chroma[(ChromaDB)]
    Runtime --> Meili[(MeiliSearch)]
    Runtime --> MinIO
    Runtime -.-> Neo4j[(可选 Neo4j)]
    Runtime --> Provider[LLM / Embedding / OCR / Rerank]
```

三项业务服务加一层内部 mTLS 代理。Go 管授权、事务和业务数据，不直接调用 LLM；Python 管 AI 执行，不读取 MySQL。浏览器业务请求只进入 Gateway。完整调用链见 [架构说明](docs/architecture.md)。

## 从哪里开始

| 任务 | 文档 |
|---|---|
| 查找各层文档 | [文档总目录](docs/README.md) |
| 首次部署或更新 Docker | [部署指南](docs/operations/deployment.md) |
| 证书、mTLS 与代理故障 | [Runtime 代理](ai-runtime-proxy/README.md)、[证书运维](docs/operations/ai-runtime-mtls.md) |
| 前端开发与设计系统 | [Web README](ai-workspace-web/README.md)、[设计规范](DESIGN.md) |
| 鉴权、业务和数据开发 | [Gateway README](ai-workspace-backend/README.md) |
| LLM 与检索开发 | [Runtime README](ai-service/README.md) |
| 数据初始化和升级 | [数据层](database/README.md)、[迁移说明](ai-workspace-backend/migrations/README.md) |
| 接口和 SDK | [OpenAPI](openapi/README.md)、[SDK](sdk/README.md)、[脚本](scripts/README.md) |
| 测试与验收 | [验证指南](docs/verification/README.md) |
| 编码代理规则 | [AGENTS.md](AGENTS.md)，与 [CLAUDE.md](CLAUDE.md) 内容一致 |

## 环境与配置

- Web：React 19 + TypeScript + Vite 6 + Tailwind CSS v4 + Radix UI + TanStack Router/Query/Table + Zustand + `@xyflow/react`（Precision Slate 设计系统，见 [DESIGN.md](DESIGN.md)）；Node 22，pnpm 11.5.0，以 [package.json](ai-workspace-web/package.json) 和锁文件为准。
- Gateway：当前 [go.mod](ai-workspace-backend/go.mod) 声明 Go 1.25.0；Docker 使用自己的构建镜像版本。
- Runtime：Python 3.13+、uv，以 [pyproject.toml](ai-service/pyproject.toml) 和 uv.lock 为准。
- Docker Desktop/Engine 与 Compose v2 用于整栈部署；Windows 命令示例使用 PowerShell。

根目录 [.env.example](.env.example) 描述 Compose 凭据与证书路径；[AI 配置示例](ai-service/.env.example) 描述模型和索引依赖。仅在文件不存在时创建本地 `.env`，不要覆盖已有配置。Go 配置见 [本地配置](ai-workspace-backend/config.yaml) 和 [容器配置](ai-workspace-backend/config.docker.yaml)。

Compose 不会把根 `.env` 的所有变量自动传给每个容器。AI 的 MinIO/模型凭据需在 AI 配置中单独正确设置，与实际基础设施一致。已有 MySQL 卷的密码不会因修改 MYSQL_ROOT_PASSWORD 而自动轮换。

## 快速部署流程

1. 阅读部署指南，检查当前 Compose 项目名、端口和数据卷，准备模型配置与 mTLS 证书。
2. 校验 Compose，启动基础设施；首次空卷按 init.sql 初始化，已有数据库按迁移版本升级。
3. 在 `ai-workspace-web` 中执行 `pnpm install --frozen-lockfile` 和 `pnpm run build`，成功后回到仓库根目录，用 Compose 构建并启动 backend、ai-service、ai-runtime-proxy、web。
4. 检查网页、Gateway 健康接口、Runtime 本地存活和通过 mTLS 的就绪接口，再执行真实业务验收。

正常入口是 `http://localhost:3000`；Gateway 存活为 `http://localhost:8080/health`。Runtime 的 8001 和代理 8443 在默认 Compose 中均不发布到宿主机。

前端单独开发可运行 Vite 并连接现有 Docker Gateway，但需先释放 Web 占用的 3000 端口。Gateway 本机开发仍需要可达且证书有效的 mTLS Runtime 入口；不能照旧文档直接使用 HTTP :8001。详细限制见各服务 README。

## 数据、安全与维护

MySQL 是业务事实源，MinIO 保存文件，ChromaDB/MeiliSearch/可选 Neo4j 为索引。init.sql 只对新 MySQL 卷执行，不是升级脚本；HTTP 服务不自动迁移。升级前备份，应用更新不删除数据卷。

模型 key 加密落库，用户资源经 repository 校验归属，Webhook 常规响应不包含 Secret。不要提交 `.env`、证书私钥、日志或数据库导出。种子管理员仅用于初始化，应完成首次改密，不在部署中继续沿用示例凭据。

代码修改后同步项目文档、执行受影响检查并部署 Docker；实际测试与部署证据单独记录。仅文档修改执行一致性、链接与 diff 检查。CI 和本地检查的覆盖差异见验证指南。

## 当前能力的验收边界

已实现现代工作台页面和共享布局组件不意味着全站视觉、响应式、键盘或屏幕阅读器验收通过。Team 执行状态、Workflow UNKNOWN/审批、评测未知用量、断流和跨会话隔离应按真实路径验证。历史设计、评估和修复记录是历史证据，不是当前环境健康证明。

## 对话与自动化升级（2026-12）

已有数据库先备份并升级至 [000016](ai-workspace-backend/migrations/README.md)。历史消息保持可读，只有明确关联现存问题的回答才允许重新生成。涉及审批的工作流请从可靠运行入口启动。Webhook 和 Evaluation 的同步路径拒绝审批节点。见 [跨层执行与检索契约](docs/architecture.md#执行结果与索引发布) 和 [部署步骤](docs/operations/deployment.md)。

工作流画布保存分支条件及端口，禁用的工作流禁止新执行。评测按授权模型快照限流。Chat、RAG 和 Agent 对缺失用量保留未知状态，成本汇总单列未采集次数。Webhook 两种签名头及成本字段见 [SDK 说明](sdk/README.md)。[回归验收](scripts/README.md#docker-安全修复验收) 覆盖签名去重、会话回退和用量核对。

## 2026-12 会话和执行一致性

Chat 和 RAG 重新生成成功后才替换历史。工作流分支需要明确的匹配值或默认出边。知识库重建沿用版本化发布，失败时保留原活动版本。调用日志分别记录已知用量和成本，Team 按执行步骤计费。详见[架构说明](docs/architecture.md)和[部署检查](docs/operations/deployment.md)。
