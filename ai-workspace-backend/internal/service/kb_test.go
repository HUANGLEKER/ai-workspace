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

func TestDeleteKBCleansDocumentsMetadataObjectsAndIndexes(t *testing.T) {
	s, ai, store := newKBSvc(t)
	kb := mustCreateKB(t, s, userA)
	doc := mustCreateDoc(t, s, kb.ID, model.DocStatusDone)
	doc.FilePath = "kb/object.pdf"
	if err := kbDB(s).Save(doc).Error; err != nil {
		t.Fatalf("save document: %v", err)
	}
	if err := kbDB(s).Create(&model.KbChunkMetadata{KbID: kb.ID, DocumentID: doc.ID, ChunkID: "c1"}).Error; err != nil {
		t.Fatal(err)
	}
	if err := kbDB(s).Create(&model.KbEntity{KbID: kb.ID, DocumentID: doc.ID, Name: "entity"}).Error; err != nil {
		t.Fatal(err)
	}
	if err := kbDB(s).Create(&model.KbRelation{KbID: kb.ID, DocumentID: doc.ID, Source: "a", Target: "b"}).Error; err != nil {
		t.Fatal(err)
	}
	if err := kbDB(s).Create(&model.KbChunkTask{DocumentID: doc.ID, TaskStatus: model.TaskStatusSuccess}).Error; err != nil {
		t.Fatal(err)
	}

	if err := s.Delete(kb.ID, userA); err != nil {
		t.Fatalf("delete KB: %v", err)
	}
	if len(store.deleted) != 1 || store.deleted[0] != doc.FilePath {
		t.Fatalf("deleted objects=%v", store.deleted)
	}
	if ai.callCount() != 1 || ai.calls[0] != "/embedding/delete" {
		t.Fatalf("index calls=%v", ai.calls)
	}
	for _, value := range []any{&model.KbKnowledgeBase{}, &model.KbDocument{}, &model.KbChunkMetadata{}, &model.KbEntity{}, &model.KbRelation{}, &model.KbChunkTask{}} {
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

func TestRetryLifecycleTasksCompletesFailedKBDelete(t *testing.T) {
	s, ai, _ := newKBSvc(t)
	kb := mustCreateKB(t, s, userA)
	mustCreateDoc(t, s, kb.ID, model.DocStatusDone)
	ai.sendErr = errors.New("index unavailable")
	if err := s.Delete(kb.ID, userA); err == nil {
		t.Fatal("delete should expose external failure")
	}
	var failed model.KbLifecycleTask
	if err := kbDB(s).Where("kb_id = ?", kb.ID).First(&failed).Error; err != nil {
		t.Fatal(err)
	}
	if failed.Status != model.TaskStatusFailed {
		t.Fatalf("status=%s", failed.Status)
	}

	ai.sendErr = nil
	if err := s.RetryLifecycleTasks(); err != nil {
		t.Fatalf("retry lifecycle tasks: %v", err)
	}
	if err := kbDB(s).First(&failed, failed.ID).Error; err != nil {
		t.Fatal(err)
	}
	if failed.Status != model.TaskStatusSuccess {
		t.Fatalf("status=%s", failed.Status)
	}
	var kbCount int64
	if err := kbDB(s).Model(&model.KbKnowledgeBase{}).Count(&kbCount).Error; err != nil {
		t.Fatal(err)
	}
	if kbCount != 0 {
		t.Fatalf("knowledge base still live: %d", kbCount)
	}
}

// 嵌入成功路径：task RUNNING→SUCCESS，doc →DONE，调用了 /embedding/build
func TestBuildEmbeddingSuccess(t *testing.T) {
	s, ai, _ := newKBSvc(t)
	kb := mustCreateKB(t, s, userA)
	doc := mustCreateDoc(t, s, kb.ID, model.DocStatusPending)
	ai.postData = json.RawMessage(`{"document_id":"` + strconv.FormatInt(doc.ID, 10) + `","chunk_count":1,"status":"success"}`)

	s.buildEmbedding(doc)

	if len(ai.calls) != 1 || ai.calls[0] != "/embedding/build" {
		t.Fatalf("FastAPI 调用错误: %v", ai.calls)
	}
	var gotDoc model.KbDocument
	kbDB(s).First(&gotDoc, doc.ID)
	if gotDoc.Status != model.DocStatusDone {
		t.Fatalf("文档状态应为 DONE，实际 %s", gotDoc.Status)
	}
	var task model.KbChunkTask
	kbDB(s).Where("document_id = ?", doc.ID).First(&task)
	if task.TaskStatus != model.TaskStatusSuccess {
		t.Fatalf("任务状态应为 SUCCESS，实际 %s", task.TaskStatus)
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
			"chunk_id":"` + strconv.FormatInt(doc.ID, 10) + `_0",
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
			"chunk_id":"` + strconv.FormatInt(doc.ID, 10) + `_0"
		}],
		"relations":[{
			"source":"Alpha",
			"target":"Beta",
			"relation_type":"co_occurs",
			"document_id":"` + strconv.FormatInt(doc.ID, 10) + `",
			"chunk_id":"` + strconv.FormatInt(doc.ID, 10) + `_0"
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
	if entity.Name != "Alpha" || entity.ChunkID != strconv.FormatInt(doc.ID, 10)+"_0" {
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

func TestRebuildKBLimitsEmbeddingConcurrency(t *testing.T) {
	const expectedLimit = 5

	s, ai, _ := newKBSvc(t)
	kb := mustCreateKB(t, s, userA)
	docCount := expectedLimit + 3
	for i := 0; i < docCount; i++ {
		mustCreateDoc(t, s, kb.ID, model.DocStatusDone)
	}
	release := make(chan struct{})
	released := false
	defer func() {
		if !released {
			close(release)
		}
	}()
	ai.sendBlock = release

	if err := s.RebuildKB(kb.ID, userA); err != nil {
		t.Fatalf("重建知识库失败: %v", err)
	}
	if !ai.waitStarted(expectedLimit, time.Second) {
		t.Fatalf("期望先启动 %d 个嵌入请求，实际未达到", expectedLimit)
	}
	if ai.waitStarted(expectedLimit+1, 100*time.Millisecond) {
		t.Fatalf("嵌入请求并发未受限，启动数超过 %d", expectedLimit)
	}
	if max := ai.maxConcurrentSends(); max > expectedLimit {
		t.Fatalf("嵌入请求最大并发应 <= %d，实际 %d", expectedLimit, max)
	}

	close(release)
	released = true
	if !ai.waitStarted(docCount, time.Second) {
		t.Fatalf("释放限流后应启动全部 %d 个嵌入请求", docCount)
	}
	if !ai.waitInFlight(0, time.Second) {
		t.Fatal("嵌入请求未在超时时间内结束")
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

func TestUploadDocumentUsesBytesReader(t *testing.T) {
	s, ai, store := newKBSvc(t)
	kb := mustCreateKB(t, s, userA)

	if _, err := s.UploadDocument(context.Background(), kb.ID, userA, "a.txt", []byte("hello"), "text/plain"); err != nil {
		t.Fatalf("上传文档失败: %v", err)
	}
	if store.readerTyp != "*bytes.Reader" {
		t.Fatalf("上传应直接使用 bytes.Reader，实际 %s", store.readerTyp)
	}
	if !ai.waitStarted(1, time.Second) {
		t.Fatal("异步嵌入未启动")
	}
	if !ai.waitInFlight(0, time.Second) {
		t.Fatal("异步嵌入未结束")
	}
}
