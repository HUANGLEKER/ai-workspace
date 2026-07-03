package service

import (
	"context"
	"testing"

	"github.com/aiworkspace/backend/internal/model"
)

func TestUploadAvatarUsesBytesReader(t *testing.T) {
	store := &fakeStore{}
	db := newTestDB(t)
	s := NewUserService(db, store)
	user := &model.SysUser{Username: "avatar-user", Password: "x", Status: 1}
	if err := db.Create(user).Error; err != nil {
		t.Fatalf("创建用户失败: %v", err)
	}

	if _, err := s.UploadAvatar(context.Background(), user.ID, "avatar.png", []byte("hello"), "image/png"); err != nil {
		t.Fatalf("上传头像失败: %v", err)
	}
	if store.readerTyp != "*bytes.Reader" {
		t.Fatalf("头像上传应直接使用 bytes.Reader，实际 %s", store.readerTyp)
	}
}

func TestUploadAvatarRollsBackObjectWhenUserMissing(t *testing.T) {
	store := &fakeStore{}
	s := NewUserService(newTestDB(t), store)

	if _, err := s.UploadAvatar(context.Background(), 404, "avatar.png", []byte("hello"), "image/png"); err == nil {
		t.Fatal("用户不存在时头像上传应返回错误")
	}
	if len(store.deleted) != 1 {
		t.Fatalf("用户不存在时应回滚已上传头像对象，实际删除 %d 次", len(store.deleted))
	}
}
