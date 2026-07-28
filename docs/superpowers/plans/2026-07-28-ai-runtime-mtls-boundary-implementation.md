# AI Runtime mTLS 信任边界实现计划

> **面向 AI 代理的工作者：** 必需子技能：使用 superpowers:subagent-driven-development（推荐）或 superpowers:executing-plans 逐任务实现此计划。步骤使用复选框（`- [ ]`）语法来跟踪进度。

**目标：** 仅允许持有 Gateway 客户端证书的 Go Gateway 经 mTLS 调用 AI Runtime，并移除 FastAPI 宿主机及明文网络暴露。

**架构：** 使用 Nginx sidecar 在 AI Runtime 网络命名空间内终止 mTLS，FastAPI 仅绑定 `127.0.0.1:8001`。这是 Docker Compose 单纯网络隔离无法可靠禁止共享基础设施网络中直接访问 FastAPI 时的必要补强：同一命名空间的 Nginx 转发到 loopback，网络上的任何容器都不能访问 FastAPI 明文监听端口。Gateway 以专用 TLS transport 调用 `https://ai-runtime-proxy:8443`；Nginx 验证客户端证书后仅转发到 loopback Runtime。

**技术栈：** Docker Compose、Nginx `ssl_verify_client`、Docker secrets、Go `crypto/tls` / `x509`、FastAPI、Python `unittest`。

---

## 实施前约束

- 本计划仅覆盖 `docs/superpowers/specs/2026-07-28-ai-runtime-mtls-boundary-design.md` 的工作包 1；不得混入出站 URL 防护、MCP sandbox、重试幂等化、KB 补偿或索引版本化。
- **实施前必须获得用户对修改 Compose、Dockerfile、证书路径和 `.env.example` 的明确授权。** 这些属于用户设定的红线。授权不包括生成、提交或上传真实 CA、服务器证书、客户端证书或私钥。
- 测试证书在 Go 测试进程内用 `crypto/x509` 临时生成；Compose 仅接受由部署系统或本地开发者预先提供的路径。所有真实 PEM 和私钥均保持未跟踪。
- 不执行 `git commit` 或 `git push`。若用户另行要求提交，先展示精确变更摘要、确认无秘密文件，再按用户指定范围提交。
- 实施开始、每个跨服务任务前和最终验证前均运行 `git status --short`，只保留本计划预期的文件变更。

## 文件结构与职责

| 文件 | 操作 | 职责 |
|---|---|---|
| `.gitignore` | 修改 | 排除本地开发 mTLS 证书目录和 PEM/私钥文件。 |
| `.env.example` | 修改 | 记录 Compose 读取的本地证书文件路径变量，不放入证书内容。 |
| `ai-service/.env.example` | 修改 | 记录 Runtime 仅监听 loopback 的 Compose 覆盖约定，不放 TLS 私钥。 |
| `ai-runtime-proxy/nginx.conf` | 创建 | mTLS 终止、客户端证书验证、SSE 透明转发和 `/health/ready` 反代。 |
| `ai-runtime-proxy/Dockerfile` | 创建 | 固化 Nginx 配置的最小代理镜像。 |
| `docker-compose.app.yml` | 修改 | 引入 Nginx sidecar、Docker secrets、网络别名，删除 `8001` 宿主端口，并把 FastAPI 绑定到 loopback。 |
| `ai-workspace-backend/internal/config/config.go` | 修改 | 定义并严格验证 FastAPI mTLS 路径与 TLS server name。 |
| `ai-workspace-backend/internal/config/config_test.go` | 修改 | 覆盖 release 配置缺失、不可读、不可解析和有效证书材料。 |
| `ai-workspace-backend/config.yaml` | 修改 | 将本机 Gateway 默认值改为显式 mTLS endpoint 和本地未跟踪证书路径。 |
| `ai-workspace-backend/config.docker.yaml` | 修改 | 将 Compose Gateway endpoint 改为 `https://ai-runtime-proxy:8443` 及 `/run/secrets` 路径。 |
| `ai-workspace-backend/pkg/fastapi/client.go` | 修改 | 构建受 CA、客户端证书和 server name 约束的 JSON/SSE/readiness TLS clients。 |
| `ai-workspace-backend/pkg/fastapi/client_test.go` | 修改 | 在进程内 mTLS server 上验证 JSON、SSE、readiness、证书失败和无降级行为。 |
| `ai-workspace-backend/internal/service/monitor.go` | 修改 | 删除裸 `http.Client` 的 Runtime health 探针，改复用 `fastapi.Client` 的 mTLS readiness probe。 |
| `ai-workspace-backend/internal/service/monitor_test.go` | 修改 | 验证监控中的 Runtime 状态来自注入的 mTLS client，而非 HTTP URL 拼接。 |
| `ai-workspace-backend/cmd/server/main.go` | 修改 | 用 mTLS FastAPI client 装配 Monitor，不向日志输出密钥或 PEM 内容。 |
| `ai-service/app/health.py` | 创建 | 将 liveness 与不泄露依赖细节的 readiness 判断从 Web 框架入口分离。 |
| `ai-service/main.py` | 修改 | 注册 `/health/live` 与 `/health/ready`，移除旧 `/health`。 |
| `ai-service/tests/test_health.py` | 创建 | 测试 live、ready、未就绪和脱敏响应。 |
| `ai-service/Dockerfile` | 修改 | Docker healthcheck 改为 loopback `/health/live`。 |
| `docs/operations/ai-runtime-mtls.md` | 创建 | 说明证书文件约定、部署注入、轮换顺序、回滚动作和无泄密诊断命令。 |

`docker-compose.infra.yml` 不修改宿主端口、镜像、持久卷或基础设施凭据。本工作包依靠 FastAPI loopback 绑定使共享基础设施网络不能直达业务端口；因此无需为现有 MySQL、Redis、MinIO、ChromaDB、MeiliSearch、Neo4j 重组网络。

## 跨服务消费者清单

