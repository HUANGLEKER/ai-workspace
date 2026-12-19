package config

import (
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/x509"
	"crypto/x509/pkix"
	"encoding/pem"
	"math/big"
	"os"
	"path/filepath"
	"testing"
	"time"
)

func TestDetectDatabaseDriver(t *testing.T) {
	validCases := []struct {
		name   string
		driver string
		dsn    string
		want   string
	}{
		{name: "default empty", driver: "", dsn: "", want: "postgres"},
		{name: "explicit postgres", driver: "postgres", dsn: "", want: "postgres"},
		{name: "explicit postgresql", driver: "postgresql", dsn: "", want: "postgres"},
		{name: "explicit pgx5", driver: "pgx5", dsn: "", want: "postgres"},
		{name: "explicit pgx", driver: "pgx", dsn: "", want: "postgres"},
		{name: "auto postgres scheme", driver: "", dsn: "postgres://core_app:pw@postgres:5432/workspace_core?sslmode=disable&search_path=core&TimeZone=UTC", want: "postgres"},
		{name: "auto postgresql scheme", driver: "", dsn: "postgresql://core_app:pw@postgres:5432/workspace_core", want: "postgres"},
		{name: "auto pgx5 scheme", driver: "", dsn: "pgx5://core_app:pw@postgres:5432/workspace_core", want: "postgres"},
		{name: "key-value postgres dsn", driver: "", dsn: "host=localhost user=core_app dbname=workspace_core sslmode=disable", want: "postgres"},
	}
	for _, tc := range validCases {
		t.Run(tc.name, func(t *testing.T) {
			got, err := DetectDatabaseDriver(tc.driver, tc.dsn)
			if err != nil {
				t.Fatalf("DetectDatabaseDriver(%q, %q) unexpected error: %v", tc.driver, tc.dsn, err)
			}
			if got != tc.want {
				t.Fatalf("DetectDatabaseDriver(%q, %q) = %q, want %q", tc.driver, tc.dsn, got, tc.want)
			}
		})
	}

	invalidCases := []struct {
		name   string
		driver string
		dsn    string
	}{
		{name: "explicit mysql rejected", driver: "mysql", dsn: "postgres://ignored"},
		{name: "unknown driver rejected", driver: "sqlite", dsn: ""},
		{name: "mysql tcp dsn rejected", driver: "", dsn: "root:pw@tcp(localhost:3306)/ai_workspace?parseTime=True"},
		{name: "mysql scheme dsn rejected", driver: "", dsn: "mysql://root:pw@localhost:3306/ai_workspace"},
	}
	for _, tc := range invalidCases {
		t.Run(tc.name, func(t *testing.T) {
			if got, err := DetectDatabaseDriver(tc.driver, tc.dsn); err == nil {
				t.Fatalf("DetectDatabaseDriver(%q, %q) = %q, want error", tc.driver, tc.dsn, got)
			}
		})
	}
}

func TestLoadRejectsUnsupportedDatabaseDriver(t *testing.T) {
	dir := t.TempDir()
	cfgPath := filepath.Join(dir, "config.yaml")
	content := "server:\n  mode: debug\ndatabase:\n  driver: \"mysql\"\n  dsn: \"root:pw@tcp(localhost:3306)/ai_workspace\"\n"
	if err := os.WriteFile(cfgPath, []byte(content), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := Load(cfgPath); err == nil {
		t.Fatal("Load accepted unsupported mysql driver")
	}
}

func TestApplyPostgresPoolDefaults(t *testing.T) {
	cfg := DatabaseConfig{Driver: "postgres"}
	ApplyPostgresPoolDefaults(&cfg)
	if cfg.MaxOpenConns != 25 || cfg.MaxIdleConns != 10 || cfg.ConnMaxLifetime != 3600 {
		t.Fatalf("defaults = %+v, want max_open=25 max_idle=10 conn_max_lifetime=3600", cfg)
	}
	custom := DatabaseConfig{Driver: "postgres", MaxOpenConns: 40, MaxIdleConns: 5, ConnMaxLifetime: 1800}
	ApplyPostgresPoolDefaults(&custom)
	if custom.MaxOpenConns != 40 || custom.MaxIdleConns != 5 || custom.ConnMaxLifetime != 1800 {
		t.Fatalf("custom pool overridden: %+v", custom)
	}
}

func TestLoadDoesNotMutatePostgresDSN(t *testing.T) {
	dir := t.TempDir()
	cfgPath := filepath.Join(dir, "config.yaml")
	const pgDSN = "postgres://core_app:testpw@localhost:5432/workspace_core?sslmode=disable&search_path=core&TimeZone=UTC"
	content := "server:\n  mode: debug\ndatabase:\n  dsn: \"" + pgDSN + "\"\n"
	if err := os.WriteFile(cfgPath, []byte(content), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := Load(cfgPath); err != nil {
		t.Fatalf("Load failed: %v", err)
	}
	if Global.Database.Driver != "postgres" {
		t.Fatalf("driver = %q, want postgres", Global.Database.Driver)
	}
	if Global.Database.DSN != pgDSN {
		t.Fatalf("postgres DSN mutated: got %q, want %q", Global.Database.DSN, pgDSN)
	}
	if Global.Database.MaxOpenConns != 25 || Global.Database.MaxIdleConns != 10 || Global.Database.ConnMaxLifetime != 3600 {
		t.Fatalf("postgres pool defaults not applied: %+v", Global.Database)
	}
}

func TestValidateProductionRejectsDefaultSecrets(t *testing.T) {
	cfg := &Config{
		Server:   ServerConfig{Mode: "release"},
		JWT:      JWTConfig{Secret: "ai-workspace-jwt-secret-change-in-production"},
		Security: SecurityConfig{SecretKey: "separate-field-encryption-secret"},
		MinIO:    MinIOConfig{AccessKey: "app", SecretKey: "safe-minio-secret"},
	}
	if err := cfg.Validate(); err == nil {
		t.Fatal("release mode accepted the published default JWT secret")
	}
}

func TestValidateReleaseRejectsInvalidFastAPITLS(t *testing.T) {
	validTLS := writeTLSFiles(t)
	cases := []struct {
		name string
		tls  FastAPITLSConfig
	}{
		{name: "missing CA", tls: FastAPITLSConfig{CertFile: validTLS.CertFile, KeyFile: validTLS.KeyFile, ServerName: validTLS.ServerName}},
		{name: "missing client certificate", tls: FastAPITLSConfig{CAFile: validTLS.CAFile, KeyFile: validTLS.KeyFile, ServerName: validTLS.ServerName}},
		{name: "missing client key", tls: FastAPITLSConfig{CAFile: validTLS.CAFile, CertFile: validTLS.CertFile, ServerName: validTLS.ServerName}},
		{name: "missing server name", tls: FastAPITLSConfig{CAFile: validTLS.CAFile, CertFile: validTLS.CertFile, KeyFile: validTLS.KeyFile}},
		{name: "unreadable CA", tls: FastAPITLSConfig{CAFile: "missing-ca.pem", CertFile: validTLS.CertFile, KeyFile: validTLS.KeyFile, ServerName: validTLS.ServerName}},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			cfg := validReleaseConfig()
			cfg.FastAPI = FastAPIConfig{BaseURL: "https://ai-runtime-proxy:8443", Timeout: 60, TLS: tc.tls}
			if err := cfg.Validate(); err == nil {
				t.Fatal("Validate accepted invalid FastAPI TLS configuration")
			}
		})
	}
}

