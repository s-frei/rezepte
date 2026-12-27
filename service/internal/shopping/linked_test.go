package shopping_test

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"os"
	"reflect"
	"slices"
	"testing"
	"time"

	"github.com/s-frei/rezepte/service/internal/recipe"
	"github.com/s-frei/rezepte/service/internal/shopping"
)

// needRow is one vector of testdata/need.json, which the browser's copy of
// the need is tested against too.
type needRow struct {
	Need   float64 `json:"need"`
	Batch  int     `json:"batch"`
	Whole  bool    `json:"whole"`
	Bought float64 `json:"bought"`
}

func TestBoughtVectors(t *testing.T) {
	b, err := os.ReadFile("testdata/need.json")
	if err != nil {
		t.Fatal(err)
	}
	var rows []needRow
	if err := json.Unmarshal(b, &rows); err != nil {
		t.Fatal(err)
	}
	if len(rows) == 0 {
		t.Fatal("testdata/need.json is empty")
	}
	for _, r := range rows {
		if got := shopping.Bought(r.Need, r.Batch, r.Whole); got != r.Bought {
			t.Errorf("Bought(%v of %d, whole %t) = %v, want %v", r.Need, r.Batch, r.Whole, got, r.Bought)
		}
	}
}

func line(q float64, unit, name string) recipe.Ingredient {
	return recipe.Ingredient{Quantity: &q, Unit: &unit, Name: name}
}

func link(q float64, r recipe.Recipe, form recipe.LinkForm) recipe.Ingredient {
	return recipe.Ingredient{Quantity: &q, Name: r.Title, LinkedRecipeID: &r.ID, LinkedAs: form}
}

func (e env) recipe(t *testing.T, title string, servings int, lines ...recipe.Ingredient) recipe.Recipe {
	t.Helper()
	r, err := e.recipes.Create(context.Background(), e.a.ID, recipe.Input{
		Title: title, Servings: servings, Tags: []string{},
		IngredientGroups: []recipe.IngredientGroup{{Ingredients: lines}},
		Steps:            []recipe.Step{{Text: "Cook."}},
	})
	if err != nil {
		t.Fatal(err)
	}
	return r
}

// kitchen is a list and the recipes to put on it: a tarte that needs 1 of the
// dough's 3 servings and the whole custard, and a mushroom tarte that needs 1
// serving of the same dough.
type kitchen struct {
	env
	t                               *testing.T
	id                              string
	dough, custard, tarte, mushroom recipe.Recipe
}

func newKitchen(t *testing.T) *kitchen {
	t.Helper()
	k := &kitchen{env: setup(t), t: t}
	k.id = k.list(t).ID
	k.dough = k.recipe(t, "Yeast dough", 3, line(500, "g", "Flour"), line(250, "ml", "Milk"))
	k.custard = k.recipe(t, "Custard", 4, line(500, "ml", "Milk"), line(2, "", "Eggs"))
	k.tarte = k.recipe(t, "Tarte", 1, line(300, "g", "Broccoli"), link(1, k.dough, recipe.LinkServings), link(1, k.custard, recipe.LinkRecipes))
	k.mushroom = k.recipe(t, "Mushroom tarte", 1, link(1, k.dough, recipe.LinkServings), line(200, "g", "Mushrooms"))
	return k
}

// must unwraps a service answer.
func (k *kitchen) must(l shopping.List, err error) shopping.List {
	k.t.Helper()
	if err != nil {
		k.t.Fatal(err)
	}
	return l
}

func everything(r recipe.Recipe) (picks []shopping.IngredientPick) {
	for g, group := range r.IngredientGroups {
		for i := range group.Ingredients {
			picks = append(picks, shopping.IngredientPick{Group: g, Index: i})
		}
	}
	return picks
}

// add puts all of r on the list at its own servings.
func (k *kitchen) add(r recipe.Recipe, linked ...shopping.LinkedAdd) shopping.List {
	k.t.Helper()
	return k.must(k.svc.AddRecipe(context.Background(), k.a.ID, k.id, r.ID, r.Servings, everything(r), linked))
}

// edit rewrites r as one group of lines.
func (k *kitchen) edit(r recipe.Recipe, title string, servings int, lines ...recipe.Ingredient) {
	k.t.Helper()
	if _, err := k.recipes.Update(context.Background(), r.ID, k.a, recipe.Input{
		Title: title, Servings: servings, Tags: []string{},
		IngredientGroups: []recipe.IngredientGroup{{Ingredients: lines}},
		Steps:            []recipe.Step{{Text: "Knead."}},
	}); err != nil {
		k.t.Fatal(err)
	}
}

func (k *kitchen) remove(entryID string) shopping.List {
	k.t.Helper()
	return k.must(k.svc.RemoveEntry(context.Background(), k.a.ID, k.id, entryID))
}

func (k *kitchen) removeItems(items ...shopping.Item) shopping.List {
	k.t.Helper()
	var ids []string
	for _, it := range items {
		ids = append(ids, it.ID)
	}
	return k.must(k.svc.RemoveItems(context.Background(), k.a.ID, k.id, ids))
}

func titles(l shopping.List) []string {
	out := []string{}
	for _, e := range l.Entries {
		out = append(out, e.Title)
	}
	return out
}

func (k *kitchen) wantTitles(l shopping.List, want ...string) {
	k.t.Helper()
	if got := titles(l); !slices.Equal(got, want) {
		k.t.Fatalf("entries = %q, want %q", got, want)
	}
}

// block is the entry called title.
func (k *kitchen) block(l shopping.List, title string) shopping.Entry {
	k.t.Helper()
	for _, e := range l.Entries {
		if e.Title == title {
			return e
		}
	}
	k.t.Fatalf("no entry %q in %q", title, titles(l))
	return shopping.Entry{}
}

// linked is title's block, checked for its need and what is bought of it.
func (k *kitchen) linked(l shopping.List, title string, need, bought float64, users ...string) shopping.Entry {
	k.t.Helper()
	e := k.block(l, title)
	if e.Linked == nil {
		k.t.Fatalf("%s is not a linked block", title)
	}
	var got []string
	for _, f := range e.Linked.For {
		got = append(got, f.Title)
	}
	if math.Abs(e.Linked.Need-need) > 1e-9 || math.Abs(e.Linked.Bought-bought) > 1e-9 || !slices.Equal(got, users) {
		k.t.Fatalf("%s: need %v, bought %v, for %q; want %v, %v, %q", title, e.Linked.Need, e.Linked.Bought, got, need, bought, users)
	}
	return e
}

