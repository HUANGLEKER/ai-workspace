package middleware

import (
	"net/http/httptest"
	"testing"

	"github.com/gin-gonic/gin"
)

func TestQuotaLimitUsesAdminOverrideOnlyWhenConfigured(t *testing.T) {
	if got := quotaLimit(20, 100, true); got != 100 {
		t.Fatalf("got %d", got)
	}
	if got := quotaLimit(20, 0, true); got != 20 {
		t.Fatalf("got %d", got)
	}
}

func TestResolvedModelIgnoresUntrustedHeader(t *testing.T) {
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	c.Request = httptest.NewRequest("POST", "/", nil)
	c.Request.Header.Set("X-AI-Workspace-Model", "cheap-forged")
	if got := resolvedModel(c); got != "default" {
		t.Fatalf("got %q", got)
	}
	SetResolvedModel(c, "  expensive-server-model ")
	if got := resolvedModel(c); got != "expensive-server-model" {
		t.Fatalf("got %q", got)
	}
}
