package service

import (
	"context"
	"encoding/json"
	"errors"
	"strconv"
	"testing"
	"time"

	"github.com/aiworkspace/backend/internal/common"
	"github.com/aiworkspace/backend/internal/model"
	"gorm.io/gorm"
)

func newKBSvc(t *testing.T) (*KBService, *fakeAI, *fakeStore) {
	ai := &fakeAI{}
	store := &fakeStore{}
	return NewKBService(newTestDB(t), ai, store), ai, store
}

func kbDB(s *KBService) *gorm.DB {
	return s.repo.(interface{ DB() *gorm.DB }).DB()
}

func mustCreateKB(t *testing.T, s *KBService, userID int64) *model.KbKnowledgeBase {
	t.Helper()
	kb := &model.KbKnowledgeBase{KbName: "测试库"}
	if err := s.Create(kb, userID); err != nil {
		t.Fatalf("创建知识库失败: %v", err)
	}
	return kb
}

func mustCreateDoc(t *testing.T, s *KBService, kbID int64, status string) *model.KbDocument {
	t.Helper()
	doc := &model.KbDocument{KbID: kbID, FileName: "a.txt", FilePath: "kb/x", Status: status}
	if err := kbDB(s).Create(doc).Error; err != nil {
		t.Fatalf("创建文档失败: %v", err)
	}
	return doc
}

// 知识库归属校验（IDOR 防线）：他人 403、不存在 404，Update 不得篡改归属
func TestKBOwnership(t *testing.T) {
	s, _, _ := newKBSvc(t)
	kb := mustCreateKB(t, s, userA)

	_, err := s.GetOwned(kb.ID, userB)
	assertBizCode(t, err, common.CodeForbidden)
	_, err = s.GetOwned(99999, userA)
	assertBizCode(t, err, common.CodeNotFound)

	// Update 即使请求体伪造归属，也必须回填为原 owner
	kb.CreateBy = userB
	if err := s.Update(kb, userA); err != nil {
		t.Fatalf("本人更新应成功: %v", err)
	}
	got, _ := s.GetOwned(kb.ID, userA)
	if got.CreateBy != userA {
		t.Fatalf("归属被篡改为 %d", got.CreateBy)
	}
}

func TestKBServiceDeleteLifecycleCreatesDocumentIntentsBeforeCascade(t *testing.T) {
	s, ai, store := newKBSvc(t)
	kb := mustCreateKB(t, s, userA)
	doc := mustCreateDoc(t, s, kb.ID, model.DocStatusDone)
	doc.FilePath = "kb/object.pdf"
	if err := kbDB(s).Save(doc).Error; err != nil {
		t.Fatalf("save document: %v", err)
	}

	if err := s.Delete(kb.ID, userA); err != nil {
		t.Fatalf("delete intent must be accepted: %v", err)
	}
	if ai.callCount() != 0 {
		t.Fatalf("KB lifecycle dispatched FastAPI: %v", ai.calls)
	}
	if len(store.deleted) != 0 {
		t.Fatalf("KB lifecycle deleted objects directly: %v", store.deleted)
	}

	var gotDoc model.KbDocument
	if err := kbDB(s).First(&gotDoc, doc.ID).Error; err != nil {
		t.Fatalf("document anchor missing: %v", err)
	}
	if gotDoc.Status != model.DocStatusDeleting {
		t.Fatalf("document status=%s, want DELETING", gotDoc.Status)
	}
	var operation model.AsyncOperation
	if err := kbDB(s).Where("idempotency_key = ?", "kb-document-delete:"+strconv.FormatInt(doc.ID, 10)).First(&operation).Error; err != nil {
		t.Fatalf("document delete operation missing: %v", err)
	}
	if operation.Status != model.AsyncOperationStatusPending {
		t.Fatalf("operation status=%s", operation.Status)
	}
	var lifecycle model.KbLifecycleTask
	if err := kbDB(s).Where("kb_id = ? AND task_type = ?", kb.ID, model.KBTaskTypeDelete).First(&lifecycle).Error; err != nil {
		t.Fatalf("delete lifecycle task missing: %v", err)
	}
	if lifecycle.Status != model.TaskStatusFailed {
		t.Fatalf("lifecycle status=%s, want FAILED", lifecycle.Status)
	}
}

