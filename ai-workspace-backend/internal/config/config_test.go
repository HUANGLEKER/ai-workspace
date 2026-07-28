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

func TestNormalizeMySQLDSNAddsUTF8MB4Charset(t *testing.T) {
	got := NormalizeMySQLDSN("root:123456@tcp(localhost:3306)/ai_workspace?parseTime=True&loc=Local")
	if got != "root:123456@tcp(localhost:3306)/ai_workspace?charset=utf8mb4&loc=Local&parseTime=True" {
		t.Fatalf("dsn = %q", got)
	}
}

func TestNormalizeMySQLDSNKeepsExplicitCharset(t *testing.T) {
	dsn := "root:123456@tcp(localhost:3306)/ai_workspace?charset=latin1&parseTime=True"
	if got := NormalizeMySQLDSN(dsn); got != dsn {
		t.Fatalf("dsn = %q, want %q", got, dsn)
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