| 消费者 | 改动后的契约 | 需要保持不变的行为 |
|---|---|---|
| Gateway `pkg/fastapi` | `https://ai-runtime-proxy:8443` + 客户端证书 | JSON DTO、`X-Request-ID`、`traceparent`、超时、结构化 `fastapi.Error`。 |
| Gateway SSE handlers | 同一 TLS transport 访问 Nginx | token/metadata 帧顺序、断连取消、长流不设置绝对超时。 |
| Gateway monitor | `GET /health/ready` 经 mTLS | Dashboard 的 `UP/DOWN`、延迟和其他依赖检查。 |
| Runtime Docker healthcheck | `GET 127.0.0.1:8001/health/live` | 只反映本进程与路由存活。 |
| Web nginx / 浏览器 | 无 Runtime upstream | `/api/*` 仍只指向 Go Gateway。 |
| 部署系统 | 向 Docker secrets 提供证书路径 | 不在 Compose、镜像、日志或仓库中传递 PEM 内容。 |

### 任务 1：建立无秘密的证书文件约定

**文件：**
- 修改：`.gitignore`
- 修改：`.env.example`
- 修改：`ai-service/.env.example`
- 创建：`docs/operations/ai-runtime-mtls.md`

- [ ] **步骤 1：编写 `.gitignore` 保护规则**

在现有 `.env` 规则后添加以下精确规则，允许文档和空目录占位文件存在，但不允许任何开发证书被 Git 跟踪：

```gitignore
# 本地 mTLS 开发材料；真实 CA、证书与私钥绝不入库。
certs/
*.pem
*.crt
*.key
```

- [ ] **步骤 2：验证忽略规则不会隐藏受控示例**

运行：

```powershell
git check-ignore -v certs/dev/ai-runtime-ca.pem
git check-ignore -v ai-runtime-proxy/example.conf
```

预期：第一条输出匹配 `.gitignore` 中 `certs/`；第二条退出码为 `1`，说明代理配置仍受版本控制。

- [ ] **步骤 3：在根 `.env.example` 写入仅路径变量**

在现有示例末尾加入，不写入任何 PEM、密码或默认私钥路径以外的内容：

```dotenv
# 本地 Compose mTLS 材料。文件由部署系统或本地开发者在未跟踪 certs/dev/ 中提供。
AI_RUNTIME_CA_FILE=./certs/dev/ai-runtime-ca.pem
AI_RUNTIME_SERVER_CERT_FILE=./certs/dev/ai-runtime-server.crt
AI_RUNTIME_SERVER_KEY_FILE=./certs/dev/ai-runtime-server.key
GATEWAY_CLIENT_CERT_FILE=./certs/dev/gateway-client.crt
GATEWAY_CLIENT_KEY_FILE=./certs/dev/gateway-client.key
```

- [ ] **步骤 4：在 AI Runtime 示例标记 loopback 约定**

在 `ai-service/.env.example` 的 App 配置段加入：

```dotenv
# Compose 将 FastAPI 限制在容器 loopback；Nginx mTLS sidecar 是唯一入口。
APP_HOST=127.0.0.1
APP_PORT=8001
```

- [ ] **步骤 5：编写运行手册**

创建 `docs/operations/ai-runtime-mtls.md`，包含以下可操作内容：

```markdown
# AI Runtime mTLS 运维

## 文件约定

- Gateway：`gateway-client.crt`、`gateway-client.key`、`ai-runtime-ca.pem`
- Runtime proxy：`runtime-server.crt`、`runtime-server.key`、`ai-runtime-ca.pem`
- 所有文件仅由 Docker secrets、只读 bind mount 或部署 secret provider 注入；仓库不保存 PEM。

## 轮换

1. 将新旧 CA 合并为 trust bundle，同时挂载到 Gateway 与 proxy。
2. 使用新 CA 签发的新 Runtime server certificate 滚动重启 proxy。
3. 使用新 CA 签发的新 Gateway client certificate 滚动重启 Gateway。
4. 通过 Gateway 的 mTLS `/health/ready` 和一次非真实 LLM 的 422 请求验证。
5. 在旧证书不再连接后，从 trust bundle 删除旧 CA 并再次滚动重启。

## 回滚

在移除旧 CA 前，保留旧 trust bundle 和上一版服务镜像；TLS 握手失败时恢复该 bundle 与上一个有效客户端证书，不启用 HTTP 回退。
```

- [ ] **步骤 6：检查示例和文档未包含秘密**

运行：

```powershell
git diff --check
git grep -nE -- 'BEGIN (CERTIFICATE|[A-Z ]*PRIVATE KEY)|sk-[A-Za-z0-9]'
```

预期：`git diff --check` 无输出；搜索不命中本任务新增文件。若仓库已有无关命中，逐项确认未来自上述四个文件，不修改既有内容。

### 任务 2：实现 Runtime Nginx mTLS sidecar

**文件：**
- 创建：`ai-runtime-proxy/nginx.conf`
- 创建：`ai-runtime-proxy/Dockerfile`
- 测试：`docker-compose.app.yml` 的 `docker compose config` 静态断言（任务 7）

- [ ] **步骤 1：先定义代理配置验收内容**

创建 `ai-runtime-proxy/nginx.conf`，先写以下完整配置；它是本任务的可审查验收对象，而不是运行时生成文件：

```nginx
worker_processes auto;
error_log /dev/stderr warn;
pid /tmp/nginx.pid;

events {
  worker_connections 1024;
}

http {
  access_log /dev/stdout;
  client_max_body_size 64m;

  server {
    listen 8443 ssl;
    server_name ai-runtime-proxy;

    ssl_certificate /run/secrets/ai_runtime_server_cert;
    ssl_certificate_key /run/secrets/ai_runtime_server_key;
    ssl_client_certificate /run/secrets/ai_runtime_ca;
    ssl_verify_client on;
    ssl_verify_depth 2;
    ssl_protocols TLSv1.2 TLSv1.3;
    ssl_session_cache shared:runtime_tls:10m;

    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto https;
    proxy_set_header X-Request-ID $http_x_request_id;
    proxy_set_header traceparent $http_traceparent;

    location = /health/ready {
      proxy_pass http://127.0.0.1:8001/health/ready;
    }

    location / {
      proxy_pass http://127.0.0.1:8001;
      proxy_buffering off;
      proxy_request_buffering off;
      proxy_read_timeout 180s;
      proxy_send_timeout 180s;
    }
  }
}
```

