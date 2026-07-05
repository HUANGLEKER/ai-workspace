// Package migration wraps golang-migrate so schema changes stay explicit and
// separate from the HTTP server startup path.
package migration

import (
	"errors"
	"fmt"
	"path/filepath"

	"github.com/golang-migrate/migrate/v4"
	_ "github.com/golang-migrate/migrate/v4/database/mysql"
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

// ValidateAction rejects unknown CLI actions before a database connection is
// opened.
func ValidateAction(action string) error {
	if _, ok := supportedActions[action]; !ok {
		return fmt.Errorf("unsupported migration action %q", action)
	}
	return nil
}

// Open creates a migration runner backed by MySQL and local SQL files.
func Open(mysqlDSN, migrationsPath string) (*migrate.Migrate, error) {
	return migrate.New(FileSourceURL(migrationsPath), "mysql://"+mysqlDSN)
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
