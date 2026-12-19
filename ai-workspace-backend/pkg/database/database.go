package database

import (
	"context"
	"errors"
	"fmt"
	"log"
	"os"
	"strings"
	"time"

	"gorm.io/driver/postgres"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"

	"github.com/aiworkspace/backend/internal/config"
)

var (
	DB           *gorm.DB
	activeDriver = "postgres"
)

// Driver returns the normalized active database driver ("postgres").
func Driver() string {
	return activeDriver
}

// DriverLabel returns a human-readable label for the active database driver.
func DriverLabel() string {
	return "PostgreSQL"
}

// LabelForDriver maps a normalized driver identifier to a display label.
func LabelForDriver(driver string) string {
	switch strings.ToLower(strings.TrimSpace(driver)) {
	case "postgres", "postgresql", "pgx", "pgx5":
		return "PostgreSQL"
	default:
		return "Database"
	}
}

// Init opens the PostgreSQL connection pool.
func Init(cfg config.DatabaseConfig) error {
	driver, err := config.DetectDatabaseDriver(cfg.Driver, cfg.DSN)
	if err != nil {
		return err
	}
	if driver != "postgres" {
		return fmt.Errorf("unsupported database driver %q", driver)
	}
	gormLogger := newQueryLogger(log.New(os.Stdout, "", log.LstdFlags))
	gormCfg := &gorm.Config{
		Logger: gormLogger,
		// 禁用默认事务（提升单条写入性能约 30%）
		SkipDefaultTransaction: true,
		// 缓存预编译语句，减少解析开销
		PrepareStmt: true,
	}

	config.ApplyPostgresPoolDefaults(&cfg)
	dialector := postgres.Open(normalizePostgresDSN(cfg.DSN))

	db, err := gorm.Open(dialector, gormCfg)
	if err != nil {
		return err
	}

	sqlDB, err := db.DB()
	if err != nil {
		return err
	}

	sqlDB.SetMaxOpenConns(cfg.MaxOpenConns)
	sqlDB.SetMaxIdleConns(cfg.MaxIdleConns)
	sqlDB.SetConnMaxLifetime(time.Duration(cfg.ConnMaxLifetime) * time.Second)

	DB = db
	activeDriver = driver
	return nil
}

func normalizePostgresDSN(dsn string) string {
	lower := strings.ToLower(dsn)
	if strings.HasPrefix(lower, "pgx5://") {
		return "postgres://" + dsn[len("pgx5://"):]
	}
	if strings.HasPrefix(lower, "pgx://") {
		return "postgres://" + dsn[len("pgx://"):]
	}
	return dsn
}

// Driver errors may contain rejected values even with parameterized SQL.
type queryLogger struct{ logger.Interface }

func newQueryLogger(w logger.Writer) logger.Interface {
	return queryLogger{logger.New(w, logger.Config{SlowThreshold: 200 * time.Millisecond, LogLevel: logger.Warn, ParameterizedQueries: true, IgnoreRecordNotFoundError: true})}
}
func (l queryLogger) LogMode(level logger.LogLevel) logger.Interface {
	return queryLogger{l.Interface.LogMode(level)}
}
func (l queryLogger) ParamsFilter(_ context.Context, sql string, args ...any) (string, []any) {
	return sql, nil
}
func (l queryLogger) Trace(ctx context.Context, begin time.Time, fc func() (string, int64), err error) {
	if errors.Is(err, gorm.ErrRecordNotFound) {
		err = gorm.ErrRecordNotFound
	} else if err != nil {
		err = errors.New("database query failed")
	}
	l.Interface.Trace(ctx, begin, fc, err)
}
