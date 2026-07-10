package middleware

import (
	"fmt"
	"strings"

	"github.com/gin-gonic/gin"
	"go.uber.org/zap"

	"github.com/aiworkspace/backend/internal/service"
)

func auditEligible(method, path string) bool {
	return method != "GET" && !strings.HasPrefix(path, "/api/auth/")
}

// Audit records authenticated state-changing API requests. Fine-grained handler
// audit records remain authoritative for resource IDs and may coexist.
func Audit() gin.HandlerFunc {
	return func(c *gin.Context) {
		c.Next()
		if c.IsAborted() || !auditEligible(c.Request.Method, c.FullPath()) || service.ObservabilitySvc == nil {
			return
		}
		userID := CurrentUserID(c)
		if userID <= 0 {
			return
		}
		_, err := service.ObservabilitySvc.RecordAuditFromContext(c.Request.Context(), service.AuditLogInput{
			UserID: userID, Action: c.Request.Method + " " + c.FullPath(), ResourceType: "api_request",
			IP: c.ClientIP(), UserAgent: c.Request.UserAgent(), Detail: fmt.Sprintf("status=%d", c.Writer.Status()),
		})
		if err != nil {
			zap.L().Warn("记录请求审计日志失败", zap.Error(err))
		}
	}
}
