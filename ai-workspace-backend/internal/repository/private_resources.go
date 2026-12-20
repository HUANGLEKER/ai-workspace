package repository

import (
	"context"
	"errors"

	"gorm.io/gorm"

	"github.com/aiworkspace/backend/internal/common"
	"github.com/aiworkspace/backend/internal/model"
)

type AgentRepository interface {
	ListByUser(userID int64) ([]model.Agent, error)
	FindOwned(id, userID int64) (*model.Agent, error)
	Create(a *model.Agent) error
	Save(a *model.Agent) error
	DeleteByID(id int64) error
	CreateStreamRun(run *model.AgentStreamRun) error
	FinishStreamRun(id int64, output, status, errorMsg string) error
}

type PromptRepository interface {
	ListByUser(userID int64, keyword, category string) ([]model.Prompt, error)
	FindOwned(id, userID int64) (*model.Prompt, error)
	Create(p *model.Prompt) error
	Save(p *model.Prompt) error
	DeleteByID(id int64) error
}

type ToolRepository interface {
	DB() *gorm.DB
	ListByUser(userID int64) ([]model.Tool, error)
	FindOwned(id, userID int64) (*model.Tool, error)
	Create(t *model.Tool) error
	CreateBatch(items []model.Tool) error
	Save(t *model.Tool) error
	DeleteByID(id int64) error
	ListEnabledByNames(userID int64, names []string) ([]model.Tool, error)
}

type PluginRepository interface {
	ListByUser(userID int64) ([]model.Plugin, error)
	CountToolsByPlugin(userID int64, pluginName string) (int64, error)
	FindOwned(id, userID int64) (*model.Plugin, error)
	Create(p *model.Plugin) error
	DeleteByID(id int64) error
	CreateWithTools(plugin *model.Plugin, tools []model.Tool) error
}

type WebhookRepository interface {
	DB() *gorm.DB
	ListEndpoints(userID int64) ([]model.WebhookEndpoint, error)
	FindEndpointOwned(id, userID int64) (*model.WebhookEndpoint, error)
	FindEndpointByPath(path string) (*model.WebhookEndpoint, error)
	CreateEndpoint(endpoint *model.WebhookEndpoint) error
	SaveEndpoint(endpoint *model.WebhookEndpoint) error
	DeleteEndpoint(id int64) error
	CreateEvent(event *model.WebhookEvent) error
	SaveEvent(event *model.WebhookEvent) error
	PageEvents(userID int64, page common.PageQuery) (*common.PageResult[model.WebhookEvent], error)
}

type MCPRepository interface {
	ListByUser(userID int64) ([]model.McpServer, error)
	FindOwned(id, userID int64) (*model.McpServer, error)
	Create(srv *model.McpServer) error
	Save(srv *model.McpServer) error
	DeleteByID(id int64) error
	ListEnabledByNames(userID int64, names []string) ([]model.McpServer, error)
}

type WorkflowRepository interface {
	ListByUser(userID int64) ([]model.Workflow, error)
	FindOwned(id, userID int64) (*model.Workflow, error)
	Create(w *model.Workflow) error
	Save(w *model.Workflow) error
	DeleteByID(id int64) error
	CreateRun(run *model.WorkflowRun) error
	SaveRun(run *model.WorkflowRun, steps ...model.WorkflowRunStep) error
	PageRuns(userID int64, page common.PageQuery) (*common.PageResult[model.WorkflowRun], error)
	FindRunOwned(runID, userID int64) (*model.WorkflowRun, error)
	FindRunByIdempotency(ctx context.Context, workflowID, userID int64, idempotencyKey string) (*model.WorkflowRun, error)
	CreateRunStep(step *model.WorkflowRunStep) error
	ListRunSteps(runID int64) ([]model.WorkflowRunStep, error)
	CreateApproval(approval *model.WorkflowApproval) error
	ListApprovals(userID int64, status string) ([]model.WorkflowApproval, error)
	FindApprovalOwned(approvalID, userID int64) (*model.WorkflowApproval, error)
	SaveApproval(approval *model.WorkflowApproval) error
	CancelRun(ctx context.Context, runID, userID int64) (*model.WorkflowRun, error)
	DecideApproval(ctx context.Context, approvalID, approverID int64, approved bool, comment string) (*model.WorkflowRun, error)
	CreateOrGetRun(ctx context.Context, req CreateWorkflowRunRequest) (*model.WorkflowRun, bool, error)
	ListEventsAfter(ctx context.Context, runID, userID, cursor int64, limit int) (*WorkflowEventPage, error)
}

