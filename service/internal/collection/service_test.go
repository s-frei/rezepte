package collection_test

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"path/filepath"
	"slices"
	"testing"

	"github.com/s-frei/rezepte/service/internal/collection"
	"github.com/s-frei/rezepte/service/internal/db/dbtest"
	"github.com/s-frei/rezepte/service/internal/db/sqlc"
	"github.com/s-frei/rezepte/service/internal/image"
	"github.com/s-frei/rezepte/service/internal/recipe"
	"github.com/s-frei/rezepte/service/internal/user"
)

// env is one database with an admin, two members and three recipes a, b, c
// written by the admin.
type env struct {
	conn             *sql.DB
	q                *sqlc.Queries
	svc              *collection.Service
	recipes          *recipe.Service
	admin, mila, jon user.User
	a, b, c          string
	dir              string // the collections' picture directory
}

func setup(t *testing.T) env {
	t.Helper()
	ctx := context.Background()
	conn := dbtest.Open(t)
	users := user.NewService(conn, "")
	mk := func(name string, role user.Role) user.User {
		u, err := users.Create(ctx, user.CreateParams{Username: name, Password: "pw", Role: role})
		if err != nil {
			t.Fatal(err)
		}
		return u
	}
	e := env{conn: conn, q: sqlc.New(conn), admin: mk("sam", user.RoleAdmin), mila: mk("mila", user.RoleUser), jon: mk("jonas", user.RoleUser)}
	e.recipes = recipe.NewService(conn, "")
	samples, err := recipe.Samples("de")
	if err != nil {
		t.Fatal(err)
	}
	ids := make([]string, 3)
	for i := range ids {
		r, err := e.recipes.Create(ctx, e.admin.ID, samples[i])
		if err != nil {
			t.Fatal(err)
		}
		ids[i] = r.ID
	}
	e.a, e.b, e.c = ids[0], ids[1], ids[2]
	dir := t.TempDir()
	e.dir = filepath.Join(dir, "collections")
	e.svc = collection.NewService(conn, e.dir, image.NewService(conn, dir))
	return e
}

func (e env) create(t *testing.T, actor user.User, in collection.CollectionInput) collection.Collection {
	t.Helper()
	if in.RecipeIDs == nil {
		in.RecipeIDs = []string{}
	}
	c, err := e.svc.Create(context.Background(), actor, in)
	if err != nil {
		t.Fatal(err)
	}
	return c
}

func recipeIDs(c collection.Collection) []string {
	ids := make([]string, len(c.Recipes))
	for i, r := range c.Recipes {
		ids[i] = r.ID
	}
	return ids
}

func positions(t *testing.T, e env, id string) []int64 {
	t.Helper()
	rows, err := e.q.ListCollectionRecipes(context.Background(), id)
	if err != nil {
		t.Fatal(err)
	}
	out := make([]int64, len(rows))
	for i, r := range rows {
		out[i] = r.Position
	}
	return out
}

func TestCreateKeepsTheOrder(t *testing.T) {
	e := setup(t)
	c := e.create(t, e.mila, collection.CollectionInput{Title: "Omas Plätzchen", RecipeIDs: []string{e.c, e.a, e.b}})
	if want := []string{e.c, e.a, e.b}; !slices.Equal(recipeIDs(c), want) || c.RecipeCount != 3 {
		t.Fatalf("recipes = %v (%d), want %v", recipeIDs(c), c.RecipeCount, want)
	}
	if c.Slug != "omas-plaetzchen" || c.CreatedBy.Username != "mila" || c.UpdatedBy.ID != e.mila.ID {
		t.Fatalf("collection = %+v", c)
	}
}

func TestCreateDropsUnknownAndRepeatedRecipes(t *testing.T) {
	e := setup(t)
	c := e.create(t, e.mila, collection.CollectionInput{Title: "X", RecipeIDs: []string{e.a, "nope", e.a, e.b}})
	if want := []string{e.a, e.b}; !slices.Equal(recipeIDs(c), want) {
		t.Fatalf("recipes = %v, want %v", recipeIDs(c), want)
	}
}

