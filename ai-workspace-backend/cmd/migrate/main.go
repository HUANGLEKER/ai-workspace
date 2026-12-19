package main

import (
	"flag"
	"fmt"
	"net/url"
	"os"

	"github.com/aiworkspace/backend/internal/config"
	migrationpkg "github.com/aiworkspace/backend/internal/migration"
)

func main() {
	cfgFile := flag.String("config", "config.yaml", "配置文件路径")
	path := flag.String("path", "", "migration SQL 文件目录（留空默认使用 migrations_postgres）")
	action := flag.String("action", "up", "执行动作：up/down/steps/force/version")
	steps := flag.Int("steps", 0, "action=steps 时前进或回退的步数，例如 1 或 -1")
	version := flag.Int("version", 0, "action=force 时强制设置的版本号")
	flag.Parse()

	if err := migrationpkg.ValidateAction(*action); err != nil {
		exitErr(err)
	}
	if *action == "steps" && *steps == 0 {
		exitErr(fmt.Errorf("action=steps requires -steps to be non-zero"))
	}
	if *action == "force" && *version <= 0 {
		exitErr(fmt.Errorf("action=force requires -version to be positive"))
	}
	driver, dsn := "postgres", os.Getenv("MIGRATION_DATABASE_DSN")
	if dsn != "" {
		u, err := url.Parse(dsn)
		if err != nil || (u.Scheme != "postgres" && u.Scheme != "postgresql" && u.Scheme != "pgx5") || u.Hostname() == "" || u.User.Username() != "core_migrator" || u.Path != "/workspace_core" || u.Query().Get("search_path") != "core" {
			exitErr(fmt.Errorf("MIGRATION_DATABASE_DSN requires core_migrator, workspace_core and search_path=core"))
		}
	} else if err := config.Load(*cfgFile); err != nil {
		exitErr(fmt.Errorf("load config: %w", err))
	} else {
		driver, dsn = config.Global.Database.Driver, config.Global.Database.DSN
	}

	migrationsPath := *path
	if migrationsPath == "" {
		migrationsPath = migrationpkg.DefaultMigrationsPath(driver)
	}
	runner, err := migrationpkg.OpenWithDriver(driver, dsn, migrationsPath)
	if err != nil {
		exitErr(fmt.Errorf("open migration runner: %w", err))
	}
	defer func() {
		sourceErr, databaseErr := runner.Close()
		if sourceErr != nil || databaseErr != nil {
			fmt.Fprintf(os.Stderr, "close migration runner: source=%v database=%v\n", sourceErr, databaseErr)
		}
	}()

	if *action == "version" {
		version, dirty, err := runner.Version()
		if err != nil {
			exitErr(err)
		}
		fmt.Printf("version=%d dirty=%t\n", version, dirty)
		return
	}

	if err := migrationpkg.Run(runner, *action, *steps, *version); err != nil {
		exitErr(err)
	}
	fmt.Printf("migration %s completed\n", *action)
}

func exitErr(err error) {
	fmt.Fprintln(os.Stderr, err)
	os.Exit(1)
}
