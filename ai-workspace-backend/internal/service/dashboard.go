package service

import (
	"sort"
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
	TodaySessions         int64 `json:"todaySessions"` // 今日新建会话数
	KbCount               int64 `json:"kbCount"`       // 知识库总数
	DocCount              int64 `json:"docCount"`      // 文档总数
	FileCount             int64 `json:"fileCount"`     // 文件总数
	TokenTotal            int64 `json:"tokenTotal"`    // 累计 token 消耗（聚合表 + 今日实时）
	TodayTokensIncomplete bool  `json:"todayTokensIncomplete"`
	TokenTotalIncomplete  bool  `json:"tokenTotalIncomplete"`
	TodayTokens           int64 `json:"todayTokens"` // 今日 token 消耗（实时）
}

// DashboardKPI 是工作台首屏唯一保留的四项关注指标。
type DashboardKPI struct {
	Key        string `json:"key"`
	Label      string `json:"label"`
	Incomplete bool   `json:"incomplete,omitempty"`
	Value      int64  `json:"value"`
}

// DashboardWorkspace 是面向“继续工作”的聚合响应；最近工作和状态由后续查询填充。
type DashboardWorkspace struct {
	KPIs         []DashboardKPI                   `json:"kpis"`
	Recent       map[string][]DashboardRecentItem `json:"recent"`
	Activities   []DashboardActivity              `json:"activities"`
	SystemStatus []DashboardSystemStatus          `json:"systemStatus"`
}
type DashboardActivity struct {
	ResourceID int64     `json:"resourceId"`
	Type       string    `json:"type"`
	Title      string    `json:"title"`
	OccurredAt time.Time `json:"occurredAt"`
	Path       string    `json:"path"`
}

func newDashboardActivity(kind string, item DashboardRecentItem) DashboardActivity {
	return DashboardActivity{
		ResourceID: item.ID,
		Type:       kind,
		Title:      item.Title,
		OccurredAt: item.UpdatedAt,
		Path:       item.Path,
	}
}

type DashboardSystemStatus struct {
	Key    string `json:"key"`
	Label  string `json:"label"`
	Status string `json:"status"`
}
type DashboardRecentItem struct {
	ID        int64     `json:"id"`
	Title     string    `json:"title"`
	UpdatedAt time.Time `json:"updatedAt"`
	Path      string    `json:"path"`
}

func newDashboardWorkspace(stats DashboardStats, agentCount int64) DashboardWorkspace {
	return DashboardWorkspace{KPIs: []DashboardKPI{
		{Key: "sessions", Label: "今日会话", Value: stats.TodaySessions},
		{Key: "knowledgeBases", Label: "知识库", Value: stats.KbCount},
		{Key: "tokens", Label: "Token 使用", Value: stats.TodayTokens, Incomplete: stats.TodayTokensIncomplete},
		{Key: "agents", Label: "Agent", Value: agentCount},
	}, Recent: map[string][]DashboardRecentItem{}}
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
		TokenTotal:    tokenTotal.Known, TokenTotalIncomplete: tokenTotal.Incomplete,
		TodayTokens: todayTokens.Known, TodayTokensIncomplete: todayTokens.Incomplete,
	}, nil
}

func (s *DashboardService) GetSystemStats() (DashboardStats, error) {
	now := time.Now()
	startOfToday := time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, now.Location())
	todaySessions, err := s.repo.CountAllTodaySessions(startOfToday)
	if err != nil {
		return DashboardStats{}, err
	}
	kbCount, err := s.repo.CountAllKnowledgeBases()
	if err != nil {
		return DashboardStats{}, err
	}
	docCount, err := s.repo.CountAllDocuments()
	if err != nil {
		return DashboardStats{}, err
	}
	fileCount, err := s.repo.CountAllFiles()
	if err != nil {
		return DashboardStats{}, err
	}
	tokenTotal, todayTokens, err := UsageSvc.SystemTotals()
	if err != nil {
		return DashboardStats{}, err
	}
	return DashboardStats{TodaySessions: todaySessions, KbCount: kbCount, DocCount: docCount, FileCount: fileCount, TokenTotal: tokenTotal.Known, TokenTotalIncomplete: tokenTotal.Incomplete, TodayTokens: todayTokens.Known, TodayTokensIncomplete: todayTokens.Incomplete}, nil
}

func (s *DashboardService) GetWorkspace(userID int64) (DashboardWorkspace, error) {
	stats, err := s.GetStats(userID)
	if err != nil {
		return DashboardWorkspace{}, err
	}
	agents, err := s.repo.CountAgents(userID)
	if err != nil {
		return DashboardWorkspace{}, err
	}
	workspace := newDashboardWorkspace(stats, agents)
	chats, err := s.repo.RecentChats(userID, 4)
	if err != nil {
		return DashboardWorkspace{}, err
	}
	kbs, err := s.repo.RecentKnowledgeBases(userID, 4)
	if err != nil {
		return DashboardWorkspace{}, err
	}
	workflows, err := s.repo.RecentWorkflows(userID, 4)
	if err != nil {
		return DashboardWorkspace{}, err
	}
	agentItems, err := s.repo.RecentAgents(userID, 4)
	if err != nil {
		return DashboardWorkspace{}, err
	}
	for _, item := range chats {
		workspace.Recent["chats"] = append(workspace.Recent["chats"], DashboardRecentItem{ID: item.ID, Title: item.Title, UpdatedAt: item.UpdatedAt, Path: "/chat"})
	}
	for _, item := range kbs {
		workspace.Recent["knowledgeBases"] = append(workspace.Recent["knowledgeBases"], DashboardRecentItem{ID: item.ID, Title: item.KbName, UpdatedAt: item.UpdatedAt, Path: "/knowledge/document?kbId="})
	}
	for _, item := range workflows {
		workspace.Recent["workflows"] = append(workspace.Recent["workflows"], DashboardRecentItem{ID: item.ID, Title: item.Name, UpdatedAt: item.UpdatedAt, Path: "/workflow"})
	}
	for _, item := range agentItems {
		workspace.Recent["agents"] = append(workspace.Recent["agents"], DashboardRecentItem{ID: item.ID, Title: item.Name, UpdatedAt: item.UpdatedAt, Path: "/agent"})
	}
	for kind, items := range workspace.Recent {
		for _, item := range items {
			workspace.Activities = append(workspace.Activities, newDashboardActivity(kind, item))
		}
	}
	sort.Slice(workspace.Activities, func(i, j int) bool {
		return workspace.Activities[i].OccurredAt.After(workspace.Activities[j].OccurredAt)
	})
	if len(workspace.Activities) > 8 {
		workspace.Activities = workspace.Activities[:8]
	}
	return workspace, nil
}
