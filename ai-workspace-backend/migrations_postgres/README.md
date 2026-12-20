# PostgreSQL 18 业务库迁移说明

本目录维护 Go Gateway 业务库（PostgreSQL 18 `workspace_core`，schema `core`）的 `golang-migrate` 迁移脚本，驱动统一使用 `pgx5://`（不引入 `lib/pq`）。历史 MySQL 迁移链与 `database/sql/init.sql` 已于 P8 退役。

## 目录结构

- `000001_init_core.up.sql` / `000001_init_core.down.sql`：48 张核心业务表基线，包含 11 个复合唯一约束、带表名前缀的索引、可空 LLM usage/cost、`reply_to_message_id`、UTF-8 种子数据及 Identity Sequence 校正。
- `000002_core_review`：新增大小写不敏感唯一索引、每日用量缺失数，并保护迁移元数据。回退保留权限保护。请按[部署指南](../../docs/operations/deployment.md)设置 MIGRATION_DATABASE_DSN 和 PGPASSWORD。独立新库快照见 [init_postgres.sql](../../database/sql/init_postgres.sql)；请勿对已有库重复执行初始化 SQL。
- `000003_memory_revision_and_chunk_offsets`：为 `memory_item` 新增 `revision BIGINT NOT NULL DEFAULT 1`、为 `memory_embedding_task` 新增 `revision BIGINT NOT NULL DEFAULT 0`，并将 `kb_chunk_metadata.start_offset`/`end_offset` 调整为可空 `INTEGER`，用于 Memory 版本化索引保护与未知切片偏移标记。

## 执行方式

服务启动时不会自动执行迁移。生产运行账号 `core_app` 无 DDL 权限，迁移须由独立 `core_migrator` 账号在受控环境显式运行：

```bash
cd ai-workspace-backend

# 查看当前版本与 dirty 状态
go run ./cmd/migrate -action version

# 执行全部未应用的迁移（默认使用 migrations_postgres）
go run ./cmd/migrate -action up

# 前进或回退指定步数
go run ./cmd/migrate -action steps -steps 1
go run ./cmd/migrate -action steps -steps -1
```

## 变更约束

- 在现有最大编号后新增同名 `.up.sql` / `.down.sql`，不改写已发布迁移。
- Schema 变更同步 `internal/model/`、`internal/repository/`、`database/sql/init_postgres.sql` 与相关测试（含 `internal/migration/migration_test.go` 的 48 表一致性校验）。
- 软删除列 `deleted` 保持毫秒时间戳约定（`0` 为有效，非零为删除时间）；可重建唯一约束须包含 `deleted` 维度。
- 遇到 `dirty=true` 时先人工核对实际 schema 状态，再决定修复策略，不要盲目执行 `-action force`。
