package mcpserver

import (
	"context"
	"fmt"
	"slices"
	"strings"
	"testing"

	"github.com/s-frei/rezepte/service/internal/auth"
	"github.com/s-frei/rezepte/service/internal/collection"
	"github.com/s-frei/rezepte/service/internal/recipe"
)

// collectionOut is what the collection tools answer, as far as the tests read it.
type collectionOut struct {
	ID          string `json:"id"`
	Slug        string `json:"slug"`
	Title       string `json:"title"`
	RecipeCount int    `json:"recipeCount"`
	Recipes     []struct {
		ID string `json:"id"`
	} `json:"recipes"`
	CreatedBy struct {
		ID string `json:"id"`
	} `json:"createdBy"`
}

func (c collectionOut) ids() []string {
	out := make([]string, len(c.Recipes))
	for i, r := range c.Recipes {
		out[i] = r.ID
	}
	return out
}

func TestCollectionToolsFollowTheScopes(t *testing.T) {
	e := newEnv(t)
	reads := []string{"list_collections", "get_collection"}
	writes := []string{"create_collection", "update_collection", "add_recipe_to_collection", "remove_recipe_from_collection"}
	for _, c := range []struct {
		scopes    []string
		want, not []string
	}{
		{[]string{auth.ScopeRecipesRead}, reads, append(slices.Clone(writes), "delete_collection")},
		{[]string{auth.ScopeRecipesRead, auth.ScopeRecipesWrite}, append(slices.Clone(reads), writes...), []string{"delete_collection"}},
		{[]string{auth.ScopeRecipesRead, auth.ScopeRecipesDelete}, append(slices.Clone(reads), "delete_collection"), writes},
	} {
		got := toolNames(t, e.connect(t, c.scopes...))
		for _, n := range c.want {
			if !slices.Contains(got, n) {
				t.Errorf("%v: %s missing", c.scopes, n)
			}
		}
		for _, n := range c.not {
			if slices.Contains(got, n) {
				t.Errorf("%v: %s offered", c.scopes, n)
			}
		}
	}
}

func TestListCollections(t *testing.T) {
	e := newEnv(t)
	r := e.seed(t, "Leek soup")
	e.seedCollection(t, e.owner, recipe.PolicyDefault, "Sunday cooking", r.ID)
	e.seedCollection(t, e.owner, recipe.PolicyDefault, "Barbecue")
	page := structured[struct {
		Items []struct {
			Title       string `json:"title"`
			RecipeCount int    `json:"recipeCount"`
		} `json:"items"`
		Total int `json:"total"`
	}](t, call(t, e.connect(t, auth.ScopeRecipesRead), "list_collections", map[string]any{"query": "cook"}))
	if page.Total != 1 || page.Items[0].Title != "Sunday cooking" || page.Items[0].RecipeCount != 1 {
		t.Fatalf("page = %+v", page)
	}
}

func TestListCollectionsBounds(t *testing.T) {
	cs := newEnv(t).connect(t, auth.ScopeRecipesRead)
	for _, args := range []map[string]any{{"limit": 101}, {"limit": 0}, {"page": 0}, {"query": strings.Repeat("a", 101)}} {
		if res := call(t, cs, "list_collections", args); !res.IsError {
			t.Errorf("%v accepted", args)
		}
	}
}

func TestGetCollection(t *testing.T) {
	e := newEnv(t)
	a, b := e.seed(t, "Apple pie"), e.seed(t, "Bean stew")
	c := e.seedCollection(t, e.owner, recipe.PolicyDefault, "Sunday", b.ID, a.ID)
	cs := e.connect(t, auth.ScopeRecipesRead)
	for _, args := range []map[string]any{{"id": c.ID}, {"slug": c.Slug}} {
		got := structured[collectionOut](t, call(t, cs, "get_collection", args))
		if got.ID != c.ID || !slices.Equal(got.ids(), []string{b.ID, a.ID}) {
			t.Fatalf("%v: got %+v", args, got)
		}
	}
	for _, args := range []map[string]any{{}, {"id": c.ID, "slug": c.Slug}} {
		if res := call(t, cs, "get_collection", args); !res.IsError || !strings.Contains(text(res), "exactly one of id or slug") {
			t.Errorf("%v: got %q", args, text(res))
		}
	}
	if res := call(t, cs, "get_collection", map[string]any{"id": "missing"}); !res.IsError || text(res) != "collection not found" {
		t.Errorf("unknown: got %q", text(res))
	}
}

