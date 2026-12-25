package collection_test

import (
	"context"
	"errors"
	"fmt"
	"slices"
	"testing"

	"github.com/s-frei/rezepte/service/internal/collection"
	"github.com/s-frei/rezepte/service/internal/db/sqlc"
	"github.com/s-frei/rezepte/service/internal/recipe"
)

func (e env) read(t *testing.T, id string) collection.Collection {
	t.Helper()
	c, err := e.svc.ByID(context.Background(), e.mila, id)
	if err != nil {
		t.Fatal(err)
	}
	return c
}

func TestAddAppendsAtTheEnd(t *testing.T) {
	e := setup(t)
	ctx := context.Background()
	c := e.create(t, e.mila, collection.CollectionInput{Title: "X", RecipeIDs: []string{e.a, e.b}})
	if err := e.svc.AddRecipe(ctx, c.ID, e.c, e.mila); err != nil {
		t.Fatal(err)
	}
	if got := recipeIDs(e.read(t, c.ID)); !slices.Equal(got, []string{e.a, e.b, e.c}) {
		t.Fatalf("after add = %v", got)
	}
	if err := e.recipes.Delete(ctx, e.b, e.admin); err != nil {
		t.Fatal(err)
	}
	samples, err := recipe.Samples("de")
	if err != nil {
		t.Fatal(err)
	}
	d, err := e.recipes.Create(ctx, e.admin.ID, samples[3])
	if err != nil {
		t.Fatal(err)
	}
	if err := e.svc.AddRecipe(ctx, c.ID, d.ID, e.mila); err != nil {
		t.Fatal(err)
	}
	if got := recipeIDs(e.read(t, c.ID)); !slices.Equal(got, []string{e.a, e.c, d.ID}) {
		t.Fatalf("after a gap = %v", got)
	}
}

func TestAddAtAPlace(t *testing.T) {
	e := setup(t)
	stepClock(e)
	ctx := context.Background()
	for _, tc := range []struct {
		at   int
		want []string
	}{
		{0, []string{e.c, e.a, e.b}},
		{1, []string{e.a, e.c, e.b}},
		{2, []string{e.a, e.b, e.c}},
		{3, []string{e.a, e.b, e.c}},
		{9999, []string{e.a, e.b, e.c}},
	} {
		c := e.create(t, e.mila, collection.CollectionInput{Title: "X", RecipeIDs: []string{e.a, e.b}})
		if err := e.svc.AddRecipeAt(ctx, c.ID, e.c, tc.at, e.jon); err != nil {
			t.Fatal(err)
		}
		got := e.read(t, c.ID)
		if !slices.Equal(recipeIDs(got), tc.want) || !got.UpdatedAt.After(c.UpdatedAt) || got.UpdatedBy.ID != e.jon.ID {
			t.Errorf("at %d = %v by %s, want %v", tc.at, recipeIDs(got), got.UpdatedBy.ID, tc.want)
		}
	}
	// Taken out and put back, with the gap the removal leaves; a member
	// again at another place keeps its own.
	c := e.create(t, e.mila, collection.CollectionInput{Title: "X", RecipeIDs: []string{e.a, e.b, e.c}})
	if err := e.svc.RemoveRecipe(ctx, c.ID, e.b, e.mila); err != nil {
		t.Fatal(err)
	}
	for _, at := range []int{1, 0} {
		if err := e.svc.AddRecipeAt(ctx, c.ID, e.b, at, e.mila); err != nil {
			t.Fatal(err)
		}
		if got := recipeIDs(e.read(t, c.ID)); !slices.Equal(got, []string{e.a, e.b, e.c}) {
			t.Fatalf("put back at %d = %v", at, got)
		}
	}
}

func TestAddIsIdempotent(t *testing.T) {
	e := setup(t)
	stepClock(e)
	c := e.create(t, e.mila, collection.CollectionInput{Title: "X", RecipeIDs: []string{e.a, e.b}})
	if err := e.svc.AddRecipe(context.Background(), c.ID, e.a, e.jon); err != nil {
		t.Fatal(err)
	}
	got := e.read(t, c.ID)
	if !slices.Equal(recipeIDs(got), []string{e.a, e.b}) || !got.UpdatedAt.Equal(c.UpdatedAt) || got.UpdatedBy.ID != e.mila.ID {
		t.Fatalf("after a repeated add = %v, %v by %s", recipeIDs(got), got.UpdatedAt, got.UpdatedBy.ID)
	}
}

func TestAddTouchesTheCollection(t *testing.T) {
	e := setup(t)
	stepClock(e)
	c := e.create(t, e.mila, collection.CollectionInput{Title: "X"})
	if err := e.svc.AddRecipe(context.Background(), c.ID, e.a, e.jon); err != nil {
		t.Fatal(err)
	}
	got := e.read(t, c.ID)
	if !got.UpdatedAt.After(c.UpdatedAt) || got.UpdatedBy.ID != e.jon.ID {
		t.Fatalf("updated %v by %s, want after %v by jonas", got.UpdatedAt, got.UpdatedBy.ID, c.UpdatedAt)
	}
}

