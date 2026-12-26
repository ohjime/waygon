package auth

import (
	"database/sql"
	"encoding/json"
	"net/http"
	"sync"
	"time"
)

const (
	cookieName  = "dispatcher_session"
	sessionLife = 8 * time.Hour
	schema      = `
 CREATE TABLE IF NOT EXISTS dispatcher (
  id INTEGER PRIMARY KEY CHECK(id=1), email TEXT NOT NULL, password_hash TEXT NOT NULL
 );
 CREATE TABLE IF NOT EXISTS sessions (
  digest BLOB PRIMARY KEY, expires_at INTEGER NOT NULL
 );`
)

func Prepare(db *sql.DB) error {
	_, err := db.Exec(schema)
	return err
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
		email, err := a.current(r)
		switch err {
		case nil:
			identity(w, email)
		case sql.ErrNoRows:
			http.Error(w, "sign in required", http.StatusUnauthorized)
		default:
			unavailable(w)
		}
	})
}

func identity(w http.ResponseWriter, email string) {
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(map[string]any{"user": map[string]string{"email": email, "role": "Dispatcher Admin"}})
}

func unavailable(w http.ResponseWriter) { http.Error(w, "authentication unavailable", 503) }