func itemsOf(l shopping.List, entryID string) (items []shopping.Item) {
	for _, it := range l.Items {
		if it.EntryID != nil && *it.EntryID == entryID {
			items = append(items, it)
		}
	}
	return items
}

// item is the one item called name in the entry titled title.
func (k *kitchen) item(l shopping.List, title, name string) shopping.Item {
	k.t.Helper()
	var found []shopping.Item
	for _, it := range itemsOf(l, k.block(l, title).ID) {
		if it.Name == name {
			found = append(found, it)
		}
	}
	if len(found) != 1 {
		k.t.Fatalf("%d items %q in %s, want 1", len(found), name, title)
	}
	return found[0]
}

func TestAddRecipeMakesALinkedBlock(t *testing.T) {
	k := newKitchen(t)
	l := k.add(k.tarte)
	k.wantTitles(l, "Tarte", "Yeast dough", "Custard")
	dough := k.linked(l, "Yeast dough", 1, 1, "Tarte")
	custard := k.linked(l, "Custard", 4, 4, "Tarte")
	if dough.Linked.For[0].Need != 1 || dough.Linked.For[0].EntryID != l.Entries[0].ID || dough.BaseServings != 3 {
		t.Fatalf("dough = %+v", dough)
	}
	wantQty(t, k.item(l, "Yeast dough", "Flour"), 167) // 166.67, whole from 10 on
	wantQty(t, k.item(l, "Custard", "Milk"), 500)
	want := []shopping.EntryLink{{EntryID: &dough.ID, RecipeID: &k.dough.ID, Title: "Yeast dough"}, {EntryID: &custard.ID, RecipeID: &k.custard.ID, Title: "Custard"}}
	if got := l.Entries[0].Links; !reflect.DeepEqual(got, want) {
		t.Fatalf("tarte links = %+v", got)
	}
	if own := itemsOf(l, l.Entries[0].ID); len(own) != 1 || own[0].Name != "Broccoli" {
		t.Fatalf("tarte items = %+v", own)
	}
	if l.Entries[0].Linked != nil || dough.Links == nil || len(dough.Links) != 0 {
		t.Fatalf("tarte linked %+v, dough links %+v", l.Entries[0].Linked, dough.Links)
	}
}

func TestAddRecipeWhole(t *testing.T) {
	k := newKitchen(t)
	l := k.add(k.tarte, shopping.LinkedAdd{RecipeID: k.dough.ID, Whole: true})
	k.linked(l, "Yeast dough", 1, 3, "Tarte")
	wantQty(t, k.item(l, "Yeast dough", "Flour"), 500)
}

func TestLinkedPicks(t *testing.T) {
	k := newKitchen(t)
	l := k.add(k.tarte, shopping.LinkedAdd{RecipeID: k.dough.ID, Include: []shopping.IngredientPick{{Index: 1}}})
	if got := itemsOf(l, k.block(l, "Yeast dough").ID); len(got) != 1 || got[0].Name != "Milk" {
		t.Fatalf("dough items = %+v, want the milk", got)
	}
	// The mushroom tarte brings the flour the block lacks, and no second milk.
	l = k.add(k.mushroom)
	wantQty(t, k.item(l, "Yeast dough", "Flour"), 333)
	wantQty(t, k.item(l, "Yeast dough", "Milk"), 167)

	for _, include := range [][]shopping.IngredientPick{{}, {{Index: 2}}} {
		_, err := k.svc.AddRecipe(t.Context(), k.a.ID, k.id, k.tarte.ID, 1, everything(k.tarte), []shopping.LinkedAdd{{RecipeID: k.dough.ID, Include: include}})
		if !errors.Is(err, shopping.ErrInvalid) {
			t.Fatalf("include %+v: %v, want ErrInvalid", include, err)
		}
	}
	if got := k.must(k.svc.Get(t.Context(), k.a.ID, k.id)); len(got.Entries) != len(l.Entries) {
		t.Fatalf("a refused add left %q", titles(got))
	}
}

func TestSecondAddMergesIntoTheBlock(t *testing.T) {
	k := newKitchen(t)
	l := k.add(k.tarte)
	k.must(k.svc.SetChecked(t.Context(), k.a.ID, k.id, []string{k.item(l, "Yeast dough", "Flour").ID}, true))
	l = k.add(k.mushroom, shopping.LinkedAdd{RecipeID: k.dough.ID, Whole: true})
	k.linked(l, "Yeast dough", 2, 3, "Tarte", "Mushroom tarte")
	if flour := k.item(l, "Yeast dough", "Flour"); flour.Checked {
		t.Fatal("333 g to buy instead of 167, yet the flour stayed ticked")
	}
	k.item(l, "Yeast dough", "Milk")
	// A recipe put on the list by itself is an entry like any other.
	l = k.add(k.dough)
	k.wantTitles(l, "Tarte", "Yeast dough", "Custard", "Mushroom tarte", "Yeast dough")
	if l.Entries[4].Linked != nil {
		t.Fatalf("dough by itself = %+v", l.Entries[4])
	}
	k.linked(l, "Yeast dough", 2, 3, "Tarte", "Mushroom tarte")
}

// Only what there is more of to buy is open again.
func TestTickStaysWhereTheAmountDoes(t *testing.T) {
	b, err := os.ReadFile("testdata/grows.json")
	if err != nil {
		t.Fatal(err)
	}
	var rows []struct {
		Quantity      *float64
		Unit          *string
		Batch         int
		Before, After float64
		Grows         bool
	}
	if err := json.Unmarshal(b, &rows); err != nil {
		t.Fatal(err)
	}
	if len(rows) == 0 {
		t.Fatal("testdata/grows.json is empty")
	}
	k := newKitchen(t)
	for i, r := range rows {
		thing := recipe.Ingredient{Name: "Thing", Quantity: r.Quantity, Unit: r.Unit}
		base := k.recipe(t, fmt.Sprintf("Base %d", i), r.Batch, thing)

		own := k.must(k.svc.AddRecipe(t.Context(), k.a.ID, k.list(t).ID, base.ID, int(r.Before), everything(base), nil))
		k.must(k.svc.SetChecked(t.Context(), k.a.ID, own.ID, []string{own.Items[0].ID}, true))
		own = k.must(k.svc.SetServings(t.Context(), k.a.ID, own.ID, own.Entries[0].ID, int(r.After)))
		if own.Items[0].Checked == r.Grows {
			t.Errorf("%+v: ticked %t after the change of servings", r, own.Items[0].Checked)
		}
		if r.Before >= r.After {
			continue // an add always needs more
		}
		one := k.recipe(t, fmt.Sprintf("One %d", i), 1, link(r.Before, base, recipe.LinkServings))
		two := k.recipe(t, fmt.Sprintf("Two %d", i), 1, link(r.After-r.Before, base, recipe.LinkServings))
		l := k.add(one)
		k.must(k.svc.SetChecked(t.Context(), k.a.ID, k.id, []string{k.item(l, base.Title, "Thing").ID}, true))
		if got := k.item(k.add(two), base.Title, "Thing"); got.Checked == r.Grows {
			t.Errorf("%+v: ticked %t after the add", r, got.Checked)
		}
	}
}

