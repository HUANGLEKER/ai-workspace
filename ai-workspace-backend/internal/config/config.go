package config

import (
	"crypto/tls"
	"crypto/x509"
	"fmt"
	"os"
	"strings"

	"github.com/spf13/viper"
)

type Config struct {
	Server      ServerConfig      `mapstructure:"server"`
	Database    DatabaseConfig    `mapstructure:"database"`
	Redis       RedisConfig       `mapstructure:"redis"`
	JWT         JWTConfig         `mapstructure:"jwt"`
	FastAPI     FastAPIConfig     `mapstructure:"fastapi"`
	MinIO       MinIOConfig       `mapstructure:"minio"`
	MeiliSearch MeiliSearchConfig `mapstructure:"meilisearch"`
	Log         LogConfig         `mapstructure:"log"`
	RateLimit   RateLimitConfig   `mapstructure:"ratelimit"`
	Upload      UploadConfig      `mapstructure:"upload"`
	Security    SecurityConfig    `mapstructure:"security"`
	CORS        CORSConfig        `mapstructure:"cors"`
	Tracing     TracingConfig     `mapstructure:"tracing"`
}

// TracingConfig 控制 OpenTelemetry 分布式链路追踪（全链路可观测性）。
type TracingConfig struct {
	// ServiceName 在 APM 后端中标识本服务；为空时回退 "ai-workspace-backend"
	ServiceName string `mapstructure:"service_name"`
	// Endpoint 为 OTLP/HTTP 采集端点（host:port，如 localhost:4318）；为空则不启用追踪
	Endpoint string `mapstructure:"endpoint"`
}

type SecurityConfig struct {
	// 敏感字段（chat_model.api_key 等）落库加密的密钥；生产务必改并保密
	SecretKey string `mapstructure:"secret_key"`
	// 是否启用登录滑块拼图验证；关闭则登录跳过验证码（便于本地/测试）
	CaptchaEnabled bool `mapstructure:"captcha_enabled"`
}

type CORSConfig struct {
	// 允许的跨域来源列表；含 "*" 或为空时放通所有来源（仅本地/单用户安全）
	AllowedOrigins []string `mapstructure:"allowed_origins"`
}

type RateLimitConfig struct {
	// 普通用户每分钟允许的 LLM 端点请求数；<=0 表示关闭限流
	LLMPerMinute int `mapstructure:"llm_per_minute"`
	// 管理员每分钟限额（通常更宽松）；<=0 时回退用 LLMPerMinute
	LLMPerMinuteAdmin int `mapstructure:"llm_per_minute_admin"`
	// 登录接口每分钟每 IP 允许的请求数（防爆破）；<=0 表示关闭
	LoginPerMinute int `mapstructure:"login_per_minute"`
	// LLM 每用户自然日调用额度；<=0 表示关闭。
	LLMDailyQuota int `mapstructure:"llm_daily_quota"`
	// 管理员日额度；<=0 时回退 LLMDailyQuota。
	LLMDailyQuotaAdmin int `mapstructure:"llm_daily_quota_admin"`
	// 同一用户、同一服务端解析模型每分钟额度；无法解析时归入 default。
	ModelPerMinute int `mapstructure:"model_per_minute"`
}

type UploadConfig struct {
	// 单文件大小上限（MB）；<=0 表示不限制
	MaxSizeMB int `mapstructure:"max_size_mb"`
	// 文件中心允许的扩展名（小写含点，如 .pdf）；为空表示不限制
	FileExts []string `mapstructure:"file_exts"`
	// 知识库文档允许的扩展名；为空表示不限制
	DocExts []string `mapstructure:"doc_exts"`
}

type ServerConfig struct {
	Port           int      `mapstructure:"port"`
	Mode           string   `mapstructure:"mode"`
	TrustedProxies []string `mapstructure:"trusted_proxies"`
}

type DatabaseConfig struct {
	Driver          string `mapstructure:"driver"`
	DSN             string `mapstructure:"dsn"`
	MaxOpenConns    int    `mapstructure:"max_open_conns"`
	MaxIdleConns    int    `mapstructure:"max_idle_conns"`
	ConnMaxLifetime int    `mapstructure:"conn_max_lifetime"`
}

type RedisConfig struct {
	Addr     string `mapstructure:"addr"`
	Password string `mapstructure:"password"`
	DB       int    `mapstructure:"db"`
}

type JWTConfig struct {
	Secret string `mapstructure:"secret"`
	Expire int64  `mapstructure:"expire"`
}

type FastAPITLSConfig struct {
	CAFile     string `mapstructure:"ca_file"`
	CertFile   string `mapstructure:"cert_file"`
	KeyFile    string `mapstructure:"key_file"`
	ServerName string `mapstructure:"server_name"`
}

type FastAPIConfig struct {
	BaseURL string           `mapstructure:"base_url"`
	Timeout int              `mapstructure:"timeout"`
	TLS     FastAPITLSConfig `mapstructure:"tls"`
}

type MinIOConfig struct {
	Endpoint  string `mapstructure:"endpoint"`
	AccessKey string `mapstructure:"access_key"`
	SecretKey string `mapstructure:"secret_key"`
	Bucket    string `mapstructure:"bucket"`
	UseSSL    bool   `mapstructure:"use_ssl"`
}

