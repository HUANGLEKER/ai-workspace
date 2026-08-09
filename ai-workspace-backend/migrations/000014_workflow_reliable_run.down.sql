UPDATE `workflow_run`
SET `status` = 'SUCCESS'
WHERE `status` = 'SUCCEEDED';

UPDATE `workflow_run`
SET `status` = 'CANCELED'
WHERE `status` = 'CANCELLED';

UPDATE `workflow_run`
SET `status` = 'FAILED',
    `error_msg` = CONCAT_WS('\n', NULLIF(`error_msg`, ''), CONCAT('P0-2 rollback: ', COALESCE(`error_code`, 'UNKNOWN')))
WHERE `status` = 'UNKNOWN';

ALTER TABLE `workflow_approval`
  DROP INDEX `uk_workflow_approval_node`;

ALTER TABLE `workflow_run_step`
  DROP INDEX `uk_workflow_run_step_attempt`,
  DROP INDEX `idx_workflow_run_step_operation`,
  DROP COLUMN `fencing_token`,
  DROP COLUMN `operation_id`,
  DROP COLUMN `side_effect_status`,
  DROP COLUMN `capability`,
  DROP COLUMN `action_key`,
  DROP COLUMN `input_hash`,
  DROP COLUMN `attempt`;

ALTER TABLE `workflow_run`
  DROP INDEX `uk_workflow_run_idempotency`,
  DROP COLUMN `finished_at`,
  DROP COLUMN `started_at`,
  DROP COLUMN `wake_at`,
  DROP COLUMN `error_code`,
  DROP COLUMN `dispatch_status`,
  DROP COLUMN `checkpoint`,
  DROP COLUMN `generation`,
  DROP COLUMN `definition_snapshot`,
  DROP COLUMN `definition_hash`,
  DROP COLUMN `request_hash`,
  DROP COLUMN `idempotency_key`;

RENAME TABLE `workflow_run_event` TO `workflow_run_event_p0_2_archive`;
