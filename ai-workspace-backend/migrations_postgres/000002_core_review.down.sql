-- Keep migration metadata protected on rollback.
DROP INDEX uk_sys_user_lower_deleted;
ALTER TABLE usage_daily DROP COLUMN unknown_count;
