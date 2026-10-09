package service

import (
	"encoding/json"
	"github.com/aiworkspace/backend/internal/model"
	"testing"
)

func TestAgentRunBodyEmptyMemorySerializesAsArray(t *testing.T) {
	db := newTestDB(t)
	service := NewAgentService(db, nil)
	agent := &model.Agent{Name: "empty memory"}
	if err := service.Create(agent, userA); err != nil {
		t.Fatal(err)
	}
	body, err := service.BuildRunBody(agent.ID, userA, "test", "", false, nil)
	if err != nil {
		t.Fatal(err)
	}
	raw, err := json.Marshal(body)
	if err != nil {
		t.Fatal(err)
	}
	var wire map[string]json.RawMessage
	if err := json.Unmarshal(raw, &wire); err != nil {
		t.Fatal(err)
	}
	for _, field := range []string{"memory_context", "tools", "mcp_servers"} {
		if string(wire[field]) != "[]" {
			t.Fatalf("%s=%s; Runtime requires an array", field, wire[field])
		}
	}
}