type MeiliSearchConfig struct {
	URL string `mapstructure:"url"`
}

type LogConfig struct {
	Level      string `mapstructure:"level"`
	Filename   string `mapstructure:"filename"`
	MaxSize    int    `mapstructure:"max_size"`
	MaxBackups int    `mapstructure:"max_backups"`
	MaxAge     int    `mapstructure:"max_age"`
	Compress   bool   `mapstructure:"compress"`
}

var Global *Config

func Load(cfgFile string) error {
	if cfgFile != "" {
		viper.SetConfigFile(cfgFile)
	} else {
		viper.SetConfigName("config")
		viper.SetConfigType("yaml")
		viper.AddConfigPath(".")
		viper.AddConfigPath("./config")
	}

	// 支持环境变量覆盖，如 APP_SERVER_PORT=9090
	viper.SetEnvPrefix("APP")
	viper.SetEnvKeyReplacer(strings.NewReplacer(".", "_"))
	viper.AutomaticEnv()

	if err := viper.ReadInConfig(); err != nil {
		return fmt.Errorf("read config: %w", err)
	}

	Global = &Config{}
	if err := viper.Unmarshal(Global); err != nil {
		return fmt.Errorf("unmarshal config: %w", err)
	}
	driver, err := DetectDatabaseDriver(Global.Database.Driver, Global.Database.DSN)
	if err != nil {
		return err
	}
	Global.Database.Driver = driver
	ApplyPostgresPoolDefaults(&Global.Database)
	return Global.Validate()
}

func (c *Config) Validate() error {
	if strings.ToLower(c.Server.Mode) != "release" {
		return nil
	}
	const defaultJWT = "ai-workspace-jwt-secret-change-in-production"
	if strings.TrimSpace(c.JWT.Secret) == "" || c.JWT.Secret == defaultJWT || len(c.JWT.Secret) < 32 {
		return fmt.Errorf("jwt.secret must be a non-default secret of at least 32 characters in release mode")
	}
	if strings.TrimSpace(c.Security.SecretKey) == "" || c.Security.SecretKey == c.JWT.Secret || len(c.Security.SecretKey) < 32 {
		return fmt.Errorf("security.secret_key must be independent and at least 32 characters in release mode")
	}
	if c.MinIO.AccessKey == "minioadmin" || c.MinIO.SecretKey == "minioadmin" {
		return fmt.Errorf("default MinIO credentials are forbidden in release mode")
	}
	return c.FastAPI.TLS.Validate()
}

func (c FastAPITLSConfig) Validate() error {
	if strings.TrimSpace(c.CAFile) == "" || strings.TrimSpace(c.CertFile) == "" ||
		strings.TrimSpace(c.KeyFile) == "" || strings.TrimSpace(c.ServerName) == "" {
		return fmt.Errorf("fastapi.tls requires ca_file, cert_file, key_file, and server_name")
	}
	caPEM, err := os.ReadFile(c.CAFile)
	if err != nil {
		return fmt.Errorf("read fastapi.tls.ca_file: %w", err)
	}
	roots := x509.NewCertPool()
	if !roots.AppendCertsFromPEM(caPEM) {
		return fmt.Errorf("parse fastapi.tls.ca_file: no certificate found")
	}
	if _, err := tls.LoadX509KeyPair(c.CertFile, c.KeyFile); err != nil {
		return fmt.Errorf("load fastapi.tls client certificate: %w", err)
	}
	return nil
}

// DetectDatabaseDriver validates and normalizes the database driver (PostgreSQL only).
func DetectDatabaseDriver(driver, dsn string) (string, error) {
	switch strings.ToLower(strings.TrimSpace(driver)) {
	case "", "postgres", "postgresql", "pgx", "pgx5":
	default:
		return "", fmt.Errorf("unsupported database driver %q (only postgres is supported)", driver)
	}
	lowerDSN := strings.ToLower(strings.TrimSpace(dsn))
	if lowerDSN != "" {
		if strings.HasPrefix(lowerDSN, "postgres://") ||
			strings.HasPrefix(lowerDSN, "postgresql://") ||
			strings.HasPrefix(lowerDSN, "pgx5://") ||
			strings.HasPrefix(lowerDSN, "pgx://") {
			return "postgres", nil
		}
		if strings.Contains(lowerDSN, "://") || strings.Contains(lowerDSN, "@tcp(") {
			return "", fmt.Errorf("unsupported database DSN (only PostgreSQL is supported)")
		}
	}
	return "postgres", nil
}

// ApplyPostgresPoolDefaults applies recommended initial PG18 pool settings when unset.
func ApplyPostgresPoolDefaults(cfg *DatabaseConfig) {
	if cfg.MaxOpenConns <= 0 {
		cfg.MaxOpenConns = 25
	}
	if cfg.MaxIdleConns <= 0 {
		cfg.MaxIdleConns = 10
	}
	if cfg.ConnMaxLifetime <= 0 {
		cfg.ConnMaxLifetime = 3600
	}
}
