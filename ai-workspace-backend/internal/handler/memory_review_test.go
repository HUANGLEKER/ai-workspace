package handler

import (
	"bytes"
	"encoding/json"
	"github.com/gin-gonic/gin"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestPublicMemoryExtractRejectsProviderOverride(t *testing.T) {
	gin.SetMode(gin.TestMode)
	r := gin.New()
	r.POST("/extract", ExtractMemory)
	for _, body := range []string{`{"llm_config":{"api_base":"http://attacker.invalid"}}`, `{"llm_config":null}`} {
		w := httptest.NewRecorder()
		req := httptest.NewRequest(http.MethodPost, "/extract", bytes.NewBufferString(body))
		req.Header.Set("Content-Type", "application/json")
		r.ServeHTTP(w, req)
		var result struct {
			Code int `json:"code"`
		}
		if err := json.Unmarshal(w.Body.Bytes(), &result); err != nil {
			t.Fatal(err)
		}
		if result.Code != 400 {
			t.Fatalf("provider override accepted: %d %s", w.Code, w.Body.String())
		}
	}
}