func TestKBServiceDeleteLifecycleFinishesAfterDocumentOperationsRemoveAllDocuments(t *testing.T) {
	s, ai, store := newKBSvc(t)
	kb := mustCreateKB(t, s, userA)
	doc := mustCreateDoc(t, s, kb.ID, model.DocStatusDone)
	doc.FilePath = "kb/object.pdf"
	if err := kbDB(s).Save(doc).Error; err != nil {
		t.Fatal(err)
	}
	if err := s.Delete(kb.ID, userA); err != nil {
		t.Fatalf("first lifecycle pass must accept asynchronous deletion: %v", err)
	}
	consumer := NewKBAsyncOperationConsumer(kbDB(s), s)
	ctx, cancel := context.WithCancel(context.Background())
	consumer.Start(ctx)
	defer func() {
		cancel()
		consumer.Stop()
	}()
	deadline := time.Now().Add(3 * time.Second)
	for {
		var count int64
		if err := kbDB(s).Model(&model.KbKnowledgeBase{}).Where("id = ?", kb.ID).Count(&count).Error; err != nil {
			t.Fatal(err)
		}
		if count == 0 {
			break
		}
		if time.Now().After(deadline) {
			t.Fatal("background consumers did not finish KB deletion")
		}
		time.Sleep(20 * time.Millisecond)
	}
	if ai.callCount() != 2 || ai.calls[0] != "/embedding/delete" {
		t.Fatalf("index calls=%v", ai.calls)
	}
	if len(store.deleted) != 1 || store.deleted[0] != doc.FilePath {
		t.Fatalf("deleted objects=%v", store.deleted)
	}
	for _, value := range []any{&model.KbKnowledgeBase{}, &model.KbDocument{}} {
		var count int64
		if err := kbDB(s).Model(value).Count(&count).Error; err != nil {
			t.Fatal(err)
		}
		if count != 0 {
			t.Fatalf("%T still has %d live rows", value, count)
		}
	}
	var lifecycle model.KbLifecycleTask
	if err := kbDB(s).Where("kb_id = ? AND task_type = ?", kb.ID, model.KBTaskTypeDelete).First(&lifecycle).Error; err != nil {
		t.Fatalf("delete lifecycle task missing: %v", err)
	}
	if lifecycle.Status != model.TaskStatusSuccess {
		t.Fatalf("lifecycle status=%s", lifecycle.Status)
	}
}

func TestKBServiceDeleteLifecycleRequeuesExhaustedDocumentDelete(t *testing.T) {
	s, _, _ := newKBSvc(t)
	kb := mustCreateKB(t, s, userA)
	doc := mustCreateDoc(t, s, kb.ID, model.DocStatusDone)
	if err := s.Delete(kb.ID, userA); err != nil {
		t.Fatalf("first lifecycle pass must accept asynchronous deletion: %v", err)
	}
	if err := kbDB(s).Model(&model.AsyncOperation{}).
		Where("aggregate_id = ? AND operation_type = ?", doc.ID, model.KBOperationDocumentDelete).
		Updates(map[string]any{
			"status":       model.AsyncOperationStatusFailed,
			"attempts":     3,
			"max_attempts": 3,
			"last_error":   "exhausted",
		}).Error; err != nil {
		t.Fatal(err)
	}

	if err := s.RetryLifecycleTasks(); err == nil {
		t.Fatal("lifecycle must continue waiting after requeue")
	}
	var operation model.AsyncOperation
	if err := kbDB(s).Where("aggregate_id = ? AND operation_type = ?", doc.ID, model.KBOperationDocumentDelete).First(&operation).Error; err != nil {
		t.Fatal(err)
	}
	if operation.Status != model.AsyncOperationStatusPending || operation.MaxAttempts != 6 || operation.LastError != "" {
		t.Fatalf("requeued operation=%+v", operation)
	}
}