func TestAddErrors(t *testing.T) {
	e := setup(t)
	ctx := context.Background()
	c := e.create(t, e.mila, collection.CollectionInput{Title: "X"})
	if err := e.svc.AddRecipe(ctx, "nope", e.a, e.mila); !errors.Is(err, collection.ErrNotFound) {
		t.Errorf("unknown collection: %v", err)
	}
	if err := e.svc.AddRecipe(ctx, c.ID, "nope", e.mila); !errors.Is(err, collection.ErrRecipeNotFound) {
		t.Errorf("unknown recipe: %v", err)
	}
	locked := e.create(t, e.mila, collection.CollectionInput{Title: "Y", EditPolicy: recipe.PolicyLocked})
	if err := e.svc.AddRecipe(ctx, locked.ID, e.a, e.jon); !errors.Is(err, collection.ErrEditForbidden) {
		t.Errorf("locked: %v", err)
	}

	ids := make([]string, collection.MaxRecipes)
	for i := range ids {
		ids[i] = fmt.Sprint("r", i)
		if _, err := e.q.InsertRecipe(ctx, sqlc.InsertRecipeParams{
			ID: ids[i], Slug: ids[i], Title: ids[i], Servings: 1,
			CreatedBy: e.admin.ID, CreatedAt: "2026-01-01T00:00:00Z", UpdatedBy: e.admin.ID, UpdatedAt: "2026-01-01T00:00:00Z",
		}); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := e.svc.Update(ctx, c.ID, e.mila, collection.CollectionInput{Title: "X", RecipeIDs: ids}); err != nil {
		t.Fatal(err)
	}
	if err := e.svc.AddRecipe(ctx, c.ID, e.a, e.mila); !errors.Is(err, collection.ErrFull) {
		t.Errorf("full: %v", err)
	}
	if err := e.svc.AddRecipeAt(ctx, c.ID, e.a, 0, e.mila); !errors.Is(err, collection.ErrFull) {
		t.Errorf("full, at a place: %v", err)
	}
	if err := e.svc.AddRecipe(ctx, c.ID, ids[0], e.mila); err != nil {
		t.Errorf("a member again into a full collection: %v", err)
	}
	if got := recipeIDs(e.read(t, c.ID)); !slices.Equal(got, ids) {
		t.Errorf("the full collection changed: %d recipes, first %s", len(got), got[0])
	}
}

func TestRemove(t *testing.T) {
	e := setup(t)
	ctx := context.Background()
	stepClock(e)
	c := e.create(t, e.mila, collection.CollectionInput{Title: "X", RecipeIDs: []string{e.a, e.b}})
	if err := e.svc.RemoveRecipe(ctx, c.ID, e.c, e.jon); err != nil {
		t.Fatal(err)
	}
	if got := e.read(t, c.ID); !got.UpdatedAt.Equal(c.UpdatedAt) {
		t.Fatalf("removing a non-member touched it: %v", got.UpdatedAt)
	}
	if err := e.svc.RemoveRecipe(ctx, c.ID, e.a, e.jon); err != nil {
		t.Fatal(err)
	}
	got := e.read(t, c.ID)
	if !slices.Equal(recipeIDs(got), []string{e.b}) || !got.UpdatedAt.After(c.UpdatedAt) || got.UpdatedBy.ID != e.jon.ID {
		t.Fatalf("after remove = %v, %v by %s", recipeIDs(got), got.UpdatedAt, got.UpdatedBy.ID)
	}
	if err := e.svc.RemoveRecipe(ctx, "nope", e.a, e.jon); !errors.Is(err, collection.ErrNotFound) {
		t.Fatalf("unknown collection: %v", err)
	}
}

func TestAddALockedRecipeOfSomeoneElse(t *testing.T) {
	e := setup(t)
	ctx := context.Background()
	samples, err := recipe.Samples("de")
	if err != nil {
		t.Fatal(err)
	}
	in := samples[3]
	in.EditPolicy = recipe.PolicyLocked
	locked, err := e.recipes.Create(ctx, e.admin.ID, in)
	if err != nil {
		t.Fatal(err)
	}
	c := e.create(t, e.jon, collection.CollectionInput{Title: "X"})
	if err := e.svc.AddRecipe(ctx, c.ID, locked.ID, e.jon); err != nil {
		t.Fatal(err)
	}
	after, err := e.recipes.ByID(ctx, locked.ID)
	if err != nil || !after.UpdatedAt.Equal(locked.UpdatedAt) {
		t.Fatalf("recipe updated at %v, want %v (%v)", after.UpdatedAt, locked.UpdatedAt, err)
	}
}
