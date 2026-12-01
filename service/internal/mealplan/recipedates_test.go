package mealplan_test

import (
	"context"
	"testing"

	"github.com/s-frei/rezepte/service/internal/mealplan"
)

// addRecipe puts r on day in a plan as userID and returns the entry id.
func (e *env) addRecipe(t *testing.T, userID, planID, recipeID, day string) string {
	t.Helper()
	p, err := e.svc.Add(context.Background(), userID, planID, day, day, mealplan.AddEntry{Day: &day, RecipeID: &recipeID})
	if err != nil {
		t.Fatal(err)
	}
	return p.Entries[len(p.Entries)-1].ID
}

func (e *env) dates(t *testing.T, userID, recipeID string) []mealplan.RecipeDate {
	t.Helper()
	got, err := e.svc.RecipeDates(mealplan.WithToday(context.Background(), "2026-11-18"), userID, recipeID)
	if err != nil {
		t.Fatal(err)
	}
	return got
}

func (e *env) sharedByBen(t *testing.T, name string, invite, accept bool) mealplan.Plan {
	t.Helper()
	ctx := context.Background()
	p, err := e.svc.Create(ctx, e.b.ID, name)
	if err != nil {
		t.Fatal(err)
	}
	if invite {
		if _, err := e.svc.Invite(ctx, e.b.ID, p.ID, e.a.ID); err != nil {
			t.Fatal(err)
		}
	}
	if accept {
		if _, err := e.svc.Accept(ctx, e.a.ID, p.ID); err != nil {
			t.Fatal(err)
		}
	}
	return p
}

func TestRecipeDatesOwnAndAccepted(t *testing.T) {
	e := setup(t)
	r := e.curry(t)
	mine := e.plan(t)
	theirs := e.sharedByBen(t, "Büro", true, true)
	later := e.addRecipe(t, e.a.ID, mine.ID, r.ID, "2026-11-20")
	earlier := e.addRecipe(t, e.b.ID, theirs.ID, r.ID, "2026-11-16")

	got := e.dates(t, e.a.ID, r.ID)
	if len(got) != 2 || got[0].EntryID != earlier || got[1].EntryID != later {
		t.Fatalf("dates = %+v; want %s then %s", got, earlier, later)
	}
	if got[0].Day != "2026-11-16" || got[0].PlanID != theirs.ID || got[0].Personal || got[0].PlanName == nil || *got[0].PlanName != "Büro" {
		t.Errorf("shared date = %+v", got[0])
	}
	if p := got[0].People; len(p) != 2 || p[0].ID != e.b.ID || p[1].ID != e.a.ID {
		t.Errorf("people = %+v; want owner ben, then anna", p)
	}
	if p := got[1].People; len(p) != 1 || p[0].ID != e.a.ID {
		t.Errorf("own plan people = %+v", p)
	}
}

func TestRecipeDatesHidesPendingAndForeign(t *testing.T) {
	e := setup(t)
	r := e.curry(t)
	pending := e.sharedByBen(t, "Büro", true, false)
	foreign := e.sharedByBen(t, "Privat", false, false)
	e.addRecipe(t, e.b.ID, pending.ID, r.ID, "2026-11-20")
	e.addRecipe(t, e.b.ID, foreign.ID, r.ID, "2026-11-21")
	if got := e.dates(t, e.a.ID, r.ID); len(got) != 0 {
		t.Fatalf("dates = %+v; want none", got)
	}
}

func TestRecipeDatesGoneWithMembership(t *testing.T) {
	e := setup(t)
	r := e.curry(t)
	left := e.sharedByBen(t, "Büro", true, true)
	removed := e.sharedByBen(t, "Verein", true, true)
	e.addRecipe(t, e.b.ID, left.ID, r.ID, "2026-11-20")
	e.addRecipe(t, e.b.ID, removed.ID, r.ID, "2026-11-21")
	if got := e.dates(t, e.a.ID, r.ID); len(got) != 2 {
		t.Fatalf("dates before = %+v; want both", got)
	}
	ctx := context.Background()
	if err := e.svc.Leave(ctx, e.a.ID, left.ID); err != nil {
		t.Fatal(err)
	}
	if _, err := e.svc.RemoveMember(ctx, e.b.ID, removed.ID, e.a.ID); err != nil {
		t.Fatal(err)
	}
	if got := e.dates(t, e.a.ID, r.ID); len(got) != 0 {
		t.Fatalf("dates = %+v; want none after leaving and removal", got)
	}
}

func TestRecipeDatesSkipsTrayRemovedAndOld(t *testing.T) {
	e := setup(t)
	r := e.curry(t)
	p := e.plan(t)
	ctx := context.Background()
	if _, err := e.svc.Add(ctx, e.a.ID, p.ID, mon, sun, mealplan.AddEntry{RecipeID: &r.ID}); err != nil {
		t.Fatal(err)
	}
	gone := e.addRecipe(t, e.a.ID, p.ID, r.ID, "2026-11-20")
	if _, err := e.svc.Remove(ctx, e.a.ID, p.ID, gone, mon, sun); err != nil {
		t.Fatal(err)
	}
	e.addRecipe(t, e.a.ID, p.ID, r.ID, "2025-11-17")
	edge := e.addRecipe(t, e.a.ID, p.ID, r.ID, "2025-11-18")
	if got := e.dates(t, e.a.ID, r.ID); len(got) != 1 || got[0].EntryID != edge {
		t.Fatalf("dates = %+v; want only the entry 365 days back", got)
	}
}

func TestRecipeDatesSameDayOrder(t *testing.T) {
	e := setup(t)
	r := e.curry(t)
	home, err := e.svc.Create(context.Background(), e.a.ID, "Zuhause")
	if err != nil {
		t.Fatal(err)
	}
	office, err := e.svc.Create(context.Background(), e.a.ID, "Büro")
	if err != nil {
		t.Fatal(err)
	}
	e.addRecipe(t, e.a.ID, home.ID, r.ID, "2026-11-20")
	e.addRecipe(t, e.a.ID, office.ID, r.ID, "2026-11-20")
	got := e.dates(t, e.a.ID, r.ID)
	if len(got) != 2 || got[0].PlanID != office.ID {
		t.Fatalf("dates = %+v; want Büro first", got)
	}
}

func TestRecipeDatesUnknownRecipe(t *testing.T) {
	e := setup(t)
	got := e.dates(t, e.a.ID, "nope")
	if got == nil || len(got) != 0 {
		t.Fatalf("dates = %#v; want an empty slice", got)
	}
}
