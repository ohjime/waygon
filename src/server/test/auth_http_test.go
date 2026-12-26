package server_test

import (
	"crypto/rand"
	"crypto/rsa"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"net/http"
	"net/http/cookiejar"
	"net/http/httptest"
	"net/url"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/go-jose/go-jose/v4"
	"github.com/go-jose/go-jose/v4/jwt"
	"github.com/ohjime/waygon/src/server/src/app"
	"github.com/ohjime/waygon/src/server/src/features/auth"
	"golang.org/x/oauth2"
)

// A test-only issuer signs known claims. All requests still use the real Go
// callback, verifier, encrypted session store and logout handler.
type testIssuer struct {
	origin, key, role, client, nonce, challenge string
	badNonce, badAudience, expired, wrongIssuer bool
	exchanges, refreshes, logouts               atomic.Int64
	lifetime                                    time.Duration
}

func newIssuer(t *testing.T) *testIssuer {
	t.Helper()
	key, err := rsa.GenerateKey(rand.Reader, 2048)
	if err != nil {
		t.Fatal(err)
	}
	signer, err := jose.NewSigner(jose.SigningKey{Algorithm: jose.RS256, Key: key}, nil)
	if err != nil {
		t.Fatal(err)
	}
	buf := make([]byte, 32)
	rand.Read(buf)
	i := &testIssuer{role: "dispatch-admin", client: "dispatch", key: hex.EncodeToString(buf), lifetime: time.Minute}
	mux := http.NewServeMux()
	const base = "/realms/waygon/protocol/openid-connect/"
	mux.HandleFunc("GET "+base+"certs", func(w http.ResponseWriter, r *http.Request) {
		json.NewEncoder(w).Encode(jose.JSONWebKeySet{Keys: []jose.JSONWebKey{{Key: &key.PublicKey, Use: "sig", Algorithm: "RS256"}}})
	})
	mux.HandleFunc("POST "+base+"token", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		switch r.FormValue("grant_type") {
		case "authorization_code":
			if r.FormValue("code") != "accepted" || oauth2.S256ChallengeFromVerifier(r.FormValue("code_verifier")) != i.challenge {
				http.Error(w, "invalid code", 400)
				return
			}
			i.exchanges.Add(1)
		case "refresh_token":
			if r.FormValue("refresh_token") != "opaque" {
				http.Error(w, "invalid refresh", 400)
				return
			}
			i.refreshes.Add(1)
		default:
			http.Error(w, "unsupported", 400)
			return
		}
		issuer := i.origin + "/realms/waygon"
		audience, nonce, expiry := i.client, i.nonce, time.Now().Add(i.lifetime)
		if i.wrongIssuer {
			issuer = "https://wrong.example.test"
		}
		if i.badAudience {
			audience = "driver"
		}
		if i.badNonce {
			nonce = "other"
		}
		if i.expired {
			expiry = time.Now().Add(-time.Minute)
		}
		if i.refreshes.Load() > 0 {
			expiry = time.Now().Add(time.Minute)
		}
		token, err := jwt.Signed(signer).Claims(map[string]any{
			"sub": "subject-1", "iss": issuer, "aud": audience, "azp": i.client, "exp": expiry.Unix(), "iat": time.Now().Unix(),
			"preferred_username": "dispatch", "waygon_roles": []string{i.role}, "nonce": nonce,
		}).Serialize()
		if err != nil {
			t.Error(err)
			w.WriteHeader(500)
			return
		}
		json.NewEncoder(w).Encode(map[string]any{"id_token": token, "access_token": "access", "refresh_token": "opaque", "expires_in": 300, "token_type": "Bearer"})
	})
	mux.HandleFunc("POST "+base+"logout", func(w http.ResponseWriter, r *http.Request) {
		if r.FormValue("id_token_hint") == "" || r.URL.RawQuery != "" {
			t.Error("logout missing token or leaked query")
		}
		i.logouts.Add(1)
		http.Redirect(w, r, "http://127.0.0.1:8190/", 303)
	})
	server := httptest.NewServer(mux)
	i.origin = server.URL
	t.Cleanup(server.Close)
	return i
}

func testApp(t *testing.T, db *sql.DB, i *testIssuer, examples bool) http.Handler {
	t.Helper()
	a, err := auth.New(db, auth.Config{DispatchOrigin: "http://127.0.0.1:8190", AuthOrigin: i.origin, KeycloakOrigin: i.origin, SessionKey: i.key})
	if err != nil {
		t.Fatal(err)
	}
	return app.New(db, "", a, examples)
}

func noRedirect(_ *http.Request, _ []*http.Request) error { return http.ErrUseLastResponse }

func callHTTP(t *testing.T, c *http.Client, method, target string, want int) *http.Response {
	t.Helper()
	req, err := http.NewRequest(method, target, nil)
	if err != nil {
		t.Fatal(err)
	}
	if method == "POST" {
		req.Header.Set("Content-Type", "application/json")
	}
	res, err := c.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	res.Body.Close()
	if res.StatusCode != want {
		t.Fatalf("%s %s got %d want %d", method, req.URL.Path, res.StatusCode, want)
	}
	return res
}

