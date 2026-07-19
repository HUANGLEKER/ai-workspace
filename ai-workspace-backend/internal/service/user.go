package service

import (
	"bytes"
	"context"
	"fmt"
	"path/filepath"
	"strings"
	"time"

	"go.uber.org/zap"
	"golang.org/x/crypto/bcrypt"
	"gorm.io/gorm"

	"github.com/aiworkspace/backend/internal/common"
	"github.com/aiworkspace/backend/internal/model"
	"github.com/aiworkspace/backend/internal/repository"
)

// UserSvc 是用户服务全局单例
var UserSvc *UserService

// UserService 依赖经构造函数注入（P1-1）
type UserService struct {
	repo  repository.UserRepository
	store ObjectStore
}

func (s *UserService) FindByUsername(username string) (*model.SysUser, error) {
	return s.repo.FindByUsername(username)
}

type UserAuthState struct {
	UserID    int64
	Enabled   bool
	AuthEpoch int64
	Roles     []string
}

func (s *UserService) GetAuthState(userID int64) (UserAuthState, error) {
	user, err := s.repo.FindByID(userID)
	if err != nil {
		return UserAuthState{}, err
	}
	roles, err := s.repo.ListRoleCodes(userID)
	if err != nil {
		return UserAuthState{}, err
	}
	return UserAuthState{UserID: user.ID, Enabled: user.Status != 0, AuthEpoch: user.AuthEpoch, Roles: roles}, nil
}

// NewUserService 构造服务
func NewUserService(db *gorm.DB, store ObjectStore) *UserService {
	return &UserService{repo: repository.NewUserRepository(db), store: store}
}

// PageUsers 分页查询用户列表，密码字段置空后返回，防止哈希泄露
func (s *UserService) PageUsers(pageNum, pageSize int, username string) (common.PageResult[model.SysUser], error) {
	page, err := s.repo.PageUsers(pageNum, pageSize, username)
	if err != nil {
		return common.PageResult[model.SysUser]{}, err
	}
	for i := range page.List {
		page.List[i].Password = ""
	}
	return page, nil
}

// AddUser 新建用户，对用户名唯一性和密码强制 BCrypt 编码进行校验
func (s *UserService) AddUser(user *model.SysUser) error {
	count, err := s.repo.CountByUsername(user.Username)
	if err != nil {
		return err
	}
	if count > 0 {
		return common.NewBizError(common.CodeBadRequest, "用户名已存在")
	}
	if user.Password == "" {
		return common.NewBizError(common.CodeBadRequest, "密码不能为空")
	}
	hash, err := bcrypt.GenerateFromPassword([]byte(user.Password), bcrypt.DefaultCost)
	if err != nil {
		return err
	}
	user.Password = string(hash)
	user.ID = 0
	if user.Status == 0 {
		user.Status = 1
	}
	return s.repo.Create(user)
}

// UpdateUser 更新用户信息，保护用户名不可变，仅当传入新密码时才重新哈希
func (s *UserService) UpdateUser(user *model.SysUser) error {
	if user.ID == 0 {
		return common.NewBizError(common.CodeBadRequest, "用户ID不能为空")
	}
	existing, err := s.repo.FindByID(user.ID)
	if err != nil {
		return err
	}
	user.Username = existing.Username
	// Save 会覆盖全部字段：必须回填创建时间，否则 create_time 会被写成零值
	user.CreatedAt = existing.CreatedAt
	// 状态变更走专用 /user/status 接口；请求未带 status（零值）时保留原状态，防止误禁用
	if user.Status == 0 {
		user.Status = existing.Status
	}
	if user.Password != "" {
		hash, err := bcrypt.GenerateFromPassword([]byte(user.Password), bcrypt.DefaultCost)
		if err != nil {
			return err
		}
		user.Password = string(hash)
		user.AuthEpoch = existing.AuthEpoch + 1
	} else {
		user.Password = existing.Password
		user.AuthEpoch = existing.AuthEpoch
	}
	return s.repo.Save(user)
}