func TestKBServiceDeleteDocumentRequeuesExhaustedOperation(t *testing.T) {
	s, _, _ := newKBSvc(t)
	kb := mustCreateKB(t, s, userA)
	doc := mustCreateDoc(t, s, kb.ID, model.DocStatusDone)
	if err := s.DeleteDocument(context.Background(), doc.ID, userA); err != nil {
		t.Fatalf("submit document delete: %v", err)
	}
	if err := kbDB(s).Model(&model.AsyncOperation{}).
		Where("aggregate_id = ? AND operation_type = ?", doc.ID, model.KBOperationDocumentDelete).
		Updates(map[string]any{
			"status":       model.AsyncOperationStatusFailed,
			"attempts":     3,
			"max_attempts": 3,
			"last_error":   "exhausted",
		}).Error; err != nil {
		t.Fatal(err)
	}

	if err := s.DeleteDocument(context.Background(), doc.ID, userA); err != nil {
		t.Fatalf("repeat document delete must recover exhausted operation: %v", err)
	}
	var operation model.AsyncOperation
	if err := kbDB(s).Where("aggregate_id = ? AND operation_type = ?", doc.ID, model.KBOperationDocumentDelete).First(&operation).Error; err != nil {
		t.Fatal(err)
	}
	if operation.Status != model.AsyncOperationStatusPending || operation.MaxAttempts != 6 || operation.LastError != "" {
		t.Fatalf("requeued operation=%+v", operation)
	}
}

func TestKBServiceLegacyBuildTaskCreatesOperationWithoutDispatchingFastAPI(t *testing.T) {
	s, ai, _ := newKBSvc(t)
	kb := mustCreateKB(t, s, userA)
	doc := mustCreateDoc(t, s, kb.ID, model.DocStatusFailed)
	if err := kbDB(s).Model(doc).Update("desired_version", 2).Error; err != nil {
		t.Fatal(err)
	}
	task := &model.KbLifecycleTask{
		KbID: kb.ID, DocumentID: doc.ID, TaskType: model.KBTaskTypeBuild,
		IdempotencyKey: "legacy-build-task", Status: model.TaskStatusPending,
	}
	if err := kbDB(s).Create(task).Error; err != nil {
		t.Fatal(err)
	}
	if err := s.processKBBuildTask(task); err != nil {
		t.Fatal(err)
	}
	if ai.callCount() != 0 {
		t.Fatalf("legacy build dispatched FastAPI: %v", ai.calls)
	}
	var lifecycle model.KbLifecycleTask
	if err := kbDB(s).First(&lifecycle, task.ID).Error; err != nil || lifecycle.Status != model.TaskStatusSuccess {
		t.Fatalf("lifecycle=%+v err=%v", lifecycle, err)
	}
	var operation model.AsyncOperation
	if err := kbDB(s).Where("idempotency_key = ?", "kb-document-build:"+strconv.FormatInt(doc.ID, 10)+":v2").First(&operation).Error; err != nil {
		t.Fatalf("find build operation: %v", err)
	}
}

func TestKBServiceActiveDocumentVersionsRequiresOwnership(t *testing.T) {
	s, _, _ := newKBSvc(t)
	kb := mustCreateKB(t, s, userA)

	_, err := s.ActiveDocumentVersions(context.Background(), kb.ID, userB)
	assertBizCode(t, err, common.CodeForbidden)
}

