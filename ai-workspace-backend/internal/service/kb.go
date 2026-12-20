package service

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"go.uber.org/zap"
	"gorm.io/gorm"

	"github.com/aiworkspace/backend/internal/common"
	"github.com/aiworkspace/backend/internal/model"
	"github.com/aiworkspace/backend/internal/repository"
)

// KBSvc 是知识库服务单例，由 service.Init() 在基础设施就绪后组装
var KBSvc *KBService

// KBService 知识库业务逻辑；db/FastAPI/对象存储均经构造函数注入，便于单测替换
type KBService struct {
	repo          repository.KBRepository
	operationRepo repository.AsyncOperationRepository
	ai            EmbeddingCaller
	store         ObjectStore
	embeddingSem  chan struct{}
}

const maxEmbeddingConcurrency = 5
const lifecycleLeaseDuration = 10 * time.Minute

var errKBDeleteWaiting = common.ErrConflict("知识库正在等待文档清理完成")

func (s *KBService) claimLifecycleTask(taskID int64) (string, func(), bool, error) {
	owner := fmt.Sprintf("%d-%d", taskID, time.Now().UnixNano())
	claimed, err := s.repo.ClaimLifecycleTask(taskID, owner, lifecycleLeaseDuration)
	if err != nil || !claimed {
		return owner, func() {}, claimed, err
	}
	stop := make(chan struct{})
	go func() {
		ticker := time.NewTicker(time.Minute)
		defer ticker.Stop()
		for {
			select {
			case <-ticker.C:
				if ok, renewErr := s.repo.RenewLifecycleTaskLease(taskID, owner, lifecycleLeaseDuration); renewErr != nil || !ok {
					return
				}
			case <-stop:
				return
			}
		}
	}()
	return owner, func() { close(stop) }, true, nil
}

type embeddingBuildResponse struct {
	DocumentID string                   `json:"document_id"`
	ChunkCount int                      `json:"chunk_count"`
	Status     string                   `json:"status"`
	Chunks     []embeddingChunkMetadata `json:"chunks"`
	Entities   []embeddingGraphEntity   `json:"entities"`
	Relations  []embeddingGraphRelation `json:"relations"`
}

type embeddingChunkMetadata struct {
	DocumentID   string         `json:"document_id"`
	ChunkID      string         `json:"chunk_id"`
	ChunkIndex   int            `json:"chunk_index"`
	FileName     string         `json:"file_name"`
	PageNo       *int           `json:"page_no"`
	SheetName    string         `json:"sheet_name"`
	SectionTitle string         `json:"section_title"`
	StartOffset  *int           `json:"start_offset"`
	EndOffset    *int           `json:"end_offset"`
	TokenCount   int            `json:"token_count"`
	Quote        string         `json:"quote"`
	SourceKind   string         `json:"source_kind"`
	Metadata     map[string]any `json:"metadata"`
}

type embeddingGraphEntity struct {
	Name       string         `json:"name"`
	EntityType string         `json:"entity_type"`
	DocumentID string         `json:"document_id"`
	ChunkID    string         `json:"chunk_id"`
	Metadata   map[string]any `json:"metadata"`
}

type embeddingGraphRelation struct {
	Source       string         `json:"source"`
	Target       string         `json:"target"`
	RelationType string         `json:"relation_type"`
	DocumentID   string         `json:"document_id"`
	ChunkID      string         `json:"chunk_id"`
	Metadata     map[string]any `json:"metadata"`
}

