package mealplan

import (
	"context"
	"database/sql"
	"testing"

	"github.com/s-frei/rezepte/service/internal/db/dbtest"
	"github.com/s-frei/rezepte/service/internal/db/sqlc"
	"github.com/s-frei/rezepte/service/internal/shopping"
	"github.com/s-frei/rezepte/service/internal/user"
)

// writes counts the statements that change the database.
type writes struct {
	sqlc.DBTX
	n int
}

func (w *writes) ExecContext(ctx context.Context, query string, args ...any) (sql.Result, error) {
	w.n++
	return w.DBTX.ExecContext(ctx, query, args...)
}

// The personal plan is made by a person's first read; every read after it,
// the shell's on each page load among them, sends no write statement.
func TestPlansWriteOnlyOnFirstRead(t *testing.T) {
	ctx := context.Background()
	conn := dbtest.Open(t)
	anna, err := user.NewService(conn, "").Create(ctx, user.CreateParams{Username: "anna", Password: "pw", Role: user.RoleUser})
	if err != nil {
		t.Fatal(err)
	}
	svc := NewService(conn, shopping.NewService(conn))
	w := &writes{DBTX: conn}
	svc.q = sqlc.New(w)

	first, _, err := svc.Plans(ctx, anna.ID)
	if err != nil {
		t.Fatal(err)
	}
	if len(first) != 1 || !first[0].Personal || w.n != 1 {
		t.Fatalf("first read: plans %+v, %d writes, want the personal plan and 1", first, w.n)
	}
	w.n = 0
	again, _, err := svc.Plans(ctx, anna.ID)
	if err != nil {
		t.Fatal(err)
	}
	if _, _, err := svc.PlansWeek(ctx, anna.ID, "2026-11-16", "2026-11-22"); err != nil {
		t.Fatal(err)
	}
	if len(again) != 1 || again[0].ID != first[0].ID || w.n != 0 {
		t.Errorf("later reads: plans %+v, %d writes, want the same plan and 0", again, w.n)
	}
}
