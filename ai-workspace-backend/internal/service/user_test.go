package service

import (
	"context"
	"testing"

	"github.com/aiworkspace/backend/internal/model"
	"golang.org/x/crypto/bcrypt"
)

func TestUpdatePasswordIncrementsAuthEpoch(t *testing.T) {
	db := newTestDB(t)
	hash, err := bcrypt.GenerateFromPassword([]byte("old-password"), bcrypt.MinCost)
	if err != nil {
		t.Fatalf("hash password: %v", err)
	}
	user := &model.SysUser{Username: "epoch-user", Password: string(hash), Status: 1, AuthEpoch: 4}
	if err := db.Create(user).Error; err != nil {
		t.Fatalf("create user: %v", err)
	}
	svc := NewUserService(db, &fakeStore{})
	if err := svc.UpdatePassword(user.ID, "old-password", "new-password"); err != nil {
		t.Fatalf("update password: %v", err)
	}
	var updated model.SysUser
	if err := db.First(&updated, user.ID).Error; err != nil {
		t.Fatalf("reload user: %v", err)
	}
	if updated.AuthEpoch != 5 {
		t.Fatalf("auth epoch=%d, want 5", updated.AuthEpoch)
	}
}

func TestUpdateStatusIncrementsAuthEpoch(t *testing.T) {
	db := newTestDB(t)
	user := &model.SysUser{Username: "disabled-user", Password: "x", Status: 1, AuthEpoch: 8}
	if err := db.Create(user).Error; err != nil {
		t.Fatalf("create user: %v", err)
	}
	svc := NewUserService(db, &fakeStore{})
	if err := svc.UpdateStatus(user.ID, 0); err != nil {
		t.Fatalf("disable user: %v", err)
	}
	var updated model.SysUser
	if err := db.First(&updated, user.ID).Error; err != nil {
		t.Fatalf("reload user: %v", err)
	}
	if updated.AuthEpoch != 9 {
		t.Fatalf("auth epoch=%d, want 9", updated.AuthEpoch)
	}
}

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
