package core

import (
	"database/sql"

	_ "modernc.org/sqlite"
)

func Open(path string) (*sql.DB, error) {
	db, err := sql.Open("sqlite", path)
	if err != nil {
		return nil, err
	}
	// Serialize short writes on the one local file. Never hold a cursor across network I/O.
	db.SetMaxOpenConns(1)
	_, err = db.Exec(`
 PRAGMA journal_mode=WAL;
 PRAGMA synchronous=FULL;
 PRAGMA cache_size=-4096;
 PRAGMA busy_timeout=3000;
 `)
	if err != nil {
		db.Close()
		return nil, err
	}
	return db, nil
}
