package database

import (
	"bytes"
	"context"
	"errors"
	"gorm.io/gorm"
	"log"
	"strings"
	"testing"
	"time"
)

func TestQueryLogRedaction(t *testing.T) {
	var buf bytes.Buffer
	l := newQueryLogger(log.New(&buf, "", 0)).(queryLogger)
	ctx := context.Background()
	query, args := l.ParamsFilter(ctx, "SELECT $1", "SECRET")
	if len(args) > 0 {
		t.Fatal("parameters leaked")
	}
	fc := func() (string, int64) { return query, 1 }
	l.Trace(ctx, time.Now(), fc, nil)
	l.Trace(ctx, time.Now(), fc, gorm.ErrRecordNotFound)
	if buf.Len() != 0 {
		t.Fatal(buf.String())
	}
	l.Trace(ctx, time.Now().Add(-time.Second), fc, nil)
	l.Trace(ctx, time.Now(), fc, errors.New("SECRET"))
	if strings.Contains(buf.String(), "SECRET") || strings.Count(buf.String(), "SELECT") != 2 {
		t.Fatal(buf.String())
	}
}
