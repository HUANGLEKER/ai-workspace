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
	repo         repository.KBRepository
	ai           EmbeddingCaller
	store        ObjectStore
	embeddingSem chan struct{}
}

const maxEmbeddingConcurrency = 5
const lifecycleLeaseDuration = 10 * time.Minute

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
	StartOffset  int            `json:"start_offset"`
	EndOffset    int            `json:"end_offset"`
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

// NewKBService 构造知识库服务
func NewKBService(db *gorm.DB, ai EmbeddingCaller, store ObjectStore) *KBService {
	return &KBService{repo: repository.NewKBRepository(db), ai: ai, store: store, embeddingSem: make(chan struct{}, maxEmbeddingConcurrency)}
}

func (s *KBService) acquireEmbeddingSlot() func() {
	if s.embeddingSem == nil {
		return func() {}
	}
	s.embeddingSem <- struct{}{}
	return func() { <-s.embeddingSem }
}

func (s *KBService) setDocumentEmbeddingStatus(docID int64, status string) {
	if err := s.repo.UpdateDocumentStatus(docID, status); err != nil {
		zap.L().Error("更新文档嵌入状态失败", zap.Int64("docId", docID), zap.String("status", status), zap.Error(err))
	}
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
	// Save 全字段覆盖，回填创建时间防止 create_time 被写成零值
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
	return s.processKBDeleteTask(task)
}

func (s *KBService) RetryLifecycleTasks() error {
	tasks, err := s.repo.ListRetryableLifecycleTasks()
	if err != nil {
		return err
	}
	var retryErr error
	for i := range tasks {
		var taskErr error
		switch tasks[i].TaskType {
		case model.KBTaskTypeDelete:
			taskErr = s.processKBDeleteTask(&tasks[i])
		case model.KBTaskTypeBuild:
			taskErr = s.processKBBuildTask(&tasks[i])
		}
		retryErr = errors.Join(retryErr, taskErr)
	}
	return retryErr
}

func (s *KBService) processKBDeleteTask(task *model.KbLifecycleTask) error {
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
	documentIDs := make([]int64, 0, len(docs))
	for _, doc := range docs {
		if err := s.store.Delete(context.Background(), doc.FilePath); err != nil {
			_ = s.repo.FinishLifecycleTask(task.ID, owner, model.TaskStatusFailed, err.Error())
			return fmt.Errorf("delete KB object %s: %w", doc.FilePath, err)
		}
		body := map[string]any{
			"document_id": strconv.FormatInt(doc.ID, 10),
			"kb_id":       strconv.FormatInt(task.KbID, 10),
		}
		if err := s.ai.SendMethod(context.Background(), http.MethodDelete, "/embedding/delete", body, 30*time.Second); err != nil {
			_ = s.repo.FinishLifecycleTask(task.ID, owner, model.TaskStatusFailed, err.Error())
			return fmt.Errorf("delete KB index for document %d: %w", doc.ID, err)
		}
		documentIDs = append(documentIDs, doc.ID)
	}
	if err := s.repo.DeleteKBCascade(task.KbID, documentIDs); err != nil {
		_ = s.repo.FinishLifecycleTask(task.ID, owner, model.TaskStatusFailed, err.Error())
		return err
	}
	return s.repo.FinishLifecycleTask(task.ID, owner, model.TaskStatusSuccess, "")
}

func (s *KBService) processKBBuildTask(task *model.KbLifecycleTask) error {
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
	s.buildEmbedding(doc)
	doc, err = s.repo.FindDocumentByID(task.DocumentID)
	if err != nil || doc.Status != model.DocStatusDone {
		if err == nil {
			err = fmt.Errorf("embedding build failed for document %d", task.DocumentID)
		}
		_ = s.repo.FinishLifecycleTask(task.ID, owner, model.TaskStatusFailed, err.Error())
		return err
	}
	return s.repo.FinishLifecycleTask(task.ID, owner, model.TaskStatusSuccess, "")
}

// GetOwned 校验知识库归属，防止 IDOR 越权
func (s *KBService) GetOwned(id, userID int64) (*model.KbKnowledgeBase, error) {
	return s.repo.FindKBOwned(id, userID)
}

