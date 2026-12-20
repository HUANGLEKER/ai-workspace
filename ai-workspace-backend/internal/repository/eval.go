package repository

import (
	"errors"
	"gorm.io/gorm/clause"
	"time"

	"github.com/aiworkspace/backend/internal/common"
	"github.com/aiworkspace/backend/internal/model"
	"gorm.io/gorm"
)

type EvalDatasetQuery struct {
	PageNum  int
	PageSize int
	Keyword  string
}

type EvalExperimentQuery struct {
	PageNum   int
	PageSize  int
	DatasetID int64
}

type EvalRepository interface {
	ExpireRunning(before time.Time) error
	CompleteExperiment(id int64, summary string, results []model.EvalResult) error
	// Dataset
	PageDataset(userID int64, query EvalDatasetQuery) (*common.PageResult[model.EvalDataset], error)
	FindDatasetOwned(id, userID int64) (*model.EvalDataset, error)
	ValidateTargetOwned(targetType string, targetID, userID int64) error
	CreateDataset(dataset *model.EvalDataset) error

	// Case
	ListCasesByDataset(datasetID int64) ([]model.EvalCase, error)
	PageCases(datasetID int64, pageNum, pageSize int) (*common.PageResult[model.EvalCase], error)
	CreateCase(c *model.EvalCase) error

	// Experiment
	PageExperiment(userID int64, query EvalExperimentQuery) (*common.PageResult[model.EvalExperiment], error)
	FindExperimentOwned(id, userID int64) (*model.EvalExperiment, error)
	CreateExperiment(exp *model.EvalExperiment) error
	UpdateExperimentStatus(id int64, status string, summary string) error

	// Result
	ListResultsByExperiment(experimentID int64) ([]model.EvalResult, error)
	BatchCreateResults(results []model.EvalResult) error
}

func (r *evalRepo) ExpireRunning(before time.Time) error {
	return r.db.Model(&model.EvalExperiment{}).Where("status = ? AND create_time < ?", "RUNNING", before).Updates(map[string]any{"status": "FAILED", "summary": `{"error":"evaluation timed out or worker interrupted; start a new experiment"}`}).Error
}
func (r *evalRepo) CompleteExperiment(id int64, summary string, results []model.EvalResult) error {
	return r.db.Transaction(func(tx *gorm.DB) error {
		var exp model.EvalExperiment
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).Where("id = ? AND status = ?", id, "RUNNING").First(&exp).Error; err != nil {
			return err
		}
		if len(results) > 0 {
			if err := tx.CreateInBatches(results, 100).Error; err != nil {
				return err
			}
		}
		return tx.Model(&exp).Updates(map[string]any{"status": "SUCCESS", "summary": summary}).Error
	})
}

type evalRepo struct {
	datasetRepo    OwnedRepository[model.EvalDataset]
	experimentRepo OwnedRepository[model.EvalExperiment]
	db             *gorm.DB
}

func NewEvalRepository(db *gorm.DB) EvalRepository {
	return &evalRepo{
		datasetRepo:    NewOwnedRepository[model.EvalDataset](db),
		experimentRepo: NewOwnedRepository[model.EvalExperiment](db),
		db:             db,
	}
}

func (r *evalRepo) PageDataset(userID int64, query EvalDatasetQuery) (*common.PageResult[model.EvalDataset], error) {
	if query.PageNum <= 0 {
		query.PageNum = 1
	}
	if query.PageSize <= 0 || query.PageSize > 100 {
		query.PageSize = 10
	}
	q := r.db.Model(&model.EvalDataset{}).Where("create_by = ?", userID)
	if query.Keyword != "" {
		like := "%" + query.Keyword + "%"
		op := likeOp(r.db)
		q = q.Where("name "+op+" ? OR description "+op+" ?", like, like)
	}
	var total int64
	if err := q.Count(&total).Error; err != nil {
		return nil, err
	}
	var list []model.EvalDataset
	err := q.Order("id DESC").
		Offset((query.PageNum - 1) * query.PageSize).
		Limit(query.PageSize).
		Find(&list).Error
	if err != nil {
		return nil, err
	}
	return &common.PageResult[model.EvalDataset]{
		Total: total, PageNum: query.PageNum, PageSize: query.PageSize, List: list,
	}, nil
}

