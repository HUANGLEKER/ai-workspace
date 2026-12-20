# AI Runtime mTLS 代理

[项目目录](../docs/README.md) · [编码约束](AGENTS.md) · [证书运维](../docs/operations/ai-runtime-mtls.md)

此层是 Gateway 与 Runtime 之间的 TLS 边界，不是独立业务服务，也不替代 JWT/RBAC。镜像由 [Dockerfile](Dockerfile) 将 [nginx.conf](nginx.conf) 复制到固定 digest 的 `nginx:1.30.9-alpine3.24`，以非 root `nginx` (uid 101) 运行（开启 `server_tokens off`，使用 `/tmp/*` 临时与 PID 路径）。

## 请求路径与配置

Gateway → HTTPS ai-runtime-proxy:8443 → 客户端证书校验 → HTTP 127.0.0.1:8001。Compose 的代理使用 network_mode: service:ai-service，DNS alias 在 AI 服务的 runtime-mtls 网络上。AI 容器重建时应同时重建代理以重新绑定网络命名空间。

| 配置 | 当前值/目的 |
|---|---|
| TLS | TLS 1.2/1.3，ssl_verify_client on，verify_depth 2 |
| 证书 | /run/secrets 下的 CA、server cert/key；由 Compose 只读挂载 |
| SSE | proxy_buffering off、proxy_request_buffering off |
| 超时 | 常规代理 read/send 180s，/embedding/build 读取 310s 且禁止切换上游重试，/eval/run 读写 610s 且禁止切换上游重试 |
| 请求大小 | 64m；完整链路还受 Web nginx 50m 与业务上传校验限制 |
| 上下文 | 转发 X-Request-ID、traceparent 与代理头 |
| /health/live | 代理返回 404，本地 Runtime 存活探测仍可用 |
| /health/ready | 经证书校验转发 Runtime 就绪探测 |

8001/8443 默认都不发布到宿主机。Web nginx 是另一层，负责 SPA 与 /api 转发，不能混淆两个配置。

## 验证与发布

项目根目录运行，以下检查现有容器，不会修改配置：

```powershell
docker exec ai-workspace-ai-runtime-proxy nginx -t
docker exec ai-workspace-backend wget -q -O - --ca-certificate=/run/secrets/ai_runtime_ca --certificate=/run/secrets/gateway_client_cert --private-key=/run/secrets/gateway_client_key https://ai-runtime-proxy:8443/health/ready
```

`nginx -t` 必须能读取有效证书，单独启动无 secret 的裸镜像不能完成这一检查。代理镜像已配置 `nc -z 127.0.0.1 8443 || exit 1` Docker HEALTHCHECK，仅探测监听端口存活，不代表上游已就绪。还需验证带证书正常、不带证书被拒绝（400）、`/health/live` 被隔离（404）、SSE 实时到达与取消，以及 request/trace ID 传播。

修改 nginx.conf 要重建代理镜像再部署；修改证书后重新部署相关进程，不能假定文件更新会自动重新加载。命令与项目名见 [部署指南](../docs/operations/deployment.md)。

## 故障定位

- 证书加载失败：检查只读 secret 路径、证书和私钥配对，不输出私钥。
- 证书验证失败：检查有效期、CA、SAN=ai-runtime-proxy 和 client-auth 用途；禁止 insecure 跳过验证。
- 502/连接拒绝：检查 AI 容器存活、8001 监听和共享网络命名空间，不能改成公网直连 Runtime。
- ready 503：检查 Runtime 必需配置；ready 200 不证明真实模型调用成功。
- 流式输出滞后：同时检查此配置、Web nginx 和浏览器 fetch parser，核对超时与禁缓冲。