// The tarte's servings reach the dough, and so does the block's own switch.
func TestMoreOfABlockOpensItsTicks(t *testing.T) {
	k := newKitchen(t)
	k.edit(k.dough, "Yeast dough", 3, line(500, "g", "Flour"), line(1, "", "Egg"), recipe.Ingredient{Name: "Salt"})
	l := k.add(k.tarte)
	ticked := func(l shopping.List) (names []string) {
		for _, it := range itemsOf(l, k.block(l, "Yeast dough").ID) {
			if it.Checked {
				names = append(names, it.Name)
			}
		}
		return names
	}
	tick := func() {
		t.Helper()
		var ids []string
		for _, it := range l.Items {
			ids = append(ids, it.ID)
		}
		l = k.must(k.svc.SetChecked(t.Context(), k.a.ID, k.id, ids, true))
	}
	all, rest := []string{"Flour", "Egg", "Salt"}, []string{"Egg", "Salt"}
	tarte, dough := l.Entries[0].ID, k.block(l, "Yeast dough").ID
	for _, step := range []struct {
		name string
		do   func() (shopping.List, error)
		want []string
	}{
		{"2 tartes", func() (shopping.List, error) { return k.svc.SetServings(t.Context(), k.a.ID, k.id, tarte, 2) }, rest},
		{"whole", func() (shopping.List, error) { return k.svc.SetWhole(t.Context(), k.a.ID, k.id, dough, true) }, rest},
		{"covered by the whole", func() (shopping.List, error) { return k.svc.SetServings(t.Context(), k.a.ID, k.id, tarte, 3) }, all},
		{"1 tarte", func() (shopping.List, error) { return k.svc.SetServings(t.Context(), k.a.ID, k.id, tarte, 1) }, all},
		{"no longer whole", func() (shopping.List, error) { return k.svc.SetWhole(t.Context(), k.a.ID, k.id, dough, false) }, all},
	} {
		tick()
		l = k.must(step.do())
		if got := ticked(l); !slices.Equal(got, step.want) {
			t.Errorf("%s: ticked %q, want %q", step.name, got, step.want)
		}
	}
}

func TestSwitchingToWholeInAnAddOpensWhatGrows(t *testing.T) {
	k := newKitchen(t)
	two := k.recipe(t, "Two", 1, link(1.5, k.dough, recipe.LinkServings))
	l := k.add(two)
	k.must(k.svc.SetChecked(t.Context(), k.a.ID, k.id, []string{k.item(l, "Yeast dough", "Flour").ID}, true))
	l = k.add(k.tarte, shopping.LinkedAdd{RecipeID: k.dough.ID, Whole: true})
	if flour := k.item(l, "Yeast dough", "Flour"); flour.Checked || *flour.Quantity != 500 {
		t.Fatalf("flour = %+v, want 500 g to buy", flour)
	}
}

// The dialogs ask which ingredients an add would raise; the add agrees.
func TestLinkedRecipesMatchAsAnAddDoes(t *testing.T) {
	k := newKitchen(t)
	k.edit(k.dough, "Yeast dough", 3, line(500, "g", "Flour"), line(2, "", "Onion"), line(250, "ml", "Milk"))
	l := k.add(k.tarte, shopping.LinkedAdd{RecipeID: k.dough.ID, Include: []shopping.IngredientPick{{Index: 0}, {Index: 1}}})
	flour, onion := k.item(l, "Yeast dough", "Flour"), k.item(l, "Yeast dough", "Onion")
	// Twice the batch, the onion in the plural.
	k.edit(k.dough, "Yeast dough", 6, line(250, "ml", "Milk"), line(4, "", "Onions"), line(1000, "g", "Flour"))

	got, err := k.svc.LinkedRecipes(t.Context(), k.a.ID, k.id)
	if err != nil {
		t.Fatal(err)
	}
	at := slices.IndexFunc(got, func(r shopping.LinkedOnList) bool { return r.RecipeID == k.dough.ID })
	if len(got) != 2 || at < 0 {
		t.Fatalf("linked recipes = %+v, want dough and custard", got)
	}
	want := shopping.LinkedOnList{RecipeID: k.dough.ID, Batch: 6, Items: []shopping.LinkedItem{
		{Index: 1, ItemID: onion.ID},
		{Index: 2, ItemID: flour.ID},
	}, Missing: []shopping.NeedRef{}}
	if !reflect.DeepEqual(got[at], want) {
		t.Fatalf("dough = %+v, want %+v", got[at], want)
	}
	l = k.add(k.mushroom)
	if items := itemsOf(l, k.block(l, "Yeast dough").ID); len(items) != 3 {
		t.Fatalf("items = %+v, want the milk added and nothing twice", items)
	}
	if _, err := k.svc.LinkedRecipes(t.Context(), k.b.ID, k.id); !errors.Is(err, shopping.ErrNotFound) {
		t.Fatalf("a stranger: %v, want ErrNotFound", err)
	}
}

// Two linked recipes taken off a list are both missed, each by its entry: the
// needs of all of them come from one statement.
func TestLinkedRecipesNameWhatEachOfSeveralMisses(t *testing.T) {
	k := newKitchen(t)
	tarte := k.block(k.add(k.tarte), "Tarte").ID
	for _, r := range []recipe.Recipe{k.dough, k.custard} {
		k.must(k.svc.RemoveLink(t.Context(), k.a.ID, k.id, tarte, r.ID))
	}
	got, err := k.svc.LinkedRecipes(t.Context(), k.a.ID, k.id)
	if err != nil || len(got) != 2 {
		t.Fatalf("linked recipes = %+v, %v; want dough and custard", got, err)
	}
	for _, r := range got {
		want := []shopping.NeedRef{{EntryID: tarte, Title: "Tarte", Need: 1, Typed: true}}
		if r.RecipeID == k.custard.ID {
			want[0].Need, want[0].Typed = 4, false
		}
		if !reflect.DeepEqual(r.Missing, want) {
			t.Errorf("missing = %+v, want %+v", r.Missing, want)
		}
	}
}