// 校验 Runtime 返回的完整构建结果，再允许事务切换版本并回收旧索引。
func (r embeddingBuildResponse) validate(documentID, version int64) error {
	id := strconv.FormatInt(documentID, 10)
	if r.Status != "success" || r.DocumentID != id {
		return errors.New("嵌入结果状态或文档 ID 不匹配")
	}
	if r.ChunkCount <= 0 || r.ChunkCount != len(r.Chunks) {
		return errors.New("嵌入结果切片为空或数量不匹配")
	}
	prefix := id + ":" + strconv.FormatInt(version, 10) + ":"
	seen := make(map[string]bool, len(r.Chunks))
	for _, chunk := range r.Chunks {
		if chunk.DocumentID != id || chunk.ChunkIndex < 0 || chunk.ChunkIndex >= r.ChunkCount ||
			chunk.ChunkID != prefix+strconv.Itoa(chunk.ChunkIndex) || seen[chunk.ChunkID] {
			return errors.New("嵌入结果切片文档、版本或序号不匹配")
		}
		if (chunk.StartOffset == nil) != (chunk.EndOffset == nil) {
			return errors.New("嵌入结果切片偏移必须同时存在或同时为空")
		}
		if chunk.StartOffset != nil && chunk.EndOffset != nil && (*chunk.StartOffset < 0 || *chunk.EndOffset < *chunk.StartOffset) {
			return errors.New("嵌入结果切片偏移范围无效")
		}
		seen[chunk.ChunkID] = true
	}
	for _, entity := range r.Entities {
		if entity.DocumentID != id || !seen[entity.ChunkID] {
			return errors.New("嵌入结果实体引用无效")
		}
	}
	for _, relation := range r.Relations {
		if relation.DocumentID != id || !seen[relation.ChunkID] {
			return errors.New("嵌入结果关系引用无效")
		}
	}
	return nil
}

// NewKBService 构造知识库服务
func NewKBService(db *gorm.DB, ai EmbeddingCaller, store ObjectStore) *KBService {
	return &KBService{
		repo:          repository.NewKBRepository(db),
		operationRepo: repository.NewAsyncOperationRepository(db),
		ai:            ai,
		store:         store,
		embeddingSem:  make(chan struct{}, maxEmbeddingConcurrency),
	}
}

func (s *KBService) acquireEmbeddingSlot(ctx context.Context) (func(), error) {
	if s.embeddingSem == nil {
		return func() {}, nil
	}
	select {
	case s.embeddingSem <- struct{}{}:
		return func() { <-s.embeddingSem }, nil
	case <-ctx.Done():
		return nil, ctx.Err()
	}
}

func (s *KBService) setDocumentEmbeddingStatus(docID int64, version int64, status string) {
	updated, err := s.repo.UpdateDocumentStatusForVersion(docID, version, status)
	if err != nil {
		zap.L().Error("更新文档嵌入状态失败", zap.Int64("docId", docID), zap.Int64("version", version), zap.String("status", status), zap.Error(err))
		return
	}
	if !updated {
		zap.L().Debug("跳过陈旧文档嵌入状态", zap.Int64("docId", docID), zap.Int64("version", version), zap.String("status", status))
	}
}

func (s *KBService) ensureCurrentDocumentVersion(docID, version int64) bool {
	current, err := s.repo.IsDocumentCurrentVersion(docID, version)
	if err != nil {
		zap.L().Error("检查文档嵌入版本失败", zap.Int64("docId", docID), zap.Int64("version", version), zap.Error(err))
		return false
	}
	return current
}

func (s *KBService) setEmbeddingTaskStatus(taskID int64, values map[string]any) {
	if taskID <= 0 {
		return
	}
	if err := s.repo.UpdateEmbeddingTask(taskID, values); err != nil {
		zap.L().Error("更新嵌入任务状态失败", zap.Int64("taskId", taskID), zap.Error(err))
	}
}

func kbMetadataJSON(value map[string]any) string {
	if len(value) == 0 {
		return "{}"
	}
	data, err := json.Marshal(value)
	if err != nil {
		return "{}"
	}
	return string(data)
}

func enterpriseMetadataFromEmbedding(kbID, documentID int64, response embeddingBuildResponse) ([]model.KbChunkMetadata, []model.KbEntity, []model.KbRelation) {
	chunks := make([]model.KbChunkMetadata, 0, len(response.Chunks))
	for _, chunk := range response.Chunks {
		sourceKind := chunk.SourceKind
		if sourceKind == "" {
			sourceKind = "text"
		}
		chunks = append(chunks, model.KbChunkMetadata{
			KbID:         kbID,
			DocumentID:   documentID,
			ChunkID:      chunk.ChunkID,
			ChunkIndex:   chunk.ChunkIndex,
			FileName:     chunk.FileName,
			PageNo:       chunk.PageNo,
			SheetName:    chunk.SheetName,
			SectionTitle: chunk.SectionTitle,
			StartOffset:  chunk.StartOffset,
			EndOffset:    chunk.EndOffset,
			TokenCount:   chunk.TokenCount,
			Quote:        chunk.Quote,
			SourceKind:   sourceKind,
			Metadata:     kbMetadataJSON(chunk.Metadata),
		})
	}
	entities := make([]model.KbEntity, 0, len(response.Entities))
	for _, entity := range response.Entities {
		entityType := entity.EntityType
		if entityType == "" {
			entityType = "term"
		}
		entities = append(entities, model.KbEntity{
			KbID:       kbID,
			DocumentID: documentID,
			ChunkID:    entity.ChunkID,
			Name:       entity.Name,
			EntityType: entityType,
			Metadata:   kbMetadataJSON(entity.Metadata),
		})
	}
	relations := make([]model.KbRelation, 0, len(response.Relations))
	for _, relation := range response.Relations {
		relationType := relation.RelationType
		if relationType == "" {
			relationType = "co_occurs"
		}
		relations = append(relations, model.KbRelation{
			KbID:         kbID,
			DocumentID:   documentID,
			ChunkID:      relation.ChunkID,
			Source:       relation.Source,
			Target:       relation.Target,
			RelationType: relationType,
			Metadata:     kbMetadataJSON(relation.Metadata),
		})
	}
	return chunks, entities, relations
}

