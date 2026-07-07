package handler

import (
	"context"
	"testing"

	"github.com/aiworkspace/backend/internal/service"
)

func TestRecallMemoryContextReturnsEmptySliceWhenDisabled(t *testing.T) {
	refs := recallMemoryContext(context.Background(), 1, "hello", "chat", 2, false)
	if refs == nil {
		t.Fatal("未启用记忆时应返回空切片，避免 JSON 编码为 null")
	}
	if len(refs) != 0 {
		t.Fatalf("未启用记忆时不应返回结果，got %d", len(refs))
	}
}

func TestRecallMemoryContextReturnsEmptySliceOnBlankQuery(t *testing.T) {
	refs := recallMemoryContext(context.Background(), 1, "   ", "chat", 2, true)
	if refs == nil {
		t.Fatal("空查询时应返回空切片，避免 JSON 编码为 null")
	}
	if len(refs) != 0 {
		t.Fatalf("空查询时不应返回结果，got %d", len(refs))
	}
}

func TestRecallMemoryContextReturnsEmptySliceWhenServiceMissing(t *testing.T) {
	original := service.MemorySvc
	service.MemorySvc = nil
	defer func() { service.MemorySvc = original }()

	refs := recallMemoryContext(context.Background(), 1, "hello", "chat", 2, true)
	if refs == nil {
		t.Fatal("MemorySvc 缺失时应返回空切片，避免 JSON 编码为 null")
	}
	if len(refs) != 0 {
		t.Fatalf("MemorySvc 缺失时不应返回结果，got %d", len(refs))
	}
}
