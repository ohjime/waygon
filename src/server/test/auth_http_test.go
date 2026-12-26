package server_test

import (
	"crypto/rand"
	"encoding/json"
	"io"
	"net/http"
	"net/http/cookiejar"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"evertransit.local/server/src/app"
	"evertransit.local/server/src/features/auth"
)

func TestDispatcherHTTP(t *testing.T) {
	const email = "dispatcher@example.test"
	const login = "/api/auth/login"
	const session = "/api/auth/session"
	password := rand.Text()
	file := filepath.Join(t.TempDir(), "test.db")
	start := func(seed bool) (*httptest.Server, func()) {
		t.Helper()
		db, err := app.OpenDatabase(file)
		if err != nil {
			t.Fatal(err)
		}
		if seed {
			if err := auth.SeedAdmin(db, email, password); err != nil {
				db.Close()
				t.Fatal(err)
			}
		}
		s := httptest.NewServer(app.New(db, ""))
		return s, func() { s.Close(); db.Close() }
	}
	s, stop := start(true)
	defer func() { stop() }()
	restart := func() {
		stop()
		s, stop = start(false)
	}

	client := &http.Client{Timeout: 5 * time.Second}
	client.CheckRedirect = func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }
	client.Jar, _ = cookiejar.New(nil)
	call := func(path, body string, status int) (*http.Response, string) {
		t.Helper()
		var res *http.Response
		var err error
		if body == "" {
			res, err = client.Get(s.URL + path)
		} else {
			res, err = client.Post(s.URL+path, "application/json", strings.NewReader(body))
		}
		if err != nil {
			t.Fatal(err)
		}
		defer res.Body.Close()
		if res.StatusCode != status {
			t.Fatalf("%s: got %d, want %d", path, res.StatusCode, status)
		}
		data, err := io.ReadAll(res.Body)
		if err != nil {
			t.Fatal(err)
		}
		return res, string(data)
	}
	assertUser := func(body string) {
		t.Helper()
		var payload struct{ User struct{ Email, Role string } }
		if json.Unmarshal([]byte(body), &payload) != nil || payload.User.Email != email || payload.User.Role != "Dispatcher Admin" || strings.Contains(body, password) {
			t.Fatal("unexpected dispatcher identity or secret in response")
		}
	}

	call(session, "", 401)
	call(login, `{"email":`, 400)
	_, wrong := call(login, `{"email":"dispatcher@example.test","password":"incorrect-password"}`, 401)
	_, unknown := call(login, `{"email":"other@example.test","password":"incorrect-password"}`, 401)
	if wrong != unknown {
		t.Fatal("login error distinguishes unknown account from wrong password")
	}
	call(session, "", 401)

	res, body := call(login, `{"email":"`+email+`","password":"`+password+`"}`, 200)
	assertUser(body)
	cookies := res.Cookies()
	if len(cookies) != 1 || !cookies[0].HttpOnly || cookies[0].Path != "/" || (cookies[0].SameSite != http.SameSiteLaxMode && cookies[0].SameSite != http.SameSiteStrictMode) {
		t.Fatal("expected one HttpOnly, same-site session cookie for the entire application")
	}
	restart()
	_, body = call(session, "", 200)
	assertUser(body)

	call("/api/auth/logout", "{}", 204)
	if len(client.Jar.Cookies(res.Request.URL)) != 0 {
		t.Fatal("logout left the cookie in the browser")
	}
	// The server must reject a previously issued cookie even after reopening the database.
	client.Jar.SetCookies(res.Request.URL, cookies)
	call(session, "", 401)
	restart()
	call(session, "", 401)
}

func TestProvisioningIsRepeatable(t *testing.T) {
	db, err := app.OpenDatabase(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	const email = "sample@example.test"
	password := rand.Text()
	for range 2 {
		if err := auth.SeedAdmin(db, email, password); err != nil {
			t.Fatal(err)
		}
	}
	if auth.SeedAdmin(db, email, rand.Text()) == nil {
		t.Fatal("existing password was replaced")
	}
	if auth.SeedAdmin(db, "other@example.test", password) == nil {
		t.Fatal("existing identity was replaced")
	}
}

func TestCrossSiteLoginIsRejected(t *testing.T) {
	db, err := app.OpenDatabase(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	req := httptest.NewRequest("POST", "https://dispatch.example.test/api/auth/login", strings.NewReader("{}"))
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Origin", "https://other.example.test")
	req.Header.Set("Sec-Fetch-Site", "cross-site")
	rec := httptest.NewRecorder()
	app.New(db, "").ServeHTTP(rec, req)
	if rec.Code != http.StatusForbidden {
		t.Fatalf("cross-site login status: %d", rec.Code)
	}
}
