package transfer_test

import (
	"archive/zip"
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"github.com/s-frei/rezepte/service/internal/collection"
	"github.com/s-frei/rezepte/service/internal/recipe"
	"github.com/s-frei/rezepte/service/internal/transfer"
	"github.com/s-frei/rezepte/service/internal/user"
)

// rezip writes entries in the order of names.
func rezip(t *testing.T, names []string, data map[string][]byte) []byte {
	t.Helper()
	var buf bytes.Buffer
	zw := zip.NewWriter(&buf)
	for _, n := range names {
		w, err := zw.Create(n)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := w.Write(data[n]); err != nil {
			t.Fatal(err)
		}
	}
	if err := zw.Close(); err != nil {
		t.Fatal(err)
	}
	return buf.Bytes()
}

func (e *env) importZip(t *testing.T, raw []byte) transfer.Result {
	t.Helper()
	res, err := e.svc.Import(context.Background(), e.admin, bytes.NewReader(raw), int64(len(raw)), nil)
	if err != nil {
		t.Fatal(err)
	}
	return res
}

// stored reads the collection by slug, as the importing admin sees it.
func (e *env) stored(t *testing.T, slug string) collection.Collection {
	t.Helper()
	c, err := e.colls.BySlug(context.Background(), e.admin, slug)
	if err != nil {
		t.Fatalf("%s: %v", slug, err)
	}
	return c
}

func ids(c collection.Collection) []string {
	out := make([]string, len(c.Recipes))
	for i, r := range c.Recipes {
		out[i] = r.ID
	}
	return out
}

// createdIDs maps the slugs an import gave to the new recipe ids, by title.
func createdIDs(res transfer.Result) map[string]string {
	out := map[string]string{}
	for _, c := range res.Created {
		out[c.Title] = c.ID
	}
	return out
}

// source is an instance holding Apfel, Birne and Chili and the collection
// Kuchen [Chili, Apfel] with a picture focused at 0.2/0.8.
func source(t *testing.T) (*env, collection.Collection, []string) {
	t.Helper()
	ctx := context.Background()
	e := newEnv(t)
	a, b, c := e.recipe(t, "Apfel"), e.recipe(t, "Birne"), e.recipe(t, "Chili")
	k := e.collection(t, "Kuchen", c.ID, a.ID)
	if _, err := e.colls.SetPicture(ctx, k.ID, e.admin, bytes.NewReader(jpegBytes(t, 120, 80))); err != nil {
		t.Fatal(err)
	}
	k, err := e.colls.SetPictureFocus(ctx, k.ID, e.admin, recipe.ImageFocus{X: 0.2, Y: 0.8})
	if err != nil {
		t.Fatal(err)
	}
	return e, k, []string{a.ID, b.ID, c.ID}
}

func TestImportCreatesTheCollection(t *testing.T) {
	src, k, all := source(t)
	dst := newEnv(t)
	res := dst.importZip(t, exportWith(t, src, all, nil))
	if len(res.Created) != 3 || len(res.Collections) != 1 {
		t.Fatalf("res = %+v", res)
	}
	got := res.Collections[0]
	if got.Slug != k.Slug || got.Title != "Kuchen" || got.Outcome != "created" || got.Collection == nil || got.Error != nil {
		t.Fatalf("collection = %+v", got)
	}
	stored := dst.stored(t, k.Slug)
	byTitle := createdIDs(res)
	if got.Collection.ID != stored.ID || !slices.Equal(ids(stored), []string{byTitle["Chili"], byTitle["Apfel"]}) {
		t.Fatalf("stored = %v, created = %v", ids(stored), byTitle)
	}
	if stored.Picture.V == nil || stored.Picture.V.Focus != (recipe.ImageFocus{X: 0.2, Y: 0.8}) || stored.CreatedBy.ID != dst.admin.ID || stored.EditPolicy != recipe.PolicyDefault {
		t.Fatalf("stored = %+v", stored)
	}
}

// readHook is a zip that calls before ahead of every read.
type readHook struct {
	io.ReaderAt
	before func()
}

func (r readHook) ReadAt(p []byte, off int64) (int, error) {
	r.before()
	return r.ReaderAt.ReadAt(p, off)
}

// The picture is read after the last recipe is in, so the client hangs up
// between the recipes and the collections.
func TestImportFinishesTheCollectionsWithoutTheClient(t *testing.T) {
	src, k, all := source(t)
	raw := exportWith(t, src, all, nil)
	dst := newEnv(t)
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	zipped := readHook{bytes.NewReader(raw), func() {
		page, err := dst.recipes.List(context.Background(), recipe.ListParams{Page: 1, Limit: 1})
		if err != nil {
			t.Error(err)
		}
		if page.Total == len(all) {
			cancel()
		}
	}}
	res, err := dst.svc.Import(ctx, dst.admin, zipped, int64(len(raw)), nil)
	if err != nil {
		t.Fatal(err)
	}
	if ctx.Err() == nil {
		t.Fatal("the client never hung up")
	}
	if len(res.Collections) != 1 || res.Collections[0].Outcome != "created" {
		t.Fatalf("collections = %+v", res.Collections)
	}
	if got := dst.stored(t, k.Slug); got.RecipeCount != 2 || got.Picture.V == nil {
		t.Fatalf("stored = %+v", got)
	}
}

