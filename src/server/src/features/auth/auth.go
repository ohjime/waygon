// Package auth owns the two Keycloak client registrations and application sessions.
// The browser and phone only receive opaque, host-only cookies.
package auth

import (
	"context"
	"crypto/aes"
	"crypto/cipher"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"time"

	"github.com/coreos/go-oidc/v3/oidc"
	"golang.org/x/oauth2"
	"golang.org/x/time/rate"
)

const (
	AdminRole  = "Dispatcher Admin"
	DriverRole = "Driver"
	realm      = "/realms/waygon"
	protocol   = realm + "/protocol/openid-connect"
)

type Config struct {
	DispatchOrigin string
	AuthOrigin     string
	// Inside the private Compose network use the service address. The signed issuer
	// must still match the public URL exactly.
	KeycloakOrigin string
	SessionKey     string
}

type client struct {
	oauth2.Config
	verifier   *oidc.IDTokenVerifier
	permission string
	role       string
}

var ErrDisabled = errors.New("account unavailable")

type Service struct {
	allow            func(context.Context, *sql.Tx, User) (bool, error)
	renewals         sync.Map // digest -> *renewal, only while refreshing or backing off
	db               *sql.DB
	config           Config
	dispatch, driver client
	http             *http.Client
	deviceStarts     *rate.Limiter
	seal             cipher.AEAD
	secure           bool
}

type User struct {
	Subject  string `json:"-"` // Stable Keycloak identity, never taken from a client.
	Username string `json:"username"`
	Role     string `json:"role"`
}

func validOrigin(origin string) bool {
	u, err := url.Parse(origin)
	return err == nil && u.Hostname() != "" && u.User == nil && origin == u.Scheme+"://"+u.Host &&
		(u.Scheme == "https" || u.Scheme == "http" && u.Hostname() == "127.0.0.1")
}

func New(db *sql.DB, cfg Config) (*Service, error) {
	if !validOrigin(cfg.DispatchOrigin) || !validOrigin(cfg.AuthOrigin) ||
		(!validOrigin(cfg.KeycloakOrigin) && cfg.KeycloakOrigin != "http://keycloak:8080") {
		return nil, errors.New("invalid Waygon or Keycloak origin")
	}
	key, err := hex.DecodeString(cfg.SessionKey)
	if err != nil || len(key) != 32 {
		return nil, errors.New("SESSION_KEY must be 32 random bytes encoded in hex")
	}
	block, err := aes.NewCipher(key)
	if err != nil {
		return nil, err
	}
	seal, err := cipher.NewGCMWithRandomNonce(block)
	if err != nil {
		return nil, err
	}
	hc := &http.Client{Timeout: 6 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error {
		return http.ErrUseLastResponse
	}}
	issuer := cfg.AuthOrigin + realm
	keys := oidc.NewRemoteKeySet(oidc.ClientContext(context.Background(), hc), cfg.KeycloakOrigin+protocol+"/certs")
	registration := func(id, permission, role string) client {
		return client{
			Config: oauth2.Config{
				ClientID: id,
				Endpoint: oauth2.Endpoint{
					AuthURL:       cfg.AuthOrigin + protocol + "/auth",
					TokenURL:      cfg.KeycloakOrigin + protocol + "/token",
					DeviceAuthURL: cfg.KeycloakOrigin + protocol + "/auth/device",
					AuthStyle:     oauth2.AuthStyleInParams,
				},
				Scopes: []string{oidc.ScopeOpenID, "profile"},
			},
			verifier:   oidc.NewVerifier(issuer, keys, &oidc.Config{ClientID: id, SupportedSigningAlgs: []string{oidc.RS256}}),
			permission: permission, role: role,
		}
	}
	s := &Service{db: db, config: cfg, http: hc, seal: seal,
		// Limit creation of pending device sessions on the single Keycloak instance.
		deviceStarts: rate.NewLimiter(2, 20),
		secure:       strings.HasPrefix(cfg.DispatchOrigin, "https://"),
		dispatch:     registration("dispatch", "dispatch-admin", AdminRole),
		driver:       registration("driver", "driver", DriverRole)}
	s.dispatch.RedirectURL = cfg.DispatchOrigin + "/auth/callback"
	// Approved Driver devices can outlast the browser SSO session. The
	// offline grant stays encrypted on this server and is never sent to JS.
	s.driver.Scopes = append(s.driver.Scopes, "offline_access")
	return s, nil
}

func (s *Service) Register(mux *http.ServeMux, allow func(context.Context, *sql.Tx, User) (bool, error)) {
	s.allow = allow
	mux.HandleFunc("GET /auth/login", s.login)
	mux.HandleFunc("GET /auth/callback", s.callback)
	mux.HandleFunc("POST /api/auth/device", s.startDevice)
	mux.HandleFunc("POST /api/auth/device/poll", s.pollDevice)
	mux.HandleFunc("POST /api/auth/logout", s.logout)
	mux.HandleFunc("GET /api/auth/session", func(w http.ResponseWriter, r *http.Request) {
		user, err := s.current(r, w)
		switch {
		case err == nil:
			reply(w, map[string]User{"user": user})
		case errors.Is(err, ErrDisabled):
			http.Error(w, "account unavailable", http.StatusForbidden)
		case errors.Is(err, sql.ErrNoRows):
			http.Error(w, "sign in required", http.StatusUnauthorized)
		default:
			unavailable(w)
		}
	})
}

func reply(w http.ResponseWriter, data any) {
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(data)
}

func unavailable(w http.ResponseWriter) {
	http.Error(w, "authentication unavailable", http.StatusServiceUnavailable)
}

func (s *Service) oauthContext(ctx context.Context) context.Context {
	return context.WithValue(ctx, oauth2.HTTPClient, s.http)
}