func TestCreateCollection(t *testing.T) {
	e := newEnv(t)
	a, b := e.seed(t, "Apple pie"), e.seed(t, "Bean stew")
	got := structured[collectionOut](t, call(t, e.connect(t, full...), "create_collection", map[string]any{
		"title": "Sunday", "description": "", "recipeIds": []string{b.ID, a.ID},
	}))
	if got.Slug != "sunday" || !slices.Equal(got.ids(), []string{b.ID, a.ID}) || got.CreatedBy.ID != e.owner.ID {
		t.Fatalf("got %+v", got)
	}
}

func TestCreateCollectionRefusesABlankTitle(t *testing.T) {
	cs := newEnv(t).connect(t, full...)
	for _, title := range []string{"", "   ", "\u00a0", strings.Repeat("a", 201)} {
		res := call(t, cs, "create_collection", map[string]any{"title": title, "description": "", "recipeIds": []string{}})
		if !res.IsError || !strings.Contains(text(res), "title") {
			t.Errorf("%q: got %q", title, text(res))
		}
	}
}

func TestUpdateCollectionReplacesMembers(t *testing.T) {
	e := newEnv(t)
	a, b := e.seed(t, "Apple pie"), e.seed(t, "Bean stew")
	c := e.seedCollection(t, e.owner, recipe.PolicyDefault, "Sunday", a.ID, b.ID)
	got := structured[collectionOut](t, call(t, e.connect(t, full...), "update_collection", map[string]any{
		"id": c.ID, "title": "Sundays", "description": "", "recipeIds": []string{b.ID},
	}))
	if got.Title != "Sundays" || got.Slug != c.Slug || !slices.Equal(got.ids(), []string{b.ID}) {
		t.Fatalf("got %+v", got)
	}
}

func TestUpdateCollectionSaysItReplaces(t *testing.T) {
	res, err := newEnv(t).connect(t, full...).ListTools(t.Context(), nil)
	if err != nil {
		t.Fatal(err)
	}
	for _, tl := range res.Tools {
		if tl.Name != "update_collection" {
			continue
		}
		if !strings.Contains(tl.Description, "whole ordered list") || !strings.Contains(tl.Description, "add_recipe_to_collection") {
			t.Fatalf("description = %q", tl.Description)
		}
		if d := tl.Annotations.DestructiveHint; d != nil && !*d {
			t.Fatal("update_collection is not marked destructive")
		}
		return
	}
	t.Fatal("update_collection not listed")
}

func TestAddRecipeToCollection(t *testing.T) {
	e := newEnv(t)
	a, b, d := e.seed(t, "Apple pie"), e.seed(t, "Bean stew"), e.seed(t, "Dumplings")
	c := e.seedCollection(t, e.owner, recipe.PolicyDefault, "Sunday", a.ID)
	cs := e.connect(t, full...)
	for range 2 {
		got := structured[collectionOut](t, call(t, cs, "add_recipe_to_collection", map[string]any{"collectionId": c.ID, "recipeId": b.ID}))
		if !slices.Equal(got.ids(), []string{a.ID, b.ID}) {
			t.Fatalf("got %v", got.ids())
		}
	}
	bySlug := structured[collectionOut](t, call(t, cs, "add_recipe_to_collection", map[string]any{"collectionId": c.ID, "slug": d.Slug}))
	if !slices.Equal(bySlug.ids(), []string{a.ID, b.ID, d.ID}) {
		t.Fatalf("by slug: %v", bySlug.ids())
	}
	if res := call(t, cs, "add_recipe_to_collection", map[string]any{"collectionId": c.ID, "recipeId": "missing"}); !res.IsError || text(res) != "recipe not found" {
		t.Fatalf("unknown recipe: %q", text(res))
	}
}

