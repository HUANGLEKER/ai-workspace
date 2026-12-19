package service

import (
	"testing"
	"time"

	"github.com/aiworkspace/backend/internal/model"
	"gorm.io/gorm"
)

func newUsageEnv(t *testing.T) (*UsageService, *ChatService, *gorm.DB) {
	db := newTestDB(t)
	if err := db.AutoMigrate(&model.UsageDaily{}); err != nil {
		t.Fatalf("迁移 usage_daily 失败: %v", err)
	}
	return NewUsageService(db), NewChatService(db, nil), db
}

func seedMsgs(t *testing.T, cs *ChatService, userID int64, modelName string, tokens []int) {
	t.Helper()
	sess := &model.ChatSession{Title: "t", ModelName: modelName}
	if err := cs.CreateSession(sess, userID); err != nil {
		t.Fatalf("建会话失败: %v", err)
	}
	for _, tk := range tokens {
		_ = cs.SaveMessage(sess.ID, "user", "q") // user 消息不计入聚合
		if err := cs.SaveMessageWithTokens(sess.ID, "assistant", "a", tk); err != nil {
			t.Fatalf("存消息失败: %v", err)
		}
	}
}

// 聚合正确性：按用户+模型分组求和，user 消息不计入；重复执行幂等
func TestAggregateDayIdempotent(t *testing.T) {
	us, cs, db := newUsageEnv(t)
	seedMsgs(t, cs, userA, "m1", []int{10, 20})
	seedMsgs(t, cs, userA, "m2", []int{5})
	seedMsgs(t, cs, userB, "m1", []int{7})

	for i := 0; i < 2; i++ { // 跑两遍验证幂等（先删后插）
		if err := us.AggregateDay(time.Now()); err != nil {
			t.Fatalf("聚合失败: %v", err)
		}
	}

	var rows []model.UsageDaily
	db.Order("user_id, model_name").Find(&rows)
	if len(rows) != 3 {
		t.Fatalf("期望 3 行聚合，实际 %d: %+v", len(rows), rows)
	}
	check := func(i int, uid int64, m string, tokens, cnt int64) {
		r := rows[i]
		if r.UserID != uid || r.ModelName != m || r.Tokens != tokens || r.MsgCount != cnt {
			t.Fatalf("行 %d 不符: %+v", i, r)
		}
	}
	check(0, userA, "m1", 30, 2)
	check(1, userA, "m2", 5, 1)
	check(2, userB, "m1", 7, 1)
}

// 空模型名归入 (default)
func TestAggregateDefaultModel(t *testing.T) {
	us, cs, db := newUsageEnv(t)
	seedMsgs(t, cs, userA, "", []int{3})
	if err := us.AggregateDay(time.Now()); err != nil {
		t.Fatalf("聚合失败: %v", err)
	}
	var row model.UsageDaily
	db.First(&row)
	if row.ModelName != "(default)" || row.Tokens != 3 {
		t.Fatalf("默认模型行不符: %+v", row)
	}
}

// UserTotals：历史走聚合表、今日实时，二者相加且按用户隔离
func TestUserTotals(t *testing.T) {
	us, cs, db := newUsageEnv(t)
	// 历史聚合行（昨天）
	yesterday := time.Now().AddDate(0, 0, -1).Format("2006-01-02")
	db.Create(&model.UsageDaily{UserID: userA, StatDate: yesterday, ModelName: "m1", Tokens: 100, MsgCount: 2})
	db.Create(&model.UsageDaily{UserID: userB, StatDate: yesterday, ModelName: "m1", Tokens: 999, MsgCount: 1})
	// 今日实时消息
	seedMsgs(t, cs, userA, "m1", []int{40})

	total, today, err := us.UserTotals(userA)
	if err != nil {
		t.Fatalf("查询用量失败: %v", err)
	}
	if today.Known != 40 || total.Known != 140 || !total.Incomplete || today.Incomplete {
		t.Fatalf("期望 total=140 today=40，实际 total=%+v today=%+v", total, today)
	}
}

func TestSystemTotalsIncludesEveryLLMModule(t *testing.T) {
	db := newTestDB(t)
	if err := db.AutoMigrate(&model.LLMCallLog{}); err != nil {
		t.Fatalf("迁移 llm_call_log 失败: %v", err)
	}
	logs := []model.LLMCallLog{
		{UserID: userA, Module: "chat", ModelName: "m1", PromptTokens: reviewTokenPtr(10), CompletionTokens: reviewTokenPtr(5), Status: "SUCCESS"},
		{UserID: userB, Module: "rag", ModelName: "m1", PromptTokens: reviewTokenPtr(20), CompletionTokens: reviewTokenPtr(7), Status: "SUCCESS"},
		{UserID: userB, Module: "workflow", ModelName: "m2", PromptTokens: reviewTokenPtr(30), CompletionTokens: reviewTokenPtr(8), Status: "SUCCESS"},
	}
	if err := db.Create(&logs).Error; err != nil {
		t.Fatalf("写入调用日志失败: %v", err)
	}

	total, today, err := NewUsageService(db).SystemTotals()
	if err != nil {
		t.Fatalf("查询系统用量失败: %v", err)
	}
	if total.Known != 80 || today.Known != 80 || total.Incomplete || today.Incomplete {
		t.Fatalf("期望 total=today=80，实际 total=%+v today=%+v", total, today)
	}
}
