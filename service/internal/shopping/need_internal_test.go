package shopping

import (
	"context"
	"fmt"
	"math"
	"math/rand/v2"
	"testing"

	"github.com/s-frei/rezepte/service/internal/db/dbtest"
	"github.com/s-frei/rezepte/service/internal/db/sqlc"
	"github.com/s-frei/rezepte/service/internal/recipe"
	"github.com/s-frei/rezepte/service/internal/user"
)

// The need of a block is to the bit what SQLite's SUM gives for the same
// needs in the same order, also where a plain sum is not: one bit decides
// whether a need is over the 1 % that still counts as whole recipes.
func TestBlockNeedIsWhatSQLiteSums(t *testing.T) {
	conn := dbtest.Open(t)
	if _, err := conn.Exec(`CREATE TABLE sums (g INTEGER NOT NULL, x REAL NOT NULL); CREATE INDEX sums_g ON sums(g)`); err != nil {
		t.Fatal(err)
	}
	// Three needs a plain sum gets wrong in the last bit.
	fixed := []float64{0.1, 0.2, 0.3}
	plain := fixed[0] + fixed[1] + fixed[2]
	if got := (&block{needs: fixed}).need(); got == plain || got != 0.6 {
		t.Fatalf("need of %v = %v, want 0.6 where a plain sum gives %v", fixed, got, plain)
	}
	r := rand.New(rand.NewPCG(7, 11))
	groups := [][]float64{fixed}
	for range 4000 {
		batch := float64(1 + r.IntN(12))
		var needs []float64
		switch n := 1 + r.IntN(12); r.IntN(3) {
		case 0: // what lines hold: thirds, three decimals, at other servings
			for range n {
				needs = append(needs, []float64{1.0 / 3, 2.0 / 3, 0.667, 0.333, 2.6, 0.1, 1, 0.25}[r.IntN(8)]*batch*float64(1+r.IntN(9))/float64(1+r.IntN(9)))
			}
		case 1: // anything
			for range n {
				needs = append(needs, r.Float64()*math.Pow(10, float64(r.IntN(7)-3)))
			}
		case 2: // parts of a need 1 % over whole recipes, or a bit beside it
			total := batch * float64(1+r.IntN(5)) * wholeSlack
			total = math.Float64frombits(math.Float64bits(total) + uint64(r.IntN(3)) - 1)
			for i := range n {
				part := total * r.Float64() / float64(n-i)
				needs, total = append(needs, part), total-part
			}
			needs = append(needs, total)
		}
		groups = append(groups, needs)
	}
	tx, err := conn.Begin()
	if err != nil {
		t.Fatal(err)
	}
	for g, needs := range groups {
		for _, x := range needs {
			if _, err := tx.Exec(`INSERT INTO sums (g, x) VALUES (?, ?)`, g, x); err != nil {
				t.Fatal(err)
			}
		}
	}
	if err := tx.Commit(); err != nil {
		t.Fatal(err)
	}
	// The shape of the read an add used to make per block: a sum over the rows
	// an index finds for it.
	rows, err := conn.Query(`SELECT g.g, (SELECT COALESCE(SUM(s.x), 0) FROM sums s WHERE s.g = g.g) FROM (SELECT DISTINCT g FROM sums) g`)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = rows.Close() }()
	seen, differ, edge := 0, 0, 0
	for rows.Next() {
		var g int
		var want float64
		if err := rows.Scan(&g, &want); err != nil {
			t.Fatal(err)
		}
		seen++
		b := &block{needs: groups[g]}
		if got := b.need(); math.Float64bits(got) != math.Float64bits(want) {
			t.Fatalf("need of %v = %v, SQLite sums %v", groups[g], got, want)
		}
		plain := 0.0
		for _, x := range groups[g] {
			plain += x
		}
		if plain != want {
			differ++
			if Bought(plain, 1, false) != Bought(want, 1, false) {
				edge++
			}
		}
	}
	if err := rows.Err(); err != nil || seen != len(groups) {
		t.Fatalf("%d of %d sums read, %v", seen, len(groups), err)
	}
	if differ == 0 {
		t.Fatal("no case where a plain sum differs: the test holds nothing")
	}
	t.Logf("%d sums as SQLite's; a plain sum differs in %d of them, and in %d of those a list would buy another amount", seen, differ, edge)
}