func TestCreateRefusesABlankTitle(t *testing.T) {
	e := setup(t)
	_, err := e.svc.Create(context.Background(), e.mila, collection.CollectionInput{Title: "   ", RecipeIDs: []string{}})
	var blank *recipe.BlankError
	if !errors.As(err, &blank) || blank.Where != "body.title" {
		t.Fatalf("err = %v, want a blank body.title", err)
	}
}

func TestSlugFallsBack(t *testing.T) {
	e := setup(t)
	for _, tc := range []struct{ title, slug string }{{"🎄", "collection"}, {"🎄", "collection-2"}, {"New", "new-2"}} {
		c := e.create(t, e.mila, collection.CollectionInput{Title: tc.title})
		if c.Slug != tc.slug {
			t.Fatalf("slug of %q = %q, want %q", tc.title, c.Slug, tc.slug)
		}
		got, err := e.svc.BySlug(context.Background(), e.mila, c.Slug)
		if err != nil || got.ID != c.ID {
			t.Fatalf("BySlug(%q) = %v, %v", c.Slug, got.ID, err)
		}
	}
}

func TestRenameKeepsTheSlug(t *testing.T) {
	e := setup(t)
	c := e.create(t, e.mila, collection.CollectionInput{Title: "Kekse"})
	got, err := e.svc.Update(context.Background(), c.ID, e.mila, collection.CollectionInput{Title: "Plätzchen", RecipeIDs: []string{}})
	if err != nil || got.Slug != "kekse" || got.Title != "Plätzchen" {
		t.Fatalf("Update = %+v, %v", got, err)
	}
}

func TestUpdateReplacesMembersAndClosesGaps(t *testing.T) {
	e := setup(t)
	ctx := context.Background()
	c := e.create(t, e.mila, collection.CollectionInput{Title: "X", RecipeIDs: []string{e.a, e.b, e.c}})
	if err := e.recipes.Delete(ctx, e.b, e.admin); err != nil {
		t.Fatal(err)
	}
	if got := positions(t, e, c.ID); !slices.Equal(got, []int64{0, 2}) {
		t.Fatalf("positions after the delete = %v, want [0 2]", got)
	}
	got, err := e.svc.Update(ctx, c.ID, e.mila, collection.CollectionInput{Title: "X", RecipeIDs: []string{e.c, e.a}})
	if err != nil || !slices.Equal(recipeIDs(got), []string{e.c, e.a}) {
		t.Fatalf("Update = %v, %v", recipeIDs(got), err)
	}
	if p := positions(t, e, c.ID); !slices.Equal(p, []int64{0, 1}) {
		t.Fatalf("positions after the save = %v, want [0 1]", p)
	}
}

func TestUpdateWithoutPolicyKeepsIt(t *testing.T) {
	e := setup(t)
	c := e.create(t, e.mila, collection.CollectionInput{Title: "X", EditPolicy: recipe.PolicyLocked})
	got, err := e.svc.Update(context.Background(), c.ID, e.mila, collection.CollectionInput{Title: "Y", RecipeIDs: []string{}})
	if err != nil || got.EditPolicy != recipe.PolicyLocked {
		t.Fatalf("Update = %q, %v; want locked", got.EditPolicy, err)
	}
}

func TestDeletedRecipeLeavesAGap(t *testing.T) {
	e := setup(t)
	ctx := context.Background()
	c := e.create(t, e.mila, collection.CollectionInput{Title: "X", RecipeIDs: []string{e.a, e.b, e.c}})
	if err := e.recipes.Delete(ctx, e.b, e.admin); err != nil {
		t.Fatal(err)
	}
	got, err := e.svc.ByID(ctx, e.mila, c.ID)
	if err != nil || !slices.Equal(recipeIDs(got), []string{e.a, e.c}) || got.RecipeCount != 2 {
		t.Fatalf("ByID = %v (%d), %v", recipeIDs(got), got.RecipeCount, err)
	}
}

