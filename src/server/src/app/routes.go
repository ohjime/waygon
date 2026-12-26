package app

import (
	"database/sql"
	"net/http"
	"os"
	"path/filepath"

	"evertransit.local/server/src/examples"
	"evertransit.local/server/src/features/auth"
)

// The API runs on its own. The packaged demo also serves the dispatcher build.
func New(db *sql.DB, staticDir string) http.Handler {
	mux := http.NewServeMux()
	sessions := auth.New(db)
	sessions.Register(mux)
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
		w.Header().Set("X-Content-Type-Options", "nosniff")
		safe.ServeHTTP(w, r)
	})
}
