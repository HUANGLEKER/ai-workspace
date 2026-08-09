ALTER TABLE `workflow_run`
  ADD COLUMN `idempotency_key` varchar(191) NULL AFTER `user_id`,
  ADD COLUMN `request_hash` varchar(80) NULL AFTER `idempotency_key`,
  ADD COLUMN `definition_hash` varchar(80) NULL AFTER `request_hash`,
  ADD COLUMN `definition_snapshot` json NULL AFTER `definition_hash`,
  ADD COLUMN `generation` bigint NOT NULL DEFAULT 0 AFTER `definition_snapshot`,
  ADD COLUMN `checkpoint` json NULL AFTER `generation`,
  ADD COLUMN `dispatch_status` varchar(32) DEFAULT NULL AFTER `status`,
  ADD COLUMN `error_code` varchar(64) DEFAULT NULL AFTER `error_msg`,
  ADD COLUMN `wake_at` datetime DEFAULT NULL AFTER `error_code`,
  ADD COLUMN `started_at` datetime DEFAULT NULL AFTER `wake_at`,
  ADD COLUMN `finished_at` datetime DEFAULT NULL AFTER `started_at`;

UPDATE `workflow_run`
SET `status` = 'SUCCEEDED'
WHERE `status` = 'SUCCESS';

UPDATE `workflow_run`
SET `status` = 'CANCELLED'
WHERE `status` = 'CANCELED';

UPDATE `workflow_run`
SET `status` = 'UNKNOWN',
    `error_code` = 'LEGACY_STATE_UNKNOWN'
WHERE `status` IN ('PENDING', 'RUNNING', 'WAITING', 'APPROVAL_REQUIRED');

UPDATE `workflow_run` AS r
LEFT JOIN `workflow` AS w ON w.`id` = r.`workflow_id`
SET r.`idempotency_key` = CONCAT('legacy:', r.`id`),
    r.`request_hash` = CONCAT('sha256:', SHA2(CONCAT_WS(':', r.`workflow_id`, r.`user_id`, COALESCE(CAST(r.`input` AS CHAR), 'null')), 256)),
    r.`definition_snapshot` = COALESCE(CAST(w.`definition` AS JSON), JSON_OBJECT()),
    r.`definition_hash` = CONCAT('sha256:', SHA2(COALESCE(w.`definition`, '{}'), 256)),
    r.`started_at` = r.`start_time`,
    r.`finished_at` = r.`end_time`;

ALTER TABLE `workflow_run`
  MODIFY COLUMN `idempotency_key` varchar(191) NOT NULL,
  MODIFY COLUMN `request_hash` varchar(80) NOT NULL,
  MODIFY COLUMN `definition_hash` varchar(80) NOT NULL,
  MODIFY COLUMN `definition_snapshot` json NOT NULL,
  ADD UNIQUE KEY `uk_workflow_run_idempotency` (`user_id`,`workflow_id`,`idempotency_key`,`deleted`);

ALTER TABLE `workflow_run_step`
  ADD COLUMN `attempt` int NOT NULL DEFAULT 1 AFTER `node_type`,
  ADD COLUMN `input_hash` varchar(80) DEFAULT NULL AFTER `attempt`,
  ADD COLUMN `action_key` varchar(191) DEFAULT NULL AFTER `input_hash`,
  ADD COLUMN `capability` varchar(32) NOT NULL DEFAULT 'PURE' AFTER `action_key`,
  ADD COLUMN `side_effect_status` varchar(32) NOT NULL DEFAULT 'NONE' AFTER `capability`,
  ADD COLUMN `operation_id` bigint DEFAULT NULL AFTER `side_effect_status`,
  ADD COLUMN `fencing_token` bigint NOT NULL DEFAULT 0 AFTER `operation_id`;

WITH ranked_steps AS (
  SELECT `id`, ROW_NUMBER() OVER (PARTITION BY `run_id`, `node_id`, `attempt`, `deleted` ORDER BY `id`) AS `row_num`
  FROM `workflow_run_step`
  WHERE `deleted` = 0
)
UPDATE `workflow_run_step` AS s
JOIN ranked_steps AS r ON r.`id` = s.`id`
SET s.`deleted` = UNIX_TIMESTAMP(CURRENT_TIMESTAMP(3)) * 1000 + s.`id`
WHERE r.`row_num` > 1;

ALTER TABLE `workflow_run_step`
  ADD UNIQUE KEY `uk_workflow_run_step_attempt` (`run_id`,`node_id`,`attempt`,`deleted`),
  ADD KEY `idx_workflow_run_step_operation` (`operation_id`);

WITH ranked_approvals AS (
  SELECT `id`, ROW_NUMBER() OVER (PARTITION BY `run_id`, `node_id`, `deleted` ORDER BY `id`) AS `row_num`
  FROM `workflow_approval`
  WHERE `deleted` = 0
)
UPDATE `workflow_approval` AS a
JOIN ranked_approvals AS r ON r.`id` = a.`id`
SET a.`deleted` = UNIX_TIMESTAMP(CURRENT_TIMESTAMP(3)) * 1000 + a.`id`
WHERE r.`row_num` > 1;

ALTER TABLE `workflow_approval`
  ADD UNIQUE KEY `uk_workflow_approval_node` (`run_id`,`node_id`,`deleted`);

CREATE TABLE `workflow_run_event` (
  `id` bigint NOT NULL AUTO_INCREMENT,
  `run_id` bigint NOT NULL,
  `sequence` bigint NOT NULL,
  `event_type` varchar(64) NOT NULL,
  `payload` json NOT NULL,
  `deleted` bigint NOT NULL DEFAULT 0,
  `create_time` datetime DEFAULT NULL,
  `update_time` datetime DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_workflow_run_event_sequence` (`run_id`,`sequence`),
  KEY `idx_workflow_run_event_run` (`run_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='工作流持久化运行事件';
