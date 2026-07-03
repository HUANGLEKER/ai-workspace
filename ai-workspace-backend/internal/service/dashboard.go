package service

import (
	"time"

	"github.com/aiworkspace/backend/internal/repository"
	"gorm.io/gorm"
)

// DashboardSvc 是仪表盘统计服务全局单例
var DashboardSvc *DashboardService

// DashboardService 依赖经构造函数注入（P1-1）
type DashboardService struct {
	repo repository.DashboardRepository
}

// NewDashboardService 构造服务
func NewDashboardService(db *gorm.DB) *DashboardService {
	return &DashboardService{repo: repository.NewDashboardRepository(db)}
}

// DashboardStats 仪表盘统计视图，所有数字均按用户隔离
type DashboardStats struct {
	TodaySessions int64 `json:"todaySessions"` // 今日新建会话数
	KbCount       int64 `json:"kbCount"`       // 知识库总数
	DocCount      int64 `json:"docCount"`      // 文档总数
	FileCount     int64 `json:"fileCount"`     // 文件总数
	TokenTotal    int64 `json:"tokenTotal"`    // 累计 token 消耗（聚合表 + 今日实时）
	TodayTokens   int64 `json:"todayTokens"`   // 今日 token 消耗（实时）
}

// GetStats 聚合当前用户的仪表盘统计数据；归属过滤统一走 ownedScope（列名由模型声明）
func (s *DashboardService) GetStats(userID int64) (DashboardStats, error) {
	// Truncate(24h) 按 UTC 取整，UTC+8 时区会偏 8 小时；改用本地零点
	now := time.Now()
	startOfToday := time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, now.Location())

	todaySessions, err := s.repo.CountTodaySessions(userID, startOfToday)
	if err != nil {
		return DashboardStats{}, err
	}

	kbCount, err := s.repo.CountKnowledgeBases(userID)
	if err != nil {
		return DashboardStats{}, err
	}

	// 文档不直接挂用户，经由用户名下的知识库 ID 集合间接统计
	kbIDs, err := s.repo.KnowledgeBaseIDs(userID)
	if err != nil {
		return DashboardStats{}, err
	}
	docCount, err := s.repo.CountDocumentsByKBIDs(kbIDs)
	if err != nil {
		return DashboardStats{}, err
	}

	fileCount, err := s.repo.CountFiles(userID)
	if err != nil {
		return DashboardStats{}, err
	}

	// token 用量：历史查 usage_daily 聚合（常数时间），今日实时补足
	tokenTotal, todayTokens, err := UsageSvc.UserTotals(userID)
	if err != nil {
		return DashboardStats{}, err
	}

	return DashboardStats{
		TodaySessions: todaySessions,
		KbCount:       kbCount,
		DocCount:      docCount,
		FileCount:     fileCount,
		TokenTotal:    tokenTotal,
		TodayTokens:   todayTokens,
	}, nil
}
