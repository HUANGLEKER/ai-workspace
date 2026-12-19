package service

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/aiworkspace/backend/internal/config"
	goredis "github.com/redis/go-redis/v9"
)

type fakeRuntimeHealthChecker struct {
	up      bool
	latency int64
	err     error
	baseURL string
}

func (f fakeRuntimeHealthChecker) HealthCheck() (bool, int64, error) {
	return f.up, f.latency, f.err
}

func (f fakeRuntimeHealthChecker) BaseURL() string { return f.baseURL }

func TestGetServiceHealthUsesRuntimeReadiness(t *testing.T) {
	config.Global = &config.Config{Redis: config.RedisConfig{Addr: "127.0.0.1:1"}, MinIO: config.MinIOConfig{Endpoint: "127.0.0.1:1"}}
	svc := NewMonitorService(fakeRuntimeHealthChecker{up: true, latency: 17, baseURL: "https://ai-runtime-proxy:8443"}, goredis.NewClient(&goredis.Options{Addr: "127.0.0.1:1"}), fakeDatabasePinger{})
	for _, item := range svc.GetServiceHealth() {
		if item.Name == "FastAPI" {
			if item.Status != "UP" || item.Latency != 17 || item.Target != "https://ai-runtime-proxy:8443" {
				t.Fatalf("FastAPI readiness = %+v", item)
			}
			return
		}
	}
	t.Fatal("健康状态缺少 FastAPI")
}

func TestGetServiceHealthReportsRuntimeReadinessFailure(t *testing.T) {
	config.Global = &config.Config{Redis: config.RedisConfig{Addr: "127.0.0.1:1"}, MinIO: config.MinIOConfig{Endpoint: "127.0.0.1:1"}}
	svc := NewMonitorService(fakeRuntimeHealthChecker{latency: 9, err: errors.New("tls handshake failed"), baseURL: "https://ai-runtime-proxy:8443"}, goredis.NewClient(&goredis.Options{Addr: "127.0.0.1:1"}), fakeDatabasePinger{})
	for _, item := range svc.GetServiceHealth() {
		if item.Name == "FastAPI" {
			if item.Status != "DOWN" || item.Latency != 9 {
				t.Fatalf("FastAPI readiness = %+v", item)
			}
			return
		}
	}
	t.Fatal("健康状态缺少 FastAPI")
}

type fakeDatabasePinger struct{ err error }

func (f fakeDatabasePinger) PingContext(context.Context) error { return f.err }

type deadlineDatabasePinger struct{ sawDeadline bool }

func (f *deadlineDatabasePinger) PingContext(ctx context.Context) error {
	_, f.sawDeadline = ctx.Deadline()
	return errors.New("user:secret@private-db:5432 unavailable")
}

func TestMonitorHealthIncludesDynamicDatabaseName(t *testing.T) {
	config.Global = &config.Config{Redis: config.RedisConfig{Addr: "127.0.0.1:1"}, MinIO: config.MinIOConfig{Endpoint: "127.0.0.1:1"}}
	svc := NewMonitorService(fakeRuntimeHealthChecker{up: true, baseURL: "https://ai-runtime-proxy:8443"}, goredis.NewClient(&goredis.Options{Addr: "127.0.0.1:1"}), fakeDatabasePinger{}).WithDatabaseName("PostgreSQL")
	services := svc.GetServiceHealth()
	found := false
	for _, item := range services {
		if item.Name == "PostgreSQL" {
			found = true
			if item.Status != "UP" {
				t.Fatalf("PostgreSQL status=%q, want UP", item.Status)
			}
		}
	}
	if !found {
		t.Fatal("健康状态缺少 PostgreSQL")
	}
}

func TestMonitorHealthReportsDatabaseDown(t *testing.T) {
	config.Global = &config.Config{Redis: config.RedisConfig{Addr: "127.0.0.1:1"}, MinIO: config.MinIOConfig{Endpoint: "127.0.0.1:1"}}
	svc := NewMonitorService(fakeRuntimeHealthChecker{up: true, baseURL: "https://ai-runtime-proxy:8443"}, goredis.NewClient(&goredis.Options{Addr: "127.0.0.1:1"}), fakeDatabasePinger{err: errors.New("database unavailable")}).WithDatabaseName("PostgreSQL")
	services := svc.GetServiceHealth()
	for _, item := range services {
		if item.Name == "PostgreSQL" {
			if item.Status != "DOWN" || item.Message != "数据库连接不可用" {
				t.Fatalf("PostgreSQL DOWN 映射错误: %+v", item)
			}
			return
		}
	}
	t.Fatal("健康状态缺少 PostgreSQL")
}

func TestMonitorDatabaseProbeUsesDeadlineAndHidesConnectionDetails(t *testing.T) {
	pinger := &deadlineDatabasePinger{}
	svc := NewMonitorService(fakeRuntimeHealthChecker{up: true, baseURL: "https://ai-runtime-proxy:8443"}, goredis.NewClient(&goredis.Options{Addr: "127.0.0.1:1"}), pinger)
	result := svc.checkDatabase()
	if !pinger.sawDeadline {
		t.Fatal("database PingContext 必须携带 deadline")
	}
	if strings.Contains(result.Message, "secret") || strings.Contains(result.Message, "private-db") {
		t.Fatalf("响应泄露连接信息: %q", result.Message)
	}
}

func TestGetServiceHealthIncludesMeiliSearch(t *testing.T) {
	minio := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/minio/health/live" {
			t.Fatalf("MinIO 健康检查路径错误: %s", r.URL.Path)
		}
		w.WriteHeader(http.StatusOK)
	}))
	defer minio.Close()

	meili := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/health" {
			t.Fatalf("MeiliSearch 健康检查路径错误: %s", r.URL.Path)
		}
		_, _ = w.Write([]byte(`{"status":"available"}`))
	}))
	defer meili.Close()

	config.Global = &config.Config{
		Redis: config.RedisConfig{Addr: "127.0.0.1:1"},
		MinIO: config.MinIOConfig{Endpoint: strings.TrimPrefix(minio.URL, "http://")},
		MeiliSearch: config.MeiliSearchConfig{
			URL: meili.URL,
		},
	}

	svc := NewMonitorService(fakeRuntimeHealthChecker{up: true, baseURL: "https://ai-runtime-proxy:8443"}, goredis.NewClient(&goredis.Options{Addr: config.Global.Redis.Addr}), fakeDatabasePinger{})
	services := svc.GetServiceHealth()

	names := make([]string, 0, len(services))
	for _, item := range services {
		names = append(names, item.Name)
		if item.Name == "MeiliSearch" {
			if item.Target != meili.URL+"/health" {
				t.Fatalf("MeiliSearch target = %q, want %q", item.Target, meili.URL+"/health")
			}
			if item.Status != "UP" {
				t.Fatalf("MeiliSearch status = %q, want UP, message=%s", item.Status, item.Message)
			}
			return
		}
	}
	t.Fatalf("依赖服务列表缺少 MeiliSearch，实际: %v", names)
}
