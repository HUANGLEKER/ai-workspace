package service

import (
	"context"
	"encoding/json"
	"net/http"
	"strings"
	"time"

	"gorm.io/gorm"

	"github.com/aiworkspace/backend/internal/common"
	"github.com/aiworkspace/backend/internal/model"
	"github.com/aiworkspace/backend/internal/repository"
)

var MemorySvc *MemoryService

type MemoryMessage struct {
	Role    string `json:"role"`
	Content string `json:"content"`
}

type ExtractMemoryInput struct {
	UserID     int64           `json:"user_id"`
	ScopeType  string          `json:"scope_type"`
	ScopeID    int64           `json:"scope_id"`
	SourceType string          `json:"source_type"`
	SourceID   int64           `json:"source_id"`
	Messages   []MemoryMessage `json:"messages"`
	Model      string          `json:"model,omitempty"`
	LlmConfig  map[string]any  `json:"llm_config,omitempty"`
}

type MemorySearchInput struct {
	IncludeGlobal bool   `json:"include_global,omitempty"`
	UserID        int64  `json:"user_id"`
	Query         string `json:"query"`
	ScopeType     string `json:"scope_type,omitempty"`
	ScopeID       int64  `json:"scope_id,omitempty"`
	TopK          int    `json:"top_k"`
	Status        int8   `json:"status"`
	MemoryType    string `json:"memory_type,omitempty"`
}

type MemoryReference struct {
	MemoryID   int64   `json:"memory_id"`
	MemoryType string  `json:"memory_type"`
	ScopeType  string  `json:"scope_type"`
	ScopeID    int64   `json:"scope_id"`
	Title      string  `json:"title"`
	Content    string  `json:"content"`
	Score      float64 `json:"score"`
}

type extractedMemory struct {
	Type       string  `json:"type"`
	Title      string  `json:"title"`
	Content    string  `json:"content"`
	Confidence float64 `json:"confidence"`
}

type extractResponse struct {
	Memories []extractedMemory `json:"memories"`
}

type searchResponse struct {
	Memories []MemoryReference `json:"memories"`
}

type MemoryService struct {
	repo repository.MemoryRepository
	ai   MemoryCaller
}

func NewMemoryService(db *gorm.DB, ai MemoryCaller) *MemoryService {
	return &MemoryService{repo: repository.NewMemoryRepository(db), ai: ai}
}

func (s *MemoryService) Page(userID int64, query repository.MemoryQuery) (*common.PageResult[model.MemoryItem], error) {
	return s.repo.Page(userID, query)
}

func (s *MemoryService) GetOwned(id, userID int64) (*model.MemoryItem, error) {
	return s.repo.FindOwned(id, userID)
}

func (s *MemoryService) Create(ctx context.Context, item *model.MemoryItem, userID int64) error {
	if strings.TrimSpace(item.Content) == "" {
		return common.NewBizError(common.CodeBadRequest, "记忆内容不能为空")
	}
	item.ID = 0
	item.UserID = userID
	item.MemoryType = defaultString(item.MemoryType, "preference")
	item.ScopeType = defaultString(item.ScopeType, "global")
	if item.Confidence <= 0 {
		item.Confidence = 1
	}
	if item.Status == 0 {
		item.Status = model.MemoryStatusEnabled
	}
	item.Revision = 1
	task := &model.MemoryEmbeddingTask{TaskStatus: model.MemoryTaskRunning}
	if err := s.repo.CreateWithTask(item, task); err != nil {
		return err
	}
	return s.buildEmbeddingWithTask(ctx, item, task)
}

func (s *MemoryService) Update(ctx context.Context, item *model.MemoryItem, userID int64) error {
	if strings.TrimSpace(item.Content) == "" {
		return common.NewBizError(common.CodeBadRequest, "记忆内容不能为空")
	}
	updated, task, err := s.repo.UpdateOwnedWithTask(item, userID)
	if err != nil {
		return err
	}
	*item = *updated
	if updated.Status == model.MemoryStatusEnabled {
		return s.buildEmbeddingWithTask(ctx, updated, task)
	}
	return s.deleteEmbeddingWithTask(ctx, updated.ID, updated.UserID, updated.Revision, task)
}

func (s *MemoryService) Delete(ctx context.Context, id, userID int64) error {
	revision, task, err := s.repo.DeleteOwnedWithTask(id, userID)
	if err != nil {
		return err
	}
	return s.deleteEmbeddingWithTask(ctx, id, userID, revision, task)
}

func (s *MemoryService) Enable(ctx context.Context, id, userID int64) error {
	item, task, err := s.repo.SetStatusOwnedWithTask(id, userID, model.MemoryStatusEnabled)
	if err != nil {
		return err
	}
	return s.buildEmbeddingWithTask(ctx, item, task)
}
func (s *MemoryService) Disable(ctx context.Context, id, userID int64) error {
	item, task, err := s.repo.SetStatusOwnedWithTask(id, userID, model.MemoryStatusDisabled)
	if err != nil {
		return err
	}
	return s.deleteEmbeddingWithTask(ctx, id, userID, item.Revision, task)
}

