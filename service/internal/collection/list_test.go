package collection_test

import (
	"context"
	"fmt"
	"slices"
	"testing"
	"time"

	"github.com/s-frei/rezepte/service/internal/collection"
	"github.com/s-frei/rezepte/service/internal/recipe"
)

// stepClock makes every create one minute later than the one before.
func stepClock(e env) {
	t := time.Date(2026, 12, 1, 12, 0, 0, 0, time.UTC)
	e.svc.SetClock(func() time.Time { t = t.Add(time.Minute); return t })
}

func titles(p collection.CollectionPage) []string {
	out := make([]string, len(p.Items))
	for i, c := range p.Items {
		out[i] = c.Title
	}
	return out
}

func (e env) list(t *testing.T, p collection.ListParams) collection.CollectionPage {
	t.Helper()
	page, err := e.svc.List(context.Background(), e.mila, p)
	if err != nil {
		t.Fatal(err)
	}
	return page
}

func TestListIsNewestCreatedFirst(t *testing.T) {
	e := setup(t)
	stepClock(e)
	a := e.create(t, e.mila, collection.CollectionInput{Title: "A"})
	e.create(t, e.mila, collection.CollectionInput{Title: "B"})
	e.create(t, e.mila, collection.CollectionInput{Title: "C"})
	if _, err := e.svc.Update(context.Background(), a.ID, e.mila, collection.CollectionInput{Title: "A", RecipeIDs: []string{e.a}}); err != nil {
		t.Fatal(err)
	}
	if got := titles(e.list(t, collection.ListParams{})); !slices.Equal(got, []string{"C", "B", "A"}) {
		t.Fatalf("order = %v, want [C B A]", got)
	}
}

func TestListPages(t *testing.T) {
	e := setup(t)
	stepClock(e)
	for i := range 30 {
		e.create(t, e.mila, collection.CollectionInput{Title: fmt.Sprint("C", i)})
	}
	for _, tc := range []struct{ page, limit, wantItems, wantLimit int }{
		{0, 0, 24, 24}, {1, 500, 30, 100}, {2, 24, 6, 24}, {1 << 62, 24, 0, 24},
	} {
		got := e.list(t, collection.ListParams{Page: tc.page, Limit: tc.limit})
		if len(got.Items) != tc.wantItems || got.Limit != tc.wantLimit || got.Total != 30 {
			t.Fatalf("page %d limit %d: %d items, limit %d, total %d", tc.page, tc.limit, len(got.Items), got.Limit, got.Total)
		}
	}
}

func TestSearchMatchesTitleAndDescriptionOnly(t *testing.T) {
	e := setup(t)
	ctx := context.Background()
	kase, err := e.recipes.ByID(ctx, e.a)
	if err != nil {
		t.Fatal(err)
	}
	e.create(t, e.mila, collection.CollectionInput{Title: "Schwäbische Küche", Description: "Sonntags am Tisch", RecipeIDs: []string{e.a}})
	e.create(t, e.mila, collection.CollectionInput{Title: "Anderes"})
	for _, tc := range []struct {
		q     string
		found bool
	}{{"schwab", true}, {"KUCHE tisch", true}, {"kuche braten", false}, {recipe.Slugify(kase.Title), false}, {kase.Title, false}} {
		got := titles(e.list(t, collection.ListParams{Query: tc.q}))
		if found := slices.Equal(got, []string{"Schwäbische Küche"}); found != tc.found {
			t.Errorf("q %q: %v, want found %v", tc.q, got, tc.found)
		}
	}
}

// A card found by its title has it marked, one found by its description does not.
func TestSearchMarksTheTitle(t *testing.T) {
	e := setup(t)
	e.create(t, e.mila, collection.CollectionInput{Title: "Kürbissuppen", Description: "Im Herbst"})
	for q, want := range map[string][]recipe.FindPart{
		"suppe":  {{Text: "Kürbis"}, {Text: "suppe", Hit: true}, {Text: "n"}},
		"herbst": nil,
		"":       nil,
	} {
		got := e.list(t, collection.ListParams{Query: q}).Items
		if len(got) != 1 || !slices.Equal(got[0].TitleMatch, want) {
			t.Errorf("q %q: %+v, want one card marked %+v", q, got, want)
		}
	}
}