type agentRepo struct {
	repo OwnedRepository[model.Agent]
	db   *gorm.DB
}
type promptRepo struct{ repo OwnedRepository[model.Prompt] }
type toolRepo struct{ repo OwnedRepository[model.Tool] }
type pluginRepo struct {
	repo OwnedRepository[model.Plugin]
	db   *gorm.DB
}
type webhookRepo struct {
	repo OwnedRepository[model.WebhookEndpoint]
	db   *gorm.DB
}
type mcpRepo struct {
	repo OwnedRepository[model.McpServer]
}
type workflowRepo struct {
	gormWorkflowReliableRunRepository
	repo OwnedRepository[model.Workflow]
	db   *gorm.DB
}

func NewAgentRepository(db *gorm.DB) AgentRepository {
	return &agentRepo{repo: NewOwnedRepository[model.Agent](db), db: db}
}

func NewPromptRepository(db *gorm.DB) PromptRepository {
	return &promptRepo{repo: NewOwnedRepository[model.Prompt](db)}
}

func NewToolRepository(db *gorm.DB) ToolRepository {
	return &toolRepo{repo: NewOwnedRepository[model.Tool](db)}
}

func NewPluginRepository(db *gorm.DB) PluginRepository {
	return &pluginRepo{repo: NewOwnedRepository[model.Plugin](db), db: db}
}

func NewWebhookRepository(db *gorm.DB) WebhookRepository {
	return &webhookRepo{repo: NewOwnedRepository[model.WebhookEndpoint](db), db: db}
}

func NewMCPRepository(db *gorm.DB) MCPRepository {
	return &mcpRepo{repo: NewOwnedRepository[model.McpServer](db)}
}

func NewWorkflowRepository(db *gorm.DB) WorkflowRepository {
	return &workflowRepo{
		repo:                              NewOwnedRepository[model.Workflow](db),
		db:                                db,
		gormWorkflowReliableRunRepository: gormWorkflowReliableRunRepository{db: db},
	}
}

func (r *agentRepo) ListByUser(userID int64) ([]model.Agent, error) {
	return r.repo.List(userID, func(q *gorm.DB) *gorm.DB { return q.Order("create_time DESC, id DESC") })
}
func (r *agentRepo) FindOwned(id, userID int64) (*model.Agent, error) {
	return r.repo.FindOwned(id, userID, "Agent")
}
func (r *agentRepo) Create(a *model.Agent) error                     { return r.repo.Create(a) }
func (r *agentRepo) Save(a *model.Agent) error                       { return r.repo.Save(a) }
func (r *agentRepo) DeleteByID(id int64) error                       { return r.repo.DeleteByID(id) }
func (r *agentRepo) CreateStreamRun(run *model.AgentStreamRun) error { return r.db.Create(run).Error }
func (r *agentRepo) FinishStreamRun(id int64, output, status, errorMsg string) error {
	return r.db.Model(&model.AgentStreamRun{}).Where("id = ?", id).
		Updates(map[string]any{"output": output, "status": status, "error_msg": errorMsg}).Error
}

