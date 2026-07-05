# Backend Migration Toolchain 实现计划

> **面向 AI 代理的工作者：** 必需子技能：使用 superpowers:subagent-driven-development（推荐）或 superpowers:executing-plans 逐任务实现此计划。步骤使用复选框（`- [ ]`）语法来跟踪进度。

**目标：** 为 Go 后端引入可控的 SQL migration 工具链，并把 v2 架构边界落到目录、命令和文档中。

**架构：** 新增 `internal/migration` 包封装 golang-migrate，`cmd/migrate` 作为独立 CLI 复用 `config.yaml` 的 DSN。迁移文件放在 `ai-workspace-backend/migrations/`，服务启动不自动改库，schema 变更由 Makefile 显式执行。

**技术栈：** Go、golang-migrate、MySQL、Makefile、SQL migrations。

---

### 任务 1：migration 包

**文件：**
- 创建：`ai-workspace-backend/internal/migration/migration_test.go`
- 创建：`ai-workspace-backend/internal/migration/migration.go`

- [ ] **步骤 1：编写失败测试**

```go
func TestFileSourceURLUsesSlashPath(t *testing.T) {
	got := FileSourceURL(filepath.Join("migrations"))
	if got != "file://migrations" {
		t.Fatalf("FileSourceURL() = %q", got)
	}
}
```

- [ ] **步骤 2：运行测试验证失败**

运行：`cd ai-workspace-backend && go test ./internal/migration`
预期：FAIL，提示 package 或函数未定义。

- [ ] **步骤 3：实现最小 migration 包**

```go
func FileSourceURL(path string) string {
	return "file://" + filepath.ToSlash(path)
}
```

- [ ] **步骤 4：运行测试验证通过**

运行：`cd ai-workspace-backend && go test ./internal/migration`
预期：PASS。

### 任务 2：CLI 与依赖

**文件：**
- 创建：`ai-workspace-backend/cmd/migrate/main.go`
- 修改：`ai-workspace-backend/go.mod`
- 修改：`ai-workspace-backend/go.sum`

- [ ] **步骤 1：接入 golang-migrate**

运行：`cd ai-workspace-backend && go get github.com/golang-migrate/migrate/v4@latest`

- [ ] **步骤 2：实现 `cmd/migrate`**

支持参数：`-config`、`-path`、`-action`、`-steps`、`-version`。

- [ ] **步骤 3：运行 CLI 帮助**

运行：`cd ai-workspace-backend && go run ./cmd/migrate -h`
预期：显示参数帮助。

### 任务 3：SQL migration 基线与 Makefile

**文件：**
- 创建：`ai-workspace-backend/migrations/000001_init.up.sql`
- 创建：`ai-workspace-backend/migrations/000001_init.down.sql`
- 修改：`ai-workspace-backend/Makefile`

- [ ] **步骤 1：复制当前 init.sql 为基线 up migration**

`000001_init.up.sql` 与 `ai-workspace/sql/init.sql` 保持一致，作为全量初始化基线。

- [ ] **步骤 2：编写 down migration**

按依赖反向 `DROP TABLE IF EXISTS ...;`，覆盖 init.sql 中所有表。

- [ ] **步骤 3：Makefile 增加命令**

新增 `migrate-up`、`migrate-down`、`migrate-force`、`migrate-version`。

### 任务 4：文档同步与验证

**文件：**
- 修改：`ai-workspace-backend/AGENTS.md`
- 修改：`ai-workspace-backend/CLAUDE.md`
- 修改：`README.md`
- 修改：`CLAUDE.md`
- 修改：`AGENTS.md`

- [ ] **步骤 1：更新数据库维护约定**

说明新增 schema 必须同步 model、repository、migration、init.sql。

- [ ] **步骤 2：运行验证**

运行：
```bash
cd ai-workspace-backend
gofmt -w internal/migration cmd/migrate
go test ./internal/migration
go vet ./...
```

预期：命令退出码为 0。
