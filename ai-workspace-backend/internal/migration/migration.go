// Package migration wraps golang-migrate so schema changes stay explicit and
// separate from the HTTP server startup path.
package migration

import (
	"errors"
	"fmt"
	"path/filepath"
	"strings"

	"github.com/aiworkspace/backend/internal/config"
	"github.com/golang-migrate/migrate/v4"
	_ "github.com/golang-migrate/migrate/v4/database/pgx/v5"
	_ "github.com/golang-migrate/migrate/v4/source/file"
)

var supportedActions = map[string]struct{}{
	"up":      {},
	"down":    {},
	"steps":   {},
	"force":   {},
	"version": {},
}

// FileSourceURL converts a local migration directory into the file:// URL that
// golang-migrate expects. filepath.ToSlash keeps the CLI portable on Windows.
func FileSourceURL(path string) string {
	return "file://" + filepath.ToSlash(path)
}

// DefaultMigrationsPath returns the PostgreSQL migration directory.
func DefaultMigrationsPath(_ string) string {
	return "migrations_postgres"
}

// DatabaseURL converts a driver and DSN into the pgx5:// URL scheme expected by
// golang-migrate (never lib/pq).
func DatabaseURL(driver, dsn string) (string, error) {
	resolved, err := config.DetectDatabaseDriver(driver, dsn)
	if err != nil {
		return "", err
	}
	trimmed := strings.TrimSpace(dsn)
	if trimmed == "" {
		return "", fmt.Errorf("empty database DSN")
	}

	if resolved != "postgres" {
		return "", fmt.Errorf("unsupported database driver %q", resolved)
	}
	lower := strings.ToLower(trimmed)
	switch {
	case strings.HasPrefix(lower, "pgx5://"):
		return trimmed, nil
	case strings.HasPrefix(lower, "pgx://"):
		return "pgx5://" + trimmed[len("pgx://"):], nil
	case strings.HasPrefix(lower, "postgresql://"):
		return "pgx5://" + trimmed[len("postgresql://"):], nil
	case strings.HasPrefix(lower, "postgres://"):
		return "pgx5://" + trimmed[len("postgres://"):], nil
	default:
		return "pgx5://" + trimmed, nil
	}
}

// ValidateAction rejects unknown CLI actions before a database connection is
// opened.
func ValidateAction(action string) error {
	if _, ok := supportedActions[action]; !ok {
		return fmt.Errorf("unsupported migration action %q", action)
	}
	return nil
}

// Open creates a PostgreSQL migration runner (pgx5://).
func Open(dsn, migrationsPath string) (*migrate.Migrate, error) {
	driver, err := config.DetectDatabaseDriver("", dsn)
	if err != nil {
		return nil, err
	}
	return OpenWithDriver(driver, dsn, migrationsPath)
}

// OpenWithDriver creates a migration runner backed by the explicit driver and local SQL files.
func OpenWithDriver(driver, dsn, migrationsPath string) (*migrate.Migrate, error) {
	dbURL, err := DatabaseURL(driver, dsn)
	if err != nil {
		return nil, err
	}
	return migrate.New(FileSourceURL(migrationsPath), dbURL)
}

// Run executes a supported migration action. ErrNoChange is treated as a
// successful no-op so repeated local commands are safe.
func Run(m *migrate.Migrate, action string, steps int, version int) error {
	if err := ValidateAction(action); err != nil {
		return err
	}

	var err error
	switch action {
	case "up":
		err = m.Up()
	case "down":
		err = m.Down()
	case "steps":
		err = m.Steps(steps)
	case "force":
		err = m.Force(version)
	case "version":
		_, _, err = m.Version()
	}
	if errors.Is(err, migrate.ErrNoChange) {
		return nil
	}
	return err
}
