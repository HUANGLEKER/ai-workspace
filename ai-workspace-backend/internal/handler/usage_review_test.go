package handler

import (
	"testing"
)

func TestStreamUsageSumsRoundsAndPreservesUnknown(t *testing.T) {
	var usage conversationUsage
	if usage.known() {
		t.Fatal("missing usage must be unknown")
	}
	usage.add(map[string]any{"prompt_tokens": float64(100), "completion_tokens": float64(20), "total_tokens": float64(120)})
	usage.add(map[string]any{"prompt_tokens": float64(30), "completion_tokens": float64(5), "total_tokens": float64(35)})
	if !usage.known() || usage.prompt != 130 || usage.completion != 25 {
		t.Fatalf("%+v", usage)
	}
	usage.add(map[string]any{"prompt_tokens": nil, "completion_tokens": nil})
	if usage.known() {
		t.Fatal("partially unknown usage must remain unknown")
	}
}
