# Docker 部署与更新

[运维目录](README.md) · [证书准备](ai-runtime-mtls.md) · [迁移](../../ai-workspace-backend/migrations_postgres/README.md)

以下 PowerShell 命令在仓库根目录运行。示例项目名 aiworkspace 仅用于已采用该名称的环境或新建环境；已有部署先执行 docker compose ls，沿用其项目名和配置文件组合，避免误建另一组卷。本文提供操作流程，不代表本轮已执行部署。

## 1. 环境与配置

Runtime 镜像采用多阶段构建（`python:3.14.11-slim-trixie` + `ghcr.io/astral-sh/uv:0.14.0`，digest 固定）：构建阶段使用 `uv sync --frozen`，按 `ai-service/uv.lock` 从阿里云 PyPI 镜像下载依赖（需 HTTPS 访问 `mirrors.aliyun.com/pypi/`）；运行时镜像不携带 `uv`，直接以非 root `app` (uid 10001) 运行 `/app/.venv/bin/python main.py`。Go 后端镜像使用 `golang:1.27.5-alpine3.24` → `alpine:3.24.4`（非 root uid 10001），`proxy.golang.org` 不可达时可传 `--build-arg GOPROXY=https://goproxy.cn,direct`（见 [Go 构建代理](go-build-proxy.md)）。Nginx 代理与 Web 均固定 `nginx:1.30.9-alpine3.24` digest，`ai-runtime-proxy` 以 `nginx` (uid 101) 运行且开启 `server_tokens off`；`web` 因监听 80 端口保持 root master。

```powershell
docker context show
docker compose ls
docker ps --format "table {{.Names}}\t{{.Status}}\t{{.Ports}}"
$deployProject = 'aiworkspace'
```

需要 Docker daemon/Compose v2、可用镜像仓库网络、端口和磁盘。默认发布 Web `3000:80`、Gateway `127.0.0.1:8080:8080`；所有基础设施端口（5432/6379/9000/9011/7700/7474/7687）均收敛至 `127.0.0.1`，见 [infra Compose](../../docker-compose.infra.yml)。这些默认映射不应直接作为公网安全配置。

仅在文件缺失时从 [根示例](../../.env.example) 和 [AI 示例](../../ai-service/.env.example) 创建相应 `.env`。填写实际 JWT/加密密钥、PostgreSQL 18 管理员与四个登录角色密码（`POSTGRES_USER`/`POSTGRES_PASSWORD`、`PG_CORE_MIGRATOR_PASSWORD`、`PG_CORE_APP_PASSWORD`、`PG_VECTOR_MIGRATOR_PASSWORD`、`PG_VECTOR_APP_PASSWORD`）、MinIO、模型和索引设置，准备五项证书文件路径；不覆盖已有文件。AI MinIO 凭据需与根 Compose MinIO 凭据一致。MeiliSearch key、可选 Neo4j 配置也要核对 Compose 的覆盖关系。

Gateway 使用 `config.docker.yaml`，通过 Compose 的 `APP_*` 注入 PostgreSQL `core_app` 最小权限 DSN（指向 `workspace_core?sslmode=disable&search_path=core&TimeZone=UTC`）和安全配置。Runtime 通过 Compose 注入 `PGVECTOR_DSN`（`vector_app` 指向 `workspace_vector`，连接池 min 2 / max 8）。已有 PG18 数据卷必须使用其当前密码；修改环境变量不会轮换存量数据库密码。模型 key 加密密钥改变后，旧密文需要受控迁移，不能随意重新生成。

```powershell
docker compose -p $deployProject -f docker-compose.app.yml -f docker-compose.infra.yml config --quiet
```

使用 quiet 避免将展开的敏感配置输出到日志。证书尚未准备完毕时先按 mTLS 指南完成准备，不使用关闭 TLS 的临时替代。

## 2. 首次基础设施与数据库

```powershell
docker compose -p $deployProject -f docker-compose.infra.yml up -d
```

新 PostgreSQL 18 卷（`postgres-data:/var/lib/postgresql`）由 [01-init-databases-and-roles.sh](../../database/sql/postgres-init/01-init-databases-and-roles.sh) 首次初始化 `workspace_core`/`workspace_vector` 双库、最小权限角色与 `vector 1.0.0` 扩展（仅 `workspace_vector`）。随后使用独立迁移角色执行基线迁移（应用运行角色无 DDL 权限）：

