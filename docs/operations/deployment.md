# Docker 部署与更新

[运维目录](README.md) · [证书准备](ai-runtime-mtls.md) · [迁移](../../ai-workspace-backend/migrations/README.md)

以下 PowerShell 命令在仓库根目录运行。示例项目名 aiworkspace 仅用于已采用该名称的环境或新建环境；已有部署先执行 docker compose ls，沿用其项目名和配置文件组合，避免误建另一组卷。本文提供操作流程，不代表本轮已执行部署。

## 1. 环境与配置

Runtime 镜像构建使用 `uv sync --frozen`，按 `ai-service/uv.lock` 的地址从阿里云 PyPI 镜像下载依赖。构建环境需能通过 HTTPS 访问 `mirrors.aliyun.com/pypi/`。切换镜像时同步更新 `ai-service/pyproject.toml` 与锁文件，并核对版本和哈希。

```powershell
docker context show
docker compose ls
docker ps --format "table {{.Names}}\t{{.Status}}\t{{.Ports}}"
$deployProject = 'aiworkspace'
```

需要 Docker daemon/Compose v2、可用镜像仓库网络、端口和磁盘。默认发布 Web 3000、Gateway 8080；基础设施端口见 [infra Compose](../../docker-compose.infra.yml)。这些默认映射不应直接作为公网安全配置。

仅在文件缺失时从 [根示例](../../.env.example) 和 [AI 示例](../../ai-service/.env.example) 创建相应 `.env`。填写实际 JWT/加密密钥、MySQL、MinIO、模型和索引设置，准备五项证书文件路径；不覆盖已有文件。AI MinIO 凭据需与根 Compose MinIO 凭据一致。MeiliSearch key、可选 Neo4j 配置也要核对 Compose 的覆盖关系。

Gateway 使用 config.docker.yaml，通过 Compose 的 APP_* 注入数据库和安全配置。已有 MySQL 卷必须使用其当前密码；修改环境变量不会轮换存量数据库密码。模型 key 加密密钥改变后，旧密文需要受控迁移，不能随意重新生成。

```powershell
docker compose -p $deployProject -f docker-compose.app.yml -f docker-compose.infra.yml config --quiet
```

使用 quiet 避免将展开的敏感配置输出到日志。证书尚未准备完毕时先按 mTLS 指南完成准备，不使用关闭 TLS 的临时替代。

## 2. 首次基础设施与数据库

```powershell
docker compose -p $deployProject -f docker-compose.infra.yml up -d
```

新 MySQL 卷挂载 init.sql 初始化。已有卷不重新导入，更新 schema 前核对 migration version/dirty 和实际结构。快照建库与 migration 版本基线不同，详见迁移指南；不要在未经核对的快照库直接从版本 1 重跑全部 DDL。

Neo4j 仅在使用 Graph RAG 时，通过同一项目的 infra Compose 加 `--profile graph` 启动并配置 Runtime 功能开关。

## 3. 构建与启动应用

