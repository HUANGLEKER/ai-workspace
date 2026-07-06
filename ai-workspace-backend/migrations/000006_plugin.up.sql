CREATE TABLE IF NOT EXISTS `plugin` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `create_time` DATETIME(3) DEFAULT NULL,
  `update_time` DATETIME(3) DEFAULT NULL,
  `deleted` BIGINT NOT NULL DEFAULT 0,
  `create_by` BIGINT NOT NULL,
  `name` VARCHAR(128) NOT NULL,
  `version` VARCHAR(32) NOT NULL,
  `description` VARCHAR(500) DEFAULT '',
  `manifest` JSON NOT NULL,
  `status` TINYINT NOT NULL DEFAULT 1,
  PRIMARY KEY (`id`),
  KEY `idx_plugin_create_by` (`create_by`),
  KEY `idx_plugin_deleted` (`deleted`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
