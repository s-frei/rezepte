package recipe

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"reflect"
	"strings"
	"testing"

	"github.com/s-frei/rezepte/service/internal/db/dbtest"
	"github.com/s-frei/rezepte/service/internal/db/sqlc"
	"github.com/s-frei/rezepte/service/internal/problem"
	"github.com/s-frei/rezepte/service/internal/user"
)

// counted counts the statements that return rows, and in all every statement.
type counted struct {
	sqlc.DBTX
	queries, all int
}

func (c *counted) QueryContext(ctx context.Context, query string, args ...any) (*sql.Rows, error) {
	c.queries++
	c.all++
	return c.DBTX.QueryContext(ctx, query, args...)
}

func (c *counted) QueryRowContext(ctx context.Context, query string, args ...any) *sql.Row {
	c.all++
	return c.DBTX.QueryRowContext(ctx, query, args...)
}

func (c *counted) ExecContext(ctx context.Context, query string, args ...any) (sql.Result, error) {
	c.all++
	return c.DBTX.ExecContext(ctx, query, args...)
}

// linking is a service with a stock, n sauces that each link it, and a dish
// that links every sauce.
func linking(t *testing.T, n int) (svc *Service, admin user.User, stock, dish Recipe, sauces []string) {
	t.Helper()
	ctx := context.Background()
	conn := dbtest.Open(t)
	admin, err := user.NewService(conn, "").Create(ctx, user.CreateParams{Username: "sam", Password: "pw", Role: user.RoleAdmin})
	if err != nil {
		t.Fatal(err)
	}
	svc = NewService(conn, "")
	create := func(title string, lines ...Ingredient) Recipe {
		t.Helper()
		r, err := svc.Create(ctx, admin.ID, Input{Title: title, Servings: 1, Tags: []string{"base"},
			Steps:            []Step{{Text: "Simmer for 5 minutes.", Times: []StepTime{{Phrase: "5 minutes", Seconds: 300}}}},
			IngredientGroups: []IngredientGroup{{Ingredients: lines}}})
		if err != nil {
			t.Fatal(err)
		}
		return r
	}
	link := func(id string) Ingredient {
		return Ingredient{Quantity: new(1.0), Name: "Linked " + id, LinkedRecipeID: &id, LinkedAs: LinkRecipes}
	}
	stock = create("Stock", Ingredient{Name: "Water"})
	var lines []Ingredient
	for i := range n {
		sauce := create(fmt.Sprintf("Sauce %d", i), Ingredient{Name: "Butter"}, link(stock.ID))
		sauces = append(sauces, sauce.ID)
		lines = append(lines, link(sauce.ID))
	}
	return svc, admin, stock, create("Dish", lines...), sauces
}

// The most used read of the app must not cost statements per linked recipe,
// and what it embeds is what each of them holds on its own.
func TestARecipeReadsTheSameStatementsHoweverManyItLinks(t *testing.T) {
	ctx := context.Background()
	reads := func(n int) int {
		svc, _, stock, dish, sauces := linking(t, n)
		c := &counted{DBTX: svc.conn}
		svc.q = sqlc.New(c)
		got, err := svc.ByID(ctx, dish.ID)
		if err != nil {
			t.Fatal(err)
		}
		all := c.all
		if len(got.LinkedRecipes) != n {
			t.Fatalf("%d linked recipes, want %d", len(got.LinkedRecipes), n)
		}
		for i, l := range got.LinkedRecipes {
			own, err := svc.ByID(ctx, sauces[i])
			if err != nil {
				t.Fatal(err)
			}
			if l.ID != own.ID || l.Title != own.Title || !reflect.DeepEqual(l.IngredientGroups, own.IngredientGroups) ||
				!reflect.DeepEqual(l.Steps, own.Steps) || !reflect.DeepEqual(l.Images, own.Images) {
				t.Errorf("linked recipe %d is %+v, on its own %+v", i, l, own)
			}
			if len(l.Links) != 1 || l.Links[0].ID != stock.ID {
				t.Errorf("linked recipe %d names the links %+v, want the stock", i, l.Links)
			}
		}
		return all
	}
	// 14 without links, eight for all the linked recipes and one for their links.
	if two, twenty := reads(2), reads(MaxLinks); two != twenty || twenty != 23 {
		t.Fatalf("a recipe that links 2 reads %d statements, one that links %d reads %d; want 23 for both", two, MaxLinks, twenty)
	}
}

// A save checks every linked line; that is one statement for all of them.
func TestLinksAreCheckedInOneStatement(t *testing.T) {
	ctx := context.Background()
	svc, _, _, dish, _ := linking(t, 5)
	c := &counted{DBTX: svc.conn}
	if err := checkLinks(ctx, sqlc.New(c), "", dish.IngredientGroups); err != nil || c.all != 1 {
		t.Fatalf("checkLinks = %v in %d statements, want 1", err, c.all)
	}
	missing := "none"
	dish.IngredientGroups[0].Ingredients[3].LinkedRecipeID = &missing
	var refused *LinkError
	if err := checkLinks(ctx, sqlc.New(c), "", dish.IngredientGroups); !errors.As(err, &refused) || refused.Ingredient != 3 || refused.Code != problem.NotFound {
		t.Fatalf("checkLinks with a missing recipe = %v, want line 3 refused as not found", err)
	}
}