func TestKBServiceActiveDocumentVersionsReturnsRepositoryMap(t *testing.T) {
	s, _, _ := newKBSvc(t)
	kb := mustCreateKB(t, s, userA)
	for _, doc := range []model.KbDocument{
		{KbID: kb.ID, FileName: "done", Status: model.DocStatusDone, ActiveVersion: 1},
		{KbID: kb.ID, FileName: "processing", Status: model.DocStatusProcessing, ActiveVersion: 2},
		{KbID: kb.ID, FileName: "failed", Status: model.DocStatusFailed, ActiveVersion: 3},
		{KbID: kb.ID, FileName: "deleting", Status: model.DocStatusDeleting, ActiveVersion: 4},
		{KbID: kb.ID, FileName: "zero", Status: model.DocStatusDone, ActiveVersion: 0},
	} {
		if err := kbDB(s).Create(&doc).Error; err != nil {
			t.Fatal(err)
		}
	}

	versions, err := s.ActiveDocumentVersions(context.Background(), kb.ID, userA)
	if err != nil {
		t.Fatal(err)
	}
	if len(versions) != 3 {
		t.Fatalf("active versions=%v", versions)
	}
	for documentID, version := range versions {
		if documentID == "" || version < 1 || version > 3 {
			t.Fatalf("unexpected active version %s=%d", documentID, version)
		}
	}
}

func successfulBuild(doc *model.KbDocument) json.RawMessage {
	id := strconv.FormatInt(doc.ID, 10)
	chunkID := id + ":" + strconv.FormatInt(doc.DesiredVersion, 10) + ":0"
	return json.RawMessage(`{"document_id":"` + id + `","chunk_count":1,"status":"success","chunks":[{"document_id":"` + id + `","chunk_id":"` + chunkID + `","chunk_index":0}]}`)
}

// 嵌入成功路径：task RUNNING→SUCCESS，doc →DONE，调用了 /embedding/build
func TestBuildEmbeddingSuccess(t *testing.T) {
	s, ai, _ := newKBSvc(t)
	kb := mustCreateKB(t, s, userA)
	doc := mustCreateDoc(t, s, kb.ID, model.DocStatusPending)
	ai.postData = successfulBuild(doc)

	s.buildEmbedding(doc)

	if len(ai.calls) != 1 || ai.calls[0] != "/embedding/build" {
		t.Fatalf("FastAPI 调用错误: %v", ai.calls)
	}
	var gotDoc model.KbDocument
	kbDB(s).First(&gotDoc, doc.ID)
	if gotDoc.Status != model.DocStatusDone {
		t.Fatalf("文档状态应为 DONE，实际 %s", gotDoc.Status)
	}
	if gotDoc.IndexedVersion != gotDoc.DesiredVersion {
		t.Fatalf("索引版本应追平期望版本，实际 indexed=%d desired=%d", gotDoc.IndexedVersion, gotDoc.DesiredVersion)
	}
	var task model.KbChunkTask
	kbDB(s).Where("document_id = ?", doc.ID).First(&task)
	if task.TaskStatus != model.TaskStatusSuccess {
		t.Fatalf("任务状态应为 SUCCESS，实际 %s", task.TaskStatus)
	}
}

func TestBuildEmbeddingRejectsEmptyResponse(t *testing.T) {
	s, ai, _ := newKBSvc(t)
	kb := mustCreateKB(t, s, userA)
	doc := mustCreateDoc(t, s, kb.ID, model.DocStatusPending)
	ai.postData = nil

	s.buildEmbedding(doc)

	var gotDoc model.KbDocument
	if err := kbDB(s).First(&gotDoc, doc.ID).Error; err != nil {
		t.Fatalf("find document: %v", err)
	}
	if gotDoc.Status != model.DocStatusFailed || gotDoc.IndexedVersion != 0 || gotDoc.ActiveVersion != 0 {
		t.Fatalf("document status/version = %s/%d, desired=%d", gotDoc.Status, gotDoc.IndexedVersion, gotDoc.DesiredVersion)
	}
}