Web 使用 Compose 2.17+ 的 `dockerfile_inline`。在构建机准备 Node.js 22.13+ 和 pnpm 11.5.0。每次构建 Web 镜像前都要重新生成 React 静态文件，避免打包旧版本。只更新后端时可跳过前端编译并从下方命令中移除 web。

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
docker exec ai-workspace-ai uv run python -c "import urllib.request; print(urllib.request.urlopen('http://127.0.0.1:8001/health/live').status)"
docker exec ai-workspace-backend wget -q -O - --ca-certificate=/run/secrets/ai_runtime_ca --certificate=/run/secrets/gateway_client_cert --private-key=/run/secrets/gateway_client_key https://ai-runtime-proxy:8443/health/ready
```

期望 Web HTTP 200、Gateway UP、Runtime live 200、mTLS ready code=200。代理无独立 healthcheck；Compose running 只能表示进程启动。ready 是配置检查，不保证外部 LLM/存储连通，还需 [业务验收](../verification/README.md)。

核对容器实际 Image ID 与刚构建镜像一致，浏览器刷新使用新资源。查看日志时限定服务、时间和条数，禁止把密钥或用户内容复制到公开报告。

## 5. 回滚与数据保护

应用回滚采用记录的上一版镜像和兼容配置，重建相应容器并重新验证。若涉及 schema，先确认旧代码兼容性和备份恢复方案，不能盲目 down migration。证书回滚见 mTLS 指南。

应用更新不执行 down -v，不删除 MySQL/MinIO/索引卷。备份需覆盖业务数据库、对象文件、关键配置和恢复所需加密密钥；存放在仓库外的受控位置。索引可重建不等于可以忽略文档活动版本与存储的一致性。

## 常见问题

| 表现 | 排查 |
|---|---|
| Compose 缺变量或文件 | 检查根 .env 必填值与 secret 路径，不打印内容 |
| 数据库认证失败 | 比对存量卷真实密码与 Gateway DSN，不靠改 MYSQL_ROOT_PASSWORD 重置 |
| Runtime 502 | AI 监听、共享网络和代理上游；AI 重建后代理需重新关联 |
| TLS 失败 | CA/SAN/有效期/client-auth，禁止 insecure 跳过 |
| 页面正常但生成失败 | 查模型、实际运行 status 与 Runtime 错误；ready 不是模型测试 |
| 修改后仍旧行为 | 确认重新构建、容器 Image ID 和浏览器资源刷新 |


2026-10 更新：新增 000015_nullable_llm_usage，保留已有数据并允许 llm_call_log 的 token/cost 与 chat_message、rag_message 的 token_count 为 NULL。部署前核对迁移版本、备份并显式升级；不要重跑 init.sql。down 将 NULL 转为零，会丢失“未采集”语义。公开日志与消息字段可空，成本汇总增加 unknownCalls；SDK/客户端必须保留 null，不能转成零。Memory 抽取禁止公共 llm_config，工作流嵌套资源与凭据只在内部执行请求传递。

工作流 JSON 持久化修复仅需重建并更新 backend，无额外数据库迁移。验收需实际执行工作流至终态；初始检查点为 `{}`、尚无结果为 JSON `null`，不能写空字符串。构建依赖下载受限时见 [Go 构建代理](go-build-proxy.md)。

## 从 000015 升级至 000016

1. 核对现有项目、镜像和私密配置。确认 migration version=15、dirty=false，备份数据库，记录两张消息表行数。按 [迁移指南](../../ai-workspace-backend/migrations/README.md#000016_conversation_reply_link) 升级一个版本。验证两表新增可空列 reply_to_message_id，行数不变。
2. 重建 backend、ai-service、web。在同一次 Compose 更新中重建 ai-service 容器和共享网络的 ai-runtime-proxy 容器，核对代理上游与 mTLS ready。应用回滚可保留新增列。
3. 旧回答缺少显式关联时不可回退。若已有活动文档缺少关键词索引，授权用户可在知识库中重建文档，或通过 POST /api/rag/rebuild 提交 kbId。可先验证单个文档的关键词命中及版本切换，再按需批量执行。重建会使用模型额度，不要清空 Chroma、Meilisearch 或业务卷。
4. 检查 Webhook 不同事件的 runId 和业务状态。若出现 UNKNOWN 或接收后未收尾的事件，先对账再处理，不能通过更换 event ID 自动重放。

已有数据库若为 000016、dirty=false 且两张消息表均存在关联列，合并本轮修复可直接更新四个应用容器。无需重跑迁移或初始化 SQL。发布后用独立测试端点按 [SDK 签名约定](../../sdk/README.md) 分别验证两种签名头，同一事件跨头重发也应返回 409。核对成本页的失败调用数、未知用量和输入输出合计。

## 2026-12 执行一致性更新

沿用 000016 数据库版本和现有私密配置。先排空旧的索引构建与工作流执行，再一起更新 backend、ai-service、ai-runtime-proxy 和 web。构建请求仅投递一次，Gateway 超时 300 秒，代理对 /embedding/build 的读取超时 310 秒。失败后通过新版本重建，避免重放旧操作。升级前检查现有 condition 和 switch 节点的出边，补全以前依赖边顺序的分支值。

部署后验证 mTLS、重新生成中断时的历史、取消后迟到的 Webhook、旧索引在重建失败时的检索，以及空知识库删除后的集合清理。检查缺价模型的费用为空，零价模型的费用为零。