// A need is typed while it is the number of the one line that has it: not one
// converted from whole recipes, not a scaled one, nor what two lines add up to.
func TestNeedSaysWhetherItIsTyped(t *testing.T) {
	k := newKitchen(t)
	some := func(n float64, form recipe.LinkForm) recipe.Ingredient { return link(n, k.dough, form) }
	for _, c := range []struct {
		name     string
		servings int
		want     bool
		lines    []recipe.Ingredient
	}{
		{"servings", 2, true, []recipe.Ingredient{some(2.6, recipe.LinkServings)}},
		{"scaled", 4, false, []recipe.Ingredient{some(2.6, recipe.LinkServings)}},
		{"recipes", 2, false, []recipe.Ingredient{some(0.4, recipe.LinkRecipes)}},
		{"two lines", 2, false, []recipe.Ingredient{some(1.3, recipe.LinkServings), some(1.3, recipe.LinkServings)}},
	} {
		t.Run(c.name, func(t *testing.T) {
			k.id = k.list(t).ID
			r := k.recipe(t, c.name, 2, append(c.lines, line(1, "", "Leek"))...)
			l := k.must(k.svc.AddRecipe(t.Context(), k.a.ID, k.id, r.ID, c.servings, everything(r), nil))
			block := k.block(l, "Yeast dough")
			if got := block.Linked.For[0].Typed; got != c.want {
				t.Errorf("on the list: typed = %v, want %v", got, c.want)
			}
			k.must(k.svc.RemoveLink(t.Context(), k.a.ID, k.id, block.Linked.For[0].EntryID, k.dough.ID))
			off, err := k.svc.LinkedRecipes(t.Context(), k.a.ID, k.id)
			if err != nil {
				t.Fatal(err)
			}
			if len(off) != 1 || off[0].Missing[0].Typed != c.want {
				t.Errorf("off the list: %+v, want typed %v", off, c.want)
			}
			// Counted anew for a dough that makes more, it is no longer that number.
			k.edit(k.dough, "Yeast dough", 7, line(500, "g", "Flour"), line(250, "ml", "Milk"))
			off, err = k.svc.LinkedRecipes(t.Context(), k.a.ID, k.id)
			if err != nil {
				t.Fatal(err)
			}
			if len(off) != 1 || off[0].Missing[0].Typed {
				t.Errorf("off the list, the dough edited: %+v, want it not typed", off)
			}
			k.edit(k.dough, "Yeast dough", 3, line(500, "g", "Flour"), line(250, "ml", "Milk"))
		})
	}
}

// Two lines of one name stay two items, in the first add and the next.
func TestMergeKeepsAnIngredientListedTwice(t *testing.T) {
	k := newKitchen(t)
	brioche := k.recipe(t, "Brioche", 2, line(100, "g", "Butter"), line(20, "g", "Butter"))
	one := k.recipe(t, "One", 1, link(1, brioche, recipe.LinkRecipes))
	two := k.recipe(t, "Two", 1, link(1, brioche, recipe.LinkRecipes))
	l := k.add(one)
	butter := itemsOf(l, k.block(l, "Brioche").ID)
	if len(butter) != 2 {
		t.Fatalf("butter = %+v", butter)
	}
	k.removeItems(butter[0])
	l = k.add(two)
	butter = itemsOf(l, k.block(l, "Brioche").ID)
	if len(butter) != 2 {
		t.Fatalf("butter after the second add = %+v", butter)
	}
	wantQty(t, butter[0], 40)
	wantQty(t, butter[1], 200)
}

func TestLinkedNeedFollowsTheEntrysServings(t *testing.T) {
	k := newKitchen(t)
	l := k.add(k.tarte)
	l = k.must(k.svc.SetServings(t.Context(), k.a.ID, k.id, l.Entries[0].ID, 2))
	k.linked(l, "Yeast dough", 2, 2, "Tarte")
	wantQty(t, k.item(l, "Yeast dough", "Flour"), 333)
}

func TestHalfServingStaysAHalf(t *testing.T) {
	k := newKitchen(t)
	l := k.add(k.recipe(t, "Small tarte", 1, link(0.5, k.dough, recipe.LinkServings)))
	k.linked(l, "Yeast dough", 0.5, 0.5, "Small tarte")
	wantQty(t, k.item(l, "Yeast dough", "Flour"), 83)
}

// Three thirds of a recipe are the whole recipe, as typed, though the sum of
// the floats may miss it.
func TestNeedThatSumsToTheRecipeKeepsTypedQuantities(t *testing.T) {
	k := newKitchen(t)
	sauce := k.recipe(t, "Sauce", 1, line(1.1, "kg", "Tomatoes"))
	var l shopping.List
	for range 10 {
		l = k.add(k.recipe(t, "Pasta", 1, link(0.1, sauce, recipe.LinkServings)))
	}
	wantQty(t, k.item(l, "Sauce", "Tomatoes"), 1.1)
}

func TestRemoveEntryDropsUnsharedLinkedBlocks(t *testing.T) {
	k := newKitchen(t)
	l := k.add(k.tarte)
	k.wantTitles(k.remove(l.Entries[0].ID))
	if l = k.must(k.svc.Get(t.Context(), k.a.ID, k.id)); len(l.Items) != 0 || l.OpenCount != 0 {
		t.Fatalf("left on the list: %+v", l.Items)
	}

	l = k.add(k.tarte)
	k.add(k.mushroom)
	l = k.remove(l.Entries[0].ID)
	k.wantTitles(l, "Mushroom tarte", "Yeast dough")
	k.linked(l, "Yeast dough", 1, 1, "Mushroom tarte")
}

// The reads hide what nobody needs, so only the rows show it is gone.
func TestRemoveEntryLeavesNoRows(t *testing.T) {
	k := newKitchen(t)
	k.remove(k.add(k.tarte).Entries[0].ID)
	var rows int
	if err := k.conn.QueryRowContext(t.Context(), `SELECT (SELECT COUNT(*) FROM shopping_list_entries) + (SELECT COUNT(*) FROM shopping_list_items)`).Scan(&rows); err != nil {
		t.Fatal(err)
	}
	if rows != 0 {
		t.Fatalf("%d rows left", rows)
	}
}

