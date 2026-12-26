package auth

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"database/sql"
	"encoding/json"
	"errors"
	"net/http"
	"net/url"
	"slices"
	"strings"
	"time"

	"golang.org/x/oauth2"
)

const sessionLife = 8 * time.Hour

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
}

func (c client) verify(ctx context.Context, t *oauth2.Token, nonce string) (grant, error) {
	raw, _ := t.Extra("id_token").(string)
	token, err := c.verifier.Verify(ctx, raw)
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
	return grant{User: User{claims.Username, c.role}, Subject: token.Subject, IDToken: raw,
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
	return g, err
}

func (s *Service) issue(w http.ResponseWriter, r *http.Request, g grant) error {
	ctx := r.Context()
	token := rand.Text() + rand.Text()
	key := digest(token)
	now := time.Now()
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if _, err = tx.ExecContext(ctx, "DELETE FROM waygon_sessions WHERE digest=$1 OR expires_at<=$2", s.key(r), now.Unix()); err != nil {
		return err
	}
	if _, err = tx.ExecContext(ctx, "INSERT INTO waygon_sessions(digest,expires_at,sealed_grant) VALUES($1,$2,$3)", key, now.Add(sessionLife).Unix(), s.protect(g, key)); err != nil {
		return err
	}
	if err = tx.Commit(); err != nil {
		return err
	}
	s.cookie(w, "session", token, int(sessionLife.Seconds()))
	return nil
}

func (s *Service) Current(r *http.Request) (User, error) {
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
		return User{}, err
	}
	if g.RenewAt <= time.Now().Unix() {
		return s.renew(ctx, key)
	}
	return g.User, nil
}

// Lock only a session that needs renewal. Two tabs can arrive at the same time.
// A concurrent sign-out cannot be undone by an in-flight refresh.
func (s *Service) renew(ctx context.Context, key []byte) (User, error) {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return User{}, err
	}
	defer tx.Rollback()
	var data []byte
	err = tx.QueryRowContext(ctx, "SELECT sealed_grant FROM waygon_sessions WHERE digest=$1 AND expires_at>$2 FOR UPDATE", key, time.Now().Unix()).Scan(&data)
	if err != nil {
		return User{}, err
	}
	g, err := s.unprotect(data, key)
	if err != nil {
		return User{}, err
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
	}
	if err != nil || next.Subject != g.Subject {
		if _, err := tx.ExecContext(ctx, "DELETE FROM waygon_sessions WHERE digest=$1", key); err != nil {
			return User{}, err
		}
		if err := tx.Commit(); err != nil {
			return User{}, err
		}
		return User{}, sql.ErrNoRows
	}
	if _, err = tx.ExecContext(ctx, "UPDATE waygon_sessions SET sealed_grant=$1 WHERE digest=$2", s.protect(next, key), key); err != nil {
		return User{}, err
	}
	return next.User, tx.Commit()
}

func (s *Service) Active(r *http.Request) bool {
	_, err := s.Current(r)
	return err == nil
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
	if r.Header.Get("Content-Type") != "application/json" {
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
		if err != nil || !s.endSSO(r.Context(), g.IDToken) {
			// The app session is already gone. Tell the UI that the SSO session may still exist.
			reply(w, map[string]bool{"ssoEnded": false})
			return
		}
	}
	w.WriteHeader(http.StatusNoContent)
}
