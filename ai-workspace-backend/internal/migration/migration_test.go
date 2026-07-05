package migration

import (
	"path/filepath"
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
