ALTER TABLE usage_daily ADD COLUMN unknown_count BIGINT;
CREATE UNIQUE INDEX uk_sys_user_lower_deleted ON sys_user (lower(username), deleted);
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'core_app') THEN
        REVOKE INSERT, UPDATE, DELETE ON schema_migrations FROM core_app;
    END IF;
END $$;
