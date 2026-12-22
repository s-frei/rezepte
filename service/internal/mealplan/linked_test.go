package mealplan_test

import (
	"context"
	"slices"
	"testing"
	"time"

	"github.com/s-frei/rezepte/service/internal/mealplan"
	"github.com/s-frei/rezepte/service/internal/recipe"
	"github.com/s-frei/rezepte/service/internal/shopping"
)

// bakery is a plan and two tartes that each need 1 of the dough's 3 servings.
type bakery struct {
	*env
	t                      *testing.T
	plan                   string
	dough, tarte, mushroom recipe.Recipe
}

func newBakery(t *testing.T) *bakery {
	t.Helper()
	b := &bakery{env: setup(t), t: t}
	b.plan = b.env.plan(t).ID
	mk := func(title string, servings int, lines ...recipe.Ingredient) recipe.Recipe {
		r, err := b.recipes.Create(context.Background(), b.a.ID, recipe.Input{
			Title: title, Servings: servings, Tags: []string{},
			IngredientGroups: []recipe.IngredientGroup{{Ingredients: lines}},
			Steps:            []recipe.Step{{Text: "Bake."}},
		})
		if err != nil {
			t.Fatal(err)
		}
		return r
	}
	b.dough = mk("Yeast dough", 3, recipe.Ingredient{Quantity: new(500.0), Unit: new("g"), Name: "Flour"}, recipe.Ingredient{Name: "Salt"})
	line := recipe.Ingredient{Quantity: new(1.0), Name: "our dough", LinkedRecipeID: &b.dough.ID, LinkedAs: recipe.LinkServings}
	b.tarte = mk("Tarte", 1, recipe.Ingredient{Name: "Broccoli"}, line)
	b.mushroom = mk("Mushroom tarte", 1, line, recipe.Ingredient{Name: "Mushrooms"})
	return b
}

// planned2 plans both tartes for a day of the week.
func (b *bakery) planned2() (tarte, mushroom string) {
	b.t.Helper()
	return b.planned(b.t, b.a.ID, b.plan, b.tarte, 1), b.planned(b.t, b.a.ID, b.plan, b.mushroom, 1)
}

func (b *bakery) preview() mealplan.PreviewList {
	b.t.Helper()
	p, err := b.svc.Preview(context.Background(), b.a.ID, b.plan, mon, sun, false)
	if err != nil {
		b.t.Fatal(err)
	}
	return p
}

// listed is the list as b.a reads it, its entries by title in order.
func (b *bakery) listed(listID string) (shopping.List, []string) {
	b.t.Helper()
	l := b.list(b.t, b.a.ID, listID)
	titles := []string{}
	for _, e := range l.Entries {
		titles = append(titles, e.Title)
	}
	return l, titles
}

func (b *bakery) wantTitles(listID string, want ...string) shopping.List {
	b.t.Helper()
	l, got := b.listed(listID)
	if !slices.Equal(got, want) {
		b.t.Fatalf("entries = %q, want %q", got, want)
	}
	return l
}

// A need reads as typed only while the meal is planned at its recipe's own servings.
func TestPreviewSaysWhichNeedIsTyped(t *testing.T) {
	b := newBakery(t)
	b.planned(b.t, b.a.ID, b.plan, b.tarte, 1)
	b.planned(b.t, b.a.ID, b.plan, b.tarte, 3)
	if got := b.preview().Linked[0].For; !got[0].Typed || got[1].Typed {
		t.Fatalf("for = %+v, want only the first typed", got)
	}
}

