package service

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/glebarez/sqlite"
	"gorm.io/gorm"
	gormLogger "gorm.io/gorm/logger"

	"github.com/aiworkspace/backend/internal/common"
	"github.com/aiworkspace/backend/internal/model"
)

var testDBSequence atomic.Uint64

// newTestDB 构造 sqlite 内存库并迁移测试涉及的表，无需任何外部基础设施
func newTestDB(t *testing.T) *gorm.DB {
	t.Helper()
	dsn := fmt.Sprintf("file:service-test-%d?mode=memory&cache=shared", testDBSequence.Add(1))
	db, err := gorm.Open(sqlite.Open(dsn), &gorm.Config{
		Logger: gormLogger.Default.LogMode(gormLogger.Silent),
	})
	if err != nil {
		t.Fatalf("打开 sqlite 内存库失败: %v", err)
	}
	if err := db.AutoMigrate(
		&model.ChatSession{}, &model.ChatMessage{}, &model.ChatModel{},
		&model.KbKnowledgeBase{}, &model.KbDocument{}, &model.KbChunkTask{},
		&model.KbLifecycleTask{}, &model.AsyncOperation{},
		&model.KbChunkMetadata{}, &model.KbEntity{}, &model.KbRelation{},
		&model.MemoryItem{}, &model.MemoryEmbeddingTask{},
		&model.FileInfo{}, &model.SysUser{}, &model.SysRole{}, &model.SysUserRole{},
		&model.Agent{}, &model.AgentStreamRun{}, &model.Tool{}, &model.McpServer{}, &model.Plugin{},
		&model.Prompt{}, &model.Workflow{}, &model.WorkflowRun{}, &model.WorkflowRunStep{}, &model.WorkflowApproval{}, &model.WorkflowRunEvent{},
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
	sqlDB.SetMaxOpenConns(4)
	keeper, err := sqlDB.Conn(context.Background())
	if err != nil {
		t.Fatalf("保留 sqlite 内存库连接失败: %v", err)
	}
	t.Cleanup(func() {
		_ = keeper.Close()
		_ = sqlDB.Close()
	})
	return db
}

func newConsumerTestDB(t *testing.T) *gorm.DB {
	t.Helper()
	db := newTestDB(t)
	sqlDB, err := db.DB()
	if err != nil {
		t.Fatal(err)
	}
	// The keeper connection retains the shared in-memory database. Leave one
	// operational connection so SQLite serializes concurrent workers' writes.
	sqlDB.SetMaxOpenConns(2)
	return db
}

type fakeAICall struct {
	Method string
	Path   string
	Body   any
}

// fakeAI 是 EmbeddingCaller 的可编程假实现
type fakeAI struct {
	sendErr   error           // Send 返回的错误（nil 表示成功）
	sendPanic bool            // Send 时直接 panic，验证 recover 兜底
	postData  json.RawMessage // PostForData 返回的数据（如 /summarize 响应）
	postErr   error           // PostForData 返回的错误
	calls     []string        // 记录调用的 path
	requests  []fakeAICall

	mu             sync.Mutex
	sendBlock      chan struct{}
	respectContext bool
	started        int
	inFlight       int
	maxInFlight    int
}

func (f *fakeAI) Send(ctx context.Context, path string, body any, _ time.Duration) error {
	f.beginSend(path, body)
	defer f.endSend()
	if f.sendBlock != nil {
		if f.respectContext {
			select {
			case <-f.sendBlock:
			case <-ctx.Done():
				return ctx.Err()
			}
		} else {
			<-f.sendBlock
		}
	}
	if f.sendPanic {
		panic("fake panic")
	}
	return f.sendErr
}

func cloneFakeAIBody(body any) any {
	data, err := json.Marshal(body)
	if err != nil {
		return body
	}
	var cloned any
	if err := json.Unmarshal(data, &cloned); err != nil {
		return body
	}
	return cloned
}

func (f *fakeAI) SendMethod(_ context.Context, method, path string, body any, _ time.Duration) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.calls = append(f.calls, path)
	f.requests = append(f.requests, fakeAICall{Method: method, Path: path, Body: cloneFakeAIBody(body)})
	return f.sendErr
}

func (f *fakeAI) PostForData(ctx context.Context, path string, body any) (json.RawMessage, error) {
	return f.postForData(ctx, path, body)
}

func (f *fakeAI) PostForDataOnce(ctx context.Context, path string, body any) (json.RawMessage, error) {
	return f.postForData(ctx, path, body)
}

func (f *fakeAI) PostForDataWithTimeout(ctx context.Context, path string, body any, _ time.Duration) (json.RawMessage, error) {
	return f.postForData(ctx, path, body)
}

func (f *fakeAI) postForData(ctx context.Context, path string, body any) (json.RawMessage, error) {
	f.beginSend(path, body)
	defer f.endSend()
	if f.sendBlock != nil {
		if f.respectContext {
			select {
			case <-f.sendBlock:
			case <-ctx.Done():
				return nil, ctx.Err()
			}
		} else {
			<-f.sendBlock
		}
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

func (f *fakeAI) beginSend(path string, body any) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.calls = append(f.calls, path)
	f.requests = append(f.requests, fakeAICall{Method: "POST", Path: path, Body: cloneFakeAIBody(body)})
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

func (f *fakeAI) lastRequest(t *testing.T) fakeAICall {
	t.Helper()
	f.mu.Lock()
	defer f.mu.Unlock()
	if len(f.requests) == 0 {
		t.Fatal("fake AI captured no requests")
	}
	return f.requests[len(f.requests)-1]
}

// fakeStore 是 ObjectStore 的可编程假实现
type fakeStore struct {
	uploadErr error
	deleteErr error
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
	return f.deleteErr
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

func reviewTokenPtr(value int64) *int64 { return &value }
