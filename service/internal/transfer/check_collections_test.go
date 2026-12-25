package transfer

import (
	"archive/zip"
	"encoding/json"
	"errors"
	"maps"
	"slices"
	"strings"
	"testing"

	"github.com/danielgtaylor/huma/v2/humatest"
)

// collectionChecker is checker with the real schema of CollectionInput.
func collectionChecker(t *testing.T) *Service {
	t.Helper()
	_, api := humatest.New(t)
	s := checker()
	s.validateCollection = CollectionValidator(api)
	return s
}

// collectionsJSON is a collections.json with collections k (picture
// collection-k.jpg, recipe a) and m (recipe b), changed by mutate.
func collectionsJSON(t *testing.T, mutate func(m map[string]any, cols []map[string]any)) []byte {
	t.Helper()
	cols := []map[string]any{
		{"slug": "k", "title": "Kuchen", "description": "", "picture": "collection-k.jpg", "recipes": []any{"a"}},
		{"slug": "m", "title": "Mittag", "description": "", "recipes": []any{"b"}},
	}
	m := map[string]any{"format": CollectionsFormat, "version": CollectionsVersion}
	if mutate != nil {
		mutate(m, cols)
	}
	if _, ok := m["collections"]; !ok {
		m["collections"] = cols
	}
	return mustMarshal(t, m)
}

// archive is a whole archive with folders a and b, collections.json and
// collection-k.jpg, with extra entries added or replaced.
func archive(t *testing.T, extra map[string][]byte, drop ...string) (names []string, entries map[string][]byte) {
	t.Helper()
	noPhotos := func(m map[string]any) { m["images"] = []string{}; m["cover"] = nil }
	entries = map[string][]byte{
		"a/recipe.json":    recipeJSON(t, noPhotos),
		"b/recipe.json":    recipeJSON(t, noPhotos),
		"collections.json": collectionsJSON(t, nil),
		"collection-k.jpg": tinyJPEG(t),
	}
	maps.Copy(entries, extra)
	for _, d := range drop {
		delete(entries, d)
	}
	names = slices.Sorted(maps.Keys(entries))
	return names, entries
}

func archiveZip(t *testing.T, extra map[string][]byte, drop ...string) *zip.Reader {
	t.Helper()
	names, entries := archive(t, extra, drop...)
	return buildZip(t, names, entries)
}

func TestCheckAcceptsCollections(t *testing.T) {
	got, err := collectionChecker(t).check(archiveZip(t, nil))
	if err != nil {
		t.Fatal(err)
	}
	if len(got.folders) != 2 || len(got.collections) != 2 || got.created != nil {
		t.Fatalf("got %+v", got)
	}
	k := got.collections[0]
	if k.Slug != "k" || k.picture == nil || k.index != 0 || got.collections[1].picture != nil {
		t.Fatalf("k = %+v", k)
	}
}

func TestCheckAcceptsAClosingRequest(t *testing.T) {
	names := []string{"collections.json", "collection-k.jpg", "created.json"}
	entries := map[string][]byte{
		"collections.json": collectionsJSON(t, nil), "collection-k.jpg": tinyJPEG(t),
		"created.json": []byte(`{"recipes":{"a":"r1"},"selected":["k"]}`),
	}
	got, err := collectionChecker(t).check(buildZip(t, names, entries))
	if err != nil {
		t.Fatal(err)
	}
	if len(got.folders) != 0 || len(got.collections) != 1 || got.created == nil || got.created.Recipes["a"] != "r1" || got.created.Selected[0] != "k" {
		t.Fatalf("got %+v", got)
	}
}

func TestCheckClosingRequestSkipsUnknownFolders(t *testing.T) {
	names := []string{"collections.json", "created.json"}
	entries := map[string][]byte{
		"collections.json": collectionsJSON(t, func(_ map[string]any, cols []map[string]any) { delete(cols[0], "picture") }),
		"created.json":     []byte(`{"recipes":{},"selected":["k","m"]}`),
	}
	if _, err := collectionChecker(t).check(buildZip(t, names, entries)); err != nil {
		t.Fatal(err)
	}
}

