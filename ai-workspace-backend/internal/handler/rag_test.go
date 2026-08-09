package handler

import (
	"reflect"
	"testing"

	"github.com/aiworkspace/backend/internal/model"
)

func TestBuildRAGFastAPIBodyIncludesAuthoritativeActiveVersions(t *testing.T) {
	sess := &model.RagSession{KbID: 7}
	sess.ID = 9
	req := ragChatRequest{SessionID: sess.ID, Question: "question", TopK: 4}
	activeVersions := map[string]int64{"42": 2}

	got := buildRAGFastAPIBody(sess, req, nil, nil, activeVersions)

	if !reflect.DeepEqual(got["active_versions"], activeVersions) {
		t.Fatalf("active_versions=%v", got["active_versions"])
	}
}