- 在 ai-workspace-backend 目录设置 MIGRATION_DATABASE_DSN 为 `postgres://core_migrator@127.0.0.1:5432/workspace_core?sslmode=disable&search_path=core`（本机 Compose），PGPASSWORD 通过安全渠道注入原始迁移密码。执行 `go run ./cmd/migrate -action up`，随后用 `-action version` 确认 v3、dirty=false（含 `000003_memory_revision_and_chunk_offsets`）。完成后清除这两个环境变量。该入口无需加载应用配置。
- v1 升级前检查 `SELECT lower(username), deleted FROM core.sys_user GROUP BY 1,2 HAVING count(*) > 1`，有冲突时先人工核对账号。新快照仅供已建立 core schema 的空库，用 psql -1 -v ON_ERROR_STOP=1 -f 执行，已登记 v2。历史未登记快照须先备份、比对 v1 的表、约束、索引与种子，再由迁移管理员执行 `-action force -version 1` 登记并 up。不得对结构不明或 dirty 的库直接 force。
- Compose 分别用 PGPASSWORD 和 PGVECTOR_PASSWORD 传递原始应用密码。升级前检查 [Runtime 空间配置](../../ai-service/README.md)，部署端点标识发生变化时需重建 KB 和 Memory 索引。
- 向量库：`vector_migrator` 按顺序幂等执行 [000001_init_vector.sql](../../ai-service/migrations_vector/000001_init_vector.sql) 与 [000002_memory_revisions.sql](../../ai-service/migrations_vector/000002_memory_revisions.sql)（建立 `embedding_spaces`、`kb_chunks`、`memory_vectors`、`memory_revisions` 并授权 `vector_app`）。

已有 PG18 卷不重新导入初始化 SQL，更新 schema 前核对 migration version/dirty 和实际结构。P8 已移除 `mysql`/`chroma` 服务与 `mysql-data`/`chroma-data` 卷，不再提供双后端回滚路径。

Neo4j 仅在使用 Graph RAG 时，通过同一项目的 infra Compose 加 `--profile graph` 启动并配置 Runtime 功能开关。

## 3. 构建与启动应用

Web 使用 Compose 2.17+ 的 `dockerfile_inline`。在构建机准备 Node.js 26.15.1 LTS 和 pnpm 12.30.1。每次构建 Web 镜像前都要重新生成 React 静态文件，避免打包旧版本。只更新后端时可跳过前端编译并从下方命令中移除 web。

```powershell
pnpm --dir ai-workspace-web install --frozen-lockfile
if ($LASTEXITCODE -ne 0) { throw '前端依赖安装失败' }
pnpm --dir ai-workspace-web run build
if ($LASTEXITCODE -ne 0) { throw '前端编译失败' }
docker compose -p $deployProject -f docker-compose.app.yml -f docker-compose.infra.yml build backend ai-service ai-runtime-proxy web
# 构建成功后再执行启动；PowerShell 中检查上一命令的 $LASTEXITCODE。
docker compose -p $deployProject -f docker-compose.app.yml -f docker-compose.infra.yml up -d --no-build --no-deps --wait --wait-timeout 120 backend ai-service ai-runtime-proxy web
```

基础设施已就绪才使用 --no-deps。配置顺序保持 app 再 infra，与现有合并项目一致；独立部署两个项目的环境应沿用原布局，不随意切换。AI 与代理共享网络命名空间，AI 更新时一并更新代理。

代码变更按受影响服务构建，不能只 restart 旧镜像。记录提交号和旧镜像 ID，构建失败时保留当前运行服务，先解决镜像仓库、依赖或编译问题。不要把旧镜像仍健康误报成新代码已部署。

## 4. 发布验证

```powershell
docker compose -p $deployProject -f docker-compose.app.yml -f docker-compose.infra.yml ps
(Invoke-WebRequest http://localhost:3000/ -TimeoutSec 15).StatusCode
Invoke-RestMethod http://localhost:8080/health -TimeoutSec 15
docker exec ai-workspace-ai-runtime-proxy nginx -t
docker exec ai-workspace-ai /app/.venv/bin/python -c "import urllib.request; print(urllib.request.urlopen('http://127.0.0.1:8001/health/live').status)"
docker exec ai-workspace-backend wget -q -O - --ca-certificate=/run/secrets/ai_runtime_ca --certificate=/run/secrets/gateway_client_cert --private-key=/run/secrets/gateway_client_key https://ai-runtime-proxy:8443/health/ready
```

期望 Web HTTP 200、Gateway UP、Runtime live 200、mTLS ready code=200。`ai-runtime-proxy` 自带 `nc -z 127.0.0.1 8443` HEALTHCHECK 仅确认监听存活，不代表上游就绪。ready 无条件校验 `PGVECTOR_DSN` 并检查三张向量表与访问权限，但不保证外部 LLM/对象存储连通，还需 [业务验收](../verification/README.md)。

核对容器实际 Image ID 与刚构建镜像一致，浏览器刷新使用新资源。查看日志时限定服务、时间和条数，禁止把密钥或用户内容复制到公开报告。

