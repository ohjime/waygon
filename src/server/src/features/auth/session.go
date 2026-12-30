package auth

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"database/sql"
	"encoding/json"
	"errors"
	"mime"
	"net/http"
	"net/url"
	"slices"
	"strings"
	"time"

	"golang.org/x/oauth2"
)

const sessionLife = 8 * time.Hour
const driverIdle = 7 * 24 * time.Hour

// Do not read or modify the prototype's password hashes or session table.
func Prepare(db *sql.DB) error {
	_, err := db.Exec(`CREATE TABLE IF NOT EXISTS waygon_sessions (
        digest bytea PRIMARY KEY, expires_at bigint NOT NULL, sealed_grant bytea NOT NULL
    );
    CREATE INDEX IF NOT EXISTS waygon_session_expiry ON waygon_sessions (expires_at)`)
	return err
}

type grant struct {
	User                      User
	Subject, IDToken, Refresh string
	RenewAt                   int64
	Offline                   bool
}

var verificationUnavailable = errors.New("identity signing keys unavailable")

func (c client) verify(ctx context.Context, t *oauth2.Token, nonce string) (grant, error) {
	raw, _ := t.Extra("id_token").(string)
	token, err := c.verifier.Verify(ctx, raw)
	// go-oidc v3 flattens KeySet errors to text. Only this fetch failure
	// permits another attempt. A bad signature, issuer or role revokes access.
	if err != nil && (ctx.Err() != nil || strings.HasPrefix(err.Error(), "failed to verify signature: fetching keys ")) {
		return grant{}, verificationUnavailable
	}
	if err != nil || token.Subject == "" || (nonce != "" && token.Nonce != nonce) || t.RefreshToken == "" {
		return grant{}, errors.New("invalid Keycloak identity")
	}
	var claims struct {
		Username string   `json:"preferred_username"`
		Client   string   `json:"azp"`
		Roles    []string `json:"waygon_roles"`
	}
	if token.Claims(&claims) != nil || claims.Client != c.ClientID || claims.Username == "" ||
		!slices.Contains(claims.Roles, c.permission) {
		return grant{IDToken: raw}, errors.New("missing Waygon permission")
	}
	return grant{User: User{Username: claims.Username, Role: c.role, Subject: token.Subject}, Subject: token.Subject, IDToken: raw,
		Refresh: t.RefreshToken, RenewAt: token.Expiry.Add(-15 * time.Second).Unix()}, nil
}

func (s *Service) cookieName(suffix string) string {
	if s.secure {
		return "__Host-waygon_" + suffix
	}
	return "waygon_" + suffix
}

func (s *Service) cookie(w http.ResponseWriter, name, value string, age int) {
	http.SetCookie(w, &http.Cookie{Name: s.cookieName(name), Value: value, Path: "/", MaxAge: age,
		HttpOnly: true, Secure: s.secure, SameSite: http.SameSiteLaxMode})
}

func digest(token string) []byte {
	sum := sha256.Sum256([]byte(token))
	return sum[:]
}
func (s *Service) key(r *http.Request) []byte {
	cookie, err := r.Cookie(s.cookieName("session"))
	if err != nil || cookie.Value == "" {
		return nil
	}
	return digest(cookie.Value)
}

func (s *Service) protect(g grant, key []byte) []byte {
	data, _ := json.Marshal(g)
	return s.seal.Seal(nil, nil, data, key)
}

func (s *Service) unprotect(data, key []byte) (grant, error) {
	var g grant
	clear, err := s.seal.Open(nil, nil, data, key)
	if err != nil {
		return g, err
	}
	err = json.Unmarshal(clear, &g)
	g.User.Subject = g.Subject
	return g, err
}

func (s *Service) issue(w http.ResponseWriter, r *http.Request, g grant) error {
	ctx := r.Context()
	token := rand.Text() + rand.Text()
	key := digest(token)
	now := time.Now()
	life := sessionLife
	if g.User.Role == DriverRole && g.Offline {
		life = driverIdle
	}
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if s.allow != nil {
		allowed, err := s.allow(ctx, tx, g.User)
		if err != nil {
			return err
		}
		if !allowed {
			return ErrDisabled
		}
	}
	if _, err = tx.ExecContext(ctx, "DELETE FROM waygon_sessions WHERE digest=$1 OR expires_at<=$2", s.key(r), now.Unix()); err != nil {
		return err
	}
	if _, err = tx.ExecContext(ctx, "INSERT INTO waygon_sessions(digest,expires_at,sealed_grant) VALUES($1,$2,$3)", key, now.Add(life).Unix(), s.protect(g, key)); err != nil {
		return err
	}
	if err = tx.Commit(); err != nil {
		return err
	}
	s.cookie(w, "session", token, int(life.Seconds()))
	return nil
}