func (r *evalRepo) FindDatasetOwned(id, userID int64) (*model.EvalDataset, error) {
	return r.datasetRepo.FindOwned(id, userID, "eval_dataset")
}

func (r *evalRepo) ValidateTargetOwned(targetType string, targetID, userID int64) error {
	var owner model.Owned
	switch targetType {
	case "prompt":
		owner = &model.Prompt{}
	case "rag":
		owner = &model.KbKnowledgeBase{}
	case "agent":
		owner = &model.Agent{}
	case "workflow":
		owner = &model.Workflow{}
	default:
		return common.NewBizError(common.CodeBadRequest, "不支持的评测目标类型")
	}
	result := r.db.Where("id = ? AND "+owner.OwnerColumn()+" = ?", targetID, userID).First(owner)
	if errors.Is(result.Error, gorm.ErrRecordNotFound) {
		return common.ErrForbidden()
	}
	if result.Error != nil {
		return result.Error
	}
	return nil
}

func (r *evalRepo) CreateDataset(dataset *model.EvalDataset) error {
	return r.datasetRepo.Create(dataset)
}

func (r *evalRepo) ListCasesByDataset(datasetID int64) ([]model.EvalCase, error) {
	var list []model.EvalCase
	err := r.db.Where("dataset_id = ?", datasetID).Find(&list).Error
	return list, err
}

func (r *evalRepo) PageCases(datasetID int64, pageNum, pageSize int) (*common.PageResult[model.EvalCase], error) {
	if pageNum <= 0 {
		pageNum = 1
	}
	if pageSize <= 0 || pageSize > 100 {
		pageSize = 10
	}
	q := r.db.Model(&model.EvalCase{}).Where("dataset_id = ?", datasetID)
	var total int64
	if err := q.Count(&total).Error; err != nil {
		return nil, err
	}
	var list []model.EvalCase
	err := q.Order("id DESC").
		Offset((pageNum - 1) * pageSize).
		Limit(pageSize).
		Find(&list).Error
	if err != nil {
		return nil, err
	}
	return &common.PageResult[model.EvalCase]{
		Total: total, PageNum: pageNum, PageSize: pageSize, List: list,
	}, nil
}

func (r *evalRepo) CreateCase(c *model.EvalCase) error {
	return r.db.Create(c).Error
}

func (r *evalRepo) PageExperiment(userID int64, query EvalExperimentQuery) (*common.PageResult[model.EvalExperiment], error) {
	if query.PageNum <= 0 {
		query.PageNum = 1
	}
	if query.PageSize <= 0 || query.PageSize > 100 {
		query.PageSize = 10
	}
	q := r.db.Model(&model.EvalExperiment{}).Where("create_by = ?", userID)
	if query.DatasetID > 0 {
		q = q.Where("dataset_id = ?", query.DatasetID)
	}
	var total int64
	if err := q.Count(&total).Error; err != nil {
		return nil, err
	}
	var list []model.EvalExperiment
	err := q.Order("id DESC").
		Offset((query.PageNum - 1) * query.PageSize).
		Limit(query.PageSize).
		Find(&list).Error
	if err != nil {
		return nil, err
	}
	return &common.PageResult[model.EvalExperiment]{
		Total: total, PageNum: query.PageNum, PageSize: query.PageSize, List: list,
	}, nil
}

func (r *evalRepo) FindExperimentOwned(id, userID int64) (*model.EvalExperiment, error) {
	return r.experimentRepo.FindOwned(id, userID, "eval_experiment")
}

func (r *evalRepo) CreateExperiment(exp *model.EvalExperiment) error {
	return r.experimentRepo.Create(exp)
}

func (r *evalRepo) UpdateExperimentStatus(id int64, status string, summary string) error {
	return r.db.Model(&model.EvalExperiment{}).Where("id = ? AND status = ?", id, "RUNNING").
		Updates(map[string]interface{}{"status": status, "summary": summary}).Error
}

func (r *evalRepo) ListResultsByExperiment(experimentID int64) ([]model.EvalResult, error) {
	var list []model.EvalResult
	err := r.db.Where("experiment_id = ?", experimentID).Find(&list).Error
	return list, err
}

func (r *evalRepo) BatchCreateResults(results []model.EvalResult) error {
	if len(results) == 0 {
		return nil
	}
	return r.db.CreateInBatches(results, 100).Error
}
