package transfer_test

import (
	"archive/zip"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"net/url"
	"slices"
	"strconv"
	"strings"
	"testing"

	"github.com/s-frei/rezepte/service/internal/problem"
	"github.com/s-frei/rezepte/service/internal/recipe"
	"github.com/s-frei/rezepte/service/internal/transfer"
)

// entry is a hand-made folder: a recipe named like its folder with the
// ingredient lines given as JSON.
type entry struct {
	folder string
	lines  []string
}

// linkLine is a line of 2 servings of the recipe in folder.
func linkLine(folder string) string {
	return `{"quantity":2,"unit":null,"name":"Link","note":null,"linkedRecipeId":"` + folder + `","linkedAs":"servings"}`
}

const plainLine = `{"quantity":null,"unit":null,"name":"Flour","note":null}`

func archiveOf(t *testing.T, entries ...entry) []byte {
	t.Helper()
	var buf bytes.Buffer
	zw := zip.NewWriter(&buf)
	for _, e := range entries {
		w, err := zw.Create(e.folder + "/recipe.json")
		if err != nil {
			t.Fatal(err)
		}
		if _, err := w.Write([]byte(`{"format":"` + transfer.Format + `","version":` + strconv.Itoa(transfer.Version) +
			`,"title":"` + e.folder + `","description":"","servings":2,"prepMinutes":null,"cookMinutes":null,"sourceUrl":null,"tags":[],"steps":[],` +
			`"ingredientGroups":[{"name":null,"ingredients":[` + strings.Join(e.lines, ",") + `]}],"images":[],"cover":null}`)); err != nil {
			t.Fatal(err)
		}
	}
	if err := zw.Close(); err != nil {
		t.Fatal(err)
	}
	return buf.Bytes()
}

func lineOf(t *testing.T, e *env, slug string, i int) recipe.Ingredient {
	t.Helper()
	r, err := e.recipes.BySlug(context.Background(), slug)
	if err != nil {
		t.Fatal(err)
	}
	return r.IngredientGroups[0].Ingredients[i]
}

func assertNoRecipes(t *testing.T, e *env) {
	t.Helper()
	page, err := e.recipes.List(context.Background(), recipe.ListParams{Page: 1, Limit: 10})
	if err != nil {
		t.Fatal(err)
	}
	if page.Total != 0 {
		t.Fatalf("%d recipes left behind", page.Total)
	}
}

// The tarte stands before its dough in the zip and links it all the same.
func TestImportLinksInSecondPass(t *testing.T) {
	ctx := context.Background()
	e := newEnv(t)
	raw := archiveOf(t, entry{"tarte", []string{plainLine, linkLine("dough")}}, entry{"dough", []string{plainLine}})
	res, err := e.svc.Import(ctx, e.admin, bytes.NewReader(raw), int64(len(raw)), nil)
	created := res.Created
	if err != nil {
		t.Fatal(err)
	}
	l := lineOf(t, e, "tarte", 1)
	if l.LinkedRecipeID == nil || *l.LinkedRecipeID != created[1].ID || l.LinkedAs != recipe.LinkServings || *l.Quantity != 2 {
		t.Fatalf("line = %+v, want 2 servings of %s", l, created[1].ID)
	}
}

// An archive that holds the tarte without its dough imports, with the line
// readable and plain, even where a recipe of that name exists.
func TestImportOutsideLinkBecomesPlain(t *testing.T) {
	ctx := context.Background()
	e := newEnv(t)
	if _, err := e.recipes.Create(ctx, e.admin.ID, sampleInput("dough")); err != nil {
		t.Fatal(err)
	}
	e.admin.Locale = "de"
	raw := archiveOf(t, entry{"tarte", []string{linkLine("dough"), `{"quantity":1,"name":"Gone","linkedAs":"recipes"}`}})
	if _, err := e.svc.Import(ctx, e.admin, bytes.NewReader(raw), int64(len(raw)), nil); err != nil {
		t.Fatal(err)
	}
	for i, want := range []struct{ name, unit string }{{"Link", "Portionen"}, {"Gone", "×"}} {
		if l := lineOf(t, e, "tarte", i); l.LinkedRecipeID != nil || l.LinkedAs != "" || l.Name != want.name || l.Quantity == nil || recipe.Deref(l.Unit) != want.unit {
			t.Errorf("line = %+v, want a plain %s with its amount in %s", l, want.name, want.unit)
		}
	}
}

