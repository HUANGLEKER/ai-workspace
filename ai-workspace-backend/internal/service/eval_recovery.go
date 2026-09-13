package service

import (
	"context"
	"go.uber.org/zap"
	"time"
)

const evaluationTimeout = 10 * time.Minute

// Do not automatically rerun evaluations: targets may perform external writes.
func StartEvaluationRecovery(ctx context.Context) {
	s, ok := EvalSvc.(*evalService)
	if !ok {
		return
	}
	go func() {
		ticker := time.NewTicker(time.Minute)
		defer ticker.Stop()
		for {
			if err := s.repo.ExpireRunning(time.Now().Add(-evaluationTimeout - 5*time.Minute)); err != nil {
				zap.L().Warn("收敛过期评测失败", zap.Error(err))
			}
			select {
			case <-ctx.Done():
				return
			case <-ticker.C:
			}
		}
	}()
}
