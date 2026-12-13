package handler

import "math"

// Each usage frame describes one provider round, not a cumulative conversation.
type conversationUsage struct {
	prompt, completion               int64
	rounds                           int
	missingPrompt, missingCompletion bool
}

func (u *conversationUsage) add(frame map[string]any) {
	p, okP := frame["prompt_tokens"].(float64)
	c, okC := frame["completion_tokens"].(float64)
	valid := func(n float64) bool { return n >= 0 && n <= 1e12 && math.Trunc(n) == n }
	if okP && valid(p) {
		u.prompt += int64(p)
	} else {
		u.missingPrompt = true
	}
	if okC && valid(c) {
		u.completion += int64(c)
	} else {
		u.missingCompletion = true
	}
	u.rounds++
}
func (u *conversationUsage) known() bool {
	return u.rounds > 0 && !u.missingPrompt && !u.missingCompletion
}
func (u *conversationUsage) messageTokens() int {
	if u.rounds == 0 || u.missingCompletion {
		return -1
	}
	return int(u.completion)
}