func TestImportCircleRefusedAndRolledBack(t *testing.T) {
	for name, c := range map[string]struct {
		entries  []entry
		location string
	}{
		"circle": {[]entry{{"a", []string{linkLine("b")}}, {"b", []string{plainLine, linkLine("c")}}, {"c", []string{linkLine("a")}}},
			"c/recipe.json: body.ingredientGroups[0].ingredients[0].linkedRecipeId"},
		"self": {[]entry{{"a", []string{plainLine, linkLine("a")}}},
			"a/recipe.json: body.ingredientGroups[0].ingredients[1].linkedRecipeId"},
	} {
		t.Run(name, func(t *testing.T) {
			e := newEnv(t)
			raw := archiveOf(t, c.entries...)
			_, err := e.svc.Import(context.Background(), e.admin, bytes.NewReader(raw), int64(len(raw)), nil)
			te, ok := errors.AsType[*transfer.Error](err)
			if !ok || te.Location != c.location || te.Detail == nil || te.Detail.Code != problem.CircularLink {
				t.Fatalf("err = %#v, want circular_link at %s", err, c.location)
			}
			assertNoRecipes(t, e)
		})
	}
}

// photoRecipe is a recipe.json with the given lines and 1.jpg, which its one
// step links.
func photoRecipe(lines ...string) []byte {
	return []byte(`{"format":"` + transfer.Format + `","version":1,"title":"Tarte","description":"","servings":2,"prepMinutes":null,"cookMinutes":null,"sourceUrl":null,"tags":[],` +
		`"steps":[{"text":"Roll it out.","references":[],"times":[],"photos":[{"phrase":"Roll","imageId":"1.jpg"}]}],` +
		`"ingredientGroups":[{"name":null,"ingredients":[` + strings.Join(lines, ",") + `]}],"images":["1.jpg"],"cover":"1.jpg"}`)
}

// Links and photo links are written by the same Update; neither may cost
// the other.
func TestImportWritesLinksBesidePhotoLinks(t *testing.T) {
	ctx := context.Background()
	e := newEnv(t)
	raw := rezip(t, []string{"tarte/recipe.json", "tarte/1.jpg", "dough/recipe.json"}, map[string][]byte{
		"tarte/recipe.json": photoRecipe(linkLine("dough")), "tarte/1.jpg": jpegBytes(t, 120, 80),
		"dough/recipe.json": []byte(`{"format":"` + transfer.Format + `","version":1,"title":"Dough","servings":2,"tags":[],"steps":[],"ingredientGroups":[{"name":null,"ingredients":[{"name":"Flour"}]}],"images":[],"cover":null}`),
	})
	if _, err := e.svc.Import(ctx, e.admin, bytes.NewReader(raw), int64(len(raw)), nil); err != nil {
		t.Fatal(err)
	}
	got, err := e.recipes.BySlug(ctx, "tarte")
	if err != nil {
		t.Fatal(err)
	}
	if len(got.LinkedRecipes) != 1 || len(got.Steps[0].Photos) != 1 || got.Steps[0].Photos[0].ImageID != got.Images[0].ID {
		t.Fatalf("links = %+v, step photos = %+v", got.LinkedRecipes, got.Steps[0].Photos)
	}
}

func TestOldArchiveStillImports(t *testing.T) {
	e := newEnv(t)
	raw := archiveOf(t, entry{"bread", []string{plainLine}})
	if bytes.Contains(raw, []byte("linked")) {
		t.Fatal("the fixture knows links")
	}
	if _, err := e.svc.Import(context.Background(), e.admin, bytes.NewReader(raw), int64(len(raw)), nil); err != nil {
		t.Fatal(err)
	}
	if l := lineOf(t, e, "bread", 0); l.Name != "Flour" || l.LinkedRecipeID != nil || l.LinkedAs != "" {
		t.Fatalf("line = %+v", l)
	}
}

// importError is the first refusal of a 422 answer.
type importError struct {
	Location string
	Code     problem.Code
	Limit    *float64
}

func refusalOf(t *testing.T, body []byte) importError {
	t.Helper()
	var out struct{ Errors []importError }
	if err := json.Unmarshal(body, &out); err != nil || len(out.Errors) == 0 {
		t.Fatalf("no refusal in %s: %v", body, err)
	}
	return out.Errors[0]
}