func TestBuildEmbeddingRejectsInvalidRebuildWithoutLosingPreviousVersion(t *testing.T) {
	for _, tc := range []struct {
		name   string
		change func(*embeddingBuildResponse)
	}{
		{"zero chunks", func(r *embeddingBuildResponse) { r.ChunkCount = 0; r.Chunks = nil }},
		{"missing chunk", func(r *embeddingBuildResponse) { r.ChunkCount++ }},
		{"failed", func(r *embeddingBuildResponse) { r.Status = "failed" }},
		{"other document", func(r *embeddingBuildResponse) { r.DocumentID = "other" }},
		{"wrong chunk document", func(r *embeddingBuildResponse) { r.Chunks[0].DocumentID = "other" }},
		{"stale chunk", func(r *embeddingBuildResponse) { r.Chunks[0].ChunkID = r.DocumentID + ":1:0" }},
		{"duplicate chunk", func(r *embeddingBuildResponse) { r.ChunkCount++; r.Chunks = append(r.Chunks, r.Chunks[0]) }},
		{"invalid graph reference", func(r *embeddingBuildResponse) {
			r.Entities = []embeddingGraphEntity{{DocumentID: r.DocumentID, ChunkID: "other"}}
		}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			s, ai, _ := newKBSvc(t)
			db := kbDB(s)
			kb := mustCreateKB(t, s, userA)
			doc := mustCreateDoc(t, s, kb.ID, model.DocStatusDone)
			doc.ActiveVersion, doc.IndexedVersion = 1, 1
			if err := db.Save(doc).Error; err != nil {
				t.Fatal(err)
			}
			old := &model.KbChunkMetadata{KbID: kb.ID, DocumentID: doc.ID, ChunkID: "old"}
			if err := db.Create(old).Error; err != nil {
				t.Fatal(err)
			}
			if err := s.RebuildKB(kb.ID, userA); err != nil {
				t.Fatal(err)
			}
			if err := db.First(doc, doc.ID).Error; err != nil {
				t.Fatal(err)
			}
			var response embeddingBuildResponse
			if err := json.Unmarshal(successfulBuild(doc), &response); err != nil {
				t.Fatal(err)
			}
			tc.change(&response)
			data, err := json.Marshal(response)
			if err != nil {
				t.Fatal(err)
			}
			ai.postData = data
			if !NewKBAsyncOperationConsumer(db, s).ProcessNext(context.Background()) || ai.callCount() != 1 {
				t.Fatal("rebuild was not dispatched")
			}
			if err := db.First(doc, doc.ID).Error; err != nil {
				t.Fatal(err)
			}
			if doc.Status != model.DocStatusFailed || doc.ActiveVersion != 1 || doc.IndexedVersion != 1 {
				t.Fatalf("invalid response changed active index: %+v", doc)
			}
			var task model.KbChunkTask
			if err := db.First(&task).Error; err != nil || task.TaskStatus != model.TaskStatusFailed || task.ErrorMsg == "" {
				t.Fatalf("task=%+v error=%v", task, err)
			}
			if err := db.First(old, old.ID).Error; err != nil {
				t.Fatalf("old metadata lost: %v", err)
			}
			var ops []model.AsyncOperation
			if err := db.Find(&ops).Error; err != nil || len(ops) != 1 || ops[0].Status != model.AsyncOperationStatusFailed {
				t.Fatalf("expected failed build and no GC: %+v err=%v", ops, err)
			}
		})
	}
}