// SessionDigest binds delivery registrations to the current opaque cookie.
func (s *Service) SessionDigest(r *http.Request) []byte { return s.key(r) }
func (s *Service) Current(r *http.Request) (User, error) {
	return s.current(r, nil)
}

func (s *Service) current(r *http.Request, sessionResponse http.ResponseWriter) (User, error) {
	key := s.key(r)
	if key == nil {
		return User{}, sql.ErrNoRows
	}
	ctx := r.Context()
	var data []byte
	err := s.db.QueryRowContext(ctx, "SELECT sealed_grant FROM waygon_sessions WHERE digest=$1 AND expires_at>$2", key, time.Now().Unix()).Scan(&data)
	if err != nil {
		return User{}, err
	}
	g, err := s.unprotect(data, key)
	if err != nil {
		return User{}, sql.ErrNoRows
	}
	if s.allow != nil {
		ok, err := s.allow(ctx, nil, g.User)
		if err != nil {
			return User{}, err
		}
		if !ok {
			if _, err = s.db.ExecContext(ctx, "DELETE FROM waygon_sessions WHERE digest=$1", key); err != nil {
				return User{}, err
			}
			return User{}, ErrDisabled
		}
	}
	user := g.User
	if g.RenewAt <= time.Now().Unix() {
		user, err = s.renew(ctx, key)
		if err != nil {
			return User{}, err
		}
	}
	// Only a successful foreground session check by an approved Driver
	// slides the window. Heartbeats, work, streams and push use Current.
	if sessionResponse != nil && r.Method == http.MethodGet && r.Header.Get("Waygon-Driver-Activity") == "foreground" &&
		g.Offline && user.Role == DriverRole {
		cookie, err := r.Cookie(s.cookieName("session"))
		if err != nil {
			return User{}, sql.ErrNoRows
		}
		now := time.Now()
		var renewed bool
		// Recheck the deadline after a slow refresh. No expired or removed
		// session can be revived by a concurrent foreground request.
		err = s.db.QueryRowContext(ctx, `UPDATE waygon_sessions SET expires_at=greatest(expires_at,$3)
			WHERE digest=$1 AND expires_at>$2 RETURNING true`, key, now.Unix(), now.Add(driverIdle).Unix()).Scan(&renewed)
		if err != nil {
			return User{}, err
		}
		s.cookie(sessionResponse, "session", cookie.Value, int(driverIdle.Seconds()))
	}
	return user, nil
}

// Revoke runs only on the infrequent suspension of a staff account. The
// fleet is small, so scan its active sessions rather than duplicating an
// identity in plaintext or forcing sign-in again after a schema upgrade.
// The caller holds the member lock, mutually exclusive with issue().
func (s *Service) Revoke(ctx context.Context, tx *sql.Tx, subject string, driver bool) error {
	if subject == "" {
		return nil
	}
	rows, err := tx.QueryContext(ctx, `SELECT digest,sealed_grant FROM waygon_sessions WHERE expires_at>$1`, time.Now().Unix())
	if err != nil {
		return err
	}
	defer rows.Close()
	var matches [][]byte
	for rows.Next() {
		var key, data []byte
		if err = rows.Scan(&key, &data); err != nil {
			return err
		}
		g, err := s.unprotect(data, key)
		if err == nil && g.User.Subject == subject && (g.User.Role == DriverRole) == driver {
			matches = append(matches, key)
		}
	}
	if err = rows.Err(); err != nil {
		return err
	}
	for _, key := range matches {
		if _, err = tx.ExecContext(ctx, "DELETE FROM waygon_sessions WHERE digest=$1", key); err != nil {
			return err
		}
	}
	return nil
}

type renewal struct {
	done chan struct{}
	user User
	err  error
}

// Coalesce refreshes for this session without holding a database connection
// while Keycloak responds. The failed-flight backoff never caches an identity.
func (s *Service) renew(ctx context.Context, key []byte) (User, error) {
	job := &renewal{done: make(chan struct{})}
	v, waiting := s.renewals.LoadOrStore(string(key), job)
	if waiting {
		call := v.(*renewal)
		select {
		case <-ctx.Done():
			return User{}, ctx.Err()
		case <-call.done:
			return call.user, call.err
		}
	}
	job.user, job.err = s.exchange(ctx, key)
	if job.err != nil && !errors.Is(job.err, sql.ErrNoRows) {
		job.user = User{}
		time.AfterFunc(2*time.Second, func() { s.renewals.CompareAndDelete(string(key), job) })
	} else {
		s.renewals.Delete(string(key))
	}
	close(job.done)
	return job.user, job.err
}

