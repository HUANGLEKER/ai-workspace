package repository

import (
	"github.com/aiworkspace/backend/internal/model"
	"testing"
)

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
		replacement, err := repo.Begin(sid, 7, a1, "")
		if err != nil {
			t.Fatal(err)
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