func TestRights(t *testing.T) {
	ctx := context.Background()
	for _, tc := range []struct {
		policy                          recipe.Policy
		byDefault                       bool
		who                             string
		locked, edit, del, changePolicy bool
	}{
		{recipe.PolicyDefault, false, "creator", false, true, true, true},
		{recipe.PolicyDefault, false, "other member", false, true, false, false},
		{recipe.PolicyDefault, false, "admin", false, true, true, true},
		{recipe.PolicyDefault, true, "creator", true, true, true, true},
		{recipe.PolicyDefault, true, "other member", true, false, false, false},
		{recipe.PolicyDefault, true, "admin", true, true, true, true},
		{recipe.PolicyOpen, false, "creator", false, true, true, true},
		{recipe.PolicyOpen, false, "other member", false, true, false, false},
		{recipe.PolicyOpen, false, "admin", false, true, true, true},
		{recipe.PolicyOpen, true, "creator", false, true, true, true},
		{recipe.PolicyOpen, true, "other member", false, true, false, false},
		{recipe.PolicyOpen, true, "admin", false, true, true, true},
		{recipe.PolicyLocked, false, "creator", true, true, true, true},
		{recipe.PolicyLocked, false, "other member", true, false, false, false},
		{recipe.PolicyLocked, false, "admin", true, true, true, true},
		{recipe.PolicyLocked, true, "creator", true, true, true, true},
		{recipe.PolicyLocked, true, "other member", true, false, false, false},
		{recipe.PolicyLocked, true, "admin", true, true, true, true},
	} {
		t.Run(fmt.Sprintf("%s, switch %v, %s", tc.policy, tc.byDefault, tc.who), func(t *testing.T) {
			e := setup(t)
			actor := map[string]user.User{"creator": e.mila, "other member": e.jon, "admin": e.admin}[tc.who]
			c := e.create(t, e.mila, collection.CollectionInput{Title: "X", EditPolicy: tc.policy})
			if err := e.q.SetCollectionsLockedByDefault(ctx, tc.byDefault); err != nil {
				t.Fatal(err)
			}
			got, err := e.svc.ByID(ctx, actor, c.ID)
			if err != nil {
				t.Fatal(err)
			}
			if got.Locked != tc.locked || got.CanEdit != tc.edit || got.CanDelete != tc.del || got.CanChangePolicy != tc.changePolicy {
				t.Fatalf("flags = locked %v edit %v delete %v policy %v", got.Locked, got.CanEdit, got.CanDelete, got.CanChangePolicy)
			}
			_, err = e.svc.Update(ctx, c.ID, actor, collection.CollectionInput{Title: "Y", RecipeIDs: []string{}})
			if tc.edit != (err == nil) || (!tc.edit && !errors.Is(err, collection.ErrEditForbidden)) {
				t.Fatalf("Update: %v, want allowed %v", err, tc.edit)
			}
			if tc.edit && !tc.changePolicy {
				_, err = e.svc.Update(ctx, c.ID, actor, collection.CollectionInput{Title: "Y", RecipeIDs: []string{}, EditPolicy: recipe.PolicyLocked})
				if !errors.Is(err, collection.ErrEditForbidden) {
					t.Fatalf("policy change: %v, want ErrEditForbidden", err)
				}
			}
			err = e.svc.Delete(ctx, c.ID, actor)
			if tc.del != (err == nil) || (!tc.del && !errors.Is(err, collection.ErrDeleteForbidden)) {
				t.Fatalf("Delete: %v, want allowed %v", err, tc.del)
			}
		})
	}
}