## 5. 回滚与数据保护

应用回滚采用记录的上一版镜像和兼容配置，重建相应容器并重新验证。若涉及 schema，先确认旧代码兼容性和备份恢复方案，不能盲目 down migration。证书回滚见 mTLS 指南。

应用更新不执行 down -v，不删除 PostgreSQL/Redis/MinIO/MeiliSearch 卷。备份需覆盖 `workspace_core`、`workspace_vector`、对象文件、关键配置和恢复所需加密密钥；存放在仓库外的受控位置。索引可重建不等于可以忽略文档活动版本与存储的一致性。

## 常见问题

| 表现 | 排查 |
|---|---|
| Compose 缺变量或文件 | 检查根 .env 必填值与 secret 路径，不打印内容 |
| 数据库认证失败 | 比对存量 PG18 卷真实密码与 Gateway/Runtime DSN，改 `POSTGRES_PASSWORD` 不会自动轮换存量密码 |
| Runtime 502 | AI 监听、共享网络和代理上游；AI 重建后代理需重新关联 |
| TLS 失败 | CA/SAN/有效期/client-auth，禁止 insecure 跳过 |
| 页面正常但生成失败 | 查模型、实际运行 status 与 Runtime 错误；ready 不是模型测试 |
| 修改后仍旧行为 | 确认重新构建、容器 Image ID 和浏览器资源刷新 |


历史约束说明（已整合进 PostgreSQL 18 基线 `migrations_postgres/000001_init_core.up.sql`）：`llm_call_log` 的 token/cost 与 `chat_message`/`rag_message` 的 `token_count` 允许 `NULL`，成本汇总通过 `unknownCalls` 标注缺失量，SDK/客户端必须保留 `null`；两张消息表均包含可空 `reply_to_message_id`。工作流 JSON 持久化要求合法 JSON（初始检查点 `{}`、尚无结果 JSON `null`）。Memory 抽取禁止公共 `llm_config`，工作流嵌套资源与凭据只在内部执行请求传递。构建依赖下载受限时见 [Go 构建代理](go-build-proxy.md)。

已有活动文档缺少关键词索引时，授权用户可在知识库中重建文档，或通过 `POST /api/rag/rebuild` 提交 `kbId`。重建会使用模型额度，不要清空 PostgreSQL、Meilisearch 或 MinIO 卷。Webhook 不同事件的 `runId` 和业务状态出现 `UNKNOWN` 或未收尾时，先对账再处理，禁止通过更换 event ID 自动重放。按 [SDK 签名约定](../../sdk/README.md) 验证两种签名头时，同一事件跨头重发应返回 409。

## 2026-12 执行一致性更新

先排空旧的索引构建与工作流执行，再一起更新 backend、ai-service、ai-runtime-proxy 和 web。构建请求仅投递一次，Gateway 超时 300 秒，代理对 `/embedding/build` 的读取超时 310 秒。失败后通过新版本重建，避免重放旧操作。检查 condition/switch 节点的出边分支值。

部署后验证 mTLS、重新生成中断时的历史、取消后迟到的 Webhook、旧索引在重建失败时的检索，以及空知识库删除后的索引清理。检查缺价模型的费用为空，零价模型的费用为零。

## 2026-12-19 P0–P8 全栈切换与旧后端退役

- 数据库与向量层：`ai-workspace-postgres`（`pgvector/pgvector:1.0.0-pg18-trixie` digest 固定，`127.0.0.1:5432`）为唯一数据库，`core_migrator` 基线迁移 `version=1, dirty=false`（48 表 + 种子数据），`vector_migrator` 幂等应用 `000001_init_vector.sql`（`embedding_spaces`、`kb_chunks`、`memory_vectors`，`vector 1.0.0` 仅在 `workspace_vector`）。6 个角色权限隔离验证通过。
- P8 旧后端退役：已移除 `ai-workspace-mysql`、`ai-workspace-chroma` 容器、`mysql-data`/`chroma-data` 卷、`database/sql/init.sql`、`ai-workspace-backend/migrations/`（000001–000016）、Go MySQL 驱动与 `NormalizeMySQLDSN`、Python `chromadb` 与 32 个传递依赖（`uv.lock` 120 个锁定包）、`chroma_client.py`、`VECTOR_STORE_BACKEND`/`VECTOR_STORE_SHADOW_READ` 及 `ai-service` 未使用的 `REDIS_*` 配置；`docker-compose.infra.yml` 保留 PG18/Redis（仅 Go Gateway 限流与额度）/MinIO/MeiliSearch 与可选 `graph` profile Neo4j，构成 8 容器运行栈。
- 应用层：`backend`、`ai-service`、`ai-runtime-proxy`、`web` 均非 root 加固（`backend`/`ai-service` uid 10001，`ai-runtime-proxy` uid 101）。`backend` 使用 `--build-arg GOPROXY=https://goproxy.cn,direct` 构建（宿主机 `proxy.golang.org` 易超时，Dockerfile 默认值未改）。Go Gateway 的 GORM logger 已开启 `IgnoreRecordNotFoundError: true`（`SlowThreshold: 200ms`），消除空队列轮询 `async_operation` 时的 `record not found` 噪声日志。
- 验收基准：`GET http://localhost:8080/health` 返回 `{"status":"UP"}`，Web `http://localhost:3000/` 返回 200，mTLS `/health/ready` 200（检查 pgvector 表和权限）、`/health/live` 404、无客户端证书 400；`scripts/docker-security-acceptance.py` 已收敛为 PG18-only。
- 提示：Windows 本机测试 `psycopg` 异步连接池需使用 `SelectorEventLoop`；Linux Docker 容器原生支持。