关键约束：不添加 `ssl_verify_client optional`、`proxy_pass http://ai-service:8001`、HTTP listener 或转发 `/health/live` 的 location；Nginx 不记录请求体、`Authorization`、`llm_config` 或 TLS 私钥。

- [ ] **步骤 2：构建最小代理镜像定义**

创建 `ai-runtime-proxy/Dockerfile`：

```dockerfile
FROM nginx:1.27-alpine
COPY nginx.conf /etc/nginx/nginx.conf
USER nginx
```

若官方 Nginx 镜像在运行时不能用 `nginx` 用户读取 Docker secret，将 Dockerfile 改为移除 `USER nginx`，但不得复制 `/run/secrets` 中的文件、不得修改 secrets 文件权限、不得把密钥放入镜像层；用 `nginx -t` 与实际 secret 挂载验证最终用户选择。

- [ ] **步骤 3：静态校验 Nginx 配置语法**

在证书文件已按任务 1 的未跟踪路径提供后运行：

```powershell
docker build -t ai-workspace-runtime-proxy:test ./ai-runtime-proxy
docker run --rm `
  -v "${PWD}/certs/dev/ai-runtime-server.crt:/run/secrets/ai_runtime_server_cert:ro" `
  -v "${PWD}/certs/dev/ai-runtime-server.key:/run/secrets/ai_runtime_server_key:ro" `
  -v "${PWD}/certs/dev/ai-runtime-ca.pem:/run/secrets/ai_runtime_ca:ro" `
  ai-workspace-runtime-proxy:test nginx -t
```

预期：`syntax is ok` 与 `test is successful`。若本机没有 Docker 或没有用户提供的开发证书，记录为未执行，不创建临时真实证书替代。

### 任务 3：以 TDD 扩展 Go mTLS 配置验证

**文件：**
- 修改：`ai-workspace-backend/internal/config/config.go:3-9,95-98,150-165`
- 修改：`ai-workspace-backend/internal/config/config_test.go`

- [ ] **步骤 1：为测试添加临时证书材料 helper**

在 `config_test.go` 增加 `writeTLSFiles(t *testing.T) FastAPITLSConfig`。helper 在 `t.TempDir()` 内用 `crypto/rsa`、`crypto/x509`、`pem.EncodeToMemory` 生成一组测试 CA、客户端证书和私钥，并返回：

```go
FastAPITLSConfig{
    CAFile:     caFile,
    CertFile:   clientCertFile,
    KeyFile:    clientKeyFile,
    ServerName: "ai-runtime-proxy",
}
```

证书必须具备 `ExtKeyUsageClientAuth`，测试 CA 与叶子证书有效期覆盖当前时间；helper 不得写入仓库路径或打印 PEM。

- [ ] **步骤 2：先写 release 配置失败测试**

添加表驱动测试，复用合格的 JWT、独立 `security.secret_key` 和非默认 MinIO 凭据，仅改变 TLS 字段：

```go
func TestValidateReleaseRejectsInvalidFastAPITLS(t *testing.T) {
    validTLS := writeTLSFiles(t)
    cases := []struct {
        name string
        tls  FastAPITLSConfig
    }{
        {name: "missing CA", tls: FastAPITLSConfig{CertFile: validTLS.CertFile, KeyFile: validTLS.KeyFile, ServerName: validTLS.ServerName}},
        {name: "missing client certificate", tls: FastAPITLSConfig{CAFile: validTLS.CAFile, KeyFile: validTLS.KeyFile, ServerName: validTLS.ServerName}},
        {name: "missing client key", tls: FastAPITLSConfig{CAFile: validTLS.CAFile, CertFile: validTLS.CertFile, ServerName: validTLS.ServerName}},
        {name: "missing server name", tls: FastAPITLSConfig{CAFile: validTLS.CAFile, CertFile: validTLS.CertFile, KeyFile: validTLS.KeyFile}},
        {name: "unreadable CA", tls: FastAPITLSConfig{CAFile: "missing-ca.pem", CertFile: validTLS.CertFile, KeyFile: validTLS.KeyFile, ServerName: validTLS.ServerName}},
    }
    for _, tc := range cases {
        t.Run(tc.name, func(t *testing.T) {
            cfg := validReleaseConfig()
            cfg.FastAPI = FastAPIConfig{BaseURL: "https://ai-runtime-proxy:8443", Timeout: 60, TLS: tc.tls}
            if err := cfg.Validate(); err == nil {
                t.Fatal("Validate accepted invalid FastAPI TLS configuration")
            }
        })
    }
}
```

再添加 `TestValidateReleaseAcceptsValidFastAPITLS`，确认完整临时材料返回 `nil`。`validReleaseConfig()` 在同一测试文件中构造长度至少 32、互不相等的 secret，避免每个 case 因无关生产校验失败。

- [ ] **步骤 3：运行配置测试确认失败**

运行：

```powershell
go -C ai-workspace-backend test ./internal/config -run 'TestValidateRelease.*FastAPITLS' -count=1
```

预期：编译失败，提示 `undefined: FastAPITLSConfig` 或 `FastAPIConfig` 没有 `TLS` 字段。

- [ ] **步骤 4：实现 TLS 配置类型和验证函数**

在 `config.go` 定义：

```go
type FastAPITLSConfig struct {
    CAFile     string `mapstructure:"ca_file"`
    CertFile   string `mapstructure:"cert_file"`
    KeyFile    string `mapstructure:"key_file"`
    ServerName string `mapstructure:"server_name"`
}

type FastAPIConfig struct {
    BaseURL string           `mapstructure:"base_url"`
    Timeout int              `mapstructure:"timeout"`
    TLS     FastAPITLSConfig `mapstructure:"tls"`
}
```

添加 `func (c FastAPITLSConfig) Validate() error`，按此顺序实现：