func TestHandMadeArchiveWithBadLinkIs422(t *testing.T) {
	const line = "a/recipe.json: body.ingredientGroups[0].ingredients"
	limit := float64(recipe.MaxLinks)
	for name, c := range map[string]struct {
		lines []string
		want  importError
	}{
		"no quantity": {[]string{`{"quantity":null,"unit":null,"name":"Link","note":null,"linkedRecipeId":"b","linkedAs":"recipes"}`}, importError{line + "[0].quantity", problem.Required, nil}},
		"no form":     {[]string{`{"quantity":1,"unit":null,"name":"Link","note":null,"linkedRecipeId":"b"}`}, importError{line + "[0].linkedAs", problem.Required, nil}},
		"too many":    {slices.Repeat([]string{linkLine("b")}, recipe.MaxLinks+1), importError{line + "[20].linkedRecipeId", problem.TooMany, &limit}},
		"self link":   {[]string{linkLine("a")}, importError{line + "[0].linkedRecipeId", problem.CircularLink, nil}},
	} {
		t.Run(name, func(t *testing.T) {
			env := newHandler(t)
			cookie := loginCookie(t, env.h, "sam")
			rec := doReq(env.h, "/api/v1/import", archiveOf(t, entry{"a", c.lines}, entry{"b", []string{plainLine}}), "application/zip", cookie)
			if rec.Code != http.StatusUnprocessableEntity {
				t.Fatalf("status %d: %s", rec.Code, rec.Body)
			}
			got := refusalOf(t, rec.Body.Bytes())
			if got.Location != c.want.Location || got.Code != c.want.Code || (got.Limit == nil) != (c.want.Limit == nil) || got.Limit != nil && *got.Limit != *c.want.Limit {
				t.Fatalf("refusal = %+v, want %+v", got, c.want)
			}
		})
	}
}

func getRecipe(t *testing.T, h http.Handler, id string, cookie *http.Cookie) recipe.Recipe {
	t.Helper()
	req := httptest.NewRequest(http.MethodGet, "/api/v1/recipes/"+id, nil)
	req.AddCookie(cookie)
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	var r recipe.Recipe
	if err := json.Unmarshal(rec.Body.Bytes(), &r); err != nil || rec.Code != http.StatusOK {
		t.Fatalf("get %s: %d %s", id, rec.Code, rec.Body)
	}
	return r
}

// The browser sends one recipe per request and says with linked what became
// of the folders an earlier request imported.
func TestBrowserImportLinksAcrossRequests(t *testing.T) {
	env := newHandler(t)
	c := loginCookie(t, env.h, "sam")
	send := func(query string, raw []byte) (int, []byte) {
		rec := doReq(env.h, "/api/v1/import"+query, raw, "application/zip", c)
		return rec.Code, rec.Body.Bytes()
	}
	created := func(body []byte) transfer.CreatedRecipe {
		var out struct{ Created []transfer.CreatedRecipe }
		if err := json.Unmarshal(body, &out); err != nil || len(out.Created) != 1 {
			t.Fatalf("created one recipe expected: %s", body)
		}
		return out.Created[0]
	}
	// A folder name is the archive's own; it may hold the separator.
	code, body := send("", archiveOf(t, entry{"dough: plain, thin", []string{plainLine}}))
	if code != http.StatusCreated {
		t.Fatalf("dough: %d %s", code, body)
	}
	dough := created(body)
	tarte := archiveOf(t, entry{"tarte", []string{linkLine("dough: plain, thin")}})
	code, body = send("?"+url.Values{"linked": {"other:x", "dough: plain, thin:" + dough.ID}}.Encode(), tarte)
	if code != http.StatusCreated {
		t.Fatalf("tarte: %d %s", code, body)
	}
	if got := getRecipe(t, env.h, created(body).ID, c); len(got.LinkedRecipes) != 1 || got.LinkedRecipes[0].ID != dough.ID {
		t.Fatalf("linkedRecipes = %+v, want %s", got.LinkedRecipes, dough.ID)
	}

	// Two were deleted in between: their lines arrive plain and say so, the
	// third keeps its link.
	three := archiveOf(t, entry{"tarte", []string{linkLine("dough: plain, thin"), linkLine("custard"), linkLine("jam")}})
	code, body = send("?"+url.Values{"linked": {"dough: plain, thin:" + dough.ID, "custard:gone", "jam:gone-too"}}.Encode(), three)
	if code != http.StatusCreated {
		t.Fatalf("deleted targets: %d %s", code, body)
	}
	got := created(body)
	want := []transfer.Unlinked{
		{Location: "ingredientGroups[0].ingredients[1]", Name: "Link", Folder: "custard", Reason: transfer.ReasonGone},
		{Location: "ingredientGroups[0].ingredients[2]", Name: "Link", Folder: "jam", Reason: transfer.ReasonGone},
	}
	if !slices.Equal(got.Unlinked, want) {
		t.Errorf("unlinked = %+v, want %+v", got.Unlinked, want)
	}
	if r := getRecipe(t, env.h, got.ID, c); len(r.LinkedRecipes) != 1 || r.LinkedRecipes[0].ID != dough.ID {
		t.Errorf("linkedRecipes = %+v, want %s", r.LinkedRecipes, dough.ID)
	}

	// With every linked recipe deleted, the step still shows its photo.
	code, body = send("?linked=custard:gone", rezip(t, []string{"tarte/recipe.json", "tarte/1.jpg"}, map[string][]byte{
		"tarte/recipe.json": photoRecipe(linkLine("custard")), "tarte/1.jpg": jpegBytes(t, 120, 80),
	}))
	if code != http.StatusCreated {
		t.Fatalf("deleted target beside a photo: %d %s", code, body)
	}
	if r := getRecipe(t, env.h, created(body).ID, c); len(r.Steps[0].Photos) != 1 || r.Steps[0].Photos[0].ImageID != r.Images[0].ID {
		t.Errorf("step photos = %+v, want the photo of %+v", r.Steps[0].Photos, r.Images)
	}
}

