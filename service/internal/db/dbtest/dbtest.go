// Package dbtest provides a migrated throwaway database for tests.
package dbtest

import (
	"context"
	"database/sql"
	"database/sql/driver"
	"path/filepath"
	"strings"
	"testing"

	"modernc.org/sqlite"

	"github.com/s-frei/rezepte/service/internal/db"
)

// Open returns a migrated SQLite database in a temp directory that is
// closed and removed when the test ends.
func Open(t testing.TB) *sql.DB {
	t.Helper()
	ctx := context.Background()
	conn, err := db.Open(ctx, filepath.Join(t.TempDir(), "test.db"))
	if err != nil {
		t.Fatalf("dbtest: open: %v", err)
	}
	t.Cleanup(func() { _ = conn.Close() })
	if err := db.Migrate(ctx, conn); err != nil {
		t.Fatalf("dbtest: migrate: %v", err)
	}
	return conn
}

// HoldWrites occupies the database with an open write transaction, as a
// stalled writer does, until the returned function is called.
func HoldWrites(t testing.TB, conn *sql.DB) (release func()) {
	t.Helper()
	tx, err := conn.BeginTx(context.Background(), nil)
	if err != nil {
		t.Fatalf("dbtest: hold the writes: %v", err)
	}
	return func() {
		if err := tx.Rollback(); err != nil {
			t.Errorf("dbtest: release the writes: %v", err)
		}
	}
}

// Noted returns a second pool on conn's database and the statements it ran,
// in order, for a test that holds how many a call takes. A service made with
// the pool is the one to count; conn stays for the setup.
func Noted(t testing.TB, conn *sql.DB) (*sql.DB, *[]string) {
	t.Helper()
	var path string
	if err := conn.QueryRow(`SELECT file FROM pragma_database_list WHERE name = 'main'`).Scan(&path); err != nil {
		t.Fatalf("dbtest: database file: %v", err)
	}
	seen := &[]string{}
	pool := sql.OpenDB(noted{"file:" + path + "?_pragma=busy_timeout(5000)&_pragma=foreign_keys(ON)&_txlock=immediate", seen})
	t.Cleanup(func() { _ = pool.Close() })
	return pool, seen
}

// Reads is how many of the noted statements read and write nothing.
func Reads(seen []string) (n int) {
	for _, q := range seen {
		// sqlc puts its "-- name:" line first.
		if _, after, ok := strings.Cut(q, "\n"); ok && strings.HasPrefix(q, "--") {
			q = after
		}
		if q = strings.TrimSpace(q); strings.HasPrefix(q, "SELECT") || strings.HasPrefix(q, "WITH") {
			n++
		}
	}
	return n
}

// noted opens connections that note every statement they prepare; without
// the driver's shortcuts, database/sql prepares them all.
type noted struct {
	dsn  string
	seen *[]string
}

func (n noted) Connect(context.Context) (driver.Conn, error) {
	c, err := (&sqlite.Driver{}).Open(n.dsn)
	return notedConn{c, n.seen}, err
}

func (n noted) Driver() driver.Driver { return &sqlite.Driver{} }

type notedConn struct {
	driver.Conn
	seen *[]string
}

func (c notedConn) Prepare(query string) (driver.Stmt, error) {
	*c.seen = append(*c.seen, query)
	return c.Conn.Prepare(query)
}