```go
func (c FastAPITLSConfig) Validate() error {
    if strings.TrimSpace(c.CAFile) == "" || strings.TrimSpace(c.CertFile) == "" ||
        strings.TrimSpace(c.KeyFile) == "" || strings.TrimSpace(c.ServerName) == "" {
        return fmt.Errorf("fastapi.tls requires ca_file, cert_file, key_file, and server_name")
    }
    caPEM, err := os.ReadFile(c.CAFile)
    if err != nil {
        return fmt.Errorf("read fastapi.tls.ca_file: %w", err)
    }
    roots := x509.NewCertPool()
    if !roots.AppendCertsFromPEM(caPEM) {
        return fmt.Errorf("parse fastapi.tls.ca_file: no certificate found")
    }
    if _, err := tls.LoadX509KeyPair(c.CertFile, c.KeyFile); err != nil {
        return fmt.Errorf("load fastapi.tls client certificate: %w", err)
    }
    return nil
}
```

增加 `crypto/tls`、`crypto/x509`、`os` import；在现有 release 校验末尾执行 `return c.FastAPI.TLS.Validate()`。不得打印配置路径以外的 PEM 内容，不接受内联证书字段，不在 debug 模式自动降级 HTTP。

- [ ] **步骤 5：运行配置测试确认通过并格式化**

运行：

```powershell
gofmt -w ai-workspace-backend/internal/config/config.go ai-workspace-backend/internal/config/config_test.go
go -C ai-workspace-backend test ./internal/config -count=1
```

预期：包通过，且 `gofmt -l ai-workspace-backend/internal/config` 无输出。

### 任务 4：以 TDD 实现 Gateway 专用 mTLS transport

**文件：**
- 修改：`ai-workspace-backend/pkg/fastapi/client.go:8-25,79-107,282-296`
- 修改：`ai-workspace-backend/pkg/fastapi/client_test.go`

- [ ] **步骤 1：构造 mTLS 测试服务和客户端配置**

在 `client_test.go` 添加 `newMTLSTestServer(t *testing.T, handler http.Handler) (serverURL string, tlsConfig config.FastAPIConfig)`：

1. 在 `t.TempDir()` 用 `crypto/x509` 创建 CA；
2. server 证书 SAN 必须包含 `ai-runtime-proxy`，EKU 包含 `ServerAuth`；
3. client 证书 EKU 必须包含 `ClientAuth`；
4. 启动 `httptest.NewUnstartedServer(handler)`，设置：

```go
server.TLS = &tls.Config{
    Certificates: []tls.Certificate{serverCertificate},
    ClientAuth:   tls.RequireAndVerifyClientCert,
    ClientCAs:    clientRoots,
    MinVersion:   tls.VersionTLS12,
}
server.StartTLS()
```

5. 返回将 URL host 替换为 server listener 地址、同时保留 `ServerName: "ai-runtime-proxy"` 的 `FastAPIConfig`。为了让 DNS 不依赖真实服务名，测试 transport 使用 `ServerName` 验证证书，而 HTTP URL 仍使用 `server.URL` 的 loopback 地址。

- [ ] **步骤 2：先写 JSON、SSE 与 readiness 共用 mTLS 的失败测试**

新增测试：

```go
func TestMTLSClientUsesConfiguredTransportForJSONSSEAndReadiness(t *testing.T) {
    var sawJSON, sawSSE, sawReady bool
    serverURL, cfg := newMTLSTestServer(t, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
        switch r.URL.Path {
        case "/memory/search":
            sawJSON = r.TLS != nil && len(r.TLS.PeerCertificates) > 0
            writeStandardResp(t, w, 200, "ok", map[string]string{"ok": "yes"})
        case "/agent/run/stream":
            sawSSE = r.TLS != nil && len(r.TLS.PeerCertificates) > 0
            _, _ = w.Write([]byte("data: token\\n\\n"))
        case "/health/ready":
            sawReady = r.TLS != nil && len(r.TLS.PeerCertificates) > 0
            w.WriteHeader(http.StatusOK)
        default:
            http.NotFound(w, r)
        }
    }))
    cfg.BaseURL = serverURL
    client, err := newClient(cfg)
    if err != nil { t.Fatal(err) }
    // 调用 PostForData、Stream 与 HealthCheck，并断言三个 bool 都为 true。
}
```

补充四个失败场景：错误 CA、缺失客户端证书、错误 `server_name`、HTTP `base_url`。前三个必须使 `newClient` 或调用失败；HTTP URL 必须由初始化直接拒绝，断言错误包含 `https` 而不包含任何私钥内容。

- [ ] **步骤 3：运行聚焦测试确认失败**

运行：

```powershell
go -C ai-workspace-backend test ./pkg/fastapi -run 'TestMTLSClient|TestFastAPIClientRejects' -count=1
```

预期：失败，提示 `undefined: newClient`，以及当前 `Init` 未返回错误且未加载 TLS。

- [ ] **步骤 4：实现安全的 client constructor**

将 `Init` 改为返回 `error`，并让它仅在 `newClient(cfg)` 成功时赋值全局 `Client`：

```go
func Init(cfg config.FastAPIConfig) error {
    client, err := newClient(cfg)
    if err != nil {
        return err
    }
    Client = client
    return nil
}

func newClient(cfg config.FastAPIConfig) (*fastapiClient, error) {
    if !strings.HasPrefix(strings.ToLower(cfg.BaseURL), "https://") {
        return nil, fmt.Errorf("fastapi.base_url must use https")
    }
    if err := cfg.TLS.Validate(); err != nil {
        return nil, err
    }
    transport, err := newTLSTransport(cfg.TLS, 0)
    if err != nil {
        return nil, err
    }
    streamTransport, err := newTLSTransport(cfg.TLS, 60*time.Second)
    if err != nil {
        return nil, err
    }
    return &fastapiClient{
        baseURL: cfg.BaseURL,
        httpClient: &http.Client{Transport: transport, Timeout: time.Duration(cfg.Timeout) * time.Second},
        streamClient: &http.Client{Transport: streamTransport},
    }, nil
}
```

实现 `newTLSTransport(tlsCfg config.FastAPITLSConfig, responseHeaderTimeout time.Duration) (*http.Transport, error)`：读取 CA、调用 `tls.LoadX509KeyPair`，固定设置：