func TestPreviewListsALinkedRecipeOnce(t *testing.T) {
	b := newBakery(t)
	first, second := b.planned2()
	p := b.preview()
	if len(p.Linked) != 1 {
		t.Fatalf("linked = %+v, want the dough once", p.Linked)
	}
	dough := p.Linked[0]
	if dough.RecipeID != b.dough.ID || dough.Title != "Yeast dough" || dough.Batch != 3 {
		t.Fatalf("dough = %+v", dough)
	}
	if want := []mealplan.PreviewNeed{{EntryID: first, Need: 1, Typed: true}, {EntryID: second, Need: 1, Typed: true}}; !slices.Equal(dough.For, want) {
		t.Fatalf("for = %+v, want %+v", dough.For, want)
	}
	if len(dough.Ingredients) != 2 || *dough.Ingredients[0].Quantity != 500 || dough.Ingredients[1].Index != 1 {
		t.Fatalf("ingredients = %+v, want the whole recipe's", dough.Ingredients)
	}
}

func TestPreviewEntryKeepsItsLinkLine(t *testing.T) {
	b := newBakery(t)
	b.planned(t, b.a.ID, b.plan, b.tarte, 4)
	p := b.preview()
	line := p.Entries[0].Ingredients[1]
	if line.LinkedRecipeID == nil || *line.LinkedRecipeID != b.dough.ID || line.Quantity != nil || line.Name != "Yeast dough" {
		t.Fatalf("link line = %+v", line)
	}
	if plain := p.Entries[0].Ingredients[0]; plain.LinkedRecipeID != nil {
		t.Fatalf("plain line = %+v", plain)
	}
	if got := p.Linked[0].For[0].Need; got != 4 {
		t.Fatalf("need at 4 servings = %v, want 4", got)
	}
}

// A recipe on a list already needs nothing more, unless the preview is for
// that one entry, which can go on a second list.
func TestPreviewLeavesListedNeedsOut(t *testing.T) {
	b := newBakery(t)
	first, second := b.planned2()
	b.toList(t, b.a.ID, b.plan, "", first)
	if p := b.preview(); len(p.Linked) != 1 || len(p.Linked[0].For) != 1 || p.Linked[0].For[0].EntryID != second {
		t.Fatalf("linked = %+v, want the dough for the mushroom tarte only", p.Linked)
	}
	one, err := b.svc.PreviewOne(t.Context(), b.a.ID, b.plan, first)
	if err != nil {
		t.Fatal(err)
	}
	if len(one.Entries) != 1 || len(one.Linked) != 1 || one.Linked[0].For[0].EntryID != first {
		t.Fatalf("one entry = %+v", one)
	}
	b.toList(t, b.a.ID, b.plan, "", second)
	if p := b.preview(); p.Linked == nil || len(p.Linked) != 0 {
		t.Fatalf("linked = %+v, want an empty list", p.Linked)
	}
}

func TestPreviewMarksLinkedStaples(t *testing.T) {
	b := newBakery(t)
	b.planned2()
	if _, err := b.svc.SetStaple(t.Context(), b.a.ID, b.plan, "Salt", true); err != nil {
		t.Fatal(err)
	}
	p := b.preview()
	if ing := p.Linked[0].Ingredients; ing[0].Staple || !ing[1].Staple {
		t.Fatalf("ingredients = %+v, want the salt a staple", ing)
	}
	picks, linked := p.WithoutStaples()
	if len(picks) != 2 || len(linked) != 1 || !slices.Equal(linked[0].Include, []shopping.IngredientPick{{Group: 0, Index: 0}}) {
		t.Fatalf("without staples: picks %+v, linked %+v", picks, linked)
	}
	// With nothing left to buy of the dough, its lines go too.
	if _, err := b.svc.SetStaple(t.Context(), b.a.ID, b.plan, "Flour", true); err != nil {
		t.Fatal(err)
	}
	picks, linked = b.preview().WithoutStaples()
	if len(linked) != 0 || len(picks) != 2 || !slices.Equal(picks[0].Include, []shopping.IngredientPick{{Group: 0, Index: 0}}) {
		t.Fatalf("all staples: picks %+v, linked %+v", picks, linked)
	}
}

