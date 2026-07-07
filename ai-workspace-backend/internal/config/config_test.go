package config

import "testing"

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
