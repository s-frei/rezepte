package collection

import (
	"context"
	"database/sql"
	"fmt"
	"slices"
	"testing"
	"time"

	"github.com/s-frei/rezepte/service/internal/db"
	"github.com/s-frei/rezepte/service/internal/db/dbtest"
	"github.com/s-frei/rezepte/service/internal/db/sqlc"
	"github.com/s-frei/rezepte/service/internal/recipe"
	"github.com/s-frei/rezepte/service/internal/user"
)

// counted counts the statements sent through it.
type counted struct {
	sqlc.DBTX
	n int
}

func (c *counted) ExecContext(ctx context.Context, query string, args ...any) (sql.Result, error) {
	c.n++
	return c.DBTX.ExecContext(ctx, query, args...)
}

func (c *counted) QueryContext(ctx context.Context, query string, args ...any) (*sql.Rows, error) {
	c.n++
	return c.DBTX.QueryContext(ctx, query, args...)
}

func (c *counted) QueryRowContext(ctx context.Context, query string, args ...any) *sql.Row {
	c.n++
	return c.DBTX.QueryRowContext(ctx, query, args...)
}

// Filling a collection and putting a recipe at its front must not cost a
// statement per member.
func TestMembersAreWrittenInThreeStatementsHoweverMany(t *testing.T) {
	ctx := context.Background()
	conn := dbtest.Open(t)
	u, err := user.NewService(conn, "").Create(ctx, user.CreateParams{Username: "sam", Password: "pw", Role: user.RoleAdmin})
	if err != nil {
		t.Fatal(err)
	}
	recipes := recipe.NewService(conn, "")
	ids := make([]string, 12)
	for i := range ids {
		r, err := recipes.Create(ctx, u.ID, recipe.Input{Title: fmt.Sprint("Dal ", i), Servings: 1, Tags: []string{}, Steps: []recipe.Step{{Text: "Simmer."}},
			IngredientGroups: []recipe.IngredientGroup{{Ingredients: []recipe.Ingredient{{Name: "Water"}}}}})
		if err != nil {
			t.Fatal(err)
		}
		ids[i] = r.ID
	}
	now := db.FormatTime(time.Now())
	if err := sqlc.New(conn).InsertCollection(ctx, sqlc.InsertCollectionParams{
		ID: "c", Slug: "c", Title: "C", CreatedBy: u.ID, CreatedAt: now, UpdatedBy: u.ID, UpdatedAt: now,
	}); err != nil {
		t.Fatal(err)
	}
	c := &counted{DBTX: conn}
	q := sqlc.New(c)
	// The last recipe stays out; an unknown and a repeated id take no place.
	in := slices.Concat(ids[:5], []string{"no-such-recipe", ids[0]}, ids[5:11])
	if added, err := appendMembers(ctx, q, "c", in); err != nil || added != 11 || c.n != 3 {
		t.Fatalf("appendMembers = %d, %v in %d statements; want 11 in 3", added, err, c.n)
	}
	c.n = 0
	if added, err := appendMembers(ctx, q, "c", ids[11:]); err != nil || added != 1 {
		t.Fatalf("appendMembers = %d, %v; want 1", added, err)
	}
	if err := moveLast(ctx, q, "c", ids[11], 0); err != nil || c.n != 6 {
		t.Fatalf("append and moveLast = %v in %d statements; want 6", err, c.n)
	}
	rows, err := q.ListCollectionRecipes(ctx, "c")
	if err != nil {
		t.Fatal(err)
	}
	for i, r := range rows {
		want := slices.Concat(ids[11:], ids[:11])[i]
		if r.ID != want || r.Position != int64(i) {
			t.Errorf("place %d holds %s at position %d, want %s at %d", i, r.ID, r.Position, want, i)
		}
	}
}