func TestToListSharesOneBlock(t *testing.T) {
	b := newBakery(t)
	_, listID := b.toList(t, b.a.ID, b.plan, "", first2(b.planned2())...)
	l := b.wantTitles(listID, "Tarte", "Yeast dough", "Mushroom tarte")
	dough := l.Entries[1].Linked
	if dough.Need != 2 || dough.Bought != 2 || len(dough.For) != 2 || len(l.Items) != 4 {
		t.Fatalf("dough = %+v with %d items", dough, len(l.Items))
	}
	if dough.For[1].EntryID != l.Entries[2].ID {
		t.Fatalf("for = %+v", dough.For)
	}
}

func first2(a, b string) []string { return []string{a, b} }

func TestToListWholeAcrossRecipes(t *testing.T) {
	b := newBakery(t)
	first, second := b.planned2()
	_, listID, err := b.svc.ToList(t.Context(), b.a.ID, b.plan, mon, sun, mealplan.ToList{
		NewListName: new("Week"),
		Picks:       []mealplan.ToListPick{{EntryID: first, Include: both}, {EntryID: second, Include: both}},
		Linked:      []shopping.LinkedAdd{{RecipeID: b.dough.ID, Whole: true}},
	})
	if err != nil {
		t.Fatal(err)
	}
	if l := b.list(t, b.a.ID, listID); l.Entries[1].Linked.Need != 2 || l.Entries[1].Linked.Bought != 3 {
		t.Fatalf("dough = %+v", l.Entries[1].Linked)
	}
}

// The plan's changes reach the dough through the tartes: servings raise it,
// a removed tarte lowers it or hides it, and restoring brings the ticks back.
func TestPlanChangesFollowIntoLinkedBlock(t *testing.T) {
	ctx := t.Context()
	b := newBakery(t)
	first, second := b.planned2()
	_, listID := b.toList(t, b.a.ID, b.plan, "", first, second)
	if _, err := b.svc.Update(ctx, b.a.ID, b.plan, first, mon, sun, mealplan.EntryChange{Servings: new(4)}); err != nil {
		t.Fatal(err)
	}
	l := b.wantTitles(listID, "Tarte", "Yeast dough", "Mushroom tarte")
	if got := l.Entries[1].Linked.Need; got != 5 {
		t.Fatalf("need at 4 + 1 servings = %v", got)
	}
	var flour string
	for _, it := range l.Items {
		if it.Name == "Flour" {
			flour = it.ID
		}
	}
	if _, err := b.lists.SetChecked(ctx, b.a.ID, listID, []string{flour}, true); err != nil {
		t.Fatal(err)
	}

	remove := func(id string) {
		t.Helper()
		if _, err := b.svc.Remove(ctx, b.a.ID, b.plan, id, mon, sun); err != nil {
			t.Fatal(err)
		}
	}
	remove(first)
	if l = b.wantTitles(listID, "Mushroom tarte", "Yeast dough"); l.Entries[1].Linked.Need != 1 {
		t.Fatalf("need without the tarte = %v", l.Entries[1].Linked.Need)
	}
	remove(second)
	if l = b.wantTitles(listID); len(l.Items) != 0 || l.OpenCount+l.DoneCount != 0 {
		t.Fatalf("the hidden dough still counts: %+v", l)
	}
	all, err := b.lists.Lists(ctx, b.a.ID)
	if err != nil {
		t.Fatal(err)
	}
	if all[0].OpenCount+all[0].DoneCount != 0 {
		t.Fatalf("the overview counts the hidden dough: %+v", all[0])
	}
	if _, err := b.lists.Invite(ctx, b.a.ID, listID, b.b.ID); err != nil {
		t.Fatal(err)
	}
	if invs, err := b.lists.Invitations(ctx, b.b.ID); err != nil || len(invs) != 1 || invs[0].OpenCount != 0 {
		t.Fatalf("the invitation counts the hidden dough: %+v, %v", invs, err)
	}
	if _, err := b.lists.ClearChecked(ctx, b.a.ID, listID); err != nil {
		t.Fatal(err)
	}
	p, err := b.svc.Restore(ctx, b.a.ID, b.plan, second, mon, sun)
	if err != nil {
		t.Fatal(err)
	}
	l = b.wantTitles(listID, "Mushroom tarte", "Yeast dough")
	if l.DoneCount != 1 || l.OpenCount != 2 {
		t.Fatalf("restored: open %d, done %d, want the flour still ticked", l.OpenCount, l.DoneCount)
	}
	if got := entryOf(t, p, second).Lists; len(got) != 1 || got[0].OpenCount != 2 {
		t.Fatalf("the plan counts %+v, want the list's 2 open", got)
	}
}