```go
TLSClientConfig: &tls.Config{
    RootCAs:      roots,
    Certificates: []tls.Certificate{certificate},
    ServerName:   tlsCfg.ServerName,
    MinVersion:   tls.VersionTLS12,
},
```

并保留现有连接池字段。不得设置 `InsecureSkipVerify: true`，不得把 TLS config 复制为零值，不能让 JSON、SSE 或 `PostForDataWithTimeout` 新建裸 transport。`PostForDataWithTimeout` 和 `SendMethod` 继续复用已配置的 `Transport`。

- [ ] **步骤 5：把 health probe 改为 mTLS readiness**

将 `HealthCheck()` 的路径固定为 `/health/ready`，并用 `http.NewRequestWithContext(context.Background(), http.MethodGet, c.baseURL+"/health/ready", nil)` 创建请求。保留延迟计算与 2xx/3xx 判定；将请求构造错误返回给调用方。调用仍使用 `c.httpClient`，因此自动走 mTLS。

- [ ] **步骤 6：修正服务装配以处理 Init 失败**

在 `ai-workspace-backend/cmd/server/main.go` 找到 `fastapi.Init(cfg.FastAPI)` 调用，改为：

```go
if err := fastapi.Init(cfg.FastAPI); err != nil {
    logger.Fatal("initialize FastAPI mTLS client failed", zap.Error(err))
}
```

沿用该文件现有 logger import/初始化方式；日志仅包含高层错误，禁止记录证书内容、密钥内容或 `llm_config`。调用 `fastapi.Init` 的所有其他位置必须同步为显式错误处理。

- [ ] **步骤 7：运行完整 FastAPI client 测试确认通过**

运行：

```powershell
gofmt -w ai-workspace-backend/pkg/fastapi/client.go ai-workspace-backend/pkg/fastapi/client_test.go ai-workspace-backend/cmd/server/main.go
go -C ai-workspace-backend test ./pkg/fastapi -count=1
go -C ai-workspace-backend test ./cmd/server ./internal/config -count=1
```

预期：所有三个包通过；现有 request ID、traceparent、结构化错误、重试和 SSE 不重试测试仍通过。

### 任务 5：让监控复用 mTLS readiness client

**文件：**
- 修改：`ai-workspace-backend/internal/service/monitor.go:23-37,136-149,175-189`
- 创建或修改：`ai-workspace-backend/internal/service/monitor_test.go`
- 修改：`ai-workspace-backend/cmd/server/main.go`

- [ ] **步骤 1：先写可注入的 Runtime health fake 测试**

在 `monitor_test.go` 声明最小接口和 fake：

```go
type RuntimeHealthChecker interface {
    HealthCheck() (bool, int64, error)
}

type fakeRuntimeHealthChecker struct {
    up      bool
    latency int64
    err     error
}

func (f fakeRuntimeHealthChecker) HealthCheck() (bool, int64, error) {
    return f.up, f.latency, f.err
}
```

新增 `TestGetServiceHealthUsesRuntimeReadiness`：将 `fakeRuntimeHealthChecker{up: true, latency: 17}` 注入 `MonitorService`，断言名称为 `FastAPI`、状态 `UP`、延迟 `17`；再以 `err: errors.New("tls handshake failed")` 验证 `DOWN`。断言 Runtime 的 `Target` 来自 `fastapi.Client.BaseURL()`，而不是带 `/health` 的 URL 拼接。

- [ ] **步骤 2：运行测试确认失败**

运行：

```powershell
go -C ai-workspace-backend test ./internal/service -run TestGetServiceHealthUsesRuntimeReadiness -count=1
```

预期：失败，因为 `MonitorService` 尚无 `RuntimeHealthChecker` 依赖，仍调用裸 `checkHTTP`。

- [ ] **步骤 3：实现依赖注入与状态转换**

在 `monitor.go` 把 `aiBaseURL string` 替换为：

```go
type RuntimeHealthChecker interface {
    HealthCheck() (bool, int64, error)
    BaseURL() string
}

type MonitorService struct {
    runtime  RuntimeHealthChecker
    redis    *goredis.Client
    database DatabasePinger
}
```

将构造函数改为：

```go
func NewMonitorService(runtime RuntimeHealthChecker, redisClient *goredis.Client, database DatabasePinger) *MonitorService {
    return &MonitorService{runtime: runtime, redis: redisClient, database: database}
}
```

新增私有方法：

```go
func (s *MonitorService) checkRuntime() ServiceHealth {
    up, latency, err := s.runtime.HealthCheck()
    if err != nil {
        return ServiceHealth{Name: "FastAPI", Target: s.runtime.BaseURL(), Status: "DOWN", Latency: latency, Message: err.Error()}
    }
    if !up {
        return ServiceHealth{Name: "FastAPI", Target: s.runtime.BaseURL(), Status: "DOWN", Latency: latency, Message: "readiness probe failed"}
    }
    return ServiceHealth{Name: "FastAPI", Target: s.runtime.BaseURL(), Status: "UP", Latency: latency}
}
```

在 `GetServiceHealth()` 中用 `s.checkRuntime()` 替代 `checkHTTP("FastAPI", ...)`，保留 MinIO/MeiliSearch 的现有普通 HTTP probe。`cmd/server/main.go` 将 `fastapi.Client` 传给新构造函数。

- [ ] **步骤 4：运行服务与装配测试**

运行：

```powershell
gofmt -w ai-workspace-backend/internal/service/monitor.go ai-workspace-backend/internal/service/monitor_test.go ai-workspace-backend/cmd/server/main.go
go -C ai-workspace-backend test ./internal/service ./cmd/server -count=1
```

预期：通过，并且没有 Runtime 业务探针新建 `http.Client`。

### 任务 6：以 TDD 拆分 FastAPI live 和 readiness endpoint

**文件：**
- 创建：`ai-service/app/health.py`
- 修改：`ai-service/main.py:78-81`
- 创建：`ai-service/tests/test_health.py`

- [ ] **步骤 1：先写 FastAPI health 测试**

创建 `ai-service/tests/test_health.py`，以 `unittest` 与 `fastapi.testclient.TestClient` 覆盖：

