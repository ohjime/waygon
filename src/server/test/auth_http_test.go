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
	subject, username                           string
	origin, key, role, client, nonce, challenge string
	badNonce, badAudience, expired, wrongIssuer bool
	exchanges, refreshes, logouts               atomic.Int64
	revocations                                 atomic.Int64
	noOffline                                   bool
	lifetime                                    time.Duration
	refreshGate                                 chan struct{}
	noKeys                                      atomic.Bool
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
	i := &testIssuer{subject: "subject-1", username: "dispatch", role: "dispatch-admin", client: "dispatch", key: hex.EncodeToString(buf), lifetime: time.Minute}
	mux := http.NewServeMux()
	const base = "/realms/waygon/protocol/openid-connect/"
	mux.HandleFunc("GET "+base+"certs", func(w http.ResponseWriter, r *http.Request) {
		if i.noKeys.Load() {
			http.Error(w, "offline", 503)
			return
		}
		json.NewEncoder(w).Encode(jose.JSONWebKeySet{Keys: []jose.JSONWebKey{{Key: &key.PublicKey, Use: "sig", Algorithm: "RS256"}}})
	})
	mux.HandleFunc("POST "+base+"auth/device", func(w http.ResponseWriter, r *http.Request) {
		if r.FormValue("client_id") != "driver" || r.FormValue("scope") != "openid profile offline_access" {
			t.Error("expected Driver-only offline approval")
		}
		w.Header().Set("Content-Type", "application/json")
		json.NewEncoder(w).Encode(map[string]any{"verification_uri": i.origin + "/realms/waygon/device", "user_code": "SAMPLE", "device_code": "device", "expires_in": 60, "interval": 5})
	})
	mux.HandleFunc("POST "+base+"token", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		switch r.FormValue("grant_type") {
		case "urn:ietf:params:oauth:grant-type:device_code":
			if r.FormValue("device_code") != "device" || i.client != "driver" {
				w.WriteHeader(400)
				return
			}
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
			if i.refreshGate != nil {
				<-i.refreshGate
			}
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
			"sub": i.subject, "iss": issuer, "aud": audience, "azp": i.client, "exp": expiry.Unix(), "iat": time.Now().Unix(),
			"preferred_username": i.username, "waygon_roles": []string{i.role}, "nonce": nonce,
		}).Serialize()
		if err != nil {
			t.Error(err)
			w.WriteHeader(500)
			return
		}
		scope := "openid profile"
		if i.client == "driver" && !i.noOffline {
			scope += " offline_access"
		}
		json.NewEncoder(w).Encode(map[string]any{"id_token": token, "access_token": "access", "refresh_token": "opaque", "expires_in": 300, "token_type": "Bearer", "scope": scope})
	})
	mux.HandleFunc("POST "+base+"revoke", func(w http.ResponseWriter, r *http.Request) {
		if i.client != "driver" || r.FormValue("client_id") != "driver" || r.FormValue("token_type_hint") != "refresh_token" ||
			r.FormValue("token") != "opaque" || r.URL.RawQuery != "" {
			t.Error("invalid Driver revocation")
		}
		i.revocations.Add(1)
		w.WriteHeader(http.StatusOK)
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
	if strings.Contains(q.Get("scope"), "offline_access") {
		t.Fatal("Dispatch requested Driver-only access")
	}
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

func foreground(t *testing.T, c *http.Client, base string, want int) *http.Cookie {
	t.Helper()
	req, err := http.NewRequest(http.MethodGet, base+"/api/auth/session", nil)
	if err != nil {
		t.Fatal(err)
	}
	req.Header.Set("Waygon-Driver-Activity", "foreground")
	res, err := c.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	if res.StatusCode != want {
		t.Fatalf("foreground got %d want %d", res.StatusCode, want)
	}
	for _, cookie := range res.Cookies() {
		if cookie.Name == "waygon_session" && cookie.MaxAge > 0 {
			return cookie
		}
	}
	return nil
}

func TestDriverSessionInactivity(t *testing.T) {
	db := testDatabase(t)
	i := newIssuer(t)
	i.client, i.role, i.username = "driver", "driver", "driver"
	i.lifetime = 10 * time.Second // Force a silent token refresh on the first read.
	s := httptest.NewServer(testApp(t, db, i, false))
	defer func() { s.Close() }()
	c := s.Client()
	c.Jar, _ = cookiejar.New(nil)
	const week = 7 * 24 * 60 * 60
	approve := func() *http.Cookie {
		t.Helper()
		callHTTP(t, c, "POST", s.URL+"/api/auth/device", 200)
		res := callHTTP(t, c, "POST", s.URL+"/api/auth/device/poll", 200)
		for _, cookie := range res.Cookies() {
			if cookie.Name == "waygon_session" && cookie.HttpOnly && cookie.MaxAge == week {
				return cookie
			}
		}
		t.Fatal("Driver approval did not set a one-week session")
		return nil
	}
	deadline := func() int64 {
		var end int64
		if err := db.QueryRow("SELECT expires_at FROM waygon_sessions").Scan(&end); err != nil {
			t.Fatal(err)
		}
		return end
	}
	setDeadline := func(end int64) {
		if _, err := db.Exec("UPDATE waygon_sessions SET expires_at=$1", end); err != nil {
			t.Fatal(err)
		}
	}
	first := approve()
	if remaining := deadline() - time.Now().Unix(); remaining < week-3 || remaining > week {
		t.Fatal("wrong initial server-side lifetime")
	}
	almostIdle := time.Now().Add(time.Hour).Unix()
	setDeadline(almostIdle)
	// A process restart and a normal authenticated work read refresh the
	// short Keycloak token but do not count as foreground user activity.
	s.Close()
	s = httptest.NewServer(testApp(t, db, i, false))
	callHTTP(t, c, "GET", s.URL+"/api/auth/session", 200)
	callHTTP(t, c, "GET", s.URL+workPath, 200)
	if deadline() != almostIdle || i.refreshes.Load() != 1 {
		t.Fatal("passive requests extended the deadline or lost token renewal")
	}
	for range 2 {
		setDeadline(almostIdle)
		fresh := foreground(t, c, s.URL, 200)
		if fresh == nil || !fresh.HttpOnly || fresh.Value != first.Value || fresh.MaxAge != week {
			t.Fatal("foreground check did not renew the protected cookie")
		}
		if remaining := deadline() - time.Now().Unix(); remaining < week-3 || remaining > week {
			t.Fatal("foreground check did not renew the server deadline")
		}
	}
	setDeadline(time.Now().Unix())
	if foreground(t, c, s.URL, 401) != nil || deadline() > time.Now().Unix() {
		t.Fatal("expired session revived")
	}
	callHTTP(t, c, "GET", s.URL+workPath, 401)
	approve()
	callHTTP(t, c, "POST", s.URL+"/api/auth/logout", 204)
	if i.revocations.Load() != 1 || i.logouts.Load() != 1 {
		t.Fatal("Driver logout must retire offline and browser access")
	}
	foreground(t, c, s.URL, 401)
}

func TestDriverWithoutOfflineGrantRetainsShortSession(t *testing.T) {
	db := testDatabase(t)
	i := newIssuer(t)
	i.client, i.role, i.username, i.noOffline = "driver", "driver", "driver", true
	s := httptest.NewServer(testApp(t, db, i, false))
	defer s.Close()
	c := s.Client()
	c.Jar, _ = cookiejar.New(nil)
	callHTTP(t, c, "POST", s.URL+"/api/auth/device", 200)
	res := callHTTP(t, c, "POST", s.URL+"/api/auth/device/poll", 200)
	for _, cookie := range res.Cookies() {
		if cookie.Name == "waygon_session" && cookie.MaxAge != 8*60*60 {
			t.Fatal("unapproved offline access")
		}
	}
	if foreground(t, c, s.URL, 200) != nil {
		t.Fatal("ordinary grant gained a rolling lifetime")
	}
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
	if old.MaxAge != 8*60*60 {
		t.Fatal("Dispatch lifetime changed")
	}
	if cookie := foreground(t, c, s.URL, 200); cookie != nil {
		t.Fatal("Driver app header extended a Dispatch session")
	}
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
	for _, path := range []string{"/api/auth/logout", "/api/auth/device", "/api/auth/device/poll", "/api/dispatch/rides", "/api/driver/presence"} {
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

func TestSlowRenewalDoesNotHoldConnections(t *testing.T) {
	i := newIssuer(t)
	i.lifetime = 10 * time.Second
	i.refreshGate = make(chan struct{})
	db := testDatabase(t)
	db.SetMaxOpenConns(2)
	s := httptest.NewServer(testApp(t, db, i, false))
	defer s.Close()
	c := s.Client()
	c.Jar, _ = cookiejar.New(nil)
	i.authenticate(t, c, s.URL)
	results := make(chan int, 12)
	for range cap(results) {
		go func() {
			r, err := c.Get(s.URL + "/api/auth/session")
			if err != nil {
				results <- 0
				return
			}
			r.Body.Close()
			results <- r.StatusCode
		}()
	}
	for n := 0; n < 100 && i.refreshes.Load() == 0; n++ {
		time.Sleep(10 * time.Millisecond)
	}
	probe := http.Client{Timeout: time.Second}
	resp, err := probe.Get(s.URL + "/api/health")
	if err != nil {
		close(i.refreshGate)
		t.Fatal(err)
	}
	resp.Body.Close()
	if i.refreshes.Load() != 1 {
		close(i.refreshGate)
		t.Fatal("expected a single renewal")
	}
	// Logout while the upstream refresh is blocked. An old response cannot
	// resurrect the session or authorize any waiting tab.
	req, _ := http.NewRequest("POST", s.URL+"/api/auth/logout", strings.NewReader("{}"))
	req.Header.Set("Content-Type", "application/json")
	logoutClient := http.Client{Jar: c.Jar, Timeout: time.Second * 3}
	r, err := logoutClient.Do(req)
	close(i.refreshGate)
	if err != nil {
		t.Fatal(err)
	}
	r.Body.Close()
	for range cap(results) {
		if got := <-results; got != 401 {
			t.Fatalf("expired request status %d", got)
		}
	}
}

func TestRenewalWaitsForIdentityKeys(t *testing.T) {
	i := newIssuer(t)
	i.lifetime = 10 * time.Second
	db := testDatabase(t)
	first := httptest.NewServer(testApp(t, db, i, false))
	defer first.Close()
	c := first.Client()
	c.Jar, _ = cookiejar.New(nil)
	i.authenticate(t, c, first.URL)
	i.noKeys.Store(true)
	// A restarted API has no cached JWKS.
	restart := httptest.NewServer(testApp(t, db, i, false))
	defer restart.Close()
	callHTTP(t, c, "GET", restart.URL+"/api/auth/session", 503)
	var count int
	if db.QueryRow("SELECT count(*) FROM waygon_sessions").Scan(&count) != nil || count != 1 {
		t.Fatal("temporary failure revoked the session")
	}
	i.noKeys.Store(false)
	ready := httptest.NewServer(testApp(t, db, i, false))
	defer ready.Close()
	callHTTP(t, c, "GET", ready.URL+"/api/auth/session", 200)
}
