package db_test

import (
	"context"
	"errors"
	"slices"
	"sync"
	"testing"
	"testing/synctest"
	"time"

	"github.com/s-frei/rezepte/service/internal/db"
	"github.com/s-frei/rezepte/service/internal/db/dbtest"
	"github.com/s-frei/rezepte/service/internal/db/sqlc"
)

// Every way a statement writes waits for its turn, in the order they came,
// far longer than busy_timeout. The clock is synctest's: it moves only while
// every goroutine waits, so the machine's speed plays no part.
func TestWritersTakeTurns(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		conn := dbtest.Open(t)
		if _, err := conn.ExecContext(t.Context(), `CREATE TABLE turns (n INTEGER)`); err != nil {
			t.Fatal(err)
		}
		const insert = `INSERT INTO turns (n) VALUES (?)`
		ways := []func(ctx context.Context, n int) error{
			func(ctx context.Context, n int) error {
				tx, err := conn.BeginTx(ctx, nil)
				if err != nil {
					return err
				}
				defer func() { _ = tx.Rollback() }()
				if _, err := tx.ExecContext(ctx, insert, n); err != nil {
					return err
				}
				return tx.Commit()
			},
			func(ctx context.Context, n int) error {
				_, err := conn.ExecContext(ctx, insert, n)
				return err
			},
			func(ctx context.Context, n int) error {
				return conn.QueryRowContext(ctx, insert+` RETURNING n`, n).Scan(&n)
			},
		}

		release := dbtest.HoldWrites(t, conn)
		var wg sync.WaitGroup
		var want []int
		for n := range 24 {
			want = append(want, n)
			wg.Go(func() {
				if err := ways[n%len(ways)](t.Context(), n); err != nil {
					t.Errorf("writer %d: %v", n, err)
				}
			})
			synctest.Wait() // until this writer waits, so the next comes after it
		}
		time.Sleep(20 * time.Second)

		// Readers need no turn.
		var count int
		if err := conn.QueryRowContext(t.Context(), `SELECT count(*) FROM turns`).Scan(&count); err != nil || count != 0 {
			t.Errorf("read beside the writer = %d (%v), want 0", count, err)
		}
		release()
		wg.Wait()

		rows, err := conn.QueryContext(t.Context(), `SELECT n FROM turns ORDER BY rowid`)
		if err != nil {
			t.Fatal(err)
		}
		defer rows.Close()
		var got []int
		for rows.Next() {
			var n int
			if err := rows.Scan(&n); err != nil {
				t.Fatal(err)
			}
			got = append(got, n)
		}
		if err := rows.Err(); err != nil || !slices.Equal(got, want) {
			t.Errorf("writers served as %v (%v), want %v", got, err, want)
		}
	})
}

// A turn that never comes ends in an error, and a writer that gave up leaves
// the line working.
func TestWriterGivesUp(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		conn := dbtest.Open(t)
		write := func(ctx context.Context) error {
			return db.Tx(ctx, conn, func(q *sqlc.Queries) error { return q.SetLinkPreviewMinutes(ctx, 60) })
		}
		release := dbtest.HoldWrites(t, conn)
		if err := write(t.Context()); !errors.Is(err, db.ErrNoTurn) || !db.IsBusy(err) {
			t.Errorf("behind a writer that never ends: %v, want ErrNoTurn", err)
		}
		ctx, cancel := context.WithTimeout(t.Context(), time.Second)
		defer cancel()
		if err := write(ctx); !errors.Is(err, context.DeadlineExceeded) {
			t.Errorf("with a deadline of its own: %v, want DeadlineExceeded", err)
		}
		release()
		if err := write(t.Context()); err != nil {
			t.Errorf("after the writer ended: %v", err)
		}
	})
}
