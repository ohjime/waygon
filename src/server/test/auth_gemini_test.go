package server_test

import (
	"bytes"
	"crypto/rand"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"testing"

	"evertransit.local/server/src/app"
	"evertransit.local/server/src/features/auth"
)

func TestGeminiSessionExpiry(t *testing.T) {
	db, err := app.OpenDatabase(filepath.Join(t.TempDir(), "db"))
	if err != nil {
		t.Fatalf("openStore: %v", err)
	}
	defer db.Close()

	email := "sample@example.test"
	password := rand.Text()
	if err := auth.SeedAdmin(db, email, password); err != nil {
		t.Fatalf("seedAdmin: %v", err)
	}

	h := app.New(db, "")

	body, err := json.Marshal(map[string]string{
		"email":    email,
		"password": password,
	})
	if err != nil {
		t.Fatalf("marshal login payload: %v", err)
	}

	loginReq := httptest.NewRequest(http.MethodPost, "/api/auth/login", bytes.NewReader(body))
	loginReq.Header.Set("Content-Type", "application/json")
	loginRec := httptest.NewRecorder()
	h.ServeHTTP(loginRec, loginReq)

	if loginRec.Code != http.StatusOK {
		t.Fatalf("POST /api/auth/login status = %d, want %d", loginRec.Code, http.StatusOK)
	}
	cookies := loginRec.Result().Cookies()
	if len(cookies) != 1 {
		t.Fatalf("POST /api/auth/login cookies = %d, want 1", len(cookies))
	}
	cookie := cookies[0]

	sessionReq := httptest.NewRequest(http.MethodGet, "/api/auth/session", nil)
	sessionReq.AddCookie(cookie)
	sessionRec := httptest.NewRecorder()
	h.ServeHTTP(sessionRec, sessionReq)
	if sessionRec.Code != http.StatusOK {
		t.Fatalf("GET /api/auth/session before expiry status = %d, want %d", sessionRec.Code, http.StatusOK)
	}

	if _, err := db.Exec("UPDATE sessions SET expires_at = 0"); err != nil {
		t.Fatalf("expire sessions: %v", err)
	}

	expired := httptest.NewRecorder()
	h.ServeHTTP(expired, sessionReq)
	if expired.Code != http.StatusUnauthorized {
		t.Fatalf("expired session returned %d", expired.Code)
	}
}
