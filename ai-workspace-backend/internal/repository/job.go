package repository

import (
	"errors"

	"gorm.io/gorm"

	"github.com/aiworkspace/backend/internal/common"
	"github.com/aiworkspace/backend/internal/model"
)

type JobRepository interface {
	PageJobs(pageNum, pageSize int, jobName string) (common.PageResult[model.SysJob], error)
	CreateJob(job *model.SysJob) error
	SaveJob(job *model.SysJob) error
	DeleteJob(id int64) error
	UpdateStatus(id int64, status int8) error
	FindByID(id int64) (*model.SysJob, error)
	PageJobLogs(pageNum, pageSize int, jobID int64) (common.PageResult[model.SysJobLog], error)
	CleanLogs() error
	CreateLog(log *model.SysJobLog) error
	ListRunningJobs() ([]model.SysJob, error)
}

type gormJobRepo struct {
	db *gorm.DB
}

func NewJobRepository(db *gorm.DB) JobRepository {
	return &gormJobRepo{db: db}
}

func (r *gormJobRepo) PageJobs(pageNum, pageSize int, jobName string) (common.PageResult[model.SysJob], error) {
	var jobs []model.SysJob
	q := r.db.Model(&model.SysJob{})
	if jobName != "" {
		q = q.Where("job_name "+likeOp(r.db)+" ?", "%"+jobName+"%")
	}
	return paginate(q, pageNum, pageSize, "id DESC", &jobs)
}

func (r *gormJobRepo) CreateJob(job *model.SysJob) error {
	return r.db.Create(job).Error
}

func (r *gormJobRepo) SaveJob(job *model.SysJob) error {
	if job == nil || job.ID <= 0 {
		return common.ErrConflict("任务不存在或已被删除")
	}
	res := r.db.Model(job).
		Select("*").
		Omit("id", "create_time", "create_by").
		Where("id = ?", job.ID).
		Updates(job)
	if res.Error != nil {
		return res.Error
	}
	if res.RowsAffected == 0 {
		return common.ErrConflict("任务不存在或已被删除")
	}
	return nil
}

func (r *gormJobRepo) DeleteJob(id int64) error {
	return r.db.Unscoped().Delete(&model.SysJob{}, id).Error
}

func (r *gormJobRepo) UpdateStatus(id int64, status int8) error {
	return r.db.Model(&model.SysJob{}).Where("id = ?", id).Update("status", status).Error
}

func (r *gormJobRepo) FindByID(id int64) (*model.SysJob, error) {
	var job model.SysJob
	err := r.db.First(&job, id).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, common.ErrNotFound("job")
	}
	if err != nil {
		return nil, err
	}
	return &job, nil
}

func (r *gormJobRepo) PageJobLogs(pageNum, pageSize int, jobID int64) (common.PageResult[model.SysJobLog], error) {
	var logs []model.SysJobLog
	q := r.db.Model(&model.SysJobLog{})
	if jobID > 0 {
		q = q.Where("job_id = ?", jobID)
	}
	return paginate(q, pageNum, pageSize, "id DESC", &logs)
}

func (r *gormJobRepo) CleanLogs() error {
	return r.db.Where("1 = 1").Delete(&model.SysJobLog{}).Error
}

func (r *gormJobRepo) CreateLog(log *model.SysJobLog) error {
	return r.db.Create(log).Error
}

func (r *gormJobRepo) ListRunningJobs() ([]model.SysJob, error) {
	var jobs []model.SysJob
	err := r.db.Where("status = ?", model.JobStatusRunning).Find(&jobs).Error
	return jobs, err
}