// A closing request validates only what it writes: a bad entry nobody
// selected, and a picture only it names, refuse nothing.
func TestCheckClosingRequestIgnoresUnselectedEntries(t *testing.T) {
	check := func(selected string) (checked, error) {
		return collectionChecker(t).check(buildZip(t,
			[]string{"collections.json", "collection-k.jpg", "created.json"},
			map[string][]byte{
				"collections.json": collectionsJSON(t, func(_ map[string]any, cols []map[string]any) {
					cols[0]["title"], cols[0]["recipes"] = " ", 5
				}),
				"collection-k.jpg": tinyJPEG(t),
				"created.json":     []byte(`{"recipes":{"b":"r1"},"selected":["` + selected + `"]}`),
			}))
	}
	got, err := check("m")
	if err != nil {
		t.Fatal(err)
	}
	if len(got.collections) != 1 || got.collections[0].Slug != "m" || got.collections[0].index != 1 {
		t.Fatalf("got %+v", got.collections)
	}
	var te *Error
	if _, err := check("k"); !errors.As(err, &te) || te.Location != "collections.json: collections[0]" {
		t.Fatalf("selected: err = %v, want *Error at the entry", err)
	}
}

func TestCheckStillIgnoresFinderFiles(t *testing.T) {
	if _, err := collectionChecker(t).check(archiveZip(t, map[string][]byte{"__MACOSX/._collections.json": []byte("x"), ".DS_Store": []byte("x")})); err != nil {
		t.Fatal(err)
	}
}

func TestCheckClampsThePictureFocus(t *testing.T) {
	got, err := collectionChecker(t).check(archiveZip(t, map[string][]byte{
		"collections.json": collectionsJSON(t, func(_ map[string]any, cols []map[string]any) {
			cols[0]["pictureFocus"] = map[string]any{"x": 2, "y": -0.5}
		}),
	}))
	if err != nil {
		t.Fatal(err)
	}
	if f := got.collections[0].PictureFocus; f == nil || f.X != 1 || f.Y != 0 {
		t.Fatalf("focus = %+v, want 1/0", f)
	}
}

// JSON keys match in any case, for the decoder as for the schema.
func TestCheckTakesATitleInAnyCase(t *testing.T) {
	got, err := collectionChecker(t).check(archiveZip(t, map[string][]byte{
		"collections.json": collectionsJSON(t, func(_ map[string]any, cols []map[string]any) {
			delete(cols[0], "title")
			cols[0]["Title"] = " Kuchen "
		}),
	}))
	if err != nil {
		t.Fatal(err)
	}
	if got.collections[0].Title != "Kuchen" {
		t.Fatalf("title = %q", got.collections[0].Title)
	}
}

