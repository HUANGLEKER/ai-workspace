# AI Workspace 技术栈升级可行性分析与架构审计报告

**审计日期** 2026-12-19　**仓库基线** `e68173e` 及审计时未提交变更

> 本文记录当日只读审计及后续实施建议。版本为审计日快照，候选组合尚未完成隔离安装、构建、迁移或生产验证。

## 1. Executive Summary

**建议分阶段升级。** 保留 React、Go Gateway、Python AI Runtime、内部 Nginx mTLS Proxy、Docker Compose、REST/SSE、OpenAPI、JWT/RBAC、AES-256-GCM、OpenTelemetry 及现有可靠 Workflow 状态机。

| 优先级 | 决策 | 依据 |
|---|---|---|
| P0 | 核实 Chroma 挂载并恢复演练 | 当前使用 `/chroma/chroma`，新版镜像使用 `/data`，未经核实重建可能丢失向量 |
| P0 | 修补 JWT、Redis Client、pnpm、Vite、Markdown、Mermaid、PDF 解析等 | 依赖版本命中已知公告，具体调用可达性需分项验证 |
| P0 | 处理 MySQL 8.0、Alpine 3.20、Nginx 1.27 和浮动镜像 | [MySQL 8.0 已于 2026 年 4 月结束支持](https://dev.mysql.com/doc/relnotes/mysql/8.0/en/)，迁移周期过长可先评估 8.4 LTS |
| P1 | 统一 Go、Node LTS、pnpm、uv，分批升级 Web | Vite 8、TS 6、Biome 2、Zod 4 有迁移路径，React 已为最新稳定版 |
| P1 | Python 3.14 标准 GIL 与 Debian Slim | 3.15 缺少多项原生 wheel，MCP 2 与 adapters 约束冲突 |
| P2 | PostgreSQL 18.7 单实例、双 Database、独立角色 | 先迁移向量，验证后再切核心业务库 |
| 保留 | MeiliSearch、可选 Neo4j、Redis、S3 接口 | 保留中文 Hybrid RAG、图谱、限流和对象存储，单独审查 MinIO 维护风险 |
| 暂缓 | TS 7、React Flow 13、Table 9、全量依赖刷新 | Compiler API 和额外业务迁移成本缺少对应收益 |

## 2. 当前技术栈审计

### 2.1 范围与证据

常规 `rg --files` 扫描覆盖 Web 166、Gateway 221、Runtime 86、Proxy 5、database 3、docs 53、openapi 2、scripts 5、sdk 1 个文件。另检查 CI、各层代理规范、Skills 描述、架构与部署文档，以及 mTLS、KB fencing、可靠执行、OCR、Graph RAG、OpenAPI 和 Migration 设计记录。优先采信当前实现与锁文件。

审计时 Git 状态有 78 条记录，67 个受控文件已有变更。未读取生产业务数据。Docker Engine 不可连接，实际镜像 digest、卷内容、负载、RPO/RTO 待验证。Go 列为 go.mod 选用版本，go.sum 是校验和记录。

### 2.2 应用依赖

W 指 `ai-workspace-web/package.json` 与 `pnpm-lock.yaml`，G 指 `ai-workspace-backend/go.mod` 与 `go.sum`，P 指 `ai-service/pyproject.toml` 与 `uv.lock`。Web lockfile 9.0，uv.lock version 1 revision 3，约 167 项，默认阿里云 PyPI 镜像。

| 模块 | 技术 | 声明版本 | 锁定或选用版本 | 审查重点 | 文件位置 |
|---|---|---|---|---|---|
| Web | @hookform/resolvers | ^4.1.3 | 4.1.3 | 表单错误与类型推导 | W |
| Web | @radix-ui/react-dialog | ^1.1.6 | 1.3.4 | 保持兼容，按需回归 | W |
| Web | @radix-ui/react-dropdown-menu | ^2.1.6 | 2.2.4 | 保持兼容，按需回归 | W |
| Web | @radix-ui/react-slot | ^1.1.2 | 1.5.3 | 保持兼容，按需回归 | W |
| Web | @radix-ui/react-tabs | ^1.1.3 | 1.2.4 | 保持兼容，按需回归 | W |
| Web | @radix-ui/react-tooltip | ^1.1.8 | 1.4.4 | 保持兼容，按需回归 | W |
| Web | @tanstack/react-query | ^5.66.0 | 5.108.7 | 保持兼容，按需回归 | W |
| Web | @tanstack/react-router | ^1.114.0 | 1.171.0 | 保持兼容，按需回归 | W |
| Web | @tanstack/react-table | ^8.21.0 | 8.21.3 | 保持兼容，按需回归 | W |
| Web | @tanstack/react-virtual | ^3.13.0 | 3.14.34 | 核实调用，评估精简 | W |
| Web | @xyflow/react | ^12.4.4 | 12.12.1 | 保持兼容，按需回归 | W |
| Web | axios | ^1.7.9 | 1.17.0 | 保持兼容，按需回归 | W |
| Web | class-variance-authority | ^0.7.1 | 0.7.1 | 保持兼容，按需回归 | W |
| Web | clsx | ^2.1.1 | 2.1.1 | 保持兼容，按需回归 | W |
| Web | dompurify | ^3.4.9 | 3.4.9 | 保持兼容，按需回归 | W |
| Web | highlight.js | ^11.10.0 | 11.11.1 | 保持兼容，按需回归 | W |
| Web | lucide-react | ^0.475.0 | 0.475.0 | 保持兼容，按需回归 | W |
| Web | markdown-it | ^14.1.0 | 14.2.0 | 核对安全公告 | W |
| Web | mermaid | ^11.15.0 | 11.15.0 | 核对安全公告 | W |
| Web | react | ^19.0.0 | 19.3.1 | 保持兼容，按需回归 | W |
| Web | react-dom | ^19.0.0 | 19.3.1 | 保持兼容，按需回归 | W |
| Web | react-hook-form | ^7.54.2 | 7.93.0 | 保持兼容，按需回归 | W |
| Web | sonner | ^2.0.1 | 2.0.8 | 保持兼容，按需回归 | W |
| Web | tailwind-merge | ^3.0.1 | 3.7.3 | 保持兼容，按需回归 | W |
| Web | zod | ^3.24.2 | 3.25.76 | 表单错误与类型推导 | W |
| Web | zustand | ^5.0.3 | 5.1.0 | 与间接 v4 共存 | W |
| Web | @biomejs/biome | ^1.9.4 | 1.9.4 | v2 配置迁移 | W |
| Web | @playwright/test | ^1.66.0 | 1.66.0 | 保持兼容，按需回归 | W |
| Web | @tailwindcss/typography | ^0.5.16 | 0.5.20 | 保持兼容，按需回归 | W |
| Web | @tailwindcss/vite | ^4.0.0 | 4.3.0 | 保持兼容，按需回归 | W |
| Web | @testing-library/jest-dom | 6.9.1 | 6.9.1 | 保持兼容，按需回归 | W |
| Web | @testing-library/react | ^16.2.0 | 16.3.3 | 保持兼容，按需回归 | W |
| Web | @types/markdown-it | ^14.1.2 | 14.1.2 | 核对安全公告 | W |
| Web | @types/node | ^22.10.5 | 22.19.19 | 类型配置及 Compiler API | W |
| Web | @types/react | ^19.0.0 | 19.3.3 | 保持兼容，按需回归 | W |
| Web | @types/react-dom | ^19.0.0 | 19.3.0 | 保持兼容，按需回归 | W |
| Web | @vitejs/plugin-react | ^4.3.4 | 4.7.0 | Rolldown 与插件联动 | W |
| Web | happy-dom | ^20.10.2 | 20.10.2 | 核实调用，评估精简 | W |
| Web | jsdom | ^29.1.1 | 29.1.1 | 保持兼容，按需回归 | W |
| Web | tailwindcss | ^4.0.0 | 4.3.0 | 保持兼容，按需回归 | W |
| Web | typescript | ^5.7.2 | 5.9.3 | 类型配置及 Compiler API | W |
| Web | vite | ^6.0.5 | 6.4.3 | Rolldown 与插件联动 | W |
| Web | vitest | ^4.1.8 | 4.1.8 | 核对安全公告 | W |
| Gateway | github.com/gin-gonic/gin | 1.12.0 | 1.12.0 | 保持兼容，按需回归 | G |
| Gateway | github.com/glebarez/sqlite | 1.11.0 | 1.11.0 | 数据库方言及事务 | G |
| Gateway | github.com/golang-jwt/jwt/v5 | 5.2.1 | 5.2.1 | 核对安全公告 | G |
| Gateway | github.com/golang-migrate/migrate/v4 | 4.19.1 | 4.19.1 | 数据库方言及事务 | G |
| Gateway | github.com/minio/minio-go/v7 | 7.0.74 | 7.0.74 | 保持兼容，按需回归 | G |
| Gateway | github.com/redis/go-redis/v9 | 9.6.1 | 9.6.1 | 核对安全公告 | G |
| Gateway | github.com/robfig/cron/v3 | 3.0.1 | 3.0.1 | 保持兼容，按需回归 | G |
| Gateway | github.com/shirou/gopsutil/v3 | 3.24.5 | 3.24.5 | 保持兼容，按需回归 | G |
| Gateway | github.com/spf13/viper | 1.19.0 | 1.19.0 | 保持兼容，按需回归 | G |
| Gateway | github.com/wenlng/go-captcha-assets | 1.0.7 | 1.0.7 | 保持兼容，按需回归 | G |
| Gateway | github.com/wenlng/go-captcha/v2 | 2.0.5 | 2.0.5 | 保持兼容，按需回归 | G |
| Gateway | go.opentelemetry.io/contrib/instrumentation/github.com/gin-gonic/gin/otelgin | 0.69.0 | 0.69.0 | 成组验证追踪 | G |
| Gateway | go.opentelemetry.io/otel | 1.44.0 | 1.44.0 | 成组验证追踪 | G |
| Gateway | go.opentelemetry.io/otel/exporters/otlp/otlptrace/otlptracehttp | 1.44.0 | 1.44.0 | 成组验证追踪 | G |
| Gateway | go.opentelemetry.io/otel/sdk | 1.44.0 | 1.44.0 | 成组验证追踪 | G |
| Gateway | go.uber.org/zap | 1.27.0 | 1.27.0 | 保持兼容，按需回归 | G |
| Gateway | golang.org/x/crypto | 0.52.0 | 0.52.0 | 保持兼容，按需回归 | G |
| Gateway | gopkg.in/natefinch/lumberjack.v2 | 2.2.1 | 2.2.1 | 保持兼容，按需回归 | G |
| Gateway | gorm.io/driver/mysql | 1.5.7 | 1.5.7 | 数据库方言及事务 | G |
| Gateway | gorm.io/gorm | 1.25.12 | 1.25.12 | 数据库方言及事务 | G |
| Gateway | gorm.io/plugin/soft_delete | 1.2.1 | 1.2.1 | 数据库方言及事务 | G |
| Runtime | fastapi | ==0.136.3 | 0.136.3 | 保持兼容，按需回归 | P |
| Runtime | uvicorn | ==0.49.0 | 0.49.0 | 保持兼容，按需回归 | P |
| Runtime | langchain | ==1.3.4 | 1.3.4 | 核对安全公告 | P |
| Runtime | langchain-core | ==1.4.0 | 1.4.0 | ABI 或传递依赖 | P |
| Runtime | langchain-community | ==0.4.2 | 0.4.2 | 保持兼容，按需回归 | P |
| Runtime | langchain-openai | ==1.2.2 | 1.2.2 | 保持兼容，按需回归 | P |
| Runtime | langchain-text-splitters | ==1.1.2 | 1.1.2 | 保持兼容，按需回归 | P |
| Runtime | langgraph | ==1.2.4 | 1.2.4 | 保持兼容，按需回归 | P |
| Runtime | langchain-mcp-adapters | >=0.2.0 | 0.2.2 | SDK 与适配器约束 | P |
| Runtime | mcp | ==1.16.0 | 1.16.0 | SDK 与适配器约束 | P |
| Runtime | chromadb | ==1.5.9 | 1.5.9 | 迁移期间保留 | P |
| Runtime | pypdf | ==6.12.2 | 6.12.2 | 核对安全公告 | P |
| Runtime | python-docx | ==1.2.0 | 1.2.0 | 核实调用，评估精简 | P |
| Runtime | unstructured | ==0.18.32 | 0.18.32 | 核实调用，评估精简 | P |
| Runtime | tiktoken | ==0.13.0 | 0.13.0 | ABI 或传递依赖 | P |
| Runtime | redis | ==8.0.0 | 8.0.0 | 核实调用，评估精简 | P |
| Runtime | minio | ==7.2.20 | 7.2.20 | 保持兼容，按需回归 | P |
| Runtime | httpx | ==0.28.1 | 0.28.1 | 保持兼容，按需回归 | P |
| Runtime | neo4j | >=5.28.0 | 6.2.0 | 保持兼容，按需回归 | P |
| Runtime | pydantic | ==2.13.4 | 2.13.4 | 保持兼容，按需回归 | P |
| Runtime | pydantic-settings | ==2.14.1 | 2.14.1 | 保持兼容，按需回归 | P |
| Runtime | python-dotenv | ==1.2.2 | 1.2.2 | 保持兼容，按需回归 | P |
| Runtime | opentelemetry-sdk | >=1.42.1 | 1.42.1 | 成组验证追踪 | P |
| Runtime | opentelemetry-exporter-otlp-proto-http | >=1.42.1 | 1.42.1 | 成组验证追踪 | P |
| Runtime | opentelemetry-instrumentation-fastapi | >=0.63b1 | 0.63b1 | 成组验证追踪 | P |
| Runtime | opentelemetry-instrumentation-httpx | >=0.63b1 | 0.63b1 | 成组验证追踪 | P |
| Runtime | duckduckgo-search | >=8.1.1 | 8.1.1 | AsyncDDGS 导入不匹配 | P |
| Runtime | openpyxl | >=3.1.5 | 3.1.5 | 保持兼容，按需回归 | P |
| Runtime | xlrd | >=2.0.2 | 2.0.2 | 保持兼容，按需回归 | P |
| Runtime | numpy | 间接 | 2.3.5 | ABI 或传递依赖 | P |
| Runtime | pydantic-core | 间接 | 2.46.4 | ABI 或传递依赖 | P |
| Runtime | numba | 间接 | 0.65.1 | ABI 或传递依赖 | P |
| Runtime | llvmlite | 间接 | 0.47.0 | ABI 或传递依赖 | P |
| Runtime | onnxruntime | 间接 | 1.26.0 | ABI 或传递依赖 | P |
| Runtime | pyyaml | 间接 | 6.0.2 | ABI 或传递依赖 | P |

### 2.3 容器与 CI

| 服务 | 当前配置 | 风险与位置 |
|---|---|---|
| Gateway | golang:1.26-alpine → alpine:3.20 | ai-workspace-backend/Dockerfile，工具链漂移及系统支持结束 |
| Runtime | ghcr.io/astral-sh/uv:python3.13-bookworm-slim | ai-service/Dockerfile，uv 与 Python patch 浮动 |
| Proxy、Web | nginx:1.27-alpine | ai-runtime-proxy/Dockerfile 与 docker-compose.app.yml，Web 内联构建只复制宿主 dist |
| 数据库与缓存 | mysql:8.0、redis:7-alpine、neo4j:5-community | docker-compose.infra.yml，浮动版本 |
| 对象与索引 | minio/minio:latest、chromadb/chroma:latest、getmeili/meilisearch:latest | docker-compose.infra.yml，更新及卷兼容风险 |
| CI | ubuntu-latest、Go 读取 go.mod、Node 22、pnpm 11.5.0、Python 3.13 | .github/workflows/ci.yml，缺 lint 和 E2E |

## 3. 目标版本兼容矩阵

### 3.1 基础运行时与数据库

| 技术 | 当前版本 | 最新稳定版本 | 推荐版本 | 兼容性与建议 | 官方依据 |
|---|---|---|---|---|---|
| Go | 声明 1.25.0，本机 1.26.4 | 1.27.5 | 1.27.5 | 高，1.25 退出支持 | [发布记录](https://go.dev/doc/devel/release) |
| Python | 3.13.13 | 3.15.3 | 3.14.11 | 有条件升级 | [发布记录](https://www.python.org/downloads/) |
| Node.js | CI 22，本机 26.13.1 | 26.15.1 LTS | 26.15.1 | 高，27 仍为 Alpha | [发布记录](https://nodejs.org/en/about/previous-releases) |
| pnpm | 11.5.0 | 12.30.1 | 12.30.1 | 先升 11.29.1 | [发布记录](https://github.com/pnpm/pnpm/releases) |
| uv | 本机 0.11.19 | 0.14.0 | 0.14.0 | 验证旧锁 | [发布记录](https://github.com/astral-sh/uv/releases/tag/0.14.0) |
| Alpine | 3.20 | 3.25.1 | 3.24.4 | 高，main 至 2028-06-01 | [生命周期](https://alpinelinux.org/releases/) |
| Nginx | 1.27 | 1.31.11 Mainline | 1.30.9 Stable | 推荐升级 | [下载](https://nginx.org/en/download.html) |
| PostgreSQL | 未用 | 19.0 | 18.7 | 18 支持至 2030-11-14 | [版本政策](https://www.postgresql.org/support/versioning/) |
| pgvector 扩展 | 未用 | 1.0.0 | 1.0.0 | PG 15–19 可用，首选 18 | [变更记录](https://github.com/pgvector/pgvector/blob/master/CHANGELOG.md) |

[Python 生命周期](https://devguide.python.org/versions/)中，3.13 已进入安全维护，3.13、3.14、3.15 分别支持到 2029、2030、2031 年 10 月。[Node 26 LTS](https://github.com/nodejs/Release/blob/main/schedule.json) 预计支持至 2029-04-30。Go 和 Python 按各自支持政策选型。PostgreSQL 19.0 于 11 月 19 日发布，pgvector 1.0.0 于 12 月 8 日发布，建议分开验证新主版本。

### 3.2 应用依赖

版本取自审计时查询的 npm、Go Module Proxy 和 PyPI。链接指向上游，后续可能更新。推荐值为候选版本，尚未完成全树求解。

| 技术 | 当前版本 | 最新稳定版本 | 推荐版本 | 兼容性与建议 | 官方依据 |
|---|---|---|---|---|---|
| vite | 6.4.3 | 8.4.4 | 8.4.4 | 验证后升级 | [npm](https://www.npmjs.com/package/vite) |
| @vitejs/plugin-react | 4.7.0 | 6.3.1 | 6.3.1 | 验证后升级 | [npm](https://www.npmjs.com/package/@vitejs/plugin-react) |
| typescript | 5.9.3 | 7.1.2 | 6.0.3 | 保留AST测试 | [npm](https://www.npmjs.com/package/typescript) |
| @biomejs/biome | 1.9.4 | 2.6.11 | 2.6.11 | 验证后升级 | [npm](https://www.npmjs.com/package/@biomejs/biome) |
| zod | 3.25.76 | 4.6.7 | 4.6.7 | 验证后升级 | [npm](https://www.npmjs.com/package/zod) |
| @hookform/resolvers | 4.1.3 | 7.0.22 | 7.0.22 | 验证后升级 | [npm](https://www.npmjs.com/package/@hookform/resolvers) |
| react | 19.3.1 | 19.3.1 | 19.3.1 | 保持现状 | [npm](https://www.npmjs.com/package/react) |
| react-dom | 19.3.1 | 19.3.1 | 19.3.1 | 保持现状 | [npm](https://www.npmjs.com/package/react-dom) |
| @types/node | 22.19.19 | 26.6.12 | 26.6.12 | 验证后升级 | [npm](https://www.npmjs.com/package/@types/node) |
| react-hook-form | 7.93.0 | 7.94.0 | 7.94.0 | 验证后升级 | [npm](https://www.npmjs.com/package/react-hook-form) |
| vitest | 4.1.8 | 5.1.2 | 4.1.12 | 先修补v4 | [npm](https://www.npmjs.com/package/vitest) |
| tailwindcss | 4.3.0 | 4.3.5 | 4.3.5 | 验证后升级 | [npm](https://www.npmjs.com/package/tailwindcss) |
| @tailwindcss/vite | 4.3.0 | 4.3.5 | 4.3.5 | 验证后升级 | [npm](https://www.npmjs.com/package/@tailwindcss/vite) |
| @tanstack/react-router | 1.171.0 | 1.171.0 | 1.171.0 | 保持现状 | [npm](https://www.npmjs.com/package/@tanstack/react-router) |
| @tanstack/react-table | 8.21.3 | 9.3.1 | 8.21.3 | 暂缓v9 | [npm](https://www.npmjs.com/package/@tanstack/react-table) |
| @xyflow/react | 12.12.1 | 13.1.0 | 12.12.1 | 暂缓v13 | [npm](https://www.npmjs.com/package/@xyflow/react) |
| zustand | 5.1.0 | 待复核 | 5.1.0 | 保留 | [npm](https://www.npmjs.com/package/zustand) |
| axios | 1.17.0 | 1.22.0 | 1.22.0 | 验证后升级 | [npm](https://www.npmjs.com/package/axios) |
| dompurify | 3.4.9 | 3.5.1 | 3.5.1 | 验证后升级 | [npm](https://www.npmjs.com/package/dompurify) |
| github.com/gin-gonic/gin | 1.12.0 | 1.12.0 | 1.12.0 | 保持现状 | [Go](https://pkg.go.dev/github.com/gin-gonic/gin) |
| gorm.io/gorm | 1.25.12 | 1.31.2 | 1.31.2 | 验证后升级 | [Go](https://pkg.go.dev/gorm.io/gorm) |
| gorm.io/driver/postgres | 未用 | 1.6.3 | 1.6.3 | 迁移时引入 | [Go](https://pkg.go.dev/gorm.io/driver/postgres) |
| github.com/jackc/pgx/v5 | 未用 | 5.13.0 | 5.13.0 | 迁移时引入 | [Go](https://pkg.go.dev/github.com/jackc/pgx/v5) |
| gorm.io/plugin/soft_delete | 1.2.1 | 1.2.1 | 1.2.1 | 保持现状 | [Go](https://pkg.go.dev/gorm.io/plugin/soft_delete) |
| github.com/golang-migrate/migrate/v4 | 4.19.1 | 4.20.1 | 4.20.1 | 验证后升级 | [Go](https://pkg.go.dev/github.com/golang-migrate/migrate/v4) |
| github.com/golang-jwt/jwt/v5 | 5.2.1 | 5.4.0 | 5.4.0 | 验证后升级 | [Go](https://pkg.go.dev/github.com/golang-jwt/jwt/v5) |
| github.com/redis/go-redis/v9 | 9.6.1 | 9.24.1 | 9.24.1 | 验证后升级 | [Go](https://pkg.go.dev/github.com/redis/go-redis/v9) |
| github.com/minio/minio-go/v7 | 7.0.74 | 7.4.1 | 7.4.1 | 验证后升级 | [Go](https://pkg.go.dev/github.com/minio/minio-go/v7) |
| golang.org/x/crypto | 0.52.0 | 0.62.0 | 0.62.0 | 验证后升级 | [Go](https://pkg.go.dev/golang.org/x/crypto) |
| go.opentelemetry.io/otel | 1.44.0 | 1.48.0 | 1.48.0 | 验证后升级 | [Go](https://pkg.go.dev/go.opentelemetry.io/otel) |
| go.opentelemetry.io/contrib/instrumentation/github.com/gin-gonic/gin/otelgin | 0.69.0 | 0.73.0 | 0.73.0 | 验证后升级 | [Go](https://pkg.go.dev/go.opentelemetry.io/contrib/instrumentation/github.com/gin-gonic/gin/otelgin) |
| fastapi | 0.136.3 | 0.168.3 | 0.168.3 | 验证后升级 | [PyPI](https://pypi.org/project/fastapi) |
| uvicorn | 0.49.0 | 0.58.0 | 0.58.0 | 验证后升级 | [PyPI](https://pypi.org/project/uvicorn) |
| langchain | 1.3.4 | 1.7.0 | 1.7.0 | 先修至1.3.9或更高 | [PyPI](https://pypi.org/project/langchain) |
| langchain-core | 1.4.0 | 1.9.5 | 1.9.5 | 验证后升级 | [PyPI](https://pypi.org/project/langchain-core) |
| langchain-community | 0.4.2 | 0.4.2 | 0.4.2 | 保持现状 | [PyPI](https://pypi.org/project/langchain-community) |
| langchain-openai | 1.2.2 | 1.8.11 | 1.8.11 | 验证后升级 | [PyPI](https://pypi.org/project/langchain-openai) |
| langgraph | 1.2.4 | 1.3.5 | 1.3.5 | 验证后升级 | [PyPI](https://pypi.org/project/langgraph) |
| langchain-mcp-adapters | 0.2.2 | 0.3.2 | 0.3.2 | 验证后升级 | [PyPI](https://pypi.org/project/langchain-mcp-adapters) |
| mcp | 1.16.0 | 2.4.0 | 1.30.0 | 暂缓v2 | [PyPI](https://pypi.org/project/mcp) |
| pydantic | 2.13.4 | 2.14.4 | 2.14.4 | 验证后升级 | [PyPI](https://pypi.org/project/pydantic) |
| pydantic-core | 2.46.4 | 2.50.5 | 2.50.5 | 随Pydantic | [PyPI](https://pypi.org/project/pydantic-core) |
| tiktoken | 0.13.0 | 0.14.0 | 0.14.0 | 验证后升级 | [PyPI](https://pypi.org/project/tiktoken) |
| numpy | 2.3.5 | 2.5.5 | 2.3.5 | 受Numba限制 | [PyPI](https://pypi.org/project/numpy) |
| unstructured | 0.18.32 | 0.27.39 | 待定 | 评估移除 | [PyPI](https://pypi.org/project/unstructured) |
| pypdf | 6.12.2 | 7.4.1 | 6.21.4 | 先补安全 | [PyPI](https://pypi.org/project/pypdf) |
| pyyaml | 6.0.2 | 6.0.5 | 6.0.5 | 验证后升级 | [PyPI](https://pypi.org/project/pyyaml) |
| redis | 8.0.0 | 8.2.1 | 待定 | 评估移除 | [PyPI](https://pypi.org/project/redis) |
| minio | 7.2.20 | 7.2.20 | 7.2.20 | 保持现状 | [PyPI](https://pypi.org/project/minio) |
| httpx | 0.28.1 | 0.29.0 | 0.28.1 | 暂缓 | [PyPI](https://pypi.org/project/httpx) |
| opentelemetry-sdk | 1.42.1 | 1.46.2 | 1.42.1 | 冻结追踪组合 | [PyPI](https://pypi.org/project/opentelemetry-sdk) |
| psycopg | 未用 | 3.3.10 | 3.3.10 | 迁移时引入 | [PyPI](https://pypi.org/project/psycopg) |
| psycopg-pool | 未用 | 3.3.4 | 3.3.4 | 迁移时引入 | [PyPI](https://pypi.org/project/psycopg-pool) |
| pgvector | 未用 | 0.5.1 | 0.5.1 | 迁移时引入 | [PyPI](https://pypi.org/project/pgvector) |
| langchain-postgres | 未用 | 0.0.19 | — | 不引入 | [PyPI](https://pypi.org/project/langchain-postgres) |
| langgraph-checkpoint-postgres | 未用 | 3.3.0 | — | 暂缓 | [PyPI](https://pypi.org/project/langgraph-checkpoint-postgres) |

## 4. Breaking Changes 与技术债务分析

### 4.1 前端工程体系

#### 4.1.1 Vite 6 → Vite 8

**难度中等，风险中高。** [Vite 官方迁移指南](https://vite.dev/guide/migration)说明 Vite 8 改用 Rolldown、Oxc 和 Lightning CSS。当前 `ai-workspace-web/vite.config.ts` 设定 700 KB 警告阈值，并在 `build.rollupOptions.output.manualChunks(id)` 中区分 markdown、xyflow、TanStack Table、TanStack、Radix 和 React。函数形式已弃用，对象形式已移除。

先建立自动分包基线，再按实测收益迁移至 `build.rolldownOptions.output.codeSplitting`。

| 变化 | 影响及处理 | 验证方法 |
|---|---|---|
| Rollup → Rolldown | 重新评估 vendor 分组、循环依赖和执行顺序 | 对比 manifest、React 单例、冷启动与动态路由 |
| esbuild → Oxc | 检查 TSX、JSX 和 React Plugin | 渲染与 HMR |
| Lightning CSS | 样式顺序和压缩结果可能变化 | Tailwind v4、亮暗色与 Workflow Canvas |
| Tree Shaking | 保留 package.json 中 CSS sideEffects | 生产构建样式与动态导入 |
| 浏览器目标变化 | 明确最低支持范围 | Chromium、Firefox、WebKit |
| 平台二进制包 | Windows、Linux 及 musl、glibc 有差异 | amd64、arm64 冻结安装和构建 |

重点验证 MarkdownView、Mermaid、React Flow CSS、路由懒加载、Radix Dialog/Sheet/Dropdown、SSE 页面切换、Dashboard、表格、登录及用户状态清理。构建通过后仍需真实浏览器验证。

#### 4.1.2 插件兼容性

| 插件 | 版本 | npm peerDependencies 中的 Vite 范围 | 判断 |
|---|---|---|---|
| @vitejs/plugin-react | 6.3.1 | ^8.0.0 | 兼容 |
| @tailwindcss/vite | 4.3.0 | ^5.2、^6、^7、^8 | 现有版本兼容 |
| Vitest | 4.1.12 | ^6、^7、^8 | 兼容 |
| TanStack Router Plugin | 未使用 | 无迁移需求 | 保留手写路由 |

Vite 8.4.4 与 React Plugin 6.3.1 均要求 Node.js `^20.19.0 || >=22.12.0`，Node 26.15.1 满足要求。

#### 4.1.3 TypeScript 5.9 → 6.0

**难度中等，风险中等。** 当前 `tsconfig.json` 使用 ESNext、bundler、baseUrl、paths 和 strict。根据 [TypeScript 6 Release Notes](https://www.typescriptlang.org/docs/handbook/release-notes/typescript-6-0.html) 进行以下调整。

| 变化 | 调整及验证 |
|---|---|
| baseUrl 弃用 | 删除该配置，将 @/* 映射到 ./src/*，与 Vite alias 核对 |
| types 默认值变为 [] | 应用显式引入 vite/client，Node 配置和使用 Node API 的测试显式引入 node |
| 类型推导与 rootDir 行为变化 | 核查 Hook、Schema、表单和项目引用，单独检查覆盖 vite.config.ts 的 tsconfig.node.json |
| 模块解析 | 保留 bundler、strict、noUnusedLocals、noUnusedParameters 等约束 |

暂缓 TypeScript 7。当前 `src/locales/__tests__/user-visible-language.spec.ts` 调用 `ts.createSourceFile`，而 [7.1.2 的包根导出](https://registry.npmjs.org/typescript/7.1.2) 已指向 `./lib/version.cjs`。先升级至 6.0.3 并保留文案 AST 检查，完成 Compiler API 等价迁移再评估 v7。

#### 4.1.4 Biome 1 → 2

**难度低至中，风险中等。** 按 [Biome 2 迁移说明](https://biomejs.dev/installation/upgrade-to-biome-v2/) 更新 `biome.json` 的 schema，将 files.ignore 改为 files.includes 配合排除模式，顶层 organizeImports 移至 assist.actions.source.organizeImports，逐项检查 recommended 规则变化。

保留 CRLF、单引号、按需分号，以及对 dist、node_modules、生成 OpenAPI 类型的排除。现有 noExplicitAny、noNonNullAssertion 已关闭，需核查例外并逐步缩小范围。格式化与业务修改分开提交。当前 CI 缺少 `pnpm run lint`，应补齐。

#### 4.1.5 Zod 3 → 4

**难度低，风险低至中。** 直接使用集中在 `src/pages/LoginPage.tsx` 和 `src/pages/ProfilePage.tsx`。先更新 @hookform/resolvers 至 7.0.22，其 peer 同时支持 Zod 3.25 与 4，再迁至 Zod 4.6.7，配合 React Hook Form 7.94.0。

按 [Zod 4 迁移指南](https://zod.dev/v4/changelog) 核查 error 参数、issues 与旧 errors、format/flatten 弃用、顶层邮箱校验、默认值和可选字段。包含 transform 时区分 z.input 与 z.output。验证登录空值、用户名 trim、密码长度、可选邮箱空串、确认密码错误路径、中文提示及服务端错误回填。

#### 4.1.6 Node.js 与 pnpm

CI 使用 Node 22，本机为 26.13.1，Web 镜像没有 Node Builder。统一至 26.15.1 LTS。先更新 pnpm 11.5.0 至 11.29.1，再独立迁到 12.30.1。先对旧锁执行 frozen 安装，首次重解析独立审查 peer cycle、锁文件和 workspace 配置变化。[pnpm 12 Release Notes](https://github.com/pnpm/pnpm/releases/tag/v12.0.0)

`pnpm-workspace.yaml` 目前仅允许 @biomejs/biome 与 esbuild 执行构建脚本。保留默认限制，核查 esbuild 剩余用途、Rolldown optional dependencies、Biome、Tailwind Oxide 的平台二进制及 musl/glibc 差异。按平台、包管理器版本和锁文件管理 CI 缓存。

#### 4.1.7 前端依赖精简

- Vitest 使用 jsdom，验证后移除未使用的 happy-dom、@tanstack/react-virtual。
- React Flow 12.12.1 间接依赖 Zustand 4.5.7，应用直接使用 5.1.0。保留两者，避免用 overrides 强行跨主版本合并。
- esbuild 根据迁移后依赖树决定。暂不引入 React Compiler、Router Plugin、ESLint 或 Prettier。

### 4.2 Go Gateway 升级分析

#### 4.2.1 Go Toolchain

统一 Go 1.27.5、golang:1.27.5-alpine3.24 和 alpine:3.24.4。保留 `CGO_ENABLED=0 go build -ldflags="-s -w"`。Gin、GORM、pgx、Redis 和 JWT 均可使用纯 Go 方案，SQLite 测试也使用纯 Go 实现。

| [Go 1.27 变化](https://go.dev/doc/go1.27) | 重点验证 |
|---|---|
| encoding/json 底层实现 | SSE、Webhook、OpenAPI、Workflow 历史载荷和错误映射 |
| net/http 与 HTTP/2 | FastAPI Client、连接复用、超时、并发流和取消 |
| TLS/x509 | mTLS 双 CA、证书链、SAN 和外部 HTTPS |
| Runtime、GC、编译器 | 高并发内存和延迟 |
| Module 版本下限 | go mod graph、Go vet、测试及生产构建 |

保留 json.Number、null 与缺失 usage 的区别、合法 checkpoint/output JSON、模型配置内部传递、幂等 payload 规范化及 SSE 帧顺序。

#### 4.2.2 Go 依赖升级顺序

1. 统一 Toolchain、CI、Builder。新版 Redis、MinIO、x/crypto 和 OTel 中部分模块要求 Go 1.26 以上。
2. 修复 JWT、Redis、x/crypto 的安全问题。
3. 更新 MinIO、OTel、otelgin。
4. 单独升级 GORM，先完成 MySQL 兼容回归。
5. 引入 PostgreSQL Driver、pgx 和独立 Migration。

#### 4.2.3 已确认的安全公告

以下版本命中公告影响范围，完整调用可达性仍待验证。

| 组件 | 当前版本 | 建议修复版本及依据 |
|---|---|---|
| golang-jwt/jwt | 5.2.1 | [至少 5.2.2，推荐 5.4.0](https://pkg.go.dev/vuln/GO-2025-3553) |
| go-redis | 9.6.1 | [同分支至少 9.6.3](https://github.com/redis/go-redis/security/advisories/GHSA-92cp-5422-2mw7) |
| pnpm | 11.5.0 | [11.29.1 或 12.30.1](https://github.com/advisories/GHSA-c59q-g84q-2gj5) |
| Vite | 6.4.3 | [6.4.6 或 Vite 8](https://github.com/advisories/GHSA-p4f5-76q4-ffq7) |
| markdown-it | 14.2.0 | [14.3.3](https://github.com/advisories/GHSA-gfr2-rv44-r23c) |
| Mermaid | 11.15.0 | [11.16.1](https://github.com/advisories/GHSA-2v8p-3f2j-5mp7) |
| Vitest mocker | 4.1.8 系列 | [Vitest 4.1.12 配套](https://github.com/advisories/GHSA-82fw-gwwq-j7x9) |
| pypdf | 6.12.2 | [至少 6.21.4](https://github.com/advisories/GHSA-5849-834g-hvw5) |
| LangChain | 1.3.4 | [至少 1.3.9](https://github.com/advisories/GHSA-gr75-jv2w-4656) |

`internal/middleware/jwt.go:87` 实际调用 ParseWithClaims，Runtime 也实际处理上传 PDF，应优先修复。Vite 开发服务与生产静态 Nginx 需分别评估。后续执行 govulncheck、pnpm 与 Python 依赖审查、SBOM 和最终镜像扫描。

### 4.3 Python AI Runtime 升级分析

#### 4.3.1 Python 3.15 可行性

项目声明 >=3.13，仍需核查依赖支持。对 uv.lock 的 pure Python、abi3、CPython 专用 manylinux wheel 文件名静态筛查，排除 Windows 专属 pywin32，Linux amd64 和 arm64 得到相同结果。

| Python | 缺少匹配 wheel 的包数 | 主要缺口 |
|---|---:|---|
| 3.13 | 1 | langdetect，可能需要源码构建 |
| 3.14 | 2 | langdetect、PyYAML 6.0.2 |
| 3.15 | 24 | pydantic-core、NumPy、Numba、llvmlite、tiktoken、onnxruntime、uvloop 等 |

实际安装还取决于 markers、依赖分支、ABI、平台及镜像源。[unstructured 0.27.39](https://pypi.org/pypi/unstructured/0.27.39/json) 明确要求 Python >=3.11,<3.15。暂缓直接采用 3.15。

#### 4.3.2 推荐 Python 3.14.11

使用标准 GIL CPython、python:3.14.11-slim-trixie、uv 0.14.0。过渡期间支持范围建议 >=3.13,<3.15，停止支持 3.13 后再收紧。3.14 仍处 Bugfix 阶段，manylinux 生态较成熟，无需引入 Free-threaded ABI。PyYAML 6.0.5 已有双架构 cp314 wheel。langdetect 需隔离构建或依赖精简后复核。

按 [Python 3.14 变化](https://docs.python.org/3.14/whatsnew/3.14.html) 验证延迟求值注解对 Pydantic、动态 create_model、FastAPI 参数解析与 MCP Schema 的影响。

#### 4.3.3 LangChain 与 LangGraph

| LangChain | Core | LangGraph |
|---|---|---|
| 1.3.4 | >=1.4,<2 | >=1.2.4,<1.3 |
| 1.7.0 | >=1.9.4,<2 | >=1.3.2,<1.4 |

候选组合为 LangChain 1.7.0、Core 1.9.5、Community 0.4.2、OpenAI 1.8.11、LangGraph 1.3.5。主要直接约束满足，完整传递依赖待求解。

独立回归 Chat streaming、Tool Calling、多轮工具消息、provider usage、批量 Embedding、RAG StateGraph、Team 三种策略、Workflow 授权快照和 Evaluation 目标与 Judge 分账。与 Python、MCP、数据库层拆批升级。

#### 4.3.4 MCP SDK

当前 MCP 1.16.0 配合 adapters 0.2.2。[adapters 0.3.2](https://pypi.org/pypi/langchain-mcp-adapters/0.3.2/json) 要求 MCP >=1.24,<2，与现有版本及最新 2.4.0 均冲突。推荐 1.30.0 + 0.3.2，暂缓引入 MCP 2 的新 HTTP 依赖。

重点检查 `app/agent/service.py` 和 `app/utils/public_http.py`。保留公网地址与全部 DNS 结果检查、固定连接 IP、TLS 主机名/SNI 验证、禁环境代理和隐式重定向、Workflow 禁止委托 stdio MCP、SSE MCP 取消传播。

#### 4.3.5 FastAPI、Uvicorn 与 SSE

`app/utils/sse.py` 使用 `await asyncio.wait_for(asyncio.shield(task), interval)` 防止 keepalive 超时取消真实请求，但未见完整 finally 任务回收。断连后可能残留后台任务、生成器、上游连接和额外费用，尚待实验复现。

升级前补充手动停止、浏览器关闭、切换路由、Gateway 超时、Nginx 断连、工具执行与 keepalive 等待中取消的回归，确认取消、等待和关闭均完成。

#### 4.3.6 文档解析与冗余依赖

- `app/embedding/service.py:140` 的 Docx2txtLoader 需要 docx2txt，锁中未发现该包，python-docx 无法替代。对 .doc 和 .docx 分别使用真实样本，保持 Go 白名单、Web accept 和 Runtime 能力一致。
- 当前主要路径使用 PyPDFLoader、Docx2txtLoader、TextLoader、openpyxl、xlrd 和自有 OCR。未见直接使用 unstructured，待所有格式回归后试移除并测量 Numba、llvmlite、langdetect 等依赖、镜像和构建时间变化。
- `app/utils/web_search.py:35` 导入 AsyncDDGS，与 duckduckgo-search 8.1.1 实际导出不符。失败降级可能长期掩盖空结果。评估 ddgs，保留有界线程、超时、截断和失败降级。
- Runtime 配置仍有 Redis DB 1，未见实际 Python 客户端调用。确认无运行时引用后可移除 redis-py，保留基础设施 Redis。

#### 4.3.7 OpenTelemetry 预发布约束

现有 FastAPI、HTTPX instrumentation 为 0.63b1。[SDK 1.46.2](https://pypi.org/pypi/opentelemetry-sdk/1.46.2/json) 仍要求 Beta semantic conventions。冻结当前 Python OTel 组合，不新增 Beta。若整个树都要求稳定版本，则需将其列为独立阻塞项，保留追踪能力。

#### 4.3.8 uv 与锁文件

统一本机、CI 和 Docker 的 [uv 0.14.0](https://github.com/astral-sh/uv/releases/tag/0.14.0)。先验证旧锁，再调整 Python 范围，分批限制重解析。核对阿里云镜像与 PyPI 版本、wheel 和哈希。CI 增加锁一致性检查。当前 Dockerfile 冻结安装后又在启动与健康检查中使用 uv run，建议直接调用已安装的虚拟环境解释器或显式禁止同步。

### 4.4 Docker 与基础镜像

#### 4.4.1 Alpine 3.24 发布状态

[Alpine 发布记录](https://alpinelinux.org/releases/)显示 3.24.0 已于 2026-06-09 正式发布，现有 3.24.4 和更新分支 3.25.1。推荐 3.24.4。

#### 4.4.2 官方镜像可用性

| 已发布镜像及依据 | amd64 / arm64 | 位置 |
|---|---|---|
| [alpine:3.24.4](https://github.com/docker-library/official-images/blob/master/library/alpine) | 支持 | Gateway Runtime |
| [golang:1.27.5-alpine3.24](https://github.com/docker-library/official-images/blob/master/library/golang) | 支持 | Go Builder |
| [node:26.15.1-alpine3.24](https://github.com/docker-library/official-images/blob/master/library/node) | 支持 | 可选 Web Builder |
| [nginx:1.30.9-alpine3.24](https://github.com/docker-library/official-images/blob/master/library/nginx) | 支持 | Web 与 Proxy |
| [python:3.14.11-slim-trixie 或 slim-bookworm](https://github.com/docker-library/official-images/blob/master/library/python) | 官方清单可用 | Runtime |
| [postgres:18.7-trixie](https://github.com/docker-library/official-images/blob/master/library/postgres) | 官方清单可用 | 独立 Core 备选 |
| [pgvector/pgvector:1.0.0-pg18-trixie](https://hub.docker.com/r/pgvector/pgvector/tags) | manifest 待核实 | 默认数据库候选 |

实际拉取、digest 与双架构运行待验证。

#### 4.4.3 Alpine 3.20 → 3.24

官方 x86_64 musl 包由 [1.2.5 系列](https://pkgs.alpinelinux.org/package/v3.20/main/x86_64/musl) 进入 [1.2.6 系列](https://pkgs.alpinelinux.org/package/v3.24/main/x86_64/musl)。Go 静态构建降低直接 ABI 依赖，仍需验证 Compose DNS、IPv4/IPv6、连接超时、OpenSSL、Nginx、wget、系统及内部 CA、tzdata 日期分桶和日志、apk 安装行为、原生模块。体积和冷暖缓存构建耗时待实测。

#### 4.4.4 Python 保留 Debian Slim

Debian Slim 可使用较成熟的 glibc/manylinux wheel。Alpine 需逐包核查 musllinux、Rust、NumPy、LLVM/Numba、ONNX Runtime 支持。源码编译可能增加时间和工具链体积。即使移除 Chroma 和部分重型文档依赖，仍优先 Debian Slim。

#### 4.4.5 容器安全和可维护性

| 问题 | 位置 | 风险与建议 |
|---|---|---|
| latest 及浮动 tag | Compose 与各 Dockerfile | 高，固定版本和多架构 digest |
| MySQL root DSN、MinIO root 凭据 | docker-compose.app.yml | 高，使用独立数据库用户与限定 Bucket 权限 |
| 基础设施端口广泛发布 | docker-compose.infra.yml | 高，限制至必要接口和网络 |
| MeiliSearch Key 可为空、Neo4j 密码回退 | Compose | 高，生产强制安全配置 |
| Gateway、Runtime 未显式降权 | Dockerfile | 中高，使用非 root UID/GID |
| Proxy 缺独立探测 | ai-runtime-proxy/Dockerfile | 中，增加不绕过 mTLS 的健康检查 |
| ready 主要检查配置 | ai-service/app/health.py | 中，分层探测关键依赖 |
| uv run 健康检查 | ai-service/Dockerfile | 中，改用已安装解释器 |
| Web 依赖宿主 dist | docker-compose.app.yml | 中，受控 CI 制品或可重复 Builder |
| CI 缺 lint、E2E | .github/workflows/ci.yml | 中高，补齐门禁 |

[Nginx 安全公告](https://nginx.org/en/security_advisories.html)列出 1.30.9 和 1.31.11 分支的近期修复。非 root 改造须处理 Nginx 临时目录、PID、日志及端口，Compose Secrets 读取权限，Python 临时文件、Gateway 配置证书、只读根文件系统和必要 tmpfs。禁止扩大私钥读取范围。

#### 4.4.6 缓存与镜像层

保留 Go 先复制 go.mod、go.sum 再下载模块的顺序。增加 BuildKit 模块和 Go build 缓存、uv 缓存挂载、pnpm store 缓存，评估 Python 多阶段构建，补齐 .dockerignore 对缓存和测试输出的排除。保留 Gateway 的 ca-certificates、tzdata 和 wget，现有运维流程使用 wget 探测 mTLS ready。

---

## 5. 数据库架构设计

### 5.1 当前架构

```mermaid
flowchart TB
    U[Browser] --> W[Web Nginx]
    W -->|REST / SSE| G[Go Gateway]
    G --> M[(MySQL 8.0)]
    G --> R[(Redis)]
    G --> S[(MinIO)]
    G -->|mTLS 8443| P[Runtime Nginx Proxy]
    P -->|Loopback 8001| A[Python AI Runtime]
    A --> C[(ChromaDB)]
    A --> F[(MeiliSearch)]
    A --> N[(Neo4j Optional)]
    A --> S
    A --> L[LLM / Embedding Providers]
    G --> O[OpenTelemetry]
    A --> O
```

MySQL 是业务事实源，ChromaDB、MeiliSearch 和 Neo4j 是派生索引。Go Gateway 管理用户、资源归属、任务状态、运行状态与版本发布。Python Runtime 负责计算与索引。升级保留该边界。

### 5.2 推荐目标架构

```mermaid
flowchart TB
    U[Browser] --> W[Web Nginx]
    W -->|REST / SSE| G[Go Gateway]
    G -->|core_app| CORE
    G --> R[(Redis)]
    G --> S[(S3 / MinIO)]
    G -->|mTLS| P[Runtime Proxy]
    P --> A[Python AI Runtime]
    subgraph PG[PostgreSQL 18 Cluster]
        CORE[(workspace_core)]
        VECTOR[(workspace_vector + pgvector)]
    end
    A -->|vector_app| VECTOR
    A --> F[(MeiliSearch)]
    A --> N[(Neo4j Optional)]
    A --> S
    A --> L[LLM / Embedding Providers]
    G --> O[OpenTelemetry]
    A --> O
```

推荐方案 B，单 PostgreSQL 实例、两个独立 Database、独立 Role、独立连接池、独立 Migration。

### 5.3 PostgreSQL 三种部署方案对比

| 维度 | A 单库多 Schema | B 单实例多 Database | C 独立实例 |
|---|---|---|---|
| 安全 / 服务隔离 | 中 | 高 | 最高 |
| 跨资源事务 | 同库事务 | 无普通跨库事务 | 无普通跨实例事务 |
| 一致性 | 可用直接事务 | 业务状态机与索引一致性 | 同 B |
| 连接池 | 简单 | 两套连接池 | 两套独立连接池 |
| 运维成本 | 低 | 较低 | 高 |
| CPU、内存、I/O 隔离 | 弱 | 弱 | 可独立配置 |
| 故障隔离 | 弱 | 弱 | 强 |
| 独立扩容 | 困难 | 可迁出独立库 | 最容易 |
| 逻辑备份 | 按 Schema | 按 Database | 按实例 |
| PITR | 整个实例 | 整个实例 | 分别恢复 |
| 后续拆分 | 较复杂 | 较容易 | 已拆分 |
| 当前适用性 | 一般 | **最佳** | 资源充足时适用 |

A 的 search_path 误配可能导致对象解析风险，跨 Schema 查询容易形成隐式耦合。B 可利用原生连接边界和两套凭据，沿用 Compose，独立逻辑备份和迁移，但仍共享 WAL、后台进程与故障域。若 HNSW 构建、查询或维护拖慢 OLTP，或者备份、扩容及高可用要求分化，再进入 C。当前缺少负载证据支持立即拆分。

### 5.4 Database / Schema / Role 设计

| Database | Schema | NOLOGIN 所有者 | 迁移账号 | 应用账号 |
|---|---|---|---|---|
| workspace_core | core | core_owner | core_migrator | core_app（Go） |
| workspace_vector | vector_store | vector_owner | vector_migrator | vector_app（Python） |

撤销 PUBLIC 默认 CONNECT，分别授权。应用只授予目标表 DML 与必要 Sequence 权限，禁止 SUPERUSER、CREATEDB、CREATEROLE、BYPASSRLS。Runtime 不连接 core，Gateway 不日常访问 vector。不开放 dblink 或 FDW。固定可信 search_path，锁定公共 Schema 的 CREATE 权限。应用、迁移和备份凭据分离，backup_role 仅获必要权限。管理员负责初始化、扩展安装和紧急维护，仅在 workspace_vector 启用 vector。[PostgreSQL Privileges](https://www.postgresql.org/docs/current/ddl-priv.html)

当前 Go 池最大约 100、空闲约 10、生命周期约 3600 秒。下列参数仅供首次隔离压测，按所有副本和进程汇总并预留管理、监控和维护空间。

| 连接池 | 初始最大连接参考值 |
|---|---:|
| Gateway GORM / database/sql | 20～30 |
| Runtime AsyncConnectionPool | 每进程 5～10 |
| Migration | 1～2 |

首阶段无需 PgBouncer。

### 5.5 MySQL → PostgreSQL 实际审计

#### 5.5.1 当前规模

`database/sql/init.sql` 有 48 张表、11 个 UNIQUE KEY、67 个普通 KEY / INDEX、101 个 DATETIME、28 个 JSON、17 个 TINYINT 列。未发现显式 FOREIGN KEY 或 UNSIGNED。迁移为 000001～000016，有 7 个测试文件直接引用 SQLite。覆盖用户、角色、文件、会话、KB、Memory、Agent、Team、Workflow、Async Operation、Prompt、Tool、Plugin、MCP、Evaluation、Webhook、审计、监控、模型价格及用量。迁移应覆盖种子数据及历史数据语义。

#### 5.5.2 类型映射

| MySQL | PostgreSQL | 注意事项 |
|---|---|---|
| BIGINT AUTO_INCREMENT | BIGINT GENERATED BY DEFAULT AS IDENTITY | 支持历史 ID |
| INT | INTEGER | 检查 Go 类型范围 |
| TINYINT 状态 | SMALLINT + CHECK | 保持数字 API |
| TINYINT 布尔 | BOOLEAN 或 SMALLINT | 按实际 Model |
| VARCHAR / LONGTEXT | VARCHAR / TEXT | 保留长度与原文 |
| JSON | JSONB 或 JSON | 按比较及序列化分类 |
| DATETIME / DATETIME(3) | TIMESTAMPTZ / TIMESTAMPTZ(3) | 核实原时区与精度 |
| DECIMAL | NUMERIC | 保留成本精度 |
| deleted BIGINT | BIGINT | 毫秒软删除 |
| BLOB | BYTEA | 按实际字段 |
| UNSIGNED | 更宽整数或 CHECK | 当前未发现 |

#### 5.5.3 JSONB 分类

[PostgreSQL JSON Types](https://www.postgresql.org/docs/current/datatype-json.html) 说明 JSONB 会规范化键序、空格和重复键。Workflow Definition、Checkpoint、Evaluation 快照优先验证 JSONB，输入输出按序列化要求选择 JSON 或 JSONB。Async Operation Payload 使用 TEXT，`internal/repository/async_operation.go` 依赖规范化载荷比较。Tool Config 初期保留 TEXT，`internal/repository/private_resources.go:212` 使用 config LIKE。Webhook 原始签名内容使用 TEXT / BYTEA，AES-GCM 密文保持原有等价类型，禁止重新解释。

#### 5.5.4 Collation 与用户名唯一性

当前混用 utf8mb4_0900_ai_ci、utf8mb4_unicode_ci。先盘点大小写及重音不敏感字段并审计历史冲突。登录标识、Role Code 使用明确规范化策略及对应唯一索引；搜索按既有行为选择 ILIKE、表达式索引或 ICU Collation。模型 ID、Provider 标识和幂等键不可一律转小写。citext 无法自动覆盖所有原有语义。

#### 5.5.5 索引命名

idx_create_by、idx_user_id、idx_dataset_id 等名称在多表重复。PostgreSQL 同一 Schema 中索引名必须避免冲突，改用 idx_agent_create_by 等表名前缀，检查标识符长度和截断冲突。

#### 5.5.6 软删除与唯一性

首阶段保留 (username, deleted)、(role_code, deleted)、(idempotency_key, deleted)、(user_id, workflow_id, idempotency_key, deleted) 等组合唯一约束。部分唯一索引 WHERE deleted = 0 会改变 GORM 冲突目标、ON CONFLICT 推断、删除历史及同毫秒边界，后续独立优化。Webhook (endpoint_id, event_id)、Workflow Event (run_id, sequence)、每日用量 (user_id, stat_date, model_name) 保留原约束。

#### 5.5.7 事务内幂等写入

`internal/repository/async_operation.go:71-79` 遇唯一冲突后在原事务查询已有操作，`workflow_reliable_run.go` 会传入事务。PostgreSQL 约束错误后事务需回滚或恢复 Savepoint。改用指定 (idempotency_key, deleted) 的 INSERT ... ON CONFLICT DO NOTHING，依据 RowsAffected 确认插入，否则读取已有记录并比较 Aggregate、OperationType、Payload。相同幂等键对应不同载荷仍须拒绝。[PostgreSQL INSERT](https://www.postgresql.org/docs/current/sql-insert.html)

#### 5.5.8 错误码与重试

`internal/repository/async_operation.go` 和 `internal/service/async_operation_consumer.go` 存在 MySQL 1062、1205、1213、2006、2013 及 SQLite 特定错误分类。按方言隔离。

| SQLSTATE | 处理策略 |
|---|---|
| 23505 | 按具体唯一约束处理 |
| 23503 / 23514 | 外键一致性 / CHECK 校验 |
| 40001 / 40P01 | 序列化失败或死锁，仅有界重试安全的完整数据库事务 |
| 55P03 | 锁不可用，按操作语义处理 |
| 57014 | 保留取消语义 |
| 08 类 | 连接异常，核实提交不确定性 |

禁止自动重放 Workflow 外部副作用、Webhook 请求和 Agent 执行。

#### 5.5.9 隔离级别与并发

MySQL InnoDB 通常默认 REPEATABLE READ，PostgreSQL 默认 [READ COMMITTED](https://www.postgresql.org/docs/current/transaction-iso.html)。保留后者，关键状态机使用显式行锁和条件更新。验证 KB desired_version、文档发布与删除、Workflow generation、任务抢占、审批、会话回退、Evaluation 终态和用户认证版本。统一锁顺序，检查不存在记录的并发创建，消除 Gap Lock 依赖，同日用量删除再插入须互斥。外部调用期间避免持有事务。SKIP LOCKED 仅在顺序及公平性验证后采用。

#### 5.5.10 时间、聚合与分页

检查 repository 和 service 的 observability.go 时间分桶、usage.go Raw SQL 与每日重算、memory.go 分页、private_resources.go 及 chat.go 数字状态。历史 loc=Local 先确认时区。新库用 UTC 时间点，按业务时区分桶，采用左闭右开区间。分页增加 ID 次级排序，核对 NULLS FIRST/LAST、SUM 和 COUNT 类型与 NULL 行为，未知 token、usage 和 cost 保持未知。

#### 5.5.11 Migration

冻结 MySQL 000001 至 000016_conversation_reply_link，保留原 init.sql。建立独立 PostgreSQL 基线、版本表、初始化快照与迁移账号，等价于 000016 完成后的业务结构。禁止启动时自动迁移，历史回填、去重和专用 DDL 不机械重放。

### 5.6 两种业务数据迁移方案

**明确可新建空库时**，备份 MySQL 和卷，新建 PostgreSQL 卷、角色及两个 Database，应用独立基线，导入种子，验证 48 表对应能力与权限。切换隔离 Gateway DSN 并回归，保留旧卷。

**默认完整保留生产数据**，采用受控停写迁移。未有零停机要求及规模证据前不引入 CDC 或全量双写。

```mermaid
flowchart LR
    A[MySQL 一致性快照] --> B[独立 PostgreSQL]
    B --> C[类型与数据转换]
    C --> D[行数及业务校验]
    D --> E[停写及排空任务]
    E --> F[同步最后增量]
    F --> G[重置 Sequence]
    G --> H[最终一致性校验]
    H --> I[切换 Gateway]
    I --> J[观察与恢复窗口]
```

| 数据 | 必须验证 |
|---|---|
| 用户、角色与模型 | ID、唯一性、密码哈希、auth_epoch、角色关联、模型状态及密文可读性 |
| Chat / RAG | 会话归属、消息顺序、reply link、摘要 |
| KB / Memory | active_version、desired_version、Chunk Metadata、用户归属、scope、status、索引任务 |
| Agent / Team | 成员、运行记录、步骤、终态 |
| Workflow | Run、Step、Event、Checkpoint、Approval、Generation |
| Webhook | 幂等事件 ID、Secret、发送状态 |
| Evaluation | 快照、运行状态、分数、usage |
| Observability | NULL usage、成本精度、日志日期 |
| 文件 | MinIO Object Key 及归属 |
| Async Operation | Payload、Fence、Lease、重试次数及终态 |

导入历史 ID 后逐表校正 Identity Sequence，处理空表，核查孤儿记录。新库未承接写入时可继续 MySQL 或停写回切 DSN。新库已写入时必须停写、核对增量、反向同步或前向修复。外部副作用按幂等记录与执行状态恢复，不直接重放。

### 5.7 ChromaDB → pgvector 实际审计

| 场景 | 实际代码位置 | 职责 |
|---|---|---|
| Chroma Client | ai-service/app/vectorstore/chroma_client.py | HTTP、Collection、搜索与删除 |
| Embedding | ai-service/app/embedding/service.py、router.py | 切片、批量 upsert、删除 |
| RAG | ai-service/app/rag/graph.py | 向量、关键词、Graph、RRF |
| Memory | ai-service/app/memory/retriever.py | 向量写入与检索 |
| Agent / Team | ai-service/app/agent/service.py | 注入 Memory Context、成员执行 |
| Workflow | ai-service/app/workflow/engine.py | RAG、Agent、Memory 节点 |
| Evaluation | ai-service/app/evaluation/runner.py | 授权检索快照 |
| Gateway | ai-workspace-backend/internal/service/workflow_resources.go、eval_snapshot.go、memory.go | active_versions、快照和二次过滤 |

KB Collection 按 prefix 和 KB ID 组织，Memory 使用 memory_center。两者均使用 cosine。KB Chunk ID 为 `{document_id}:{content_version}:{chunk_index}`，metadata 包含文档、版本、操作 ID 和 fencing token。KB 返回 round(1 - cosine_distance, 4)，Memory 返回 max(0, 1 - cosine_distance)。Hybrid RAG 使用 RRF。active_versions 来自 Gateway，只有真正缺少版本的记录才兼容 v1。构建不删除旧版本，由 Gateway fenced GC 清理。

### 5.8 pgvector 数据模型建议

以下是逻辑模型，未执行 DDL。

| 表 | 核心字段 | 约束与职责 |
|---|---|---|
| Embedding Space | space_id、provider、model、model_revision、dimensions、distance_metric、normalization、preprocessing_version、created_at | 登记向量空间 |
| KB Chunk | space_id、kb_id、document_id、content_version、chunk_index、chunk_id、operation_id、fencing_token、content、embedding、metadata、created_at、updated_at | 唯一 (space_id, kb_id, document_id, content_version, chunk_index) |
| Memory | space_id、memory_id、user_id、scope_type、scope_id、memory_type、status、title、content、embedding、metadata、updated_at | 唯一 (space_id, memory_id) |

维度相同不代表同一空间。默认 text-embedding-3-small 不足以证明历史模型和实际维度。向量按空间限定维度，metadata 用 JSONB，版本为正整数。保留原 chunk_id 和完整 content，quote 仅作引用。

Memory 查询在库内过滤用户、状态、scope 和 type，由 Go 二次校验。当前内部删除仅有 memory_id，建议扩展可信 user_id 和版本或操作序号，防迟到删除与写覆盖。KB 构建无显式 user_id，初期沿用已授权全局 KB ID。进一步引入 RLS 时由 Gateway 传递可信归属上下文。Runtime 禁止查询业务库，外部 REST/SSE 不变。

### 5.9 向量检索算法

继续 cosine，使用 `ORDER BY embedding <=> $1 LIMIT $2`，原始距离参与索引排序，返回后按原规则计算 similarity。L2 使用 <->，距离越小越近。负内积 <#> 越小对应内积越大，仅用于匹配的模型。

| 维度 | Exact | HNSW | IVFFlat |
|---|---|---|---|
| 召回 | 精确 | 近似 | 近似 |
| 建索引成本 | 无 | 高 | 较低 |
| 内存 | 低 | 较高 | 较低 |
| 写入维护 | 简单 | 较高 | 中 |
| 训练 | 无 | 无 | 需要已有样本 |
| 适用 | 小范围过滤、正确性基线 | 大型 KB | 资源受限且分布稳定 |
| 调优 | 低 | 中 | 中高 |

Memory 先测 Exact，KB 先测 HNSW，按数据量与选择性决定。缺少硬件、规模和负载信息时不承诺 QPS 或延迟。[pgvector 1.0](https://github.com/pgvector/pgvector) 默认启用 HNSW iterative scans，调整 IVFFlat 默认 probes，改进异步 I/O 及 VACUUM。不可直接套用 0.8.x 参数。

### 5.10 向量维度超限

[pgvector 官方类型和索引限制](https://github.com/pgvector/pgvector) 中 vector 存储最高 16,000 维，vector ANN 2,000 维，halfvec ANN 4,000 维，bit ANN 64,000 维。3072 维场景下，小规模可用全精度 Exact，大规模优先评估原向量 + halfvec 表达式索引 + 全精度重排。模型原生降维需新空间和可能的重嵌入。二值量化调优复杂，暂缓。禁止直接截断旧向量。

### 5.11 多租户过滤与 ANN 召回

Gateway 提供 document_id 到 active_version 的映射。按参数化关系传入，联合匹配文档与版本。

```mermaid
flowchart LR
    A[Gateway active_versions] --> B[参数化版本集合]
    B --> C[KB 与 Space 过滤]
    C --> D[Exact 或 ANN 检索]
    D --> E[核对实际记录版本]
    E --> F[候选不足时扩大或精确检索]
    F --> G[RRF / Rerank]
```

禁止先全库 Top-10 再仅靠应用过滤。强约束字段用普通列和 B-tree。高选择性过滤优先 Exact。HNSW 使用有资源上限的 iterative scan，必要时扩大候选，再回退有界精确检索。大规模再考虑 Space 或 Hash 分区，不为每个小用户建表。丢弃全部权限或版本不匹配结果。只有原始版本确实缺失才登记来源并映射 v1。

### 5.12 索引、批量写入与维护

| 用途 | 索引 |
|---|---|
| KB active document | (space_id, kb_id, document_id, content_version) |
| KB GC | (kb_id, document_id, content_version) |
| Memory | (space_id, user_id, status, scope_type, scope_id) |
| Memory ID | (space_id, memory_id) |
| 向量排序 | 按空间建立 HNSW cosine |
| JSONB | 按真实查询选择 GIN，避免全量建立 |

小批量参数化写入，大规模 COPY 至 staging 再按唯一键合并。同版本幂等，过期 fencing token 不覆盖新数据。完整性校验通过后由 Gateway 发布，旧版本由现有 GC 清理。跟踪表及索引大小、Dead Tuples、Autovacuum、构建时间、膨胀、WAL、查询计划、过滤后命中数、连接等待及 CPU/内存/I/O。高更新时评估 REINDEX CONCURRENTLY 后 VACUUM，维护窗口由压测确定。

### 5.13 ChromaDB 原向量迁移

**优先复用原向量。** Compose 使用 chromadb/chroma:latest 和 chroma-data:/chroma/chroma，[当前官方运行指南](https://cookbook.chromadb.dev/running/running-chroma/) 使用 /data。真实目录待验证，数据可能位于容器可写层或其他卷。重建前核实版本、digest、挂载及 persist path，盘点集合、导出并独立恢复。禁止直接修改挂载并重建。

```mermaid
flowchart TD
    A[Chroma Collection 盘点] --> B[导出 IDs Documents Metadata Embeddings]
    B --> C[校验维度 数值 空向量]
    C --> D{向量空间是否可证明一致}
    D -->|是| E[复用现有向量]
    D -->|否| F[隔离并确认模型来源]
    F --> G[仅必要记录重新 Embedding]
    E --> H[PostgreSQL Staging]
    G --> H
    H --> I[幂等合并]
    I --> J[Exact Search 对比]
    J --> K[HNSW 对比]
    K --> L[Shadow Read]
    L --> M[分批切换]
```

模型、修订、维度、预处理和空间一致即可复用，仅 metadata 或索引算法改变通常无需重算。只有维度一致或 Provider 来源不明时先隔离登记。正文改变重新生成，模型改变使用新空间，损坏或非有限值隔离修复。

费用约等于需重算的输入 Token 总数除以计费单位再乘模型单价。float32 原始字节约为向量数 × 维度 × 4，一百万条 1536 维约 6.14 GB，不含 tuple、metadata、索引、WAL 和备份，实际空间待测。

### 5.14 备份与恢复

| 对象 | 策略 |
|---|---|
| PostgreSQL 集群 | 基础备份 + WAL 持续归档 |
| workspace_core | 独立逻辑备份 |
| workspace_vector | 独立逻辑备份或可恢复向量导出 |
| Roles | 独立备份全局对象 |
| MinIO | 对象级备份、版本和完整性 |
| MeiliSearch | 对应版本 dump / snapshot |
| Neo4j | 按启用状态备份 |
| ChromaDB | 原始备份 + API 导出 |
| 应用 | 镜像 digest、配置和 Migration 版本 |

方案 B 的 PITR 覆盖整个集群。单库恢复先还原到独立临时实例，再逻辑恢复目标库及业务校验。[PostgreSQL Continuous Archiving](https://www.postgresql.org/docs/current/continuous-archiving.html) 生产实施前确定 RPO、RTO、停写窗口，仓库暂无业务承诺值。

## 6. 技术方案对比

### 6.1 pgvector Repository

| 维度 | langchain-postgres | psycopg + pgvector | SQLAlchemy + pgvector |
|---|---|---|---|
| 上手成本 | 低 | 中 | 中 |
| 自定义 SQL | 受封装约束 | 最灵活 | 灵活 |
| active_versions 联合过滤 | 需要扩展 | 直接支持 | 可实现 |
| fencing | 需要自定义 | 直接实现 | 可实现 |
| 批量 COPY | 需绕开部分封装 | 原生支持 | 需底层连接 |
| Metadata 定制 | 中 | 高 | 高 |
| 多模型向量空间 | 需额外设计 | 完全可控 | 完全可控 |
| 额外依赖 | 较多 | 少 | 较多 |
| 测试与调优可控性 | 中 | 高 | 高 |

[langchain-postgres 0.0.19 依赖元数据](https://pypi.org/pypi/langchain-postgres/0.0.19/json) 声明 asyncpg >=0.30.0、langchain-core >=1.2.11,<2、numpy >=1.21,<3、pgvector >=0.2.5,<0.4、psycopg-pool >=3.2.1,<4、psycopg[binary] >=3,<4 和 sqlalchemy[asyncio] >=2,<3。其中 pgvector 上限与 Python SDK 0.5.1 冲突，且额外引入 asyncpg 和 SQLAlchemy。

**推荐 psycopg 3.3.10、psycopg-pool 3.3.4 和 pgvector 0.5.1**，采用异步 Repository，分别提供 Chroma 和 PostgreSQL 实现，支持影子查询及回滚。连接池的每个新连接按 [pgvector Python 文档](https://github.com/pgvector/pgvector-python) 注册 vector 类型。内部职责包括：

```text
upsert_chunks
query_active_versions
delete_document
delete_document_version
delete_knowledge_base
upsert_memory
search_memory
delete_memory
```

### 6.2 Go 数据库客户端

| 方案 | 优点 | 缺点 | 建议 |
|---|---|---|---|
| GORM + PostgreSQL Driver + pgx | 保留 Repository 和 Model | 需要验证 ORM 方言 | 推荐 |
| 全部改为原生 pgx | SQL 控制精细 | 重写规模大 | 暂不采用 |
| sqlc + pgx | 编译期 SQL 类型安全 | 引入新生成流程 | 后续局部评估 |

Gateway 经 GORM、database/sql、pgx/v5 访问 workspace_core。避免额外维护全局 pgxpool，验证默认 Prepared Statement Cache。[GORM 连接说明](https://gorm.io/docs/connecting_to_the_database.html)

Migration 使用 golang-migrate 的 [database/pgx/v5](https://pkg.go.dev/github.com/golang-migrate/migrate/v4/database/pgx/v5) 驱动及 `pgx5://` URL，避免额外引入 lib/pq。

### 6.3 LangGraph PostgreSQL Checkpointer

**暂不引入。** 现有可靠 Workflow 由 Gateway 管理 Async Operation、Idempotency Key、Generation、Fence Token、Checkpoint、Approval、Run Event、副作用不确定性、恢复时重新授权及原子持久化。增加 LangGraph Thread 持久化会形成两套检查点和事实源，导致恢复语义分歧、外部副作用重复执行及删除和数据生命周期管理成本。

未来出现独立的 Runtime Agent Thread 需求时，再评估独立存储和明确生命周期的 Checkpointer，保持 Gateway 对 Workflow 的控制权。

### 6.4 MeiliSearch 与 PostgreSQL 全文检索

| 能力 | PostgreSQL FTS | pg_trgm | MeiliSearch |
|---|---|---|---|
| 普通全文检索 | 强 | 有限 | 强 |
| 中文分词 | 需要额外策略 | 无完整分词能力 | 专门支持 |
| 容错搜索 | 需额外实现 | 字符相似度 | 内建 |
| 前缀搜索 | 可以实现 | 部分支持 | 成熟 |
| 相关性排序 | ts_rank 等 | similarity | 内建排序规则 |
| 自定义过滤 | 强 | 强 | 成熟 |
| GIN 索引 | 支持 | 支持 | 独立索引 |
| 与业务事务一致 | 同库时较好 | 同库时较好 | 异步索引 |
| Hybrid RAG | 需要新增 | 需要新增 | 已实现 |
| 运维成本 | 复用数据库 | 复用数据库 | 独立服务 |

[pg_trgm](https://www.postgresql.org/docs/current/pgtrgm.html) 提供三字符相似度检索，适用于部分模糊查询，无法直接覆盖中文分词、同义词和完整搜索排序。[MeiliSearch 中文支持](https://www.meilisearch.com/blog/meilisearch-1-15) 包含中文分词改进及语言属性配置。

当前 `ai-service/app/rag/graph.py` 并行召回向量与关键词，经 RRF 融合（默认 hybrid_rrf_k 为 60），再合并可选 Graph / Web Search，按需 Rerank 后返回 Sources。`ai-service/app/vectorstore/meili_client.py` 已实现可过滤和可搜索属性、Task 等待、Ranking Score、独立主键编码与 Active Version 过滤。

**继续保留 MeiliSearch。** 评估中文 localized attributes、升级后重建索引、避免每次检索重复提交 settings 以及写入失败补偿。在中文、拼写错误、中英文混合及 Hybrid RAG 真实语料上达到既定门槛后才考虑移除。

### 6.5 Redis、MinIO 与 Neo4j

- **Redis 保留。** 继续承担 Gateway 用户分钟限流、每日额度、模型限流等短周期高频业务，保留既有故障策略。
- **保留 S3-compatible 对象存储。** [MinIO 官方仓库](https://github.com/minio/minio) 已于 2026-04-25 归档。核实实际服务端 digest 和安全更新来源，使用应用独立账号及 Bucket 最小权限，验证备份恢复。未来独立评估受维护的 S3 服务，本轮数据库迁移不同时替换对象存储。
- **Neo4j 保持可选。** graph_store_enabled 和 graph_retrieval_enabled 默认关闭。实体关系遍历按需启用，失败降级，继续执行 active_versions 过滤及删除清理，业务事实源仍由 Gateway 管理。

## 7. 文件级修改计划

仅列现有文件。新增 PostgreSQL Migration 和 Repository 属于后续成果，本轮未实施。表中阶段对应第 8 章。

### 7.1 前端

路径相对于 `ai-workspace-web/`。

| 文件路径 | 当前实现 | 计划调整 | 修改原因 | 风险 | 阶段 |
|---|---|---|---|---|---|
| `package.json` | pnpm 11、Vite 6、TS 5 | 分批更新 | 统一工程体系 | 中 | P0～P3 |
| `pnpm-lock.yaml` | lockfile 9 | 定向解析 | 可复现安装 | 中 | P0～P3 |
| `pnpm-workspace.yaml` | allowBuilds | 核查原生脚本 | 安装安全 | 中 | P1 |
| `vite.config.ts` | Rollup manualChunks | Rolldown 配置 | Vite 8 | 高 | P3 |
| `tsconfig.json` | baseUrl、隐式 types | paths、显式 types | TS 6 | 中 | P3 |
| `tsconfig.node.json` | 配置文件项目 | 独立检查 Node 类型 | TS 6 | 低 | P3 |
| `biome.json` | Biome 1.9.4 | v2 规则及配置 | 工程规范 | 中 | P3 |
| `vitest.config.ts` | jsdom | 验证新版 Vite | 测试稳定性 | 中 | P3 |
| `src/pages/LoginPage.tsx`、`src/pages/ProfilePage.tsx` | Zod 3 | Zod 4 | 表单校验 | 低 | P3 |
| `src/locales/__tests__/user-visible-language.spec.ts` | TypeScript AST | 保留 TS6，后续适配 TS7 | Compiler API | 中 | P3 / 后续 |
| `src/utils/markdown.ts` | Markdown 解析 | 依赖安全回归 | 内容安全 | 高 | P0 |
| `nginx.conf` | HTTP/SSE Proxy | 验证新版 Nginx | SSE 与非 root | 中 | P2 |

### 7.2 Gateway

路径相对于 `ai-workspace-backend/`。

| 文件路径 | 当前实现 | 计划调整 | 修改原因 | 风险 | 阶段 |
|---|---|---|---|---|---|
| `go.mod`、`go.sum` | Go 1.25、历史校验和 | 统一工具链与依赖 | 安全及复现 | 中 | P0～P5 |
| `Dockerfile` | Go 1.26、Alpine 3.20 | 固定版本、非 root | 安全 | 中 | P1～P2 |
| `config.yaml`、`config.docker.yaml` | MySQL DSN | 双方言过渡配置 | 数据库迁移 | 高 | P5 |
| `internal/config/config.go` | NormalizeMySQLDSN | 按驱动解析 | 避免 DSN 污染 | 高 | P5 |
| `pkg/database/mysql.go` | MySQL 初始化 | 抽离连接初始化 | 更换 Driver | 高 | P5 |
| `internal/migration/migration.go`、`internal/migration/migration_test.go` | mysql:// | pgx5 与测试 | 独立迁移 | 高 | P5 |
| `internal/repository/async_operation.go` | 冲突后再查 | 安全幂等写入 | 防止事务失败 | 极高 | P5 |
| `internal/service/async_operation_consumer.go` | MySQL 错误 | SQLSTATE 分类 | 重试一致性 | 极高 | P5 |
| `internal/repository/workflow_reliable_run.go` | 行锁 | 并发回归 | Workflow 幂等 | 极高 | P5 |
| `internal/repository/kb.go` | 版本与任务事务 | 版本回归 | KB fencing | 极高 | P5 |
| `internal/repository/conversation.go` | 行锁和历史回退 | 并发验证 | 消息持久化 | 高 | P5 |
| `internal/repository/usage.go` | Raw SQL、日统计 | 聚合与重算互斥 | 成本统计 | 高 | P5 |
| `internal/repository/observability.go` | 时间分桶 | 时区和方言处理 | 监控准确性 | 中 | P5 |
| `internal/repository/private_resources.go` | LIKE、数字状态 | 兼容查询 | 权限和搜索 | 高 | P5 |
| `internal/repository/memory.go` | 分页 | 稳定排序和过滤 | Memory | 中 | P5 |
| `internal/service/monitor.go` | 硬编码 MySQL | 适配健康探测 | 运维准确性 | 中 | P5 |
| `internal/service/memory.go` | 二次过滤 | 保护删除和版本语义 | 用户隔离 | 高 | P6 |
| `internal/service/workflow_resources.go`、`internal/service/eval_snapshot.go` | active_versions | 验证检索快照 | Workflow 和评测一致性 | 高 | P6 |
| `migrations/README.md` | MySQL 说明 | 双迁移体系 | 可维护性 | 中 | P5 |

### 7.3 AI Runtime

路径相对于 `ai-service/`。

| 文件路径 | 当前实现 | 计划调整 | 修改原因 | 风险 | 阶段 |
|---|---|---|---|---|---|
| `pyproject.toml`、`uv.lock` | Python >=3.13 | 收窄边界、分组重解析 | ABI 与依赖稳定 | 高 | P0～P6 |
| `.python-version` | 3.13 | 3.14.11 | 运行时统一 | 中 | P4 |
| `Dockerfile` | uv Python 3.13 | Debian Slim、固定 uv | 复现构建 | 中 | P2～P4 |
| `.env.example`、`app/config/settings.py` | Chroma | 后端、池与空间配置 | 迁移 | 高 | P6 |
| `app/health.py` | Chroma 配置检查 | 按后端检查 | 可用性 | 中 | P6 |
| `main.py` | FastAPI 装配 | 异步池生命周期 | 连接回收 | 中 | P6 |
| `app/vectorstore/chroma_client.py` | Chroma 查询删除 | 保留兼容实现 | 回滚导出 | 高 | P6 |
| `app/vectorstore/meili_client.py` | 关键词索引 | 保留过滤及对齐语义 | Hybrid RAG | 高 | P6 |
| `app/embedding/service.py` | 直接 upsert | Repository 和 Loader 修复 | 文档索引 | 极高 | P0 / P6 |
| `app/embedding/router.py` | Chroma 删除 | 按后端清理 | 一致性 | 高 | P6 |
| `app/models/embedding.py` | 构建参数 | 按需补充空间信息 | 隔离 | 高 | P6 |
| `app/rag/graph.py` | Chroma 查询 | 注入 Repository | RAG | 极高 | P6 |
| `app/memory/retriever.py` | Collection | 异步 pgvector | 多租户 | 极高 | P6 |
| `app/models/memory.py` | 删除仅 memory_id | 增强内部删除约束 | 租户与竞态 | 高 | P6 |
| `app/agent/service.py` | MCP、Team | 适配 MCP | 安全与执行 | 高 | P4 |
| `app/utils/sse.py` | keepalive shield | 取消与任务清理 | 资源回收 | 高 | P0 / P4 |
| `app/utils/web_search.py` | AsyncDDGS | 修正搜索适配 | 功能可靠性 | 中 | P0 |
| `app/utils/public_http.py` | 安全 Transport | 回归 httpx/MCP | 出站安全 | 极高 | P4 |
| `app/tracing.py` | OTel | 保持组合兼容 | 可观测性 | 中 | P4 |
| `tests/test_chroma_client.py`、`tests/test_hybrid_search.py` | 旧后端单测 | 跨后端对照 | 版本与召回质量 | 高 | P6 |
| `tests/test_memory.py` | Memory 测试 | 真实向量库用例 | 越权及竞态 | 极高 | P6 |

### 7.4 基础设施、契约与文档

| 文件路径 | 计划调整 | 风险 | 阶段 |
|---|---|---|---|
| `docker-compose.app.yml` | 固定应用基础镜像、凭据、后端切换 | 极高 | P2～P7 |
| `docker-compose.infra.yml` | 固定镜像、PostgreSQL 新卷和权限 | 极高 | P0～P7 |
| `.env.example` | 角色、数据库和 secrets 示例 | 高 | P5～P6 |
| `ai-runtime-proxy/Dockerfile`、`ai-runtime-proxy/nginx.conf` | Nginx Stable、验证 TLS、SSE 和非 root | 高 | P2 |
| `.github/workflows/ci.yml` | 固定运行时、lint、真实数据库测试 | 高 | P1～P6 |
| `database/sql/init.sql` | 保留 MySQL 基线及兼容说明 | 高 | P5 |
| `scripts/docker-security-acceptance.py` | MySQL CLI 适配 PostgreSQL | 高 | P5 |
| `scripts/check-openapi-contract.mjs`、`openapi/ai-workspace.v1.yaml` | 验证外部契约不变 | 高 | 全程 |
| `README.md`、`docs/architecture.md` | 版本、启动方式及目标架构 | 中 | 各阶段 |
| `docs/operations/deployment.md`、`docs/operations/ai-runtime-mtls.md` | 部署、备份、回滚及代理操作 | 高 | 各阶段 |
| `AGENTS.md`、`CLAUDE.md` | 同步架构约束与验证命令，服务目录同名文档成对逐字一致 | 中 | 各阶段 |

## 8. 分阶段实施路线图

```mermaid
flowchart TD
    P0[P0 安全修复与数据保护] --> P1[P1 运行时与 CI 标准化]
    P1 --> P2[P2 容器基础镜像]
    P1 --> P3[P3 前端工程体系]
    P1 --> P4[P4 Python AI Runtime]
    P2 --> P5[P5 PostgreSQL 业务兼容层]
    P4 --> P6[P6 pgvector 与向量迁移]
    P5 --> P6
    P6 --> P7[P7 业务数据库切换]
    P7 --> P8[P8 观察与旧系统退役]
    P3 --> P8
```

P5 先准备 PostgreSQL、角色和 Gateway 兼容层。P6 切换向量检索时仍由 MySQL 承担事实源，分离检索与核心业务事务风险。

| 阶段及前置条件 | 目标、任务及影响范围 | 验收 | 回滚 | 独立提交 |
|---|---|---|---|---|
| P0，确认工作区、部署基线、Docker 可用并备份 | 查 Chroma 路径并导出向量，核实 MinIO 维护情况，固定镜像，修复安全问题，补 DOCX、搜索、SSE 断连测试，建立 API、RAG、Workflow 和性能基线 | 独立恢复成功，补丁通过，历史失败可追溯 | 原镜像、锁文件和配置，保留原卷 | 按安全、缺陷、备份拆分 |
| P1，P0 完成 | Go 1.27.5、Node 26.15.1、pnpm 分步至 12.30.1、uv 0.14.0，暂留 Python 原版本，补 CI lint、锁及 Node 检查，审核 Actions | 冻结安装、Go vet/test/build、Web 检查及 Python 原环境测试通过 | 恢复工具链和 CI 配置 | 按工具链拆分 |
| P2，P1 完成 | Gateway Alpine 3.24.4、两个 Nginx 1.30.9，固定 digest，增加缓存、非 root、收紧端口和凭据，维持共享网络 | 双架构构建、nginx -t、合法 mTLS ready、无证拒绝、live 隔离、SSE 取消、MinIO 与 HTTPS | 恢复应用镜像 digest，保留业务数据 | 按服务拆分 |
| P3，P1 完成 | Vite 8 + React Plugin → TS6 → Biome 2 → Resolvers + Zod 4 → 依赖精简，评估分包并保持严格类型 | Build、Lint、类型、Vitest、OpenAPI、真实浏览器主要流程及资源预算 | 逐批回退配置、依赖和静态制品 | 按工具拆分 |
| P4，P1 完成 | 清理无效依赖，补 PyYAML 等 wheel，隔离生成 3.14 候选锁，再迁 FastAPI、Uvicorn、LangChain、Graph、MCP 1.30 + adapters 0.3.2 | 双架构冻结安装，无未记录编译，文件解析、路由、AI 功能、工具、usage、取消、mTLS、追踪及出站安全通过 | 恢复 3.13 镜像及锁，联动共享网络 Proxy | 按 ABI、框架、AI、MCP 拆分 |
| P5，P2 完成 | 保持 MySQL 生产路径，独立升级 GORM，引入 pgx、独立迁移、驱动及错误分类，修正事务、时间、索引和 JSON，增加 Testcontainers | 空库基线等价 000016，双方言 Repository、审批、Workflow、KB 并发测试通过 | 保持 MySQL DSN，停用候选路径 | 按驱动、迁移、Repository、测试拆分 |
| P6，P4 与 P5 完成 | 建 workspace_vector、角色、池和 Space，迁 KB 与 Memory，复用向量，同步差异，影子读、Exact 与 HNSW 对照，按 KB 灰度 | 向量核对完整或有隔离清单，越权、旧版本、禁用记忆命中为零，中文 Hybrid 达标，恢复演练通过 | 同步增删改后恢复 Chroma 主读 | 按实现、工具、影子读、切换拆分 |
| P7，P6 观察稳定，集成及恢复演练通过，明确停写窗口、RPO/RTO | 一致快照、历史导入、停写排空，处理未完成任务和不确定副作用，最终增量、Sequence、切换 Gateway | 无未解释差异，读写、权限、历史引用、用量成本准确，Workflow 不重复 | 无新写直接回切，有新写反向同步或前向修复 | 应用代码独立，生产切换单独受控 |
| P8，P3 与 P7 完成 | 观察延迟、膨胀、连接池及检索质量，验证恢复周期，清理冗余依赖和过渡实现，完善文档 | 观察期结束、差异清零、备份恢复成功、无需旧后端回切 | 退役前保留兼容镜像及旧数据 | 清理与数据退役分开 |

P6 每一时刻只指定一个主后端。影子写失败须记录并支持补偿，切换后再由新后端承担主读写。旧数据退役需要明确授权，本次审计不授权删除原始卷。

## 9. 测试与验收方案

以下均为下一阶段实施要求，本轮未执行目标版本验收。

### 9.1 自动化和浏览器

在 `ai-workspace-web/` 执行：

```bash
pnpm install --frozen-lockfile
pnpm run openapi:check
pnpm run typecheck
pnpm exec tsc -p tsconfig.node.json --noEmit
pnpm run lint
pnpm test
pnpm run build
pnpm run test:e2e
```

按最终 TypeScript Project References 确认是否需要独立 no-emit 配置。校验 Rolldown、CSS、动态导入、类型、Biome、OpenAPI 路径字段及枚举。真实浏览器覆盖登录、强制改密、退出、跨标签凭据变化、切换会话和停止、Markdown、代码、Mermaid、RAG 引用、Workflow 拖拽缩放、Agent、Team、移动导航、亮暗主题、键盘焦点。

在 `ai-workspace-backend/` 执行：

```bash
gofmt -l .
go mod verify
go vet ./...
go test ./...
go build ./...
govulncheck ./...
```

支持 race detector 的隔离环境补充 `go test -race ./...`，与生产 CGO_ENABLED=0 双架构构建分开验证。

在 AI Runtime 隔离候选环境执行：

```bash
uv lock --check
uv sync --frozen
uv run --no-sync python -m unittest discover -s tests
uv run --no-sync python -c "import main; print(len(main.app.routes))"
```

对比 Python 3.13/3.14、Linux amd64/arm64，无缓存安装及 wheel-only 例外记录。验证真实 PDF、DOC、DOCX、XLS、XLSX、图片和 OCR，MCP SSE、stdio、安全 HTTP Client、缺失 usage 和多轮工具累计。

### 9.2 真实 PostgreSQL 集成测试

保留 SQLite 快速验证 CRUD 和业务编排。引入 [Testcontainers Go PostgreSQL](https://golang.testcontainers.org/modules/postgres/) 与真实 pgvector 镜像，覆盖 SQLite 无法充分验证的事务失败状态、FOR UPDATE、SKIP LOCKED、JSONB、SQLSTATE、TIMESTAMPTZ、部分唯一索引、向量、Role 隔离及 Migration。测试空库、历史导入和失败恢复。

并发回归覆盖相同幂等请求、同键异载荷、双 Worker 抢占、Lease 超时旧 Worker 返回、并发审批、Workflow 恢复和手动操作竞争、KB 重建与删除、旧版本迟到、会话重新生成与新消息交错、Memory 禁用与索引竞态。

### 9.3 SSE、API 与安全

保持 Browser → Web Nginx → Go Gateway → mTLS Nginx Proxy → Python Runtime 全链路。

| 场景 | 必须满足 |
|---|---|
| RAG 与回复 | sources 先于 token，持久化后发送 message_ids，部分回复保存后错误前发送 ID |
| 停止与切换 | 手动停止保留有效内容，切换时旧回调失效 |
| 认证 | 仅流接受前可刷新重试，旧 401 不退出新用户 |
| 重新生成 | 按真实关联回退，失败不破坏原分支 |
| usage、长工具调用 | 缺失为 null，keepalive 正常，取消释放资源 |
| Workflow、Agent、Team、Evaluation | 事件顺序与重放、预算、失败终态、原子持久化、目标和 Judge 分别计量 |
| mTLS 与追踪 | 证书合法成功，非法拒绝，禁止跳过验证，X-Request-ID、traceparent 不丢失 |
| RBAC 与容器 | 跨用户、管理员及已删资源无越权，Compose 实际容器健康，出站请求、密钥和依赖公告无未处理严重风险 |

### 9.4 RAG 与 pgvector 质量

固定脱敏查询和真实语料，覆盖中文、中英混合、文件名、拼写错误、OCR、Sheet、相似主题、多版本、删除残留、跨用户同题、小型 Memory 和大型 KB。分别测量 Vector、Keyword、Hybrid 和 Rerank。以下为建议目标，非实测结果。

| 指标 | 建议门槛 |
|---|---|
| 跨用户、删除资源、旧版本、禁用 Memory 命中 | 各为 0 |
| 有效向量缺失 | 无未解释差异 |
| Exact 排序 | 除等距和浮点误差外与参考计算一致 |
| ANN Recall@10 | 相对 Exact ≥ 0.98 |
| Hybrid NDCG@10 | 相对基线下降不超过 1% |
| 引用字段完整性 | 100% |
| 检索 P95 | 不高于旧基线 110% |
| 错误率 | 不高于原基线 |
| Embedding | 无无理由重复计费 |

### 9.5 性能回归

使用相同数据、负载和资源配额，保留 Runtime Compose 当前 2 CPU 条件。比较前端首屏 JS/CSS、gzip、chunk、加载时间和内存，构建冷热缓存、安装耗时及镜像大小，Gateway P50/P95/P99、错误率、GC 和连接池，Python 启动、内存和事件循环延迟，SSE 首 token、帧间隔和取消完成时间，数据库锁、死锁、SQL 延迟、WAL，向量 Recall、P95、索引体积和构建耗时，Embedding 吞吐、重试及费用，Workflow 排队、成功率及恢复时间，以及容器启动和健康检查时间。

## 10. 风险评估

概率为定性判断，缺少线上统计依据。

| 风险 | 发生概率 | 影响程度 | 风险等级 | 缓解措施 | 回滚策略 |
|---|---|---|---|---|---|
| Chroma 路径错误 | 中 | 极高 | 极高 | 检查挂载、导出、恢复演练 | 恢复原容器与备份 |
| MySQL 迁移丢数据 | 中 | 极高 | 极高 | 快照、停写、校验 | 原库与增量恢复 |
| 幂等冲突导致事务失败 | 高 | 极高 | 极高 | ON CONFLICT 与并发测试 | 保留 MySQL 路径 |
| Workflow 重复副作用 | 中 | 极高 | 极高 | Fence、Generation、单次调用 | 暂停消费并核对执行记录 |
| Memory 跨用户召回 | 中 | 极高 | 极高 | 双层过滤、越权测试 | 停用异常路径并回切 |
| 向量空间混用 | 中 | 极高 | 极高 | 登记空间、核实来源 | 恢复独立旧空间 |
| Collation 变化 | 高 | 高 | 高 | 历史冲突审计 | 修正映射再导入 |
| JSONB 改变载荷 | 中 | 高 | 高 | 分类保留 TEXT | 恢复原始字段 |
| Python 3.15 wheel 缺口 | 高 | 高 | 高 | 验证 3.14 | 回退 3.13 |
| MCP 依赖冲突 | 高 | 高 | 高 | 保持 v1 组合 | 恢复旧锁与镜像 |
| LangChain 行为变化 | 中 | 高 | 高 | 工具与 usage 契约回归 | 恢复旧 Runtime |
| Python OTel 引入 Beta | 高 | 中 | 高 | 冻结已有组合 | 保留原追踪组件 |
| ANN 过滤降低召回 | 中高 | 高 | 高 | Exact 基线、迭代扫描 | Exact 或旧后端 |
| OLTP 与 ANN 资源竞争 | 中 | 高 | 高 | 设定连接与维护预算 | 分离向量实例 |
| Nginx mTLS 不兼容 | 中 | 高 | 高 | 双 CA、安全握手 | 原代理镜像 |
| MinIO 维护中断 | 高 | 高 | 高 | 版本固定、评估替代 | 保留对象和 S3 API |
| pnpm 锁漂移 | 中高 | 中 | 中高 | 单独迁移、冻结安装 | 原锁与工具版本 |
| Vite 分包或 CSS 异常 | 中 | 中高 | 中高 | 真实浏览器回归 | 旧 Web 制品 |
| Biome 格式噪声 | 高 | 中 | 中 | 独立提交 | 单独回退格式变更 |
| TS 7 AST 不兼容 | 高 | 中 | 中高 | 迁移测试前使用 TS 6 | 保留 TS 6 |
| 全栈同时升级 | 高 | 高 | 极高 | 分批验收 | 分批回滚 |

## 11. 最终推荐技术栈

激进列列举单项稳定版，Python、MCP 和 TypeScript 等存在已知组合冲突，不可直接组成安装清单。综合方案采用第 3 章推荐列，以下汇总关键差异。

| 技术 | 激进 | 兼容优先 | 综合推荐 |
|---|---|---|---|
| Go | 1.27.5 | 1.26.12 | 1.27.5 |
| Python | 3.15.3 | 3.13.18 | 3.14.11 标准 GIL |
| Node LTS | 26.15.1 | 24.24.0 | 26.15.1 |
| pnpm / uv | 12.30.1 / 0.14.0 | 11.29.1 / 0.14.0 | 12.30.1 / 0.14.0 |
| Vite / React Plugin | 8.4.4 / 6.3.1 | 6.4.6 / 4.7.0 | 8.4.4 / 6.3.1 |
| TS / Biome | 7.1.2 / 2.6.11 | 5.9.3 / 1.9.4 | 6.0.3 / 2.6.11 |
| Zod / Resolvers | 4.6.7 / 7.0.22 | 3.25.76 / 4.1.3 | 4.6.7 / 7.0.22 |
| React / DOM | 19.3.1 | 19.3.1 | 19.3.1 |
| Vitest / Tailwind | 5.1.2 / 4.3.5 | 4.1.12 / 4.3.0 | 4.1.12 / 4.3.5 |
| Table / React Flow | 9.3.1 / 13.1.0 | 8.21.3 / 12.12.1 | 8.21.3 / 12.12.1 |
| Gin / GORM | 1.12.0 / 1.31.2 | 1.12.0 / 1.25.12 过渡 | 1.12.0 / 1.31.2 |
| PostgreSQL / pgvector | 19.0 / 1.0.0 | 18.7 / 1.0.0 Exact | 18.7 / 1.0.0 按压测启用 HNSW |
| MCP | 2.4.0 | 1.30.0 | 1.30.0 + adapters 0.3.2 |
| LangChain / Graph | 1.7.0 / 1.3.5 | 1.3.x 修复线 / 1.2.4 | 1.7.0 / 1.3.5 候选 |
| FastAPI / Uvicorn | 0.168.3 / 0.58.0 | 0.136.3 / 0.49.0 | 0.168.3 / 0.58.0 候选 |
| NumPy | 2.5.5 | 2.3.5 | 暂留 2.3.5 |
| Alpine / Nginx | 3.25.1 / 1.31.11 | 3.24.4 / 1.30.9 | 3.24.4 / 1.30.9 Stable |
| Python OS | Debian Slim | Bookworm Slim | Trixie Slim |

三种方案均保留现有鉴权、流协议、追踪和可靠执行边界。综合方案保留 Router 1.171.0、Query 5.108.7、Zustand 5.1.0、Radix UI 当前兼容版本和 Playwright 1.66.0。Gateway 用 GORM + pgx/v5，Runtime 用 psycopg + pool + pgvector Python。Redis、MeiliSearch、可选 Neo4j 和 MinIO 服务端版本及 digest 待运行环境核实后固定。

## 12. 最终结论

1. **整体方向合理。** 支持周期、安全修补和可维护性是优先理由，沿用现有分层。
2. **避免过度升级。** 暂缓 TS 7、MCP 2、React Flow 13、Table 9，不叠加 SQLAlchemy、asyncpg、LangGraph 持久化或新消息中间件。
3. **调整目标版本。** 选择 Python 3.14.11、TS 6.0.3、PostgreSQL 18.7 和 Alpine 3.24.4，工具链按第 3 章分组验证。
4. **PostgreSQL + pgvector 适合替代当前组合。** 前提是事务兼容、向量空间可证明、召回达标、备份可恢复。
5. **继续使用 MeiliSearch 和可选 Neo4j。** 中文关键词检索及图谱能力独立验收。
6. **目标为单集群双库。** Go 独占业务库，Python 仅访问向量库，各自使用独立角色、连接池和迁移历史。
7. **先保护数据，再分批升级。** 先建立可重复构建和真实数据库测试，后切换向量，再迁移业务写入。
8. **先处理技术债务。** Chroma 实际目录、过期组件、依赖公告、高权限凭据、Word 解析、联网搜索、SSE 清理及幂等事务均需闭环。

## 附录　审计验证记录

- 已执行 Git 状态、HEAD 和 diff 统计，使用 rg 扫描仓库，检查依赖、锁文件、SQL、CI、Compose、契约和架构记录。
- 已查询官方发布记录、npm Registry、Go Module Proxy、PyPI、Docker 镜像清单和部分安全公告。未完成全树漏洞可达性分析。
- `docker compose ls` 与 `docker ps` 因 Docker Engine 不可连接失败。真实运行版本、数据卷内容及备份恢复待验证。
- 未执行依赖重解析、安装、构建、浏览器回归、数据库迁移、向量性能实验或部署。本文中的命令和目标属于后续验收方案。
- 原审计未修改项目。本次仅保存报告，不变更源码、依赖、数据库、部署配置或 Git 提交。
