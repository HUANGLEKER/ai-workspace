# AI Runtime mTLS 信任边界设计

**日期：** 2026-07-28
**范围：** 工作包 1 —— AI Runtime 调用方认证与网络暴露闭合
**状态：** 已确认设计，待实施计划

## 目标

阻止任何浏览器、宿主机进程或同网络非授权容器绕过 Go Gateway，直接调用 FastAPI AI Runtime 的 Chat、RAG、Embedding、Memory、Agent、Workflow 与 Evaluation 接口。

完成后，只有持有私有 CA 签发的 Gateway 客户端证书的调用方可以访问 Runtime 业务入口。浏览器 API、Go 公开路由、FastAPI 业务 DTO、SSE 载荷和 `llm_config` 内部字段不改变。

## 非目标

- 不实施 Agent/Workflow/MCP 的出站 URL 策略；这是工作包 2。
- 不实施跨服务幂等、KB 生命周期或索引原子切换；这是工作包 3。
- 不将私钥、证书、CA 内容、token 或真实 `.env` 提交到仓库。
- 不在本工作包中引入 service mesh、Kubernetes 或外部身份提供方。
- 不修改浏览器到 Go Gateway 的认证模型。

## 架构

```text
Browser
  │ HTTP /api/*
  ▼
Web nginx
  │ HTTP private network
  ▼
Go Gateway
  │ mTLS: client cert + private CA validation
  ▼
AI Runtime proxy
  │ HTTP private runtime network
  ▼
FastAPI AI Runtime
```

### 网络分层

1. `edge`：Web 与 Gateway 所在网络；Web 只代理 `/api/*` 到 Gateway。
2. `runtime-mtls`：Gateway 与 Runtime proxy 所在网络；proxy 只暴露 TLS 端口给此网络，不映射宿主机端口。
3. `runtime-private`：Runtime proxy 与 `ai-service` 所在内部网络；只允许 proxy 访问 `ai-service:8001`。
4. 基础设施网络维持既有 `ai-workspace-net`，本工作包不改变其宿主端口暴露；Runtime 仅通过明确必要的网络加入基础设施。

`ai-service` 不再声明 `ports: ["8001:8001"]`。Runtime proxy 是唯一转发到 `ai-service:8001` 的容器。

## mTLS 责任划分

### Runtime proxy

- 监听 TLS 端口，例如 `8443`，仅加入 `runtime-mtls`。
- 使用 Runtime server certificate 与私钥提供 TLS。
- 使用私有 CA trust bundle 验证 Gateway client certificate。
- 要求客户端证书；缺失、不受信任、过期或 SAN 不符合预期的证书必须在 TLS 握手阶段失败。
- 将已验证请求以 HTTP 转发至 `ai-service:8001`。
- 不添加或替换业务认证头，不记录证书私钥、完整请求体、`llm_config.api_key` 或敏感 header。
- 对公网和宿主机不发布端口。

### Go Gateway

- `pkg/fastapi` 使用专属 `http.Transport`，加载：
  - Runtime CA trust bundle；
  - Gateway client certificate；
  - Gateway private key；
  - 显式 TLS `ServerName`。
- 所有 JSON 和 SSE 调用均使用该 transport；不得为个别 service 新建绕过 mTLS 的 `http.Client`。
- 保留 `X-Request-ID`、W3C `traceparent`、超时、受控 retry、SSE 断连取消以及现有 `fastapi.Error`。
- 证书加载失败、CA 缺失或 server name 不匹配时，启动应失败；不得回退到明文 HTTP 或 `InsecureSkipVerify`。

### FastAPI AI Runtime

- 继续处理内部 HTTP 业务请求，不解析客户端证书。
- 只加入 `runtime-private` 以及连接必要基础设施的网络；不能直接加入 `runtime-mtls`。
- 将容器内 healthcheck 改为本地 liveness，例如 `GET http://127.0.0.1:8001/health/live`。
- 新增 `GET /health/live`，不读取外部依赖，仅证明进程与路由存活。
- 新增 `GET /health/ready`，由 Runtime proxy 通过 mTLS 暴露给 Gateway，用于可服务性探测；其检查范围仅限启动必需配置与关键运行时依赖，不能泄露密钥、内部地址或堆栈。

## 配置与秘密

### 新增配置字段

Go `fastapi` 配置新增：

```yaml
fastapi:
  base_url: https://ai-runtime-proxy:8443
  timeout: 60
  tls:
    ca_file: /run/secrets/ai-runtime-ca.pem
    cert_file: /run/secrets/gateway-client.crt
    key_file: /run/secrets/gateway-client.key
    server_name: ai-runtime-proxy
```

- 只允许配置路径与 server name，不允许内联 PEM。
- release 模式要求所有路径和 server name 非空，检查文件存在、证书/私钥可加载、CA 可解析。
- 本地开发使用独立 override 或本机证书目录；默认配置不得自动降级 HTTP。

Runtime proxy 挂载：

```text
/run/secrets/runtime-server.crt
/run/secrets/runtime-server.key
/run/secrets/ai-runtime-ca.pem
```

Gateway 挂载：

