package middleware

import "testing"

func TestQuotaLimitUsesAdminOverrideOnlyWhenConfigured(t *testing.T) {
	if got := quotaLimit(20, 100, true); got != 100 {
		t.Fatalf("got %d", got)
	}
	if got := quotaLimit(20, 0, true); got != 20 {
		t.Fatalf("got %d", got)
	}
}

func TestModelNameDefaultsAndTrims(t *testing.T) {
	if got := modelName(""); got != "default" {
		t.Fatalf("got %q", got)
	}
	if got := modelName("  gpt-4.1-mini "); got != "gpt-4.1-mini" {
		t.Fatalf("got %q", got)
	}
}