func (r *promptRepo) ListByUser(userID int64, keyword, category string) ([]model.Prompt, error) {
	return r.repo.List(userID, func(q *gorm.DB) *gorm.DB {
		if keyword != "" {
			q = q.Where("title "+likeOp(q)+" ?", "%"+keyword+"%")
		}
		if category != "" {
			q = q.Where("category = ?", category)
		}
		return q.Order("create_time DESC, id DESC")
	})
}
func (r *promptRepo) FindOwned(id, userID int64) (*model.Prompt, error) {
	return r.repo.FindOwned(id, userID, "prompt")
}
func (r *promptRepo) Create(p *model.Prompt) error { return r.repo.Create(p) }
func (r *promptRepo) Save(p *model.Prompt) error   { return r.repo.Save(p) }
func (r *promptRepo) DeleteByID(id int64) error    { return r.repo.DeleteByID(id) }

func (r *toolRepo) ListByUser(userID int64) ([]model.Tool, error) {
	return r.repo.List(userID, func(q *gorm.DB) *gorm.DB { return q.Order("create_time DESC, id DESC") })
}
func (r *toolRepo) DB() *gorm.DB { return r.repo.DB() }
func (r *toolRepo) FindOwned(id, userID int64) (*model.Tool, error) {
	return r.repo.FindOwned(id, userID, "tool")
}
func (r *toolRepo) Create(t *model.Tool) error { return r.repo.Create(t) }
func (r *toolRepo) CreateBatch(items []model.Tool) error {
	if len(items) == 0 {
		return nil
	}
	return r.repo.DB().Create(&items).Error
}
func (r *toolRepo) Save(t *model.Tool) error  { return r.repo.Save(t) }
func (r *toolRepo) DeleteByID(id int64) error { return r.repo.DeleteByID(id) }
func (r *toolRepo) ListEnabledByNames(userID int64, names []string) ([]model.Tool, error) {
	return r.repo.List(userID, func(q *gorm.DB) *gorm.DB {
		return q.Where("name IN ? AND enabled = 1", names)
	})
}

func (r *pluginRepo) ListByUser(userID int64) ([]model.Plugin, error) {
	return r.repo.List(userID, func(q *gorm.DB) *gorm.DB { return q.Order("create_time DESC, id DESC") })
}
func (r *pluginRepo) CountToolsByPlugin(userID int64, pluginName string) (int64, error) {
	var count int64
	err := r.db.Model(&model.Tool{}).
		Where("create_by = ? AND config LIKE ?", userID, `%"plugin":"`+pluginName+`"%`).
		Count(&count).Error
	return count, err
}
func (r *pluginRepo) FindOwned(id, userID int64) (*model.Plugin, error) {
	return r.repo.FindOwned(id, userID, "plugin")
}
func (r *pluginRepo) Create(p *model.Plugin) error { return r.repo.Create(p) }
func (r *pluginRepo) DeleteByID(id int64) error    { return r.repo.DeleteByID(id) }
func (r *pluginRepo) CreateWithTools(plugin *model.Plugin, tools []model.Tool) error {
	return r.db.Transaction(func(tx *gorm.DB) error {
		if err := tx.Create(plugin).Error; err != nil {
			return err
		}
		if len(tools) == 0 {
			return nil
		}
		for index := range tools {
			tools[index].CreateBy = plugin.CreateBy
		}
		return tx.Create(&tools).Error
	})
}