```text
/run/secrets/gateway-client.crt
/run/secrets/gateway-client.key
/run/secrets/ai-runtime-ca.pem
```

`.env.example` 仅包含证书目录或 Compose secret 名称的说明；不包含任何 PEM 或可用密钥。

## 健康检查

| 端点 | 调用方 | 认证 | 用途 |
|---|---|---|---|
| `GET /health/live` | AI 容器自身 | 容器内 loopback | liveness |
| `GET /health/ready` | Gateway，经 Runtime proxy | mTLS | Gateway/管理员依赖状态 |
| Gateway `GET /health` | 容器/负载均衡 | 沿用现有策略 | Gateway liveness |

不保留跨容器明文、未认证的 Runtime `/health` 入口。FastAPI `/docs`、`/redoc`、`/openapi.json` 不属于健康例外，不应通过未认证网络暴露。

## 证书生命周期

- 私有 CA 签发：
  - Runtime server cert：SAN 包含 `ai-runtime-proxy` 及 Compose 内使用的服务 DNS 名；
  - Gateway client cert：clientAuth EKU，subject/SAN 固定为 Gateway workload identity。
- 信任 bundle 支持新旧 CA 并存。
- 轮换顺序：
  1. 部署含新旧 CA 的 proxy/Gateway trust bundle；
  2. 轮换 Runtime server certificate，滚动重启 proxy；
  3. 轮换 Gateway client certificate，滚动重启 Gateway；
  4. 验证旧证书不再有连接；
  5. 在预定窗口后移除旧 CA。
- 证书轮换由部署系统/secret provider 负责；本仓库提供路径约定、校验与运行行为，不实现自签生产 CA。

## 错误与兼容性

- TLS 握手失败不进入 FastAPI，因此不会生成业务 HTTP 响应。
- Gateway 把 transport/TLS 错误包装为现有 `fastapi.Error`，不得包含证书文件内容或私钥路径以外的秘密。
- FastAPI API 路径、request/response DTO 与 SSE 帧不变。
- `base_url` 从 `http://ai-service:8001` 变为 `https://ai-runtime-proxy:8443`，仅影响 Gateway 配置和运行编排。
- 直接通过 `localhost:8001` 调试 Runtime 的方式废弃；本地开发必须使用单独的明确 override，不得污染生产 Compose。

## 验收测试

### 单元测试

Go：

1. 有效 CA、Gateway client cert/key、匹配 server name 时可以完成 mTLS 请求。
2. 缺失 CA、无 client cert、错误 client cert、错误 CA 或错误 server name 时初始化/请求失败。
3. 不存在 `InsecureSkipVerify` 或 HTTP fallback。
4. JSON、SSE、health probe 都复用受控 mTLS transport；不得出现散落的明文 Runtime client。
5. 现有 request ID、traceparent、超时和取消测试继续通过。

FastAPI：

1. `/health/live` 在容器内 loopback 语义下可用。
2. `/health/ready` 的成功、未就绪和脱敏错误响应可测试。
3. 业务 router 不需要感知 mTLS，不产生新的业务鉴权分支。

### Compose 集成测试

1. `docker compose config` 显示 `ai-service` 没有宿主机 `8001` 映射。
2. Host 无法连接 Runtime TLS 端口。
3. 同 `runtime-mtls` 网络但没有客户端证书的容器无法完成 TLS 握手。
4. 具有 Gateway client cert 的 Gateway 能通过 Runtime proxy 调用一个无效业务 body，并得到 FastAPI 的 422 而不是 TLS/401 错误；不调用真实 LLM。
5. Gateway Chat/RAG SSE smoke test 保持断连取消和 metadata 解析行为。
6. Runtime liveness、Gateway readiness 与 proxy health 均通过。

### 回归验证

```text
Go: gofmt -l .; go vet ./...; go test ./...; go build ./...
Web: pnpm run openapi:check; pnpm exec vue-tsc --noEmit; pnpm test; pnpm build
AI: uv sync --frozen; uv run python -m unittest discover -s tests; uv run python -c "import main; print('routes:', len(main.app.routes))"
```

## 影响文件

- `docker-compose.app.yml`
- 新增 Runtime proxy 配置与 Dockerfile（具体实现采用 Envoy 或 Nginx，实施计划确定）
- `ai-workspace-backend/internal/config/config.go`
- `ai-workspace-backend/config.yaml`
- `ai-workspace-backend/config.docker.yaml`
- `ai-workspace-backend/pkg/fastapi/client.go`
- `ai-workspace-backend/pkg/fastapi/client_test.go`
- `ai-workspace-backend/internal/config/config_test.go`
- `ai-service/main.py`
- `ai-service/app/config/settings.py`
- 新增/更新 `ai-service/tests` 健康测试
- 根与 AI service `.env.example`
- Compose/证书操作文档

## 范围检查

本规格只完成调用方身份、传输保护和 Runtime 网络暴露闭合；没有把出站 URL 安全、MCP sandbox、run idempotency、KB 补偿或索引版本化混入实现范围。后续工作包可在不改变本 mTLS 业务契约的前提下实施。
