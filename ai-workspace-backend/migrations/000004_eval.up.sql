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