func TestCheckRefusesCollections(t *testing.T) {
	col := func(mutate func(m map[string]any, cols []map[string]any)) map[string][]byte {
		return map[string][]byte{"collections.json": collectionsJSON(t, mutate)}
	}
	first := func(f func(c map[string]any)) map[string][]byte {
		return col(func(_ map[string]any, cols []map[string]any) { f(cols[0]) })
	}
	second := func(f func(c map[string]any)) map[string][]byte {
		return col(func(_ map[string]any, cols []map[string]any) { f(cols[1]) })
	}
	many := make([]map[string]any, 101)
	for i := range many {
		many[i] = map[string]any{"slug": "s" + strings.Repeat("x", i), "title": "T", "description": "", "recipes": []any{}}
	}
	longRecipes := make([]any, 501)
	for i := range longRecipes {
		longRecipes[i] = "a"
	}
	cases := []struct {
		name     string
		extra    map[string][]byte
		drop     []string
		location string
		msg      string
		code     string
	}{
		{"not json", map[string][]byte{"collections.json": []byte("{")}, nil, "collections.json", "not valid JSON", ""},
		{"format", col(func(m map[string]any, _ []map[string]any) { m["format"] = "x" }), nil, "collections.json", `unknown format "x"`, ""},
		{"no version", col(func(m map[string]any, _ []map[string]any) { delete(m, "version") }), nil, "collections.json", "unsupported version", ""},
		{"version 0", col(func(m map[string]any, _ []map[string]any) { m["version"] = 0 }), nil, "collections.json", "unsupported version", ""},
		{"newer", col(func(m map[string]any, _ []map[string]any) { m["version"] = 2 }), nil, "collections.json", "newer version 2 than this Rezepte reads (1); update Rezepte", ""},
		{"too large", col(func(m map[string]any, _ []map[string]any) { m["pad"] = strings.Repeat("x", maxCollectionsBytes) }), nil, "collections.json", "larger than", ""},
		{"101", col(func(m map[string]any, _ []map[string]any) { m["collections"] = many }), nil, "collections.json", "more than 100", ""},
		{"slug new", second(func(c map[string]any) { c["slug"] = "new" }), nil, "collections.json: collections[1]", "slug", ""},
		{"slug upper", second(func(c map[string]any) { c["slug"] = "A" }), nil, "collections.json: collections[1]", "slug", ""},
		{"slug long", second(func(c map[string]any) { c["slug"] = strings.Repeat("a", 91) }), nil, "collections.json: collections[1]", "slug", ""},
		{"slug path", second(func(c map[string]any) { c["slug"] = "a/b" }), nil, "collections.json: collections[1]", "slug", ""},
		{"slug missing", second(func(c map[string]any) { delete(c, "slug") }), nil, "collections.json: collections[1]", "slug", ""},
		{"slug repeated", second(func(c map[string]any) { c["slug"] = "k" }), nil, "collections.json: collections[1]", "slug", ""},
		{"empty title", second(func(c map[string]any) { c["title"] = " " }), nil, "collections.json: collections[1]: body.title", "", "too_short"},
		{"empty Title", second(func(c map[string]any) { delete(c, "title"); c["Title"] = " " }), nil, "collections.json: collections[1]: body.title", "", "too_short"},
		{"Title empties title", second(func(c map[string]any) { c["Title"], c["title"] = "Mittag", "" }), nil, "collections.json: collections[1]: body.title", "", "too_short"},
		{"no title", second(func(c map[string]any) { delete(c, "title") }), nil, "collections.json: collections[1]: body", "title", ""},
		{"long title", second(func(c map[string]any) { c["title"] = strings.Repeat("a", 201) }), nil, "collections.json: collections[1]: body.title", "", "too_long"},
		{"long description", second(func(c map[string]any) { c["description"] = strings.Repeat("a", 2001) }), nil, "collections.json: collections[1]: body.description", "", "too_long"},
		{"unknown key", second(func(c map[string]any) { c["owner"] = "x" }), nil, "collections.json: collections[1]: body.owner", "unexpected property", ""},
		{"501 recipes", second(func(c map[string]any) { c["recipes"] = longRecipes }), nil, "collections.json: collections[1]", "at most 500", ""},
		{"recipes not strings", second(func(c map[string]any) { c["recipes"] = []any{1} }), nil, "collections.json: collections[1]", "", ""},
		{"recipes a number", second(func(c map[string]any) { c["recipes"] = 5 }), nil, "collections.json: collections[1]", "recipes", ""},
		{"editPolicy", second(func(c map[string]any) { c["editPolicy"] = "open" }), nil, "collections.json: collections[1]: body.editPolicy", "unexpected property", ""},
		{"recipeIds", second(func(c map[string]any) { c["recipeIds"] = []any{} }), nil, "collections.json: collections[1]: body.recipeIds", "unexpected property", ""},
		{"focus without y", second(func(c map[string]any) { c["pictureFocus"] = map[string]any{"x": 0.5} }), nil, "collections.json: collections[1]", "pictureFocus", ""},
		{"picture other name", first(func(c map[string]any) { c["picture"] = "other.jpg" }), nil, "collections.json: collections[0]", "collection-k.jpg", ""},
		{"picture missing", nil, []string{"collection-k.jpg"}, "collection-k.jpg", "missing", ""},
		{"picture too large", map[string][]byte{"collection-k.jpg": make([]byte, maxPhotoBytes+1)}, nil, "collection-k.jpg", "larger than", ""},
		{"unknown folder", first(func(c map[string]any) { c["recipes"] = []any{"a", "nope"} }), nil, "collections.json: collections[0]", `"nope"`, ""},
		{"stray file", map[string][]byte{"notes.txt": []byte("x")}, nil, "notes.txt", "unexpected entry", ""},
		{"stray picture", map[string][]byte{"collection-z.jpg": tinyJPEG(t)}, nil, "collection-z.jpg", "unexpected entry", ""},
		{"created with folders", map[string][]byte{"created.json": []byte(`{"recipes":{},"selected":[]}`)}, nil, "created.json", "no recipe folder", ""},
		{"created without collections", map[string][]byte{"created.json": []byte(`{"recipes":{},"selected":[]}`)}, []string{"a/recipe.json", "b/recipe.json", "collections.json", "collection-k.jpg"}, "created.json", "collections.json", ""},
		{"only collections", nil, []string{"a/recipe.json", "b/recipe.json"}, "", "no recipes in this file", ""},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			_, err := collectionChecker(t).check(archiveZip(t, c.extra, c.drop...))
			var te *Error
			if !errors.As(err, &te) {
				t.Fatalf("err = %v, want *Error", err)
			}
			if te.Location != c.location || !strings.Contains(te.Msg, c.msg) {
				t.Fatalf("got %q %q, want %q containing %q", te.Location, te.Msg, c.location, c.msg)
			}
			for _, internal := range []string{"json:", "Go struct", "ArchiveCollection"} {
				if strings.Contains(te.Msg, internal) {
					t.Fatalf("message shows %q: %s", internal, te.Msg)
				}
			}
			if c.code != "" && (te.Detail == nil || string(te.Detail.Code) != c.code || te.Detail.Limit == nil) {
				t.Fatalf("detail = %+v, want %s with a limit", te.Detail, c.code)
			}
		})
	}
}

