UPDATE kb_chunk_metadata SET start_offset = 0 WHERE start_offset IS NULL;
UPDATE kb_chunk_metadata SET end_offset = 0 WHERE end_offset IS NULL;
ALTER TABLE kb_chunk_metadata ALTER COLUMN start_offset SET DEFAULT 0;
ALTER TABLE kb_chunk_metadata ALTER COLUMN start_offset SET NOT NULL;
ALTER TABLE kb_chunk_metadata ALTER COLUMN end_offset SET DEFAULT 0;
ALTER TABLE kb_chunk_metadata ALTER COLUMN end_offset SET NOT NULL;
ALTER TABLE memory_embedding_task DROP COLUMN IF EXISTS revision;
ALTER TABLE memory_item DROP COLUMN IF EXISTS revision;
