package app

import (
	"context"
	"crypto/rand"
	"database/sql"
	"encoding/base64"
	"net/http"
	"os"
	"path/filepath"
	"strings"

	"github.com/ohjime/waygon/src/server/src/core"
	"github.com/ohjime/waygon/src/server/src/features/auth"
	"github.com/ohjime/waygon/src/server/src/features/delivery"
	"github.com/ohjime/waygon/src/server/src/features/fleet"
)

// New composes the routes. Production has no playground or example endpoints.
func New(db *sql.DB, staticDir string, sessions *auth.Service, includeExamples bool) http.Handler {
	return WithProviders(db, staticDir, sessions, includeExamples, core.Providers{}, delivery.New(db, core.Providers{}, ""))
}
func WithProviders(db *sql.DB, staticDir string, sessions *auth.Service, includeExamples bool, providers core.Providers, notifications *delivery.Service) http.Handler {
	mux := http.NewServeMux()
	sessions.Register(mux, func(ctx context.Context, tx *sql.Tx, u auth.User) (bool, error) {
		var q fleet.MemberDB = db
		if tx != nil {
			q = tx
		}
		return fleet.Authorize(ctx, q, core.Actor{Subject: u.Subject, Name: u.Username, Driver: u.Role == auth.DriverRole})
	})
	mux.HandleFunc("GET /api/health", func(w http.ResponseWriter, r *http.Request) {
		if db.PingContext(r.Context()) != nil {
			http.Error(w, "database unavailable", http.StatusServiceUnavailable)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		w.Write([]byte(`{"status":"ok"}`))
	})
	registerAPI(mux, db, sessions, includeExamples, providers, notifications)
	if staticDir != "" {
		mux.HandleFunc("GET /{$}", func(w http.ResponseWriter, r *http.Request) {
			if providers.Status.Maps.Enabled && providers.MapsBrowserKey != "" {
				mapsPage(w, staticDir)
				return
			}
			w.Header().Set("Content-Security-Policy", dispatchPolicy+"; img-src 'self' data:")
			http.ServeFile(w, r, filepath.Join(staticDir, "index.html"))
		})
		// Only the two session-free guest forms may be embedded.
		for _, channel := range []string{"customer", "concierge"} {
			mux.HandleFunc("GET /schedule/"+channel, func(w http.ResponseWriter, r *http.Request) {
				if r.URL.EscapedPath() != "/schedule/"+channel {
					http.NotFound(w, r)
					return
				}
				w.Header().Del("X-Frame-Options")
				w.Header().Set("Content-Security-Policy", "default-src 'self'; img-src 'self' data:; object-src 'none'; base-uri 'none'; frame-ancestors 'self' https:; form-action 'self'")
				http.ServeFile(w, r, filepath.Join(staticDir, "index.html"))
			})
		}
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

const dispatchPolicy = "default-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'"

// Only the optional Maps JavaScript SDK needs to load additional scripts,
// styles and tiles. Keep public intake and the local civic map self-contained.
// https://developers.google.com/maps/documentation/javascript/content-security-policy
func mapsPage(w http.ResponseWriter, dir string) {
	data, err := os.ReadFile(filepath.Join(dir, "index.html"))
	if err != nil {
		http.Error(w, "dispatch unavailable", http.StatusServiceUnavailable)
		return
	}
	var b [24]byte
	rand.Read(b[:])
	nonce := base64.RawStdEncoding.EncodeToString(b[:])
	page := strings.NewReplacer("<script ", `<script nonce="`+nonce+`" `, "</head>", `<style nonce="`+nonce+`"></style></head>`).Replace(string(data))
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.Header().Set("Referrer-Policy", "strict-origin-when-cross-origin")
	w.Header().Set("Content-Security-Policy", dispatchPolicy+
		"; script-src 'self' 'nonce-"+nonce+"' 'strict-dynamic' 'unsafe-eval' blob:"+
		"; img-src 'self' https://*.googleapis.com https://*.gstatic.com https://*.google.com https://*.googleusercontent.com data:"+
		"; frame-src https://*.google.com; connect-src 'self' https://*.googleapis.com https://*.google.com https://*.gstatic.com data: blob:"+
		"; font-src 'self' https://fonts.gstatic.com; style-src 'self' 'nonce-"+nonce+"' https://fonts.googleapis.com; worker-src 'self' blob:")
	_, _ = w.Write([]byte(page))
}
