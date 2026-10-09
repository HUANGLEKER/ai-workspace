UPDATE llm_call_log SET prompt_tokens=COALESCE(prompt_tokens,0), completion_tokens=COALESCE(completion_tokens,0), total_tokens=COALESCE(total_tokens,0), cost=COALESCE(cost,0);
ALTER TABLE llm_call_log
  MODIFY prompt_tokens INT NOT NULL DEFAULT 0,
  MODIFY completion_tokens INT NOT NULL DEFAULT 0,
  MODIFY total_tokens INT NOT NULL DEFAULT 0,
  MODIFY cost DECIMAL(12,6) NOT NULL DEFAULT 0;
UPDATE chat_message SET token_count=0 WHERE token_count IS NULL;
UPDATE rag_message SET token_count=0 WHERE token_count IS NULL;
ALTER TABLE chat_message MODIFY token_count INT NOT NULL DEFAULT 0;
ALTER TABLE rag_message MODIFY token_count INT NOT NULL DEFAULT 0;
