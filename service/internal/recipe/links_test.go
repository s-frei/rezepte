package recipe_test

import (
	"context"
	"encoding/json"
	"errors"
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
