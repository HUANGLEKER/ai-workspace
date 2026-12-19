package router

import (
	"github.com/gin-gonic/gin"

	"github.com/aiworkspace/backend/internal/handler"
	"github.com/aiworkspace/backend/internal/middleware"
)

func registerAuthRoutes(rg *gin.RouterGroup) {
	g := rg.Group("/auth")
	// 滑块拼图验证（公开，登录前调用）；init 也挂限流防刷图
	g.GET("/captcha/slide/init", middleware.LoginRateLimit(), handler.InitSlideCaptcha)
	g.POST("/captcha/slide/verify", middleware.LoginRateLimit(), handler.VerifySlideCaptcha)
	// 登录/登出无需 JWT；登录挂 IP 限流防爆破
	g.POST("/login", middleware.LoginRateLimit(), handler.Login)
	g.POST("/logout", handler.Logout)
	// /info 需要登录才能查询
	g.GET("/info", middleware.JWTAuth(), handler.GetAuthInfo)
	// 刷新轮换：旧 token 换新并立即吊销旧 token
	g.POST("/refresh", middleware.JWTAuth(), handler.RefreshToken)
	// 修改密码
	g.PUT("/password", middleware.JWTAuth(), handler.UpdatePassword)
	// 个人中心：修改自己的资料 / 上传头像
	g.PUT("/profile", middleware.JWTAuth(), handler.UpdateProfile)
	g.POST("/avatar", middleware.JWTAuth(), handler.UploadAvatar)
}

func registerUserRoutes(rg *gin.RouterGroup) {
	// 用户管理仅管理员可操作，通过 AdminRequired 中间件保护
	g := rg.Group("/user", middleware.AdminRequired())
	g.GET("/page", handler.ListUsers)
	g.POST("/add", handler.AddUser)
	g.PUT("/update", handler.UpdateUser)
	g.DELETE("/delete/:id", handler.DeleteUser)
	g.PUT("/status", handler.UpdateUserStatus)
}

func registerChatRoutes(rg *gin.RouterGroup) {
	g := rg.Group("/chat")
	// LLM 直通端点挂限流，防止刷请求造成 LLM 账单失控
	g.POST("/send", middleware.LLMRateLimit(), middleware.LLMDailyQuota(), handler.ChatSend)
	g.GET("/session/list", handler.ListSessions)
	g.POST("/session/add", handler.AddSession)
	g.PUT("/session/:id", handler.RenameSession)
	g.PUT("/session/:id/prompt", handler.UpdateSessionPrompt)
	g.PUT("/session/:id/preferences", handler.UpdateSessionPreferences)
	g.DELETE("/session/:id", handler.DeleteSession)
	g.GET("/session/:id/messages", handler.ListMessages)
	g.DELETE("/session/:id/messages/:messageId", handler.DeleteChatMessage)

	// LLM 模型配置：读取所有人可用，增删改仅管理员
	g.GET("/model/list", handler.ListChatModels)
	admin := g.Group("/model", middleware.AdminRequired())
	admin.GET("/page", handler.PageChatModels)
	admin.POST("/add", handler.AddChatModel)
	admin.PUT("/update", handler.UpdateChatModel)
	admin.PUT("/status", handler.UpdateChatModelStatus)
	admin.DELETE("/:id", handler.DeleteChatModel)
}