func TestCardCarriesThePreview(t *testing.T) {
	e := setup(t)
	ctx := context.Background()
	samples, err := recipe.Samples("de")
	if err != nil {
		t.Fatal(err)
	}
	ids := []string{e.a, e.b, e.c}
	for _, in := range samples[3:10] {
		r, err := e.recipes.Create(ctx, e.admin.ID, in)
		if err != nil {
			t.Fatal(err)
		}
		ids = append(ids, r.ID)
	}
	slices.Reverse(ids)
	e.create(t, e.mila, collection.CollectionInput{Title: "X", Description: "Zehn", RecipeIDs: ids})
	card := e.list(t, collection.ListParams{}).Items[0]
	got := make([]string, len(card.Preview))
	for i, r := range card.Preview {
		got[i] = r.ID
	}
	if !slices.Equal(got, ids[:5]) || card.RecipeCount != 10 || card.Description != "Zehn" {
		t.Fatalf("card = %d preview, count %d, description %q", len(got), card.RecipeCount, card.Description)
	}
}

func TestCardFlagsAndCreator(t *testing.T) {
	e := setup(t)
	e.create(t, e.mila, collection.CollectionInput{Title: "X", EditPolicy: recipe.PolicyLocked})
	for _, tc := range []struct {
		name string
		edit bool
	}{{"jonas", false}, {"sam", true}} {
		actor := e.jon
		if tc.name == "sam" {
			actor = e.admin
		}
		page, err := e.svc.List(context.Background(), actor, collection.ListParams{})
		if err != nil {
			t.Fatal(err)
		}
		card := page.Items[0]
		if card.CanEdit != tc.edit || !card.Locked || card.CreatedBy.Username != "mila" {
			t.Fatalf("%s: canEdit %v, locked %v, creator %q", tc.name, card.CanEdit, card.Locked, card.CreatedBy.Username)
		}
	}
}

func TestCardLockFollowsTheSwitch(t *testing.T) {
	e := setup(t)
	e.create(t, e.mila, collection.CollectionInput{Title: "X"})
	if e.list(t, collection.ListParams{}).Items[0].Locked {
		t.Fatal("default with the switch off is locked")
	}
	if err := e.q.SetCollectionsLockedByDefault(context.Background(), true); err != nil {
		t.Fatal(err)
	}
	if !e.list(t, collection.ListParams{}).Items[0].Locked {
		t.Fatal("default with the switch on is not locked")
	}
}

func TestMembersAddsRecipeIDs(t *testing.T) {
	e := setup(t)
	e.create(t, e.mila, collection.CollectionInput{Title: "X", RecipeIDs: []string{e.c, e.a}})
	if got := e.list(t, collection.ListParams{}).Items[0].RecipeIDs; got != nil {
		t.Fatalf("without members: %v, want nil", got)
	}
	if got := e.list(t, collection.ListParams{Members: true}).Items[0].RecipeIDs; !slices.Equal(got, []string{e.c, e.a}) {
		t.Fatalf("with members: %v", got)
	}
}

func TestPreviewsOnAPageOfSeveral(t *testing.T) {
	e := setup(t)
	ctx := context.Background()
	samples, err := recipe.Samples("de")
	if err != nil {
		t.Fatal(err)
	}
	ten := []string{e.a, e.b, e.c}
	for _, in := range samples[3:10] {
		r, err := e.recipes.Create(ctx, e.admin.ID, in)
		if err != nil {
			t.Fatal(err)
		}
		ten = append(ten, r.ID)
	}
	stepClock(e)
	e.create(t, e.mila, collection.CollectionInput{Title: "Ten", RecipeIDs: ten})
	e.create(t, e.mila, collection.CollectionInput{Title: "Two", RecipeIDs: []string{e.c, e.a}})
	page := e.list(t, collection.ListParams{Members: true})
	if len(page.Items) != 2 {
		t.Fatalf("items = %d", len(page.Items))
	}
	want := map[string][2][]string{"Ten": {ten[:5], ten}, "Two": {{e.c, e.a}, {e.c, e.a}}}
	for _, card := range page.Items {
		preview := make([]string, len(card.Preview))
		for i, r := range card.Preview {
			preview[i] = r.ID
		}
		if w := want[card.Title]; !slices.Equal(preview, w[0]) || !slices.Equal(card.RecipeIDs, w[1]) {
			t.Errorf("%s: preview %v, members %v", card.Title, preview, card.RecipeIDs)
		}
	}
}
