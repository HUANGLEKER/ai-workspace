-- Do not infer relationships for old histories with deletions or overlapping turns.
ALTER TABLE chat_message ADD COLUMN reply_to_message_id BIGINT NULL COMMENT '回答关联的用户消息ID';
ALTER TABLE rag_message ADD COLUMN reply_to_message_id BIGINT NULL COMMENT '回答关联的用户消息ID';