// DeleteUser 按 ID 软删除用户
func (s *UserService) DeleteUser(id int64) error {
	return s.repo.DeleteByID(id)
}

// UpdateStatus 启用/禁用用户账号
func (s *UserService) UpdateStatus(id int64, status int8) error {
	return s.repo.UpdateStatus(id, status)
}

// GetByID 按 ID 查询用户，不返回密码字段
func (s *UserService) GetByID(id int64) (*model.SysUser, error) {
	user, err := s.repo.FindByID(id)
	if err != nil {
		return nil, err
	}
	user.Password = ""
	return user, nil
}

// UpdatePassword 允许用户修改自己的密码
func (s *UserService) UpdatePassword(userID int64, oldPassword, newPassword string) error {
	user, err := s.repo.FindByID(userID)
	if err != nil {
		return err
	}

	if err := bcrypt.CompareHashAndPassword([]byte(user.Password), []byte(oldPassword)); err != nil {
		return common.NewBizError(common.CodeBadRequest, "原密码错误")
	}

	hash, err := bcrypt.GenerateFromPassword([]byte(newPassword), bcrypt.DefaultCost)
	if err != nil {
		return err
	}

	// 改密后清除强制改密标记（P3-6）
	return s.repo.UpdatePassword(userID, string(hash))
}

// UpdateProfile 允许用户修改自己的资料，仅更新昵称与邮箱两列，
// 避免覆盖 password/status 等敏感字段（参考 UpdateUser 的 Save 踩坑注释）。
func (s *UserService) UpdateProfile(userID int64, nickname, email string) error {
	return s.repo.UpdateProfile(userID, nickname, email)
}

// avatarImageExts 是头像允许的图片扩展名白名单（独立于通用文件白名单）。
var avatarImageExts = []string{".jpg", ".jpeg", ".png", ".gif", ".webp"}

// UploadAvatar 上传头像至对象存储，将对象路径写入 sys_user.avatar，并返回即时预签名 URL。
// 对象路径格式：avatars/{userID}/{timestamp}.{ext}，与文件中心隔离。
func (s *UserService) UploadAvatar(ctx context.Context, userID int64, fileName string, data []byte, contentType string) (string, error) {
	// 大小上限 5MB + 图片扩展名白名单
	if err := common.ValidateUpload(fileName, int64(len(data)), avatarImageExts, 5); err != nil {
		return "", err
	}
	ext := strings.ToLower(filepath.Ext(fileName))
	objectName := fmt.Sprintf("avatars/%d/%d%s", userID, time.Now().UnixNano(), ext)
	if err := s.store.Upload(ctx, objectName, bytes.NewReader(data), int64(len(data)), contentType); err != nil {
		return "", err
	}
	rows, err := s.repo.UpdateAvatar(userID, objectName)
	if err != nil {
		if delErr := s.store.Delete(ctx, objectName); delErr != nil {
			zap.L().Warn("回滚头像对象失败", zap.String("path", objectName), zap.Error(delErr))
		}
		return "", err
	}
	if rows == 0 {
		if delErr := s.store.Delete(ctx, objectName); delErr != nil {
			zap.L().Warn("回滚头像对象失败", zap.String("path", objectName), zap.Error(delErr))
		}
		return "", common.ErrNotFound("用户")
	}
	return s.store.PresignedURL(ctx, objectName, time.Hour)
}

// AvatarURL 将存储的头像对象路径解析为可访问的预签名 URL。
// 兼容历史明文 URL（http 前缀）与空值，二者原样返回。
func (s *UserService) AvatarURL(ctx context.Context, path string) string {
	if path == "" || strings.HasPrefix(path, "http") {
		return path
	}
	url, err := s.store.PresignedURL(ctx, path, time.Hour)
	if err != nil {
		return ""
	}
	return url
}

// GetRoles 查询用户的角色码列表，用于 JWT 生成和权限校验
func (s *UserService) GetRoles(userID int64) []string {
	roles, err := s.repo.ListRoleCodes(userID)
	if err != nil {
		zap.L().Error("查询用户角色失败", zap.Int64("userId", userID), zap.Error(err))
	}
	return roles
}
