package repository

import (
	"errors"

	"gorm.io/gorm"

	"github.com/aiworkspace/backend/internal/common"
	"github.com/aiworkspace/backend/internal/model"
)

type UserRepository interface {
	PageUsers(pageNum, pageSize int, username string) (common.PageResult[model.SysUser], error)
	CountByUsername(username string) (int64, error)
	FindByUsername(username string) (*model.SysUser, error)
	Create(user *model.SysUser) error
	FindByID(id int64) (*model.SysUser, error)
	Save(user *model.SysUser) error
	DeleteByID(id int64) error
	UpdateStatus(id int64, status int8) error
	UpdatePassword(userID int64, passwordHash string) error
	UpdateProfile(userID int64, nickname, email string) error
	UpdateAvatar(userID int64, objectName string) (int64, error)
	ListRoleCodes(userID int64) ([]string, error)
}

type gormUserRepo struct {
	db *gorm.DB
}

func NewUserRepository(db *gorm.DB) UserRepository {
	return &gormUserRepo{db: db}
}

func (r *gormUserRepo) PageUsers(pageNum, pageSize int, username string) (common.PageResult[model.SysUser], error) {
	var users []model.SysUser
	q := r.db.Model(&model.SysUser{})
	if username != "" {
		q = q.Where("username "+likeOp(r.db)+" ?", "%"+username+"%")
	}
	return paginate(q, pageNum, pageSize, "id DESC", &users)
}

func (r *gormUserRepo) CountByUsername(username string) (int64, error) {
	var count int64
	err := r.db.Model(&model.SysUser{}).Where("lower(username) = lower(?)", username).Count(&count).Error
	return count, err
}

func (r *gormUserRepo) FindByUsername(username string) (*model.SysUser, error) {
	var user model.SysUser
	err := r.db.Where("lower(username) = lower(?)", username).First(&user).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, common.ErrNotFound("user")
	}
	return &user, err
}

func (r *gormUserRepo) Create(user *model.SysUser) error {
	return r.db.Create(user).Error
}

func (r *gormUserRepo) FindByID(id int64) (*model.SysUser, error) {
	var user model.SysUser
	err := r.db.First(&user, id).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, common.ErrNotFound("user")
	}
	if err != nil {
		return nil, err
	}
	return &user, nil
}

func (r *gormUserRepo) Save(user *model.SysUser) error {
	if user == nil || user.ID <= 0 {
		return common.ErrConflict("用户不存在或已被删除")
	}
	res := r.db.Model(user).
		Select("*").
		Omit("id", "create_time", "deleted", "username").
		Where("id = ? AND deleted = 0", user.ID).
		Updates(user)
	if res.Error != nil {
		return res.Error
	}
	if res.RowsAffected == 0 {
		return common.ErrConflict("用户不存在或已被删除")
	}
	return nil
}

func (r *gormUserRepo) DeleteByID(id int64) error {
	return r.db.Delete(&model.SysUser{}, id).Error
}

func (r *gormUserRepo) UpdateStatus(id int64, status int8) error {
	return r.db.Model(&model.SysUser{}).Where("id = ?", id).
		Updates(map[string]any{"status": status, "auth_epoch": gorm.Expr("auth_epoch + 1")}).Error
}

func (r *gormUserRepo) UpdatePassword(userID int64, passwordHash string) error {
	return r.db.Model(&model.SysUser{}).Where("id = ?", userID).
		Updates(map[string]any{"password": passwordHash, "must_change_pwd": 0, "auth_epoch": gorm.Expr("auth_epoch + 1")}).Error
}

func (r *gormUserRepo) UpdateProfile(userID int64, nickname, email string) error {
	return r.db.Model(&model.SysUser{}).Where("id = ?", userID).
		Updates(map[string]any{"nickname": nickname, "email": email}).Error
}

func (r *gormUserRepo) UpdateAvatar(userID int64, objectName string) (int64, error) {
	res := r.db.Model(&model.SysUser{}).Where("id = ?", userID).Update("avatar", objectName)
	return res.RowsAffected, res.Error
}

func (r *gormUserRepo) ListRoleCodes(userID int64) ([]string, error) {
	var roles []string
	err := r.db.Model(&model.SysRole{}).
		Joins("JOIN sys_user_role ur ON ur.role_id = sys_role.id").
		Where("ur.user_id = ?", userID).
		Pluck("role_code", &roles).Error
	return roles, err
}
