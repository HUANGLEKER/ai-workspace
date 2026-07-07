# Sprint 18B/18C Docker 与数据库硬化实现计划

> **面向 AI 代理的工作者：** 必需子技能：使用 superpowers:subagent-driven-development（推荐）或 superpowers:executing-plans 逐任务实现此计划。步骤使用复选框（`- [ ]`）语法来跟踪进度。

**目标：** 修复 Docker Compose v5 网络标签漂移导致的重建失败，并保证 Go 后端 MySQL 连接与种子数据统一使用 utf8mb4，避免中文种子数据乱码。

**架构：** Compose 显式使用 `ai-workspace-net` 网络 key，让 infra/app 两个 compose 文件在 Docker Compose v5 下生成一致网络标签。Go 配置加载后统一规范化 MySQL DSN，缺失 `charset` 时自动追加 `utf8mb4`；已有乱码种子数据通过 `000008` 数据修复迁移收敛。

**技术栈：** Docker Compose v5、Go config/viper、golang-migrate、MySQL utf8mb4。

---

### 任务 1：Sprint 18B Docker Compose 网络硬化

**文件：**
- 修改：`docker-compose.infra.yml`
- 修改：`docker-compose.app.yml`

- [x] **步骤 1：复现网络标签问题**

运行：`docker compose -f docker-compose.infra.yml up -d`

预期：在 Docker Compose v5 下可出现 `network ai-workspace-net was found but has incorrect label`。

- [x] **步骤 2：最小修复**

将 `networks.default.name` 改为显式 `networks.ai-workspace-net.name`，并让每个服务声明 `networks: [ai-workspace-net]`。

- [x] **步骤 3：验证基础设施重建**

运行：`docker compose -f docker-compose.infra.yml up -d`

预期：MySQL、Redis、MinIO、ChromaDB、MeiliSearch 均启动。

- [x] **步骤 4：验证应用重建**

运行：`docker compose -f docker-compose.app.yml up -d --build`

预期：backend、ai-service、web 镜像构建成功，容器启动。

### 任务 2：Sprint 18C MySQL utf8mb4 与种子数据修复

**文件：**
- 修改：`ai-workspace-backend/internal/config/config.go`
- 创建：`ai-workspace-backend/internal/config/config_test.go`
- 创建：`ai-workspace-backend/migrations/000008_fix_seed_utf8_mojibake.up.sql`
- 创建：`ai-workspace-backend/migrations/000008_fix_seed_utf8_mojibake.down.sql`

- [x] **步骤 1：编写失败测试**

```go
func TestNormalizeMySQLDSNAddsUTF8MB4Charset(t *testing.T) {
	got := NormalizeMySQLDSN("root:123456@tcp(localhost:3306)/ai_workspace?parseTime=True&loc=Local")
	if got != "root:123456@tcp(localhost:3306)/ai_workspace?charset=utf8mb4&loc=Local&parseTime=True" {
		t.Fatalf("dsn = %q", got)
	}
}
```

运行：`go test ./internal/config -run TestNormalizeMySQLDSN -count=1`

预期：FAIL，`NormalizeMySQLDSN` 未定义。

- [x] **步骤 2：最小实现**

在 `config.Load` 完成 `viper.Unmarshal` 后调用 `NormalizeMySQLDSN`；当 DSN 缺失 `charset` 时追加 `charset=utf8mb4`，已有显式 charset 时保持不变。

- [x] **步骤 3：验证 config 测试**

运行：`go test ./internal/config -run TestNormalizeMySQLDSN -count=1`

预期：PASS。

- [x] **步骤 4：新增数据修复迁移**

新增 `000008_fix_seed_utf8_mojibake.up.sql`，设置 `SET NAMES utf8mb4` 并修复 `sys_user.nickname` 与系统 `agent_template` 中文描述 / prompt。`down.sql` 标记为不可逆数据修复。

- [x] **步骤 5：全量验证**

运行：

```bash
cd ai-workspace-backend
go test ./...
go vet ./...
make migrate-up

cd ../ai-workspace-web
pnpm run openapi:check
pnpm exec vue-tsc --noEmit
pnpm test
pnpm build
```

预期：全部通过，Docker 容器健康检查可访问。
