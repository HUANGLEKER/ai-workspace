package middleware

import (
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/gin-gonic/gin"

	"github.com/aiworkspace/backend/internal/config"
)

type staticAuthStateProvider struct{ state AuthState }

func (p staticAuthStateProvider) GetAuthState(_ int64) (AuthState, error) { return p.state, nil }

func TestJWTAuthRejectsStaleAuthEpoch(t *testing.T) {
	gin.SetMode(gin.TestMode)
	config.Global = &config.Config{JWT: config.JWTConfig{Secret: "test-secret", Expire: 3600}}
	SetAuthStateProvider(staticAuthStateProvider{state: AuthState{
		UserID: 7, Enabled: true, AuthEpoch: 3, Roles: []string{"ROLE_ADMIN"},
	}})
	t.Cleanup(func() { SetAuthStateProvider(nil) })
	token, err := GenerateToken(7, "alice", 2)
	if err != nil {
		t.Fatalf("generate token: %v", err)
	}

	router := gin.New()
	router.GET("/protected", JWTAuth(), func(c *gin.Context) { c.Status(http.StatusNoContent) })
	req := httptest.NewRequest(http.MethodGet, "/protected", nil)
	req.Header.Set("Authorization", "Bearer "+token)
	resp := httptest.NewRecorder()
	router.ServeHTTP(resp, req)
	if resp.Code == http.StatusNoContent {
		t.Fatal("stale auth epoch was accepted")
	}
}