func (i *testIssuer) begin(t *testing.T, client *http.Client, base string) string {
	t.Helper()
	client.CheckRedirect = noRedirect
	login := callHTTP(t, client, "GET", base+"/auth/login", 303)
	location, err := login.Location()
	if err != nil {
		t.Fatal(err)
	}
	q := location.Query()
	i.nonce = q.Get("nonce")
	i.challenge = q.Get("code_challenge")
	if q.Get("nonce") == "" || q.Get("state") == "" || q.Get("code_challenge_method") != "S256" || q.Get("client_id") != "dispatch" || q.Get("redirect_uri") != "http://127.0.0.1:8190/auth/callback" {
		t.Fatal("invalid browser authorization request")
	}
	return base + "/auth/callback?code=accepted&state=" + url.QueryEscape(q.Get("state"))
}

func (i *testIssuer) authenticate(t *testing.T, client *http.Client, base string) *http.Cookie {
	t.Helper()
	cb := i.begin(t, client, base)
	login := callHTTP(t, client, "GET", cb, 303)
	if login.Header.Get("Location") != "http://127.0.0.1:8190/" {
		t.Fatal("unexpected callback destination")
	}
	for _, c := range login.Cookies() {
		if c.Name == "waygon_session" && c.HttpOnly && c.MaxAge > 0 && c.SameSite == http.SameSiteLaxMode && c.Path == "/" {
			return c
		}
	}
	t.Fatal("missing protected session")
	return nil
}

func TestDispatchSession(t *testing.T) {
	db := testDatabase(t)
	i := newIssuer(t)
	s := httptest.NewServer(testApp(t, db, i, false))
	defer func() { s.Close() }()
	c := s.Client()
	c.Jar, _ = cookiejar.New(nil)
	get := func(path string, status int) { callHTTP(t, c, "GET", s.URL+path, status) }
	get("/api/health", 200)
	get("/api/auth/session", 401)
	get("/api/examples/nearby", 404)
	callHTTP(t, c, "POST", s.URL+"/api/auth/login", 404)
	cb := i.begin(t, c, s.URL)
	get("/auth/callback?state=wrong&code=accepted", 400)
	callHTTP(t, c, "GET", cb, 303)
	callHTTP(t, c, "GET", cb, 400)
	if i.exchanges.Load() != 1 {
		t.Fatal("bad state or replay reached token exchange")
	}
	old := i.authenticate(t, c, s.URL)
	s.Close()
	s = httptest.NewServer(testApp(t, db, i, false))
	get("/api/auth/session", 200)
	get("/api/examples/greeting", 404)
	callHTTP(t, c, "POST", s.URL+"/api/auth/logout", 204)
	if i.logouts.Load() != 1 {
		t.Fatal("SSO was not ended")
	}
	u, _ := url.Parse(s.URL)
	if len(c.Jar.Cookies(u)) != 0 {
		t.Fatal("logout retained a cookie")
	}
	c.Jar.SetCookies(u, []*http.Cookie{old})
	get("/api/auth/session", 401)
	i.authenticate(t, c, s.URL)
	if _, err := db.Exec("UPDATE waygon_sessions SET expires_at=0"); err != nil {
		t.Fatal(err)
	}
	get("/api/auth/session", 401)
}

func TestRejectInvalidIdentity(t *testing.T) {
	db := testDatabase(t)
	for _, failure := range []string{"nonce", "audience", "issuer", "expiry", "driver", "client"} {
		t.Run(failure, func(t *testing.T) {
			i := newIssuer(t)
			switch failure {
			case "nonce":
				i.badNonce = true
			case "audience":
				i.badAudience = true
			case "issuer":
				i.wrongIssuer = true
			case "expiry":
				i.expired = true
			case "driver":
				i.role = "driver"
			case "client":
				i.client = "other"
			}
			s := httptest.NewServer(testApp(t, db, i, false))
			defer s.Close()
			c := s.Client()
			c.Jar, _ = cookiejar.New(nil)
			result := callHTTP(t, c, "GET", i.begin(t, c, s.URL), 303)
			if !strings.HasSuffix(result.Header.Get("Location"), "login=denied") {
				t.Fatal("invalid identity accepted")
			}
			callHTTP(t, c, "GET", s.URL+"/api/auth/session", 401)
		})
	}
}

func TestRefreshAndCrossSiteProtection(t *testing.T) {
	i := newIssuer(t)
	i.lifetime = 10 * time.Second
	db := testDatabase(t)
	h := testApp(t, db, i, false)
	s := httptest.NewServer(h)
	defer s.Close()
	c := s.Client()
	c.Jar, _ = cookiejar.New(nil)
	i.authenticate(t, c, s.URL)
	for range 2 {
		callHTTP(t, c, "GET", s.URL+"/api/auth/session", 200)
	}
	if i.refreshes.Load() != 1 {
		t.Fatal("expected one refresh")
	}
	var ciphertext []byte
	if err := db.QueryRow("SELECT sealed_grant FROM waygon_sessions").Scan(&ciphertext); err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(ciphertext), "opaque") || len(ciphertext) < 32 {
		t.Fatal("session storage invalid")
	}
	for _, path := range []string{"/api/auth/logout", "/api/auth/device", "/api/auth/device/poll"} {
		r := httptest.NewRequest("POST", "https://dispatch.example.test"+path, nil)
		r.Header.Set("Origin", "https://elsewhere.example.test")
		r.Header.Set("Sec-Fetch-Site", "cross-site")
		w := httptest.NewRecorder()
		h.ServeHTTP(w, r)
		if w.Code != 403 {
			t.Errorf("%s allowed a cross-site request", path)
		}
	}
}
