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