func (s *MemoryService) Extract(ctx context.Context, input ExtractMemoryInput) ([]model.MemoryItem, error) {
	raw, err := s.ai.PostForData(ctx, "/memory/extract", input)
	if err != nil {
		return nil, err
	}
	var result extractResponse
	if err = json.Unmarshal(raw, &result); err != nil {
		return nil, err
	}
	items := make([]model.MemoryItem, 0, len(result.Memories))
	for _, m := range result.Memories {
		item := model.MemoryItem{
			UserID: input.UserID, MemoryType: defaultString(m.Type, "preference"),
			ScopeType: input.ScopeType, ScopeID: input.ScopeID, Title: m.Title,
			Content: m.Content, SourceType: input.SourceType, SourceID: input.SourceID,
			Confidence: m.Confidence, Status: model.MemoryStatusEnabled,
		}
		if err = s.Create(ctx, &item, input.UserID); err != nil {
			return nil, err
		}
		items = append(items, item)
	}
	return items, nil
}

func (s *MemoryService) Search(ctx context.Context, input MemorySearchInput) ([]MemoryReference, error) {
	if input.TopK <= 0 {
		input.TopK = 5
	}
	if input.Status == 0 {
		input.Status = model.MemoryStatusEnabled
	}
	raw, err := s.ai.PostForData(ctx, "/memory/search", input)
	if err != nil {
		return nil, err
	}
	var result searchResponse
	if err = json.Unmarshal(raw, &result); err != nil {
		return nil, err
	}
	ids := make([]int64, 0, len(result.Memories))
	for _, ref := range result.Memories {
		ids = append(ids, ref.MemoryID)
	}
	items, err := s.repo.ListCandidatesOwned(input.UserID, ids)
	if err != nil {
		return nil, err
	}
	allowed := make(map[int64]model.MemoryItem)
	for _, item := range items {
		if item.Status != input.Status {
			continue
		}
		if input.MemoryType != "" && item.MemoryType != input.MemoryType {
			continue
		}
		global := input.IncludeGlobal && item.ScopeType == "global"
		if !global && ((input.ScopeType != "" && item.ScopeType != input.ScopeType) || (input.ScopeID != 0 && item.ScopeID != input.ScopeID)) {
			continue
		}
		allowed[item.ID] = item
	}
	refs := make([]MemoryReference, 0, len(allowed))
	for _, ref := range result.Memories {
		if item, ok := allowed[ref.MemoryID]; ok {
			refs = append(refs, MemoryReference{MemoryID: item.ID, MemoryType: item.MemoryType, ScopeType: item.ScopeType, ScopeID: item.ScopeID, Title: item.Title, Content: item.Content, Score: ref.Score})
			delete(allowed, ref.MemoryID)
		}
	}
	return refs, nil
}

func (s *MemoryService) LatestEmbeddingTask(memoryID int64) (*model.MemoryEmbeddingTask, error) {
	return s.repo.LatestEmbeddingTask(memoryID)
}

func (s *MemoryService) buildEmbedding(ctx context.Context, item *model.MemoryItem) error {
	task := &model.MemoryEmbeddingTask{MemoryID: item.ID, Revision: item.Revision, TaskStatus: model.MemoryTaskRunning}
	if err := s.repo.CreateEmbeddingTask(task); err != nil {
		return err
	}
	return s.buildEmbeddingWithTask(ctx, item, task)
}

func (s *MemoryService) buildEmbeddingWithTask(ctx context.Context, item *model.MemoryItem, task *model.MemoryEmbeddingTask) error {
	revision := item.Revision
	if revision <= 0 {
		revision = 1
	}
	body := map[string]any{
		"memory_id": item.ID, "user_id": item.UserID, "memory_type": item.MemoryType,
		"scope_type": item.ScopeType, "scope_id": item.ScopeID, "title": item.Title,
		"content": item.Content, "status": item.Status, "revision": revision,
	}
	err := s.ai.Send(ctx, "/memory/build", body, time.Minute)
	if err != nil {
		task.TaskStatus = model.MemoryTaskFailed
		task.ErrorMsg = err.Error()
		_ = s.repo.UpdateEmbeddingTask(task)
		return err
	}
	task.TaskStatus = model.MemoryTaskSuccess
	return s.repo.UpdateEmbeddingTask(task)
}

func (s *MemoryService) deleteEmbedding(ctx context.Context, memoryID, userID, revision int64) error {
	task := &model.MemoryEmbeddingTask{MemoryID: memoryID, Revision: revision, TaskStatus: model.MemoryTaskRunning}
	if err := s.repo.CreateEmbeddingTask(task); err != nil {
		return err
	}
	return s.deleteEmbeddingWithTask(ctx, memoryID, userID, revision, task)
}

func (s *MemoryService) deleteEmbeddingWithTask(ctx context.Context, memoryID, userID, revision int64, task *model.MemoryEmbeddingTask) error {
	payload := map[string]any{"memory_id": memoryID}
	if userID > 0 {
		payload["user_id"] = userID
	}
	if revision > 0 {
		payload["revision"] = revision
	}
	err := s.ai.SendMethod(ctx, http.MethodDelete, "/memory/delete", payload, 30*time.Second)
	task.TaskStatus = model.MemoryTaskSuccess
	if err != nil {
		task.TaskStatus = model.MemoryTaskFailed
		task.ErrorMsg = "delete: " + err.Error()
	}
	saveErr := s.repo.UpdateEmbeddingTask(task)
	if err != nil {
		return err
	}
	return saveErr
}

func defaultString(value, fallback string) string {
	if strings.TrimSpace(value) == "" {
		return fallback
	}
	return value
}
