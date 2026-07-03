package service

import (
	"context"
	"testing"
)

func TestFileUploadUsesBytesReader(t *testing.T) {
	store := &fakeStore{}
	s := NewFileService(newTestDB(t), store)

	if _, err := s.Upload(context.Background(), userA, "a.txt", []byte("hello"), "text/plain"); err != nil {
		t.Fatalf("上传文件失败: %v", err)
	}
	if store.readerTyp != "*bytes.Reader" {
		t.Fatalf("文件上传应直接使用 bytes.Reader，实际 %s", store.readerTyp)
	}
}