// Whether to buy whole recipes belongs to the block and goes with it.
func TestWholeIsNotRemembered(t *testing.T) {
	k := newKitchen(t)
	l := k.add(k.tarte, shopping.LinkedAdd{RecipeID: k.dough.ID, Whole: true})
	k.remove(l.Entries[0].ID)
	k.linked(k.add(k.tarte), "Yeast dough", 1, 1, "Tarte")
}

func TestSetServingsOnLinkedBlockRefused(t *testing.T) {
	k := newKitchen(t)
	l := k.add(k.tarte)
	_, err := k.svc.SetServings(t.Context(), k.a.ID, k.id, k.block(l, "Yeast dough").ID, 2)
	if !errors.Is(err, shopping.ErrInvalid) {
		t.Fatalf("err = %v, want ErrInvalid", err)
	}
}

func TestSetWholeTogglesTheBlock(t *testing.T) {
	k := newKitchen(t)
	l := k.add(k.tarte)
	id := k.block(l, "Yeast dough").ID
	for _, c := range []struct {
		whole         bool
		bought, flour float64
	}{{true, 3, 500}, {false, 1, 167}} {
		l = k.must(k.svc.SetWhole(t.Context(), k.a.ID, k.id, id, c.whole))
		if e := k.linked(l, "Yeast dough", 1, c.bought, "Tarte"); e.Linked.Whole != c.whole {
			t.Fatalf("whole = %t, want %t", e.Linked.Whole, c.whole)
		}
		wantQty(t, k.item(l, "Yeast dough", "Flour"), c.flour)
	}
	if _, err := k.svc.SetWhole(t.Context(), k.a.ID, k.id, l.Entries[0].ID, true); !errors.Is(err, shopping.ErrInvalid) {
		t.Fatalf("ordinary entry: %v, want ErrInvalid", err)
	}
	if _, err := k.svc.SetWhole(t.Context(), k.a.ID, k.id, "nope", true); !errors.Is(err, shopping.ErrNotFound) {
		t.Fatalf("unknown entry: %v, want ErrNotFound", err)
	}
}

func TestLinkedBlockFollowsItsFirstRecipe(t *testing.T) {
	k := newKitchen(t)
	k.add(k.hackfleisch(t))
	k.add(k.tarte)
	k.wantTitles(k.add(k.mushroom), "Hack", "Tarte", "Yeast dough", "Custard", "Mushroom tarte")
}

func TestRemovedBlockLeavesAPointer(t *testing.T) {
	k := newKitchen(t)
	l := k.add(k.tarte)
	l = k.remove(k.block(l, "Yeast dough").ID)
	k.wantTitles(l, "Tarte", "Custard")
	custard := k.block(l, "Custard").ID
	want := []shopping.EntryLink{{RecipeID: &k.dough.ID, Title: "Yeast dough"}, {EntryID: &custard, RecipeID: &k.custard.ID, Title: "Custard"}}
	if got := l.Entries[0].Links; !reflect.DeepEqual(got, want) {
		t.Fatalf("tarte links = %+v", got)
	}
	// Emptying a block by its items is the same as removing it.
	l = k.removeItems(itemsOf(l, custard)...)
	if got := l.Entries[0].Links; got[0].EntryID != nil || got[1].EntryID != nil {
		t.Fatalf("tarte links = %+v", got)
	}
	// A later recipe makes a fresh block, and only its own pointer leads there.
	l = k.add(k.mushroom)
	k.wantTitles(l, "Tarte", "Mushroom tarte", "Yeast dough")
	k.linked(l, "Yeast dough", 1, 1, "Mushroom tarte")
	if l.Entries[0].Links[0].EntryID != nil {
		t.Fatalf("the tarte points at the new block: %+v", l.Entries[0].Links)
	}
	// Back on the list, the tarte's need counts into it, and off again without it.
	ctx, tarte := t.Context(), l.Entries[0].ID
	l = k.must(k.svc.AddLink(ctx, k.a.ID, k.id, tarte, k.dough.ID))
	k.linked(l, "Yeast dough", 2, 2, "Tarte", "Mushroom tarte")
	k.linked(k.must(k.svc.AddLink(ctx, k.a.ID, k.id, tarte, k.dough.ID)), "Yeast dough", 2, 2, "Tarte", "Mushroom tarte")
	l = k.must(k.svc.RemoveLink(ctx, k.a.ID, k.id, tarte, k.dough.ID))
	k.linked(l, "Yeast dough", 1, 1, "Mushroom tarte")
	k.linked(k.must(k.svc.RemoveLink(ctx, k.a.ID, k.id, tarte, k.dough.ID)), "Yeast dough", 1, 1, "Mushroom tarte")
}

// The dough of 3 servings is one of 6 now, by a recount or by twice the
// flour. What the bread needs of it is the same dough, however often it goes
// off the list and back.
func TestPutBackAfterAnEditIsAsMuch(t *testing.T) {
	for name, grown := range map[string]float64{"recounted": 1, "twice the batch": 2} {
		t.Run(name, func(t *testing.T) {
			k := newKitchen(t)
			ctx := t.Context()
			k.add(k.tarte)
			l := k.add(k.recipe(t, "Bread", 1, line(1, "", "Egg"), link(1, k.dough, recipe.LinkRecipes)))
			bread := l.Entries[slices.IndexFunc(l.Entries, func(e shopping.Entry) bool { return e.Title == "Bread" })].ID
			k.edit(k.dough, "Yeast dough", 6, line(500*grown, "g", "Flour"), line(250*grown, "ml", "Milk"))
			for range 3 {
				k.must(k.svc.RemoveLink(ctx, k.a.ID, k.id, bread, k.dough.ID))
				l = k.must(k.svc.AddLink(ctx, k.a.ID, k.id, bread, k.dough.ID))
				k.linked(l, "Yeast dough", 4, 4, "Tarte", "Bread")
				wantQty(t, k.item(l, "Yeast dough", "Flour"), 667)
			}
		})
	}
}