// Once the plan entry is purged for good, its dough's ticks are gone too.
func TestPurgedLinkedBlockComesBackFresh(t *testing.T) {
	ctx := t.Context()
	b := newBakery(t)
	first := b.planned(t, b.a.ID, b.plan, b.tarte, 1)
	_, listID := b.toList(t, b.a.ID, b.plan, "", first)
	var ids []string
	for _, it := range b.list(t, b.a.ID, listID).Items {
		ids = append(ids, it.ID)
	}
	if _, err := b.lists.SetChecked(ctx, b.a.ID, listID, ids, true); err != nil {
		t.Fatal(err)
	}
	if _, err := b.svc.Remove(ctx, b.a.ID, b.plan, first, mon, sun); err != nil {
		t.Fatal(err)
	}
	b.now = b.now.Add(25 * time.Hour)
	other := b.add(t, b.plan, new(mon), "Bread")
	if _, err := b.svc.Remove(ctx, b.a.ID, b.plan, other, mon, sun); err != nil { // purges first
		t.Fatal(err)
	}
	b.wantTitles(listID)
	l, err := b.lists.AddRecipe(ctx, b.a.ID, listID, b.mushroom.ID, 1, both, nil)
	if err != nil {
		t.Fatal(err)
	}
	if l.DoneCount != 0 || l.OpenCount != 3 {
		t.Fatalf("open %d, done %d, want 3 open", l.OpenCount, l.DoneCount)
	}
}

// A meal whose own items are bought still is on the list while its dough is.
func TestEntryNeedingABlockIsNotCleared(t *testing.T) {
	ctx := t.Context()
	b := newBakery(t)
	first := b.planned(t, b.a.ID, b.plan, b.tarte, 1)
	_, listID := b.toList(t, b.a.ID, b.plan, "", first)
	cleared := func(name string) bool {
		t.Helper()
		var ids []string
		for _, it := range b.list(t, b.a.ID, listID).Items {
			if it.Name == name {
				ids = append(ids, it.ID)
			}
		}
		if _, err := b.lists.RemoveItems(ctx, b.a.ID, listID, ids); err != nil {
			t.Fatal(err)
		}
		p, err := b.svc.Get(ctx, b.a.ID, b.plan, mon, sun)
		if err != nil {
			t.Fatal(err)
		}
		return entryOf(t, p, first).Lists[0].Cleared
	}
	if cleared("Broccoli") || cleared("Flour") {
		t.Fatal("cleared while there is dough to buy")
	}
	if !cleared("Salt") {
		t.Fatal("not cleared with nothing left to buy")
	}
}

// A quiche for 4 with one dough of 3, planned for 2, needs half the dough.
func TestPreviewNeedOfARecipeForSeveral(t *testing.T) {
	b := newBakery(t)
	quiche, err := b.recipes.Create(t.Context(), b.a.ID, recipe.Input{
		Title: "Quiche", Servings: 4, Tags: []string{},
		IngredientGroups: []recipe.IngredientGroup{{Ingredients: []recipe.Ingredient{
			{Quantity: new(1.0), Name: "Yeast dough", LinkedRecipeID: &b.dough.ID, LinkedAs: recipe.LinkRecipes}}}},
		Steps: []recipe.Step{{Text: "Bake."}},
	})
	if err != nil {
		t.Fatal(err)
	}
	b.planned(t, b.a.ID, b.plan, quiche, 2)
	if got := b.preview().Linked[0].For[0].Need; got != 1.5 {
		t.Fatalf("need = %v, want 1.5", got)
	}
}