func (r *webhookRepo) DB() *gorm.DB { return r.db }
func (r *webhookRepo) ListEndpoints(userID int64) ([]model.WebhookEndpoint, error) {
	return r.repo.List(userID, func(q *gorm.DB) *gorm.DB { return q.Order("create_time DESC, id DESC") })
}
func (r *webhookRepo) FindEndpointOwned(id, userID int64) (*model.WebhookEndpoint, error) {
	return r.repo.FindOwned(id, userID, "webhook endpoint")
}
func (r *webhookRepo) FindEndpointByPath(path string) (*model.WebhookEndpoint, error) {
	var endpoint model.WebhookEndpoint
	err := r.db.Where("path = ? AND status = ?", path, model.WebhookEndpointStatusEnabled).First(&endpoint).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, common.ErrNotFound("webhook endpoint")
	}
	return &endpoint, err
}
func (r *webhookRepo) CreateEndpoint(endpoint *model.WebhookEndpoint) error {
	return r.repo.Create(endpoint)
}
func (r *webhookRepo) SaveEndpoint(endpoint *model.WebhookEndpoint) error {
	return r.repo.Save(endpoint)
}
func (r *webhookRepo) DeleteEndpoint(id int64) error { return r.repo.DeleteByID(id) }
func (r *webhookRepo) CreateEvent(event *model.WebhookEvent) error {
	return r.db.Create(event).Error
}
func (r *webhookRepo) SaveEvent(event *model.WebhookEvent) error {
	if event == nil || event.ID <= 0 {
		return common.ErrConflict("Webhook 事件不存在或已被删除")
	}
	res := r.db.Model(event).
		Select("*").
		Omit("id", "create_time", "deleted").
		Where("id = ? AND deleted = 0", event.ID).
		Updates(event)
	if res.Error != nil {
		return res.Error
	}
	if res.RowsAffected == 0 {
		return common.ErrConflict("Webhook 事件不存在或已被删除")
	}
	return nil
}
func (r *webhookRepo) PageEvents(userID int64, page common.PageQuery) (*common.PageResult[model.WebhookEvent], error) {
	page.Normalize()
	q := r.db.Model(&model.WebhookEvent{}).
		Joins("JOIN webhook_endpoint ON webhook_endpoint.id = webhook_event.endpoint_id").
		Where("webhook_endpoint.create_by = ?", userID)
	var total int64
	if err := q.Count(&total).Error; err != nil {
		return nil, err
	}
	var list []model.WebhookEvent
	err := q.Order("webhook_event.create_time DESC, webhook_event.id DESC").Offset(page.Offset()).Limit(page.PageSize).Find(&list).Error
	if err != nil {
		return nil, err
	}
	return &common.PageResult[model.WebhookEvent]{Total: total, PageNum: page.PageNum, PageSize: page.PageSize, List: list}, nil
}

func (r *mcpRepo) ListByUser(userID int64) ([]model.McpServer, error) {
	return r.repo.List(userID, func(q *gorm.DB) *gorm.DB { return q.Order("create_time DESC, id DESC") })
}
func (r *mcpRepo) FindOwned(id, userID int64) (*model.McpServer, error) {
	return r.repo.FindOwned(id, userID, "mcp server")
}
func (r *mcpRepo) Create(srv *model.McpServer) error { return r.repo.Create(srv) }
func (r *mcpRepo) Save(srv *model.McpServer) error   { return r.repo.Save(srv) }
func (r *mcpRepo) DeleteByID(id int64) error         { return r.repo.DeleteByID(id) }
func (r *mcpRepo) ListEnabledByNames(userID int64, names []string) ([]model.McpServer, error) {
	return r.repo.List(userID, func(q *gorm.DB) *gorm.DB {
		return q.Where("name IN ? AND enabled = 1", names)
	})
}

func (r *workflowRepo) ListByUser(userID int64) ([]model.Workflow, error) {
	return r.repo.List(userID, func(q *gorm.DB) *gorm.DB { return q.Order("create_time DESC, id DESC") })
}
func (r *workflowRepo) FindOwned(id, userID int64) (*model.Workflow, error) {
	return r.repo.FindOwned(id, userID, "workflow")
}
func (r *workflowRepo) Create(w *model.Workflow) error { return r.repo.Create(w) }
func (r *workflowRepo) Save(w *model.Workflow) error   { return r.repo.Save(w) }
func (r *workflowRepo) DeleteByID(id int64) error      { return r.repo.DeleteByID(id) }
func (r *workflowRepo) CreateRun(run *model.WorkflowRun) error {
	initializeWorkflowRunJSON(run)
	return r.db.Create(run).Error
}
func (r *workflowRepo) SaveRun(run *model.WorkflowRun, steps ...model.WorkflowRunStep) error {
	initializeWorkflowRunJSON(run)
	err := r.db.Transaction(func(tx *gorm.DB) error {
		result := tx.Model(&model.WorkflowRun{}).Where("id = ? AND generation = ? AND status = ?", run.ID, run.Generation, model.WorkflowRunStatusRunning).Select("Status", "Output", "EndTime", "ErrorMsg", "ErrorCode").Updates(run)
		if result.Error != nil {
			return result.Error
		}
		if result.RowsAffected != 1 {
			return common.ErrConflict("运行状态已变更")
		}
		for i := range steps {
			initializeWorkflowStepJSON(&steps[i])
		}
		if len(steps) > 0 {
			return tx.Create(&steps).Error
		}
		return nil
	})
	if err != nil {
		if stored, e := r.FindRunOwned(run.ID, run.UserID); e == nil {
			*run = *stored
		}
	}
	return err
}