func TestBuildEmbeddingPersistsEnterpriseRagMetadata(t *testing.T) {
	s, ai, _ := newKBSvc(t)
	kb := mustCreateKB(t, s, userA)
	doc := mustCreateDoc(t, s, kb.ID, model.DocStatusPending)
	ai.postData = json.RawMessage(`{
		"document_id":"` + strconv.FormatInt(doc.ID, 10) + `",
		"chunk_count":1,
		"status":"success",
		"chunks":[{
			"document_id":"` + strconv.FormatInt(doc.ID, 10) + `",
			"chunk_id":"` + strconv.FormatInt(doc.ID, 10) + `:1:0",
			"chunk_index":0,
			"file_name":"a.txt",
			"page_no":2,
			"sheet_name":"Sheet1",
			"section_title":"Intro",
			"start_offset":4,
			"end_offset":28,
			"token_count":5,
			"quote":"Alpha relates to Beta.",
			"source_kind":"table"
		}],
		"entities":[{
			"name":"Alpha",
			"entity_type":"term",
			"document_id":"` + strconv.FormatInt(doc.ID, 10) + `",
			"chunk_id":"` + strconv.FormatInt(doc.ID, 10) + `:1:0"
		}],
		"relations":[{
			"source":"Alpha",
			"target":"Beta",
			"relation_type":"co_occurs",
			"document_id":"` + strconv.FormatInt(doc.ID, 10) + `",
			"chunk_id":"` + strconv.FormatInt(doc.ID, 10) + `:1:0"
		}]
	}`)

	s.buildEmbedding(doc)

	var chunk model.KbChunkMetadata
	if err := kbDB(s).Where("document_id = ?", doc.ID).First(&chunk).Error; err != nil {
		t.Fatalf("应保存 chunk metadata: %v", err)
	}
	if chunk.PageNo == nil || *chunk.PageNo != 2 || chunk.SheetName != "Sheet1" || chunk.SourceKind != "table" {
		t.Fatalf("chunk metadata 字段错误: %+v", chunk)
	}
	var entity model.KbEntity
	if err := kbDB(s).Where("document_id = ?", doc.ID).First(&entity).Error; err != nil {
		t.Fatalf("应保存 entity: %v", err)
	}
	if entity.Name != "Alpha" || entity.ChunkID != strconv.FormatInt(doc.ID, 10)+":1:0" {
		t.Fatalf("entity 字段错误: %+v", entity)
	}
	var relation model.KbRelation
	if err := kbDB(s).Where("document_id = ?", doc.ID).First(&relation).Error; err != nil {
		t.Fatalf("应保存 relation: %v", err)
	}
	if relation.Source != "Alpha" || relation.Target != "Beta" {
		t.Fatalf("relation 字段错误: %+v", relation)
	}
}

func TestBuildEmbeddingDoesNotPersistStaleVersionMetadata(t *testing.T) {
	s, ai, _ := newKBSvc(t)
	kb := mustCreateKB(t, s, userA)
	doc := mustCreateDoc(t, s, kb.ID, model.DocStatusPending)
	ai.postData = successfulBuild(doc)
	release := make(chan struct{})
	ai.sendBlock = release

	done := make(chan struct{})
	go func() {
		s.buildEmbedding(doc)
		close(done)
	}()
	if !ai.waitStarted(1, time.Second) {
		t.Fatal("embedding request did not start")
	}
	if err := kbDB(s).Model(&model.KbDocument{}).Where("id = ?", doc.ID).
		Updates(map[string]any{"desired_version": 2, "status": model.DocStatusPending}).Error; err != nil {
		t.Fatal(err)
	}
	close(release)
	select {
	case <-done:
	case <-time.After(time.Second):
		t.Fatal("embedding build did not finish")
	}

	var metadataCount int64
	if err := kbDB(s).Model(&model.KbChunkMetadata{}).Where("document_id = ?", doc.ID).Count(&metadataCount).Error; err != nil {
		t.Fatal(err)
	}
	if metadataCount != 0 {
		t.Fatalf("stale build must not persist metadata, got %d rows", metadataCount)
	}
	if len(ai.calls) != 1 || ai.calls[0] != "/embedding/build" {
		t.Fatalf("stale build must stop after build request, calls=%v", ai.calls)
	}
}

func TestBuildEmbeddingDoesNotStartForDeletingDocument(t *testing.T) {
	s, ai, _ := newKBSvc(t)
	kb := mustCreateKB(t, s, userA)
	doc := mustCreateDoc(t, s, kb.ID, model.DocStatusDeleting)

	s.buildEmbedding(doc)

	if ai.callCount() != 0 {
		t.Fatalf("deleting document must not start embedding, calls=%v", ai.calls)
	}
}

