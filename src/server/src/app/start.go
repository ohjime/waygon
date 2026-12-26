package app

import (
	"bufio"
	"database/sql"
	"errors"
	"log"
	"net/http"
	"os"
	"time"

	"evertransit.local/server/src/core"
	"evertransit.local/server/src/features/auth"
)

// OpenDatabase prepares the same features for the server and admin setup.
func OpenDatabase(path string) (*sql.DB, error) {
	db, err := core.Open(path)
	if err != nil {
		return nil, err
	}
	if err := auth.Prepare(db); err != nil {
		db.Close()
		return nil, err
	}
	return db, nil
}

func Run() error {
	path := os.Getenv("DATABASE_PATH")
	if path == "" {
		path = "/data/dispatch.db"
	}
	db, err := OpenDatabase(path)
	if err != nil {
		return err
	}
	defer db.Close()
	if len(os.Args) > 1 {
		if len(os.Args) != 3 || os.Args[1] != "init-admin" {
			return errors.New("usage: /dispatch init-admin EMAIL < password-file")
		}
		reader := bufio.NewScanner(os.Stdin)
		if !reader.Scan() {
			return errors.New("password required on stdin")
		}
		if err := auth.SeedAdmin(db, os.Args[2], reader.Text()); err != nil {
			return errors.New("could not provision admin; check input or existing account")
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
	log.Print("Dispatcher authentication listening on 8090")
	return s.ListenAndServe()
}
