package middleware

import "testing"

func TestAuditEligibleSkipsReadsAndAuth(t *testing.T) {
	if auditEligible("GET", "/api/workflow/list") {
		t.Fatal("GET must not be audited")
	}
	if auditEligible("POST", "/api/auth/login") {
		t.Fatal("auth must not be audited")
	}
	if !auditEligible("DELETE", "/api/workflow/1") {
		t.Fatal("write request must be audited")
	}
}
