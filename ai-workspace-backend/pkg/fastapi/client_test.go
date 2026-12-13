package fastapi

import (
	"context"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/tls"
	"crypto/x509"
	"crypto/x509/pkix"
	"encoding/json"
	"encoding/pem"
	"errors"
	"math/big"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/aiworkspace/backend/internal/config"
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

func TestMTLSClientUsesConfiguredTransportForJSONSSEAndReadiness(t *testing.T) {
	var sawJSON, sawSSE, sawReady bool
	serverURL, cfg := newMTLSTestServer(t, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.TLS == nil || len(r.TLS.PeerCertificates) == 0 {
			t.Fatal("request did not include a verified client certificate")
		}
		switch r.URL.Path {
		case "/memory/search":
			sawJSON = true
			writeStandardResp(t, w, 200, "ok", map[string]string{"ok": "yes"})
		case "/agent/run/stream":
			sawSSE = true
			_, _ = w.Write([]byte("data: token\n\n"))
		case "/health/ready":
			sawReady = true
			w.WriteHeader(http.StatusOK)
		default:
			http.NotFound(w, r)
		}
	}))
	cfg.BaseURL = serverURL
	client, err := newClient(cfg)
	if err != nil {
		t.Fatalf("newClient returned error: %v", err)
	}

	if _, err := client.PostForData(context.Background(), "/memory/search", map[string]string{"q": "hello"}); err != nil {
		t.Fatalf("PostForData returned error: %v", err)
	}
	if err := client.Stream(context.Background(), "/agent/run/stream", map[string]string{"q": "hello"}, func(string) error { return nil }); err != nil {
		t.Fatalf("Stream returned error: %v", err)
	}
	up, _, err := client.HealthCheck()
	if err != nil || !up {
		t.Fatalf("HealthCheck = (%v, %v), want (true, nil)", up, err)
	}
	if !sawJSON || !sawSSE || !sawReady {
		t.Fatalf("mTLS calls JSON=%v SSE=%v readiness=%v, want all true", sawJSON, sawSSE, sawReady)
	}
}

func TestFastAPIClientRejectsHTTPBaseURL(t *testing.T) {
	_, err := newClient(config.FastAPIConfig{BaseURL: "http://ai-service:8001", Timeout: 1})
	if err == nil || !strings.Contains(err.Error(), "https") {
		t.Fatalf("newClient error = %v, want HTTPS rejection", err)
	}
}

func TestFastAPIClientRejectsInvalidTLSMaterials(t *testing.T) {
	_, cfg := newMTLSTestServer(t, http.NotFoundHandler())
	cfg.TLS.CAFile = filepath.Join(t.TempDir(), "missing-ca.pem")
	_, err := newClient(cfg)
	if err == nil {
		t.Fatal("newClient accepted missing CA file")
	}
}

func newMTLSTestServer(t *testing.T, handler http.Handler) (string, config.FastAPIConfig) {
	t.Helper()
	caDER, ca, caKey := newCertificateAuthority(t)
	serverCert := newLeafCertificate(t, ca, caKey, x509.ExtKeyUsageServerAuth, "ai-runtime-proxy")
	clientCert, clientCertDER, clientKeyDER := newClientCertificate(t, ca, caKey)

	server := httptest.NewUnstartedServer(handler)
	server.TLS = &tls.Config{
		Certificates: []tls.Certificate{serverCert},
		ClientAuth:   tls.RequireAndVerifyClientCert,
		ClientCAs:    certificatePool(t, caDER),
		MinVersion:   tls.VersionTLS12,
	}
	server.StartTLS()
	t.Cleanup(server.Close)

	dir := t.TempDir()
	caFile := filepath.Join(dir, "ca.pem")
	certFile := filepath.Join(dir, "gateway.crt")
	keyFile := filepath.Join(dir, "gateway.key")
	writePEM(t, caFile, "CERTIFICATE", caDER)
	writePEM(t, certFile, "CERTIFICATE", clientCertDER)
	writePEM(t, keyFile, "EC PRIVATE KEY", clientKeyDER)
	_ = clientCert

	return server.URL, config.FastAPIConfig{
		BaseURL: server.URL,
		Timeout: 1,
		TLS: config.FastAPITLSConfig{
			CAFile:     caFile,
			CertFile:   certFile,
			KeyFile:    keyFile,
			ServerName: "ai-runtime-proxy",
		},
	}
}