func TestZeroActorFillsNoFlags(t *testing.T) {
	e := setup(t)
	c := e.create(t, e.mila, collection.CollectionInput{Title: "X"})
	got, err := e.svc.ByID(context.Background(), user.User{}, c.ID)
	if err != nil || got.CanEdit || got.CanDelete || got.CanChangePolicy {
		t.Fatalf("ByID without a caller = %+v, %v", got, err)
	}
}

func TestTheRecipeSwitchDoesNotLockCollections(t *testing.T) {
	e := setup(t)
	ctx := context.Background()
	if err := e.q.SetRecipesLockedByDefault(ctx, true); err != nil {
		t.Fatal(err)
	}
	c := e.create(t, e.mila, collection.CollectionInput{Title: "X"})
	if _, err := e.svc.Update(ctx, c.ID, e.jon, collection.CollectionInput{Title: "Y", RecipeIDs: []string{e.a}}); err != nil {
		t.Fatalf("Update by another member: %v", err)
	}
}

func TestDeleteKeepsTheRecipes(t *testing.T) {
	e := setup(t)
	ctx := context.Background()
	c := e.create(t, e.mila, collection.CollectionInput{Title: "X", RecipeIDs: []string{e.a, e.b}})
	if err := e.svc.Delete(ctx, c.ID, e.mila); err != nil {
		t.Fatal(err)
	}
	if _, err := e.svc.ByID(ctx, e.mila, c.ID); !errors.Is(err, collection.ErrNotFound) {
		t.Fatalf("ByID after delete: %v, want ErrNotFound", err)
	}
	for _, id := range []string{e.a, e.b} {
		if _, err := e.recipes.ByID(ctx, id); err != nil {
			t.Fatalf("recipe %s: %v", id, err)
		}
	}
	if err := e.svc.Delete(ctx, c.ID, e.mila); !errors.Is(err, collection.ErrNotFound) {
		t.Fatalf("second Delete: %v, want ErrNotFound", err)
	}
}

func TestUpdateDoesNotTouchTheRecipe(t *testing.T) {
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
	if _, err := e.svc.Update(ctx, c.ID, e.jon, collection.CollectionInput{Title: "X", RecipeIDs: []string{locked.ID}}); err != nil {
		t.Fatalf("Update with someone else's locked recipe: %v", err)
	}
	after, err := e.recipes.ByID(ctx, locked.ID)
	if err != nil || !after.UpdatedAt.Equal(locked.UpdatedAt) || after.UpdatedBy.ID != e.admin.ID {
		t.Fatalf("recipe after = %v by %s, %v; want unchanged", after.UpdatedAt, after.UpdatedBy.ID, err)
	}
}

func TestSaveRefusesMoreThanTheCap(t *testing.T) {
	e := setup(t)
	ctx := context.Background()
	ids := make([]string, collection.MaxRecipes+1)
	for i := range ids {
		ids[i] = fmt.Sprint("r", i)
		if _, err := e.q.InsertRecipe(ctx, sqlc.InsertRecipeParams{
			ID: ids[i], Slug: ids[i], Title: ids[i], Servings: 1,
			CreatedBy: e.admin.ID, CreatedAt: "2026-01-01T00:00:00Z", UpdatedBy: e.admin.ID, UpdatedAt: "2026-01-01T00:00:00Z",
		}); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := e.svc.Create(ctx, e.mila, collection.CollectionInput{Title: "X", RecipeIDs: ids}); !errors.Is(err, collection.ErrFull) {
		t.Fatalf("Create with 501: %v, want ErrFull", err)
	}
	c := e.create(t, e.mila, collection.CollectionInput{Title: "X", RecipeIDs: ids[:collection.MaxRecipes]})
	if _, err := e.svc.Update(ctx, c.ID, e.mila, collection.CollectionInput{Title: "X", RecipeIDs: ids}); !errors.Is(err, collection.ErrFull) {
		t.Fatalf("Update with 501: %v, want ErrFull", err)
	}
	if got := e.read(t, c.ID).RecipeCount; got != collection.MaxRecipes {
		t.Fatalf("count after the refusal = %d", got)
	}
}
