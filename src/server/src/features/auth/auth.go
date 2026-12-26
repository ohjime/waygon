package auth

import (
	"database/sql"
	"encoding/json"
	"net/http"
	"sync"
	"time"
)

const (
	AdminRole   = "Dispatcher Admin"
	DriverRole  = "Driver"
	cookieName  = "dispatcher_session"
	sessionLife = 8 * time.Hour
	schema      = `
 CREATE TABLE IF NOT EXISTS accounts (
  role text PRIMARY KEY CHECK (role IN ('Dispatcher Admin', 'Driver')),
  email text UNIQUE NOT NULL, password_hash text NOT NULL
 );
 CREATE TABLE IF NOT EXISTS sessions (
  digest bytea PRIMARY KEY, expires_at bigint NOT NULL,
  account_role text NOT NULL REFERENCES accounts(role)
 );`
)

func Prepare(db *sql.DB) error {
	_, err := db.Exec(schema)
	return err
}

// This local demo provisions exactly one identity per role.
type User struct {
	Email string `json:"email"`
	Role  string `json:"role"`
}

type attempts struct {
	n     int
	until time.Time
}
type Service struct {
	db      *sql.DB
	hashing chan struct{}
	mu      sync.Mutex
	byIP    map[string]attempts
}

func New(db *sql.DB) *Service {
	return &Service{db: db, byIP: make(map[string]attempts), hashing: make(chan struct{}, 2)}
}

func (a *Service) Register(mux *http.ServeMux) {
	mux.HandleFunc("POST /api/auth/login", a.login)
	mux.HandleFunc("POST /api/auth/logout", a.logout)
	mux.HandleFunc("GET /api/auth/session", func(w http.ResponseWriter, r *http.Request) {
		user, err := a.Current(r)
		switch err {
		case nil:
			identity(w, user)
		case sql.ErrNoRows:
			http.Error(w, "sign in required", http.StatusUnauthorized)
		default:
			unavailable(w)
		}
	})
}

func identity(w http.ResponseWriter, user User) {
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(map[string]User{"user": user})
}

func unavailable(w http.ResponseWriter) { http.Error(w, "authentication unavailable", 503) }