func (s *Service) exchange(ctx context.Context, key []byte) (User, error) {
	// A tab closing mid-refresh must not strand a rotated token.
	ctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 12*time.Second)
	defer cancel()
	var data []byte
	err := s.db.QueryRowContext(ctx, "SELECT sealed_grant FROM waygon_sessions WHERE digest=$1 AND expires_at>$2", key, time.Now().Unix()).Scan(&data)
	if err != nil {
		return User{}, err
	}
	g, err := s.unprotect(data, key)
	if err != nil {
		return User{}, sql.ErrNoRows
	}
	if g.RenewAt > time.Now().Unix() {
		return g.User, nil
	}
	c := s.dispatch
	if g.User.Role == DriverRole {
		c = s.driver
	}
	tokens, err := c.TokenSource(s.oauthContext(ctx), &oauth2.Token{RefreshToken: g.Refresh}).Token()
	var rejected *oauth2.RetrieveError
	if err != nil && (!errors.As(err, &rejected) || rejected.ErrorCode != "invalid_grant") {
		return User{}, err
	}
	var next grant
	if err == nil {
		next, err = c.verify(ctx, tokens, "")
		if errors.Is(err, verificationUnavailable) {
			// Preserve only the rotated refresh token. The expired grant remains
			// expired, so requests cannot use an unverified identity.
			if tokens.RefreshToken != "" {
				g.Refresh = tokens.RefreshToken
				if _, saveErr := s.db.ExecContext(ctx, `UPDATE waygon_sessions SET sealed_grant=$1 WHERE digest=$2 AND sealed_grant=$3`, s.protect(g, key), key, data); saveErr != nil {
					return User{}, saveErr
				}
			}
			return User{}, err
		}
	}
	if err != nil || next.Subject != g.Subject {
		if _, err = s.db.ExecContext(ctx, "DELETE FROM waygon_sessions WHERE digest=$1 AND sealed_grant=$2", key, data); err != nil {
			return User{}, err
		}
		return User{}, sql.ErrNoRows
	}
	next.Offline = g.Offline
	// Only rotate the grant that we actually read. A logout or idle expiry
	// wins, even when the identity provider successfully returned a new token.
	var updated bool
	err = s.db.QueryRowContext(ctx, `UPDATE waygon_sessions SET sealed_grant=$1 WHERE digest=$2 AND sealed_grant=$3 AND expires_at>$4 RETURNING true`,
		s.protect(next, key), key, data, time.Now().Unix()).Scan(&updated)
	if err != nil {
		return User{}, err
	}
	return next.User, nil
}

func (s *Service) Active(r *http.Request) bool {
	_, err := s.Current(r)
	return err == nil
}

// Browser logout alone does not revoke a Keycloak offline refresh grant.
func (s *Service) revokeDriver(ctx context.Context, refresh string) bool {
	if refresh == "" {
		return false
	}
	form := url.Values{"client_id": {s.driver.ClientID}, "token_type_hint": {"refresh_token"}, "token": {refresh}}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, s.config.KeycloakOrigin+protocol+"/revoke", strings.NewReader(form.Encode()))
	if err != nil {
		return false
	}
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	res, err := s.http.Do(req)
	if err != nil {
		return false
	}
	defer res.Body.Close()
	return res.StatusCode == http.StatusOK
}

// RP-initiated logout via POST keeps the ID token out of client URLs and logs.
func (s *Service) endSSO(ctx context.Context, id string) bool {
	if id == "" {
		return false
	}
	home := s.config.DispatchOrigin + "/"
	form := url.Values{"id_token_hint": {id}, "post_logout_redirect_uri": {home}}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, s.config.KeycloakOrigin+protocol+"/logout", strings.NewReader(form.Encode()))
	if err != nil {
		return false
	}
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	res, err := s.http.Do(req)
	if err != nil {
		return false
	}
	defer res.Body.Close()
	return (res.StatusCode == 302 || res.StatusCode == 303) && res.Header.Get("Location") == home
}

func (s *Service) logout(w http.ResponseWriter, r *http.Request) {
	if media, _, _ := mime.ParseMediaType(r.Header.Get("Content-Type")); media != "application/json" {
		http.Error(w, "JSON required", 415)
		return
	}
	key := s.key(r)
	var data []byte
	err := s.db.QueryRowContext(r.Context(), "DELETE FROM waygon_sessions WHERE digest=$1 RETURNING sealed_grant", key).Scan(&data)
	if err != nil && err != sql.ErrNoRows {
		unavailable(w)
		return
	}
	s.cookie(w, "session", "", -1)
	if err == nil {
		g, err := s.unprotect(data, key)
		ended := err == nil && s.endSSO(r.Context(), g.IDToken)
		if err == nil && g.User.Role == DriverRole && g.Offline {
			ended = s.revokeDriver(r.Context(), g.Refresh) && ended
		}
		if !ended {
			// The app session is already gone. Tell the UI that the SSO session may still exist.
			reply(w, map[string]bool{"ssoEnded": false})
			return
		}
	}
	w.WriteHeader(http.StatusNoContent)
}
