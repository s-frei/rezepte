package mealplan_test

import (
	"fmt"
	"testing"

	"github.com/s-frei/rezepte/service/internal/db/dbtest"
	"github.com/s-frei/rezepte/service/internal/mealplan"
	"github.com/s-frei/rezepte/service/internal/recipe"
	"github.com/s-frei/rezepte/service/internal/shopping"
)

// The plan's shopping preview and putting it on a list read the same number
// of statements for two recipes as for twelve, each with a linked recipe of
// its own and one they all share.
func TestPlanToListReadsTheSameHoweverManyMeals(t *testing.T) {
	e := setup(t)
	conn, seen := dbtest.Noted(t, e.conn)
	svc := mealplan.NewService(conn, shopping.NewService(conn))
	mk := func(title string, lines ...recipe.Ingredient) recipe.Recipe {
		r, err := e.recipes.Create(t.Context(), e.a.ID, recipe.Input{
			Title: title, Servings: 2, Tags: []string{}, Steps: []recipe.Step{{Text: "Cook."}},
			IngredientGroups: []recipe.IngredientGroup{{Ingredients: lines}},
		})
		if err != nil {
			t.Fatal(err)
		}
		return r
	}
	link := func(r recipe.Recipe) recipe.Ingredient {
		return recipe.Ingredient{Quantity: new(1.0), Name: r.Title, LinkedRecipeID: &r.ID, LinkedAs: recipe.LinkServings}
	}
	stock := mk("Stock", recipe.Ingredient{Name: "Water"}, recipe.Ingredient{Name: "Salt"})
	type count struct{ preview, toList, again int }
	counts := map[int]count{}
	for _, n := range []int{2, 12} {
		p, err := e.svc.Create(t.Context(), e.a.ID, fmt.Sprintf("Plan of %d", n))
		if err != nil {
			t.Fatal(err)
		}
		// Every meal is planned twice: once for a new list, once more onto it.
		all := []shopping.IngredientPick{{Index: 0}, {Index: 1}, {Index: 2}}
		first, second := mealplan.ToList{NewListName: new("Week")}, mealplan.ToList{}
		for i := range n {
			sauce := mk(fmt.Sprintf("Sauce %d of %d", i, n), recipe.Ingredient{Name: "Cream"}, link(stock))
			meal := mk(fmt.Sprintf("Meal %d of %d", i, n), recipe.Ingredient{Name: "Rice"}, link(sauce), link(stock))
			first.Picks = append(first.Picks, mealplan.ToListPick{EntryID: e.planned(t, e.a.ID, p.ID, meal, 3), Include: all})
			second.Picks = append(second.Picks, mealplan.ToListPick{EntryID: e.planned(t, e.a.ID, p.ID, meal, 2), Include: all})
		}
		reads := func(call func() error) int {
			t.Helper()
			*seen = nil
			if err := call(); err != nil {
				t.Fatal(err)
			}
			return dbtest.Reads(*seen)
		}
		// The meals so far, every sauce and the stock they share.
		toList := func(in mealplan.ToList, meals int) func() error {
			return func() error {
				_, listID, err := svc.ToList(t.Context(), e.a.ID, p.ID, mon, sun, in)
				if err != nil {
					return err
				}
				if l := e.list(t, e.a.ID, listID); len(l.Entries) != meals+n+1 {
					return fmt.Errorf("%d entries on the list, want %d", len(l.Entries), meals+n+1)
				}
				second.ListID = &listID
				return nil
			}
		}
		var c count
		c.preview = reads(func() error {
			pv, err := svc.Preview(t.Context(), e.a.ID, p.ID, mon, sun, false)
			if err == nil && (len(pv.Entries) != 2*n || len(pv.Linked) != n+1) {
				err = fmt.Errorf("preview of %d entries and %d linked recipes, want %d and %d", len(pv.Entries), len(pv.Linked), 2*n, n+1)
			}
			return err
		})
		c.toList = reads(toList(first, n))
		// second names the list only now.
		c.again = reads(func() error { return toList(second, 2*n)() })
		counts[n] = c
	}
	if counts[2] != counts[12] {
		t.Fatalf("statements that read (preview, onto a new list, more onto it): %+v for 2 recipes, %+v for 12; want the same", counts[2], counts[12])
	}
}
