# Gateway 数据库迁移

[Gateway](../README.md) · [初始化快照](../../database/sql/README.md)

本目录按编号成对维护 up/down SQL；执行入口是 [cmd/migrate/main.go](../cmd/migrate/main.go)，封装见 [internal/migration](../internal/migration/)。HTTP server 不自动迁移，最终 server 容器不含迁移 CLI。

## 版本检查和升级

以下从 ai-workspace-backend 目录执行，前提是 config.yaml 或环境覆盖指向正确目标且已完成备份：

```bash
go run ./cmd/migrate -config config.yaml -path migrations -action version
# 核对版本、dirty=false 和待应用 SQL 后，才执行升级
go run ./cmd/migrate -config config.yaml -path migrations -action up
```

配置加载可能依赖环境；不要把 DSN 密码放到命令参数或终端输出。初始无迁移版本时 version 可能返回无版本错误，不应据此认定库为空。先检查真实表结构。

- 空库可按 migration 链初始化；Compose 新卷已通过 init.sql 建库时，先核对快照与版本基线，避免重复 DDL。
- dirty=true 表示迁移未干净完成，先查实际执行到哪一步和备份恢复方案；不能用 force 掩盖半完成结构。
- force 只改迁移版本标记，不执行或回滚 SQL。只有准确确认库结构对应版本后才可使用。
- down 会尝试回退全部迁移，不是“撤销最后一个”；steps 为受控步数，回退仍可能丢数据。先审 SQL 和兼容性，不在普通部署中自动执行。

## 新增迁移

在现有最大编号后新增同名 up/down，不修改已发布脚本。同步 model、repository、初始化快照、消费者与测试。列类型、索引、软删唯一约束、JSON 和中文编码都需实际 MySQL 验证。

数据库变更的回滚可能无法恢复已删除数据；应用镜像回滚和数据库回滚必须分别设计。先在隔离库测试升级与必要的回退，再部署到目标环境。


2026-10 更新：新增 000015_nullable_llm_usage，保留已有数据并允许 llm_call_log 的 token/cost 与 chat_message、rag_message 的 token_count 为 NULL。部署前核对迁移版本、备份并显式升级；不要重跑 init.sql。down 将 NULL 转为零，会丢失“未采集”语义。公开日志与消息字段可空，成本汇总增加 unknownCalls；SDK/客户端必须保留 null，不能转成零。Memory 抽取禁止公共 llm_config，工作流嵌套资源与凭据只在内部执行请求传递。

## 000016_conversation_reply_link

[升级](000016_conversation_reply_link.up.sql) 仅为 chat_message 和 rag_message 追加可空 reply_to_message_id。版本 15 且 dirty=false 的库备份后执行 `go run ./cmd/migrate -config config.yaml -path migrations -action steps -steps 1`。核对版本 16、dirty=false、两列均为可空 BIGINT 和原消息行数。既有回答缺少可靠关联，仅支持查看和删除，不进行推测性回填。

两个 ALTER TABLE 分别提交。中断时先核对两表实际结构和迁移状态。[降级](000016_conversation_reply_link.down.sql) 会永久丢失新回答关联。仅回滚应用时保留可空列即可。
