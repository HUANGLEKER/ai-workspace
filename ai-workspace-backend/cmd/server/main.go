// main.go 是 AI Workspace Go 后端的启动入口。
// 按依赖顺序初始化：配置 → 日志 → PostgreSQL → Redis → MinIO → FastAPI → 调度器 → HTTP 服务器。
package main

import (
	"context"
	"flag"
	"fmt"
	"net/http"
	"os"
	"os/signal"
	"sync"
	"syscall"
	"time"

	"github.com/gin-gonic/gin"
	"go.uber.org/zap"

	"github.com/aiworkspace/backend/internal/config"
	"github.com/aiworkspace/backend/internal/middleware"
	"github.com/aiworkspace/backend/internal/router"
	"github.com/aiworkspace/backend/internal/scheduler"
	"github.com/aiworkspace/backend/internal/service"
	"github.com/aiworkspace/backend/pkg/crypto"
	"github.com/aiworkspace/backend/pkg/database"
	"github.com/aiworkspace/backend/pkg/fastapi"
	"github.com/aiworkspace/backend/pkg/logger"
	minioPkg "github.com/aiworkspace/backend/pkg/minio"
	redisPkg "github.com/aiworkspace/backend/pkg/redis"
	"github.com/aiworkspace/backend/pkg/tracing"
)

type userAuthStateProvider struct {
	service *service.UserService
}

func (p userAuthStateProvider) GetAuthState(userID int64) (middleware.AuthState, error) {
	state, err := p.service.GetAuthState(userID)
	if err != nil {
		return middleware.AuthState{}, err
	}
	return middleware.AuthState{
		UserID: state.UserID, Enabled: state.Enabled, AuthEpoch: state.AuthEpoch, Roles: state.Roles,
	}, nil
}

type operationConsumerStarter interface {
	Start(context.Context)
}

func startOperationConsumers(ctx context.Context, consumers ...operationConsumerStarter) {
	for _, consumer := range consumers {
		consumer.Start(ctx)
	}
}

type operationConsumerStopper interface {
	Stop()
}

func stopOperationConsumers(
	ctx context.Context,
	cancel context.CancelFunc,
	consumers ...operationConsumerStopper,
) error {
	cancel()

	var waitGroup sync.WaitGroup
	waitGroup.Add(len(consumers))
	for _, consumer := range consumers {
		go func() {
			defer waitGroup.Done()
			consumer.Stop()
		}()
	}

	done := make(chan struct{})
	go func() {
		waitGroup.Wait()
		close(done)
	}()

	select {
	case <-done:
		return nil
	case <-ctx.Done():
		return ctx.Err()
	}
}