// 嵌入失败路径：doc →FAILED，task →FAILED 且记录 error_msg
func TestBuildEmbeddingFailure(t *testing.T) {
	s, ai, _ := newKBSvc(t)
	ai.sendErr = errors.New("fastapi down")
	kb := mustCreateKB(t, s, userA)
	doc := mustCreateDoc(t, s, kb.ID, model.DocStatusPending)

	s.buildEmbedding(doc)

	var gotDoc model.KbDocument
	kbDB(s).First(&gotDoc, doc.ID)
	if gotDoc.Status != model.DocStatusFailed {
		t.Fatalf("文档状态应为 FAILED，实际 %s", gotDoc.Status)
	}
	var task model.KbChunkTask
	kbDB(s).Where("document_id = ?", doc.ID).First(&task)
	if task.TaskStatus != model.TaskStatusFailed || task.ErrorMsg == "" {
		t.Fatalf("任务应为 FAILED 且带 error_msg，实际 %s / %q", task.TaskStatus, task.ErrorMsg)
	}
}

// 任务记录创建失败时，不应继续调用 FastAPI；文档应直接收敛为 FAILED，避免 task.ID=0 后续更新错乱。
func TestBuildEmbeddingStopsWhenTaskCreateFails(t *testing.T) {
	s, ai, _ := newKBSvc(t)
	kb := mustCreateKB(t, s, userA)
	doc := mustCreateDoc(t, s, kb.ID, model.DocStatusPending)
	if err := kbDB(s).Migrator().DropTable(&model.KbChunkTask{}); err != nil {
		t.Fatalf("删除任务表失败: %v", err)
	}

	s.buildEmbedding(doc)

	if ai.callCount() != 0 {
		t.Fatalf("任务记录创建失败后不应调用 FastAPI，实际调用 %d 次", ai.callCount())
	}
	var gotDoc model.KbDocument
	kbDB(s).First(&gotDoc, doc.ID)
	if gotDoc.Status != model.DocStatusFailed {
		t.Fatalf("任务记录创建失败后文档应为 FAILED，实际 %s", gotDoc.Status)
	}
}

// panic 兜底：不得击穿（杀死测试进程即未兜底），状态收敛到 FAILED
func TestBuildEmbeddingPanicRecovered(t *testing.T) {
	s, ai, _ := newKBSvc(t)
	ai.sendPanic = true
	kb := mustCreateKB(t, s, userA)
	doc := mustCreateDoc(t, s, kb.ID, model.DocStatusPending)

	s.buildEmbedding(doc) // panic 应被 recover，函数正常返回

	var task model.KbChunkTask
	kbDB(s).Where("document_id = ?", doc.ID).First(&task)
	if task.TaskStatus != model.TaskStatusFailed {
		t.Fatalf("panic 后任务应为 FAILED，实际 %s", task.TaskStatus)
	}
	var gotDoc model.KbDocument
	kbDB(s).First(&gotDoc, doc.ID)
	if gotDoc.Status != model.DocStatusFailed {
		t.Fatalf("panic 后文档应为 FAILED，实际 %s", gotDoc.Status)
	}
}

func TestRebuildKBCreatesBuildIntentsWithoutCallingFastAPI(t *testing.T) {
	s, ai, _ := newKBSvc(t)
	kb := mustCreateKB(t, s, userA)
	docCount := maxEmbeddingConcurrency + 3
	for i := 0; i < docCount; i++ {
		mustCreateDoc(t, s, kb.ID, model.DocStatusDone)
	}

	if err := s.RebuildKB(kb.ID, userA); err != nil {
		t.Fatalf("重建知识库失败: %v", err)
	}
	if ai.callCount() != 0 {
		t.Fatalf("重建只应创建 intent，实际 FastAPI 调用=%v", ai.calls)
	}
	var count int64
	if err := kbDB(s).Model(&model.AsyncOperation{}).Where("operation_type = ?", model.KBOperationDocumentBuild).Count(&count).Error; err != nil || count != int64(docCount) {
		t.Fatalf("build intent count=%d err=%v", count, err)
	}
}

