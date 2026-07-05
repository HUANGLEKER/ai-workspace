CREATE TABLE `llm_call_log` (
  `id` bigint NOT NULL AUTO_INCREMENT,
  `user_id` bigint NOT NULL COMMENT '用户ID',
  `request_id` varchar(128) DEFAULT NULL COMMENT '请求ID',
  `trace_id` varchar(128) DEFAULT NULL COMMENT '链路追踪ID',
  `module` varchar(64) NOT NULL COMMENT 'chat/rag/agent/workflow/memory/eval',
  `model_name` varchar(128) NOT NULL COMMENT '模型名称',
  `provider` varchar(128) DEFAULT NULL COMMENT '模型提供商',
  `prompt_tokens` int NOT NULL DEFAULT '0' COMMENT '输入token',
  `completion_tokens` int NOT NULL DEFAULT '0' COMMENT '输出token',
  `total_tokens` int NOT NULL DEFAULT '0' COMMENT '总token',
  `latency_ms` bigint NOT NULL DEFAULT '0' COMMENT '调用延迟毫秒',
  `cost` decimal(12,6) NOT NULL DEFAULT '0.000000' COMMENT '估算成本',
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
