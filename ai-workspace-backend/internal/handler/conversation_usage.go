package handler

import "math"

// Each usage frame describes one provider round, not a cumulative conversation.
type conversationUsage struct {
	prompt, completion int64
	rounds             int
	unknown            bool
}

func (u *conversationUsage) add(frame map[string]any) {
	p, okP := frame["prompt_tokens"].(float64)
	c, okC := frame["completion_tokens"].(float64)
	if !okP || !okC || p < 0 || c < 0 || p > 1e12 || c > 1e12 || math.Trunc(p) != p || math.Trunc(c) != c {
		u.unknown = true
		return
	}
	u.prompt += int64(p)
	u.completion += int64(c)
	u.rounds++
}
func (u *conversationUsage) known() bool { return u.rounds > 0 && !u.unknown }
func (u *conversationUsage) messageTokens() int {
	if !u.known() {
		return -1
	}
	return int(u.completion)
}