// ListByUser 查询当前用户拥有的所有知识库
func (s *KBService) ListByUser(userID int64) ([]model.KbKnowledgeBase, error) {
	return s.repo.ListByUser(userID)
}

// Create 新建知识库，强制 CreateBy 为当前用户
func (s *KBService) Create(kb *model.KbKnowledgeBase, userID int64) error {
	if kb.KbName == "" {
		return common.NewBizError(common.CodeBadRequest, "知识库名称不能为空")
	}
	kb.ID = 0
	kb.CreateBy = userID
	kb.Status = model.KBStatusActive
	return s.repo.CreateKB(kb)
}

// Update 更新知识库，回填 CreateBy 防止归属被篡改
func (s *KBService) Update(kb *model.KbKnowledgeBase, userID int64) error {
	existing, err := s.GetOwned(kb.ID, userID)
	if err != nil {
		return err
	}
	kb.CreateBy = existing.CreateBy
	// 返回已有元数据，仓储仅更新可编辑字段。
	kb.CreatedAt = existing.CreatedAt
	kb.Status = existing.Status
	return s.repo.SaveKB(kb)
}

// Delete 校验归属后删除知识库
func (s *KBService) Delete(id, userID int64) error {
	if _, err := s.GetOwned(id, userID); err != nil {
		return err
	}
	task := &model.KbLifecycleTask{
		KbID: id, TaskType: model.KBTaskTypeDelete,
		IdempotencyKey: fmt.Sprintf("kb-delete-%d", id), Status: model.TaskStatusPending,
	}
	if err := s.repo.BeginKBDelete(id, task); err != nil {
		return err
	}
	if err := s.processKBDeleteTask(task); err != nil && !errors.Is(err, errKBDeleteWaiting) {
		return err
	}
	return nil
}

func (s *KBService) RetryLifecycleTasks() error {
	return s.RetryLifecycleTasksWithContext(context.Background())
}

func (s *KBService) RetryLifecycleTasksWithContext(ctx context.Context) error {
	if ctx == nil {
		ctx = context.Background()
	}
	tasks, err := s.repo.ListRetryableLifecycleTasks()
	if err != nil {
		return err
	}
	var retryErr error
	for i := range tasks {
		var taskErr error
		switch tasks[i].TaskType {
		case model.KBTaskTypeDelete:
			taskErr = s.processKBDeleteTaskWithContext(ctx, &tasks[i])
		case model.KBTaskTypeBuild:
			taskErr = s.processKBBuildTaskWithContext(ctx, &tasks[i])
		}
		retryErr = errors.Join(retryErr, taskErr)
	}
	return retryErr
}

func (s *KBService) processKBDeleteTask(task *model.KbLifecycleTask) error {
	return s.processKBDeleteTaskWithContext(context.Background(), task)
}

