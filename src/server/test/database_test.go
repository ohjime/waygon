package server_test

import (
	"crypto/rand"
	"database/sql"
	"os"
	"strings"
	"testing"

	"github.com/ohjime/waygon/src/server/src/app"
	"github.com/ohjime/waygon/src/server/src/core"
)

// Each test gets its own schema. Only the PostGIS extension lives in public.
func testDSN(t *testing.T) string {
	t.Helper()
	if os.Getenv("PGDATABASE") != "wagon_tests" || os.Getenv("PGHOST") != "127.0.0.1" {
		t.Fatal("use make test-server to start the disposable PostgreSQL instance")
	}
	db, err := core.Open("")
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	schema := "test_" + strings.ToLower(rand.Text())
	if _, err = db.Exec("CREATE SCHEMA " + schema); err != nil {
		t.Fatal(err)
	}
	return "search_path=" + schema + ",public"
}

func testDatabase(t *testing.T) *sql.DB {
	t.Helper()
	db, err := app.OpenDatabase(testDSN(t), true)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { db.Close() })
	return db
}