func main() {
	cfgFile := flag.String("config", "config.yaml", "配置文件路径")
	flag.Parse()

	// ── 1. 加载配置 ─────────────────────────────────────────────────
	if err := config.Load(*cfgFile); err != nil {
		fmt.Fprintf(os.Stderr, "加载配置失败: %v\n", err)
		os.Exit(1)
	}

	// ── 2. 初始化日志 ────────────────────────────────────────────────
	if err := logger.Init(config.Global.Log); err != nil {
		fmt.Fprintf(os.Stderr, "初始化日志失败: %v\n", err)
		os.Exit(1)
	}
	defer logger.Sync()

	// ── 2.3 初始化分布式链路追踪（OpenTelemetry）──────────────────────
	// 端点未配置时为 no-op；配置后串联 Gin → FastAPI 全链路。
	svcName := config.Global.Tracing.ServiceName
	if svcName == "" {
		svcName = "ai-workspace-backend"
	}
	tpShutdown, err := tracing.Init(svcName, config.Global.Tracing.Endpoint)
	if err != nil {
		zap.L().Warn("初始化链路追踪失败，将以无追踪模式运行", zap.Error(err))
	} else if config.Global.Tracing.Endpoint != "" {
		zap.L().Info("链路追踪已启用", zap.String("endpoint", config.Global.Tracing.Endpoint))
	}
	defer func() {
		ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
		defer cancel()
		_ = tpShutdown(ctx)
	}()

	// ── 2.5 初始化敏感字段加密（P3-6）——密钥空时回退 JWT secret ──────
	secret := config.Global.Security.SecretKey
	if secret == "" {
		secret = config.Global.JWT.Secret
	}
	if err := crypto.Init(secret); err != nil {
		zap.L().Fatal("初始化加密失败", zap.Error(err))
	}

	// ── 3. 初始化数据库（PostgreSQL）─────────────────────────────────
	if err := database.Init(config.Global.Database); err != nil {
		zap.L().Fatal("初始化数据库失败", zap.String("driver", config.Global.Database.Driver), zap.Error(err))
	}
	zap.L().Info("数据库连接成功", zap.String("driver", database.DriverLabel()))

	// ── 4. 初始化 Redis ──────────────────────────────────────────────
	if err := redisPkg.Init(config.Global.Redis); err != nil {
		zap.L().Fatal("初始化 Redis 失败", zap.Error(err))
	}
	zap.L().Info("Redis 连接成功")

	// ── 5. 初始化 MinIO ──────────────────────────────────────────────
	if err := minioPkg.Init(config.Global.MinIO); err != nil {
		zap.L().Fatal("初始化 MinIO 失败", zap.Error(err))
	}
	zap.L().Info("MinIO 连接成功")

	// ── 6. 初始化 FastAPI 客户端 ─────────────────────────────────────
	if err := fastapi.Init(config.Global.FastAPI); err != nil {
		zap.L().Fatal("初始化 FastAPI mTLS 客户端失败", zap.Error(err))
	}
	zap.L().Info("FastAPI 客户端已初始化", zap.String("baseURL", config.Global.FastAPI.BaseURL))

	// ── 6.2 组装注入化的 service 单例（依赖 PostgreSQL/FastAPI/MinIO 均已就绪）──
	service.Init()
	middleware.SetAuthStateProvider(userAuthStateProvider{service: service.UserSvc})

	// ── 6.5 恢复历史 lifecycle 任务，并启动可恢复的 operation consumers ──
	if err := service.KBSvc.RetryLifecycleTasks(); err != nil {
		zap.L().Warn("恢复知识库生命周期任务失败", zap.Error(err))
	}
	operationCtx, stopOperations := context.WithCancel(context.Background())
	service.StartEvaluationRecovery(operationCtx)
	startOperationConsumers(
		operationCtx,
		service.KBOperationConsumer,
		service.WorkflowOperationConsumer,
	)

	// ── 7. 注册 JobHandler 并启动调度器 ──────────────────────────────
	scheduler.Registry.Register("sampleJob", &scheduler.SampleJobHandler{})
	// 每日 token 用量聚合（P2-2）：cron 排程见 sys_job（invoke_target=usageDailyJob）
	scheduler.Registry.Register("usageDailyJob", &service.UsageJobHandler{})
	// 嵌入对账自愈：把卡死在 PROCESSING 的文档收敛为 FAILED，修复 PostgreSQL 与向量库的状态漂移
	// （invoke_target=embeddingReconcileJob，建议 cron 每 10 分钟）
	scheduler.Registry.Register("embeddingReconcileJob", &service.EmbeddingReconcileHandler{})
	// 注入日志回调，解耦调度器与服务层（避免循环导入）
	scheduler.OnJobDone = service.JobSvc.WriteLog
	// 从数据库加载 status=0（运行中）的任务，重新加入调度器
	if err := service.JobSvc.LoadAndScheduleRunning(); err != nil {
		zap.L().Warn("加载定时任务失败", zap.Error(err))
	}
	scheduler.Manager.Start()
	defer scheduler.Manager.Stop()
	zap.L().Info("定时任务调度器已启动")

	// ── 8. 配置 Gin 并注册路由 ───────────────────────────────────────
	gin.SetMode(config.Global.Server.Mode)
	r := gin.New() // 不用 gin.Default()，所有中间件由 router.Setup 统一注册
	if err := r.SetTrustedProxies(config.Global.Server.TrustedProxies); err != nil {
		zap.L().Fatal("配置可信代理失败", zap.Error(err))
	}
	router.Setup(r)

	// ── 9. 启动 HTTP 服务（支持优雅退出）────────────────────────────
	srv := &http.Server{
		Addr:    fmt.Sprintf(":%d", config.Global.Server.Port),
		Handler: r,
		// ReadTimeout 限制请求头读取时间，WriteTimeout 给 SSE 流留足窗口
		ReadTimeout:  30 * time.Second,
		WriteTimeout: 180 * time.Second,
	}

	go func() {
		zap.L().Info("HTTP 服务启动", zap.String("addr", srv.Addr))
		if err := srv.ListenAndServe(); err != nil && err != http.ErrServerClosed {
			zap.L().Fatal("HTTP 服务启动失败", zap.Error(err))
		}
	}()

	// 等待中断信号后优雅关闭（10 秒内完成已接收请求）
	quit := make(chan os.Signal, 1)
	signal.Notify(quit, syscall.SIGINT, syscall.SIGTERM)
	<-quit
	zap.L().Info("收到退出信号，正在优雅关闭...")

	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	if err := stopOperationConsumers(
		ctx,
		stopOperations,
		service.KBOperationConsumer,
		service.WorkflowOperationConsumer,
	); err != nil {
		zap.L().Error("operation consumer 停止超时", zap.Error(err))
	}
	if err := srv.Shutdown(ctx); err != nil {
		zap.L().Error("HTTP 服务关闭异常", zap.Error(err))
	}
	zap.L().Info("服务已退出")
}
