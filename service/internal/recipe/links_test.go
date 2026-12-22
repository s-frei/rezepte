package recipe_test

import (
	"cmp"
	"context"
	"encoding/json"
	"errors"
	"reflect"
	"strings"
	"testing"

	"github.com/s-frei/rezepte/service/internal/problem"
	"github.com/s-frei/rezepte/service/internal/recipe"
)

// linked is a line that links the recipe id, counting n of it in form.
func linked(name, id string, n float64, form recipe.LinkForm) recipe.Ingredient {
	return recipe.Ingredient{Quantity: &n, Name: name, LinkedRecipeID: &id, LinkedAs: form}
}

// doc is a recipe with lines as its one group and one step.
func doc(title string, servings int, lines ...recipe.Ingredient) recipe.Input {
	return recipe.Input{
		Title: title, Servings: servings, Tags: []string{},
		IngredientGroups: []recipe.IngredientGroup{{Ingredients: lines}},
		Steps:            []recipe.Step{{Text: "Make the " + title + "."}},
	}
}

func mustCreate(t *testing.T, svc *recipe.Service, uid string, in recipe.Input) recipe.Recipe {
	t.Helper()
	r, err := svc.Create(context.Background(), uid, in)
	if err != nil {
		t.Fatalf("create %q: %v", in.Title, err)
	}
	return r
}

func mustUpdate(t *testing.T, svc *recipe.Service, uid, id string, in recipe.Input) recipe.Recipe {
	t.Helper()
	r, err := svc.Update(context.Background(), id, adminActor(uid), in)
	if err != nil {
		t.Fatalf("update %q: %v", in.Title, err)
	}
	return r
}

func mustRead(t *testing.T, svc *recipe.Service, id string) recipe.Recipe {
	t.Helper()
	r, err := svc.ByID(context.Background(), id)
	if err != nil {
		t.Fatalf("read %s: %v", id, err)
	}
	return r
}

// wantLinkError checks err is a *recipe.LinkError for field with code.
func wantLinkError(t *testing.T, err error, field string, code problem.Code) *recipe.LinkError {
	t.Helper()
	le, ok := errors.AsType[*recipe.LinkError](err)
	if !ok {
		t.Fatalf("error = %v, want a LinkError", err)
	}
	if le.Field != field || le.Code != code {
		t.Fatalf("refused %s with %s, want %s with %s", le.Field, le.Code, field, code)
	}
	return le
}

func TestValidateLinks(t *testing.T) {
	id := "some-recipe"
	many := make([]recipe.Ingredient, recipe.MaxLinks+1)
	for i := range many {
		many[i] = linked("Dough", id, 1, recipe.LinkRecipes)
	}
	gone := make([]recipe.Ingredient, recipe.MaxLinks+1)
	for i := range gone {
		gone[i] = recipe.Ingredient{Quantity: new(1.0), Name: "Dough", LinkedAs: recipe.LinkRecipes}
	}
	cases := []struct {
		name  string
		lines []recipe.Ingredient
		field string // "" when the lines are fine
		code  problem.Code
		index int
	}{
		{"plain", []recipe.Ingredient{{Name: "Salt"}}, "", "", 0},
		{"link", []recipe.Ingredient{linked("Dough", id, 1, recipe.LinkServings)}, "", "", 0},
		{"blank unit", []recipe.Ingredient{{Quantity: new(1.0), Unit: new(""), Name: "Dough", LinkedRecipeID: &id, LinkedAs: recipe.LinkServings}}, "", "", 0},
		{"deleted link", []recipe.Ingredient{{Quantity: new(1.0), Name: "Dough", LinkedAs: recipe.LinkServings}}, "", "", 0},
		{"no form", []recipe.Ingredient{{Quantity: new(1.0), Name: "Dough", LinkedRecipeID: &id}}, "linkedAs", problem.Required, 0},
		{"no quantity", []recipe.Ingredient{{Name: "Dough", LinkedRecipeID: &id, LinkedAs: recipe.LinkServings}}, "quantity", problem.Required, 0},
		{"quantity 0", []recipe.Ingredient{linked("Dough", id, 0, recipe.LinkServings)}, "quantity", problem.NotAboveMin, 0},
		{"unit", []recipe.Ingredient{{Quantity: new(1.0), Unit: new("g"), Name: "Dough", LinkedRecipeID: &id, LinkedAs: recipe.LinkServings}}, "unit", problem.Invalid, 0},
		{"at the cap", many[:recipe.MaxLinks], "", "", 0},
		{"over the cap", many, "linkedRecipeId", problem.TooMany, recipe.MaxLinks},
		{"deleted links do not count", gone, "", "", 0},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			err := recipe.ValidateLinks([]recipe.IngredientGroup{{Ingredients: c.lines}})
			if c.field == "" {
				if err != nil {
					t.Fatalf("refused: %v", err)
				}
				return
			}
			if le := wantLinkError(t, err, c.field, c.code); le.Ingredient != c.index {
				t.Fatalf("refused line %d, want %d", le.Ingredient, c.index)
			}
		})
	}
}

