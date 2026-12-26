package app

import (
	"database/sql"
	"net/http"
	"os"
	"path/filepath"

	"github.com/ohjime/waygon/src/server/src/examples"
	"github.com/ohjime/waygon/src/server/src/features/auth"
)

// New composes the routes. Production has no playground or example endpoints.
func New(db *sql.DB, staticDir string, sessions *auth.Service, includeExamples bool) http.Handler {
	mux := http.NewServeMux()
	sessions.Register(mux)
	mux.HandleFunc("GET /api/health", func(w http.ResponseWriter, r *http.Request) {
		if db.PingContext(r.Context()) != nil {
			http.Error(w, "database unavailable", http.StatusServiceUnavailable)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		w.Write([]byte(`{"status":"ok"}`))
	})
	if includeExamples {
		registerExamples(mux, db, sessions)
	}
	if staticDir != "" {
		mux.HandleFunc("GET /{$}", func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("Content-Security-Policy", "default-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'")
			http.ServeFile(w, r, filepath.Join(staticDir, "index.html"))
		})
		mux.Handle("GET /assets/", http.FileServerFS(os.DirFS(staticDir)))
	}
	safe := http.NewCrossOriginProtection().Handler(mux)
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		w.Header().Set("X-Frame-Options", "DENY")
		w.Header().Set("Referrer-Policy", "no-referrer")
		w.Header().Set("X-Content-Type-Options", "nosniff")
		safe.ServeHTTP(w, r)
	})
}

func registerExamples(mux *http.ServeMux, db *sql.DB, sessions *auth.Service) {
	demo := http.NewServeMux()
	examples.Register(demo, db)
	demo.HandleFunc("GET /api/examples/socket", examples.Echo(sessions.Active))
	mux.HandleFunc("/api/examples/", func(w http.ResponseWriter, r *http.Request) {
		who, err := sessions.Current(r)
		if err != nil && err != sql.ErrNoRows {
			http.Error(w, "session unavailable", http.StatusServiceUnavailable)
			return
		}
		if err == sql.ErrNoRows {
			http.Error(w, "sign in required", http.StatusUnauthorized)
			return
		}
		if who.Role != auth.AdminRole && r.URL.Path != "/api/examples/nearby" && r.URL.Path != "/api/examples/claim" {
			http.Error(w, "dispatcher required", http.StatusForbidden)
			return
		}
		demo.ServeHTTP(w, r)
	})
}