```python
import unittest
from unittest.mock import patch
from fastapi.testclient import TestClient

from main import app


class HealthEndpointTest(unittest.TestCase):
    def setUp(self):
        self.client = TestClient(app)

    def test_live_is_available_without_external_dependencies(self):
        response = self.client.get("/health/live")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), {"code": 200, "message": "ok"})

    @patch("app.health.runtime_ready", return_value=(True, None))
    def test_ready_returns_success_when_runtime_is_ready(self, _ready):
        response = self.client.get("/health/ready")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), {"code": 200, "message": "ready"})

    @patch("app.health.runtime_ready", return_value=(False, "embedding provider configuration is incomplete"))
    def test_ready_returns_sanitized_failure(self, _ready):
        response = self.client.get("/health/ready")
        self.assertEqual(response.status_code, 503)
        self.assertEqual(response.json(), {"code": 503, "message": "runtime is not ready"})
        self.assertNotIn("embedding provider", response.text)

    def test_legacy_health_route_is_absent(self):
        self.assertEqual(self.client.get("/health").status_code, 404)
```

- [ ] **步骤 2：运行测试确认失败**

运行：

```powershell
uv run --directory ai-service python -m unittest tests.test_health -v
```

预期：失败，`/health/live` 与 `/health/ready` 为 404，旧 `/health` 仍为 200。

- [ ] **步骤 3：实现纯函数 readiness 判断**

创建 `ai-service/app/health.py`：

```python
from app.config.settings import Settings, settings


def runtime_ready(current_settings: Settings = settings) -> tuple[bool, str | None]:
    required = {
        "llm_api_key": current_settings.llm_api_key,
        "llm_api_base": current_settings.llm_api_base,
        "embedding_model": current_settings.embedding_model,
        "chroma_host": current_settings.chroma_host,
        "minio_endpoint": current_settings.minio_endpoint,
    }
    for name, value in required.items():
        if not value or value == "sk-xxx":
            return False, name
    return True, None
```

该函数只检查启动所需配置存在性，不发出真实 LLM 或基础设施请求；返回的内部字段名只用于日志，HTTP 响应不暴露它。不要将 mTLS 私钥、CA 路径或客户端证书加入 FastAPI Settings——这些材料只属于 Nginx/Gateway。

- [ ] **步骤 4：注册端点并删除旧未分层入口**

在 `main.py` 以 `from app import health` 导入模块，再按如下路由替换旧 `/health`：

```python
@app.get("/health/live", tags=["Health"])
async def live_health():
    return {"code": 200, "message": "ok"}


@app.get("/health/ready", tags=["Health"])
async def ready_health():
    ready, reason = health.runtime_ready()
    if not ready:
        logger.warning("Runtime readiness check failed: %s", reason)
        return JSONResponse(
            status_code=503,
            content={"code": 503, "message": "runtime is not ready"},
        )
    return {"code": 200, "message": "ready"}
```

保留 request ID middleware；mTLS 由 Nginx 完成，不新增 FastAPI 客户端证书解析、token header 或业务鉴权分支。

- [ ] **步骤 5：运行 health 与全量 AI 测试**

运行：

```powershell
uv run --directory ai-service python -m unittest tests.test_health -v
uv run --directory ai-service python -m unittest discover -s tests
uv run --directory ai-service python -c "import main; print('routes:', len(main.app.routes))"
```

预期：health 测试通过；全量套件通过；路由 smoke 成功且不再注册 `/health`。

### 任务 7：装配 Compose sidecar、secrets 与 loopback Runtime

**文件：**
- 修改：`docker-compose.app.yml:4-63`
- 修改：`ai-service/Dockerfile:11-13`
- 修改：`ai-workspace-backend/config.docker.yaml:23-25`
- 修改：`ai-workspace-backend/config.yaml:21-23`
- 测试：`docker compose -f docker-compose.app.yml config`

- [ ] **步骤 1：先写 Compose 静态验收脚本命令**

在不启动服务的前提下，使用所有必填环境变量和证书路径渲染配置：

```powershell
$env:APP_JWT_SECRET = '0123456789abcdef0123456789abcdef'
$env:APP_SECURITY_SECRET_KEY = 'abcdef0123456789abcdef0123456789'
$env:MYSQL_ROOT_PASSWORD = 'local-test-only'
$env:MINIO_ROOT_USER = 'minio-test'
$env:MINIO_ROOT_PASSWORD = 'minio-test-only'
$env:AI_RUNTIME_CA_FILE = './certs/dev/ai-runtime-ca.pem'
$env:AI_RUNTIME_SERVER_CERT_FILE = './certs/dev/ai-runtime-server.crt'
$env:AI_RUNTIME_SERVER_KEY_FILE = './certs/dev/ai-runtime-server.key'
$env:GATEWAY_CLIENT_CERT_FILE = './certs/dev/gateway-client.crt'
$env:GATEWAY_CLIENT_KEY_FILE = './certs/dev/gateway-client.key'
docker compose -f docker-compose.app.yml config
```

验收条件：渲染输出没有 `8001:8001` 或 proxy 的宿主 `8443` 映射；包含五个 file-backed secrets；`ai-service` 以 `127.0.0.1` 监听；`ai-runtime-proxy` 使用 `network_mode: service:ai-service`。

- [ ] **步骤 2：修改 Compose 的 secrets 和 Runtime 服务**

在文件末尾新增 file-backed secrets（名称与 Nginx 路径一致）：

```yaml
secrets:
  ai_runtime_ca:
    file: ${AI_RUNTIME_CA_FILE:?AI_RUNTIME_CA_FILE is required}
  ai_runtime_server_cert:
    file: ${AI_RUNTIME_SERVER_CERT_FILE:?AI_RUNTIME_SERVER_CERT_FILE is required}
  ai_runtime_server_key:
    file: ${AI_RUNTIME_SERVER_KEY_FILE:?AI_RUNTIME_SERVER_KEY_FILE is required}
  gateway_client_cert:
    file: ${GATEWAY_CLIENT_CERT_FILE:?GATEWAY_CLIENT_CERT_FILE is required}
  gateway_client_key:
    file: ${GATEWAY_CLIENT_KEY_FILE:?GATEWAY_CLIENT_KEY_FILE is required}
```

