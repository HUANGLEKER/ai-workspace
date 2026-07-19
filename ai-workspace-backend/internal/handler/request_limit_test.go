package handler

import (
	"io"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"
)

func TestLimitMultipartBodyRejectsOversizedRequest(t *testing.T) {
	gin.SetMode(gin.TestMode)
	w := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(w)
	c.Request = httptest.NewRequest("POST", "/upload", strings.NewReader(strings.Repeat("x", (2<<20)+1)))
	limitMultipartBody(c, 1)
	if _, err := io.ReadAll(c.Request.Body); err == nil {
		t.Fatal("超过文件上限与 multipart 预留空间的请求应被拒绝")
	}
}

func TestLimitMultipartBodyUsesSafeDefault(t *testing.T) {
	w := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(w)
	c.Request = httptest.NewRequest("POST", "/upload", strings.NewReader("ok"))
	limitMultipartBody(c, 0)
	if _, err := io.ReadAll(c.Request.Body); err != nil {
		t.Fatalf("默认限制不应拒绝小请求: %v", err)
	}
}
