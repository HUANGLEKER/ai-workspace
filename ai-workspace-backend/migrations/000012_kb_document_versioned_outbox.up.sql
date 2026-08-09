ALTER TABLE `kb_document`
  ADD COLUMN `desired_version` bigint NOT NULL DEFAULT 1 COMMENT '期望索引版本' AFTER `file_type`,
  ADD COLUMN `indexed_version` bigint NOT NULL DEFAULT 0 COMMENT '已完成索引版本' AFTER `desired_version`;