// hiddenDough is a list whose dough block, bought whole with its flour
// ticked, went off it with the tarte's plan entry, which it returns.
func (b *bakery) hiddenDough() (listID, tarte string) {
	b.t.Helper()
	ctx := context.Background()
	tarte = b.planned(b.t, b.a.ID, b.plan, b.tarte, 1)
	_, listID, err := b.svc.ToList(ctx, b.a.ID, b.plan, mon, sun, mealplan.ToList{
		NewListName: new("Week"), Picks: []mealplan.ToListPick{{EntryID: tarte, Include: both}},
		Linked: []shopping.LinkedAdd{{RecipeID: b.dough.ID, Whole: true}},
	})
	if err != nil {
		b.t.Fatal(err)
	}
	for _, it := range b.list(b.t, b.a.ID, listID).Items {
		if it.Name == "Flour" {
			if _, err := b.lists.SetChecked(ctx, b.a.ID, listID, []string{it.ID}, true); err != nil {
				b.t.Fatal(err)
			}
		}
	}
	if _, err := b.svc.Remove(ctx, b.a.ID, b.plan, tarte, mon, sun); err != nil {
		b.t.Fatal(err)
	}
	b.wantTitles(listID)
	return listID, tarte
}

// What was bought for a meal since taken off the plan is not there for the
// next one: a hidden block starts over, and restoring the meal joins it.
func TestAddStartsAHiddenBlockOver(t *testing.T) {
	for name, add := range map[string]func(b *bakery, listID string) string{
		"another recipe by hand": func(b *bakery, listID string) string {
			b.now = b.now.Add(20 * 24 * time.Hour)
			if _, err := b.lists.AddRecipe(b.t.Context(), b.a.ID, listID, b.mushroom.ID, 1, both, nil); err != nil {
				b.t.Fatal(err)
			}
			return "Mushroom tarte"
		},
		"the same recipe planned again": func(b *bakery, listID string) string {
			b.toList(b.t, b.a.ID, b.plan, listID, b.planned(b.t, b.a.ID, b.plan, b.tarte, 1))
			return "Tarte"
		},
	} {
		t.Run(name, func(t *testing.T) {
			b := newBakery(t)
			listID, tarte := b.hiddenDough()
			title := add(b, listID)
			l := b.wantTitles(listID, title, "Yeast dough")
			if d := l.Entries[1].Linked; l.DoneCount != 0 || l.OpenCount != 3 || d.Whole || d.Need != 1 || d.Bought != 1 {
				t.Fatalf("open %d, done %d, dough %+v; want 3 open and 1 serving", l.OpenCount, l.DoneCount, d)
			}
			if _, err := b.svc.Restore(t.Context(), b.a.ID, b.plan, tarte, mon, sun); err != nil {
				t.Fatal(err)
			}
			l = b.list(t, b.a.ID, listID)
			if len(l.Entries) != 3 || l.Entries[1].Linked == nil || l.Entries[1].Linked.Need != 2 {
				t.Fatalf("restored: %+v, want one dough for both", l.Entries)
			}
		})
	}
}

// The preview says how a line whose linked recipe was deleted reads.
func TestPreviewKeepsTheFormOfADeletedLink(t *testing.T) {
	b := newBakery(t)
	b.planned2()
	if err := b.recipes.Delete(t.Context(), b.dough.ID, b.a); err != nil {
		t.Fatal(err)
	}
	p := b.preview()
	line := p.Entries[0].Ingredients[1]
	if len(p.Linked) != 0 || line.LinkedAs != recipe.LinkServings || line.Quantity == nil || *line.Quantity != 1 {
		t.Fatalf("preview = %+v", p)
	}
}