## 2026-12-20 依赖安全升级、基础镜像加固与部署验收

- 依赖升级（保持 `fastapi==0.141.1`、冻结 OpenTelemetry `1.42.1`/`0.63b1`、`mcp==1.30.0` 与 `uv.lock` 120 包总数不变）：
  - Python Runtime（`ai-service/pyproject.toml` 新增 `[tool.uv] constraint-dependencies` 并重锁 `uv.lock`）：`anyio` `4.13.0 → 4.16.0`（修复 Critical CVE-2026-63374）、`aiohttp` `3.14.0 → 3.14.5`、`starlette` `1.2.1 → 1.10.0`、`urllib3` `2.7.0 → 2.8.1`、`yarl` `1.24.2 → 1.25.1`。
  - Go Gateway（`ai-workspace-backend/go.mod`）：间接依赖 `golang.org/x/image` `v0.16.0 → v0.49.0`（验证码拼图单测与线上 `/api/auth/captcha/slide/init` 验证通过）。
  - Web 前端（`ai-workspace-web/package.json`）：`mermaid` `^11.16.1 (11.17.2) → ^12.4.1`，传递依赖 `katex` `0.16.47 → 0.18.10`；`dist/index.html` 无 `xyflow` 预加载或样式表。
- 基础镜像与代理加固：
  - `ai-service/Dockerfile`：`python:3.14.11-slim-trixie` 更新至 digest `sha256:f184ac0582d6fbb935f7398493e0e2dc0a378afb0ee0ce9fe9cf42529e419f76`，运行层（`USER app` 前）执行 `apt-get update && apt-get upgrade -y --no-install-recommends && rm -rf /var/lib/apt/lists/*`。
  - `ai-workspace-backend/Dockerfile`、`ai-runtime-proxy/Dockerfile`、`docker-compose.app.yml`（`web` `dockerfile_inline`）：运行层（非 root `USER` 前）加入 `apk upgrade --no-cache`。
  - `ai-runtime-proxy/nginx.conf`：生效配置已包含 `location = /eval/run` 610s 单次请求超时路由（`proxy_next_upstream off`）。
- 成品复扫（`aquasec/trivy:latest` 容器）：
  - `go.mod`：`10 → 0`；`pnpm-lock.yaml`：`1 → 0`；`uv.lock`：`39 → 4`（Critical `1 → 0`、High `15 → 0`，仅余 4 条 Medium：`multidict 6.7.1`、`opentelemetry-api 1.42.1` 2 条、`pydantic-settings 2.14.1`）。
  - 成品镜像：`aiworkspace-backend`、`aiworkspace-ai-runtime-proxy`、`aiworkspace-web` 均为 `0` 漏洞；`aiworkspace-ai-service` `0` Critical（余 202 条无上游修复版本的 Debian 13.8 系统包命中，以及上述 4 条 Python 锁文件 Medium 与基础镜像系统 Python 自带的 `setuptools 70.3.0` 3 条命中）。
- 线上验证：`aiworkspace` 8 容器全部运行且健康，4 个应用容器镜像 ID 全部更新；Web HTTP 200 且不含 `xyflow`、Gateway `/health` `UP`、滑块验证码接口返回 200 有效 base64 图片、`nginx -t` 通过、mTLS `/health/ready` 返回 200、经代理 `/health/live` 返回 404、无客户端证书返回 400。

### Web 静态资源验收

Web nginx 仅在 /assets/ 启用 JS、CSS 的 gzip，保留 API 与 SSE 的原有代理设置。部署 dist/assets 时包含带哈希的 elk-worker.min-*.js。若外层网关设置 CSP，需允许同源 Worker。通过浏览器检查普通聊天不启动布局 Worker，使用 ELK 的 Mermaid 图表可渲染并在布局后释放 Worker。