func TestValidateReleaseAcceptsValidFastAPITLS(t *testing.T) {
	cfg := validReleaseConfig()
	cfg.FastAPI = FastAPIConfig{
		BaseURL: "https://ai-runtime-proxy:8443",
		Timeout: 60,
		TLS:     writeTLSFiles(t),
	}

	if err := cfg.Validate(); err != nil {
		t.Fatalf("Validate returned error: %v", err)
	}
}

func validReleaseConfig() *Config {
	return &Config{
		Server:   ServerConfig{Mode: "release"},
		JWT:      JWTConfig{Secret: "0123456789abcdef0123456789abcdef"},
		Security: SecurityConfig{SecretKey: "abcdef0123456789abcdef0123456789"},
		MinIO:    MinIOConfig{AccessKey: "app", SecretKey: "safe-minio-secret"},
	}
}

func writeTLSFiles(t *testing.T) FastAPITLSConfig {
	t.Helper()

	caKey, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		t.Fatalf("generate CA key: %v", err)
	}
	caTemplate := &x509.Certificate{
		SerialNumber:          big.NewInt(1),
		Subject:               pkix.Name{CommonName: "test-ca"},
		NotBefore:             time.Now().Add(-time.Minute),
		NotAfter:              time.Now().Add(time.Hour),
		IsCA:                  true,
		BasicConstraintsValid: true,
		KeyUsage:              x509.KeyUsageCertSign | x509.KeyUsageDigitalSignature,
	}
	caDER, err := x509.CreateCertificate(rand.Reader, caTemplate, caTemplate, &caKey.PublicKey, caKey)
	if err != nil {
		t.Fatalf("create CA certificate: %v", err)
	}
	ca, err := x509.ParseCertificate(caDER)
	if err != nil {
		t.Fatalf("parse CA certificate: %v", err)
	}

	clientKey, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		t.Fatalf("generate client key: %v", err)
	}
	clientTemplate := &x509.Certificate{
		SerialNumber: big.NewInt(2),
		Subject:      pkix.Name{CommonName: "gateway"},
		NotBefore:    time.Now().Add(-time.Minute),
		NotAfter:     time.Now().Add(time.Hour),
		KeyUsage:     x509.KeyUsageDigitalSignature,
		ExtKeyUsage:  []x509.ExtKeyUsage{x509.ExtKeyUsageClientAuth},
	}
	clientDER, err := x509.CreateCertificate(rand.Reader, clientTemplate, ca, &clientKey.PublicKey, caKey)
	if err != nil {
		t.Fatalf("create client certificate: %v", err)
	}
	clientKeyDER, err := x509.MarshalECPrivateKey(clientKey)
	if err != nil {
		t.Fatalf("marshal client key: %v", err)
	}

	dir := t.TempDir()
	caFile := filepath.Join(dir, "ca.pem")
	certFile := filepath.Join(dir, "gateway.crt")
	keyFile := filepath.Join(dir, "gateway.key")
	writePEMFile(t, caFile, "CERTIFICATE", caDER)
	writePEMFile(t, certFile, "CERTIFICATE", clientDER)
	writePEMFile(t, keyFile, "EC PRIVATE KEY", clientKeyDER)

	return FastAPITLSConfig{
		CAFile:     caFile,
		CertFile:   certFile,
		KeyFile:    keyFile,
		ServerName: "ai-runtime-proxy",
	}
}

func writePEMFile(t *testing.T, path, blockType string, der []byte) {
	t.Helper()
	if err := os.WriteFile(path, pem.EncodeToMemory(&pem.Block{Type: blockType, Bytes: der}), 0o600); err != nil {
		t.Fatalf("write %s: %v", path, err)
	}
}