将 `backend` 的 networks 保留为 `ai-workspace-net`，并新增 `runtime-mtls`；在其 service 中加入：

```yaml
    secrets:
      - source: ai_runtime_ca
        target: ai_runtime_ca
      - source: gateway_client_cert
        target: gateway_client_cert
      - source: gateway_client_key
        target: gateway_client_key
```

将 `ai-service` 的 `ports` 区块删除（需要此前用户授权），加入：

```yaml
    environment:
      APP_HOST: 127.0.0.1
      APP_PORT: "8001"
    networks:
      ai-workspace-net: {}
      runtime-mtls:
        aliases:
          - ai-runtime-proxy
```

并在 `backend` 的 `networks` 中保留 `ai-workspace-net`，同时加入 `runtime-mtls: {}`。

新增 sidecar：

```yaml
  ai-runtime-proxy:
    build: ./ai-runtime-proxy
    container_name: ai-workspace-ai-runtime-proxy
    network_mode: service:ai-service
    depends_on:
      - ai-service
    restart: unless-stopped
    secrets:
      - source: ai_runtime_ca
        target: ai_runtime_ca
      - source: ai_runtime_server_cert
        target: ai_runtime_server_cert
      - source: ai_runtime_server_key
        target: ai_runtime_server_key
```

在 `networks:` 新增：

```yaml
  runtime-mtls:
    internal: true
```

Nginx sidecar 与 AI Runtime 共享 network namespace，因此前者可访问 `127.0.0.1:8001`，而 FastAPI 本身不接受任何容器网络地址上的连接。`runtime-mtls` 的 `internal: true` 禁止默认外部路由；没有 `ports:` 的服务不会映射宿主端口。`ai-runtime-proxy` 的 Compose DNS 名由 `runtime-mtls` 上的 `ai-service` alias 提供，Gateway 只在该网络内解析并连接它。

- [ ] **步骤 3：更新 Gateway Docker 配置与本机显式配置**

将 `config.docker.yaml` 的 `fastapi` 段替换为：

```yaml
fastapi:
  base_url: "https://ai-runtime-proxy:8443"
  timeout: 120
  tls:
    ca_file: "/run/secrets/ai_runtime_ca"
    cert_file: "/run/secrets/gateway_client_cert"
    key_file: "/run/secrets/gateway_client_key"
    server_name: "ai-runtime-proxy"
```

将 `config.yaml` 的相同段替换为本地未跟踪目录约定：

```yaml
fastapi:
  base_url: "https://ai-runtime-proxy:8443"
  timeout: 120
  tls:
    ca_file: "../certs/dev/ai-runtime-ca.pem"
    cert_file: "../certs/dev/gateway-client.crt"
    key_file: "../certs/dev/gateway-client.key"
    server_name: "ai-runtime-proxy"
```

本机启动若需将 DNS 指向本地 proxy，开发者必须使用明确的 hosts/Compose override；不能把 `base_url` 改回 `http://localhost:8001`。

- [ ] **步骤 4：更新 AI Runtime Docker healthcheck**

将 `ai-service/Dockerfile` 的 healthcheck 替换为：

```dockerfile
HEALTHCHECK --interval=15s --timeout=3s --retries=5 \
  CMD uv run python -c "import urllib.request;urllib.request.urlopen('http://127.0.0.1:8001/health/live')" || exit 1
```

不得改为 `/health/ready`：liveness 不应因为外部依赖暂不可用而反复重启容器。

- [ ] **步骤 5：运行 Compose 静态断言**

运行任务步骤 1 的 `docker compose config`，再运行：

```powershell
$resolved = docker compose -f docker-compose.app.yml config
if ($resolved -match '8001:8001|8443:8443') { throw 'AI Runtime port is published to host' }
if ($resolved -notmatch 'network_mode: service:ai-service') { throw 'proxy does not share Runtime network namespace' }
if ($resolved -notmatch 'ssl_verify_client') { Write-Output 'Nginx policy is verified separately by nginx -t' }
```

预期：命令退出 `0`。第二个条件保证 loopback 转发拓扑；Nginx mTLS 语义由任务 2 的 `nginx -t` 和任务 8 的握手测试验证。

### 任务 8：执行受控 Compose mTLS 集成验证

**文件：**
- 不创建或修改产品文件；仅使用任务 1 所述未跟踪开发证书。

- [ ] **步骤 1：启动最小应用编排**

仅在用户提供了本地开发证书、基础设施已启动且用户授权启动容器后运行：

```powershell
docker compose -f docker-compose.app.yml up -d --build ai-service ai-runtime-proxy backend
```

预期：三个容器启动；`docker compose ps` 中 `ai-service` 显示 healthcheck 通过；宿主机没有 `8001` 或 `8443` published ports。

- [ ] **步骤 2：验证宿主端口没有 Runtime 明文入口**

运行：

```powershell
Test-NetConnection -ComputerName 127.0.0.1 -Port 8001 -InformationLevel Quiet
Test-NetConnection -ComputerName 127.0.0.1 -Port 8443 -InformationLevel Quiet
```

预期：两条均为 `False`。这只证明宿主端口闭合，不替代 mTLS 认证验证。

- [ ] **步骤 3：验证无客户端证书的握手失败**

在 `runtime-mtls` 网络临时容器中运行。先读取 Compose 实际生成的 network name，避免假定项目名：

```powershell
$runtimeMtlSNetwork = docker compose -f docker-compose.app.yml config --format json | ConvertFrom-Json | Select-Object -ExpandProperty networks | Get-Member -MemberType NoteProperty | Where-Object Name -Match 'runtime-mtls' | Select-Object -ExpandProperty Name
docker run --rm --network $runtimeMtlSNetwork curlimages/curl:8.10.1 `
  --fail https://ai-runtime-proxy:8443/health/ready
