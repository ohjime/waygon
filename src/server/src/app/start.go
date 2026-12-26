package app

import (
	"database/sql"
	"encoding/json"
	"errors"
	"log"
	"net/http"
	"os"
	"time"

	"github.com/ohjime/waygon/src/server/src/core"
	"github.com/ohjime/waygon/src/server/src/examples"
	"github.com/ohjime/waygon/src/server/src/features/auth"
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
	if len(os.Args) == 2 && os.Args[1] == "openapi" {
		encoder := json.NewEncoder(os.Stdout)
		encoder.SetIndent("", "  ")
		return encoder.Encode(examples.Register(http.NewServeMux(), nil))
	}
	includeExamples := os.Getenv("ENABLE_EXAMPLES") == "true"
	if len(os.Args) == 2 && os.Args[1] == "migrate" {
		db, err := OpenDatabase("", includeExamples)
		if err != nil {
			return err
		}
		return db.Close()
	}
	db, err := core.Open("")
	if err != nil {
		return err
	}
	defer db.Close()
	if len(os.Args) > 1 {
		return errors.New("usage: /dispatch [migrate|openapi|health]")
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
	s := http.Server{
		Addr:           ":8090",
		Handler:        New(db, os.Getenv("STATIC_DIR"), sessions, includeExamples),
		ReadTimeout:    5 * time.Second,
		WriteTimeout:   15 * time.Second,
		IdleTimeout:    60 * time.Second,
		MaxHeaderBytes: 8192,
	}
	log.Print("Waygon listening on 8090")
	return s.ListenAndServe()
}
