# Compose 本地密钥注入修复设计

## 背景

`ai-workspace-backend` 使用 release 模式启动。安全校验要求 JWT 密钥与字段加密密钥分别不少于 32 位，且禁止默认 MinIO 凭据。当前 `config.docker.yaml` 将这些字段留空，`docker-compose.app.yml` 又未注入覆盖值，导致后端持续重启。

## 目标

- 后端容器在 release 模式下通过安全配置校验并稳定运行。
- 真实密钥仅保存在本机根目录 `.env`，不得提交。
- 提供可复制的 `.env.example`，但不包含可工作的真实密钥。
- 应用与基础设施 Compose 共用同一套 MinIO 凭据。
- 不修改已有 MySQL 数据卷账户，继续使用当前本地开发密码连接。

## 设计

根目录 `.env` 保存 `APP_JWT_SECRET`、`APP_SECURITY_SECRET_KEY`、`MYSQL_ROOT_PASSWORD`、`MINIO_ROOT_USER` 与 `MINIO_ROOT_PASSWORD`。JWT、加密密钥和 MinIO 凭据使用随机强值生成；MySQL 密码保留现有数据卷的 `123456`。

`docker-compose.app.yml` 在 backend 服务的 `environment` 中显式映射：

- `APP_JWT_SECRET`
- `APP_SECURITY_SECRET_KEY`
- `APP_DATABASE_DSN`
- `APP_MINIO_ACCESS_KEY`
- `APP_MINIO_SECRET_KEY`

其中 DSN 由 Compose 使用 `MYSQL_ROOT_PASSWORD` 组合，MinIO 应用凭据复用基础设施的 root 凭据。`docker-compose.infra.yml` 的 MySQL 与 MinIO 改为读取根目录 `.env`，健康检查同步读取 MySQL 密码。

根目录 `.env.example` 只提供变量说明和非工作占位符，不提供默认密钥。

## 启动与验证

1. 生成本地 `.env`。
2. 重新创建 MinIO，使新凭据生效。
3. 重新创建 backend。
4. 检查 backend 不再重启，日志无密钥校验或连接错误。
5. 请求 `GET http://localhost:8080/health`，确认成功。
6. 运行 `docker compose config`，确认变量均有值但不在报告中输出具体密钥。

## 风险与回滚

MinIO root 凭据变化只影响认证，不删除持久化对象数据。若启动失败，可恢复旧 `.env` 并重新创建 MinIO。MySQL 密码不轮换，因此不会影响已有数据卷登录。
