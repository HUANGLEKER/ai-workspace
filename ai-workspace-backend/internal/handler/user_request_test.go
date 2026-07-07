package handler

import (
	"encoding/json"
	"testing"
)

func TestUserUpsertRequestPreservesPasswordFromJSON(t *testing.T) {
	var req userUpsertReq
	if err := json.Unmarshal([]byte(`{
		"id": 1,
		"username": "jiyayu",
		"password": "secret123",
		"nickname": "鸡鸭鱼",
		"email": "a@example.com",
		"remark": "note",
		"status": 1
	}`), &req); err != nil {
		t.Fatalf("json 反序列化失败: %v", err)
	}

	user := req.toModel()
	if user.Password != "secret123" {
		t.Fatalf("password 应从 JSON 请求中保留下来，got %q", user.Password)
	}
	if user.Username != "jiyayu" || user.Nickname != "鸡鸭鱼" {
		t.Fatalf("基础字段映射错误: %+v", user)
	}
}
