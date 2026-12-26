package app

import (
	"database/sql"
	"net/http"
	"os"
	"path/filepath"

	"evertransit.local/server/src/features/auth"
)

// The API runs on its own. The packaged demo also serves the dispatcher build.
func New(db *sql.DB, staticDir string) http.Handler {
	mux := http.NewServeMux()
	auth.New(db).Register(mux)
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