func (s *KBService) processKBDeleteTaskWithContext(ctx context.Context, task *model.KbLifecycleTask) error {
	owner, stopLease, claimed, err := s.claimLifecycleTask(task.ID)
	if err != nil {
		return err
	}
	if !claimed {
		return nil
	}
	defer stopLease()

	docs, err := s.repo.ListDocumentsByKB(task.KbID)
	if err != nil {
		_ = s.repo.FinishLifecycleTask(task.ID, owner, model.TaskStatusFailed, err.Error())
		return err
	}
	if len(docs) == 0 {
		// 级联删除已提交但租约失效或任务状态未落库时，只补写终态。
		deleted, err := s.repo.IsKBDeleted(task.KbID)
		if err != nil {
			_ = s.repo.FinishLifecycleTask(task.ID, owner, model.TaskStatusFailed, err.Error())
			return err
		}
		if deleted {
			return s.repo.FinishLifecycleTask(task.ID, owner, model.TaskStatusSuccess, "")
		}
		// The lifecycle task remains retryable until collection cleanup succeeds.
		body := map[string]any{"kb_id": strconv.FormatInt(task.KbID, 10), "delete_all_versions": true}
		if err := s.ai.SendMethod(ctx, http.MethodDelete, "/embedding/delete", body, 30*time.Second); err != nil {
			_ = s.repo.FinishLifecycleTask(task.ID, owner, model.TaskStatusFailed, err.Error())
			return err
		}
		if err := s.repo.DeleteKBCascade(task.KbID, nil); err != nil {
			_ = s.repo.FinishLifecycleTask(task.ID, owner, model.TaskStatusFailed, err.Error())
			return err
		}
		return s.repo.FinishLifecycleTask(task.ID, owner, model.TaskStatusSuccess, "")
	}

	for i := range docs {
		op, intentErr := s.repo.BeginDocumentDeleteWithCleanupIntent(ctx, docs[i].ID)
		if intentErr != nil {
			_ = s.repo.FinishLifecycleTask(task.ID, owner, model.TaskStatusFailed, intentErr.Error())
			return intentErr
		}
		if op.Status == model.AsyncOperationStatusFailed && op.Attempts >= op.MaxAttempts {
			requeued, requeueErr := s.operationRepo.RequeueExhaustedByType(
				ctx,
				op.ID,
				model.KBOperationDocumentDelete,
				time.Now(),
				3,
			)
			if requeueErr != nil {
				_ = s.repo.FinishLifecycleTask(task.ID, owner, model.TaskStatusFailed, requeueErr.Error())
				return requeueErr
			}
			if !requeued {
				requeueErr = common.ErrConflict("文档删除操作状态已变更")
				_ = s.repo.FinishLifecycleTask(task.ID, owner, model.TaskStatusFailed, requeueErr.Error())
				return requeueErr
			}
		}
	}

	waitingErr := errKBDeleteWaiting
	if err := s.repo.FinishLifecycleTask(task.ID, owner, model.TaskStatusFailed, waitingErr.Error()); err != nil {
		return err
	}
	return waitingErr
}

func (s *KBService) processKBBuildTask(task *model.KbLifecycleTask) error {
	return s.processKBBuildTaskWithContext(context.Background(), task)
}

func (s *KBService) processKBBuildTaskWithContext(ctx context.Context, task *model.KbLifecycleTask) error {
	owner, stopLease, claimed, err := s.claimLifecycleTask(task.ID)
	if err != nil || !claimed {
		return err
	}
	defer stopLease()
	active, err := s.repo.IsKBActive(task.KbID)
	if err != nil || !active {
		if err == nil {
			err = common.NewBizError(common.CodeConflict, "知识库正在删除")
		}
		_ = s.repo.FinishLifecycleTask(task.ID, owner, model.TaskStatusFailed, err.Error())
		return err
	}
	doc, err := s.repo.FindDocumentByID(task.DocumentID)
	if err != nil {
		_ = s.repo.FinishLifecycleTask(task.ID, owner, model.TaskStatusFailed, err.Error())
		return err
	}
	if _, err := s.repo.CreateBuildIntentForExistingDocument(ctx, doc.ID, task.KbID, doc.DesiredVersion); err != nil {
		_ = s.repo.FinishLifecycleTask(task.ID, owner, model.TaskStatusFailed, err.Error())
		return err
	}
	return s.repo.FinishLifecycleTask(task.ID, owner, model.TaskStatusSuccess, "")
}

// GetOwned 校验知识库归属，防止 IDOR 越权
func (s *KBService) GetOwned(id, userID int64) (*model.KbKnowledgeBase, error) {
	return s.repo.FindKBOwned(id, userID)
}

// ActiveDocumentVersions 返回当前用户知识库中允许 RAG 读取的文档版本。
func (s *KBService) ActiveDocumentVersions(ctx context.Context, kbID, userID int64) (map[string]int64, error) {
	if _, err := s.GetOwned(kbID, userID); err != nil {
		return nil, err
	}
	return s.repo.ListActiveDocumentVersions(ctx, kbID)
}

