# AI Runtime mTLS 运维指南

## 网络边界

Go Gateway 仅通过 `https://ai-runtime-proxy:8443` 访问 AI Runtime。Nginx proxy 验证 Gateway 客户端证书后，经共享网络命名空间的 `127.0.0.1:8001` 转发给 FastAPI。

- 不发布 FastAPI 的 `8001` 端口。
- 不发布 proxy 的 `8443` 端口。
- `runtime-mtls` 为 Compose internal network，仅连接 Gateway 与 Runtime proxy。
- `/health/live` 仅供 AI Service 容器本地 Docker health check 使用；Gateway 仅访问 `/health/ready`。

## Secret 路径

Compose 从根目录 `.env` 读取下列文件路径，并以只读 Docker secret 挂载：

| 环境变量 | 用途 | 容器路径 |
| --- | --- | --- |
| `AI_RUNTIME_CA_FILE` | 信任 CA bundle | `/run/secrets/ai_runtime_ca` |
| `AI_RUNTIME_SERVER_CERT_FILE` | Runtime proxy 服务端证书 | `/run/secrets/ai_runtime_server_cert` |
| `AI_RUNTIME_SERVER_KEY_FILE` | Runtime proxy 服务端私钥 | `/run/secrets/ai_runtime_server_key` |
| `GATEWAY_CLIENT_CERT_FILE` | Gateway 客户端证书 | `/run/secrets/gateway_client_cert` |
| `GATEWAY_CLIENT_KEY_FILE` | Gateway 客户端私钥 | `/run/secrets/gateway_client_key` |

本地开发可将文件放在被 Git 忽略的 `certs/dev/` 下。不得提交 CA、证书、私钥或包含其内容的 `.env` 文件，也不得将 secret 复制进镜像层。

证书要求：

- 服务端证书的 SAN 必须包含 `ai-runtime-proxy`。
- Gateway 客户端证书必须具备 client-auth 用途。
- CA bundle 必须同时被 Gateway 的 Root CA 和 Nginx 的 client CA 使用。
- 最低 TLS 版本为 TLS 1.2。

## 证书轮换

采用双 CA bundle 轮换，避免信任链切换窗口：

1. 将旧 CA 与新 CA 合并为 bundle，并部署到 Gateway 与 Runtime proxy。
2. 使用新 CA 签发并部署 Runtime proxy 服务端证书，验证 Gateway 的 mTLS readiness。
3. 使用新 CA 签发并部署 Gateway 客户端证书，验证 JSON、SSE 与 readiness 调用。
4. 确认旧证书不再被使用后，从 bundle 移除旧 CA。

每一步都应先在非生产环境验证证书链、SAN 和 client-auth 用途，再滚动更新容器。

## 故障回滚

TLS 握手或证书校验失败时，仅恢复上一版可用的 CA bundle 或证书文件后重新部署相关容器。不得将 Gateway 回退到 HTTP、不得启用 `InsecureSkipVerify`，也不得重新发布 `8001` 或 `8443` 端口。