func TestImportExtendsAnExistingCollection(t *testing.T) {
	ctx := context.Background()
	src, k, all := source(t)
	dst := newEnv(t)
	x := dst.recipe(t, "Xeres")
	mine := dst.collection(t, "Kuchen", x.ID)
	if _, err := dst.colls.Update(ctx, mine.ID, dst.admin, collection.CollectionInput{Title: "Mine", RecipeIDs: []string{x.ID}}); err != nil {
		t.Fatal(err)
	}
	res := dst.importZip(t, exportWith(t, src, all, nil))
	if len(res.Collections) != 1 || res.Collections[0].Outcome != "extended" || res.Collections[0].Added != 2 || res.Collections[0].Collection.ID != mine.ID {
		t.Fatalf("res = %+v", res.Collections)
	}
	stored := dst.stored(t, k.Slug)
	byTitle := createdIDs(res)
	if stored.Title != "Mine" || stored.Picture.V != nil || !slices.Equal(ids(stored), []string{x.ID, byTitle["Chili"], byTitle["Apfel"]}) {
		t.Fatalf("stored = %+v", stored)
	}
}

func TestImportWithoutCreatedSelectsAll(t *testing.T) {
	src, _, all := source(t)
	src.collection(t, "Mittag", all[1])
	res := newEnv(t).importZip(t, exportWith(t, src, all, nil))
	if len(res.Collections) != 2 || res.Collections[0].Outcome != "created" || res.Collections[1].Outcome != "created" {
		t.Fatalf("collections = %+v", res.Collections)
	}
}

func TestImportKeepsTheCollectionsOrder(t *testing.T) {
	src, cake, all := source(t)
	noon := src.collection(t, "Mittag", all[1])
	evening := src.collection(t, "Abend", all[2])
	named := []string{noon.ID, cake.ID, evening.ID}
	dst := newEnv(t)
	res := dst.importZip(t, exportWith(t, src, all, &named))
	slugs := func(e *env) []string {
		page, err := e.colls.List(context.Background(), e.admin, collection.ListParams{})
		if err != nil {
			t.Fatal(err)
		}
		out := make([]string, len(page.Items))
		for i, c := range page.Items {
			out[i] = c.Slug
		}
		return out
	}
	want := []string{"abend", "mittag", "kuchen"}
	if s, d := slugs(src), slugs(dst); !slices.Equal(s, want) || !slices.Equal(d, want) {
		t.Fatalf("source %v, imported %v, want %v", s, d, want)
	}
	if res.Collections[0].Slug != "abend" || res.Collections[2].Slug != "kuchen" {
		t.Fatalf("answered %+v, want the file's order", res.Collections)
	}
}

func TestImportOneCollectionFails(t *testing.T) {
	src, k, all := source(t)
	m := src.collection(t, "Mittag", all[1])
	names, data := entries(t, exportWith(t, src, all, nil))
	pic := "collection-" + k.Slug + ".jpg"
	data[pic] = []byte("not a picture at all")
	// Newest created first: Mittag is collections[0], Kuchen collections[1].
	dst := newEnv(t)
	res := dst.importZip(t, rezip(t, names, data))
	if len(res.Created) != 3 || len(res.Collections) != 2 {
		t.Fatalf("res = %+v", res)
	}
	failed, ok := res.Collections[1], res.Collections[0]
	if ok.Slug != m.Slug || ok.Outcome != "created" {
		t.Fatalf("ok = %+v", ok)
	}
	if failed.Slug != k.Slug || failed.Outcome != "failed" || failed.Collection != nil || failed.Error == nil ||
		failed.Error.Location != "collections.json: collections[1]" || failed.Error.Code != "unreadable_file" {
		t.Fatalf("failed = %+v %+v", failed, failed.Error)
	}
	if _, err := dst.colls.BySlug(context.Background(), dst.admin, k.Slug); err == nil {
		t.Fatal("the failed collection was stored")
	}
}