func TestLinkErrorLocation(t *testing.T) {
	bad := linked("Dough", "some-recipe", 1, recipe.LinkServings)
	bad.Unit = new("g")
	err := recipe.ValidateLinks([]recipe.IngredientGroup{
		{Ingredients: []recipe.Ingredient{{Name: "Salt"}}},
		{Ingredients: []recipe.Ingredient{{Name: "Ham"}, {Name: "Onion"}, bad}},
	})
	le := wantLinkError(t, err, "unit", problem.Invalid)
	if got, want := le.Location(), "body.ingredientGroups[1].ingredients[2].unit"; got != want {
		t.Fatalf("location = %q, want %q", got, want)
	}
}

func TestLinkRoundTrips(t *testing.T) {
	svc, uid := setup(t)
	dough := mustCreate(t, svc, uid, doc("Yeast dough", 3, recipe.Ingredient{Name: "Flour"}))
	tarte := mustCreate(t, svc, uid, doc("Tarte", 1,
		linked("Yeast dough", dough.ID, 1, recipe.LinkServings), recipe.Ingredient{Name: "Ham"}))

	lines := mustRead(t, svc, tarte.ID).IngredientGroups[0].Ingredients
	if l := lines[0]; l.LinkedRecipeID == nil || *l.LinkedRecipeID != dough.ID || l.LinkedAs != recipe.LinkServings || *l.Quantity != 1 {
		t.Fatalf("linked line = %+v", l)
	}
	if l := lines[1]; l.LinkedRecipeID != nil || l.LinkedAs != "" {
		t.Fatalf("plain line = %+v", l)
	}
	raw, err := json.Marshal(lines[1])
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(raw), "linked") {
		t.Fatalf("a plain line names the link: %s", raw)
	}
}

func TestLinkToUnknownRecipeRefused(t *testing.T) {
	ctx := context.Background()
	svc, uid := setup(t)
	in := doc("Tarte", 1, recipe.Ingredient{Name: "Ham"}, linked("Yeast dough", "no-such-recipe", 1, recipe.LinkServings))

	_, err := svc.Create(ctx, uid, in)
	if le := wantLinkError(t, err, "linkedRecipeId", problem.NotFound); le.Ingredient != 1 {
		t.Fatalf("refused line %d, want 1", le.Ingredient)
	}
	if n, err := svc.Count(ctx); err != nil || n != 0 {
		t.Fatalf("a refused create left %d recipes, %v", n, err)
	}

	tarte := mustCreate(t, svc, uid, doc("Tarte", 1, recipe.Ingredient{Name: "Ham"}))
	_, err = svc.Update(ctx, tarte.ID, adminActor(uid), in)
	_ = wantLinkError(t, err, "linkedRecipeId", problem.NotFound)
}

func TestSelfLinkRefused(t *testing.T) {
	svc, uid := setup(t)
	a := mustCreate(t, svc, uid, doc("A", 1, recipe.Ingredient{Name: "Salt"}))
	_, err := svc.Update(context.Background(), a.ID, adminActor(uid), doc("A", 1, linked("A", a.ID, 1, recipe.LinkRecipes)))
	if le := wantLinkError(t, err, "linkedRecipeId", problem.CircularLink); le.Msg != "a recipe cannot link itself" {
		t.Fatalf("msg = %q", le.Msg)
	}
}