func TestRemoveRecipeFromCollection(t *testing.T) {
	e := newEnv(t)
	a, b := e.seed(t, "Apple pie"), e.seed(t, "Bean stew")
	c := e.seedCollection(t, e.owner, recipe.PolicyDefault, "Sunday", a.ID, b.ID)
	cs := e.connect(t, full...)
	for range 2 {
		got := structured[collectionOut](t, call(t, cs, "remove_recipe_from_collection", map[string]any{"collectionId": c.ID, "recipeId": a.ID}))
		if !slices.Equal(got.ids(), []string{b.ID}) {
			t.Fatalf("got %v", got.ids())
		}
	}
	if res := call(t, cs, "get_recipe", map[string]any{"id": a.ID}); res.IsError {
		t.Fatalf("recipe gone: %q", text(res))
	}
	if res := call(t, cs, "remove_recipe_from_collection", map[string]any{"collectionId": "missing", "recipeId": a.ID}); !res.IsError || text(res) != "collection not found" {
		t.Fatalf("unknown collection: %q", text(res))
	}
}

func TestWriteToolsRespectTheLock(t *testing.T) {
	e := newEnv(t)
	a, b := e.seed(t, "Apple pie"), e.seed(t, "Bean stew")
	c := e.seedCollection(t, e.member(t, "mila"), recipe.PolicyLocked, "Mila's", a.ID)
	cs := e.connectAs(t, e.member(t, "jonas"), full...)
	for name, args := range map[string]map[string]any{
		"update_collection":             {"id": c.ID, "title": "Mine", "description": "", "recipeIds": []string{}},
		"add_recipe_to_collection":      {"collectionId": c.ID, "recipeId": b.ID},
		"remove_recipe_from_collection": {"collectionId": c.ID, "recipeId": a.ID},
	} {
		if res := call(t, cs, name, args); !res.IsError || !strings.Contains(text(res), "locked collection") {
			t.Errorf("%s: got %q", name, text(res))
		}
	}
	got, err := e.colls.ByID(context.Background(), e.owner, c.ID)
	if err != nil {
		t.Fatal(err)
	}
	if got.Title != "Mila's" || len(got.Recipes) != 1 || got.Recipes[0].ID != a.ID {
		t.Fatalf("changed: %+v", got)
	}
}

func TestDeleteCollectionKeepsRecipes(t *testing.T) {
	e := newEnv(t)
	a := e.seed(t, "Apple pie")
	c := e.seedCollection(t, e.owner, recipe.PolicyDefault, "Sunday", a.ID)
	cs := e.connect(t, full...)
	call(t, cs, "delete_collection", map[string]any{"id": c.ID})
	if res := call(t, cs, "get_collection", map[string]any{"id": c.ID}); text(res) != "collection not found" {
		t.Fatalf("still there: %q", text(res))
	}
	if res := call(t, cs, "get_recipe", map[string]any{"id": a.ID}); res.IsError {
		t.Fatalf("recipe gone: %q", text(res))
	}

	theirs := e.seedCollection(t, e.member(t, "mila"), recipe.PolicyOpen, "Mila's")
	res := call(t, e.connectAs(t, e.member(t, "jonas"), full...), "delete_collection", map[string]any{"id": theirs.ID})
	if !res.IsError || !strings.Contains(text(res), "creator or an admin") {
		t.Fatalf("foreign delete: %q", text(res))
	}
}

type searchOut struct {
	Items []struct {
		ID string `json:"id"`
	} `json:"items"`
	Total int `json:"total"`
}

