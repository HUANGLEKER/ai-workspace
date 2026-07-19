package fastapi

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/aiworkspace/backend/pkg/reqid"
)

func newTestClient(handler http.HandlerFunc) *fastapiClient {
	server := httptest.NewServer(handler)
	return &fastapiClient{
		baseURL: server.URL,
		httpClient: &http.Client{
			Timeout: time.Second,
		},
		streamClient: &http.Client{
			Timeout: time.Second,
		},
	}
}

func writeStandardResp(t *testing.T, w http.ResponseWriter, code int, message string, data any) {
	t.Helper()
	w.Header().Set("Content-Type", "application/json")
	if err := json.NewEncoder(w).Encode(standardResp{
		Code:    code,
		Message: message,
		Data:    mustRawJSON(t, data),
	}); err != nil {
		t.Fatalf("encode response: %v", err)
	}
}

func mustRawJSON(t *testing.T, value any) json.RawMessage {
	t.Helper()
	raw, err := json.Marshal(value)
	if err != nil {
		t.Fatalf("marshal raw json: %v", err)
	}
	return raw
}

func TestPostForDataPropagatesRequestID(t *testing.T) {
	client := newTestClient(func(w http.ResponseWriter, r *http.Request) {
		if got := r.Header.Get(reqid.Header); got != "rid-api-upgrade" {
			t.Fatalf("request id header = %q", got)
		}
		writeStandardResp(t, w, 200, "ok", map[string]string{"ok": "yes"})
	})

	ctx := reqid.With(context.Background(), "rid-api-upgrade")
	if _, err := client.PostForData(ctx, "/memory/search", map[string]string{"q": "hello"}); err != nil {
		t.Fatalf("PostForData returned error: %v", err)
	}
}

func TestPostForDataRetriesTransientHTTPError(t *testing.T) {
	attempts := 0
	client := newTestClient(func(w http.ResponseWriter, r *http.Request) {
		attempts++
		if attempts == 1 {
			http.Error(w, "temporary upstream overload", http.StatusBadGateway)
			return
		}
		writeStandardResp(t, w, 200, "ok", map[string]string{"ok": "yes"})
	})

	if _, err := client.PostForData(context.Background(), "/workflow/run", map[string]string{"input": "run"}); err != nil {
		t.Fatalf("PostForData returned error: %v", err)
	}
	if attempts != 2 {
		t.Fatalf("attempts = %d, want 2", attempts)
	}
}

func TestPostForDataDoesNotRetryClientHTTPError(t *testing.T) {
	attempts := 0
	client := newTestClient(func(w http.ResponseWriter, r *http.Request) {
		attempts++
		http.Error(w, "bad internal request", http.StatusBadRequest)
	})

	_, err := client.PostForData(context.Background(), "/workflow/run", map[string]string{"input": "run"})
	if err == nil {
		t.Fatal("PostForData returned nil error")
	}
	if attempts != 1 {
		t.Fatalf("attempts = %d, want 1", attempts)
	}
}

func TestPostForDataReturnsStructuredBusinessError(t *testing.T) {
	client := newTestClient(func(w http.ResponseWriter, r *http.Request) {
		writeStandardResp(t, w, 422, "invalid workflow definition", map[string]string{"field": "definition"})
	})

	_, err := client.PostForData(context.Background(), "/workflow/run", map[string]string{"input": "run"})
	if err == nil {
		t.Fatal("PostForData returned nil error")
	}
	var apiErr *Error
	if !errors.As(err, &apiErr) {
		t.Fatalf("error type = %T, want *fastapi.Error: %v", err, err)
	}
	if apiErr.Path != "/workflow/run" || apiErr.Code != 422 || apiErr.Message != "invalid workflow definition" {
		t.Fatalf("structured error mismatch: %+v", apiErr)
	}
}

func TestStreamDoesNotRetryTransientHTTPError(t *testing.T) {
	attempts := 0
	client := newTestClient(func(w http.ResponseWriter, r *http.Request) {
		attempts++
		http.Error(w, `{"llm_config":{"api_key":"sk-secret"}}`, http.StatusBadGateway)
	})
	err := client.Stream(context.Background(), "/agent/run/stream", map[string]string{"input": "run"}, func(string) error { return nil })
	if err == nil {
		t.Fatal("Stream returned nil error")
	}
	if attempts != 1 {
		t.Fatalf("attempts=%d, want 1", attempts)
	}
}

func TestHTTPErrorRedactsBodyAndKeepsRequestID(t *testing.T) {
	client := newTestClient(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set(reqid.Header, "downstream-rid")
		http.Error(w, `{"llm_config":{"api_key":"sk-secret"}}`, http.StatusUnprocessableEntity)
	})
	_, err := client.PostForData(context.Background(), "/chat", map[string]string{"input": "run"})
	var apiErr *Error
	if !errors.As(err, &apiErr) {
		t.Fatalf("error=%T, want *Error", err)
	}
	if apiErr.RequestID != "downstream-rid" {
		t.Fatalf("requestID=%q", apiErr.RequestID)
	}
	if strings.Contains(err.Error(), "sk-secret") || strings.Contains(err.Error(), "llm_config") {
		t.Fatalf("sensitive downstream body leaked: %v", err)
	}
}