func registerKBRoutes(rg *gin.RouterGroup) {
	g := rg.Group("/kb")
	g.GET("/list", handler.ListKBs)
	g.POST("/add", handler.AddKB)
	g.PUT("/update", handler.UpdateKB)
	g.DELETE("/delete/:id", handler.DeleteKB)

	doc := rg.Group("/document")
	doc.GET("/list", handler.ListDocuments)
	doc.POST("/upload", handler.UploadDocument)
	doc.DELETE("/delete/:id", handler.DeleteDocument)

	rag := rg.Group("/rag")
	rag.POST("/chat", middleware.LLMRateLimit(), middleware.LLMDailyQuota(), handler.RAGChat)
	rag.POST("/rebuild", handler.RAGRebuild)
	// 知识库问答会话（历史持久化 + 多轮上下文）
	rag.GET("/session/list", handler.ListRagSessions)
	rag.POST("/session/add", handler.AddRagSession)
	rag.PUT("/session/:id", handler.RenameRagSession)
	rag.PUT("/session/:id/prompt", handler.UpdateRagSessionPrompt)
	rag.PUT("/session/:id/preferences", handler.UpdateRagSessionPreferences)
	rag.DELETE("/session/:id", handler.DeleteRagSession)
	rag.GET("/session/:id/messages", handler.ListRagMessages)
	rag.DELETE("/session/:id/messages/:messageId", handler.DeleteRagMessage)
	rag.DELETE("/session/:id/messages", handler.ClearRagMessages)
}

func registerFileRoutes(rg *gin.RouterGroup) {
	g := rg.Group("/file")
	g.GET("/list", handler.ListFiles)
	g.POST("/upload", handler.UploadFile)
	g.DELETE("/delete/:id", handler.DeleteFile)
	g.GET("/presign/:id", handler.PresignFile)
}

func registerAgentRoutes(rg *gin.RouterGroup) {
	g := rg.Group("/agent")
	g.GET("/template/list", handler.ListAgentTemplates)
	g.POST("/template/import", handler.ImportAgentTemplate)
	g.GET("/team/page", handler.PageAgentTeams)
	g.GET("/team/:id", handler.GetAgentTeam)
	g.POST("/team/add", handler.AddAgentTeam)
	g.PUT("/team/:id", handler.UpdateAgentTeam)
	g.DELETE("/team/:id", handler.DeleteAgentTeam)
	g.POST("/team/:id/run", middleware.LLMRateLimit(), middleware.LLMDailyQuota(), handler.RunAgentTeam)
	g.GET("/run/:id/steps", handler.ListAgentRunSteps)
	g.GET("/list", handler.ListAgents)
	g.GET("/:id", handler.GetAgent)
	g.POST("/add", handler.AddAgent)
	g.PUT("/update", handler.UpdateAgent)
	g.DELETE("/delete/:id", handler.DeleteAgent)
	g.POST("/:id/run", middleware.LLMRateLimit(), middleware.LLMDailyQuota(), handler.RunAgent)
	g.POST("/:id/run/stream", middleware.LLMRateLimit(), middleware.LLMDailyQuota(), handler.RunAgentStream)
}

func registerWorkflowRoutes(rg *gin.RouterGroup) {
	g := rg.Group("/workflow")
	g.GET("/list", handler.ListWorkflows)
	g.GET("/run/page", handler.PageWorkflowRuns)
	g.GET("/run/:id", handler.GetWorkflowRun)
	g.GET("/run/:id/events", handler.WorkflowRunEvents)
	g.GET("/run/:id/steps", handler.ListWorkflowRunSteps)
	g.POST("/run/:id/cancel", handler.CancelWorkflowRun)
	g.POST("/run/:id/retry", handler.RetryWorkflowRun)
	g.GET("/approval/list", handler.ListWorkflowApprovals)
	g.POST("/approval/:id/approve", handler.ApproveWorkflowApproval)
	g.POST("/approval/:id/reject", handler.RejectWorkflowApproval)
	g.GET("/:id", handler.GetWorkflow)
	g.POST("/add", handler.AddWorkflow)
	g.PUT("/update", handler.UpdateWorkflow)
	g.DELETE("/delete/:id", handler.DeleteWorkflow)
	g.POST("/:id/run", middleware.LLMRateLimit(), middleware.LLMDailyQuota(), handler.RunWorkflow)
}

