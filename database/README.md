# 数据与基础设施层

[文档目录](../docs/README.md) · [部署](../docs/operations/deployment.md)

本目录保留数据库初始化资源，不是独立应用服务。服务配置在仓库根 Compose，业务 model/repository 和迁移在 Gateway。

| 存储 | 用途 | 恢复关注点 |
|---|---|---|
| MySQL | 用户、资源定义、文档/记忆元数据、运行与审计事实 | schema 版本、deleted milli、归属、模型 key 密文及解密密钥 |
| MinIO | 上传文件和知识库原文 | 对象与 MySQL 文件记录对应，凭据/bucket 配置一致 |
| Redis | 缓存、限流及运行相关辅助状态 | DB 使用与业务配置，不能把缓存当持久化业务事实 |
| ChromaDB | 文档向量、Memory 向量 | 活动版本、用户隔离、Embedding 模型一致性 |
| MeiliSearch | 关键词索引 | 与文档版本及删除操作一致 |
| Neo4j（可选） | Graph RAG 索引 | 可降级，元数据事实仍由 MySQL 保存 |

卷名、端口与镜像以 [infra Compose](../docker-compose.infra.yml) 为准。更换 Compose 项目名可能产生不同命名卷，看似数据丢失；更新应用时保持项目名，不删除卷。

## 初始化与升级

新卷使用 [sql/init.sql](sql/init.sql)，过程见 [初始化说明](sql/README.md)。已有库使用 [版本迁移](../ai-workspace-backend/migrations/README.md)，不能重复导入快照。schema 变更同时更新 model、repository、up/down、init.sql 和测试契约。

备份应覆盖数据库、对象、配置和解密所需密钥，存放仓库外。索引重建应基于原文与当前元数据，核对 active_versions；更换 Embedding 模型后不能混用旧向量。

删除知识库/文档清理向量和关键词，禁用记忆即使索引清理失败也由 MySQL 过滤阻止召回。恢复后必须验证检索与当前状态一致，而非只检查各进程存活。

## 目录名称

本目录原名 ai-workspace，现按数据库资源职责改为 database。历史设计与已发布迁移注释中的旧路径指向本目录，历史 SQL 不因目录重命名改写。目录移动不改变数据库名称、对象存储 bucket、Compose 项目名或数据卷。
