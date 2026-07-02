package service

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/aiworkspace/backend/internal/config"
	goredis "github.com/redis/go-redis/v9"
)

func TestGetServiceHealthIncludesMeiliSearch(t *testing.T) {
	fastAPI := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		_, _ = w.Write([]byte(`{"code":200,"message":"ok"}`))
	}))
	defer fastAPI.Close()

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

	svc := NewMonitorService(fastAPI.URL, goredis.NewClient(&goredis.Options{Addr: config.Global.Redis.Addr}))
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
