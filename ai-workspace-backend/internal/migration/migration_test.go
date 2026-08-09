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
	createTablePattern = regexp.MustCompile(`(?i)CREATE\s+TABLE(?:\s+IF\s+NOT\s+EXISTS)?\s+` + "`?" + `([a-zA-Z0-9_]+)` + "`?" + `\s*\(`)
	dropTablePattern   = regexp.MustCompile(`(?i)DROP\s+TABLE(?:\s+IF\s+EXISTS)?\s+` + "`?" + `([a-zA-Z0-9_]+)` + "`?" + `\s*;`)
)

func TestFileSourceURLUsesSlashPath(t *testing.T) {
	got := FileSourceURL(filepath.Join("db", "migrations"))
	want := "file://db/migrations"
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

func TestSeedSQLResetsClientEncodingToUTF8MB4(t *testing.T) {
	_, currentFile, _, ok := runtime.Caller(0)
	if !ok {
		t.Fatal("runtime.Caller() failed")
	}
	repoRoot := filepath.Clean(filepath.Join(filepath.Dir(currentFile), "..", "..", ".."))
	paths := []string{
		filepath.Join(repoRoot, "ai-workspace", "sql", "init.sql"),
		filepath.Join(repoRoot, "ai-workspace-backend", "migrations", "000001_init.up.sql"),
	}

	for _, path := range paths {
		t.Run(filepath.Base(filepath.Dir(path))+"/"+filepath.Base(path), func(t *testing.T) {
			content, err := os.ReadFile(path)
			if err != nil {
				t.Fatalf("read %s: %v", path, err)
			}
			sql := string(content)
			seedIndex := strings.LastIndex(sql, "种子数据 ─")
			if seedIndex < 0 {
				t.Fatalf("%s does not contain the seed data marker", path)
			}
			prefix := sql[:seedIndex]
			setNamesIndex := strings.LastIndex(prefix, "SET NAMES utf8mb4")
			restoreIndex := strings.LastIndex(prefix, "SET CHARACTER_SET_CLIENT=@OLD_CHARACTER_SET_CLIENT")
			if setNamesIndex < 0 || setNamesIndex < restoreIndex {
				t.Fatalf("%s must execute SET NAMES utf8mb4 after restoring the dump client charset and before inserting UTF-8 seed data", path)
			}
		})
	}
}

func TestMigrationTableOwnershipIsUnique(t *testing.T) {
	repoRoot := migrationRepoRoot(t)
	paths, err := filepath.Glob(filepath.Join(repoRoot, "ai-workspace-backend", "migrations", "*.up.sql"))
	if err != nil {
		t.Fatalf("glob migrations: %v", err)
	}
	owners := make(map[string][]string)
	for _, path := range paths {
		for table := range tableNames(t, path, createTablePattern) {
			owners[table] = append(owners[table], filepath.Base(path))
		}
	}
	var duplicates []string
	for table, files := range owners {
		if len(files) > 1 {
			duplicates = append(duplicates, table+"="+strings.Join(files, ","))
		}
	}
	sort.Strings(duplicates)
	if len(duplicates) != 0 {
		t.Fatalf("tables have multiple migration owners: %s", strings.Join(duplicates, "; "))
	}
}

func TestInitialMigrationDownDropsEveryInitialTable(t *testing.T) {
	repoRoot := migrationRepoRoot(t)
	upPath := filepath.Join(repoRoot, "ai-workspace-backend", "migrations", "000001_init.up.sql")
	downPath := filepath.Join(repoRoot, "ai-workspace-backend", "migrations", "000001_init.down.sql")
	created := tableNames(t, upPath, createTablePattern)
	dropped := tableNames(t, downPath, dropTablePattern)
	var missing []string
	for table := range created {
		if _, ok := dropped[table]; !ok {
			missing = append(missing, table)
		}
	}
	sort.Strings(missing)
	if len(missing) != 0 {
		t.Fatalf("initial down migration does not drop: %s", strings.Join(missing, ", "))
	}
}

func TestKBLifecycleLeaseColumnsBelongToLifecycleTable(t *testing.T) {
	repoRoot := migrationRepoRoot(t)
	paths := []string{
		filepath.Join(repoRoot, "ai-workspace-backend", "migrations", "000001_init.up.sql"),
		filepath.Join(repoRoot, "ai-workspace", "sql", "init.sql"),
	}
	for _, path := range paths {
		content, err := os.ReadFile(path)
		if err != nil {
			t.Fatal(err)
		}
		sql := string(content)
		lifecycle := regexp.MustCompile("(?is)CREATE TABLE `kb_lifecycle_task` \\(.*?\\) ENGINE").FindString(sql)
		agentRun := regexp.MustCompile("(?is)CREATE TABLE `agent_stream_run` \\(.*?\\) ENGINE").FindString(sql)
		if !strings.Contains(lifecycle, "`lease_owner`") || !strings.Contains(lifecycle, "`lease_until`") {
			t.Fatalf("%s: lifecycle lease columns missing from kb_lifecycle_task", path)
		}
		if strings.Contains(agentRun, "`lease_owner`") || strings.Contains(agentRun, "`lease_until`") {
			t.Fatalf("%s: lifecycle lease columns leaked into agent_stream_run", path)
		}
	}
}

func TestKBActiveVersionMigrationAndInitSQLStayAligned(t *testing.T) {
	root := migrationRepoRoot(t)
	upPath := filepath.Join(root, "ai-workspace-backend", "migrations", "000013_kb_document_active_version.up.sql")
	downPath := filepath.Join(root, "ai-workspace-backend", "migrations", "000013_kb_document_active_version.down.sql")
	initPath := filepath.Join(root, "ai-workspace", "sql", "init.sql")

	up, err := os.ReadFile(upPath)
	if err != nil {
		t.Fatalf("read active-version up migration: %v", err)
	}
	down, err := os.ReadFile(downPath)
	if err != nil {
		t.Fatalf("read active-version down migration: %v", err)
	}
	initSQL, err := os.ReadFile(initPath)
	if err != nil {
		t.Fatalf("read init.sql: %v", err)
	}

	requiredUp := []string{
		"ADD COLUMN `active_version` bigint NOT NULL DEFAULT 0",
		"SET `active_version` = `indexed_version`",
		"WHERE `indexed_version` > 0",
		"SET `active_version` = 1",
		"`status` = 'DONE'",
		"`indexed_version` = 0",
	}
	for _, fragment := range requiredUp {
		if !strings.Contains(string(up), fragment) {
			t.Fatalf("up migration missing %q", fragment)
		}
	}
	if !strings.Contains(string(down), "DROP COLUMN `active_version`") {
		t.Fatal("down migration must drop active_version")
	}
	documentDDL := regexp.MustCompile("(?is)CREATE TABLE `kb_document` \\(.*?\\) ENGINE").FindString(string(initSQL))
	if !strings.Contains(documentDDL, "`active_version` bigint NOT NULL DEFAULT '0'") &&
		!strings.Contains(documentDDL, "`active_version` bigint NOT NULL DEFAULT 0") {
		t.Fatal("init.sql kb_document must define active_version default 0")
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
