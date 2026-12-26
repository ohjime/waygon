package server_test

import (
	"crypto/rand"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"

	"evertransit.local/server/src/app"
	"evertransit.local/server/src/features/auth"
)

func TestClaudeLoginThrottle(t *testing.T) {
	email, password := "demo@example.test", rand.Text()

	db, err := app.OpenDatabase(filepath.Join(t.TempDir(), "local.db"))
	if err != nil {
		t.Fatalf("openStore: %v", err)
	}
	defer db.Close()
	if err := auth.SeedAdmin(db, email, password); err != nil {
		t.Fatalf("seedAdmin: %v", err)
	}
	h := app.New(db, "")

	login := func(remoteAddr, pw string) *httptest.ResponseRecorder {
		t.Helper()
		body, err := json.Marshal(map[string]string{"email": email, "password": pw})
		if err != nil {
			t.Fatalf("marshal: %v", err)
		}
		req := httptest.NewRequest(http.MethodPost, "/api/auth/login", strings.NewReader(string(body)))
		req.Header.Set("Content-Type", "application/json")
		req.RemoteAddr = remoteAddr
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		return rec
	}

	const blocked, other = "192.0.2.10:40000", "198.51.100.20:40000"

	for i := 1; i <= 5; i++ {
		if rec := login(blocked, "wrong-password"); rec.Code != http.StatusUnauthorized {
			t.Fatalf("attempt %d: got %d, want 401; body: %s", i, rec.Code, rec.Body)
		}
	}

	rec := login(blocked, "wrong-password")
	if rec.Code != http.StatusTooManyRequests {
		t.Fatalf("attempt 6: got %d, want 429; body: %s", rec.Code, rec.Body)
	}
	if rec.Header().Get("Retry-After") == "" {
		t.Error("attempt 6: missing Retry-After header")
	}

	if rec := login(other, password); rec.Code != http.StatusOK {
		t.Fatalf("valid login from other IP: got %d, want 200; body: %s", rec.Code, rec.Body)
	}
}
