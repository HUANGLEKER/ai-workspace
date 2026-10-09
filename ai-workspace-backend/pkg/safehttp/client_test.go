package safehttp

import (
	"net"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"
)

func TestPublicOnly(t *testing.T) {
	for _, value := range []string{"127.0.0.1", "::1", "10.1.2.3", "169.254.169.254", "100.64.0.1", "::ffff:127.0.0.1", "192.0.2.1"} {
		if publicIP(net.ParseIP(value)) {
			t.Fatalf("accepted %s", value)
		}
	}
	if !publicIP(net.ParseIP("8.8.8.8")) {
		t.Fatal("public address rejected")
	}
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { t.Error("internal request reached server") }))
	defer server.Close()
	if _, err := NewClient(time.Second).Get(server.URL); err == nil {
		t.Fatal("loopback allowed")
	}
}
