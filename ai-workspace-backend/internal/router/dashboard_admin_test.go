package router

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/gin-gonic/gin"

	"github.com/aiworkspace/backend/internal/common"
	"github.com/aiworkspace/backend/internal/middleware"
)

func TestDashboardSystemStatsRequiresAdmin(t *testing.T) {
	gin.SetMode(gin.TestMode)
	r := gin.New()
	admin := r.Group("/api", func(c *gin.Context) {
		c.Set(middleware.CtxRoles, []string{"ROLE_USER"})
		c.Next()
	}, middleware.AdminRequired())
	registerDashboardAdminRoutes(admin)

	req := httptest.NewRequest(http.MethodGet, "/api/dashboard/system-stats", nil)
	recorder := httptest.NewRecorder()
	r.ServeHTTP(recorder, req)

	var result struct {
		Code int `json:"code"`
	}
	if err := json.Unmarshal(recorder.Body.Bytes(), &result); err != nil {
		t.Fatalf("解析权限响应失败: %v", err)
	}
	if result.Code != common.CodeForbidden {
		t.Fatalf("普通用户访问系统统计应返回业务码 403，实际 HTTP=%d body=%s", recorder.Code, recorder.Body.String())
	}
}
