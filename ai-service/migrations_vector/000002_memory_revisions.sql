-- AI Workspace Vector Store Incremental Migration 000002
-- Target database: workspace_vector
-- Target schema:   vector_store
-- Executed by:     vector_migrator
-- Idempotent:      Safe to re-run without destroying existing data.

ALTER TABLE vector_store.memory_vectors
    ADD COLUMN IF NOT EXISTS revision BIGINT NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS vector_store.memory_revisions (
    user_id    BIGINT NOT NULL,
    memory_id  BIGINT NOT NULL,
    revision   BIGINT NOT NULL CHECK (revision > 0),
    deleted    BOOLEAN NOT NULL DEFAULT FALSE,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (user_id, memory_id)
);

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'vector_app') THEN
        GRANT SELECT, INSERT, UPDATE, DELETE ON vector_store.memory_revisions TO vector_app;
    END IF;
END $$;