// The zip knows better than the caller: a folder it holds is what its recipes
// link, whatever linked says of that name.
func TestImportPrefersTheZipsFolder(t *testing.T) {
	ctx := context.Background()
	e := newEnv(t)
	old, err := e.recipes.Create(ctx, e.admin.ID, sampleInput("dough"))
	if err != nil {
		t.Fatal(err)
	}
	raw := archiveOf(t, entry{"tarte", []string{linkLine("dough")}}, entry{"dough", []string{plainLine}})
	res, err := e.svc.Import(ctx, e.admin, bytes.NewReader(raw), int64(len(raw)), map[string]string{"dough": old.ID})
	created := res.Created
	if err != nil {
		t.Fatal(err)
	}
	if l := lineOf(t, e, "tarte", 0); l.LinkedRecipeID == nil || *l.LinkedRecipeID != created[1].ID {
		t.Fatalf("line = %+v, want the zip's dough %s", l, created[1].ID)
	}
}

// A title already here is no reason to link the old recipe: the archive's own
// is imported beside it and linked, and the old one is not touched.
func TestImportLinksTheArchiveRecipeNotTheExistingTitle(t *testing.T) {
	ctx := context.Background()
	e := newEnv(t)
	old := e.recipe(t, "dough")
	raw := archiveOf(t, entry{"tarte", []string{linkLine("dough")}}, entry{"dough", []string{plainLine}})
	res, err := e.svc.Import(ctx, e.admin, bytes.NewReader(raw), int64(len(raw)), nil)
	created := res.Created
	if err != nil {
		t.Fatal(err)
	}
	if created[1].Title != "dough" || created[1].Slug == old.Slug || created[1].ID == old.ID {
		t.Fatalf("created = %+v, want a second dough beside %s", created[1], old.Slug)
	}
	if l := lineOf(t, e, "tarte", 0); l.LinkedRecipeID == nil || *l.LinkedRecipeID != created[1].ID {
		t.Fatalf("line = %+v, want the new dough %s", l, created[1].ID)
	}
	after, err := e.recipes.ByID(ctx, old.ID)
	if err != nil {
		t.Fatal(err)
	}
	if !after.UpdatedAt.Equal(old.UpdatedAt) || len(after.UsedIn) != 0 || len(after.IngredientGroups[0].Ingredients) != 2 {
		t.Fatalf("the old dough changed: %+v", after)
	}
}