// What an add holds of a block's need is what the statement it used to read
// per linked recipe answers, after every recipe of one change and when the
// next change reads the list.
func TestAnAddHoldsTheNeedSQLiteSums(t *testing.T) {
	ctx := context.Background()
	conn := dbtest.Open(t)
	u, err := user.NewService(conn, "").Create(ctx, user.CreateParams{Username: "anna", Password: "pw", Role: user.RoleSuperadmin})
	if err != nil {
		t.Fatal(err)
	}
	recipes, s := recipe.NewService(conn, t.TempDir()), NewService(conn)
	mk := func(title string, servings int, lines ...recipe.Ingredient) recipe.Recipe {
		t.Helper()
		r, err := recipes.Create(ctx, u.ID, recipe.Input{
			Title: title, Servings: servings, Tags: []string{}, Steps: []recipe.Step{{Text: "Cook."}},
			IngredientGroups: []recipe.IngredientGroup{{Ingredients: lines}},
		})
		if err != nil {
			t.Fatal(err)
		}
		return r
	}
	r := rand.New(rand.NewPCG(3, 5))
	var sauces, dishes []recipe.Recipe
	for i := range 5 {
		sauces = append(sauces, mk(fmt.Sprintf("Sauce %d", i), 3+2*i, recipe.Ingredient{Name: "Cream"}, recipe.Ingredient{Name: "Salt"}))
	}
	amounts := []float64{1.0 / 3, 0.667, 0.1, 2.6, 0.2, 0.3, 1}
	for i := range 12 {
		lines := []recipe.Ingredient{{Name: "Rice"}}
		for _, at := range r.Perm(len(sauces))[:2+r.IntN(3)] {
			lines = append(lines, recipe.Ingredient{
				Quantity: new(amounts[r.IntN(len(amounts))]), Name: sauces[at].Title, LinkedRecipeID: &sauces[at].ID,
				LinkedAs: []recipe.LinkForm{recipe.LinkServings, recipe.LinkRecipes}[r.IntN(2)],
			})
		}
		dishes = append(dishes, mk(fmt.Sprintf("Dish %d", i), 1+r.IntN(7), lines...))
	}
	l, err := s.Create(ctx, u.ID, "Week")
	if err != nil {
		t.Fatal(err)
	}
	// The statement join read once or twice per linked recipe, as it was.
	const old = `SELECT CAST((SELECT COALESCE(SUM(n.need * u.servings / u.base_servings), 0) FROM shopping_list_entry_needs n
             JOIN shopping_list_entries u ON u.id = n.entry_id
             WHERE n.linked_entry_id = e.id AND NOT EXISTS (SELECT 1 FROM hidden_shopping_entries h WHERE h.id = u.id)) AS REAL) AS need
FROM shopping_list_entries e WHERE e.list_id = ? AND e.recipe_id = ? AND e.linked = 1`
	compared := 0
	for change := range 5 {
		tx, err := conn.BeginTx(ctx, nil)
		if err != nil {
			t.Fatal(err)
		}
		q := sqlc.New(tx)
		a, err := startAdding(ctx, q, l.ID)
		if err != nil {
			t.Fatal(err)
		}
		same := func(when string) {
			t.Helper()
			for id, b := range a.blocks {
				var want float64
				if err := tx.QueryRowContext(ctx, old, l.ID, id).Scan(&want); err != nil {
					t.Fatal(err)
				}
				if got := b.need(); math.Float64bits(got) != math.Float64bits(want) {
					t.Fatalf("change %d, %s: need of a block with %d needs = %v, SQLite sums %v", change, when, len(b.needs), got, want)
				}
				compared++
			}
		}
		same("as read")
		for range 8 {
			d := dishes[r.IntN(len(dishes))]
			listed, err := recipe.ListedByID(ctx, q, []string{d.ID})
			if err != nil {
				t.Fatal(err)
			}
			var all []IngredientPick
			for i := range d.IngredientGroups[0].Ingredients {
				all = append(all, IngredientPick{Index: i})
			}
			if err := s.addRecipe(ctx, q, u.ID, a, d.ID, listed[d.ID], 1+r.IntN(9), all, nil, nil); err != nil {
				t.Fatal(err)
			}
			same("after an add")
		}
		if err := tx.Commit(); err != nil {
			t.Fatal(err)
		}
	}
	if compared == 0 {
		t.Fatal("no block compared")
	}
}