```

预期：非零退出；错误为 TLS 验证或客户端证书缺失。命令不得添加 `-k` / `--insecure`。若 Docker Compose 输出的 network key 不是 Docker 实际 network 名，改为 `docker network ls --format '{{.Name}}' | Select-String 'runtime-mtls'` 取得唯一匹配项，再执行同一 curl 命令。

- [ ] **步骤 4：验证 Gateway mTLS readiness 成功**

运行：

```powershell
docker compose -f docker-compose.app.yml exec backend /app/server-health-check
```

实施时在现有二进制没有该 CLI 的情况下，改用已启动 Gateway 的 `/api/monitor/health` 请求并验证 `FastAPI` 为 `UP`；不要为此临时添加未计划的 health CLI。预期：Gateway 经 client certificate 成功得到 Runtime `/health/ready` 的 200。

- [ ] **步骤 5：验证业务请求经 TLS 到达 FastAPI 但不调用真实 LLM**

使用 Gateway 中已有 FastAPI client 发起一个缺少必填字段的 `POST /workflow/run`，或调用对应受保护 Gateway route 并传入已知无效 body。预期：收到 FastAPI `422`，而不是 TLS handshake、401、502 或真实 LLM 调用。记录响应 status，不记录请求中的 `llm_config`。

- [ ] **步骤 6：验证 SSE 不被代理缓冲**

执行已有 Chat/RAG/Agent 的 mock 下游集成路径（不传真实 provider key），断开浏览器或 HTTP client context。预期：Gateway 观察到取消，Nginx 不聚合 token/metadata 帧；若当前 Compose 环境无法注入 mock FastAPI route，则将此项记录为环境限制，仍完成 Go `pkg/fastapi` SSE mTLS 单元测试。

- [ ] **步骤 7：停止本轮启动的应用容器**

仅停止本任务启动的指定服务，不删除卷、网络或用户既有基础设施：

```powershell
docker compose -f docker-compose.app.yml stop backend ai-runtime-proxy ai-service
```

预期：三个应用容器停止，基础设施保持不变。若用户需要保留运行环境，不执行此步骤。

### 任务 9：完成跨服务回归与人工安全核对

**文件：**
- 不创建或修改产品文件。

- [ ] **步骤 1：运行 Go 静态检查、测试和构建**

运行：

```powershell
gofmt -l ai-workspace-backend
go -C ai-workspace-backend vet ./...
go -C ai-workspace-backend test ./...
go -C ai-workspace-backend build ./...
```

预期：`gofmt -l` 对本次触及的 Go 文件无输出；其余三条退出 `0`。若仓库既有未格式化文件导致全目录 `gofmt -l` 有输出，记录精确文件清单，不对范围外文件执行 `gofmt -w`。

- [ ] **步骤 2：运行 AI Runtime 冻结依赖、测试和路由 smoke**

运行：

```powershell
uv run --directory ai-service python -m unittest discover -s tests
uv run --directory ai-service python -c "import main; print('routes:', len(main.app.routes))"
```

预期：测试通过，导入成功；对路由输出做补充检查，确认包含 `/health/live`、`/health/ready`，不包含旧 `/health`。

- [ ] **步骤 3：运行 Web 回归检查**

运行：

```powershell
pnpm --dir ai-workspace-web run openapi:check
pnpm --dir ai-workspace-web exec vue-tsc --noEmit
pnpm --dir ai-workspace-web test
pnpm --dir ai-workspace-web build
```

预期：全部退出 `0`。本工作包没有修改 Web；这些命令用于证明公开浏览器契约未被 Runtime 内部边界改变。

- [ ] **步骤 4：执行源码安全禁令扫描**

运行：

```powershell
git grep -nE -- 'InsecureSkipVerify:[[:space:]]*true|http://ai-service:8001|http://localhost:8001|/health"'
git grep -n -- 'ssl_verify_client on' -- ai-runtime-proxy/nginx.conf
git grep -n -- 'proxy_pass http://127.0.0.1:8001' -- ai-runtime-proxy/nginx.conf
```

预期：第一条不命中生产 Runtime 调用与旧 health 路由；第二、三条各命中一行。若第一条命中范围外测试 fixture，确认该 fixture 未成为生产配置后记录，不删除无关测试。

- [ ] **步骤 5：检查 diff、秘密与配置一致性**

运行：

```powershell
git diff --check
git status --short
git diff -- .gitignore .env.example ai-service/.env.example docker-compose.app.yml ai-runtime-proxy ai-workspace-backend ai-service docs/operations
```

预期：无 whitespace error；状态只包含本计划文件及先前已确认规格；diff 不含 PEM、private key、真实 `.env` 或真实 token。检查 `docker-compose.app.yml` 后确认 `ai-service` 没有 `ports:`，proxy 没有 `ports:`，Gateway 使用三个只读 secrets。

## 规格覆盖自检

| 已确认规格要求 | 计划任务 |
|---|---|
| Runtime host port 闭合、仅 proxy 转发 | 任务 2、任务 7、任务 8 步骤 2。 |
| Gateway client certificate、CA、server name、拒绝 HTTP 和跳过校验 | 任务 3、任务 4。 |
| JSON、SSE、health 共用受控 TLS transport | 任务 4。 |
| 保留 request ID、traceparent、超时和结构化错误 | 任务 4 回归测试。 |
| `live`/`ready` 分层、无跨容器明文 health | 任务 6、任务 7。 |
| Docker secrets、没有仓库证书 | 任务 1、任务 7。 |
| 双 CA trust bundle 和轮换/回滚 | 任务 1 运维手册。 |
| 无客户端证书失败、认证调用成功、422 验证、SSE 验证 | 任务 4、任务 8。 |
| Go/Web/AI 回归与 diff 检查 | 任务 9。 |

计划没有引入额外数据表、公开 API 字段、SSE 帧字段、FastAPI 业务鉴权逻辑、CI 变更或证书自动签发。所有新增类型与方法签名在相应任务中定义，后续任务使用同名 `FastAPITLSConfig`、`RuntimeHealthChecker`、`newClient` 和 `runtime_ready`。

## 执行交接

计划已完成并保存到 `docs/superpowers/plans/2026-07-28-ai-runtime-mtls-boundary-implementation.md`。两种执行方式：

1. **子代理驱动（推荐）**：每个任务调度一个新的子代理，任务间进行审查与验证。
2. **内联执行**：在当前会话中按任务批次执行，并在涉及 Compose、Dockerfile、证书路径和 `.env.example` 前先取得用户红线授权。
