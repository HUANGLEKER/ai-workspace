package service

import (
	"go.uber.org/zap"
	"gorm.io/gorm"

	"github.com/aiworkspace/backend/internal/common"
	"github.com/aiworkspace/backend/internal/model"
	"github.com/aiworkspace/backend/internal/repository"
	"github.com/aiworkspace/backend/internal/scheduler"
)

// JobSvc 是定时任务服务全局单例
var JobSvc *JobService

// JobService 依赖经构造函数注入（P1-1）
type JobService struct {
	repo repository.JobRepository
}

// NewJobService 构造服务
func NewJobService(db *gorm.DB) *JobService {
	return &JobService{repo: repository.NewJobRepository(db)}
}

// PageJobs 分页查询任务列表
func (s *JobService) PageJobs(pageNum, pageSize int, jobName string) (common.PageResult[model.SysJob], error) {
	return s.repo.PageJobs(pageNum, pageSize, jobName)
}

// AddJob 新建任务：校验 cron 表达式与 handler 存在性，默认暂停状态，按需加入调度器
func (s *JobService) AddJob(job *model.SysJob) error {
	if err := scheduler.ValidateCron(job.CronExpression); err != nil {
		return common.NewBizError(common.CodeBadRequest, "cron 表达式无效: "+err.Error())
	}
	if _, ok := scheduler.Registry.Get(job.InvokeTarget); !ok {
		return common.NewBizError(common.CodeBadRequest, "handler '"+job.InvokeTarget+"' 未注册")
	}
	job.ID = 0
	if job.Status != model.JobStatusRunning {
		job.Status = model.JobStatusPaused
	}
	if err := s.repo.CreateJob(job); err != nil {
		return err
	}
	if job.Status == model.JobStatusRunning {
		return scheduler.Manager.Add(job.ID, job.JobName, job.InvokeTarget, job.CronExpression, job.JobParams)
	}
	return nil
}

// UpdateJob 更新任务：重新校验后，在调度器中先移除再添加（相当于重新调度）
func (s *JobService) UpdateJob(job *model.SysJob) error {
	if err := scheduler.ValidateCron(job.CronExpression); err != nil {
		return common.NewBizError(common.CodeBadRequest, "cron 表达式无效: "+err.Error())
	}
	if _, ok := scheduler.Registry.Get(job.InvokeTarget); !ok {
		return common.NewBizError(common.CodeBadRequest, "handler '"+job.InvokeTarget+"' 未注册")
	}
	existing, err := s.getByID(job.ID)
	if err != nil {
		return err
	}
	// Save 全字段覆盖，回填创建时间与创建人防止被写成零值；先落库成功再调整调度器
	job.CreatedAt = existing.CreatedAt
	job.CreateBy = existing.CreateBy
	if err = s.repo.SaveJob(job); err != nil {
		return err
	}
	scheduler.Manager.Remove(existing.ID)
	if job.Status == model.JobStatusRunning {
		return scheduler.Manager.Add(job.ID, job.JobName, job.InvokeTarget, job.CronExpression, job.JobParams)
	}
	return nil
}

// DeleteJob 从调度器移除后物理删除（sys_job 表无软删除列）
func (s *JobService) DeleteJob(id int64) error {
	scheduler.Manager.Remove(id)
	return s.repo.DeleteJob(id)
}

// ChangeStatus 切换任务暂停/运行状态，并同步调度器
func (s *JobService) ChangeStatus(id int64, status int8) error {
	job, err := s.getByID(id)
	if err != nil {
		return err
	}
	if err = s.repo.UpdateStatus(id, status); err != nil {
		return err
	}
	if status == model.JobStatusRunning {
		return scheduler.Manager.Add(job.ID, job.JobName, job.InvokeTarget, job.CronExpression, job.JobParams)
	}
	scheduler.Manager.Remove(id)
	return nil
}

// RunOnce 立即触发一次执行（异步），不影响 cron 调度节奏
func (s *JobService) RunOnce(id int64) error {
	job, err := s.getByID(id)
	if err != nil {
		return err
	}
	return scheduler.Manager.RunOnce(job.ID, job.JobName, job.InvokeTarget, job.JobParams)
}

// PageJobLogs 分页查询执行日志
func (s *JobService) PageJobLogs(pageNum, pageSize int, jobID int64) (common.PageResult[model.SysJobLog], error) {
	return s.repo.PageJobLogs(pageNum, pageSize, jobID)
}

// CleanLogs 物理删除所有执行日志（sys_job_log 无软删除，日志清理为物理删除）
func (s *JobService) CleanLogs() error {
	return s.repo.CleanLogs()
}

// WriteLog 由调度器 OnJobDone 钩子调用，将执行结果写入 sys_job_log
func (s *JobService) WriteLog(jobID int64, jobName, invokeTarget, params string, status int8, msg string, costMs int64) {
	log := &model.SysJobLog{
		JobID:        jobID,
		JobName:      jobName,
		InvokeTarget: invokeTarget,
		JobParams:    params,
		Status:       status,
		JobMessage:   msg,
		CostMs:       costMs,
	}
	if err := s.repo.CreateLog(log); err != nil {
		zap.L().Error("写入任务执行日志失败", zap.Int64("jobId", jobID), zap.Error(err))
	}
}

// LoadAndScheduleRunning 应用启动时将 status=0（运行中）的任务重新加载到调度器
func (s *JobService) LoadAndScheduleRunning() error {
	jobs, err := s.repo.ListRunningJobs()
	if err != nil {
		return err
	}
	for _, job := range jobs {
		if err := scheduler.Manager.Add(job.ID, job.JobName, job.InvokeTarget, job.CronExpression, job.JobParams); err != nil {
			zap.L().Warn("启动时加载定时任务失败", zap.Int64("jobId", job.ID), zap.Error(err))
		}
	}
	return nil
}

func (s *JobService) getByID(id int64) (*model.SysJob, error) {
	return s.repo.FindByID(id)
}
