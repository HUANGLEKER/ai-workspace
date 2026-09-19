# Runtime Proxy 编码代理指南

本目录受 [根指南](../AGENTS.md) 约束，AGENTS.md 与 CLAUDE.md 必须逐字一致。使用说明见 [README](README.md)，证书生命周期见 [运维指南](../docs/operations/ai-runtime-mtls.md)。

## 不可改变的边界

- 此层只做 nginx mTLS、请求上下文和 SSE 转发，不新增用户授权或业务数据库逻辑。
- 保持 ssl_verify_client on、可信 CA、合法 server/client 证书和 TLS 1.2 最低版本；禁止关闭证书验证解决连接错误。
- 维持 Compose 共享 AI 网络命名空间及 loopback:8001 上游，不发布 8001/8443 宿主端口绕过内网边界。
- 私钥/证书通过 Docker secrets 挂载，不 COPY 到镜像，不写入日志或仓库。证书轮换沿用双 CA 流程。
- /health/live 保持代理不可访问，ready 经 mTLS 转发。代理存活不等于 Runtime 或模型可用。
- SSE 保持禁响应/请求缓冲和现有超时语义；保持 X-Request-ID、traceparent 转发，不改 token/metadata 内容。

## 修改与验证

变更前核对 nginx.conf、Dockerfile、根 docker-compose.app.yml、Gateway pkg/fastapi 与两份配置、Runtime main.py 及 Web nginx.conf。新增限制要核对完整链路上传和流超时，不只验证本层。

配置行为变更先准备能复现的验证：nginx -t、合法 mTLS ready、无客户端证书拒绝、live 隔离、实际 SSE 增量/取消与上下游追踪。不能使用 curl -k 或 InsecureSkipVerify。

完成后更新 README/运维文档，按根部署要求构建并更新受影响容器。AI 重建需同时处理共享网络的代理；沿用项目名和数据卷。仅文档变更执行配对一致性、引用、过时描述和 git diff --check。报告实际执行结果，不能把示例命令当作已验证。