func TestImportReportsALinkNotCarriedOver(t *testing.T) {
	env := newHandler(t)
	c := loginCookie(t, env.h, "sam")
	raw := archiveOf(t, entry{"tarte", []string{plainLine, linkLine("dough"), linkLine("custard"), linkLine("base"), linkLine("cake")}}, entry{"base", []string{plainLine}})
	rec := doReq(env.h, "/api/v1/import", raw, "application/zip", c)
	if rec.Code != http.StatusCreated {
		t.Fatalf("import: %d %s", rec.Code, rec.Body)
	}
	var out struct{ Created []transfer.CreatedRecipe }
	if err := json.Unmarshal(rec.Body.Bytes(), &out); err != nil {
		t.Fatal(err)
	}
	want := []transfer.Unlinked{
		{Location: "ingredientGroups[0].ingredients[1]", Name: "Link", Folder: "dough", Reason: transfer.ReasonMissing},
		{Location: "ingredientGroups[0].ingredients[2]", Name: "Link", Folder: "custard", Reason: transfer.ReasonMissing},
		{Location: "ingredientGroups[0].ingredients[4]", Name: "Link", Folder: "cake", Reason: transfer.ReasonMissing},
	}
	if !slices.Equal(out.Created[0].Unlinked, want) {
		t.Errorf("unlinked = %+v, want %+v", out.Created[0].Unlinked, want)
	}
	if out.Created[1].Unlinked == nil || len(out.Created[1].Unlinked) != 0 {
		t.Errorf("a recipe that lost nothing says %#v, want []", out.Created[1].Unlinked)
	}
}

func TestImportReadsLinked(t *testing.T) {
	env := newHandler(t)
	c := loginCookie(t, env.h, "sam")
	tarte := archiveOf(t, entry{"tarte", []string{linkLine("dough")}})
	for _, bad := range []string{"dough", "dough:", ":0190", ":"} {
		rec := doReq(env.h, "/api/v1/import?linked="+url.QueryEscape(bad), tarte, "application/zip", c)
		if rec.Code != http.StatusUnprocessableEntity {
			t.Errorf("%q: status %d: %s", bad, rec.Code, rec.Body)
		} else if got := refusalOf(t, rec.Body.Bytes()); got.Location != "query.linked" {
			t.Errorf("%q: refusal = %+v", bad, got)
		}
	}
	// A folder is matched as it is written, capitals included.
	for folder, named := range map[string]string{"dough": "Dough", "Dough": "dough"} {
		rec := doReq(env.h, "/api/v1/import?linked="+named+":gone", archiveOf(t, entry{"tarte", []string{linkLine(folder)}}), "application/zip", c)
		if rec.Code != http.StatusCreated || !strings.Contains(rec.Body.String(), `"reason":"missing"`) {
			t.Errorf("%s for %s: %d %s, want it missing", named, folder, rec.Code, rec.Body)
		}
	}
}

// A collection holds a recipe and the one it links: both travel in one
// archive, and a second import of it links its own copies, never the first
// ones, while the collection gains them.
func TestImportLinksInsideACollection(t *testing.T) {
	ctx := context.Background()
	src := newEnv(t)
	dough := src.recipe(t, "Yeast dough")
	tarte := mustCreate(t, src, linking("Tarte", "Dough", dough.ID))
	src.collection(t, "Baking", tarte.ID, dough.ID)
	raw := exportOf(t, src, tarte.ID, dough.ID)

	dst := newEnv(t)
	for round := 1; round <= 2; round++ {
		res := dst.importZip(t, raw)
		if len(res.Created) != 2 || len(res.Collections) != 1 || res.Collections[0].Added != 2 {
			t.Fatalf("round %d: %+v", round, res)
		}
		for _, c := range res.Created {
			if len(c.Unlinked) != 0 {
				t.Errorf("round %d: %s lost %+v", round, c.Title, c.Unlinked)
			}
		}
		got, err := dst.recipes.ByID(ctx, res.Created[0].ID)
		if err != nil {
			t.Fatal(err)
		}
		if len(got.LinkedRecipes) != 1 || got.LinkedRecipes[0].ID != res.Created[1].ID {
			t.Errorf("round %d: links %+v, want %s", round, got.LinkedRecipes, res.Created[1].ID)
		}
		if c := dst.stored(t, "baking"); len(c.Recipes) != 2*round {
			t.Errorf("round %d: the collection holds %d recipes", round, len(c.Recipes))
		}
	}
}
