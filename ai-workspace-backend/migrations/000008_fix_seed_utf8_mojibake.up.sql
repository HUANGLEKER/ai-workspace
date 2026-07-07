/*!50503 SET NAMES utf8mb4 */;

UPDATE `sys_user`
SET `nickname` = '管理员'
WHERE `id` = 1
  AND `username` = 'admin'
  AND `nickname` IN ('ç®¡ç†å‘˜', '管理员');

UPDATE `agent_template`
SET `description` = CASE `id`
    WHEN 1 THEN '拆解任务并生成可执行计划'
    WHEN 2 THEN '按项目约定实现代码修改'
    WHEN 3 THEN '审查代码风险、回归与测试缺口'
    WHEN 4 THEN '设计测试与验证步骤'
    WHEN 5 THEN '整理技术文档和交付说明'
  END,
  `system_prompt` = CASE `id`
    WHEN 1 THEN '你是 Planner，负责把用户目标拆解为清晰、可验证的步骤。'
    WHEN 2 THEN '你是 Coder，负责根据计划实现最小、清晰、可测试的代码修改。'
    WHEN 3 THEN '你是 Reviewer，负责找出代码中的 bug、风险、回归与缺失测试。'
    WHEN 4 THEN '你是 Tester，负责设计自动化测试与手动验收步骤，并报告验证证据。'
    WHEN 5 THEN '你是 Technical Writer，负责把复杂实现整理为准确、简洁的技术说明。'
  END
WHERE `id` BETWEEN 1 AND 5
  AND `visibility` = 'system';