// Without its block a need is the batches it was: all of the recounted dough,
// put back from the menu or added from its own page.
func TestPutBackWithoutABlockAfterARecount(t *testing.T) {
	for _, own := range []bool{false, true} {
		k := newKitchen(t)
		l := k.add(k.recipe(t, "Bread", 1, line(1, "", "Egg"), link(1, k.dough, recipe.LinkRecipes)))
		k.edit(k.dough, "Yeast dough", 6, line(500, "g", "Flour"), line(250, "ml", "Milk"))
		for range 2 {
			l = k.remove(k.block(l, "Yeast dough").ID)
			missing, err := k.svc.LinkedRecipes(t.Context(), k.a.ID, k.id)
			if err != nil || len(missing) != 1 || len(missing[0].Missing) != 1 || missing[0].Missing[0].Need != 6 || missing[0].Batch != 6 {
				t.Fatalf("missing = %+v, %v, want 6 servings for the bread", missing, err)
			}
			if own {
				l = k.must(k.svc.AddRecipe(t.Context(), k.a.ID, k.id, k.dough.ID, 2, everything(k.dough), nil))
				k.wantTitles(l, "Bread", "Yeast dough")
			} else {
				l = k.must(k.svc.AddLink(t.Context(), k.a.ID, k.id, l.Entries[0].ID, k.dough.ID))
			}
			k.linked(l, "Yeast dough", 6, 6, "Bread")
			wantQty(t, k.item(l, "Yeast dough", "Flour"), 500)
		}
	}
}

// Put back alone, a block is as large as before, at the servings its recipe
// has on the list now; taking it off again leaves the pointer.
func TestAddLinkMakesTheBlockAgain(t *testing.T) {
	k := newKitchen(t)
	ctx := t.Context()
	l := k.add(k.tarte)
	tarte := l.Entries[0].ID
	k.remove(k.block(l, "Yeast dough").ID)
	k.must(k.svc.SetServings(ctx, k.a.ID, k.id, tarte, 2))
	l = k.must(k.svc.AddLink(ctx, k.a.ID, k.id, tarte, k.dough.ID))
	k.linked(l, "Yeast dough", 2, 2, "Tarte")
	if got := len(itemsOf(l, k.block(l, "Yeast dough").ID)); got != 2 {
		t.Fatalf("%d items in the block, want 2", got)
	}
	k.wantTitles(k.must(k.svc.RemoveLink(ctx, k.a.ID, k.id, tarte, k.dough.ID)), "Tarte", "Custard")
	if _, err := k.svc.AddLink(ctx, k.b.ID, k.id, tarte, k.dough.ID); !errors.Is(err, shopping.ErrNotFound) {
		t.Fatalf("a stranger adds: %v", err)
	}
}

// A dough put on the list from its own page goes to the recipes there that
// miss it; what is asked for beyond their need is an entry of its own.
func TestAddingARecipeMeetsItsMissingNeeds(t *testing.T) {
	for _, c := range []struct {
		servings int
		titles   []string
	}{
		{1, []string{"Tarte", "Yeast dough", "Custard", "Mushroom tarte"}},
		{5, []string{"Tarte", "Yeast dough", "Custard", "Mushroom tarte", "Yeast dough"}},
	} {
		k := newKitchen(t)
		l := k.add(k.tarte)
		k.remove(k.block(l, "Yeast dough").ID)
		k.must(k.svc.AddRecipe(t.Context(), k.a.ID, k.id, k.mushroom.ID, 1, []shopping.IngredientPick{{Index: 1}}, nil))
		l = k.must(k.svc.AddRecipe(t.Context(), k.a.ID, k.id, k.dough.ID, c.servings, everything(k.dough), nil))
		k.wantTitles(l, c.titles...)
		k.linked(l, "Yeast dough", 2, 2, "Tarte", "Mushroom tarte")
		if last := l.Entries[len(l.Entries)-1]; c.servings == 5 && last.Servings != 3 {
			t.Fatalf("the dough's own entry has %d servings, want 3", last.Servings)
		}
	}
}

// A recipe whose own ingredients are all bought stays while its dough is
// still to buy, or the dough would leave the list with it.
func TestEntryStaysWhileItNeedsABlock(t *testing.T) {
	k := newKitchen(t)
	l := k.add(k.tarte)
	l = k.removeItems(itemsOf(l, l.Entries[0].ID)...)
	k.wantTitles(l, "Tarte", "Yeast dough", "Custard")
	k.removeItems(itemsOf(l, k.block(l, "Yeast dough").ID)...)
	k.wantTitles(k.removeItems(itemsOf(l, k.block(l, "Custard").ID)...))
}

func TestUnpickedLinkLeavesAPointer(t *testing.T) {
	k := newKitchen(t)
	l := k.must(k.svc.AddRecipe(t.Context(), k.a.ID, k.id, k.tarte.ID, 1, []shopping.IngredientPick{{Index: 0}, {Index: 2}}, nil))
	k.wantTitles(l, "Tarte", "Custard")
	if got := l.Entries[0].Links; len(got) != 2 || got[0].Title != "Yeast dough" || got[0].EntryID != nil {
		t.Fatalf("tarte links = %+v", got)
	}
}

func TestLinesOfOneLinkedRecipeAddUp(t *testing.T) {
	k := newKitchen(t)
	pie := k.recipe(t, "Pie", 1, link(1, k.dough, recipe.LinkServings), link(1, k.dough, recipe.LinkServings))
	k.linked(k.add(pie), "Yeast dough", 2, 2, "Pie")
	k.remove(k.must(k.svc.Get(t.Context(), k.a.ID, k.id)).Entries[0].ID)
	l := k.must(k.svc.AddRecipe(t.Context(), k.a.ID, k.id, pie.ID, 1, []shopping.IngredientPick{{Index: 1}}, nil))
	k.linked(l, "Yeast dough", 1, 1, "Pie")
}

func TestNestedLinkKeepsItsAmount(t *testing.T) {
	k := newKitchen(t)
	ras := k.recipe(t, "Ras el-Hanout", 10, line(1, "TL", "Cumin"))
	harissa := k.recipe(t, "Harissa", 4, line(8, "", "Chilies"), link(2, ras, recipe.LinkServings))
	l := k.add(k.recipe(t, "Shakshuka", 2, link(1, harissa, recipe.LinkServings), line(4, "", "Eggs")))
	k.wantTitles(l, "Shakshuka", "Harissa")
	if it := k.item(l, "Harissa", "Ras el-Hanout"); it.Quantity == nil || *it.Quantity != 0.5 || it.LinkedAs != recipe.LinkServings {
		t.Fatalf("nested link = %+v, want half a serving", it)
	}
}

