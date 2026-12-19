package migration

import (
	"os"
	"path/filepath"
	"regexp"
	"runtime"
	"sort"
	"strings"
	"testing"
)

var (
	createTablePattern = regexp.MustCompile(`(?i)CREATE\s+TABLE(?:\s+IF\s+NOT\s+EXISTS)?\s+([a-zA-Z0-9_]+)\s*\(`)
	dropTablePattern   = regexp.MustCompile(`(?i)DROP\s+TABLE(?:\s+IF\s+EXISTS)?\s+([a-zA-Z0-9_]+)\s*;`)
)

func TestFileSourceURLUsesSlashPath(t *testing.T) {
	got := FileSourceURL(filepath.Join("db", "migrations_postgres"))
	want := "file://db/migrations_postgres"
	if got != want {
		t.Fatalf("FileSourceURL() = %q, want %q", got, want)
	}
}

func TestValidateActionRejectsUnknownAction(t *testing.T) {
	if err := ValidateAction("sideways"); err == nil {
		t.Fatal("ValidateAction() accepted an unknown action")
	}
}

func TestValidateActionAcceptsSupportedActions(t *testing.T) {
	for _, action := range []string{"up", "down", "steps", "force", "version"} {
		if err := ValidateAction(action); err != nil {
			t.Fatalf("ValidateAction(%q) returned error: %v", action, err)
		}
	}
}

func TestDatabaseURLAndDefaultPath(t *testing.T) {
	cases := []struct {
		driver  string
		dsn     string
		wantURL string
	}{
		{"postgres", "postgres://core_migrator:pw@postgres:5432/workspace_core?sslmode=disable&search_path=core", "pgx5://core_migrator:pw@postgres:5432/workspace_core?sslmode=disable&search_path=core"},
		{"postgres", "postgresql://core_migrator:pw@postgres:5432/workspace_core", "pgx5://core_migrator:pw@postgres:5432/workspace_core"},
		{"", "pgx5://core_migrator:pw@postgres:5432/workspace_core", "pgx5://core_migrator:pw@postgres:5432/workspace_core"},
		{"", "pgx://core_migrator:pw@postgres:5432/workspace_core", "pgx5://core_migrator:pw@postgres:5432/workspace_core"},
	}
	for _, tc := range cases {
		got, err := DatabaseURL(tc.driver, tc.dsn)
		if err != nil {
			t.Fatalf("DatabaseURL(%q, %q) error: %v", tc.driver, tc.dsn, err)
		}
		if got != tc.wantURL {
			t.Fatalf("DatabaseURL(%q, %q) = %q, want %q", tc.driver, tc.dsn, got, tc.wantURL)
		}
	}
	if _, err := DatabaseURL("postgres", ""); err == nil {
		t.Fatal("DatabaseURL must reject empty DSN")
	}
	for _, tc := range []struct {
		name   string
		driver string
		dsn    string
	}{
		{"mysql driver", "mysql", "root:pw@tcp(localhost:3306)/ai_workspace?parseTime=True"},
		{"mysql scheme", "", "mysql://root:pw@localhost:3306/ai_workspace"},
		{"mysql tcp dsn", "", "root:pw@tcp(localhost:3306)/ai_workspace?parseTime=True"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			if got, err := DatabaseURL(tc.driver, tc.dsn); err == nil {
				t.Fatalf("DatabaseURL(%q, %q) = %q, want error", tc.driver, tc.dsn, got)
			}
		})
	}
	if got := DefaultMigrationsPath("postgres"); got != "migrations_postgres" {
		t.Fatalf("DefaultMigrationsPath(postgres) = %q", got)
	}
	if got := DefaultMigrationsPath(""); got != "migrations_postgres" {
		t.Fatalf("DefaultMigrationsPath(\"\") = %q", got)
	}
}

