-- ============================================================================
-- AI Workspace 数据库初始化脚本
-- 由 docker-compose.infra.yml 挂载到 MySQL 容器，仅在数据卷首次初始化时执行。
--
-- 维护约定：任何表结构变更必须同步更新本文件
-- （可用 docker exec ai-workspace-mysql mysqldump -uroot -p123456 --no-data ai_workspace 重新导出）。
--
-- 软删除约定：deleted BIGINT，0=未删除，非 0=删除时刻毫秒时间戳（GORM soft_delete milli 模式）；
-- sys_user/sys_role 的唯一键为 (username, deleted) / (role_code, deleted) 复合键，软删后可重建同名。
--
-- 默认种子数据：管理员 admin / 123456（bcrypt），角色 ROLE_ADMIN。
-- ============================================================================



/*!40101 SET @OLD_CHARACTER_SET_CLIENT=@@CHARACTER_SET_CLIENT */;
/*!40101 SET @OLD_CHARACTER_SET_RESULTS=@@CHARACTER_SET_RESULTS */;
/*!40101 SET @OLD_COLLATION_CONNECTION=@@COLLATION_CONNECTION */;
/*!50503 SET NAMES utf8mb4 */;
/*!40103 SET @OLD_TIME_ZONE=@@TIME_ZONE */;
/*!40103 SET TIME_ZONE='+00:00' */;
/*!40014 SET @OLD_UNIQUE_CHECKS=@@UNIQUE_CHECKS, UNIQUE_CHECKS=0 */;
/*!40014 SET @OLD_FOREIGN_KEY_CHECKS=@@FOREIGN_KEY_CHECKS, FOREIGN_KEY_CHECKS=0 */;
/*!40101 SET @OLD_SQL_MODE=@@SQL_MODE, SQL_MODE='NO_AUTO_VALUE_ON_ZERO' */;
/*!40111 SET @OLD_SQL_NOTES=@@SQL_NOTES, SQL_NOTES=0 */;
DROP TABLE IF EXISTS `agent`;
DROP TABLE IF EXISTS `agent_stream_run`;
DROP TABLE IF EXISTS `agent_run_step`;
DROP TABLE IF EXISTS `agent_run`;
DROP TABLE IF EXISTS `agent_team`;
DROP TABLE IF EXISTS `agent_template`;
DROP TABLE IF EXISTS `async_operation`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `agent` (
  `id` bigint NOT NULL AUTO_INCREMENT,
  `name` varchar(100) NOT NULL COMMENT 'Agent名称',
  `description` varchar(500) DEFAULT NULL COMMENT '描述',
  `system_prompt` text COMMENT '系统提示词',
  `model` varchar(100) DEFAULT NULL COMMENT '使用的模型（为空走AI服务默认）',
  `tools` varchar(500) DEFAULT NULL COMMENT '工具名JSON数组，如["search"]',
  `mcp_servers` varchar(500) DEFAULT NULL COMMENT 'MCP服务器名JSON数组',
  `enabled` tinyint NOT NULL DEFAULT '1' COMMENT '是否启用',
  `create_by` bigint DEFAULT NULL COMMENT '创建人ID',
  `deleted` bigint NOT NULL DEFAULT '0',
  `create_time` datetime DEFAULT NULL COMMENT '创建时间',
  `update_time` datetime DEFAULT NULL COMMENT '更新时间',
  PRIMARY KEY (`id`),
  KEY `idx_create_by` (`create_by`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='Agent定义表';
CREATE TABLE `async_operation` (
  `id` bigint NOT NULL AUTO_INCREMENT,
  `aggregate_type` varchar(100) NOT NULL,
  `aggregate_id` bigint NOT NULL,
  `operation_type` varchar(100) NOT NULL,
  `idempotency_key` varchar(191) NOT NULL,
  `payload` longtext NOT NULL,
  `status` varchar(20) NOT NULL DEFAULT 'PENDING',
  `attempts` int NOT NULL DEFAULT '0',
  `max_attempts` int NOT NULL DEFAULT '1',
  `next_run_at` datetime NOT NULL,
  `lease_owner` varchar(191) DEFAULT NULL,
  `lease_until` datetime DEFAULT NULL,
  `fence_token` bigint NOT NULL DEFAULT '0',
  `last_error` text,
  `result` longtext,
  `finished_at` datetime DEFAULT NULL,
  `deleted` bigint NOT NULL DEFAULT '0',
  `create_time` datetime DEFAULT NULL,
  `update_time` datetime DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_async_operation_idempotency_deleted` (`idempotency_key`,`deleted`),
  KEY `idx_async_operation_aggregate` (`aggregate_type`,`aggregate_id`),
  KEY `idx_async_operation_status_next_run` (`status`,`next_run_at`),
  KEY `idx_async_operation_lease_until` (`lease_until`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='通用异步操作控制平面';
CREATE TABLE `agent_stream_run` (
  `id` bigint NOT NULL AUTO_INCREMENT,
  `agent_id` bigint NOT NULL COMMENT 'Agent ID',
  `user_id` bigint NOT NULL COMMENT '用户ID',
  `input` text COMMENT '运行输入',
  `output` text COMMENT '已生成输出',
  `status` varchar(32) NOT NULL COMMENT 'RUNNING/SUCCESS/FAILED',
  `error_msg` text COMMENT '失败原因',
  `deleted` bigint NOT NULL DEFAULT '0',
  `create_time` datetime DEFAULT NULL,
  `update_time` datetime DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_agent_stream_run_agent_id` (`agent_id`),
  KEY `idx_agent_stream_run_user_id` (`user_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='单 Agent 流式运行记录';
/*!40101 SET character_set_client = @saved_cs_client */;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `agent_template` (
  `id` bigint NOT NULL AUTO_INCREMENT,
  `name` varchar(128) NOT NULL COMMENT '模板名称',
  `description` text COMMENT '模板描述',
  `role` varchar(64) NOT NULL COMMENT 'Agent角色',
  `system_prompt` text NOT NULL COMMENT '系统提示词',
  `default_tools` json DEFAULT NULL COMMENT '默认工具JSON数组',
  `visibility` varchar(32) NOT NULL DEFAULT 'system' COMMENT 'system/public/private',
  `create_by` bigint DEFAULT NULL COMMENT '创建人ID',
  `deleted` bigint NOT NULL DEFAULT '0',
  `create_time` datetime DEFAULT NULL COMMENT '创建时间',
  `update_time` datetime DEFAULT NULL COMMENT '更新时间',
  PRIMARY KEY (`id`),
  KEY `idx_visibility` (`visibility`),
  KEY `idx_create_by` (`create_by`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='Agent模板市场';
/*!40101 SET character_set_client = @saved_cs_client */;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `agent_team` (
  `id` bigint NOT NULL AUTO_INCREMENT,
  `name` varchar(128) NOT NULL COMMENT '团队名称',
  `description` text COMMENT '团队描述',
  `routing_mode` varchar(32) NOT NULL COMMENT 'supervisor/sequential',
  `config` json NOT NULL COMMENT '团队配置JSON',
  `create_by` bigint NOT NULL COMMENT '创建人ID',
  `deleted` bigint NOT NULL DEFAULT '0',
  `create_time` datetime DEFAULT NULL COMMENT '创建时间',
  `update_time` datetime DEFAULT NULL COMMENT '更新时间',
  PRIMARY KEY (`id`),
  KEY `idx_create_by` (`create_by`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='Agent Team配置表';
/*!40101 SET character_set_client = @saved_cs_client */;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `agent_run` (
  `id` bigint NOT NULL AUTO_INCREMENT,
  `team_id` bigint NOT NULL COMMENT 'Agent Team ID',
  `user_id` bigint NOT NULL COMMENT '用户ID',
  `input` json DEFAULT NULL COMMENT '运行输入',
  `output` json DEFAULT NULL COMMENT '运行输出',
  `status` varchar(32) NOT NULL COMMENT 'RUNNING/SUCCESS/FAILED',
  `deleted` bigint NOT NULL DEFAULT '0',
  `create_time` datetime DEFAULT NULL COMMENT '创建时间',
  `update_time` datetime DEFAULT NULL COMMENT '更新时间',
  PRIMARY KEY (`id`),
  KEY `idx_team_id` (`team_id`),
  KEY `idx_user_id` (`user_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='Agent Team运行记录';
/*!40101 SET character_set_client = @saved_cs_client */;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `agent_run_step` (
  `id` bigint NOT NULL AUTO_INCREMENT,
  `run_id` bigint NOT NULL COMMENT '运行ID',
  `agent_id` bigint DEFAULT NULL COMMENT 'Agent ID',
  `step_no` int NOT NULL COMMENT '步骤序号',
  `step_type` varchar(32) DEFAULT NULL COMMENT '步骤类型/角色',
  `input` json DEFAULT NULL COMMENT '步骤输入',
  `output` json DEFAULT NULL COMMENT '步骤输出',
  `status` varchar(32) DEFAULT NULL COMMENT '步骤状态',
  `latency_ms` bigint DEFAULT NULL COMMENT '耗时毫秒',
  `token_usage` json DEFAULT NULL COMMENT 'Token用量',
  `error_msg` text COMMENT '错误信息',
  `deleted` bigint NOT NULL DEFAULT '0',
  `create_time` datetime DEFAULT NULL COMMENT '创建时间',
  `update_time` datetime DEFAULT NULL COMMENT '更新时间',
  PRIMARY KEY (`id`),
  KEY `idx_run_id` (`run_id`),
  KEY `idx_agent_id` (`agent_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='Agent Team执行步骤';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `chat_message`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `chat_message` (
  `id` bigint NOT NULL AUTO_INCREMENT,
  `reply_to_message_id` bigint DEFAULT NULL COMMENT '回答关联的用户消息ID',
  `session_id` bigint NOT NULL COMMENT '会话ID',
  `role` varchar(20) NOT NULL COMMENT 'user/assistant/system',
  `content` longtext NOT NULL COMMENT '消息内容',
  `token_count` int DEFAULT NULL COMMENT '消耗Token数',
  `deleted` bigint NOT NULL DEFAULT '0',
  `create_time` datetime DEFAULT NULL COMMENT '创建时间',
  `update_time` datetime DEFAULT NULL COMMENT '更新时间',
  PRIMARY KEY (`id`),
  KEY `idx_session_id` (`session_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='聊天消息表';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `chat_model`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `chat_model` (
  `id` bigint NOT NULL AUTO_INCREMENT,
  `model_name` varchar(100) NOT NULL COMMENT '模型名称',
  `provider` varchar(50) NOT NULL COMMENT '提供商（OpenAI/Ollama等）',
  `api_url` varchar(500) DEFAULT NULL COMMENT 'API地址',
  `api_key` varchar(500) DEFAULT NULL COMMENT 'API Key（加密存储）',
  `enabled` tinyint NOT NULL DEFAULT '1' COMMENT '是否启用',
  `deleted` bigint NOT NULL DEFAULT '0',
  `create_time` datetime DEFAULT NULL COMMENT '创建时间',
  `update_time` datetime DEFAULT NULL COMMENT '更新时间',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='模型配置表';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `chat_session`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `chat_session` (
  `id` bigint NOT NULL AUTO_INCREMENT,
  `user_id` bigint NOT NULL COMMENT '用户ID',
  `title` varchar(255) NOT NULL DEFAULT '新对话' COMMENT '会话标题',
  `model_name` varchar(100) DEFAULT NULL COMMENT '使用的模型',
  `system_prompt` text COMMENT '会话级系统提示词',
  `summary` text COMMENT '滚动摘要',
  `summary_upto_id` bigint NOT NULL DEFAULT 0 COMMENT '摘要覆盖到的最大消息ID',
  `pinned` tinyint NOT NULL DEFAULT 0 COMMENT '是否置顶',
  `favorite` tinyint NOT NULL DEFAULT 0 COMMENT '是否收藏',
  `deleted` bigint NOT NULL DEFAULT '0',
  `create_time` datetime DEFAULT NULL COMMENT '创建时间',
  `update_time` datetime DEFAULT NULL COMMENT '更新时间',
  PRIMARY KEY (`id`),
  KEY `idx_user_id` (`user_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='聊天会话表';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `rag_message`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `rag_message` (
  `id` bigint NOT NULL AUTO_INCREMENT,
  `reply_to_message_id` bigint DEFAULT NULL COMMENT '回答关联的用户消息ID',
  `session_id` bigint NOT NULL COMMENT '问答会话ID',
  `role` varchar(20) NOT NULL COMMENT 'user/assistant',
  `content` longtext NOT NULL COMMENT '消息内容',
  `sources` longtext COMMENT '引用来源JSON数组（仅assistant消息）',
  `token_count` int DEFAULT NULL COMMENT '消耗Token数',
  `deleted` bigint NOT NULL DEFAULT '0',
  `create_time` datetime DEFAULT NULL COMMENT '创建时间',
  `update_time` datetime DEFAULT NULL COMMENT '更新时间',
  PRIMARY KEY (`id`),
  KEY `idx_session_id` (`session_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='知识库问答消息表';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `rag_session`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `rag_session` (
  `id` bigint NOT NULL AUTO_INCREMENT,
  `user_id` bigint NOT NULL COMMENT '用户ID',
  `kb_id` bigint NOT NULL COMMENT '绑定的知识库ID',
  `title` varchar(255) NOT NULL DEFAULT '新问答' COMMENT '会话标题',
  `model_name` varchar(100) DEFAULT NULL COMMENT '使用的模型',
  `system_prompt` text COMMENT '会话级系统提示词（来自提示词中心）',
  `pinned` tinyint NOT NULL DEFAULT 0 COMMENT '是否置顶',
  `favorite` tinyint NOT NULL DEFAULT 0 COMMENT '是否收藏',
  `deleted` bigint NOT NULL DEFAULT '0',
  `create_time` datetime DEFAULT NULL COMMENT '创建时间',
  `update_time` datetime DEFAULT NULL COMMENT '更新时间',
  PRIMARY KEY (`id`),
  KEY `idx_user_id` (`user_id`),
  KEY `idx_kb_id` (`kb_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='知识库问答会话表';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `file_info`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `file_info` (
  `id` bigint NOT NULL AUTO_INCREMENT,
  `file_name` varchar(255) NOT NULL COMMENT '原始文件名',
  `file_path` varchar(500) NOT NULL COMMENT 'MinIO存储路径',
  `file_size` bigint DEFAULT NULL COMMENT '文件大小（字节）',
  `file_type` varchar(50) DEFAULT NULL COMMENT '文件类型/MIME',
  `upload_by` bigint DEFAULT NULL COMMENT '上传人ID',
  `deleted` bigint NOT NULL DEFAULT '0',
  `create_time` datetime DEFAULT NULL COMMENT '创建时间',
  `update_time` datetime DEFAULT NULL COMMENT '更新时间',
  PRIMARY KEY (`id`),
  KEY `idx_upload_by` (`upload_by`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='文件信息表';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `kb_chunk_task`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `kb_chunk_task` (
  `id` bigint NOT NULL AUTO_INCREMENT,
  `document_id` bigint NOT NULL COMMENT '文档ID',
  `task_status` varchar(20) NOT NULL DEFAULT 'PENDING' COMMENT 'PENDING/RUNNING/SUCCESS/FAILED',
  `error_msg` text COMMENT '失败原因',
  `deleted` bigint NOT NULL DEFAULT '0',
  `create_time` datetime DEFAULT NULL COMMENT '创建时间',
  `update_time` datetime DEFAULT NULL COMMENT '更新时间',
  PRIMARY KEY (`id`),
  KEY `idx_document_id` (`document_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='文档切片任务表';
DROP TABLE IF EXISTS `kb_lifecycle_task`;
CREATE TABLE `kb_lifecycle_task` (
  `id` bigint NOT NULL AUTO_INCREMENT,
  `kb_id` bigint NOT NULL COMMENT '知识库ID',
  `document_id` bigint NOT NULL DEFAULT '0' COMMENT '构建任务文档ID',
  `task_type` varchar(32) NOT NULL COMMENT 'KB_DELETE/KB_BUILD',
  `idempotency_key` varchar(128) NOT NULL COMMENT '幂等键',
  `status` varchar(20) NOT NULL DEFAULT 'PENDING' COMMENT 'PENDING/RUNNING/SUCCESS/FAILED',
  `attempts` int NOT NULL DEFAULT '0',
  `error_msg` text COMMENT '失败原因',
  `lease_owner` varchar(128) NOT NULL DEFAULT '' COMMENT '任务租约所有者',
  `lease_until` datetime(3) DEFAULT NULL COMMENT '任务租约到期时间',
  `deleted` bigint NOT NULL DEFAULT '0',
  `create_time` datetime DEFAULT NULL,
  `update_time` datetime DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_kb_lifecycle_task_kb_id` (`kb_id`),
  KEY `idx_kb_lifecycle_task_document_id` (`document_id`),
  UNIQUE KEY `uk_kb_lifecycle_task` (`idempotency_key`,`deleted`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='知识库生命周期任务';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `kb_chunk_metadata`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `kb_chunk_metadata` (
  `id` bigint NOT NULL AUTO_INCREMENT,
  `kb_id` bigint NOT NULL COMMENT '知识库ID',
  `document_id` bigint NOT NULL COMMENT '文档ID',
  `chunk_id` varchar(100) NOT NULL COMMENT '切片ID',
  `chunk_index` int NOT NULL DEFAULT '0' COMMENT '切片序号',
  `file_name` varchar(255) DEFAULT '' COMMENT '文件名',
  `page_no` int DEFAULT NULL COMMENT '页码',
  `sheet_name` varchar(255) DEFAULT '' COMMENT '工作表名',
  `section_title` varchar(255) DEFAULT '' COMMENT '章节标题',
  `start_offset` int NOT NULL DEFAULT '0' COMMENT '起始字符偏移',
  `end_offset` int NOT NULL DEFAULT '0' COMMENT '结束字符偏移',
  `token_count` int DEFAULT NULL COMMENT '估算 token 数',
  `quote` text COMMENT '短引用片段',
  `source_kind` varchar(50) NOT NULL DEFAULT 'text' COMMENT 'text/table',
  `metadata` json DEFAULT NULL COMMENT '扩展元数据',
  `deleted` bigint NOT NULL DEFAULT '0',
  `create_time` datetime DEFAULT NULL COMMENT '创建时间',
  `update_time` datetime DEFAULT NULL COMMENT '更新时间',
  PRIMARY KEY (`id`),
  KEY `idx_kb_chunk_metadata_kb_id` (`kb_id`),
  KEY `idx_kb_chunk_metadata_document_id` (`document_id`),
  KEY `idx_kb_chunk_metadata_chunk_id` (`chunk_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='RAG切片引用元数据表';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `kb_entity`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `kb_entity` (
  `id` bigint NOT NULL AUTO_INCREMENT,
  `kb_id` bigint NOT NULL COMMENT '知识库ID',
  `document_id` bigint NOT NULL COMMENT '文档ID',
  `chunk_id` varchar(100) NOT NULL COMMENT '切片ID',
  `name` varchar(255) NOT NULL COMMENT '实体名称',
  `entity_type` varchar(50) NOT NULL DEFAULT 'term' COMMENT '实体类型',
  `metadata` json DEFAULT NULL COMMENT '扩展元数据',
  `deleted` bigint NOT NULL DEFAULT '0',
  `create_time` datetime DEFAULT NULL COMMENT '创建时间',
  `update_time` datetime DEFAULT NULL COMMENT '更新时间',
  PRIMARY KEY (`id`),
  KEY `idx_kb_entity_kb_id` (`kb_id`),
  KEY `idx_kb_entity_document_id` (`document_id`),
  KEY `idx_kb_entity_chunk_id` (`chunk_id`),
  KEY `idx_kb_entity_name` (`name`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='RAG图谱实体表';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `kb_relation`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `kb_relation` (
  `id` bigint NOT NULL AUTO_INCREMENT,
  `kb_id` bigint NOT NULL COMMENT '知识库ID',
  `document_id` bigint NOT NULL COMMENT '文档ID',
  `chunk_id` varchar(100) NOT NULL COMMENT '切片ID',
  `source` varchar(255) NOT NULL COMMENT '源实体',
  `target` varchar(255) NOT NULL COMMENT '目标实体',
  `relation_type` varchar(50) NOT NULL DEFAULT 'co_occurs' COMMENT '关系类型',
  `metadata` json DEFAULT NULL COMMENT '扩展元数据',
  `deleted` bigint NOT NULL DEFAULT '0',
  `create_time` datetime DEFAULT NULL COMMENT '创建时间',
  `update_time` datetime DEFAULT NULL COMMENT '更新时间',
  PRIMARY KEY (`id`),
  KEY `idx_kb_relation_kb_id` (`kb_id`),
  KEY `idx_kb_relation_document_id` (`document_id`),
  KEY `idx_kb_relation_chunk_id` (`chunk_id`),
  KEY `idx_kb_relation_source` (`source`),
  KEY `idx_kb_relation_target` (`target`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='RAG图谱关系表';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `kb_document`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `kb_document` (
  `id` bigint NOT NULL AUTO_INCREMENT,
  `kb_id` bigint NOT NULL COMMENT '知识库ID',
  `file_name` varchar(255) NOT NULL COMMENT '文件名',
  `file_path` varchar(500) NOT NULL COMMENT '文件存储路径（MinIO）',
  `file_size` bigint DEFAULT NULL COMMENT '文件大小（字节）',
  `file_type` varchar(50) DEFAULT NULL COMMENT '文件类型',
  `desired_version` bigint NOT NULL DEFAULT '1' COMMENT '期望索引版本',
  `indexed_version` bigint NOT NULL DEFAULT '0' COMMENT '已完成索引版本',
  `active_version` bigint NOT NULL DEFAULT '0' COMMENT '当前允许检索的索引版本',
  `status` varchar(20) NOT NULL DEFAULT 'PENDING' COMMENT 'PENDING/PROCESSING/DONE/FAILED/DELETING',
  `deleted` bigint NOT NULL DEFAULT '0',
  `create_time` datetime DEFAULT NULL COMMENT '创建时间',
  `update_time` datetime DEFAULT NULL COMMENT '更新时间',
  PRIMARY KEY (`id`),
  KEY `idx_kb_id` (`kb_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='知识库文档表';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `kb_knowledge_base`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `kb_knowledge_base` (
  `id` bigint NOT NULL AUTO_INCREMENT,
  `kb_name` varchar(100) NOT NULL COMMENT '知识库名称',
  `description` text COMMENT '描述',
  `status` varchar(20) NOT NULL DEFAULT 'ACTIVE' COMMENT 'ACTIVE/DELETING',
  `create_by` bigint DEFAULT NULL COMMENT '创建人ID',
  `deleted` bigint NOT NULL DEFAULT '0',
  `create_time` datetime DEFAULT NULL COMMENT '创建时间',
  `update_time` datetime DEFAULT NULL COMMENT '更新时间',
  PRIMARY KEY (`id`),
  KEY `idx_create_by` (`create_by`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='知识库表';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `memory_embedding_task`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `memory_embedding_task` (
  `id` bigint NOT NULL AUTO_INCREMENT,
  `memory_id` bigint NOT NULL COMMENT '记忆ID',
  `task_status` varchar(32) NOT NULL COMMENT 'PENDING/RUNNING/SUCCESS/FAILED',
  `error_msg` text COMMENT '失败原因',
  `deleted` bigint NOT NULL DEFAULT '0',
  `create_time` datetime DEFAULT NULL COMMENT '创建时间',
  `update_time` datetime DEFAULT NULL COMMENT '更新时间',
  PRIMARY KEY (`id`),
  KEY `idx_memory_id` (`memory_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='记忆向量构建任务表';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `memory_item`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `memory_item` (
  `id` bigint NOT NULL AUTO_INCREMENT,
  `user_id` bigint NOT NULL COMMENT '用户ID',
  `memory_type` varchar(32) NOT NULL COMMENT 'preference/profile/project/skill/constraint/decision/session',
  `scope_type` varchar(32) NOT NULL COMMENT 'global/chat/rag/agent/workflow/project',
  `scope_id` bigint DEFAULT NULL COMMENT '作用域ID',
  `title` varchar(255) DEFAULT NULL COMMENT '标题',
  `content` text NOT NULL COMMENT '记忆内容',
  `source_type` varchar(32) DEFAULT NULL COMMENT '来源类型',
  `source_id` bigint DEFAULT NULL COMMENT '来源ID',
  `confidence` decimal(5,4) DEFAULT '1.0000' COMMENT '置信度',
  `status` tinyint DEFAULT '1' COMMENT '1=启用 0=禁用',
  `deleted` bigint NOT NULL DEFAULT '0',
  `create_time` datetime DEFAULT NULL COMMENT '创建时间',
  `update_time` datetime DEFAULT NULL COMMENT '更新时间',
  PRIMARY KEY (`id`),
  KEY `idx_user_type` (`user_id`,`memory_type`,`deleted`),
  KEY `idx_scope` (`scope_type`,`scope_id`,`deleted`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='用户记忆表';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `mcp_server`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `mcp_server` (
  `id` bigint NOT NULL AUTO_INCREMENT,
  `name` varchar(100) NOT NULL COMMENT '名称',
  `description` varchar(500) DEFAULT NULL COMMENT '描述',
  `transport` varchar(20) NOT NULL DEFAULT 'sse' COMMENT '传输方式：sse/stdio',
  `url` varchar(500) DEFAULT NULL COMMENT 'sse传输的服务地址',
  `command` varchar(500) DEFAULT NULL COMMENT 'stdio传输的启动命令',
  `config` longtext COMMENT 'JSON配置（headers/env/args）',
  `enabled` tinyint NOT NULL DEFAULT '1' COMMENT '是否启用',
  `create_by` bigint DEFAULT NULL COMMENT '创建人ID',
  `deleted` bigint NOT NULL DEFAULT '0',
  `create_time` datetime DEFAULT NULL COMMENT '创建时间',
  `update_time` datetime DEFAULT NULL COMMENT '更新时间',
  PRIMARY KEY (`id`),
  KEY `idx_create_by` (`create_by`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='MCP服务器表';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `prompt`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `prompt` (
  `id` bigint NOT NULL AUTO_INCREMENT,
  `title` varchar(150) NOT NULL COMMENT '标题',
  `content` longtext NOT NULL COMMENT '提示词内容',
  `category` varchar(50) DEFAULT NULL COMMENT '分类',
  `description` varchar(500) DEFAULT NULL COMMENT '描述',
  `create_by` bigint DEFAULT NULL COMMENT '创建人ID',
  `deleted` bigint NOT NULL DEFAULT '0',
  `create_time` datetime DEFAULT NULL COMMENT '创建时间',
  `update_time` datetime DEFAULT NULL COMMENT '更新时间',
  PRIMARY KEY (`id`),
  KEY `idx_create_by` (`create_by`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='提示词表';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `sys_job`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `sys_job` (
  `id` bigint NOT NULL AUTO_INCREMENT,
  `job_name` varchar(100) NOT NULL COMMENT '任务名称',
  `job_group` varchar(50) DEFAULT 'DEFAULT' COMMENT '任务分组',
  `invoke_target` varchar(100) NOT NULL COMMENT '调用的JobHandler名称',
  `cron_expression` varchar(100) NOT NULL COMMENT 'Spring 6段cron表达式',
  `job_params` varchar(500) DEFAULT NULL COMMENT '传给处理器的参数',
  `status` tinyint NOT NULL DEFAULT '1' COMMENT '0=运行中 1=暂停',
  `remark` varchar(500) DEFAULT NULL COMMENT '备注',
  `create_by` bigint DEFAULT NULL COMMENT '创建人ID',
  `deleted` bigint NOT NULL DEFAULT '0',
  `create_time` datetime DEFAULT NULL COMMENT '创建时间',
  `update_time` datetime DEFAULT NULL COMMENT '更新时间',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='定时任务表';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `sys_job_log`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `sys_job_log` (
  `id` bigint NOT NULL AUTO_INCREMENT,
  `job_id` bigint DEFAULT NULL COMMENT '任务ID',
  `job_name` varchar(100) DEFAULT NULL COMMENT '任务名称',
  `invoke_target` varchar(100) DEFAULT NULL COMMENT '调用目标',
  `job_params` varchar(500) DEFAULT NULL COMMENT '参数',
  `status` tinyint DEFAULT NULL COMMENT '0=成功 1=失败',
  `job_message` varchar(500) DEFAULT NULL COMMENT '执行信息',
  `exception_info` text COMMENT '异常堆栈',
  `cost_ms` bigint DEFAULT NULL COMMENT '耗时(毫秒)',
  `create_time` datetime DEFAULT NULL COMMENT '创建时间',
  PRIMARY KEY (`id`),
  KEY `idx_job_id` (`job_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='定时任务执行日志表';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `sys_menu`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `sys_menu` (
  `id` bigint NOT NULL AUTO_INCREMENT,
  `parent_id` bigint NOT NULL DEFAULT '0' COMMENT '父菜单ID',
  `menu_name` varchar(50) NOT NULL COMMENT '菜单名称',
  `path` varchar(200) DEFAULT NULL COMMENT '路由路径',
  `component` varchar(200) DEFAULT NULL COMMENT '组件路径',
  `permission` varchar(100) DEFAULT NULL COMMENT '权限标识',
  `menu_type` char(1) NOT NULL COMMENT 'M目录 C菜单 F按钮',
  `sort` int NOT NULL DEFAULT '0' COMMENT '排序',
  `icon` varchar(100) DEFAULT NULL COMMENT '图标',
  `visible` tinyint NOT NULL DEFAULT '1' COMMENT '是否显示',
  `deleted` bigint NOT NULL DEFAULT '0',
  `create_time` datetime DEFAULT NULL COMMENT '创建时间',
  `update_time` datetime DEFAULT NULL COMMENT '更新时间',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='菜单表';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `sys_role`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `sys_role` (
  `id` bigint NOT NULL AUTO_INCREMENT,
  `role_name` varchar(50) NOT NULL COMMENT '角色名称',
  `role_code` varchar(50) NOT NULL COMMENT '角色标识',
  `remark` varchar(255) DEFAULT NULL COMMENT '备注',
  `deleted` bigint NOT NULL DEFAULT '0',
  `create_time` datetime DEFAULT NULL COMMENT '创建时间',
  `update_time` datetime DEFAULT NULL COMMENT '更新时间',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_role_code` (`role_code`,`deleted`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='角色表';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `sys_role_menu`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `sys_role_menu` (
  `role_id` bigint NOT NULL COMMENT '角色ID',
  `menu_id` bigint NOT NULL COMMENT '菜单ID',
  PRIMARY KEY (`role_id`,`menu_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='角色菜单关联表';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `sys_user`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `sys_user` (
  `id` bigint NOT NULL AUTO_INCREMENT,
  `username` varchar(50) NOT NULL COMMENT '用户名',
  `password` varchar(255) NOT NULL COMMENT '密码（BCrypt）',
  `nickname` varchar(50) DEFAULT NULL COMMENT '昵称',
  `avatar` varchar(500) DEFAULT NULL COMMENT '头像URL',
  `email` varchar(100) DEFAULT NULL COMMENT '邮箱',
  `phone` varchar(20) DEFAULT NULL COMMENT '手机号',
  `status` tinyint NOT NULL DEFAULT '1' COMMENT '状态 1正常 0禁用',
  `remark` varchar(500) DEFAULT NULL COMMENT '备注',
  `must_change_pwd` tinyint NOT NULL DEFAULT '0' COMMENT '是否强制改密',
  `auth_epoch` bigint NOT NULL DEFAULT '1' COMMENT '认证版本，安全属性变化时递增',
  `deleted` bigint NOT NULL DEFAULT '0',
  `create_time` datetime DEFAULT NULL COMMENT '创建时间',
  `update_time` datetime DEFAULT NULL COMMENT '更新时间',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_username` (`username`,`deleted`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='系统用户表';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `sys_user_role`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `sys_user_role` (
  `user_id` bigint NOT NULL COMMENT '用户ID',
  `role_id` bigint NOT NULL COMMENT '角色ID',
  PRIMARY KEY (`user_id`,`role_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='用户角色关联表';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `plugin`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `plugin` (
  `id` bigint NOT NULL AUTO_INCREMENT,
  `name` varchar(128) NOT NULL COMMENT '插件名称',
  `version` varchar(32) NOT NULL COMMENT '插件版本',
  `description` varchar(500) DEFAULT NULL COMMENT '描述',
  `manifest` json NOT NULL COMMENT '插件清单',
  `status` tinyint NOT NULL DEFAULT '1' COMMENT '1=启用，0=禁用',
  `create_by` bigint NOT NULL COMMENT '创建人ID',
  `deleted` bigint NOT NULL DEFAULT '0',
  `create_time` datetime DEFAULT NULL COMMENT '创建时间',
  `update_time` datetime DEFAULT NULL COMMENT '更新时间',
  PRIMARY KEY (`id`),
  KEY `idx_plugin_create_by` (`create_by`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='插件清单表';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `tool`;
DROP TABLE IF EXISTS `webhook_endpoint`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `webhook_endpoint` (
  `id` bigint NOT NULL AUTO_INCREMENT,
  `name` varchar(128) NOT NULL COMMENT 'Webhook名称',
  `path` varchar(128) NOT NULL COMMENT '公开触发路径',
  `event_type` varchar(128) NOT NULL COMMENT '事件类型',
  `secret` varchar(255) NOT NULL COMMENT '签名密钥',
  `target_type` varchar(32) NOT NULL COMMENT '目标类型',
  `target_id` bigint NOT NULL COMMENT '目标ID',
  `status` tinyint NOT NULL DEFAULT '1' COMMENT '1=启用，0=禁用',
  `create_by` bigint NOT NULL COMMENT '创建人ID',
  `deleted` bigint NOT NULL DEFAULT '0',
  `create_time` datetime DEFAULT NULL COMMENT '创建时间',
  `update_time` datetime DEFAULT NULL COMMENT '更新时间',
  PRIMARY KEY (`id`),
  KEY `idx_webhook_endpoint_create_by` (`create_by`),
  KEY `idx_webhook_endpoint_path` (`path`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='Webhook端点表';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `webhook_event`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `webhook_event` (
  `id` bigint NOT NULL AUTO_INCREMENT,
  `endpoint_id` bigint NOT NULL COMMENT 'Webhook端点ID',
  `event_id` varchar(128) NOT NULL COMMENT '调用方事件ID',
  `event_type` varchar(128) NOT NULL COMMENT '事件类型',
  `payload` json NOT NULL COMMENT '事件载荷',
  `status` varchar(32) NOT NULL COMMENT 'RECEIVED/SUCCESS/FAILED',
  `error_msg` text COMMENT '错误信息',
  `run_id` bigint NOT NULL DEFAULT '0' COMMENT '触发的运行ID',
  `deleted` bigint NOT NULL DEFAULT '0',
  `create_time` datetime DEFAULT NULL COMMENT '创建时间',
  `update_time` datetime DEFAULT NULL COMMENT '更新时间',
  PRIMARY KEY (`id`),
  KEY `idx_webhook_event_endpoint_id` (`endpoint_id`),
  UNIQUE KEY `uk_webhook_event_id` (`endpoint_id`,`event_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='Webhook事件表';
/*!40101 SET character_set_client = @saved_cs_client */;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `tool` (
  `id` bigint NOT NULL AUTO_INCREMENT,
  `name` varchar(100) NOT NULL COMMENT '工具名称',
  `description` varchar(500) DEFAULT NULL COMMENT '描述',
  `tool_type` varchar(30) NOT NULL DEFAULT 'http' COMMENT '类型：http/builtin',
  `endpoint` varchar(500) DEFAULT NULL COMMENT 'http工具调用地址',
  `config` longtext COMMENT 'JSON参数schema/配置',
  `enabled` tinyint NOT NULL DEFAULT '1' COMMENT '是否启用',
  `create_by` bigint DEFAULT NULL COMMENT '创建人ID',
  `deleted` bigint NOT NULL DEFAULT '0',
  `create_time` datetime DEFAULT NULL COMMENT '创建时间',
  `update_time` datetime DEFAULT NULL COMMENT '更新时间',
  PRIMARY KEY (`id`),
  KEY `idx_create_by` (`create_by`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='工具注册表';
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `workflow_approval`;
DROP TABLE IF EXISTS `workflow_run_step`;
DROP TABLE IF EXISTS `workflow_run`;
DROP TABLE IF EXISTS `workflow`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `workflow` (
  `id` bigint NOT NULL AUTO_INCREMENT,
  `name` varchar(100) NOT NULL COMMENT '工作流名称',
  `description` varchar(500) DEFAULT NULL COMMENT '描述',
  `definition` longtext COMMENT '工作流定义JSON（节点/连线）',
  `model` varchar(100) DEFAULT NULL COMMENT '使用的模型（为空走AI服务默认）',
  `enabled` tinyint NOT NULL DEFAULT '1' COMMENT '是否启用',
  `create_by` bigint DEFAULT NULL COMMENT '创建人ID',
  `deleted` bigint NOT NULL DEFAULT '0',
  `create_time` datetime DEFAULT NULL COMMENT '创建时间',
  `update_time` datetime DEFAULT NULL COMMENT '更新时间',
  PRIMARY KEY (`id`),
  KEY `idx_create_by` (`create_by`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='工作流定义表';
/*!40101 SET character_set_client = @saved_cs_client */;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `workflow_run` (
  `id` bigint NOT NULL AUTO_INCREMENT,
  `workflow_id` bigint NOT NULL COMMENT '工作流ID',
  `user_id` bigint NOT NULL COMMENT '用户ID',
  `idempotency_key` varchar(191) NOT NULL COMMENT '客户端运行幂等键',
  `request_hash` varchar(80) NOT NULL COMMENT '规范化运行请求摘要',
  `definition_hash` varchar(80) NOT NULL COMMENT '定义快照摘要',
  `definition_snapshot` json NOT NULL COMMENT '运行启动时定义快照',
  `generation` bigint NOT NULL DEFAULT '0' COMMENT '运行意图代际',
  `checkpoint` json DEFAULT NULL COMMENT '可恢复检查点',
  `status` varchar(32) NOT NULL COMMENT 'PENDING/DISPATCHING/RUNNING/WAITING/APPROVAL_REQUIRED/SUCCEEDED/FAILED/UNKNOWN/CANCELLED',
  `dispatch_status` varchar(32) DEFAULT NULL COMMENT '投递诊断状态',
  `input` json DEFAULT NULL COMMENT '运行输入',
  `output` json DEFAULT NULL COMMENT '运行输出',
  `current_node_id` varchar(128) DEFAULT NULL COMMENT '当前节点ID',
  `error_msg` text COMMENT '错误信息',
  `error_code` varchar(64) DEFAULT NULL COMMENT '稳定错误码',
  `wake_at` datetime DEFAULT NULL COMMENT '等待恢复时间',
  `started_at` datetime DEFAULT NULL COMMENT '可靠运行开始时间',
  `finished_at` datetime DEFAULT NULL COMMENT '可靠运行结束时间',
  `start_time` datetime DEFAULT NULL COMMENT '历史开始时间',
  `end_time` datetime DEFAULT NULL COMMENT '历史结束时间',
  `deleted` bigint NOT NULL DEFAULT '0',
  `create_time` datetime DEFAULT NULL COMMENT '创建时间',
  `update_time` datetime DEFAULT NULL COMMENT '更新时间',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_workflow_run_idempotency` (`user_id`,`workflow_id`,`idempotency_key`,`deleted`),
  KEY `idx_workflow_id` (`workflow_id`),
  KEY `idx_user_id` (`user_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='工作流运行记录';
/*!40101 SET character_set_client = @saved_cs_client */;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `workflow_run_step` (
  `id` bigint NOT NULL AUTO_INCREMENT,
  `run_id` bigint NOT NULL COMMENT '运行ID',
  `node_id` varchar(128) NOT NULL COMMENT '节点ID',
  `node_type` varchar(64) NOT NULL COMMENT '节点类型',
  `attempt` int NOT NULL DEFAULT '1' COMMENT '节点逻辑尝试',
  `input_hash` varchar(80) DEFAULT NULL COMMENT '节点输入摘要',
  `action_key` varchar(191) DEFAULT NULL COMMENT '稳定副作用键',
  `capability` varchar(32) NOT NULL DEFAULT 'PURE' COMMENT '副作用能力',
  `side_effect_status` varchar(32) NOT NULL DEFAULT 'NONE' COMMENT '副作用状态',
  `operation_id` bigint DEFAULT NULL COMMENT '提交该步骤的异步操作',
  `fencing_token` bigint NOT NULL DEFAULT '0' COMMENT '提交栅栏',
  `status` varchar(32) NOT NULL COMMENT '节点状态',
  `input` json DEFAULT NULL COMMENT '节点输入',
  `output` json DEFAULT NULL COMMENT '节点输出',
  `retry_count` int DEFAULT '0' COMMENT '历史重试次数',
  `error_msg` text COMMENT '错误信息',
  `start_time` datetime DEFAULT NULL COMMENT '开始时间',
  `end_time` datetime DEFAULT NULL COMMENT '结束时间',
  `deleted` bigint NOT NULL DEFAULT '0',
  `create_time` datetime DEFAULT NULL COMMENT '创建时间',
  `update_time` datetime DEFAULT NULL COMMENT '更新时间',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_workflow_run_step_attempt` (`run_id`,`node_id`,`attempt`,`deleted`),
  KEY `idx_run_id` (`run_id`),
  KEY `idx_workflow_run_step_operation` (`operation_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='工作流运行步骤';
/*!40101 SET character_set_client = @saved_cs_client */;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `workflow_approval` (
  `id` bigint NOT NULL AUTO_INCREMENT,
  `run_id` bigint NOT NULL COMMENT '运行ID',
  `node_id` varchar(128) NOT NULL COMMENT '审批节点ID',
  `approver_id` bigint NOT NULL COMMENT '审批人ID',
  `status` varchar(32) NOT NULL COMMENT 'PENDING/APPROVED/REJECTED/INVALIDATED',
  `comment` text COMMENT '审批意见',
  `deleted` bigint NOT NULL DEFAULT '0',
  `create_time` datetime DEFAULT NULL COMMENT '创建时间',
  `update_time` datetime DEFAULT NULL COMMENT '更新时间',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_workflow_approval_node` (`run_id`,`node_id`,`deleted`),
  KEY `idx_run_id` (`run_id`),
  KEY `idx_approver_id` (`approver_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='工作流人工审批';
/*!40101 SET character_set_client = @saved_cs_client */;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `workflow_run_event` (
  `id` bigint NOT NULL AUTO_INCREMENT,
  `run_id` bigint NOT NULL COMMENT '运行ID',
  `sequence` bigint NOT NULL COMMENT '运行内事件序号',
  `event_type` varchar(64) NOT NULL COMMENT '事件类型',
  `payload` json NOT NULL COMMENT '事件载荷',
  `deleted` bigint NOT NULL DEFAULT '0',
  `create_time` datetime DEFAULT NULL COMMENT '创建时间',
  `update_time` datetime DEFAULT NULL COMMENT '更新时间',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_workflow_run_event_sequence` (`run_id`,`sequence`),
  KEY `idx_workflow_run_event_run` (`run_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='工作流持久化运行事件';
/*!40101 SET character_set_client = @saved_cs_client */;
/*!40103 SET TIME_ZONE=@OLD_TIME_ZONE */;

/*!40101 SET SQL_MODE=@OLD_SQL_MODE */;
/*!40014 SET FOREIGN_KEY_CHECKS=@OLD_FOREIGN_KEY_CHECKS */;
/*!40014 SET UNIQUE_CHECKS=@OLD_UNIQUE_CHECKS */;
/*!40101 SET CHARACTER_SET_CLIENT=@OLD_CHARACTER_SET_CLIENT */;
/*!40101 SET CHARACTER_SET_RESULTS=@OLD_CHARACTER_SET_RESULTS */;
/*!40101 SET COLLATION_CONNECTION=@OLD_COLLATION_CONNECTION */;
/*!40111 SET SQL_NOTES=@OLD_SQL_NOTES */;


CREATE TABLE `usage_daily` (
  `id` bigint NOT NULL AUTO_INCREMENT,
  `user_id` bigint NOT NULL COMMENT '用户ID',
  `stat_date` date NOT NULL COMMENT '统计日',
  `model_name` varchar(100) NOT NULL DEFAULT '(default)' COMMENT '模型名',
  `tokens` bigint NOT NULL DEFAULT '0' COMMENT 'token 消耗',
  `msg_count` bigint NOT NULL DEFAULT '0' COMMENT '回复条数',
  `create_time` datetime DEFAULT NULL,
  `update_time` datetime DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_user_date_model` (`user_id`,`stat_date`,`model_name`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='每日 token 用量聚合（派生数据，幂等重算）';

CREATE TABLE `llm_call_log` (
  `id` bigint NOT NULL AUTO_INCREMENT,
  `user_id` bigint NOT NULL COMMENT '用户ID',
  `request_id` varchar(128) DEFAULT NULL COMMENT '请求ID',
  `trace_id` varchar(128) DEFAULT NULL COMMENT '链路追踪ID',
  `module` varchar(64) NOT NULL COMMENT 'chat/rag/agent/workflow/memory/eval',
  `model_name` varchar(128) NOT NULL COMMENT '模型名称',
  `provider` varchar(128) DEFAULT NULL COMMENT '模型提供商',
  `prompt_tokens` bigint DEFAULT NULL COMMENT '输入token',
  `completion_tokens` bigint DEFAULT NULL COMMENT '输出token',
  `total_tokens` bigint DEFAULT NULL COMMENT '总token',
  `latency_ms` bigint NOT NULL DEFAULT '0' COMMENT '调用延迟毫秒',
  `cost` decimal(12,6) DEFAULT NULL COMMENT '估算成本',
  `currency` varchar(16) NOT NULL DEFAULT 'USD' COMMENT '币种',
  `status` varchar(32) NOT NULL COMMENT 'SUCCESS/FAILED',
  `error_msg` text COMMENT '错误信息',
  `deleted` bigint NOT NULL DEFAULT '0',
  `create_time` datetime DEFAULT NULL COMMENT '创建时间',
  `update_time` datetime DEFAULT NULL COMMENT '更新时间',
  PRIMARY KEY (`id`),
  KEY `idx_llm_user_time` (`user_id`, `create_time`),
  KEY `idx_trace_id` (`trace_id`),
  KEY `idx_module_model` (`module`, `model_name`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='LLM调用日志';

CREATE TABLE `model_price` (
  `id` bigint NOT NULL AUTO_INCREMENT,
  `provider` varchar(128) NOT NULL COMMENT '模型提供商',
  `model_name` varchar(128) NOT NULL COMMENT '模型名称',
  `input_price_per_1k` decimal(12,8) NOT NULL COMMENT '输入每1k token单价',
  `output_price_per_1k` decimal(12,8) NOT NULL COMMENT '输出每1k token单价',
  `currency` varchar(16) NOT NULL DEFAULT 'USD' COMMENT '币种',
  `deleted` bigint NOT NULL DEFAULT '0',
  `create_time` datetime DEFAULT NULL COMMENT '创建时间',
  `update_time` datetime DEFAULT NULL COMMENT '更新时间',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_model_price` (`provider`, `model_name`, `deleted`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='模型价格表';

CREATE TABLE `audit_log` (
  `id` bigint NOT NULL AUTO_INCREMENT,
  `user_id` bigint DEFAULT NULL COMMENT '用户ID，系统/匿名事件可为空',
  `action` varchar(128) NOT NULL COMMENT '操作动作',
  `resource_type` varchar(64) NOT NULL COMMENT '资源类型',
  `resource_id` bigint DEFAULT NULL COMMENT '资源ID',
  `ip` varchar(64) DEFAULT NULL COMMENT '客户端IP',
  `user_agent` varchar(512) DEFAULT NULL COMMENT 'User-Agent',
  `request_id` varchar(128) DEFAULT NULL COMMENT '请求ID',
  `detail` json DEFAULT NULL COMMENT '审计详情',
  `deleted` bigint NOT NULL DEFAULT '0',
  `create_time` datetime DEFAULT NULL COMMENT '创建时间',
  `update_time` datetime DEFAULT NULL COMMENT '更新时间',
  PRIMARY KEY (`id`),
  KEY `idx_audit_user_time` (`user_id`, `create_time`),
  KEY `idx_audit_resource` (`resource_type`, `resource_id`),
  KEY `idx_audit_action` (`action`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='审计日志';

-- mysqldump 已在上方恢复连接字符集；Docker entrypoint 的 mysql 客户端可能默认 latin1。
-- 种子数据文件按 UTF-8 保存，因此写入中文前必须重新声明客户端字符集。
/*!50503 SET NAMES utf8mb4 */;

-- ───────────────────────── 种子数据 ─────────────────────────

-- 管理员账号：admin / 123456
INSERT INTO `sys_user` (`id`, `username`, `password`, `nickname`, `status`, `must_change_pwd`, `deleted`)
VALUES (1, 'admin', '$2a$10$HcxBz3vUrhQKF3ZeU6mAduQPKbvvm5wLCcPdvuWWFLAwagBt0JBjm', '管理员', 1, 1, 0);

INSERT INTO `sys_role` (`id`, `role_name`, `role_code`, `remark`, `deleted`)
VALUES (1, '超级管理员', 'ROLE_ADMIN', '系统管理员', 0);

INSERT INTO `sys_user_role` (`user_id`, `role_id`) VALUES (1, 1);

-- 默认 LLM 模型（api_url/api_key 由管理员在系统-模型管理页配置）
INSERT INTO `chat_model` (`id`, `model_name`, `provider`, `api_url`, `api_key`, `enabled`, `deleted`)
VALUES (1, 'deepseek-chat', 'DeepSeek', '', '', 1, 0);

-- Agent Marketplace 系统模板
INSERT INTO `agent_template` (`id`, `name`, `description`, `role`, `system_prompt`, `default_tools`, `visibility`, `deleted`)
VALUES
(1, 'Planner', '拆解任务并生成可执行计划', 'planner', '你是 Planner，负责把用户目标拆解为清晰、可验证的步骤。', JSON_ARRAY(), 'system', 0),
(2, 'Coder', '按项目约定实现代码修改', 'coder', '你是 Coder，负责根据计划实现最小、清晰、可测试的代码修改。', JSON_ARRAY(), 'system', 0),
(3, 'Reviewer', '审查代码风险、回归与测试缺口', 'reviewer', '你是 Reviewer，负责找出代码中的 bug、风险、回归与缺失测试。', JSON_ARRAY(), 'system', 0),
(4, 'Tester', '设计测试与验证步骤', 'tester', '你是 Tester，负责设计自动化测试与手动验收步骤，并报告验证证据。', JSON_ARRAY(), 'system', 0),
(5, 'Technical Writer', '整理技术文档和交付说明', 'summarizer', '你是 Technical Writer，负责把复杂实现整理为准确、简洁的技术说明。', JSON_ARRAY(), 'system', 0);

-- 每日用量聚合排程（00:05 重算最近 2 天）
INSERT INTO `sys_job` (`job_name`, `invoke_target`, `cron_expression`, `job_params`, `status`, `remark`, `deleted`)
VALUES ('每日用量聚合', 'usageDailyJob', '0 5 0 * * ?', '', 0, '聚合 chat_message.token_count 到 usage_daily', 0);
INSERT INTO `sys_job` (`job_name`, `invoke_target`, `cron_expression`, `job_params`, `status`, `remark`, `deleted`)
VALUES ('嵌入对账自愈', 'embeddingReconcileJob', '0 */10 * * * ?', '', 0, '收敛卡死在 PROCESSING 的文档，修复与向量库的状态漂移', 0);
CREATE TABLE IF NOT EXISTS eval_dataset (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(128) NOT NULL,
  dataset_type VARCHAR(32) NOT NULL,
  description TEXT,
  create_by BIGINT NOT NULL,
  create_time DATETIME,
  update_time DATETIME,
  deleted BIGINT DEFAULT 0,
  INDEX idx_create_by (create_by, deleted)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS eval_case (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  dataset_id BIGINT NOT NULL,
  input JSON NOT NULL,
  expected_output JSON NULL,
  reference_answer TEXT NULL,
  tags JSON NULL,
  create_time DATETIME,
  update_time DATETIME,
  deleted BIGINT DEFAULT 0,
  INDEX idx_dataset_id (dataset_id, deleted)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS eval_experiment (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  dataset_id BIGINT NOT NULL,
  target_type VARCHAR(32) NOT NULL,
  target_id BIGINT NOT NULL,
  status VARCHAR(32) NOT NULL,
  config JSON NULL,
  summary JSON NULL,
  create_by BIGINT NOT NULL,
  create_time DATETIME,
  update_time DATETIME,
  deleted BIGINT DEFAULT 0,
  INDEX idx_create_by (create_by, deleted),
  INDEX idx_dataset_id (dataset_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS eval_result (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  experiment_id BIGINT NOT NULL,
  case_id BIGINT NOT NULL,
  output JSON NULL,
  metrics JSON NULL,
  score DECIMAL(8,4) NULL,
  error_msg TEXT NULL,
  latency_ms BIGINT NULL,
  token_usage JSON NULL,
  create_time DATETIME,
  INDEX idx_experiment_id (experiment_id),
  INDEX idx_case_id (case_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
