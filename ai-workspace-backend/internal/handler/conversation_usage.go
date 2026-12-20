package handler

import "math"

// Each usage frame describes one provider round, not a cumulative conversation.
type conversationUsage struct {
	prompt, completion               int64
	rounds                           int
	missingPrompt, missingCompletion bool
	openRounds                       map[int]struct{}
	unnamedOpenRounds                int
}

func roundNumber(frame map[string]any) (int, bool) {
	raw, ok := frame["round"]
	if !ok || raw == nil {
		return 0, false
	}
	f, ok := raw.(float64)
	if !ok || f <= 0 || math.Trunc(f) != f {
		return 0, false
	}
	return int(f), true
}

func (u *conversationUsage) startRound(frame map[string]any) {
	if status, ok := frame["status"].(string); ok && status != "started" {
		return
	}
	if n, ok := roundNumber(frame); ok {
		if u.openRounds == nil {
			u.openRounds = make(map[int]struct{})
		}
		u.openRounds[n] = struct{}{}
		return
	}
	u.unnamedOpenRounds++
}

func (u *conversationUsage) hasOpenRound() bool {
	return len(u.openRounds) > 0 || u.unnamedOpenRounds > 0
}

func (u *conversationUsage) add(frame map[string]any) {
	if n, ok := roundNumber(frame); ok {
		if u.openRounds != nil {
			delete(u.openRounds, n)
		}
	} else if u.unnamedOpenRounds > 0 {
		u.unnamedOpenRounds--
	}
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

func (u *conversationUsage) promptKnown() bool {
	return u.rounds > 0 && !u.missingPrompt && !u.hasOpenRound()
}

func (u *conversationUsage) completionKnown() bool {
	return u.rounds > 0 && !u.missingCompletion && !u.hasOpenRound()
}

func (u *conversationUsage) known() bool {
	return u.rounds > 0 && !u.missingPrompt && !u.missingCompletion && !u.hasOpenRound()
}

func (u *conversationUsage) messageTokens() int {
	if u.rounds == 0 || u.missingCompletion || u.hasOpenRound() {
		return -1
	}
	return int(u.completion)
}