// PageDocuments 分页查询知识库下的文档，先验证调用者对该知识库的归属权
func (s *KBService) PageDocuments(kbID, userID int64, pageNum, pageSize int) (common.PageResult[model.KbDocument], error) {
	if _, err := s.GetOwned(kbID, userID); err != nil {
		return common.PageResult[model.KbDocument]{}, err
	}
	return s.repo.PageDocuments(kbID, pageNum, pageSize)
}

// UploadDocument 上传文档至 MinIO 并触发异步嵌入管道
// 对象路径格式：kb/{kbId}/{timestamp}.{ext}
func (s *KBService) UploadDocument(ctx context.Context, kbID, userID int64, fileName string, data []byte, contentType string) (*model.KbDocument, error) {
	kb, err := s.GetOwned(kbID, userID)
	if err != nil {
		return nil, err
	}
	if kb.Status != model.KBStatusActive {
		return nil, common.NewBizError(common.CodeConflict, "知识库正在删除")
	}

	ext := filepath.Ext(fileName)
	objectName := fmt.Sprintf("kb/%d/%d%s", kbID, time.Now().UnixNano(), ext)

	if err := s.store.Upload(ctx, objectName, bytes.NewReader(data), int64(len(data)), contentType); err != nil {
		return nil, err
	}

	// 类型列存文件扩展名（如 xlsx/pdf），比嗅探出的 MIME 更直观；
	// 嗅探出的真实 MIME（contentType）仅用于 MinIO 存储头。
	fileType := strings.TrimPrefix(strings.ToLower(ext), ".")

	doc := &model.KbDocument{
		KbID:     kbID,
		FileName: fileName,
		FilePath: objectName,
		FileSize: int64(len(data)),
		FileType: fileType,
		Status:   model.DocStatusPending,
	}
	if _, err := s.repo.CreateDocumentWithBuildIntentOwned(ctx, userID, doc); err != nil {
		cleanupCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 15*time.Second)
		cleanupErr := s.store.Delete(cleanupCtx, objectName)
		cancel()
		if cleanupErr != nil {
			zap.L().Warn("上传事务失败后清理 MinIO 对象失败，写入异步补偿任务", zap.String("path", objectName), zap.Error(cleanupErr))
			enqueueCtx, enqueueCancel := context.WithTimeout(context.WithoutCancel(ctx), 5*time.Second)
			if _, enqueueErr := s.repo.EnqueueObjectCleanupOperation(enqueueCtx, kbID, objectName); enqueueErr != nil {
				zap.L().Error("写入 MinIO 对象清理补偿任务失败", zap.String("path", objectName), zap.Error(enqueueErr))
			}
			enqueueCancel()
		}
		return nil, err
	}

	return doc, nil
}

// DeleteDocument 将文档标记为删除中并持久化清理意图。
func (s *KBService) DeleteDocument(ctx context.Context, docID, userID int64) error {
	doc, err := s.repo.FindDocumentByID(docID)
	if err != nil {
		return err
	}
	if _, err := s.GetOwned(doc.KbID, userID); err != nil {
		return err
	}
	op, err := s.repo.BeginDocumentDeleteWithCleanupIntent(ctx, docID)
	if err != nil {
		return err
	}
	if op.Status == model.AsyncOperationStatusFailed && op.Attempts >= op.MaxAttempts {
		requeued, err := s.operationRepo.RequeueExhaustedByType(
			ctx,
			op.ID,
			model.KBOperationDocumentDelete,
			time.Now(),
			3,
		)
		if err != nil {
			return err
		}
		if !requeued {
			return common.ErrConflict("文档删除操作状态已变更，请重试")
		}
	}
	return nil
}

// RebuildKB 对知识库下所有文档重新触发嵌入，切换嵌入模型后调用
func (s *KBService) RebuildKB(kbID, userID int64) error {
	kb, err := s.GetOwned(kbID, userID)
	if err != nil {
		return err
	}
	if kb.Status != model.KBStatusActive {
		return common.NewBizError(common.CodeConflict, "知识库正在删除")
	}
	_, err = s.repo.AdvanceDocumentVersionWithBuildIntent(context.Background(), kbID)
	return err
}

