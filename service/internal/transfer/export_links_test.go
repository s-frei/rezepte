package transfer_test

import (
	"bytes"
	"context"
	"testing"

	"github.com/s-frei/rezepte/service/internal/recipe"
)

// linking is sampleInput with one more line, 2 servings of the recipe id.
func linking(title, name, id string) recipe.Input {
	in := sampleInput(title)
	in.IngredientGroups[0].Ingredients = append(in.IngredientGroups[0].Ingredients, recipe.Ingredient{
		Quantity: new(2.0), Name: name, LinkedRecipeID: &id, LinkedAs: recipe.LinkServings,
	})
	return in
}

func mustCreate(t *testing.T, e *env, in recipe.Input) recipe.Recipe {
	t.Helper()
	r, err := e.recipes.Create(context.Background(), e.admin.ID, in)
	if err != nil {
		t.Fatal(err)
	}
	return r
}

func TestExportWritesLinksAsFolders(t *testing.T) {
	e := newEnv(t)
	dough := e.recipe(t, "Yeast dough")
	tarte := mustCreate(t, e, linking("Tarte", "Dough", dough.ID))
	_, files := entries(t, exportOf(t, e, tarte.ID, dough.ID))
	raw := files["tarte/recipe.json"]
	if !bytes.Contains(raw, []byte(`"linkedRecipeId": "yeast-dough"`)) || !bytes.Contains(raw, []byte(`"linkedAs": "servings"`)) || bytes.Contains(raw, []byte(dough.ID)) {
		t.Fatalf("recipe.json: %s", raw)
	}
}

// Without its target in the export, or after the target was deleted, a line
// is written plain; so is every line that never linked. An older Rezepte
// refuses the link keys, so they stand only where they say something.
func TestExportWithoutATargetHasNoLinkKeys(t *testing.T) {
	ctx := context.Background()
	e := newEnv(t)
	dough := e.recipe(t, "Yeast dough")
	tarte := mustCreate(t, e, linking("Tarte", "Dough", dough.ID))
	check := func(when, folder string, archive []byte) {
		t.Helper()
		_, files := entries(t, archive)
		raw, ok := files[folder+"/recipe.json"]
		if !ok {
			t.Fatalf("%s: the archive has no %s/recipe.json", when, folder)
		}
		if bytes.Contains(raw, []byte("linked")) {
			t.Errorf("%s: recipe.json has a link key: %s", when, raw)
		}
	}
	check("unlinked recipe", "yeast-dough", exportOf(t, e, tarte.ID, dough.ID))
	alone := exportOf(t, e, tarte.ID)
	check("target not exported", "tarte", alone)
	_, files := entries(t, alone)
	if raw := files["tarte/recipe.json"]; !bytes.Contains(raw, []byte(`"name": "Yeast dough"`)) || !bytes.Contains(raw, []byte(`"quantity": 2,
          "unit": "servings"`)) {
		t.Errorf("the line lost its name, amount or what that counts: %s", raw)
	}
	if err := e.recipes.Delete(ctx, dough.ID, e.admin); err != nil {
		t.Fatal(err)
	}
	check("target deleted", "tarte", exportOf(t, e, tarte.ID))
}

// After a rename the app shows the linked recipe's current title, and so does
// an archive, in the line and in the steps that name it.
func TestExportWritesTheCurrentTitle(t *testing.T) {
	ctx := context.Background()
	e := newEnv(t)
	dough := e.recipe(t, "Dough")
	in := linking("Tarte", "Dough", dough.ID)
	in.Steps = append(in.Steps, recipe.Step{Text: "Roll out the dough.", References: []recipe.IngredientRef{{
		Word: "dough", GroupName: in.IngredientGroups[0].Name, IngredientName: "Dough",
	}}})
	tarte := mustCreate(t, e, in)
	dough.Title = "Yeast dough"
	if _, err := e.recipes.Update(ctx, dough.ID, e.admin, dough.Input); err != nil {
		t.Fatal(err)
	}
	for when, archive := range map[string][]byte{"alone": exportOf(t, e, tarte.ID), "together": exportOf(t, e, tarte.ID, dough.ID)} {
		_, files := entries(t, archive)
		raw := files["tarte/recipe.json"]
		if !bytes.Contains(raw, []byte(`"name": "Yeast dough"`)) || !bytes.Contains(raw, []byte(`"ingredientName": "Yeast dough"`)) || bytes.Contains(raw, []byte(`"Dough"`)) {
			t.Errorf("%s: recipe.json: %s", when, raw)
		}
	}
}

// A whole library moves to an empty instance with every link on the copy of
// the recipe it named, chains and a recipe linked twice included.
func TestLinkedLibraryRoundTrips(t *testing.T) {
	ctx := context.Background()
	src := newEnv(t)
	spice := src.recipe(t, "Spice mix")
	dough := mustCreate(t, src, linking("Yeast dough", "Spice", spice.ID))
	in := linking("Tarte", "Base", dough.ID)
	in.IngredientGroups[0].Ingredients = append(in.IngredientGroups[0].Ingredients, recipe.Ingredient{
		Quantity: new(0.5), Name: "Lid", LinkedRecipeID: &dough.ID, LinkedAs: recipe.LinkRecipes,
	})
	tarte := mustCreate(t, src, in)
	bread := src.recipe(t, "Bread")
	archive := exportOf(t, src, tarte.ID, bread.ID, dough.ID, spice.ID)

	dst := newEnv(t)
	res, err := dst.svc.Import(ctx, dst.admin, bytes.NewReader(archive), int64(len(archive)), nil)
	if err != nil {
		t.Fatal(err)
	}
	created := res.Created
	if len(created) != 4 {
		t.Fatalf("created = %+v, want 4", created)
	}
	newDough, newSpice := created[2].ID, created[3].ID
	for _, want := range []struct {
		slug     string
		line     int
		name     string
		quantity float64
		as       recipe.LinkForm
		id       string
	}{
		{"tarte", 2, "Base", 2, recipe.LinkServings, newDough},
		{"tarte", 3, "Lid", 0.5, recipe.LinkRecipes, newDough},
		{"yeast-dough", 2, "Spice mix", 2, recipe.LinkServings, newSpice},
	} {
		l := lineOf(t, dst, want.slug, want.line)
		if l.Name != want.name || *l.Quantity != want.quantity || l.LinkedAs != want.as || l.LinkedRecipeID == nil || *l.LinkedRecipeID != want.id {
			t.Errorf("%s line %d = %+v, want %+v", want.slug, want.line, l, want)
		}
	}
	// The steps and what they refer to survive the second write.
	got, err := dst.recipes.BySlug(ctx, "tarte")
	if err != nil {
		t.Fatal(err)
	}
	if len(got.Steps) != 1 || len(got.Steps[0].References) != 1 || len(got.Steps[0].Times) != 1 {
		t.Errorf("steps = %+v", got.Steps)
	}
}
