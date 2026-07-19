# Compose 本地密钥注入修复实现计划

> **面向 AI 代理的工作者：** 必需子技能：使用 superpowers:subagent-driven-development（推荐）或 superpowers:executing-plans 逐任务实现此计划。步骤使用复选框（`- [ ]`）语法来跟踪进度。

**目标：** 让 release 模式的 backend 通过安全配置校验，并使用本机 `.env` 安全连接现有 MySQL 与重新配置后的 MinIO。

**架构：** 根目录 `.env` 是本机唯一真实配置源，两个 Compose 文件读取同名变量；`config.docker.yaml` 保持空值以避免提交可工作密钥。`.env.example` 只描述必填变量。容器重建后以日志、容器状态和 `/health` 验证。

**技术栈：** Docker Compose、Go/Viper 环境变量覆盖、PowerShell、Git

---

## 文件结构

- 创建：`.env.example` — 可提交的 Compose 环境变量模板。
- 创建：`.env` — 本机随机强密钥，已被 `.gitignore` 忽略。
- 修改：`docker-compose.app.yml` — 向 backend 注入 Viper 可识别的环境变量。
- 修改：`docker-compose.infra.yml` — MySQL/MinIO 从根目录 `.env` 读取一致凭据。

### 任务 1：建立 Compose 配置契约

**文件：**
- 创建：`.env.example`
- 修改：`docker-compose.app.yml`
- 修改：`docker-compose.infra.yml`

- [ ] **步骤 1：执行失败验证，证明 backend 未收到必需变量**

运行：

```powershell
docker inspect ai-workspace-backend --format '{{range .Config.Env}}{{println .}}{{end}}' |
  Select-String 'APP_JWT_SECRET|APP_SECURITY_SECRET_KEY|APP_DATABASE_DSN|APP_MINIO_ACCESS_KEY|APP_MINIO_SECRET_KEY'
```

预期：无匹配输出；`docker logs ai-workspace-backend` 包含 JWT secret 校验失败。

- [ ] **步骤 2：创建非工作模板**

`.env.example` 内容：

```dotenv
APP_JWT_SECRET=replace-with-at-least-32-random-characters
APP_SECURITY_SECRET_KEY=replace-with-a-different-32-character-secret
MYSQL_ROOT_PASSWORD=replace-with-existing-mysql-root-password
MINIO_ROOT_USER=replace-with-random-minio-user
MINIO_ROOT_PASSWORD=replace-with-at-least-32-random-characters
```

- [ ] **步骤 3：向 backend 注入配置**

在 `docker-compose.app.yml` 的 backend 服务增加：

```yaml
environment:
  APP_JWT_SECRET: ${APP_JWT_SECRET:?APP_JWT_SECRET is required}
  APP_SECURITY_SECRET_KEY: ${APP_SECURITY_SECRET_KEY:?APP_SECURITY_SECRET_KEY is required}
  APP_DATABASE_DSN: root:${MYSQL_ROOT_PASSWORD:?MYSQL_ROOT_PASSWORD is required}@tcp(mysql:3306)/ai_workspace?charset=utf8mb4&parseTime=True&loc=Local
  APP_MINIO_ACCESS_KEY: ${MINIO_ROOT_USER:?MINIO_ROOT_USER is required}
  APP_MINIO_SECRET_KEY: ${MINIO_ROOT_PASSWORD:?MINIO_ROOT_PASSWORD is required}
```

- [ ] **步骤 4：同步基础设施凭据**

`docker-compose.infra.yml` 中 MySQL 与 MinIO 分别使用 `${MYSQL_ROOT_PASSWORD:?MYSQL_ROOT_PASSWORD is required}`、`${MINIO_ROOT_USER:?MINIO_ROOT_USER is required}`、`${MINIO_ROOT_PASSWORD:?MINIO_ROOT_PASSWORD is required}`；MySQL healthcheck 改为 `CMD-SHELL` 并读取容器环境变量。

- [ ] **步骤 5：验证 Compose 解析并提交**

运行：

```powershell
docker compose --env-file .env -f docker-compose.infra.yml config --quiet
docker compose --env-file .env -f docker-compose.app.yml config --quiet
git diff --check
```

预期：三个命令退出码均为 0。

提交：

```powershell
git add .env.example docker-compose.app.yml docker-compose.infra.yml
git commit -m "fix(compose): 注入后端安全配置"
```

### 任务 2：生成本机配置并恢复服务

**文件：**
- 创建：`.env`（不提交）

- [ ] **步骤 1：生成本机随机配置**

使用 `System.Security.Cryptography.RandomNumberGenerator` 生成 JWT、字段加密和 MinIO 密钥；MySQL 密码写入现有数据卷使用的 `123456`。生成后只输出变量是否存在及长度，不输出值。

- [ ] **步骤 2：重新创建 MinIO 和 backend**

运行：

```powershell
docker compose --env-file .env -f docker-compose.infra.yml up -d --force-recreate minio
docker compose --env-file .env -f docker-compose.app.yml up -d --force-recreate backend
```

预期：两个容器进入 running。

- [ ] **步骤 3：验证启动和健康检查**

运行：

```powershell
docker ps --filter name=ai-workspace-backend --format '{{.Status}}'
docker logs --tail 100 ai-workspace-backend
Invoke-RestMethod http://localhost:8080/health
```

预期：backend 不再重启；日志出现 MySQL、Redis、MinIO 和 FastAPI 初始化成功；健康接口返回成功。

- [ ] **步骤 4：确认工作树只包含预期提交内容**

运行：

```powershell
git status --short
git check-ignore .env
```

预期：工作树干净；`.env` 被 `.gitignore` 命中。
