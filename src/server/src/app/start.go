package app

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"log"
	"net/http"
	"os"
	"time"

	"github.com/ohjime/waygon/src/server/src/app/tripimport"
	"github.com/ohjime/waygon/src/server/src/core"
	"github.com/ohjime/waygon/src/server/src/examples"
	"github.com/ohjime/waygon/src/server/src/features/auth"
	"github.com/ohjime/waygon/src/server/src/features/connectors"
	"github.com/ohjime/waygon/src/server/src/features/delivery"
	"github.com/ohjime/waygon/src/server/src/features/finance"
	"github.com/ohjime/waygon/src/server/src/features/fleet"
	"github.com/ohjime/waygon/src/server/src/features/pricing"
	"github.com/ohjime/waygon/src/server/src/features/rides"
)

// OpenDatabase prepares the schema for the release command and isolated tests.
func OpenDatabase(dsn string, includeExamples bool) (*sql.DB, error) {
	db, err := core.Open(dsn)
	if err != nil {
		return nil, err
	}
	if err := auth.Prepare(db); err != nil {
		db.Close()
		return nil, err
	}
	for _, prepare := range []func(*sql.DB) error{core.Prepare, rides.Prepare, fleet.Prepare, pricing.Prepare, finance.Prepare, delivery.Prepare} {
		if err := prepare(db); err != nil {
			db.Close()
			return nil, err
		}
	}
	if includeExamples {
		if err := examples.Prepare(db); err != nil {
			db.Close()
			return nil, err
		}
	}
	return db, nil
}

func Run() error {
	// The runtime image has no shell or curl. Compose probes the same endpoint as the public API.
	if len(os.Args) == 2 && os.Args[1] == "health" {
		client := http.Client{Timeout: 3 * time.Second}
		response, err := client.Get("http://127.0.0.1:8090/api/health")
		if err != nil {
			return err
		}
		defer response.Body.Close()
		if response.StatusCode != http.StatusOK {
			return errors.New("API is not ready")
		}
		return nil
	}
	if len(os.Args) == 2 && os.Args[1] == "providers" {
		// Print status flags only. Never print the provider objects or browser key.
		cfg := connectors.Load(os.Getenv("WAYGON_PROVIDER_DIR"), os.Getenv("DISPATCH_ORIGIN"))
		return json.NewEncoder(os.Stdout).Encode(cfg.Status)
	}
	if len(os.Args) == 2 && os.Args[1] == "openapi" {
		encoder := json.NewEncoder(os.Stdout)
		encoder.SetIndent("", "  ")
		return encoder.Encode(schema())
	}
	includeExamples := os.Getenv("ENABLE_EXAMPLES") == "true"
	if len(os.Args) == 2 && os.Args[1] == "migrate" {
		db, err := OpenDatabase("", includeExamples)
		if err != nil {
			return err
		}
		return db.Close()
	}
	if len(os.Args) > 1 && os.Args[1] == "import-trips" {
		db, err := core.Open("")
		if err != nil {
			return errors.New("cannot connect to the Waygon database for import")
		}
		defer db.Close()
		return tripimport.Run(context.Background(), db, os.Args[2:], os.Stdin, os.Stdout)
	}
	db, err := core.Open("")
	if err != nil {
		return err
	}
	defer db.Close()
	if len(os.Args) > 1 {
		return errors.New("usage: /dispatch [migrate|openapi|health|providers|import-trips]")
	}
	sessions, err := auth.New(db, auth.Config{
		DispatchOrigin: os.Getenv("DISPATCH_ORIGIN"),
		AuthOrigin:     os.Getenv("AUTH_ORIGIN"),
		KeycloakOrigin: "http://keycloak:8080",
		SessionKey:     os.Getenv("SESSION_KEY"),
	})
	if err != nil {
		return err
	}
	providers := connectors.Load(os.Getenv("WAYGON_PROVIDER_DIR"), os.Getenv("DISPATCH_ORIGIN"))
	notifications := delivery.New(db, providers, os.Getenv("SESSION_KEY"))
	handler := WithProviders(db, os.Getenv("STATIC_DIR"), sessions, includeExamples, providers, notifications)
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	go notifications.Run(ctx)
	go rides.ExpirePlacePoints(ctx, db)
	s := http.Server{
		Addr:           ":8090",
		Handler:        handler,
		ReadTimeout:    5 * time.Second,
		WriteTimeout:   15 * time.Second,
		IdleTimeout:    60 * time.Second,
		MaxHeaderBytes: 8192,
	}
	log.Print("Waygon listening on 8090")
	return s.ListenAndServe()
}