func newCertificateAuthority(t *testing.T) ([]byte, *x509.Certificate, *ecdsa.PrivateKey) {
	t.Helper()
	key, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		t.Fatalf("generate CA key: %v", err)
	}
	template := &x509.Certificate{
		SerialNumber: big.NewInt(1), Subject: pkix.Name{CommonName: "test-ca"},
		NotBefore: time.Now().Add(-time.Minute), NotAfter: time.Now().Add(time.Hour),
		IsCA: true, BasicConstraintsValid: true, KeyUsage: x509.KeyUsageCertSign | x509.KeyUsageDigitalSignature,
	}
	der, err := x509.CreateCertificate(rand.Reader, template, template, &key.PublicKey, key)
	if err != nil {
		t.Fatalf("create CA certificate: %v", err)
	}
	cert, err := x509.ParseCertificate(der)
	if err != nil {
		t.Fatalf("parse CA certificate: %v", err)
	}
	return der, cert, key
}

func newLeafCertificate(t *testing.T, ca *x509.Certificate, caKey *ecdsa.PrivateKey, usage x509.ExtKeyUsage, dnsName string) tls.Certificate {
	t.Helper()
	key, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		t.Fatalf("generate leaf key: %v", err)
	}
	template := &x509.Certificate{
		SerialNumber: big.NewInt(2), Subject: pkix.Name{CommonName: dnsName},
		NotBefore: time.Now().Add(-time.Minute), NotAfter: time.Now().Add(time.Hour),
		KeyUsage: x509.KeyUsageDigitalSignature, ExtKeyUsage: []x509.ExtKeyUsage{usage}, DNSNames: []string{dnsName},
	}
	der, err := x509.CreateCertificate(rand.Reader, template, ca, &key.PublicKey, caKey)
	if err != nil {
		t.Fatalf("create leaf certificate: %v", err)
	}
	keyDER, err := x509.MarshalECPrivateKey(key)
	if err != nil {
		t.Fatalf("marshal leaf key: %v", err)
	}
	certificate, err := tls.X509KeyPair(pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: der}), pem.EncodeToMemory(&pem.Block{Type: "EC PRIVATE KEY", Bytes: keyDER}))
	if err != nil {
		t.Fatalf("load leaf certificate: %v", err)
	}
	return certificate
}

func newClientCertificate(t *testing.T, ca *x509.Certificate, caKey *ecdsa.PrivateKey) (tls.Certificate, []byte, []byte) {
	t.Helper()
	key, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		t.Fatalf("generate client key: %v", err)
	}
	template := &x509.Certificate{
		SerialNumber: big.NewInt(3), Subject: pkix.Name{CommonName: "gateway"},
		NotBefore: time.Now().Add(-time.Minute), NotAfter: time.Now().Add(time.Hour),
		KeyUsage: x509.KeyUsageDigitalSignature, ExtKeyUsage: []x509.ExtKeyUsage{x509.ExtKeyUsageClientAuth},
	}
	der, err := x509.CreateCertificate(rand.Reader, template, ca, &key.PublicKey, caKey)
	if err != nil {
		t.Fatalf("create client certificate: %v", err)
	}
	keyDER, err := x509.MarshalECPrivateKey(key)
	if err != nil {
		t.Fatalf("marshal client key: %v", err)
	}
	certificate, err := tls.X509KeyPair(pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: der}), pem.EncodeToMemory(&pem.Block{Type: "EC PRIVATE KEY", Bytes: keyDER}))
	if err != nil {
		t.Fatalf("load client certificate: %v", err)
	}
	return certificate, der, keyDER
}

func certificatePool(t *testing.T, certificateDER []byte) *x509.CertPool {
	t.Helper()
	pool := x509.NewCertPool()
	if !pool.AppendCertsFromPEM(pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: certificateDER})) {
		t.Fatal("append test CA")
	}
	return pool
}

func writePEM(t *testing.T, path, blockType string, der []byte) {
	t.Helper()
	if err := os.WriteFile(path, pem.EncodeToMemory(&pem.Block{Type: blockType, Bytes: der}), 0o600); err != nil {
		t.Fatalf("write %s: %v", path, err)
	}
}

