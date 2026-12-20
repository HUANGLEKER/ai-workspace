package repository

import (
	"fmt"
	"github.com/aiworkspace/backend/internal/model"
	"testing"
)

func TestConversationRewindRequiresExactQuestion(t *testing.T) {
	for _, rag := range []bool{false, true} {
		t.Run(fmt.Sprintf("rag=%t", rag), func(t *testing.T) {
			db := newRepoTestDB(t)
			var sid int64
			if rag {
				s := model.RagSession{UserID: 7}
				if err := db.Create(&s).Error; err != nil {
					t.Fatal(err)
				}
				sid = s.ID
			} else {
				s := model.ChatSession{UserID: 7}
				if err := db.Create(&s).Error; err != nil {
					t.Fatal(err)
				}
				sid = s.ID
			}
			r := NewConversationRepository(db, rag)
			begin := func(q string) int64 {
				u, err := r.Begin(sid, 7, 0, q)
				if err != nil {
					t.Fatal(err)
				}
				return u.ID
			}
			finish := func(id int64) int64 {
				a, err := r.Finish(sid, 7, id, "answer", "[]", 1)
				if err != nil {
					t.Fatal(err)
				}
				return a
			}
			a1 := finish(begin("first"))
			u2 := begin("second")
			a2 := finish(u2)
			if err := r.Delete(sid, 7, u2); err != nil {
				t.Fatal(err)
			}
			if _, err := r.Begin(sid, 7, a2, "first"); err == nil {
				t.Fatal("orphan answer rewound a different turn")
			}
			var n int64
			if err := db.Table(r.messages()).Where("session_id=? AND deleted=0", sid).Count(&n).Error; err != nil || n != 3 {
				t.Fatalf("history changed: %d %v", n, err)
			}
			if err := db.Table(r.messages()).Where("id=?", a1).Update("reply_to_message_id", nil).Error; err != nil {
				t.Fatal(err)
			}
			if _, err := r.Begin(sid, 7, a1, ""); err == nil {
				t.Fatal("ambiguous legacy answer accepted")
			}
			u3, u4 := begin("third"), begin("fourth")
			a4 := finish(u4)
			a3 := finish(u3)
			if _, err := r.Begin(sid, 7, a4, ""); err == nil {
				t.Fatal("would delete a late answer to an earlier question")
			}
			q, err := r.Begin(sid, 7, a3, "")
			if err != nil || q.Content != "third" {
				t.Fatalf("wrong question after reordered replies: %+v %v", q, err)
			}
		})
	}
}

func TestConversationRewindAndDeleteAreOwnedAndPersistent(t *testing.T) {
	db := newRepoTestDB(t)
	for _, rag := range []bool{false, true} {
		var sid int64
		if rag {
			s := model.RagSession{UserID: 7}
			db.Create(&s)
			sid = s.ID
		} else {
			s := model.ChatSession{UserID: 7, Summary: "old", SummaryUptoID: 99}
			db.Create(&s)
			sid = s.ID
		}
		repo := NewConversationRepository(db, rag)
		u1, err := repo.Begin(sid, 7, 0, "first")
		if err != nil {
			t.Fatal(err)
		}
		a1, err := repo.Finish(sid, 7, u1.ID, "answer", "[]", 1)
		if err != nil {
			t.Fatal(err)
		}
		u2, err := repo.Begin(sid, 7, 0, "second")
		if err != nil {
			t.Fatal(err)
		}
		if _, err = repo.Begin(sid, 8, a1, ""); err == nil {
			t.Fatal("foreign rewind allowed")
		}
		for _, change := range []string{"append", "delete"} {
			pending, err := repo.Begin(sid, 7, a1, "")
			if err != nil {
				t.Fatal(err)
			}
			if change == "append" {
				if _, err = repo.Begin(sid, 7, 0, "concurrent"); err != nil {
					t.Fatal(err)
				}
			} else if err = repo.Delete(sid, 7, u2.ID); err != nil {
				t.Fatal(err)
			}
			if _, err = repo.Commit(sid, 7, pending, "late", "[]", 1); err == nil {
				t.Fatalf("missed concurrent %s", change)
			}
		}
		u2, err = repo.Begin(sid, 7, 0, "another")
		if err != nil {
			t.Fatal(err)
		}
		replacement, err := repo.Begin(sid, 7, a1, "")
		if err != nil {
			t.Fatal(err)
		}
		if replacement.ID != u1.ID {
			t.Fatal("premature rewind")
		}
		stale := *replacement
		if _, err = repo.Commit(sid, 7, replacement, "new", "[]", 1); err != nil {
			t.Fatal(err)
		}
		if _, err = repo.Commit(sid, 7, &stale, "late", "[]", 1); err == nil {
			t.Fatal("stale replacement committed")
		}
		if replacement.Content != "first" || replacement.ID == u1.ID {
			t.Fatalf("bad replacement: %+v", replacement)
		}
		if _, err = repo.Finish(sid, 7, u2.ID, "stale", "[]", 1); err == nil {
			t.Fatal("deleted branch resurrected")
		}
		if err = repo.Delete(sid, 8, replacement.ID); err == nil {
			t.Fatal("foreign delete allowed")
		}
		if err = repo.Delete(sid, 7, replacement.ID); err != nil {
			t.Fatal(err)
		}
		if !rag {
			var s model.ChatSession
			db.First(&s, sid)
			if s.Summary != "" || s.SummaryUptoID != 0 {
				t.Fatal("summary not invalidated")
			}
		}
	}
}

func TestSummaryCannotRestoreDeletedText(t *testing.T) {
	db := newRepoTestDB(t)
	s := model.ChatSession{UserID: 7}
	db.Create(&s)
	repo := NewConversationRepository(db, false)
	chat := NewChatRepository(db)
	u, _ := repo.Begin(s.ID, 7, 0, "private text")
	repo.Finish(s.ID, 7, u.ID, "answer", "", 0)
	snapshot, _ := chat.ListMessages(s.ID)
	if err := repo.Delete(s.ID, 7, u.ID); err != nil {
		t.Fatal(err)
	}
	if err := repo.SaveSummary(s.ID, snapshot, "", 0, "deleted private text", u.ID); err != nil {
		t.Fatal(err)
	}
	db.First(&s, s.ID)
	if s.Summary != "" {
		t.Fatal("stale summary resurrected")
	}
}

func TestRagClearMessagesOwnedEnforcesOwnershipAndFencesLateCommit(t *testing.T) {
	db := newRepoTestDB(t)
	s := model.RagSession{UserID: 7}
	if err := db.Create(&s).Error; err != nil {
		t.Fatal(err)
	}
	ragRepo := NewRagRepository(db)
	conv := NewConversationRepository(db, true)
	turn, err := conv.Begin(s.ID, 7, 0, "question")
	if err != nil {
		t.Fatal(err)
	}
	if err := ragRepo.ClearMessagesOwned(s.ID, 8); err == nil {
		t.Fatal("foreign clear allowed")
	}
	if err := ragRepo.ClearMessagesOwned(999999, 7); err == nil {
		t.Fatal("missing session clear allowed")
	}
	if err := ragRepo.ClearMessagesOwned(s.ID, 7); err != nil {
		t.Fatalf("owner clear failed: %v", err)
	}
	if _, err := conv.Commit(s.ID, 7, turn, "late answer", "[]", 1); err == nil {
		t.Fatal("late commit succeeded after clear")
	}
	msgs, err := ragRepo.ListMessages(s.ID)
	if err != nil || len(msgs) != 0 {
		t.Fatalf("expected 0 messages after clear and late commit, got %+v %v", msgs, err)
	}
}