// 启动恢复：RUNNING 任务与 PROCESSING 文档重置为 FAILED，终态记录不受影响
func TestRecoverInterruptedTasks(t *testing.T) {
	s, _, _ := newKBSvc(t)
	kb := mustCreateKB(t, s, userA)
	docRunning := mustCreateDoc(t, s, kb.ID, model.DocStatusProcessing)
	docDone := mustCreateDoc(t, s, kb.ID, model.DocStatusDone)
	kbDB(s).Create(&model.KbChunkTask{DocumentID: docRunning.ID, TaskStatus: model.TaskStatusRunning})
	kbDB(s).Create(&model.KbChunkTask{DocumentID: docDone.ID, TaskStatus: model.TaskStatusSuccess})

	if err := s.RecoverInterruptedTasks(); err != nil {
		t.Fatalf("恢复失败: %v", err)
	}

	var tasks []model.KbChunkTask
	kbDB(s).Order("id ASC").Find(&tasks)
	if tasks[0].TaskStatus != model.TaskStatusFailed || tasks[1].TaskStatus != model.TaskStatusSuccess {
		t.Fatalf("任务重置错误: %s / %s", tasks[0].TaskStatus, tasks[1].TaskStatus)
	}
	var docs []model.KbDocument
	kbDB(s).Order("id ASC").Find(&docs)
	if docs[0].Status != model.DocStatusFailed || docs[1].Status != model.DocStatusDone {
		t.Fatalf("文档重置错误: %s / %s", docs[0].Status, docs[1].Status)
	}
}

// 上传失败（对象存储不可用）不得留下孤儿文档记录
func TestUploadDocumentStoreFailure(t *testing.T) {
	s, _, store := newKBSvc(t)
	store.uploadErr = errors.New("minio down")
	kb := mustCreateKB(t, s, userA)

	_, err := s.UploadDocument(context.Background(), kb.ID, userA, "a.txt", []byte("x"), "text/plain")
	if err == nil {
		t.Fatal("存储失败应返回错误")
	}
	var count int64
	kbDB(s).Model(&model.KbDocument{}).Count(&count)
	if count != 0 {
		t.Fatalf("不应留下孤儿文档记录，实际 %d 条", count)
	}
}

func TestUploadDocumentUsesBytesReaderAndCreatesBuildIntent(t *testing.T) {
	s, ai, store := newKBSvc(t)
	kb := mustCreateKB(t, s, userA)

	doc, err := s.UploadDocument(context.Background(), kb.ID, userA, "a.txt", []byte("hello"), "text/plain")
	if err != nil {
		t.Fatalf("上传文档失败: %v", err)
	}
	if store.readerTyp != "*bytes.Reader" {
		t.Fatalf("上传应直接使用 bytes.Reader，实际 %s", store.readerTyp)
	}
	if ai.callCount() != 0 {
		t.Fatalf("上传只应创建 intent，实际 FastAPI 调用=%v", ai.calls)
	}
	var operation model.AsyncOperation
	if err := kbDB(s).Where("aggregate_id = ? AND operation_type = ?", doc.ID, model.KBOperationDocumentBuild).First(&operation).Error; err != nil {
		t.Fatalf("build intent missing: %v", err)
	}
}

func TestEmptyKBDeleteRetriesCollectionFailure(t *testing.T) {
	svc, ai, _ := newKBSvc(t)
	kb := mustCreateKB(t, svc, userA)
	ai.sendErr = errors.New("unavailable")
	if err := svc.Delete(kb.ID, userA); err == nil {
		t.Fatal("collection failure ignored")
	}
	var stored model.KbKnowledgeBase
	if err := kbDB(svc).First(&stored, kb.ID).Error; err != nil {
		t.Fatal(err)
	}
	ai.sendErr = nil
	if err := svc.RetryLifecycleTasks(); err != nil {
		t.Fatal(err)
	}
	if err := svc.RetryLifecycleTasks(); err != nil {
		t.Fatal(err)
	}
	if ai.callCount() != 2 {
		t.Fatal(ai.calls)
	}
	body := ai.lastRequest(t).Body.(map[string]any)
	if body["document_id"] != nil || body["kb_id"] != strconv.FormatInt(kb.ID, 10) {
		t.Fatal(body)
	}
}
