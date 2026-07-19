package middleware

import (
	"fmt"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"go.uber.org/zap"

	"github.com/aiworkspace/backend/internal/common"
	"github.com/aiworkspace/backend/internal/config"
	"github.com/aiworkspace/backend/pkg/logger"
	"github.com/aiworkspace/backend/pkg/redis"
)

const resolvedModelKey = "resolved_llm_model"

func modelName(value string) string {
	if model := strings.TrimSpace(value); model != "" {
		return model
	}
	return "default"
}

// SetResolvedModel 仅供服务端资源解析器写入；客户端 Header 不能作为配额安全边界。
func SetResolvedModel(c *gin.Context, model string) { c.Set(resolvedModelKey, modelName(model)) }

func resolvedModel(c *gin.Context) string {
	value, _ := c.Get(resolvedModelKey)
	model, _ := value.(string)
	return modelName(model)
}

func quotaLimit(normal, admin int, isAdmin bool) int {
	if isAdmin && admin > 0 {
		return admin
	}
	return normal
}

func redisWindowLimit(c *gin.Context, key string, limit int, ttl time.Duration, message string) bool {
	if limit <= 0 {
		return true
	}
	count, err := redis.Client.Incr(c.Request.Context(), key).Result()
	if err != nil {
		logger.Log.Warn("ratelimit redis unavailable, fail-open", zap.Error(err))
		return true
	}
	if count == 1 {
		redis.Client.Expire(c.Request.Context(), key, ttl)
	}
	if count <= int64(limit) {
		return true
	}
	common.Fail(c, common.CodeTooManyRequests, message)
	c.Abort()
	return false
}

// LLMDailyQuota 按用户和自然日限制高成本 LLM 调用；Redis 故障 fail-open。
func LLMDailyQuota() gin.HandlerFunc {
	return func(c *gin.Context) {
		limit := quotaLimit(config.Global.RateLimit.LLMDailyQuota, config.Global.RateLimit.LLMDailyQuotaAdmin, IsAdmin(c))
		day := time.Now().Format("20060102")
		if redisWindowLimit(c, fmt.Sprintf("quota:llm:%d:%s", CurrentUserID(c), day), limit, 25*time.Hour, "今日 LLM 调用额度已用尽") {
			c.Next()
		}
	}
}

// EnforceModelRateLimit 在 handler 完成归属校验并解析真实模型后执行限流。
// 返回 false 表示响应已写入且请求必须停止。
func EnforceModelRateLimit(c *gin.Context, model string) bool {
	SetResolvedModel(c, model)
	key := fmt.Sprintf("rl:model:%d:%s:%d", CurrentUserID(c), resolvedModel(c), time.Now().Unix()/60)
	return redisWindowLimit(c, key, config.Global.RateLimit.ModelPerMinute, 65*time.Second, "该模型请求过于频繁，请稍后再试")
}

func EnforceModelRateLimits(c *gin.Context, models []string) bool {
	for _, model := range models {
		if !EnforceModelRateLimit(c, model) {
			return false
		}
	}
	return true
}

// LLMRateLimit 基于 Redis 固定窗口（每分钟）限流，仅挂在直通 LLM 的高成本端点上。
// key 按「用户 + 路由模板」隔离，限额来自 config.yaml 的 ratelimit.llm_per_minute（<=0 表示关闭）。
// Redis 不可用时 fail-open 放行：限流是成本保护，不能成为 chat 的可用性单点。
func LLMRateLimit() gin.HandlerFunc {
	return func(c *gin.Context) {
		// 限流分级（P3-6）：管理员用更宽松的限额（未配则回退普通限额）
		limit := config.Global.RateLimit.LLMPerMinute
		if IsAdmin(c) {
			if adm := config.Global.RateLimit.LLMPerMinuteAdmin; adm > 0 {
				limit = adm
			}
		}
		if limit <= 0 {
			c.Next()
			return
		}

		// FullPath 取路由模板（如 /api/agent/:id/run），避免按具体 id 拆散计数
		key := fmt.Sprintf("rl:%d:%s:%d",
			CurrentUserID(c), c.FullPath(), time.Now().Unix()/60)

		ctx := c.Request.Context()
		count, err := redis.Client.Incr(ctx, key).Result()
		if err != nil {
			logger.Log.Warn("ratelimit redis unavailable, fail-open", zap.Error(err))
			c.Next()
			return
		}
		if count == 1 {
			// 窗口首次计数时设置过期；多留 5s 余量防止边界上 key 提前消失
			redis.Client.Expire(ctx, key, 65*time.Second)
		}
		if count > int64(limit) {
			common.Fail(c, common.CodeTooManyRequests, "请求过于频繁，请稍后再试")
			c.Abort()
			return
		}
		c.Next()
	}
}

// LoginRateLimit 按客户端 IP 对登录接口做固定窗口限流，防口令爆破/撞库。
// 登录发生在鉴权前、无 userID，故以 IP 为隔离键；限额取 config.ratelimit.login_per_minute（<=0 关闭）。
// 与 LLMRateLimit 一致：Redis 不可用时 fail-open，限流不应成为登录的可用性单点。
func LoginRateLimit() gin.HandlerFunc {
	return func(c *gin.Context) {
		limit := config.Global.RateLimit.LoginPerMinute
		if limit <= 0 {
			c.Next()
			return
		}

		key := fmt.Sprintf("rl:login:%s:%d", c.ClientIP(), time.Now().Unix()/60)

		ctx := c.Request.Context()
		count, err := redis.Client.Incr(ctx, key).Result()
		if err != nil {
			logger.Log.Warn("login ratelimit redis unavailable, fail-open", zap.Error(err))
			c.Next()
			return
		}
		if count == 1 {
			redis.Client.Expire(ctx, key, 65*time.Second)
		}
		if count > int64(limit) {
			common.Fail(c, common.CodeTooManyRequests, "登录尝试过于频繁，请稍后再试")
			c.Abort()
			return
		}
		c.Next()
	}
}