// Without anything to buy for it, a link is an item of the recipe itself.
func TestLinkWithoutIngredientsIsAnItem(t *testing.T) {
	k := newKitchen(t)
	stock := k.recipe(t, "Stock", 4)
	soup := k.recipe(t, "Soup", 2, link(1, stock, recipe.LinkRecipes), link(2, k.dough, recipe.LinkServings))
	if err := k.recipes.Delete(t.Context(), k.dough.ID, k.a); err != nil {
		t.Fatal(err)
	}
	l := k.add(soup)
	k.wantTitles(l, "Soup")
	for name, q := range map[string]float64{"Stock": 1, "Yeast dough": 2} {
		it := k.item(l, "Soup", name)
		if it.Unit != nil {
			t.Fatalf("%s has the unit %q", name, *it.Unit)
		}
		wantQty(t, it, q)
	}
}

func TestEqualIngredientsShareARow(t *testing.T) {
	k := newKitchen(t)
	l := k.add(k.tarte) // broccoli, flour, milk for both, eggs
	if a, b := k.item(l, "Yeast dough", "Milk"), k.item(l, "Custard", "Milk"); a.NameKey != b.NameKey || l.OpenCount != 4 {
		t.Fatalf("milk keys %q and %q, open count %d, want one key and 4", a.NameKey, b.NameKey, l.OpenCount)
	}
}

func TestListKeepsLinkedBlockAfterDoughEdit(t *testing.T) {
	k := newKitchen(t)
	k.add(k.tarte)
	// The same dough, now counted as 6 servings.
	k.edit(k.dough, "Better dough", 6, line(500, "g", "Flour"), line(250, "ml", "Milk"))
	l := k.must(k.svc.Get(t.Context(), k.a.ID, k.id))
	k.linked(l, "Yeast dough", 1, 1, "Tarte")
	wantQty(t, k.item(l, "Yeast dough", "Flour"), 167)
	// A serving is now half as much dough: a sixth joins the third in the
	// block, which goes on counting in the 3 servings it was made with.
	l = k.add(k.mushroom)
	k.linked(l, "Yeast dough", 1.5, 1.5, "Tarte", "Mushroom tarte")
	wantQty(t, k.item(l, "Yeast dough", "Flour"), 250)
	// One block, one name, whatever the recipe was called at each add.
	if got := k.block(l, "Mushroom tarte").Links[0].Title; got != "Yeast dough" {
		t.Fatalf("the mushroom tarte points at %q", got)
	}

	if err := k.recipes.Delete(t.Context(), k.dough.ID, k.a); err != nil {
		t.Fatal(err)
	}
	l = k.must(k.svc.Get(t.Context(), k.a.ID, k.id))
	if e := k.linked(l, "Yeast dough", 1.5, 1.5, "Tarte", "Mushroom tarte"); e.RecipeID != nil {
		t.Fatalf("recipe id = %v after the delete", *e.RecipeID)
	}
}

// The overview names the recipes somebody picked, not what they need.
func TestOverviewLeavesLinkedBlocksOut(t *testing.T) {
	k := newKitchen(t)
	l := k.add(k.tarte)
	all, err := k.svc.Lists(t.Context(), k.a.ID)
	if err != nil {
		t.Fatal(err)
	}
	if got := all[0].Recipes; len(got) != 1 || got[0].Title != "Tarte" || all[0].OpenCount != l.OpenCount {
		t.Fatalf("overview = %+v, open %d, want %d", got, all[0].OpenCount, l.OpenCount)
	}
}

// A block bought whole stays so when another recipe joins it, asked or not;
// bought over the block's base servings is how many recipes that is.
func TestWholeOutlastsLaterAdds(t *testing.T) {
	k := newKitchen(t)
	k.add(k.tarte, shopping.LinkedAdd{RecipeID: k.dough.ID, Whole: true})
	k.linked(k.add(k.mushroom), "Yeast dough", 2, 3, "Tarte", "Mushroom tarte")
	pizza := k.recipe(t, "Pizza", 1, link(2, k.dough, recipe.LinkServings))
	l := k.add(pizza, shopping.LinkedAdd{RecipeID: k.dough.ID, Whole: false})
	dough := k.linked(l, "Yeast dough", 4, 6, "Tarte", "Mushroom tarte", "Pizza")
	if !dough.Linked.Whole || dough.Linked.Bought/float64(dough.BaseServings) != 2 {
		t.Fatalf("dough = %+v of %d servings, want 2 whole recipes", dough.Linked, dough.BaseServings)
	}
	wantQty(t, k.item(l, "Yeast dough", "Flour"), 1000)
}

// Whole recipes that cover one more need leave the block alone, ticks and
// removed lines included; past them, all of it is to buy again.
func TestAddToAWholeBlock(t *testing.T) {
	k := newKitchen(t)
	l := k.add(k.tarte, shopping.LinkedAdd{RecipeID: k.dough.ID, Whole: true})
	k.removeItems(k.item(l, "Yeast dough", "Milk"))
	k.must(k.svc.SetChecked(t.Context(), k.a.ID, k.id, []string{k.item(l, "Yeast dough", "Flour").ID}, true))

	l = k.add(k.mushroom)
	dough := k.linked(l, "Yeast dough", 2, 3, "Tarte", "Mushroom tarte")
	if items := itemsOf(l, dough.ID); len(items) != 1 || !items[0].Checked {
		t.Fatalf("enough on the list, yet the block changed: %+v", items)
	}

	// Two pizzas, so the need counts at the servings of the add.
	pizza := k.recipe(t, "Pizza", 1, link(1, k.dough, recipe.LinkServings))
	l = k.must(k.svc.AddRecipe(t.Context(), k.a.ID, k.id, pizza.ID, 2, everything(pizza), nil))
	k.linked(l, "Yeast dough", 4, 6, "Tarte", "Mushroom tarte", "Pizza")
	flour := k.item(l, "Yeast dough", "Flour")
	if flour.Checked {
		t.Fatal("a second dough to buy, yet the flour stayed ticked")
	}
	wantQty(t, flour, 1000)
	wantQty(t, k.item(l, "Yeast dough", "Milk"), 500)
}

// A quiche for 4 with one dough of 3 needs half of it for 2.
func TestLinkedNeedOfARecipeForSeveral(t *testing.T) {
	k := newKitchen(t)
	quiche := k.recipe(t, "Quiche", 4, line(200, "g", "Leek"), link(1, k.dough, recipe.LinkRecipes))
	l := k.must(k.svc.AddRecipe(t.Context(), k.a.ID, k.id, quiche.ID, 2, everything(quiche), nil))
	k.linked(l, "Yeast dough", 1.5, 1.5, "Quiche")
	wantQty(t, k.item(l, "Yeast dough", "Flour"), 250)
}

