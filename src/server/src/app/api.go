package app

import (
	"database/sql"
	"errors"
	"net/http"

	"github.com/danielgtaylor/huma/v2"
	"github.com/danielgtaylor/huma/v2/adapters/humago"
	"github.com/ohjime/waygon/src/server/src/core"
	"github.com/ohjime/waygon/src/server/src/examples"
	"github.com/ohjime/waygon/src/server/src/features/auth"
	"github.com/ohjime/waygon/src/server/src/features/delivery"
	"github.com/ohjime/waygon/src/server/src/features/finance"
	"github.com/ohjime/waygon/src/server/src/features/fleet"
	"github.com/ohjime/waygon/src/server/src/features/pricing"
	"github.com/ohjime/waygon/src/server/src/features/rides"
	"github.com/ohjime/waygon/src/server/src/features/streets"
)

// Use exactly the same registrations for generation and the running app.
// Only the local playground exposes the schema over HTTP.
func schema() *huma.OpenAPI {
	return registerAPI(http.NewServeMux(), nil, nil, true, core.Providers{}, delivery.New(nil, core.Providers{}, ""))
}

func registerAPI(mux *http.ServeMux, db *sql.DB, sessions *auth.Service, demo bool, providers core.Providers, notifications *delivery.Service) *huma.OpenAPI {
	routes := http.NewServeMux()
	config := huma.DefaultConfig("Waygon", "1.0.0")
	config.DocsPath, config.SchemasPath, config.OpenAPIPath = "", "", ""
	if demo {
		config.OpenAPIPath = "/api/examples/openapi"
	}
	config.CreateHooks = nil
	config.Components.SecuritySchemes = map[string]*huma.SecurityScheme{
		"session": {Type: "apiKey", In: "cookie", Name: "waygon_session"},
	}
	config.Security = []map[string][]string{{"session": {}}}
	api := humago.New(routes, config)
	index := streets.Register(api, db != nil)
	publish := rides.Register(api, routes, db, sessions.Active, rides.Dependencies{
		ValidateCredit: finance.ValidateCredit(providers.Payment), LocalPoint: index.LocalPoint, MeasureDrive: index.MeasureDrive,
		NotifyBooking: notifications.Booking, Wake: notifications.Wake, Estimate: pricing.Estimate, Redeem: pricing.Redeem,
		Calculate: pricing.Calculate, Record: finance.Record,
	})
	store := core.Store{DB: db, Publish: publish}
	notifications.Register(api, publish)
	fleet.Register(api, store, sessions.Revoke)
	pricing.Register(api, store)
	finance.Register(api, mux, store, providers)

	// Keep auth decisions here. The Rides feature knows only the authenticated
	// actor. Neither a request field nor a display name grants access.
	// Bound the simultaneous search scratch space and large map responses
	// through serialization, including clients that read a response slowly.
	mapSlots := make(chan struct{}, 3)
	guard := func(role string) http.HandlerFunc {
		return func(w http.ResponseWriter, r *http.Request) {
			user, err := sessions.Current(r)
			switch {
			case errors.Is(err, auth.ErrDisabled):
				http.Error(w, "account unavailable", 403)
				return
			case errors.Is(err, sql.ErrNoRows):
				http.Error(w, "sign in required", 401)
				return
			case err != nil:
				http.Error(w, "session unavailable", 503)
				return
			case role != user.Role && !(demo && (r.URL.Path == "/api/examples/nearby" || r.URL.Path == "/api/examples/claim")):
				http.Error(w, "wrong role", 403)
				return
			}
			if r.Method == http.MethodPut || r.Method == http.MethodPost || r.Method == http.MethodPatch {
				limit := int64(64 << 10)
				if r.URL.Path == "/api/dispatch/settings" {
					limit = 384 << 10
				}
				if r.URL.Path == "/api/dispatch/pricing" {
					limit = 512 << 10
				}
				if r.URL.Path == "/api/dispatch/uploads" {
					limit = 2 << 20
				}
				if !jsonBody(w, r, limit) {
					return
				}
			}
			if r.URL.Path == "/api/dispatch/streets" || r.URL.Path == "/api/dispatch/route" {
				select {
				case mapSlots <- struct{}{}:
					defer func() { <-mapSlots }()
				case <-r.Context().Done():
					return
				default:
					w.Header().Set("Retry-After", "1")
					http.Error(w, "Map busy. Try again.", http.StatusTooManyRequests)
					return
				}
			}
			actor := core.Actor{Subject: user.Subject, Name: user.Username, Driver: user.Role == auth.DriverRole, SessionDigest: sessions.SessionDigest(r)}
			routes.ServeHTTP(w, r.WithContext(core.WithActor(r.Context(), actor)))
		}
	}
	// Public intake intentionally bypasses session resolution. Neither application
	// cookie has any effect on these two limited booking request operations.
	mux.HandleFunc("/api/schedule/", intake(routes))
	mux.Handle("/api/dispatch/", guard(auth.AdminRole))
	mux.Handle("/api/driver/", guard(auth.DriverRole))
	if demo {
		examples.Register(api, db)
		routes.HandleFunc("GET /api/examples/socket", examples.Echo(sessions.Active))
		mux.Handle("/api/examples/", guard(auth.AdminRole))
	}
	return api.OpenAPI()
}