// PageDocuments 分页查询知识库下的文档，先验证调用者对该知识库的归属权
func (s *KBService) PageDocuments(kbID, userID int64, pageNum, pageSize int) (common.PageResult[model.KbDocument], error) {
	if _, err := s.GetOwned(kbID, userID); err != nil {
		return common.PageResult[model.KbDocument]{}, err
	}
	return s.repo.PageDocuments(kbID, pageNum, pageSize)
}

// UploadDocument 上传文档至 MinIO 并触发异步嵌入管道
// 对象路径格式：kb/{kbId}/{timestamp}.{ext}，与 Spring Boot 侧保持一致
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
	if err := s.repo.CreateDocument(doc); err != nil {
		return nil, err
	}

	// 异步触发嵌入，不阻塞上传响应
	task := &model.KbLifecycleTask{KbID: kbID, DocumentID: doc.ID, TaskType: model.KBTaskTypeBuild, IdempotencyKey: fmt.Sprintf("kb-build-%d-%d", doc.ID, time.Now().UnixNano()), Status: model.TaskStatusPending}
	if err := s.repo.CreateLifecycleTask(task); err != nil {
		return nil, err
	}
	go func() { _ = s.processKBBuildTask(task) }()
	return doc, nil
}

// DeleteDocument 删除文档：校验归属 → MinIO 清理 → ChromaDB 向量删除 → DB 软删除
func (s *KBService) DeleteDocument(ctx context.Context, docID, userID int64) error {
	doc, err := s.repo.FindDocumentByID(docID)
	if err != nil {
		return err
	}
	if _, err := s.GetOwned(doc.KbID, userID); err != nil {
		return err
	}

	if err := s.store.Delete(ctx, doc.FilePath); err != nil {
		zap.L().Warn("删除 MinIO 对象失败", zap.String("path", doc.FilePath), zap.Error(err))
	}

	// FastAPI 侧 Pydantic 模型要求 ID 为字符串，且 /embedding/delete 注册为 DELETE 路由
	body := map[string]any{
		"document_id": strconv.FormatInt(docID, 10),
		"kb_id":       strconv.FormatInt(doc.KbID, 10),
	}
	if err := s.ai.SendMethod(ctx, http.MethodDelete, "/embedding/delete", body, 30*time.Second); err != nil {
		zap.L().Warn("删除向量数据失败", zap.Int64("docId", docID), zap.Error(err))
	}

	return s.repo.DeleteDocument(docID)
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
	docs, err := s.repo.ListDocumentsByKB(kbID)
	if err != nil {
		return err
	}
	if len(docs) == 0 {
		return nil
	}
	tasks := make([]model.KbLifecycleTask, 0, len(docs))
	for _, doc := range docs {
		task := model.KbLifecycleTask{KbID: kbID, DocumentID: doc.ID, TaskType: model.KBTaskTypeBuild, IdempotencyKey: fmt.Sprintf("kb-rebuild-%d-%d", doc.ID, time.Now().UnixNano()), Status: model.TaskStatusPending}
		if err := s.repo.CreateLifecycleTask(&task); err != nil {
			return err
		}
		tasks = append(tasks, task)
	}
	workerCount := maxEmbeddingConcurrency
	if len(tasks) < workerCount {
		workerCount = len(tasks)
	}
	jobs := make(chan model.KbLifecycleTask)
	for i := 0; i < workerCount; i++ {
		go func() {
			for task := range jobs {
				_ = s.processKBBuildTask(&task)
			}
		}()
	}
	go func() {
		defer close(jobs)
		for _, task := range tasks {
			jobs <- task
		}
	}()
	return nil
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

// buildEmbedding 执行单文档嵌入流程：写任务审计记录 → 置 PROCESSING → POST FastAPI → 更新状态
// 对应 Spring Boot EmbeddingServiceImpl.buildAsync()，此处以 goroutine 调用实现等价的异步行为
func (s *KBService) buildEmbedding(doc *model.KbDocument) {
	release := s.acquireEmbeddingSlot()
	defer release()

	task := &model.KbChunkTask{
		DocumentID: doc.ID,
		TaskStatus: model.TaskStatusRunning,
	}

	// goroutine 内 panic 会击穿 Gin 的 Recovery 直接杀死进程，且任务会卡死在 RUNNING；
	// 此处兜底落 FAILED，与嵌入失败走同一条状态收敛路径
	defer func() {
		if r := recover(); r != nil {
			zap.L().Error("嵌入 goroutine panic", zap.Int64("docId", doc.ID), zap.Any("panic", r))
			s.setDocumentEmbeddingStatus(doc.ID, model.DocStatusFailed)
			s.setEmbeddingTaskStatus(task.ID, map[string]any{"task_status": model.TaskStatusFailed, "error_msg": fmt.Sprintf("内部错误: %v", r)})
		}
	}()

	if err := s.repo.CreateEmbeddingTask(task); err != nil {
		zap.L().Error("创建嵌入任务记录失败", zap.Int64("docId", doc.ID), zap.Error(err))
		s.setDocumentEmbeddingStatus(doc.ID, model.DocStatusFailed)
		return
	}

	s.setDocumentEmbeddingStatus(doc.ID, model.DocStatusProcessing)
	if active, err := s.repo.IsKBActive(doc.KbID); err != nil || !active {
		s.setDocumentEmbeddingStatus(doc.ID, model.DocStatusFailed)
		s.setEmbeddingTaskStatus(task.ID, map[string]any{"task_status": model.TaskStatusFailed, "error_msg": "knowledge base deleting"})
		return
	}

	// FastAPI 侧 Pydantic 模型要求 ID 为字符串
	body := map[string]any{
		"document_id": strconv.FormatInt(doc.ID, 10),
		"kb_id":       strconv.FormatInt(doc.KbID, 10),
		"file_path":   doc.FilePath,
		"file_name":   doc.FileName,
	}

	// 嵌入操作可能耗时较长；FastAPI 返回 chunk/entity/relation 元数据后由 Go 落 MySQL。
	raw, err := s.ai.PostForDataWithTimeout(context.Background(), "/embedding/build", body, 5*time.Minute)
	if err != nil {
		zap.L().Error("嵌入失败", zap.Int64("docId", doc.ID), zap.Error(err))
		s.setDocumentEmbeddingStatus(doc.ID, model.DocStatusFailed)
		s.setEmbeddingTaskStatus(task.ID, map[string]any{"task_status": model.TaskStatusFailed, "error_msg": err.Error()})
		return
	}
	if active, checkErr := s.repo.IsKBActive(doc.KbID); checkErr != nil || !active {
		_ = s.ai.SendMethod(context.Background(), http.MethodDelete, "/embedding/delete", map[string]any{"document_id": strconv.FormatInt(doc.ID, 10), "kb_id": strconv.FormatInt(doc.KbID, 10)}, 30*time.Second)
		s.setDocumentEmbeddingStatus(doc.ID, model.DocStatusFailed)
		s.setEmbeddingTaskStatus(task.ID, map[string]any{"task_status": model.TaskStatusFailed, "error_msg": "knowledge base deleting"})
		return
	}
	var response embeddingBuildResponse
	if len(raw) > 0 {
		if err := json.Unmarshal(raw, &response); err != nil {
			zap.L().Error("解析嵌入响应失败", zap.Int64("docId", doc.ID), zap.Error(err))
			s.setDocumentEmbeddingStatus(doc.ID, model.DocStatusFailed)
			s.setEmbeddingTaskStatus(task.ID, map[string]any{"task_status": model.TaskStatusFailed, "error_msg": err.Error()})
			return
		}
		chunks, entities, relations := enterpriseMetadataFromEmbedding(doc.KbID, doc.ID, response)
		if err := s.repo.ReplaceEnterpriseRAGMetadata(doc.KbID, doc.ID, chunks, entities, relations); err != nil {
			_ = s.ai.SendMethod(context.Background(), http.MethodDelete, "/embedding/delete", map[string]any{"document_id": strconv.FormatInt(doc.ID, 10), "kb_id": strconv.FormatInt(doc.KbID, 10)}, 30*time.Second)
			zap.L().Error("保存 RAG 元数据失败", zap.Int64("docId", doc.ID), zap.Error(err))
			s.setDocumentEmbeddingStatus(doc.ID, model.DocStatusFailed)
			s.setEmbeddingTaskStatus(task.ID, map[string]any{"task_status": model.TaskStatusFailed, "error_msg": err.Error()})
			return
		}
	}

	s.setDocumentEmbeddingStatus(doc.ID, model.DocStatusDone)
	s.setEmbeddingTaskStatus(task.ID, map[string]any{"task_status": model.TaskStatusSuccess})
	zap.L().Info("嵌入完成", zap.Int64("docId", doc.ID))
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
