/*!50503 SET NAMES utf8mb4 */;

UPDATE `sys_job`
SET `job_name` = '每日用量聚合',
    `remark` = '聚合 chat_message.token_count 到 usage_daily'
WHERE `invoke_target` = 'usageDailyJob';

UPDATE `sys_job`
SET `job_name` = '嵌入对账自愈',
    `remark` = '收敛卡死在 PROCESSING 的文档，修复与向量库的状态漂移'
WHERE `invoke_target` = 'embeddingReconcileJob';

UPDATE `sys_job_log`
SET `job_name` = CASE `invoke_target`
    WHEN 'usageDailyJob' THEN '每日用量聚合'
    WHEN 'embeddingReconcileJob' THEN '嵌入对账自愈'
  END
WHERE `invoke_target` IN ('usageDailyJob', 'embeddingReconcileJob');
