ALTER TABLE `kb_document`
  ADD COLUMN `active_version` bigint NOT NULL DEFAULT 0 COMMENT '当前允许检索的索引版本' AFTER `indexed_version`;

UPDATE `kb_document`
SET `active_version` = `indexed_version`
WHERE `indexed_version` > 0;

UPDATE `kb_document`
SET `active_version` = 1
WHERE `status` = 'DONE'
  AND `indexed_version` = 0;
