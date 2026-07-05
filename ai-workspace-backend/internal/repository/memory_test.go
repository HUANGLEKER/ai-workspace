package repository

import (
	"testing"

	"github.com/aiworkspace/backend/internal/model"
)

func TestMemoryRepositoryPagesOnlyOwnedItemsWithFilters(t *testing.T) {
	db := newRepoTestDB(t)
	if err := db.AutoMigrate(&model.MemoryItem{}, &model.MemoryEmbeddingTask{}); err != nil {
		t.Fatalf("migrate memory: %v", err)
	}
	repo := NewMemoryRepository(db)
	_ = repo.Create(&model.MemoryItem{UserID: 1, MemoryType: "preference", ScopeType: "global", Title: "mine", Content: "中文回答", Status: model.MemoryStatusEnabled})
	_ = repo.Create(&model.MemoryItem{UserID: 1, MemoryType: "project", ScopeType: "project", Title: "other type", Content: "AI Workspace", Status: model.MemoryStatusEnabled})
	_ = repo.Create(&model.MemoryItem{UserID: 2, MemoryType: "preference", ScopeType: "global", Title: "not mine", Content: "English", Status: model.MemoryStatusEnabled})

	page, err := repo.Page(1, MemoryQuery{PageNum: 1, PageSize: 10, MemoryType: "preference", Keyword: "中文"})
	if err != nil {
		t.Fatalf("page: %v", err)
	}
	if page.Total != 1 || len(page.List) != 1 || page.List[0].UserID != 1 || page.List[0].Title != "mine" {
		t.Fatalf("page mismatch: %+v", page)
	}
}