func (p searchOut) ids() []string {
	out := make([]string, len(p.Items))
	for i, r := range p.Items {
		out[i] = r.ID
	}
	return out
}

func TestSearchRecipesInACollection(t *testing.T) {
	e := newEnv(t)
	a := e.seed(t, "Apple pie")
	e.seed(t, "Bean stew")
	c := e.seed(t, "Carrot cake")
	col := e.seedCollection(t, e.owner, recipe.PolicyDefault, "Sweet", c.ID, a.ID)
	cs := e.connect(t, auth.ScopeRecipesRead)
	got := structured[searchOut](t, call(t, cs, "search_recipes", map[string]any{"collection": col.ID, "sort": "title"}))
	if !slices.Equal(got.ids(), []string{a.ID, c.ID}) {
		t.Fatalf("filtered = %v", got.ids())
	}
	got = structured[searchOut](t, call(t, cs, "search_recipes", map[string]any{"collection": col.ID, "sort": "collection"}))
	if !slices.Equal(got.ids(), []string{c.ID, a.ID}) {
		t.Fatalf("collection order = %v", got.ids())
	}
}

func TestSearchRecipesCollectionSortAlone(t *testing.T) {
	e := newEnv(t)
	e.seed(t, "Apple pie")
	e.seed(t, "Bean stew")
	cs := e.connect(t, auth.ScopeRecipesRead)
	alone := structured[searchOut](t, call(t, cs, "search_recipes", map[string]any{"sort": "collection"}))
	updated := structured[searchOut](t, call(t, cs, "search_recipes", map[string]any{"sort": "updated"}))
	if len(alone.Items) != 2 || !slices.Equal(alone.ids(), updated.ids()) {
		t.Fatalf("sort collection alone = %v, updated = %v", alone.ids(), updated.ids())
	}
}

func TestSearchRecipesUnknownCollection(t *testing.T) {
	e := newEnv(t)
	c := e.seedCollection(t, e.owner, recipe.PolicyDefault, "Empty")
	cs := e.connect(t, auth.ScopeRecipesRead)
	for _, id := range []string{"missing", c.Slug} {
		if res := call(t, cs, "search_recipes", map[string]any{"collection": id}); !res.IsError || text(res) != "collection not found" {
			t.Errorf("%s: got %q", id, text(res))
		}
	}
	if got := structured[searchOut](t, call(t, cs, "search_recipes", map[string]any{"collection": c.ID})); got.Total != 0 {
		t.Fatalf("empty collection: %+v", got)
	}
}

func TestCollectionWritesRefuseUnknownRecipes(t *testing.T) {
	e := newEnv(t)
	a, b := e.seed(t, "Apple pie"), e.seed(t, "Bean stew")
	c := e.seedCollection(t, e.owner, recipe.PolicyDefault, "Sunday", a.ID)
	cs := e.connect(t, full...)
	args := func(ids ...string) map[string]any {
		return map[string]any{"title": "New", "description": "", "recipeIds": ids}
	}
	update := args(b.ID, a.Slug, "missing")
	update["id"] = c.ID
	want := "no recipe has these ids: " + a.Slug + ", missing; nothing was changed. Pass recipe ids, not slugs"
	for name, in := range map[string]map[string]any{"create_collection": args(b.ID, a.Slug, "missing"), "update_collection": update} {
		if res := call(t, cs, name, in); !res.IsError || text(res) != want {
			t.Errorf("%s: got %q", name, text(res))
		}
	}
	page, err := e.colls.List(t.Context(), e.owner, collection.ListParams{Members: true})
	if err != nil {
		t.Fatal(err)
	}
	if page.Total != 1 || page.Items[0].Title != "Sunday" || page.Items[0].RecipeCount != 1 {
		t.Fatalf("changed: %+v", page)
	}
}

