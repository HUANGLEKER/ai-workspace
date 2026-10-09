# 运维文档

[总目录](../README.md)

- [Docker 部署与更新](deployment.md)：项目识别、配置、首次启动、应用更新、验证与回滚。
- [Go 构建代理](go-build-proxy.md)：依赖下载代理的构建参数。
- [Runtime mTLS](ai-runtime-mtls.md)：网络边界、证书要求、挂载与轮换。
- [Runtime 代理维护](../../ai-runtime-proxy/README.md)：nginx 具体配置、故障定位和验证。
- [数据与索引](../../database/README.md)：持久化、备份与一致性。
- [数据库迁移](../../ai-workspace-backend/migrations/README.md)：版本、dirty 和升级约束。

基础设施定义在 [docker-compose.infra.yml](../../docker-compose.infra.yml)，应用定义在 [docker-compose.app.yml](../../docker-compose.app.yml)。不要用删除卷或修改密码变量代替故障恢复。
