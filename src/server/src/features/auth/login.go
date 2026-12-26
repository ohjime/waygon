package auth

import (
	"crypto/rand"
	"database/sql"
	"encoding/json"
	"errors"
	"io"
	"net"
	"net/http"
	"strings"
	"time"

	"github.com/alexedwards/argon2id"
)

// The local demo provisions accounts from the CLI only.
func SeedAdmin(db *sql.DB, email, password string) error {
	return seed(db, AdminRole, email, password)
}

func SeedDriver(db *sql.DB, email, password string) error {
	return seed(db, DriverRole, email, password)
}

func seed(db *sql.DB, role, email, password string) error {
	email = strings.ToLower(strings.TrimSpace(email))
	minLength := 15
	if email == "dispatcher@example.test" || email == "driver@example.test" {
		minLength = 8 // Synthetic local demo, also typed on the phone.
	}
	if !strings.Contains(email, "@") || len(password) < minLength || len(password) > 512 {
		return errors.New("invalid demo credentials")
	}
	// Recreating the container must not replace an existing account.
	var existing, stored string
	err := db.QueryRow("SELECT email,password_hash FROM accounts WHERE role=$1", role).Scan(&existing, &stored)
	if err == nil {
		match, err := argon2id.ComparePasswordAndHash(password, stored)
		if err != nil || !match || existing != email {
			return errors.New("different account already provisioned")
		}
		return nil
	}
	if !errors.Is(err, sql.ErrNoRows) {
		return err
	}
	hash, err := argon2id.CreateHash(password, &argon2id.Params{
		Memory: 19 * 1024, Iterations: 2, Parallelism: 1, SaltLength: 16, KeyLength: 32,
	})
	if err != nil {
		return err
	}
	_, err = db.Exec("INSERT INTO accounts(role,email,password_hash) VALUES($1,$2,$3)", role, email, hash)
	return err
}

// Reserve a slot before verification so a burst cannot bypass the per-IP limit.
func (a *Service) allow(ip string) bool {
	a.mu.Lock()
	defer a.mu.Unlock()
	now := time.Now()
	for k, v := range a.byIP {
		if !now.Before(v.until) {
			delete(a.byIP, k)
		}
	}
	v := a.byIP[ip]
	if v.n >= 5 || (v.n == 0 && len(a.byIP) >= 1024) {
		return false
	}
	if v.n == 0 {
		v.until = now.Add(time.Minute)
	}
	v.n++
	a.byIP[ip] = v
	return true
}

func slowDown(w http.ResponseWriter) {
	w.Header().Set("Retry-After", "60")
	http.Error(w, "try again later", 429)
}

func (a *Service) login(w http.ResponseWriter, r *http.Request) {
	var input struct {
		Email    string `json:"email"`
		Password string `json:"password"`
	}
	dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4096))
	dec.DisallowUnknownFields()
	if r.Header.Get("Content-Type") != "application/json" || dec.Decode(&input) != nil || dec.Decode(new(any)) != io.EOF ||
		len(input.Email) > 254 || len(input.Password) > 512 || input.Password == "" || strings.TrimSpace(input.Email) == "" {
		http.Error(w, "invalid login request", 400)
		return
	}
	ip, _, _ := net.SplitHostPort(r.RemoteAddr)
	if !a.allow(ip) {
		slowDown(w)
		return
	}
	select {
	case a.hashing <- struct{}{}:
		defer func() { <-a.hashing }()
	default:
		slowDown(w)
		return
	}
	// Choose which demo account to verify. Never assign a role from the request.
	role := AdminRole
	if r.Header.Get("X-Open-Wagon-Client") == "driver" {
		role = DriverRole
	}
	var user User
	var hash string
	email := strings.ToLower(strings.TrimSpace(input.Email))
	if err := a.db.QueryRowContext(r.Context(), `SELECT email, role, password_hash FROM accounts WHERE role=$1`, role).Scan(&user.Email, &user.Role, &hash); err != nil {
		unavailable(w)
		return
	}
	match, err := argon2id.ComparePasswordAndHash(input.Password, hash)
	if err != nil {
		unavailable(w)
		return
	}
	if !match || user.Email != email {
		http.Error(w, "invalid credentials", 401)
		return
	}
	token := rand.Text() + rand.Text()
	if err := a.rotate(r, token, user.Role); err != nil {
		unavailable(w)
		return
	}
	a.mu.Lock()
	delete(a.byIP, ip)
	a.mu.Unlock()
	setCookie(w, r, token, int(sessionLife.Seconds()))
	identity(w, user)
}