func (r *workflowRepo) PageRuns(userID int64, page common.PageQuery) (*common.PageResult[model.WorkflowRun], error) {
	page.Normalize()
	q := r.db.Model(&model.WorkflowRun{}).Where("user_id = ?", userID)
	var total int64
	if err := q.Count(&total).Error; err != nil {
		return nil, err
	}
	var list []model.WorkflowRun
	err := q.Order("create_time DESC, id DESC").Offset(page.Offset()).Limit(page.PageSize).Find(&list).Error
	if err != nil {
		return nil, err
	}
	return &common.PageResult[model.WorkflowRun]{Total: total, PageNum: page.PageNum, PageSize: page.PageSize, List: list}, nil
}

func (r *workflowRepo) FindRunOwned(runID, userID int64) (*model.WorkflowRun, error) {
	var run model.WorkflowRun
	err := r.db.First(&run, runID).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, common.ErrNotFound("workflow run")
	}
	if err != nil {
		return nil, err
	}
	if run.UserID != userID {
		return nil, common.ErrForbidden()
	}
	return &run, nil
}

func (r *workflowRepo) FindRunByIdempotency(ctx context.Context, workflowID, userID int64, idempotencyKey string) (*model.WorkflowRun, error) {
	var run model.WorkflowRun
	err := r.db.WithContext(ctx).
		Where("workflow_id = ? AND user_id = ? AND idempotency_key = ?", workflowID, userID, idempotencyKey).
		First(&run).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &run, nil
}

func (r *workflowRepo) CreateRunStep(step *model.WorkflowRunStep) error {
	initializeWorkflowStepJSON(step)
	return r.db.Create(step).Error
}

func (r *workflowRepo) ListRunSteps(runID int64) ([]model.WorkflowRunStep, error) {
	var list []model.WorkflowRunStep
	err := r.db.Where("run_id = ?", runID).Order("id ASC").Find(&list).Error
	return list, err
}

func (r *workflowRepo) CreateApproval(approval *model.WorkflowApproval) error {
	return r.db.Create(approval).Error
}

func (r *workflowRepo) ListApprovals(userID int64, status string) ([]model.WorkflowApproval, error) {
	q := r.db.Model(&model.WorkflowApproval{}).Where("approver_id = ?", userID)
	if status != "" {
		q = q.Where("workflow_approval.status = ?", status)
	}
	var list []model.WorkflowApproval
	err := q.Order("workflow_approval.create_time DESC, workflow_approval.id DESC").Find(&list).Error
	return list, err
}

func (r *workflowRepo) FindApprovalOwned(approvalID, userID int64) (*model.WorkflowApproval, error) {
	var approval model.WorkflowApproval
	err := r.db.Where("id = ? AND approver_id = ?", approvalID, userID).First(&approval).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, common.ErrNotFound("workflow approval")
	}
	return &approval, err
}

func (r *workflowRepo) SaveApproval(approval *model.WorkflowApproval) error {
	if approval == nil || approval.ID <= 0 {
		return common.ErrConflict("工作流审批不存在或已被删除")
	}
	res := r.db.Model(approval).
		Select("*").
		Omit("id", "create_time", "deleted").
		Where("id = ? AND deleted = 0", approval.ID).
		Updates(approval)
	if res.Error != nil {
		return res.Error
	}
	if res.RowsAffected == 0 {
		return common.ErrConflict("工作流审批不存在或已被删除")
	}
	return nil
}