func TestCollectionEditPolicy(t *testing.T) {
	cs := newEnv(t).connect(t, full...)
	type policied struct {
		ID         string `json:"id"`
		EditPolicy string `json:"editPolicy"`
	}
	in := map[string]any{"title": "Sunday", "description": "", "recipeIds": []string{}, "editPolicy": "locked"}
	got := structured[policied](t, call(t, cs, "create_collection", in))
	if got.EditPolicy != "locked" {
		t.Fatalf("created %+v", got)
	}
	in["id"], in["editPolicy"] = got.ID, "open"
	if got = structured[policied](t, call(t, cs, "update_collection", in)); got.EditPolicy != "open" {
		t.Fatalf("updated %+v", got)
	}
	delete(in, "editPolicy")
	if got = structured[policied](t, call(t, cs, "update_collection", in)); got.EditPolicy != "open" {
		t.Fatalf("left out: %+v", got)
	}
}

func TestFullCollectionRefusesOneMore(t *testing.T) {
	e := newEnv(t)
	ids := make([]string, collection.MaxRecipes)
	for i := range ids {
		ids[i] = e.seed(t, fmt.Sprintf("Recipe %d", i)).ID
	}
	c := e.seedCollection(t, e.owner, recipe.PolicyDefault, "Full", ids...)
	more := e.seed(t, "One more")
	res := call(t, e.connect(t, full...), "add_recipe_to_collection", map[string]any{"collectionId": c.ID, "recipeId": more.ID})
	if !res.IsError || text(res) != "a collection holds at most 500 recipes" {
		t.Fatalf("got %q", text(res))
	}
}

func TestCollectionToolsRefuse(t *testing.T) {
	e := newEnv(t)
	a := e.seed(t, "Apple pie")
	c := e.seedCollection(t, e.owner, recipe.PolicyDefault, "Sunday", a.ID)
	cs := e.connect(t, full...)
	tooMany := make([]string, collection.MaxRecipes+1)
	for i := range tooMany {
		tooMany[i] = a.ID
	}
	for _, tc := range []struct {
		name, tool string
		args       map[string]any
		want       string
	}{
		{"long description on create", "create_collection", map[string]any{"title": "X", "description": strings.Repeat("x", 2001), "recipeIds": []string{}}, "description"},
		{"long description on update", "update_collection", map[string]any{"id": c.ID, "title": "X", "description": strings.Repeat("x", 2001), "recipeIds": []string{}}, "description"},
		{"too many recipes on create", "create_collection", map[string]any{"title": "X", "description": "", "recipeIds": tooMany}, "recipeIds"},
		{"too many recipes on update", "update_collection", map[string]any{"id": c.ID, "title": "X", "description": "", "recipeIds": tooMany}, "recipeIds"},
		{"update of an unknown collection", "update_collection", map[string]any{"id": "missing", "title": "X", "description": "", "recipeIds": []string{}}, "collection not found"},
		{"delete of an unknown collection", "delete_collection", map[string]any{"id": "missing"}, "collection not found"},
		{"get by an unknown slug", "get_collection", map[string]any{"slug": "missing"}, "collection not found"},
		{"add by an unknown slug", "add_recipe_to_collection", map[string]any{"collectionId": c.ID, "slug": "missing"}, "recipe not found"},
		{"add to an unknown collection", "add_recipe_to_collection", map[string]any{"collectionId": "missing", "recipeId": a.ID}, "collection not found"},
		{"add without a recipe", "add_recipe_to_collection", map[string]any{"collectionId": c.ID}, "pass exactly one of recipeId or slug"},
		{"add with id and slug", "add_recipe_to_collection", map[string]any{"collectionId": c.ID, "recipeId": a.ID, "slug": a.Slug}, "pass exactly one of recipeId or slug"},
	} {
		if res := call(t, cs, tc.tool, tc.args); !res.IsError || !strings.Contains(text(res), tc.want) {
			t.Errorf("%s: got %q", tc.name, text(res))
		}
	}
}
