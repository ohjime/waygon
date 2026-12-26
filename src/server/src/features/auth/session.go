package auth

import (
	"crypto/sha256"
	"database/sql"
	"net"
	"net/http"
	"time"
)

func digest(token string) []byte {
	sum := sha256.Sum256([]byte(token))
	return sum[:]
}

func sessionKey(r *http.Request) []byte {
	c, err := r.Cookie(cookieName)
	if err != nil || c.Value == "" {
		return nil
	}
	return digest(c.Value)
}

func (a *Service) Current(r *http.Request) (User, error) {
	key := sessionKey(r)
	if key == nil {
		return User{}, sql.ErrNoRows
	}
	var user User
	err := a.db.QueryRowContext(r.Context(), `SELECT a.email, a.role FROM accounts a
 JOIN sessions s ON s.account_role = a.role
 WHERE s.digest=$1 AND s.expires_at>$2`, key, time.Now().Unix()).Scan(&user.Email, &user.Role)
	return user, err
}

func setCookie(w http.ResponseWriter, r *http.Request, value string, age int) {
	// Only the loopback demo can use an HTTP cookie.
	host := r.URL.Hostname()
	if host == "" {
		host, _, _ = net.SplitHostPort(r.Host)
	}
	local := host == "localhost" || net.ParseIP(host).IsLoopback()
	http.SetCookie(w, &http.Cookie{Name: cookieName, Value: value, Path: "/", MaxAge: age,
		HttpOnly: true, Secure: !local || r.TLS != nil, SameSite: http.SameSiteStrictMode})
}

func (a *Service) rotate(r *http.Request, token, role string) error {
	ctx := r.Context()
	tx, err := a.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	now := time.Now()
	if _, err = tx.ExecContext(ctx, "DELETE FROM sessions WHERE digest=$1 OR expires_at<=$2", sessionKey(r), now.Unix()); err != nil {
		return err
	}
	if _, err = tx.ExecContext(ctx, "INSERT INTO sessions(digest,expires_at,account_role) VALUES($1,$2,$3)", digest(token), now.Add(sessionLife).Unix(), role); err != nil {
		return err
	}
	return tx.Commit()
}

func (a *Service) logout(w http.ResponseWriter, r *http.Request) {
	if r.Header.Get("Content-Type") != "application/json" {
		http.Error(w, "JSON required", 415)
		return
	}
	if _, err := a.db.ExecContext(r.Context(), "DELETE FROM sessions WHERE digest=$1", sessionKey(r)); err != nil {
		unavailable(w)
		return
	}
	setCookie(w, r, "", -1)
	w.WriteHeader(http.StatusNoContent)
}

func (a *Service) Active(r *http.Request) bool {
	_, err := a.Current(r)
	return err == nil
}