// A links B, B links C: C may not link A, and a refused save changes nothing.
func TestCircleThroughChainRefused(t *testing.T) {
	svc, uid := setup(t)
	c := mustCreate(t, svc, uid, doc("C", 1, recipe.Ingredient{Name: "Salt"}))
	b := mustCreate(t, svc, uid, doc("B", 1, linked("C", c.ID, 1, recipe.LinkRecipes)))
	a := mustCreate(t, svc, uid, doc("A", 1, linked("B", b.ID, 1, recipe.LinkRecipes)))
	other := mustCreate(t, svc, uid, doc("Other", 1, recipe.Ingredient{Name: "Pepper"}))
	before := mustRead(t, svc, c.ID)

	in := doc("C changed", 1, recipe.Ingredient{Name: "Salt"})
	in.IngredientGroups = append(in.IngredientGroups, recipe.IngredientGroup{
		Name: new("More"),
		Ingredients: []recipe.Ingredient{
			linked("Other", other.ID, 1, recipe.LinkRecipes),
			linked("A", a.ID, 1, recipe.LinkRecipes),
		},
	})
	_, err := svc.Update(context.Background(), c.ID, adminActor(uid), in)
	if le := wantLinkError(t, err, "linkedRecipeId", problem.CircularLink); le.Group != 1 || le.Ingredient != 1 {
		t.Fatalf("refused %s, want group 1, ingredient 1", le.Location())
	}
	if after := mustRead(t, svc, c.ID); !reflect.DeepEqual(after, before) {
		t.Fatalf("the refused save changed the recipe:\n%+v\n%+v", before, after)
	}
}

// Two saves that would close a circle between them run at once: the write
// lock lets the second see the first's link, so exactly one is refused.
func TestCircleAcrossConcurrentSavesRefused(t *testing.T) {
	svc, uid := setup(t)
	for round := range 30 {
		a := mustCreate(t, svc, uid, doc("A", 1, recipe.Ingredient{Name: "Salt"}))
		b := mustCreate(t, svc, uid, doc("B", 1, recipe.Ingredient{Name: "Salt"}))
		start, errs := make(chan struct{}), make(chan error, 2)
		save := func(from, to recipe.Recipe) {
			<-start
			_, err := svc.Update(context.Background(), from.ID, adminActor(uid), doc(from.Title, 1, linked(to.Title, to.ID, 1, recipe.LinkRecipes)))
			errs <- err
		}
		go save(a, b)
		go save(b, a)
		close(start)
		first, second := <-errs, <-errs
		if (first == nil) == (second == nil) {
			t.Fatalf("round %d: errors %v and %v, want exactly one", round, first, second)
		}
		_ = wantLinkError(t, cmp.Or(first, second), "linkedRecipeId", problem.CircularLink)
	}
}

func TestDiamondIsNoCircle(t *testing.T) {
	svc, uid := setup(t)
	d := mustCreate(t, svc, uid, doc("D", 1, recipe.Ingredient{Name: "Salt"}))
	b := mustCreate(t, svc, uid, doc("B", 1, linked("D", d.ID, 1, recipe.LinkRecipes)))
	c := mustCreate(t, svc, uid, doc("C", 1, linked("D", d.ID, 1, recipe.LinkRecipes)))
	in := doc("A", 1, linked("B", b.ID, 1, recipe.LinkRecipes), linked("C", c.ID, 1, recipe.LinkRecipes))
	a := mustCreate(t, svc, uid, in)
	mustUpdate(t, svc, uid, a.ID, in)
}

// A client that does not know the link fields sends the line back without
// them: it becomes a plain line, never a refusal or half a link.
func TestPutWithoutLinkFieldsUnlinks(t *testing.T) {
	svc, uid := setup(t)
	dough := mustCreate(t, svc, uid, doc("Yeast dough", 3, recipe.Ingredient{Name: "Flour"}))
	tarte := mustCreate(t, svc, uid, doc("Tarte", 1, linked("Yeast dough", dough.ID, 2, recipe.LinkServings)))

	in := tarte.Input
	line := &in.IngredientGroups[0].Ingredients[0]
	line.LinkedRecipeID, line.LinkedAs = nil, ""
	got := mustUpdate(t, svc, uid, tarte.ID, in).IngredientGroups[0].Ingredients[0]
	if got.LinkedRecipeID != nil || got.LinkedAs != "" || got.Name != "Yeast dough" || got.Quantity == nil || *got.Quantity != 2 {
		t.Fatalf("line = %+v, want a plain one with its name and quantity", got)
	}
}

func TestLockedRecipeCanBeLinked(t *testing.T) {
	e := newAccessEnv(t, recipe.PolicyLocked) // by the author
	in := doc("Tarte", 1, linked(e.rec.Title, e.rec.ID, 1, recipe.LinkRecipes))
	if _, err := e.svc.Create(context.Background(), e.other.ID, in); err != nil {
		t.Fatalf("link a locked recipe on create: %v", err)
	}
	mine := mustCreate(t, e.svc, e.other.ID, doc("Mine", 1, recipe.Ingredient{Name: "Ham"}))
	if _, err := e.svc.Update(context.Background(), mine.ID, e.other, in); err != nil {
		t.Fatalf("link a locked recipe on update: %v", err)
	}
}
