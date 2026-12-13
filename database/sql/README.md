# MySQL 初始化快照

[数据层](../README.md) · [迁移说明](../../ai-workspace-backend/migrations/README.md)

[init.sql](init.sql) 由 infra Compose 只读挂载到 MySQL 的初始化目录，仅在数据目录首次为空时执行。它包含表结构和初始化数据，不是对已有库反复执行的升级脚本。

## 修改要求

- 与 Gateway model/repository、migration up/down 和测试保持一致；按 utf8mb4 保存中文，检查种子数据编码。
- 保持 deleted=0 有效、非零毫秒软删除约定及相关唯一键；保留 MySQL JSON 列类型。
- 不加入真实用户数据、API key 或数据库导出。初始化管理员需按应用要求改密，不将示例凭据当生产配置。
- 用隔离空库验证完整初始化，用已有版本测试库验证增量迁移；两条路径都应达到预期结构。

当前快照不建立 migration 的 schema_migrations 版本记录。初始化完成不等于已声明迁移基线；由维护者比对全部已应用结构后建立准确基线，不能盲目从 000001 再次建表，也不能仅按最大文件序号 force。

重启容器不会更新已有库的表；需要升级时使用显式迁移。禁止为触发初始化而删除用户数据卷。


2026-10 更新：新增 000015_nullable_llm_usage，保留已有数据并允许 llm_call_log 的 token/cost 与 chat_message、rag_message 的 token_count 为 NULL。部署前核对迁移版本、备份并显式升级；不要重跑 init.sql。down 将 NULL 转为零，会丢失“未采集”语义。公开日志与消息字段可空，成本汇总增加 unknownCalls；SDK/客户端必须保留 null，不能转成零。Memory 抽取禁止公共 llm_config，工作流嵌套资源与凭据只在内部执行请求传递。

## 000016 消息关联

新库的 chat_message 与 rag_message 包含可空 BIGINT 列 reply_to_message_id。既有库按 [迁移说明](../../ai-workspace-backend/migrations/README.md) 显式升级。旧记录保持 NULL，不根据时间顺序推断问题归属。
