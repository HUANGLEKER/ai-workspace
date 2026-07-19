CREATE TABLE IF NOT EXISTS `webhook_endpoint` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `create_time` DATETIME(3) DEFAULT NULL,
  `update_time` DATETIME(3) DEFAULT NULL,
  `deleted` BIGINT NOT NULL DEFAULT 0,
  `create_by` BIGINT NOT NULL,
  `name` VARCHAR(128) NOT NULL,
  `path` VARCHAR(128) NOT NULL,
  `event_type` VARCHAR(128) NOT NULL,
  `secret` VARCHAR(255) NOT NULL,
  `target_type` VARCHAR(32) NOT NULL,
  `target_id` BIGINT NOT NULL,
  `status` TINYINT NOT NULL DEFAULT 1,
  PRIMARY KEY (`id`),
  KEY `idx_webhook_endpoint_create_by` (`create_by`),
  KEY `idx_webhook_endpoint_path` (`path`),
  KEY `idx_webhook_endpoint_deleted` (`deleted`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `webhook_event` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `create_time` DATETIME(3) DEFAULT NULL,
  `update_time` DATETIME(3) DEFAULT NULL,
  `deleted` BIGINT NOT NULL DEFAULT 0,
  `endpoint_id` BIGINT NOT NULL,
  `event_id` VARCHAR(128) NOT NULL,
  `event_type` VARCHAR(128) NOT NULL,
  `payload` JSON NOT NULL,
  `status` VARCHAR(32) NOT NULL,
  `error_msg` TEXT,
  `run_id` BIGINT NOT NULL DEFAULT 0,
  PRIMARY KEY (`id`),
  KEY `idx_webhook_event_endpoint_id` (`endpoint_id`),
  UNIQUE KEY `uk_webhook_event_id` (`endpoint_id`, `event_id`),
  KEY `idx_webhook_event_deleted` (`deleted`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