// RecoverInterruptedTasks 启动时调用：把上次进程退出时遗留的 RUNNING 任务与
// PROCESSING 文档统一置为 FAILED。嵌入是裸 goroutine 异步执行，进程重启即丢失，
// 不重置的话这些记录会永久卡在进行中状态；置 FAILED 后用户可通过"重建"入口自助重跑。
func (s *KBService) RecoverInterruptedTasks() error {
	taskRows, docRows, err := s.repo.RecoverInterruptedTasks()
	if err != nil {
		return err
	}
	if taskRows > 0 || docRows > 0 {
		zap.L().Warn("已重置上次中断的嵌入任务",
			zap.Int64("tasks", taskRows), zap.Int64("docs", docRows))
	}
	return nil
}

// ReconcileStuck 周期性对账：把停留在 PROCESSING 超过 maxAge 的文档与对应 RUNNING
// 任务收敛为 FAILED。区别于 RecoverInterruptedTasks（仅进程启动时跑一次）——本方法
// 覆盖进程未重启、但嵌入 goroutine 因超时/夭折/与 ChromaDB 写入失联而永久卡死的场景，
// 避免文档与向量库状态长期漂移。判定依据为 update_time（GORM autoUpdateTime 在置
// PROCESSING 时刷新），早于 now-maxAge 即视为卡死。由 cron JobHandler 调度，
// 收敛后用户可经「重建」入口自助重跑。返回收敛的文档数。
func (s *KBService) ReconcileStuck(maxAge time.Duration) (int64, error) {
	changed, err := s.repo.ReconcileStuck(maxAge)
	if err != nil {
		return changed, err
	}
	if changed > 0 {
		zap.L().Warn("对账自愈：已收敛卡死的嵌入任务",
			zap.Int64("docs", changed))
	}
	return changed, nil
}

func (s *KBService) buildEmbedding(doc *model.KbDocument) {
	_, _ = s.executeEmbeddingBuild(context.Background(), doc.ID, doc.DesiredVersion)
}

func (s *KBService) executeEmbeddingBuild(ctx context.Context, documentID, version int64) (taskID int64, err error) {
	return s.executeEmbeddingBuildWithCompletion(ctx, documentID, version, func(task *model.KbChunkTask) error {
		if err := s.repo.CreateEmbeddingTask(task); err != nil {
			return err
		}
		s.setDocumentEmbeddingStatus(documentID, version, model.DocStatusProcessing)
		return nil
	}, func(kbID, documentID, version, taskID int64, chunks []model.KbChunkMetadata, entities []model.KbEntity, relations []model.KbRelation) (bool, error) {
		return s.repo.CompleteEmbeddingBuild(kbID, documentID, version, taskID, chunks, entities, relations)
	}, true, nil, nil)
}

func (s *KBService) executeEmbeddingBuildOperation(ctx context.Context, op *model.AsyncOperation, owner string, payloadKBID int64, payload kbBuildOperationPayload) (taskID int64, err error) {
	dispatch := &embeddingBuildDispatch{OperationID: op.ID, ContentVersion: payload.TargetVersion, FencingToken: op.FenceToken}
	return s.executeEmbeddingBuildWithCompletion(ctx, op.AggregateID, payload.TargetVersion, func(task *model.KbChunkTask) error {
		return s.repo.StartEmbeddingBuildOperation(ctx, op.ID, owner, op.FenceToken, op.AggregateID, payloadKBID, payload.TargetVersion, payload.FilePath, payload.FileName, task)
	}, func(kbID, documentID, version, taskID int64, chunks []model.KbChunkMetadata, entities []model.KbEntity, relations []model.KbRelation) (bool, error) {
		return s.repo.CompleteEmbeddingBuildOperation(ctx, op.ID, owner, op.FenceToken, kbID, documentID, version, taskID, chunks, entities, relations)
	}, false, &payload, dispatch)
}

type embeddingBuildDispatch struct {
	OperationID    int64
	ContentVersion int64
	FencingToken   int64
}

type embeddingBuildStart func(task *model.KbChunkTask) error
type embeddingBuildCompletion func(kbID, documentID, version, taskID int64, chunks []model.KbChunkMetadata, entities []model.KbEntity, relations []model.KbRelation) (bool, error)