func TestCheckRefusesABrokenClosingFile(t *testing.T) {
	names := []string{"collections.json", "created.json"}
	entries := map[string][]byte{"collections.json": collectionsJSON(t, nil), "created.json": []byte("{")}
	_, err := collectionChecker(t).check(buildZip(t, names, entries))
	var te *Error
	if !errors.As(err, &te) || te.Location != "created.json" || te.Msg != "not valid JSON" {
		t.Fatalf("err = %v", err)
	}
}

func mustMarshal(t *testing.T, v any) []byte {
	t.Helper()
	b, err := json.Marshal(v)
	if err != nil {
		t.Fatal(err)
	}
	return b
}

func TestCheckRefusesDuplicateEntries(t *testing.T) {
	for _, name := range []string{"collections.json", "created.json", "a/recipe.json"} {
		names, entries := archive(t, nil)
		if name == "created.json" {
			names, entries = []string{"collections.json"}, map[string][]byte{"collections.json": collectionsJSON(t, nil), "collection-k.jpg": tinyJPEG(t)}
			names = append(names, "collection-k.jpg")
			entries[name] = []byte(`{"recipes":{},"selected":[]}`)
		}
		names = append(names, name, name)
		_, err := collectionChecker(t).check(buildZip(t, names, entries))
		var te *Error
		if !errors.As(err, &te) || te.Location != name || !strings.Contains(te.Msg, "twice") {
			t.Errorf("%s twice: err = %v", name, err)
		}
	}
}