func registerMemoryRoutes(rg *gin.RouterGroup) {
	g := rg.Group("/memory")
	g.GET("/page", handler.PageMemories)
	g.GET("/:id", handler.GetMemory)
	g.POST("/add", handler.AddMemory)
	g.PUT("/:id", handler.UpdateMemory)
	g.DELETE("/:id", handler.DeleteMemory)
	g.POST("/extract", middleware.LLMRateLimit(), middleware.LLMDailyQuota(), handler.ExtractMemory)
	g.POST("/search", handler.SearchMemory)
	g.POST("/:id/enable", handler.EnableMemory)
	g.POST("/:id/disable", handler.DisableMemory)
}

func registerPromptRoutes(rg *gin.RouterGroup) {
	g := rg.Group("/prompt")
	g.GET("/list", handler.ListPrompts)
	g.GET("/:id", handler.GetPrompt)
	g.POST("/add", handler.AddPrompt)
	g.PUT("/update", handler.UpdatePrompt)
	g.DELETE("/delete/:id", handler.DeletePrompt)
}

func registerToolRoutes(rg *gin.RouterGroup) {
	g := rg.Group("/tool")
	g.GET("/list", handler.ListTools)
	g.GET("/:id", handler.GetTool)
	g.POST("/add", handler.AddTool)
	g.PUT("/update", handler.UpdateTool)
	g.DELETE("/delete/:id", handler.DeleteTool)
}

func registerPluginRoutes(rg *gin.RouterGroup) {
	g := rg.Group("/plugin")
	g.GET("/list", handler.ListPlugins)
	g.GET("/:id", handler.GetPlugin)
	g.POST("/import", handler.ImportPlugin)
	g.DELETE("/:id", handler.DeletePlugin)
}

func registerWebhookRoutes(rg *gin.RouterGroup) {
	g := rg.Group("/webhook")
	g.GET("/endpoint/list", handler.ListWebhookEndpoints)
	g.POST("/endpoint/add", handler.AddWebhookEndpoint)
	g.DELETE("/endpoint/:id", handler.DeleteWebhookEndpoint)
	g.GET("/event/page", handler.PageWebhookEvents)
}

func registerMCPRoutes(rg *gin.RouterGroup) {
	g := rg.Group("/mcp")
	g.GET("/list", handler.ListMCPs)
	g.GET("/:id", handler.GetMCP)
	g.POST("/add", handler.AddMCP)
	g.PUT("/update", handler.UpdateMCP)
	g.DELETE("/delete/:id", handler.DeleteMCP)
	g.POST("/test/:id", handler.TestMCP)
}

func registerDashboardRoutes(rg *gin.RouterGroup) {
	rg.GET("/dashboard/stats", handler.DashboardStats)
	rg.GET("/dashboard/workspace", handler.DashboardWorkspace)
}

func registerDashboardAdminRoutes(rg *gin.RouterGroup) {
	rg.GET("/dashboard/system-stats", handler.DashboardSystemStats)
}

func registerMonitorRoutes(rg *gin.RouterGroup) {
	g := rg.Group("/monitor")
	g.GET("/server", handler.MonitorServer)
	g.GET("/health", handler.MonitorHealth)
}

func registerObservabilityRoutes(rg *gin.RouterGroup) {
	g := rg.Group("/observability")
	g.GET("/calls/page", handler.PageLLMCallLogs)
	g.GET("/cost/summary", handler.CostSummary)
	g.GET("/models/ranking", handler.ModelRanking)
	g.GET("/audit/page", handler.PageAuditLogs)
	g.GET("/prices", handler.ListModelPrices)
	g.PUT("/prices", middleware.AdminRequired(), handler.SaveModelPrice)
}

func registerJobRoutes(rg *gin.RouterGroup) {
	g := rg.Group("/job")
	g.GET("/page", handler.ListJobs)
	g.GET("/handlers", handler.ListJobHandlers)
	g.POST("/add", handler.AddJob)
	g.PUT("/update", handler.UpdateJob)
	g.DELETE("/delete/:id", handler.DeleteJob)
	g.PUT("/status", handler.UpdateJobStatus)
	g.POST("/run/:id", handler.RunJob)

	log := rg.Group("/job/log")
	log.GET("/page", handler.ListJobLogs)
	log.DELETE("/clean", handler.CleanJobLogs)
}
