package service

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"sync"
	"testing"
	"time"

	"github.com/glebarez/sqlite"
	"gorm.io/gorm"
	gormLogger "gorm.io/gorm/logger"

	"github.com/aiworkspace/backend/internal/common"
	"github.com/aiworkspace/backend/internal/model"
)

// newTestDB 构造 sqlite 内存库并迁移测试涉及的表，无需任何外部基础设施
func newTestDB(t *testing.T) *gorm.DB {
	t.Helper()
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{
		Logger: gormLogger.Default.LogMode(gormLogger.Silent),
	})
	if err != nil {
		t.Fatalf("打开 sqlite 内存库失败: %v", err)
	}
	if err := db.AutoMigrate(
		&model.ChatSession{}, &model.ChatMessage{}, &model.ChatModel{},
		&model.KbKnowledgeBase{}, &model.KbDocument{}, &model.KbChunkTask{},
		&model.KbLifecycleTask{},
		&model.KbChunkMetadata{}, &model.KbEntity{}, &model.KbRelation{},
		&model.MemoryItem{}, &model.MemoryEmbeddingTask{},
		&model.FileInfo{}, &model.SysUser{}, &model.SysRole{}, &model.SysUserRole{},
		&model.Agent{}, &model.AgentStreamRun{}, &model.Tool{}, &model.McpServer{}, &model.Plugin{},
		&model.Prompt{}, &model.Workflow{}, &model.WorkflowRun{}, &model.WorkflowRunStep{}, &model.WorkflowApproval{},
		&model.WebhookEndpoint{}, &model.WebhookEvent{},
		&model.AgentTemplate{}, &model.AgentTeam{}, &model.AgentRun{}, &model.AgentRunStep{},
		&model.EvalDataset{}, &model.EvalCase{}, &model.EvalExperiment{}, &model.EvalResult{},
	); err != nil {
		t.Fatalf("迁移测试表失败: %v", err)
	}
	sqlDB, err := db.DB()
	if err != nil {
		t.Fatalf("获取 sqlite 连接失败: %v", err)
	}
	sqlDB.SetMaxOpenConns(1)
	return db
}

// fakeAI 是 EmbeddingCaller 的可编程假实现
type fakeAI struct {
	sendErr   error           // Send 返回的错误（nil 表示成功）
	sendPanic bool            // Send 时直接 panic，验证 recover 兜底
	postData  json.RawMessage // PostForData 返回的数据（如 /summarize 响应）
	postErr   error           // PostForData 返回的错误
	calls     []string        // 记录调用的 path

	mu          sync.Mutex
	sendBlock   chan struct{}
	started     int
	inFlight    int
	maxInFlight int
}

func (f *fakeAI) Send(_ context.Context, path string, _ any, _ time.Duration) error {
	f.beginSend(path)
	defer f.endSend()
	if f.sendBlock != nil {
		<-f.sendBlock
	}
	if f.sendPanic {
		panic("fake panic")
	}
	return f.sendErr
}

func (f *fakeAI) SendMethod(_ context.Context, _, path string, _ any, _ time.Duration) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.calls = append(f.calls, path)
	return f.sendErr
}

func (f *fakeAI) PostForData(_ context.Context, path string, _ any) (json.RawMessage, error) {
	return f.postForData(path)
}

func (f *fakeAI) PostForDataWithTimeout(_ context.Context, path string, _ any, _ time.Duration) (json.RawMessage, error) {
	return f.postForData(path)
}

func (f *fakeAI) postForData(path string) (json.RawMessage, error) {
	f.beginSend(path)
	defer f.endSend()
	if f.sendBlock != nil {
		<-f.sendBlock
	}
	if f.sendPanic {
		panic("fake panic")
	}
	if f.postErr != nil {
		return nil, f.postErr
	}
	if f.sendErr != nil {
		return nil, f.sendErr
	}
	return f.postData, nil
}

func (f *fakeAI) beginSend(path string) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.calls = append(f.calls, path)
	f.started++
	f.inFlight++
	if f.inFlight > f.maxInFlight {
		f.maxInFlight = f.inFlight
	}
}

func (f *fakeAI) endSend() {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.inFlight--
}

func (f *fakeAI) waitStarted(n int, timeout time.Duration) bool {
	deadline := time.Now().Add(timeout)
	for time.Now().Before(deadline) {
		f.mu.Lock()
		started := f.started
		f.mu.Unlock()
		if started >= n {
			return true
		}
		time.Sleep(time.Millisecond)
	}
	return false
}

func (f *fakeAI) waitInFlight(n int, timeout time.Duration) bool {
	deadline := time.Now().Add(timeout)
	for time.Now().Before(deadline) {
		f.mu.Lock()
		inFlight := f.inFlight
		f.mu.Unlock()
		if inFlight == n {
			return true
		}
		time.Sleep(time.Millisecond)
	}
	return false
}

func (f *fakeAI) maxConcurrentSends() int {
	f.mu.Lock()
	defer f.mu.Unlock()
	return f.maxInFlight
}

func (f *fakeAI) callCount() int {
	f.mu.Lock()
	defer f.mu.Unlock()
	return len(f.calls)
}

// fakeStore 是 ObjectStore 的可编程假实现
type fakeStore struct {
	uploadErr error
	uploaded  []string
	deleted   []string
	readerTyp string
}

func (f *fakeStore) Upload(_ context.Context, name string, reader io.Reader, _ int64, _ string) error {
	if f.uploadErr != nil {
		return f.uploadErr
	}
	f.readerTyp = fmt.Sprintf("%T", reader)
	f.uploaded = append(f.uploaded, name)
	return nil
}

func (f *fakeStore) Delete(_ context.Context, name string) error {
	f.deleted = append(f.deleted, name)
	return nil
}

func (f *fakeStore) PresignedURL(_ context.Context, name string, _ time.Duration) (string, error) {
	return "https://fake/" + name, nil
}

// assertBizCode 断言错误是携带指定 code 的 BusinessError
func assertBizCode(t *testing.T, err error, wantCode int) {
	t.Helper()
	var bizErr *common.BusinessError
	if !errors.As(err, &bizErr) {
		t.Fatalf("期望 BusinessError，实际: %v", err)
	}
	if bizErr.Code != wantCode {
		t.Fatalf("期望错误码 %d，实际 %d（%s）", wantCode, bizErr.Code, bizErr.Message)
	}
}
