package repository

import (
	"gorm.io/gorm"

	"github.com/aiworkspace/backend/internal/model"
)

type AgentRepository interface {
	ListByUser(userID int64) ([]model.Agent, error)
	FindByID(id int64) (*model.Agent, error)
	FindOwned(id, userID int64) (*model.Agent, error)
	Create(a *model.Agent) error
	Save(a *model.Agent) error
	DeleteByID(id int64) error
}

type PromptRepository interface {
	ListByUser(userID int64, keyword, category string) ([]model.Prompt, error)
	FindOwned(id, userID int64) (*model.Prompt, error)
	Create(p *model.Prompt) error
	Save(p *model.Prompt) error
	DeleteByID(id int64) error
}

type ToolRepository interface {
	ListByUser(userID int64) ([]model.Tool, error)
	FindOwned(id, userID int64) (*model.Tool, error)
	Create(t *model.Tool) error
	Save(t *model.Tool) error
	DeleteByID(id int64) error
	ListEnabledByNames(userID int64, names []string) ([]model.Tool, error)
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
	FindByID(id int64) (*model.Workflow, error)
	FindOwned(id, userID int64) (*model.Workflow, error)
	Create(w *model.Workflow) error
	Save(w *model.Workflow) error
	DeleteByID(id int64) error
}

type agentRepo struct{ repo OwnedRepository[model.Agent] }
type promptRepo struct{ repo OwnedRepository[model.Prompt] }
type toolRepo struct{ repo OwnedRepository[model.Tool] }
type mcpRepo struct {
	repo OwnedRepository[model.McpServer]
}
type workflowRepo struct {
	repo OwnedRepository[model.Workflow]
}

func NewAgentRepository(db *gorm.DB) AgentRepository {
	return &agentRepo{repo: NewOwnedRepository[model.Agent](db)}
}

func NewPromptRepository(db *gorm.DB) PromptRepository {
	return &promptRepo{repo: NewOwnedRepository[model.Prompt](db)}
}

func NewToolRepository(db *gorm.DB) ToolRepository {
	return &toolRepo{repo: NewOwnedRepository[model.Tool](db)}
}

func NewMCPRepository(db *gorm.DB) MCPRepository {
	return &mcpRepo{repo: NewOwnedRepository[model.McpServer](db)}
}

func NewWorkflowRepository(db *gorm.DB) WorkflowRepository {
	return &workflowRepo{repo: NewOwnedRepository[model.Workflow](db)}
}

func (r *agentRepo) ListByUser(userID int64) ([]model.Agent, error) {
	return r.repo.List(userID, func(q *gorm.DB) *gorm.DB { return q.Order("create_time DESC") })
}
func (r *agentRepo) FindByID(id int64) (*model.Agent, error) { return r.repo.FindByID(id, "Agent") }
func (r *agentRepo) FindOwned(id, userID int64) (*model.Agent, error) {
	return r.repo.FindOwned(id, userID, "Agent")
}
func (r *agentRepo) Create(a *model.Agent) error { return r.repo.Create(a) }
func (r *agentRepo) Save(a *model.Agent) error   { return r.repo.Save(a) }
func (r *agentRepo) DeleteByID(id int64) error   { return r.repo.DeleteByID(id) }

func (r *promptRepo) ListByUser(userID int64, keyword, category string) ([]model.Prompt, error) {
	return r.repo.List(userID, func(q *gorm.DB) *gorm.DB {
		if keyword != "" {
			q = q.Where("title LIKE ?", "%"+keyword+"%")
		}
		if category != "" {
			q = q.Where("category = ?", category)
		}
		return q.Order("create_time DESC")
	})
}
func (r *promptRepo) FindOwned(id, userID int64) (*model.Prompt, error) {
	return r.repo.FindOwned(id, userID, "prompt")
}
func (r *promptRepo) Create(p *model.Prompt) error { return r.repo.Create(p) }
func (r *promptRepo) Save(p *model.Prompt) error   { return r.repo.Save(p) }
func (r *promptRepo) DeleteByID(id int64) error    { return r.repo.DeleteByID(id) }

func (r *toolRepo) ListByUser(userID int64) ([]model.Tool, error) {
	return r.repo.List(userID, func(q *gorm.DB) *gorm.DB { return q.Order("create_time DESC") })
}
func (r *toolRepo) FindOwned(id, userID int64) (*model.Tool, error) {
	return r.repo.FindOwned(id, userID, "tool")
}
func (r *toolRepo) Create(t *model.Tool) error { return r.repo.Create(t) }
func (r *toolRepo) Save(t *model.Tool) error   { return r.repo.Save(t) }
func (r *toolRepo) DeleteByID(id int64) error  { return r.repo.DeleteByID(id) }
func (r *toolRepo) ListEnabledByNames(userID int64, names []string) ([]model.Tool, error) {
	return r.repo.List(userID, func(q *gorm.DB) *gorm.DB {
		return q.Where("name IN ? AND enabled = 1", names)
	})
}

func (r *mcpRepo) ListByUser(userID int64) ([]model.McpServer, error) {
	return r.repo.List(userID, func(q *gorm.DB) *gorm.DB { return q.Order("create_time DESC") })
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
	return r.repo.List(userID, func(q *gorm.DB) *gorm.DB { return q.Order("create_time DESC") })
}
func (r *workflowRepo) FindByID(id int64) (*model.Workflow, error) {
	return r.repo.FindByID(id, "workflow")
}
func (r *workflowRepo) FindOwned(id, userID int64) (*model.Workflow, error) {
	return r.repo.FindOwned(id, userID, "workflow")
}
func (r *workflowRepo) Create(w *model.Workflow) error { return r.repo.Create(w) }
func (r *workflowRepo) Save(w *model.Workflow) error   { return r.repo.Save(w) }
func (r *workflowRepo) DeleteByID(id int64) error      { return r.repo.DeleteByID(id) }
