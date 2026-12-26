package app

import (
	"bufio"
	"database/sql"
	"encoding/json"
	"errors"
	"log"
	"net/http"
	"os"
	"time"

	"evertransit.local/server/src/core"
	"evertransit.local/server/src/examples"
	"evertransit.local/server/src/features/auth"
)

// OpenDatabase prepares the schema for the release command and isolated tests.
func OpenDatabase(dsn string) (*sql.DB, error) {
	db, err := core.Open(dsn)
	if err != nil {
		return nil, err
	}
	if err := auth.Prepare(db); err != nil {
		db.Close()
		return nil, err
	}
	if err := examples.Prepare(db); err != nil {
		db.Close()
		return nil, err
	}
	return db, nil
}

func Run() error {
	if len(os.Args) == 2 && os.Args[1] == "openapi" {
		encoder := json.NewEncoder(os.Stdout)
		encoder.SetIndent("", "  ")
		return encoder.Encode(examples.Register(http.NewServeMux(), nil))
	}
	if len(os.Args) == 2 && os.Args[1] == "migrate" {
		db, err := OpenDatabase("")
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
		if len(os.Args) != 3 || (os.Args[1] != "init-admin" && os.Args[1] != "init-driver") {
			return errors.New("usage: /dispatch init-admin|init-driver EMAIL < password-file")
		}
		reader := bufio.NewScanner(os.Stdin)
		if !reader.Scan() {
			return errors.New("password required on stdin")
		}
		seed := auth.SeedAdmin
		if os.Args[1] == "init-driver" {
			seed = auth.SeedDriver
		}
		if err := seed(db, os.Args[2], reader.Text()); err != nil {
			return errors.New("could not provision account; check input or existing account")
		}
		return nil
	}
	s := http.Server{
		Addr:           ":8090",
		Handler:        New(db, os.Getenv("STATIC_DIR")),
		ReadTimeout:    5 * time.Second,
		WriteTimeout:   10 * time.Second,
		IdleTimeout:    60 * time.Second,
		MaxHeaderBytes: 8192,
	}
	log.Print("Open Wagon listening on 8090")
	return s.ListenAndServe()
}
