package migration

import (
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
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
