package shopping_test

import (
	"fmt"
	"testing"

	"github.com/s-frei/rezepte/service/internal/db/dbtest"
	"github.com/s-frei/rezepte/service/internal/recipe"
	"github.com/s-frei/rezepte/service/internal/shopping"
)

// Putting a recipe on a list, and the add dialog's read of the list's linked
// recipes, read the same number of statements whether the recipe links two
// recipes or twelve: each is loaded once, in statements for all of them.
func TestAnAddReadsTheSameHoweverManyRecipesItLinks(t *testing.T) {
	e := setup(t)
	conn, seen := dbtest.Noted(t, e.conn)
	svc := shopping.NewService(conn)
	// A dish that links n sauces, each of which links the stock.
	stock := e.recipe(t, "Stock", 2, line(1, "l", "Water"))
	dish := func(n int) recipe.Recipe {
		lines := []recipe.Ingredient{line(200, "g", "Rice")}
		for i := range n {
			sauce := e.recipe(t, fmt.Sprintf("Sauce %d of %d", i, n), 2, line(100, "ml", "Cream"), line(1, "", "Onion"), link(1, stock, recipe.LinkRecipes))
			lines = append(lines, link(1, sauce, recipe.LinkServings))
		}
		return e.recipe(t, fmt.Sprintf("Dish of %d", n), 2, lines...)
	}
	type count struct{ add, again, preview int }
	counts := map[int]count{}
	for _, n := range []int{2, 12} {
		r, listID := dish(n), e.list(t).ID
		reads := func(call func() error) int {
			t.Helper()
			*seen = nil
			if err := call(); err != nil {
				t.Fatal(err)
			}
			return dbtest.Reads(*seen)
		}
		add := func(entries int) func() error {
			return func() error {
				l, err := svc.AddRecipe(t.Context(), e.a.ID, listID, r.ID, r.Servings, everything(r), nil)
				if err == nil && len(l.Entries) != entries {
					err = fmt.Errorf("%d entries on the list, want %d", len(l.Entries), entries)
				}
				return err
			}
		}
		var c count
		c.add = reads(add(1 + n)) // the dish and its sauces
		// A second dish joins the blocks that are there, each held against
		// its recipe line by line.
		c.again = reads(add(2 + n))
		c.preview = reads(func() error {
			linked, err := svc.LinkedRecipes(t.Context(), e.a.ID, listID)
			if err == nil && len(linked) != n {
				err = fmt.Errorf("%d linked recipes, want %d", len(linked), n)
			}
			return err
		})
		counts[n] = c
	}
	if counts[2] != counts[12] {
		t.Fatalf("statements that read (first add, second add, linked recipes): %+v for 2 linked recipes, %+v for 12; want the same", counts[2], counts[12])
	}
}