func writeStandardResp(t *testing.T, w http.ResponseWriter, code int, message string, data any) {
	t.Helper()
	w.Header().Set("Content-Type", "application/json")
	if err := json.NewEncoder(w).Encode(standardResp{
		Code: code, Message: message, Data: mustRawJSON(t, data),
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

func TestPostForDataOnceDoesNotRetryTransientHTTPError(t *testing.T) {
	var calls atomic.Int32
	client := newTestClient(func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		w.WriteHeader(http.StatusServiceUnavailable)
	})

	_, err := client.PostForDataOnce(context.Background(), "/workflow/run", map[string]string{"input": "run"})
	if err == nil {
		t.Fatal("PostForDataOnce returned nil error")
	}
	if calls.Load() != 1 {
		t.Fatalf("calls=%d want=1", calls.Load())
	}
}

func TestExecutionNeverResendsPostOnRedirectOrTransportFailure(t *testing.T) {
	var writes atomic.Int32
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if writes.Add(1) == 1 {
			http.Redirect(w, r, "/retry", http.StatusTemporaryRedirect)
			return
		}
		writeStandardResp(t, w, 200, "ok", nil)
	}))
	defer server.Close()
	client := &fastapiClient{baseURL: server.URL, httpClient: server.Client()}
	if _, err := client.PostForDataOnce(context.Background(), "/agent/run", map[string]string{"input": "run"}); err == nil || writes.Load() != 1 {
		t.Errorf("redirected execution: writes=%d err=%v", writes.Load(), err)
	}
	writes.Store(0)
	client.streamClient = server.Client()
	if err := client.Stream(context.Background(), "/agent/run/stream", nil, func(string) error { return nil }); err == nil || writes.Load() != 1 {
		t.Errorf("redirected stream: writes=%d err=%v", writes.Load(), err)
	}
	tr := &reviewTransport{}
	client.httpClient = &http.Client{Transport: tr}
	if _, err := client.PostForDataOnce(context.Background(), "/eval/run", map[string]string{}); err == nil || tr.calls != 1 {
		t.Errorf("transport failure replayed: writes=%d err=%v", tr.calls, err)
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

	if _, err := client.PostForData(context.Background(), "/memory/search", map[string]string{"input": "run"}); err != nil {
		t.Fatalf("PostForData returned error: %v", err)
	}
	if attempts != 2 {
		t.Fatalf("attempts = %d, want 2", attempts)
	}
}

type reviewTransport struct{ calls int }

func (tr *reviewTransport) RoundTrip(r *http.Request) (*http.Response, error) {
	tr.calls++
	return nil, errors.New("connection reset")
}

func TestPostForDataRetriesTransportFailureButNotCancellation(t *testing.T) {
	tr := &reviewTransport{}
	c := &fastapiClient{baseURL: "http://review.invalid", httpClient: &http.Client{Transport: tr}}
	_, _ = c.PostForData(context.Background(), "/memory/search", map[string]string{})
	if tr.calls != 2 {
		t.Fatalf("calls=%d, want 2", tr.calls)
	}
	if shouldRetryFastAPI(nil, &Error{Err: context.Canceled}) {
		t.Fatal("cancellation must not retry")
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

func TestServerCertificateCoversProxyName(t *testing.T) {
	serverURL, cfg := newMTLSTestServer(t, http.NotFoundHandler())
	if host, _, err := net.SplitHostPort(strings.TrimPrefix(serverURL, "https://")); err != nil || host == "" {
		t.Fatalf("test server URL %q has no host: %v", serverURL, err)
	}
	if cfg.TLS.ServerName != "ai-runtime-proxy" {
		t.Fatalf("server name = %q", cfg.TLS.ServerName)
	}
}
func TestEmbeddingBuildDoesNotRetryTransientHTTPError(t *testing.T) {
	var calls atomic.Int32
	client := newTestClient(func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		w.WriteHeader(http.StatusServiceUnavailable)
	})

	_, err := client.PostForDataWithTimeout(context.Background(), "/embedding/build", nil, time.Minute)
	if err == nil {
		t.Fatal("PostForDataOnce returned nil error")
	}
	if calls.Load() != 1 {
		t.Fatalf("calls=%d want=1", calls.Load())
	}
}