func (s *KBService) executeEmbeddingBuildWithCompletion(ctx context.Context, documentID, version int64, start embeddingBuildStart, complete embeddingBuildCompletion, updateFailure bool, snapshot *kbBuildOperationPayload, dispatch *embeddingBuildDispatch) (taskID int64, err error) {
	doc, err := s.repo.FindDocumentByID(documentID)
	if err != nil {
		return 0, err
	}
	if doc.DesiredVersion != version || !s.ensureCurrentDocumentVersion(doc.ID, version) {
		return 0, common.ErrConflict("document version is stale or deleting")
	}
	release, err := s.acquireEmbeddingSlot(ctx)
	if err != nil {
		return 0, err
	}
	defer release()
	task := &model.KbChunkTask{DocumentID: doc.ID, TaskStatus: model.TaskStatusRunning}
	defer func() {
		if recovered := recover(); recovered != nil {
			err = fmt.Errorf("embedding panic: %v", recovered)
		}
		if err != nil && updateFailure {
			s.setDocumentEmbeddingStatus(doc.ID, version, model.DocStatusFailed)
			if task.ID > 0 {
				s.setEmbeddingTaskStatus(task.ID, map[string]any{"task_status": model.TaskStatusFailed, "error_msg": err.Error()})
			}
		}
	}()
	if err := start(task); err != nil {
		return 0, fmt.Errorf("start embedding build: %w", err)
	}
	taskID = task.ID
	if active, activeErr := s.repo.IsKBActive(doc.KbID); activeErr != nil {
		return taskID, activeErr
	} else if !active {
		return taskID, common.ErrConflict("knowledge base deleting")
	}
	if !s.ensureCurrentDocumentVersion(doc.ID, version) {
		return taskID, common.ErrConflict("document version is stale or deleting")
	}
	bodyDocumentID := strconv.FormatInt(doc.ID, 10)
	bodyKBID := strconv.FormatInt(doc.KbID, 10)
	bodyFilePath := doc.FilePath
	bodyFileName := doc.FileName
	if snapshot != nil {
		bodyDocumentID = snapshot.DocumentID
		bodyKBID = snapshot.KBID
		bodyFilePath = snapshot.FilePath
		bodyFileName = snapshot.FileName
	}
	body := map[string]any{
		"document_id": bodyDocumentID,
		"kb_id":       bodyKBID,
		"file_path":   bodyFilePath,
		"file_name":   bodyFileName,
	}
	if dispatch != nil {
		body["operation_id"] = strconv.FormatInt(dispatch.OperationID, 10)
		body["content_version"] = dispatch.ContentVersion
		body["fencing_token"] = dispatch.FencingToken
	}
	raw, err := s.ai.PostForDataWithTimeout(ctx, "/embedding/build", body, 5*time.Minute)
	if err != nil {
		return taskID, fmt.Errorf("build embedding: %w", err)
	}
	var response embeddingBuildResponse
	if err := json.Unmarshal(raw, &response); err != nil {
		return taskID, fmt.Errorf("decode embedding response: %w", err)
	}
	if err := response.validate(doc.ID, version); err != nil {
		return taskID, err
	}
	chunks, entities, relations := enterpriseMetadataFromEmbedding(doc.KbID, doc.ID, response)
	completed, err := complete(doc.KbID, doc.ID, version, task.ID, chunks, entities, relations)
	if err != nil {
		return taskID, fmt.Errorf("complete embedding build: %w", err)
	}
	if !completed {
		return taskID, common.ErrConflict("document version is stale, deleting, or knowledge base inactive")
	}
	zap.L().Info("嵌入完成", zap.Int64("docId", doc.ID))
	return taskID, nil
}

// reconcileStuckMaxAge 是对账判定卡死的阈值；略大于 buildEmbedding 的 5 分钟超时，
// 给正常长耗时嵌入留出余量，避免误杀仍在进行的任务。
const reconcileStuckMaxAge = 10 * time.Minute

// EmbeddingReconcileHandler 适配 scheduler.JobHandler 的嵌入对账自愈任务
// （invoke_target: embeddingReconcileJob）。建议配置为每 10 分钟执行的 cron。
type EmbeddingReconcileHandler struct{}

func (h *EmbeddingReconcileHandler) Execute(params string) error {
	if KBSvc == nil {
		return fmt.Errorf("KBSvc 未初始化")
	}
	_, err := KBSvc.ReconcileStuck(reconcileStuckMaxAge)
	return err
}
