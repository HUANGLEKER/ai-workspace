package main

import (
	"context"
	"errors"
	"sync/atomic"
	"testing"
	"time"
)

type fakeOperationConsumerStarter struct {
	contexts []context.Context
}

func (f *fakeOperationConsumerStarter) Start(ctx context.Context) {
	f.contexts = append(f.contexts, ctx)
}

func TestStartOperationConsumersUsesSharedContext(t *testing.T) {
	first := &fakeOperationConsumerStarter{}
	second := &fakeOperationConsumerStarter{}
	ctx := context.WithValue(context.Background(), struct{}{}, "shared")

	startOperationConsumers(ctx, first, second)

	if len(first.contexts) != 1 || first.contexts[0] != ctx {
		t.Fatal("first consumer did not receive the shared context")
	}
	if len(second.contexts) != 1 || second.contexts[0] != ctx {
		t.Fatal("second consumer did not receive the shared context")
	}
}

type fakeOperationConsumerStopper struct {
	started chan struct{}
	release chan struct{}
	calls   atomic.Int32
}

func (f *fakeOperationConsumerStopper) Stop() {
	f.calls.Add(1)
	if f.started != nil {
		close(f.started)
	}
	if f.release != nil {
		<-f.release
	}
}

func TestStopOperationConsumersCancelsRootAndWaitsForAll(t *testing.T) {
	root, cancel := context.WithCancel(context.Background())
	first := &fakeOperationConsumerStopper{started: make(chan struct{}), release: make(chan struct{})}
	second := &fakeOperationConsumerStopper{started: make(chan struct{}), release: make(chan struct{})}
	ctx, cancelDeadline := context.WithTimeout(context.Background(), time.Second)
	defer cancelDeadline()
	done := make(chan error, 1)

	go func() {
		done <- stopOperationConsumers(ctx, cancel, first, second)
	}()
	select {
	case <-root.Done():
	case <-time.After(time.Second):
		t.Fatal("shared operation context was not cancelled")
	}
	select {
	case <-first.started:
	case <-time.After(time.Second):
		t.Fatal("first consumer Stop was not called")
	}
	select {
	case <-second.started:
	case <-time.After(time.Second):
		t.Fatal("second consumer Stop was not called concurrently")
	}
	close(first.release)
	close(second.release)
	if err := <-done; err != nil {
		t.Fatalf("stop consumers: %v", err)
	}
	if first.calls.Load() != 1 || second.calls.Load() != 1 {
		t.Fatalf("stop calls first=%d second=%d", first.calls.Load(), second.calls.Load())
	}
}

func TestStopOperationConsumersReturnsDeadlineWhenConsumerBlocks(t *testing.T) {
	consumer := &fakeOperationConsumerStopper{release: make(chan struct{})}
	ctx, cancelDeadline := context.WithTimeout(context.Background(), 20*time.Millisecond)
	defer cancelDeadline()

	err := stopOperationConsumers(ctx, func() {}, consumer)
	if !errors.Is(err, context.DeadlineExceeded) {
		t.Fatalf("error=%v, want deadline exceeded", err)
	}
	close(consumer.release)
}