// The dough of 3 servings became one of 6 with twice the flour: a serving is
// as much dough as before, and "1 x" twice as much.
func TestMergeAfterTheBatchGrew(t *testing.T) {
	k := newKitchen(t)
	k.add(k.tarte)
	k.edit(k.dough, "Yeast dough", 6, line(20, "g", "Salt"), line(1000, "g", "Flour"), line(500, "ml", "Milk"))
	l := k.add(k.mushroom)
	k.linked(l, "Yeast dough", 2, 2, "Tarte", "Mushroom tarte")
	wantQty(t, k.item(l, "Yeast dough", "Flour"), 333)
	wantQty(t, k.item(l, "Yeast dough", "Milk"), 167)
	wantQty(t, k.item(l, "Yeast dough", "Salt"), 6+2.0/3) // 2 of 6 servings of 20 g

	l = k.add(k.recipe(t, "Bread", 1, link(1, k.dough, recipe.LinkRecipes)))
	k.linked(l, "Yeast dough", 8, 8, "Tarte", "Mushroom tarte", "Bread")
	wantQty(t, k.item(l, "Yeast dough", "Flour"), 1333)
}

// The same 500 g counted as 6 servings: "1 x" is still one batch.
func TestMergeOneRecipeAfterRecount(t *testing.T) {
	k := newKitchen(t)
	k.add(k.tarte)
	k.edit(k.dough, "Yeast dough", 6, line(500, "g", "Flour"), line(250, "ml", "Milk"))
	l := k.add(k.recipe(t, "Bread", 1, link(1, k.dough, recipe.LinkRecipes)))
	k.linked(l, "Yeast dough", 4, 4, "Tarte", "Bread")
	wantQty(t, k.item(l, "Yeast dough", "Flour"), 667)
}

// Which line says how much the batch grew: the first with an amount on both
// sides whose name the recipe lists once. None: the batch is the same.
func TestBatchRatioLine(t *testing.T) {
	for name, c := range map[string]struct {
		lines []recipe.Ingredient
		need  float64
	}{
		"first decides":   {[]recipe.Ingredient{line(500, "ml", "Milk"), line(500, "g", "Flour")}, 1 + 1},
		"no amount":       {[]recipe.Ingredient{{Name: "Flour", Unit: new("g")}, line(500, "ml", "Milk")}, 1 + 1},
		"listed twice":    {[]recipe.Ingredient{line(50, "g", "Flour"), line(1000, "g", "Flour"), line(500, "ml", "Milk")}, 1 + 1},
		"nothing matches": {[]recipe.Ingredient{line(1000, "g", "Spelt flour")}, 1 + 0.5},
	} {
		t.Run(name, func(t *testing.T) {
			k := newKitchen(t)
			k.add(k.tarte)
			k.edit(k.dough, "Yeast dough", 6, c.lines...)
			k.linked(k.add(k.mushroom), "Yeast dough", c.need, c.need, "Tarte", "Mushroom tarte")
		})
	}
}

// An ingredient whose amount was edited is still the one on the list; one of
// the same name in another group is not.
func TestMergeMatchesByNameUnitAndGroup(t *testing.T) {
	k := newKitchen(t)
	k.add(k.tarte)
	k.edit(k.dough, "Yeast dough", 3, line(550, "g", "Flour"), line(250, "ml", "Milk"))
	l := k.add(k.mushroom)
	wantQty(t, k.item(l, "Yeast dough", "Flour"), 333)

	if _, err := k.recipes.Update(t.Context(), k.dough.ID, k.a, recipe.Input{
		Title: "Yeast dough", Servings: 3, Tags: []string{},
		IngredientGroups: []recipe.IngredientGroup{
			{Ingredients: []recipe.Ingredient{line(500, "g", "Flour"), line(250, "ml", "Milk")}},
			{Name: new("Topping"), Ingredients: []recipe.Ingredient{line(500, "g", "Flour")}},
		},
		Steps: []recipe.Step{{Text: "Knead."}},
	}); err != nil {
		t.Fatal(err)
	}
	flours := func(l shopping.List) (items []shopping.Item, groups []string) {
		for _, it := range itemsOf(l, k.block(l, "Yeast dough").ID) {
			if it.Name == "Flour" {
				items, groups = append(items, it), append(groups, recipe.Deref(it.Group))
			}
		}
		return items, groups
	}
	items, groups := flours(k.add(k.mushroom))
	if !slices.Equal(groups, []string{"", "Topping"}) {
		t.Fatalf("flour in the groups %q, want one each", groups)
	}
	// The topping's flour does not stand in for the dough's.
	k.removeItems(items[0])
	if _, groups = flours(k.add(k.mushroom)); !slices.Equal(groups, []string{"Topping", ""}) {
		t.Fatalf("flour in the groups %q, want the dough's back", groups)
	}
}

// A line whose linked recipe is gone, or has nothing to buy, is an item that
// says what it counts.
func TestItemKeepsTheFormOfAnEmptyLink(t *testing.T) {
	k := newKitchen(t)
	empty := k.recipe(t, "Broth", 2)
	soup := k.recipe(t, "Soup", 1, link(2, k.custard, recipe.LinkRecipes), link(1, empty, recipe.LinkServings), line(1, "g", "Salt"))
	if err := k.recipes.Delete(t.Context(), k.custard.ID, k.a); err != nil {
		t.Fatal(err)
	}
	var got []string
	for _, it := range k.add(soup).Items {
		got = append(got, fmt.Sprintf("%g %q %s", *it.Quantity, it.LinkedAs, it.Name))
	}
	if want := []string{`2 "recipes" Custard`, `1 "servings" Broth`, `1 "" Salt`}; !slices.Equal(got, want) {
		t.Fatalf("items = %q", got)
	}
}

// The preview only reads, so it takes no write lock: it answers while another
// request holds the one there is, and keeps nobody's change waiting.
func TestLinkedRecipesReadsWhileAnotherWrites(t *testing.T) {
	k := newKitchen(t)
	k.add(k.tarte)
	tx, err := k.conn.BeginTx(t.Context(), nil)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = tx.Rollback() }()
	ctx, cancel := context.WithTimeout(t.Context(), 2*time.Second)
	defer cancel()
	got, err := k.svc.LinkedRecipes(ctx, k.a.ID, k.id)
	if err != nil || len(got) != 2 {
		t.Fatalf("linked recipes during a write = %+v, %v; want dough and custard", got, err)
	}
}
