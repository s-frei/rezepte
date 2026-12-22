package recipe

import (
	"context"
	"database/sql"
	"testing"

	"github.com/s-frei/rezepte/service/internal/db/dbtest"
	"github.com/s-frei/rezepte/service/internal/db/sqlc"
	"github.com/s-frei/rezepte/service/internal/user"
)

// counted counts the statements that return rows.
type counted struct {
	sqlc.DBTX
	queries int
}

func (c *counted) QueryContext(ctx context.Context, query string, args ...any) (*sql.Rows, error) {
	c.queries++
	return c.DBTX.QueryContext(ctx, query, args...)
}

// Every recipe read asks which recipes lead to it; that must not cost a
// statement per recipe found.
func TestUsersTakesTwoStatementsHoweverManyLeadThere(t *testing.T) {
	ctx := context.Background()
	conn := dbtest.Open(t)
	u, err := user.NewService(conn, "").Create(ctx, user.CreateParams{Username: "sam", Password: "pw", Role: user.RoleAdmin})
	if err != nil {
		t.Fatal(err)
	}
	svc := NewService(conn, "")
	in := Input{Title: "Stock", Servings: 1, Tags: []string{}, Steps: []Step{{Text: "Simmer."}},
		IngredientGroups: []IngredientGroup{{Ingredients: []Ingredient{{Name: "Water"}}}}}
	base, err := svc.Create(ctx, u.ID, in)
	if err != nil {
		t.Fatal(err)
	}
	// A chain of six, each linking the one before, so all lead to the stock.
	last := base.ID
	for range 6 {
		in.IngredientGroups[0].Ingredients = []Ingredient{{Quantity: new(1.0), Name: "Stock", LinkedRecipeID: &last, LinkedAs: LinkRecipes}}
		r, err := svc.Create(ctx, u.ID, in)
		if err != nil {
			t.Fatal(err)
		}
		last = r.ID
	}
	c := &counted{DBTX: conn}
	usedIn, cannotLink, err := users(ctx, sqlc.New(c), base.ID)
	if err != nil {
		t.Fatal(err)
	}
	if len(usedIn) != 1 || len(cannotLink) != 6 || c.queries != 2 {
		t.Fatalf("used in %d, cannot link %d, in %d statements; want 1, 6 and 2", len(usedIn), len(cannotLink), c.queries)
	}
}