func TestPostgresBaselineParity(t *testing.T) {
	root := migrationRepoRoot(t)
	pgUpPath := filepath.Join(root, "ai-workspace-backend", "migrations_postgres", "000001_init_core.up.sql")
	pgDownPath := filepath.Join(root, "ai-workspace-backend", "migrations_postgres", "000001_init_core.down.sql")
	pgInitPath := filepath.Join(root, "database", "sql", "init_postgres.sql")

	pgUpTables := tableNames(t, pgUpPath, createTablePattern)
	pgDownTables := tableNames(t, pgDownPath, dropTablePattern)
	pgInitTables := tableNames(t, pgInitPath, createTablePattern)
	// The migration runner creates its metadata table outside the business DDL.
	if _, ok := pgInitTables["schema_migrations"]; !ok {
		t.Fatal("init_postgres.sql: missing migration metadata table")
	}
	delete(pgInitTables, "schema_migrations")

	if len(pgUpTables) != 48 || len(pgDownTables) != 48 || len(pgInitTables) != 48 {
		t.Fatalf("table counts mismatch: pg_up=%d pg_down=%d pg_init=%d (want 48 each)", len(pgUpTables), len(pgDownTables), len(pgInitTables))
	}
	var missing []string
	for table := range pgUpTables {
		if _, ok := pgDownTables[table]; !ok {
			missing = append(missing, "down:"+table)
		}
		if _, ok := pgInitTables[table]; !ok {
			missing = append(missing, "init:"+table)
		}
	}
	for table := range pgInitTables {
		if _, ok := pgUpTables[table]; !ok {
			missing = append(missing, "up:"+table)
		}
	}
	sort.Strings(missing)
	if len(missing) > 0 {
		t.Fatalf("PostgreSQL baseline table mismatch: %s", strings.Join(missing, ", "))
	}

	pgUpBytes, err := os.ReadFile(pgUpPath)
	if err != nil {
		t.Fatalf("read %s: %v", pgUpPath, err)
	}
	pgUp := string(pgUpBytes)
	idxMatches := regexp.MustCompile(`(?im)^CREATE\s+INDEX\s+([a-z0-9_]+)\s+ON\s+`).FindAllStringSubmatch(pgUp, -1)
	seen := make(map[string]bool, len(idxMatches))
	for _, m := range idxMatches {
		if seen[m[1]] {
			t.Fatalf("duplicate PostgreSQL index name %q", m[1])
		}
		seen[m[1]] = true
	}
	for _, fragment := range []string{
		"reply_to_message_id BIGINT",
		"prompt_tokens BIGINT DEFAULT NULL",
		"cost NUMERIC(12,6) DEFAULT NULL",
		"pinned BOOLEAN NOT NULL DEFAULT FALSE",
		"favorite BOOLEAN NOT NULL DEFAULT FALSE",
		"payload TEXT NOT NULL",
		"active_version BIGINT NOT NULL DEFAULT 0",
		"CONSTRAINT uk_async_operation_idempotency_deleted UNIQUE (idempotency_key, deleted)",
		"CONSTRAINT uk_workflow_run_idempotency UNIQUE (user_id, workflow_id, idempotency_key, deleted)",
		"CONSTRAINT uk_webhook_event_id UNIQUE (endpoint_id, event_id)",
		"CONSTRAINT uk_workflow_run_event_sequence UNIQUE (run_id, sequence)",
		"CONSTRAINT uk_workflow_run_step_attempt UNIQUE (run_id, node_id, attempt, deleted)",
		"CONSTRAINT uk_workflow_approval_node UNIQUE (run_id, node_id, deleted)",
		"CONSTRAINT uk_usage_daily_user_date_model UNIQUE (user_id, stat_date, model_name)",
		"pg_get_serial_sequence('sys_user', 'id')",
	} {
		if !strings.Contains(pgUp, fragment) {
			t.Fatalf("migrations_postgres up missing %q", fragment)
		}
	}

	pgInitBytes, err := os.ReadFile(pgInitPath)
	if err != nil {
		t.Fatalf("read %s: %v", pgInitPath, err)
	}
	pgInit := string(pgInitBytes)
	if !strings.Contains(pgInit, "INSERT INTO schema_migrations (version, dirty) VALUES (2, false)") {
		t.Fatal("init_postgres.sql: expected a clean v2 snapshot")
	}
	lifecycle := regexp.MustCompile(`(?is)CREATE TABLE kb_lifecycle_task\s*\(.*?\);`).FindString(pgInit)
	agentRun := regexp.MustCompile(`(?is)CREATE TABLE agent_stream_run\s*\(.*?\);`).FindString(pgInit)
	if !strings.Contains(lifecycle, "lease_owner") || !strings.Contains(lifecycle, "lease_until") {
		t.Fatal("init_postgres.sql: lifecycle lease columns missing from kb_lifecycle_task")
	}
	if strings.Contains(agentRun, "lease_owner") || strings.Contains(agentRun, "lease_until") {
		t.Fatal("init_postgres.sql: lifecycle lease columns leaked into agent_stream_run")
	}
}

func migrationRepoRoot(t *testing.T) string {
	t.Helper()
	_, currentFile, _, ok := runtime.Caller(0)
	if !ok {
		t.Fatal("runtime.Caller() failed")
	}
	return filepath.Clean(filepath.Join(filepath.Dir(currentFile), "..", "..", ".."))
}

func tableNames(t *testing.T, path string, pattern *regexp.Regexp) map[string]struct{} {
	t.Helper()
	content, err := os.ReadFile(path)
	if err != nil {
		t.Fatalf("read %s: %v", path, err)
	}
	names := make(map[string]struct{})
	for _, match := range pattern.FindAllStringSubmatch(string(content), -1) {
		names[strings.ToLower(match[1])] = struct{}{}
	}
	return names
}