// Deleting a recipe others link reads those others together: per recipe
// only its lines are renamed and its search entry rewritten.
func TestKeepTitleReadsTheLinkingRecipesTogether(t *testing.T) {
	ctx := context.Background()
	statements := func(n int) int {
		svc, _, stock, _, _ := linking(t, n)
		row, err := svc.q.GetRecipe(ctx, stock.ID)
		if err != nil {
			t.Fatal(err)
		}
		row.Title = "Broth"
		c := &counted{DBTX: svc.conn}
		if err := keepTitle(ctx, sqlc.New(c), row); err != nil {
			t.Fatal(err)
		}
		return c.all
	}
	// Five to read them all; per recipe one rename and five for the search.
	if two, six := statements(2), statements(6); two != 5+2*6 || six != 5+6*6 {
		t.Fatalf("keeping the title in 2 recipes took %d statements, in 6 %d; want %d and %d", two, six, 5+2*6, 5+6*6)
	}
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

// A new recipe's slug must not cost a statement per recipe of its title.
func TestFreeSlugTakesOneStatementHoweverManyShareTheTitle(t *testing.T) {
	ctx := context.Background()
	conn := dbtest.Open(t)
	u, err := user.NewService(conn, "").Create(ctx, user.CreateParams{Username: "sam", Password: "pw", Role: user.RoleAdmin})
	if err != nil {
		t.Fatal(err)
	}
	svc := NewService(conn, "")
	in := Input{Title: "Dal", Servings: 1, Tags: []string{}, Steps: []Step{{Text: "Simmer."}},
		IngredientGroups: []IngredientGroup{{Ingredients: []Ingredient{{Name: "Water"}}}}}
	for _, title := range []string{"Dal", "Dal", "Dal", "Dal", "Dal 20 minutes", "Dalmatian", "New"} {
		in.Title = title
		if _, err := svc.Create(ctx, u.ID, in); err != nil {
			t.Fatal(err)
		}
	}
	for base, want := range map[string]string{"dal": "dal-5", "dalmatian": "dalmatian-2", "new": "new-3", "pho": "pho"} {
		c := &counted{DBTX: conn}
		if got, err := freeSlug(ctx, sqlc.New(c), base); err != nil || got != want || c.queries != 1 {
			t.Errorf("freeSlug(%q) = %q, %v in %d statements; want %q in 1", base, got, err, c.queries, want)
		}
	}
}

// savedBetween runs save once, just before the statement named at.
type savedBetween struct {
	sqlc.DBTX
	at   string
	save func()
}

func (s *savedBetween) QueryContext(ctx context.Context, query string, args ...any) (*sql.Rows, error) {
	if s.save != nil && strings.Contains(query, "-- name: "+s.at+" ") {
		save := s.save
		s.save = nil
		save()
	}
	return s.DBTX.QueryContext(ctx, query, args...)
}

// A save gives the steps new ids. One that lands between the reads of a recipe
// must not take the read down with rows of steps it has not seen.
func TestARecipeSavedWhileItIsReadIsStillRead(t *testing.T) {
	ctx := context.Background()
	for _, at := range []string{"ListStepReferencesByRecipes", "ListStepTimesByRecipes", "ListStepPhotosByRecipes"} {
		t.Run(at, func(t *testing.T) {
			svc, _, stock, _, _ := linking(t, 0)
			raced := &savedBetween{DBTX: svc.conn, at: at, save: func() {
				for _, stmt := range []string{
					`DELETE FROM steps WHERE recipe_id = ?`,
					`INSERT INTO steps (id, recipe_id, position, text) VALUES ('new', ?, 0, 'Boil the water for 5 minutes.')`,
					`INSERT INTO images (id, recipe_id, filename, width, height, size_bytes, position, created_at)
						VALUES ('photo', ?, 'pot.jpg', 1, 1, 1, 0, '2026-01-01T00:00:00Z')`,
					`INSERT INTO step_references (step_id, ingredient_id, word, position)
						SELECT 'new', i.id, 'water', 0 FROM ingredients i JOIN ingredient_groups g ON g.id = i.group_id WHERE g.recipe_id = ?`,
					`INSERT INTO step_times (step_id, phrase, seconds, position) SELECT id, '5 minutes', 300, 0 FROM steps WHERE recipe_id = ?`,
					`INSERT INTO step_photos (step_id, image_id, phrase, position) SELECT id, 'photo', 'Boil', 0 FROM steps WHERE recipe_id = ?`,
				} {
					if _, err := svc.conn.ExecContext(ctx, stmt, stock.ID); err != nil {
						t.Fatal(err)
					}
				}
			}}
			svc.q = sqlc.New(raced)
			content, err := svc.contents(ctx, []string{stock.ID})
			if err != nil {
				t.Fatal(err)
			}
			if raced.save != nil {
				t.Fatal("nothing was saved in between")
			}
			if steps := content[stock.ID].steps; len(steps) != 1 || steps[0].Text != "Simmer for 5 minutes." {
				t.Fatalf("steps = %+v, want the one that was read", steps)
			}
		})
	}
}
