# Go Gateway 使用与维护

[项目目录](../docs/README.md) · [编码约束](AGENTS.md)

Gateway 负责 JWT/RBAC、归属、业务事务、文件、限流、审计及 Runtime 代理。handler 处理协议，service 编排，repository 访问 MySQL，model 映射数据表，pkg 封装基础设施；入口是 [cmd/server/main.go](cmd/server/main.go)。

## 运行前提

Go 版本见 [go.mod](go.mod)。准备 MySQL、Redis、MinIO，以及证书有效且可达的 Runtime mTLS 入口。[config.yaml](config.yaml) 用于本机，[config.docker.yaml](config.docker.yaml) 用于容器；两者都要求 HTTPS Runtime，不能直接把地址改成 HTTP :8001。

本机进程不会自动解析 Compose 的服务 DNS，也不能访问未发布的 8443。默认整栈请用 [Docker 部署](../docs/operations/deployment.md)；本机开发必须另行准备内网可达、名称与 SAN 匹配的 mTLS 端点和本地证书路径，不关闭校验。

在本目录、配置就绪后：

```bash
go run ./cmd/server -config config.yaml
```

环境覆盖由 [internal/config](internal/config/) 定义。不要把真实 DSN、JWT 或模型 key 写入文档；根 `.env` 是 Compose 输入，不会自动成为普通 Go 进程的环境。

## 数据和业务维护

启动服务不迁移数据库。升级先按 [迁移说明](migrations/README.md) 检查版本与 dirty 状态。最终容器只包含 server，不包含 Go 编译器或 migrate CLI，迁移须在具备源码/工具链及目标连接配置的受控环境执行。

- 私有资源由 repository 校验，包括父资源到子消息/用例的归属；管理员不自动绕过私有资源。
- Conversation repository 管回退、删除和摘要快照。删除分支的迟到生成不能重新落库。
- Team 步骤和终态事务保存；Evaluation 从所属目标建快照并校验结果集合；可靠 Workflow 使用 operation、checkpoint 与 fencing。
- FastAPI 客户端集中于 [pkg/fastapi](pkg/fastapi/)，传播 request/trace ID。普通调用有限重试，可靠 operation 使用 PostForDataOnce。
- 敏感字段不进日志；模型 key 加密落库；业务日志失败不能覆盖原业务结果。

## 验证

```bash
gofmt -l .
go vet ./...
go test ./...
go build ./...
```

存活接口 GET /health 返回 UP 不代表模型和所有依赖已完成业务验收。通过登录后的系统监控、mTLS ready 和测试业务检查依赖。排查从结构化 request ID 开始，区分授权失败、MySQL/schema 错误、TLS 错误和 Runtime 业务失败。不要以 force migration 或禁用 TLS 绕过问题。

外部 API 改动同步 [OpenAPI](../openapi/README.md)、Web 与 SDK；schema 改动同步 migration/init.sql，具体矩阵见根代理指南。
