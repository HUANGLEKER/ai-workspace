package repository

import (
	"errors"

	"github.com/aiworkspace/backend/internal/common"
	"github.com/aiworkspace/backend/internal/model"
	"gorm.io/gorm"
)

type AgentTeamQuery struct {
	PageNum  int
	PageSize int
	Keyword  string
}

type AgentTeamRepository interface {
	ListTemplates(userID int64) ([]model.AgentTemplate, error)
	FindTemplateVisible(id, userID int64) (*model.AgentTemplate, error)
	CreateTemplate(t *model.AgentTemplate) error
	PageTeams(userID int64, query AgentTeamQuery) (*common.PageResult[model.AgentTeam], error)
	FindTeamOwned(id, userID int64) (*model.AgentTeam, error)
	CreateTeam(team *model.AgentTeam) error
	SaveTeam(team *model.AgentTeam) error
	DeleteTeam(id int64) error
	CreateRun(run *model.AgentRun) error
	SaveRun(run *model.AgentRun) error
	FinishRun(run *model.AgentRun, steps []model.AgentRunStep) error
	FindRunOwned(runID, userID int64) (*model.AgentRun, error)
	CreateRunStep(step *model.AgentRunStep) error
	ListRunSteps(runID int64) ([]model.AgentRunStep, error)
}

type agentTeamRepo struct {
	teamRepo OwnedRepository[model.AgentTeam]
	db       *gorm.DB
}

func NewAgentTeamRepository(db *gorm.DB) AgentTeamRepository {
	return &agentTeamRepo{teamRepo: NewOwnedRepository[model.AgentTeam](db), db: db}
}

func (r *agentTeamRepo) ListTemplates(userID int64) ([]model.AgentTemplate, error) {
	var list []model.AgentTemplate
	err := r.db.Where("visibility IN ? OR create_by = ?", []string{model.AgentTemplateVisibilitySystem, model.AgentTemplateVisibilityPublic}, userID).
		Order("visibility ASC, create_time DESC, id DESC").
		Find(&list).Error
	return list, err
}

func (r *agentTeamRepo) FindTemplateVisible(id, userID int64) (*model.AgentTemplate, error) {
	var tpl model.AgentTemplate
	err := r.db.First(&tpl, id).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, common.ErrNotFound("agent template")
	}
	if err != nil {
		return nil, err
	}
	if tpl.Visibility == model.AgentTemplateVisibilityPrivate && tpl.CreateBy != userID {
		return nil, common.ErrForbidden()
	}
	return &tpl, nil
}

func (r *agentTeamRepo) CreateTemplate(t *model.AgentTemplate) error { return r.db.Create(t).Error }

func (r *agentTeamRepo) PageTeams(userID int64, query AgentTeamQuery) (*common.PageResult[model.AgentTeam], error) {
	if query.PageNum <= 0 {
		query.PageNum = 1
	}
	if query.PageSize <= 0 || query.PageSize > 100 {
		query.PageSize = 10
	}
	q := r.db.Model(&model.AgentTeam{}).Scopes(OwnedScope[model.AgentTeam](userID))
	if query.Keyword != "" {
		q = q.Where("name "+likeOp(r.db)+" ?", "%"+query.Keyword+"%")
	}
	var total int64
	if err := q.Count(&total).Error; err != nil {
		return nil, err
	}
	var list []model.AgentTeam
	err := q.Order("create_time DESC, id DESC").Offset((query.PageNum - 1) * query.PageSize).Limit(query.PageSize).Find(&list).Error
	if err != nil {
		return nil, err
	}
	return &common.PageResult[model.AgentTeam]{Total: total, PageNum: query.PageNum, PageSize: query.PageSize, List: list}, nil
}

func (r *agentTeamRepo) FindTeamOwned(id, userID int64) (*model.AgentTeam, error) {
	return r.teamRepo.FindOwned(id, userID, "agent team")
}

func (r *agentTeamRepo) CreateTeam(team *model.AgentTeam) error { return r.teamRepo.Create(team) }
func (r *agentTeamRepo) SaveTeam(team *model.AgentTeam) error   { return r.teamRepo.Save(team) }
func (r *agentTeamRepo) DeleteTeam(id int64) error              { return r.teamRepo.DeleteByID(id) }
func (r *agentTeamRepo) CreateRun(run *model.AgentRun) error    { return r.db.Create(run).Error }
func (r *agentTeamRepo) SaveRun(run *model.AgentRun) error {
	if run == nil || run.ID <= 0 {
		return common.ErrConflict("Agent 运行记录不存在或已被删除")
	}
	res := r.db.Model(run).
		Select("*").
		Omit("id", "create_time", "deleted", "user_id").
		Where("id = ? AND user_id = ? AND deleted = 0", run.ID, run.UserID).
		Updates(run)
	if res.Error != nil {
		return res.Error
	}
	if res.RowsAffected == 0 {
		return common.ErrConflict("Agent 运行记录不存在或已被删除")
	}
	return nil
}

func (r *agentTeamRepo) FindRunOwned(runID, userID int64) (*model.AgentRun, error) {
	var run model.AgentRun
	err := r.db.First(&run, runID).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, common.ErrNotFound("agent run")
	}
	if err != nil {
		return nil, err
	}
	if run.UserID != userID {
		return nil, common.ErrForbidden()
	}
	return &run, nil
}

func (r *agentTeamRepo) CreateRunStep(step *model.AgentRunStep) error { return r.db.Create(step).Error }

func (r *agentTeamRepo) ListRunSteps(runID int64) ([]model.AgentRunStep, error) {
	var list []model.AgentRunStep
	err := r.db.Where("run_id = ?", runID).Order("step_no ASC, id ASC").Find(&list).Error
	return list, err
}

func (r *agentTeamRepo) FinishRun(run *model.AgentRun, steps []model.AgentRunStep) error {
	return r.db.Transaction(func(tx *gorm.DB) error {
		if len(steps) > 0 {
			if err := tx.Create(&steps).Error; err != nil {
				return err
			}
		}
		if run == nil || run.ID <= 0 {
			return common.ErrConflict("Agent 运行记录不存在或已被删除")
		}
		res := tx.Model(run).
			Select("*").
			Omit("id", "create_time", "deleted", "user_id").
			Where("id = ? AND user_id = ? AND deleted = 0", run.ID, run.UserID).
			Updates(run)
		if res.Error != nil {
			return res.Error
		}
		if res.RowsAffected == 0 {
			return common.ErrConflict("Agent 运行记录不存在或已被删除")
		}
		return nil
	})
}