// A picture the disk cannot take is the server's fault, not the file's: the
// answer does not blame the picture, and the log says what happened.
func TestImportStorageFailureIsNotThePictures(t *testing.T) {
	src, _, all := source(t)
	raw := exportWith(t, src, all, nil)
	dst := newEnv(t)
	images := filepath.Join(dst.dataDir, "images")
	if err := os.MkdirAll(images, 0o700); err != nil {
		t.Fatal(err)
	}
	// A file where the directory of all collection pictures belongs.
	if err := os.WriteFile(filepath.Join(images, collection.DirName), nil, 0o600); err != nil {
		t.Fatal(err)
	}
	prev := slog.Default()
	var logged bytes.Buffer
	slog.SetDefault(slog.New(slog.NewTextHandler(&logged, nil)))
	t.Cleanup(func() { slog.SetDefault(prev) })

	res := dst.importZip(t, raw)
	if len(res.Created) != 3 || len(res.Collections) != 1 {
		t.Fatalf("res = %+v", res)
	}
	got := res.Collections[0]
	if got.Outcome != "failed" || got.Error == nil || got.Error.Code != "invalid" {
		t.Fatalf("collection = %+v %+v", got, got.Error)
	}
	if !strings.Contains(logged.String(), "transfer: import collection failed") {
		t.Fatalf("log = %q", logged.String())
	}
}

func TestImportFailsAFullCollection(t *testing.T) {
	ctx := context.Background()
	src, k, all := source(t)
	dst := newEnv(t)
	held := make([]string, collection.MaxRecipes-1)
	for i := range held {
		r, err := dst.recipes.Create(ctx, dst.admin.ID, sampleInput(fmt.Sprint("R", i)))
		if err != nil {
			t.Fatal(err)
		}
		held[i] = r.ID
	}
	full := dst.collection(t, "Kuchen", held...)
	res := dst.importZip(t, exportWith(t, src, all, nil))
	got := res.Collections[0]
	if got.Outcome != "failed" || got.Error == nil || got.Error.Code != "too_many" || len(res.Created) != 3 {
		t.Fatalf("res = %+v", res)
	}
	if n := dst.stored(t, full.Slug).RecipeCount; n != collection.MaxRecipes-1 || k.Slug != full.Slug {
		t.Fatalf("count = %d", n)
	}
}

// closing is a closing request: collections.json with Kuchen [a, b, c] and
// Mittag [a], no pictures, and created.json.
func closing(t *testing.T, recipes map[string]string, selected ...string) []byte {
	t.Helper()
	file := transfer.CollectionsFile{Format: transfer.CollectionsFormat, Version: transfer.CollectionsVersion, Collections: []transfer.ArchiveCollection{
		{Slug: "kuchen", Title: "Kuchen", Recipes: []string{"a", "b", "c"}},
		{Slug: "mittag", Title: "Mittag", Recipes: []string{"a"}},
	}}
	col, err := json.Marshal(file)
	if err != nil {
		t.Fatal(err)
	}
	created, err := json.Marshal(map[string]any{"recipes": recipes, "selected": selected})
	if err != nil {
		t.Fatal(err)
	}
	return rezip(t, []string{"collections.json", "created.json"}, map[string][]byte{"collections.json": col, "created.json": created})
}

func TestClosingRequest(t *testing.T) {
	e := newEnv(t)
	a, b, c := e.recipe(t, "Apfel"), e.recipe(t, "Birne"), e.recipe(t, "Chili")
	res := e.importZip(t, closing(t, map[string]string{"a": a.ID, "c": c.ID}, "kuchen"))
	if len(res.Created) != 0 || len(res.Collections) != 1 || res.Collections[0].Outcome != "created" {
		t.Fatalf("res = %+v", res)
	}
	if got := ids(e.stored(t, "kuchen")); !slices.Equal(got, []string{a.ID, c.ID}) {
		t.Fatalf("kuchen = %v", got)
	}
	if _, err := e.colls.BySlug(context.Background(), e.admin, "mittag"); err == nil {
		t.Fatal("an unselected collection was written")
	}
	res = e.importZip(t, closing(t, map[string]string{"a": a.ID, "b": b.ID, "c": c.ID}, "kuchen"))
	if res.Collections[0].Outcome != "extended" || res.Collections[0].Added != 1 {
		t.Fatalf("second = %+v", res.Collections)
	}
	if got := ids(e.stored(t, "kuchen")); !slices.Equal(got, []string{a.ID, c.ID, b.ID}) {
		t.Fatalf("kuchen = %v, want the late one last", got)
	}
}

func TestClosingRequestSkips(t *testing.T) {
	e := newEnv(t)
	a := e.recipe(t, "Apfel")
	res := e.importZip(t, closing(t, map[string]string{"a": a.ID, "b": "gone"}, "kuchen", "other"))
	if len(res.Collections) != 1 || !slices.Equal(ids(e.stored(t, "kuchen")), []string{a.ID}) {
		t.Fatalf("res = %+v", res.Collections)
	}
	res = e.importZip(t, closing(t, map[string]string{"b": "gone"}, "mittag"))
	if len(res.Collections) != 0 {
		t.Fatalf("a collection none of whose folders resolves answered: %+v", res.Collections)
	}
	if _, err := e.colls.BySlug(context.Background(), user.User{}, "mittag"); err == nil {
		t.Fatal("mittag created empty")
	}
}
