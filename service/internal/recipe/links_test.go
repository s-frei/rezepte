package recipe_test

import (
	"cmp"
	"context"
	"encoding/json"
	"errors"
	"reflect"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/s-frei/rezepte/service/internal/db"
	"github.com/s-frei/rezepte/service/internal/db/sqlc"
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
	if used := mustRead(t, svc, dough.ID).UsedIn; len(used) != 0 {
		t.Fatalf("the unlinked recipe is still used in %+v", used)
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

// kitchen is the recipes of the issue: a tarte that links the dough twice
// and the custard once, and a dough with a photo that links a starter, then a
// spice mix.
type kitchen struct {
	svc                                   *recipe.Service
	uid                                   string
	spice, starter, dough, custard, tarte recipe.Recipe
}

func newKitchen(t *testing.T) kitchen {
	t.Helper()
	svc, uid := setup(t)
	k := kitchen{svc: svc, uid: uid}
	k.spice = mustCreate(t, svc, uid, doc("Spice mix", 10, recipe.Ingredient{Name: "Cumin"}))
	k.starter = mustCreate(t, svc, uid, doc("Starter", 1, recipe.Ingredient{Name: "Rye"}))
	dough := doc("Yeast dough", 3, recipe.Ingredient{Quantity: new(500.0), Unit: new("g"), Name: "Flour"},
		linked("Starter", k.starter.ID, 1, recipe.LinkRecipes),
		linked("Spice mix", k.spice.ID, 1, recipe.LinkRecipes))
	dough.Steps = []recipe.Step{{
		Text:       "Knead the Flour for 10 minutes.",
		References: []recipe.IngredientRef{{Word: "Flour", IngredientName: "Flour"}},
		Times:      []recipe.StepTime{{Phrase: "10 minutes", Seconds: 600}},
	}}
	dough.PrepMinutes, dough.CookMinutes = new(20), new(80)
	k.dough = mustCreate(t, svc, uid, dough)
	q, now := sqlc.New(testConns[t]), db.FormatTime(time.Now())
	if _, err := q.InsertImage(context.Background(), sqlc.InsertImageParams{
		ID: "img-dough", RecipeID: k.dough.ID, Filename: "img-dough.jpg",
		Width: 1200, Height: 1600, SizeBytes: 1000, CreatedAt: now,
	}); err != nil {
		t.Fatal(err)
	}
	if err := q.SetRecipeCover(context.Background(), sqlc.SetRecipeCoverParams{
		CoverImageID: new("img-dough"), UpdatedBy: uid, UpdatedAt: now, ID: k.dough.ID,
	}); err != nil {
		t.Fatal(err)
	}
	k.dough = mustRead(t, svc, k.dough.ID)
	k.custard = mustCreate(t, svc, uid, doc("Custard", 3, recipe.Ingredient{Name: "Egg"}))
	k.tarte = mustCreate(t, svc, uid, doc("Tarte", 1,
		linked("Yeast dough", k.dough.ID, 1, recipe.LinkServings),
		linked("Custard", k.custard.ID, 1, recipe.LinkServings),
		linked("Lid", k.dough.ID, 1, recipe.LinkRecipes)))
	return k
}

func linkedIDs(r recipe.Recipe) []string {
	ids := []string{}
	for _, l := range r.LinkedRecipes {
		ids = append(ids, l.ID)
	}
	return ids
}

func refIDs(refs []recipe.Ref) []string {
	ids := []string{}
	for _, r := range refs {
		ids = append(ids, r.ID)
	}
	return ids
}

func TestReadEmbedsLinkedRecipesOneLevel(t *testing.T) {
	k := newKitchen(t)
	tarte := mustRead(t, k.svc, k.tarte.ID)
	if got, want := linkedIDs(tarte), []string{k.dough.ID, k.custard.ID}; !slices.Equal(got, want) {
		t.Fatalf("linked recipes = %v, want the dough once, then the custard: %v", got, want)
	}
	dough := tarte.LinkedRecipes[0]
	if dough.Title != "Yeast dough" || dough.Slug != "yeast-dough" || dough.Servings != 3 {
		t.Fatalf("dough = %+v", dough)
	}
	if m := dough.TotalMinutes; m == nil || *m != 100 {
		t.Fatalf("dough takes %v minutes, want prep plus cook: 100", m)
	}
	if !reflect.DeepEqual(dough.IngredientGroups, k.dough.IngredientGroups) || !reflect.DeepEqual(dough.Steps, k.dough.Steps) {
		t.Fatalf("the embedded content differs from the recipe's own:\n%+v\n%+v", dough, k.dough)
	}
	if s := dough.Steps[0]; len(s.References) != 1 || len(s.Times) != 1 || s.Photos == nil {
		t.Fatalf("dough step = %+v", s)
	}
	if c := dough.CoverImageID; c == nil || *c != "img-dough" || len(dough.Images) != 1 || !reflect.DeepEqual(dough.Images, k.dough.Images) {
		t.Fatalf("dough cover = %v, images = %+v; want its photo", c, dough.Images)
	}
	// Neither the order the two were created in nor that of their titles.
	if got, want := refIDs([]recipe.Ref{dough.Links[0].Ref, dough.Links[1].Ref}), []string{k.starter.ID, k.spice.ID}; !slices.Equal(got, want) || dough.Links[0].Title != "Starter" || dough.Links[0].Servings != k.starter.Servings {
		t.Fatalf("dough links = %+v, want the starter, then the spice mix", dough.Links)
	}
	if custard := tarte.LinkedRecipes[1]; custard.Links == nil || custard.Images == nil || custard.CoverImageID != nil || custard.TotalMinutes != nil {
		t.Fatalf("custard = %+v, want empty links and images, no cover and no time", custard)
	}
}

func TestUsedInAndCannotLink(t *testing.T) {
	k := newKitchen(t)
	another := mustCreate(t, k.svc, k.uid, doc("Another tarte", 1, linked("Yeast dough", k.dough.ID, 1, recipe.LinkRecipes)))

	dough := mustRead(t, k.svc, k.dough.ID)
	if got, want := refIDs(dough.UsedIn), []string{another.ID, k.tarte.ID}; !slices.Equal(got, want) {
		t.Fatalf("dough used in %v, want each once by title: %v", got, want)
	}
	spice := mustRead(t, k.svc, k.spice.ID)
	if got := refIDs(spice.UsedIn); !slices.Equal(got, []string{k.dough.ID}) {
		t.Fatalf("spice mix used in %v, want the dough alone", got)
	}
	// The dough directly, both tartes through it, each once and by id.
	want := slices.Sorted(slices.Values([]string{k.dough.ID, k.tarte.ID, another.ID}))
	if got := spice.CannotLink; !slices.Equal(got, want) {
		t.Fatalf("spice mix cannot link %v, want %v", got, want)
	}
	if tarte := mustRead(t, k.svc, k.tarte.ID); len(tarte.CannotLink) != 0 {
		t.Fatalf("tarte cannot link %v, want nothing", tarte.CannotLink)
	}

	raw, err := json.Marshal(mustCreate(t, k.svc, k.uid, doc("Plain", 1, recipe.Ingredient{Name: "Salt"})))
	if err != nil {
		t.Fatal(err)
	}
	for _, key := range []string{"linkedRecipes", "usedIn", "cannotLink"} {
		if !strings.Contains(string(raw), `"`+key+`":[]`) {
			t.Errorf("%s of a recipe without links is not []: %s", key, raw)
		}
	}
}

func TestDeletedLinkLeavesReadableLine(t *testing.T) {
	k := newKitchen(t)
	if err := k.svc.Delete(context.Background(), k.dough.ID, adminActor(k.uid)); err != nil {
		t.Fatal(err)
	}
	check := func(r recipe.Recipe) {
		t.Helper()
		l := r.IngredientGroups[0].Ingredients[0]
		if l.LinkedRecipeID != nil || l.LinkedAs != recipe.LinkServings || l.Name != "Yeast dough" || *l.Quantity != 1 {
			t.Fatalf("line = %+v", l)
		}
		if got := linkedIDs(r); !slices.Equal(got, []string{k.custard.ID}) {
			t.Fatalf("linked recipes = %v, want the custard alone", got)
		}
	}
	tarte := mustRead(t, k.svc, k.tarte.ID)
	check(tarte)
	if !tarte.UpdatedAt.Equal(k.tarte.UpdatedAt) {
		t.Fatalf("deleting the dough moved the tarte's updatedAt to %v", tarte.UpdatedAt)
	}
	check(mustUpdate(t, k.svc, k.uid, tarte.ID, tarte.Input))
}

// A line whose recipe is deleted keeps the title the app last showed, not the
// one it was saved with; the steps that name it and the search follow.
func TestDeleteWritesTheCurrentTitleIntoTheLines(t *testing.T) {
	ctx := context.Background()
	k := newKitchen(t)
	sauce := mustCreate(t, k.svc, k.uid, doc("Plain sauce", 2, recipe.Ingredient{Name: "Tomatoes"}))
	in := doc("Pasta", 2, linked("Plain sauce", sauce.ID, 2, recipe.LinkServings), recipe.Ingredient{Name: "Penne"})
	in.Tags = []string{"quick"}
	in.Steps = []recipe.Step{{Text: "Warm the sauce.", References: []recipe.IngredientRef{{Word: "sauce", IngredientName: "Plain sauce"}}}}
	pasta := mustCreate(t, k.svc, k.uid, in)
	twice := mustCreate(t, k.svc, k.uid, doc("Lasagna", 2,
		linked("Base", sauce.ID, 1, recipe.LinkServings), linked("Top", sauce.ID, 1, recipe.LinkServings)))
	sauce.Title = strings.Repeat("Ö", 119) + " smoked"
	mustUpdate(t, k.svc, k.uid, sauce.ID, sauce.Input)
	if err := k.svc.Delete(ctx, sauce.ID, adminActor(k.uid)); err != nil {
		t.Fatal(err)
	}

	got := mustRead(t, k.svc, pasta.ID)
	want := strings.Repeat("Ö", 119)
	if name := got.IngredientGroups[0].Ingredients[0].Name; name != want {
		t.Errorf("line = %q, want the title at the length a name takes", name)
	}
	if name := got.Steps[0].References[0].IngredientName; name != want {
		t.Errorf("reference = %q, want the line's name", name)
	}
	mustUpdate(t, k.svc, k.uid, pasta.ID, got.Input) // still saves as it is
	for _, query := range []string{want, "penne", "quick"} {
		page, err := k.svc.List(ctx, recipe.ListParams{Query: query})
		if err != nil {
			t.Fatal(err)
		}
		if len(page.Items) != 1 || page.Items[0].ID != pasta.ID {
			t.Errorf("search %q found %d recipes, want the pasta", query, len(page.Items))
		}
	}
	lines := mustRead(t, k.svc, twice.ID).IngredientGroups[0].Ingredients
	if lines[0].Name != "Base" || lines[1].Name != "Top" {
		t.Errorf("lines = %q and %q, want their own names, which tell them apart", lines[0].Name, lines[1].Name)
	}
}

// The stored number counts what was written, so it stays when the linked
// recipe makes more.
func TestLinkSurvivesServingsChange(t *testing.T) {
	k := newKitchen(t)
	in := k.dough.Input
	in.Servings = 4
	mustUpdate(t, k.svc, k.uid, k.dough.ID, in)
	tarte := mustRead(t, k.svc, k.tarte.ID)
	lines := tarte.IngredientGroups[0].Ingredients
	if l := lines[0]; *l.Quantity != 1 || l.LinkedAs != recipe.LinkServings {
		t.Fatalf("servings line = %+v", l)
	}
	if l := lines[2]; *l.Quantity != 1 || l.LinkedAs != recipe.LinkRecipes {
		t.Fatalf("recipes line = %+v", l)
	}
	if got := tarte.LinkedRecipes[0].Servings; got != 4 {
		t.Fatalf("embedded servings = %d, want 4", got)
	}
}

func TestEditToLinkedRecipeShowsInUser(t *testing.T) {
	k := newKitchen(t)
	lock := k.tarte.Input
	lock.EditPolicy = recipe.PolicyLocked
	mustUpdate(t, k.svc, k.uid, k.tarte.ID, lock)

	in := k.dough.Input
	in.IngredientGroups[0].Ingredients[0].Quantity = new(600.0)
	mustUpdate(t, k.svc, k.uid, k.dough.ID, in)
	if got := mustRead(t, k.svc, k.tarte.ID).LinkedRecipes[0].IngredientGroups[0].Ingredients[0]; *got.Quantity != 600 {
		t.Fatalf("the locked tarte shows %+v, want the edited flour", got)
	}
}

func TestLinkedServings(t *testing.T) {
	for _, c := range []struct {
		quantity float64
		form     recipe.LinkForm
		want     float64
	}{
		{1, recipe.LinkServings, 1},
		{0.5, recipe.LinkServings, 0.5},
		{1, recipe.LinkRecipes, 3},
		{2, recipe.LinkRecipes, 6},
	} {
		if got := recipe.LinkedServings(linked("Dough", "id", c.quantity, c.form), 3); got != c.want {
			t.Errorf("%v %s of a recipe for 3 = %v servings, want %v", c.quantity, c.form, got, c.want)
		}
	}
}

func TestListedByIDSumsLinesAndKeepsOrder(t *testing.T) {
	svc, uid := setup(t)
	spice := mustCreate(t, svc, uid, doc("Spice mix", 10, recipe.Ingredient{Name: "Cumin"}))
	dough := mustCreate(t, svc, uid, doc("Dough", 3, recipe.Ingredient{Quantity: new(500.0), Unit: new("g"), Name: "Flour"}, linked("our spices", spice.ID, 2, recipe.LinkServings)))
	custard := mustCreate(t, svc, uid, doc("Custard", 4, recipe.Ingredient{Name: "Eggs"}))
	stock := mustCreate(t, svc, uid, doc("Stock", 2))
	gone := mustCreate(t, svc, uid, doc("Gone", 2, recipe.Ingredient{Name: "Air"}))
	pie := mustCreate(t, svc, uid, doc("Pie", 1,
		linked("base", dough.ID, 1, recipe.LinkServings), linked("custard", custard.ID, 1, recipe.LinkRecipes),
		linked("lid", dough.ID, 1, recipe.LinkServings), linked("my stock", stock.ID, 2, recipe.LinkRecipes),
		linked("old glaze", gone.ID, 1, recipe.LinkServings)))
	if err := svc.Delete(t.Context(), gone.ID, adminActor(uid)); err != nil {
		t.Fatal(err)
	}

	listed, err := recipe.ListedByID(t.Context(), sqlc.New(testConns[t]), []string{pie.ID, gone.ID})
	if err != nil {
		t.Fatal(err)
	}
	if len(listed) != 1 || listed[pie.ID].Title != "Pie" || listed[pie.ID].Servings != 1 {
		t.Fatalf("listed = %+v, want the pie alone", listed)
	}
	groups, needs := listed[pie.ID].Groups, listed[pie.ID].Needs
	if len(needs) != 2 || needs[0].Title != "Dough" || needs[0].Need != 2 || needs[0].Servings != 3 || needs[1].Title != "Custard" || needs[1].Need != 4 {
		t.Fatalf("needs = %+v, want 2 servings of the dough, then 4 of the custard", needs)
	}
	nested := needs[0].Groups[0].Ingredients[1]
	if nested.Name != "Spice mix" || nested.Quantity == nil || nested.LinkedAs != recipe.LinkServings || nested.LinkedRecipeID != nil {
		t.Errorf("nested link = %+v, want a line with its title and amount", nested)
	}
	lines := groups[0].Ingredients
	if lines[0].LinkedRecipeID == nil || lines[2].LinkedRecipeID == nil {
		t.Errorf("the dough's lines lost their link: %+v", lines)
	}
	if want := (recipe.Ingredient{Quantity: new(2.0), Name: "Stock", LinkedRecipeID: &stock.ID, LinkedAs: recipe.LinkRecipes}); !reflect.DeepEqual(lines[3], want) {
		t.Errorf("link without ingredients = %+v, want %+v", lines[3], want)
	}
	if lines[4].Name != "Gone" || lines[4].LinkedRecipeID != nil || *lines[4].Quantity != 1 {
		t.Errorf("deleted link = %+v", lines[4])
	}
}

// A card names what its recipe links, so the export card can tell which
// linked recipes a selection leaves out; without links the key is absent.
func TestCardNamesLinkedRecipes(t *testing.T) {
	svc, uid := setup(t)
	spice := mustCreate(t, svc, uid, doc("Spice mix", 1, recipe.Ingredient{Name: "Cumin"}))
	dough := mustCreate(t, svc, uid, doc("Dough", 3, linked("Spice", spice.ID, 1, recipe.LinkRecipes)))
	tarte := mustCreate(t, svc, uid, doc("Tarte", 4,
		linked("Base", dough.ID, 1, recipe.LinkServings), linked("Lid", dough.ID, 1, recipe.LinkServings)))
	page, err := svc.List(context.Background(), recipe.ListParams{Page: 1, Limit: 10})
	if err != nil {
		t.Fatal(err)
	}
	got := map[string][]string{}
	for _, c := range page.Items {
		got[c.ID] = c.LinkedRecipeIDs
		if raw, _ := json.Marshal(c); (len(c.LinkedRecipeIDs) > 0) != strings.Contains(string(raw), "linkedRecipeIds") {
			t.Errorf("%s: %s", c.Title, raw)
		}
	}
	want := map[string][]string{tarte.ID: {dough.ID}, dough.ID: {spice.ID}, spice.ID: nil}
	if !reflect.DeepEqual(got, want) {
		t.Errorf("linked = %v, want %v", got, want)
	}
}

func TestArchiveByIDNamesWhatTheLinesLink(t *testing.T) {
	k := newKitchen(t)
	full := mustRead(t, k.svc, k.tarte.ID)
	light, err := k.svc.ArchiveByID(context.Background(), k.tarte.ID)
	if err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(light.WithCurrentTitles(), full.WithCurrentTitles()) || !slices.Equal(linkedIDs(light), linkedIDs(full)) {
		t.Fatalf("archive load = %+v, want the content and links of %+v", light, full)
	}
	if dough := light.LinkedRecipes[0]; dough.Title != "Yeast dough" || dough.Servings != 3 || dough.IngredientGroups != nil {
		t.Fatalf("linked dough = %+v, want its name alone", dough)
	}
	if _, err := k.svc.ArchiveByID(context.Background(), "missing"); !errors.Is(err, recipe.ErrNotFound) {
		t.Fatalf("missing recipe: %v, want ErrNotFound", err)
	}
}

// A PDF prints the people beside what an archive takes; an MCP tool that
// only names a recipe asks for its id.
func TestPrintByIDAddsThePeopleAndIDOfResolves(t *testing.T) {
	k := newKitchen(t)
	ctx := context.Background()
	full := mustRead(t, k.svc, k.tarte.ID)
	sheet, err := k.svc.PrintByID(ctx, k.tarte.ID)
	if err != nil {
		t.Fatal(err)
	}
	if sheet.CreatedBy != full.CreatedBy || sheet.UpdatedBy != full.UpdatedBy || sheet.CreatedBy.DisplayName == "" ||
		!slices.Equal(linkedIDs(sheet), linkedIDs(full)) || sheet.LinkedRecipes[0].IngredientGroups != nil {
		t.Fatalf("print load = %+v, want the people and links of %+v without the linked content", sheet, full)
	}
	for _, by := range [][2]string{{k.tarte.ID, ""}, {"", k.tarte.Slug}} {
		if id, err := k.svc.IDOf(ctx, by[0], by[1]); err != nil || id != k.tarte.ID {
			t.Errorf("IDOf(%q, %q) = %q, %v; want %q", by[0], by[1], id, err, k.tarte.ID)
		}
	}
	for _, by := range [][2]string{{"missing", ""}, {"", "missing"}} {
		if _, err := k.svc.IDOf(ctx, by[0], by[1]); !errors.Is(err, recipe.ErrNotFound) {
			t.Errorf("IDOf(%q, %q): %v, want ErrNotFound", by[0], by[1], err)
		}
	}
}
