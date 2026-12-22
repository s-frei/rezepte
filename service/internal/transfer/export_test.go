package transfer_test

import (
	"archive/zip"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"slices"
	"testing"

	"github.com/s-frei/rezepte/service/internal/collection"
	"github.com/s-frei/rezepte/service/internal/recipe"
	"github.com/s-frei/rezepte/service/internal/transfer"
)

func TestExportWritesOneFolderPerRecipe(t *testing.T) {
	ctx := context.Background()
	e := newEnv(t)
	r, err := e.recipes.Create(ctx, e.admin.ID, sampleInput("Apfelstrudel"))
	if err != nil {
		t.Fatal(err)
	}
	if _, err := e.images.Upload(ctx, r.ID, e.admin, bytes.NewReader(jpegBytes(t, 120, 80))); err != nil {
		t.Fatal(err)
	}
	second, err := e.images.Upload(ctx, r.ID, e.admin, bytes.NewReader(jpegBytes(t, 80, 120)))
	if err != nil {
		t.Fatal(err)
	}
	if err := e.images.SetCover(ctx, r.ID, second.ID, e.admin); err != nil {
		t.Fatal(err)
	}
	if _, err := e.images.SetFocus(ctx, r.ID, second.ID, e.admin, recipe.ImageFocus{X: 0.5, Y: 0.66}); err != nil {
		t.Fatal(err)
	}

	f, err := e.svc.Export(ctx, []string{r.ID}, nil, "")
	if err != nil {
		t.Fatal(err)
	}
	defer os.Remove(f.Name())
	defer f.Close()
	info, err := f.Stat()
	if err != nil {
		t.Fatal(err)
	}
	zr, err := zip.NewReader(f, info.Size())
	if err != nil {
		t.Fatal(err)
	}
	var names []string
	methods := map[string]uint16{}
	for _, zf := range zr.File {
		names = append(names, zf.Name)
		methods[zf.Name] = zf.Method
		// Dated by the recipe's last change, not the format's 1980 default.
		if zf.Modified.Year() < 2020 {
			t.Fatalf("%s dated %v", zf.Name, zf.Modified)
		}
	}
	want := []string{"apfelstrudel/recipe.json", "apfelstrudel/1.jpg", "apfelstrudel/2.jpg"}
	if !slices.Equal(names, want) {
		t.Fatalf("entries = %v, want %v", names, want)
	}
	if methods["apfelstrudel/1.jpg"] != zip.Store || methods["apfelstrudel/recipe.json"] != zip.Deflate {
		t.Fatalf("methods = %v", methods)
	}
	rc, err := zr.File[0].Open()
	if err != nil {
		t.Fatal(err)
	}
	raw, err := io.ReadAll(rc)
	rc.Close()
	if err != nil {
		t.Fatal(err)
	}
	var got transfer.File
	if err := json.Unmarshal(raw, &got); err != nil {
		t.Fatal(err)
	}
	if got.Format != transfer.Format || got.Version != transfer.Version || got.Title != "Apfelstrudel" {
		t.Fatalf("header = %+v", got)
	}
	if !slices.Equal(got.Images, []string{"1.jpg", "2.jpg"}) || got.Cover == nil || *got.Cover != "1.jpg" {
		t.Fatalf("images = %v cover = %v", got.Images, got.Cover)
	}
	if want := []recipe.ImageFocus{{X: 0.5, Y: 0.66}, {X: 0.5, Y: 0.5}}; !slices.Equal(got.ImageFocus, want) {
		t.Fatalf("imageFocus = %v, want %v", got.ImageFocus, want)
	}
	if bytes.Contains(raw, []byte("editPolicy")) || bytes.Contains(raw, []byte(r.ID)) {
		t.Fatalf("recipe.json leaks instance data: %s", raw)
	}
}

func TestExportRefusesUnknownIDWithoutLeavingAFile(t *testing.T) {
	e := newEnv(t)
	_, err := e.svc.Export(context.Background(), []string{"0190aaaa-0000-7000-8000-000000000000"}, nil, "")
	if !errors.Is(err, recipe.ErrNotFound) {
		t.Fatalf("err = %v, want ErrNotFound", err)
	}
	entries, err := os.ReadDir(e.dataDir)
	if err != nil {
		t.Fatal(err)
	}
	for _, en := range entries {
		if !en.IsDir() {
			t.Fatalf("temp file left behind: %s", en.Name())
		}
	}
}

// entries reads every entry of an export, in zip order.
func entries(t *testing.T, raw []byte) ([]string, map[string][]byte) {
	t.Helper()
	zr, err := zip.NewReader(bytes.NewReader(raw), int64(len(raw)))
	if err != nil {
		t.Fatal(err)
	}
	var names []string
	data := map[string][]byte{}
	for _, zf := range zr.File {
		rc, err := zf.Open()
		if err != nil {
			t.Fatal(err)
		}
		b, err := io.ReadAll(rc)
		_ = rc.Close()
		if err != nil {
			t.Fatal(err)
		}
		names = append(names, zf.Name)
		data[zf.Name] = b
	}
	return names, data
}

func exportWith(t *testing.T, e *env, ids []string, collectionIDs *[]string) []byte {
	t.Helper()
	f, err := e.svc.Export(context.Background(), ids, collectionIDs, "")
	if err != nil {
		t.Fatal(err)
	}
	defer os.Remove(f.Name())
	defer f.Close()
	raw, err := io.ReadAll(f)
	if err != nil {
		t.Fatal(err)
	}
	return raw
}

func (e *env) recipe(t *testing.T, title string) recipe.Recipe {
	t.Helper()
	r, err := e.recipes.Create(context.Background(), e.admin.ID, sampleInput(title))
	if err != nil {
		t.Fatal(err)
	}
	return r
}

func (e *env) collection(t *testing.T, title string, ids ...string) collection.Collection {
	t.Helper()
	if ids == nil {
		ids = []string{}
	}
	c, err := e.colls.Create(context.Background(), e.admin, collection.CollectionInput{Title: title, RecipeIDs: ids})
	if err != nil {
		t.Fatal(err)
	}
	return c
}

func collectionsFile(t *testing.T, data map[string][]byte) transfer.CollectionsFile {
	t.Helper()
	raw, ok := data["collections.json"]
	if !ok {
		t.Fatal("no collections.json")
	}
	var f transfer.CollectionsFile
	if err := json.Unmarshal(raw, &f); err != nil {
		t.Fatal(err)
	}
	return f
}

func TestExportCarriesTheCollections(t *testing.T) {
	ctx := context.Background()
	e := newEnv(t)
	a, b, c, x := e.recipe(t, "Apfel"), e.recipe(t, "Birne"), e.recipe(t, "Chili"), e.recipe(t, "Xeres")
	k := e.collection(t, "Kuchen", c.ID, x.ID, a.ID)
	if _, err := e.colls.SetPicture(ctx, k.ID, e.admin, bytes.NewReader(jpegBytes(t, 120, 80))); err != nil {
		t.Fatal(err)
	}
	k, err := e.colls.SetPictureFocus(ctx, k.ID, e.admin, recipe.ImageFocus{X: 0.2, Y: 0.8})
	if err != nil {
		t.Fatal(err)
	}
	e.collection(t, "Leer", x.ID)

	names, data := entries(t, exportWith(t, e, []string{a.ID, b.ID, c.ID}, nil))
	pic := "collection-" + k.Slug + ".jpg"
	if !slices.Contains(names, "collections.json") || !slices.Contains(names, pic) {
		t.Fatalf("entries = %v", names)
	}
	f := collectionsFile(t, data)
	if f.Format != transfer.CollectionsFormat || f.Version != transfer.CollectionsVersion || len(f.Collections) != 1 {
		t.Fatalf("file = %+v", f)
	}
	got := f.Collections[0]
	if got.Slug != k.Slug || got.Title != "Kuchen" || got.Picture != pic || !slices.Equal(got.Recipes, []string{c.Slug, a.Slug}) {
		t.Fatalf("collection = %+v", got)
	}
	if got.PictureFocus == nil || *got.PictureFocus != (recipe.ImageFocus{X: 0.2, Y: 0.8}) {
		t.Fatalf("focus = %v", got.PictureFocus)
	}
	stored, err := e.colls.OpenPicture(k.ID, k.Picture.V.ID, "original")
	if err != nil {
		t.Fatal(err)
	}
	want, _ := io.ReadAll(stored)
	_ = stored.Close()
	if !bytes.Equal(data[pic], want) {
		t.Fatal("picture bytes differ from the stored original")
	}
	for _, leak := range []string{k.ID, e.admin.ID, "editPolicy", "createdBy", `"id"`} {
		if bytes.Contains(data["collections.json"], []byte(leak)) {
			t.Fatalf("collections.json leaks %q: %s", leak, data["collections.json"])
		}
	}
}

func TestExportOmitsACenteredFocusAndAMissingPicture(t *testing.T) {
	e := newEnv(t)
	a := e.recipe(t, "Apfel")
	e.collection(t, "Kuchen", a.ID)
	_, data := entries(t, exportWith(t, e, []string{a.ID}, nil))
	for _, key := range []string{`"picture"`, `"pictureFocus"`} {
		if bytes.Contains(data["collections.json"], []byte(key)) {
			t.Fatalf("%s written: %s", key, data["collections.json"])
		}
	}
}

func TestExportLeavesOutAPictureGoneFromTheDisk(t *testing.T) {
	e, k, all := source(t)
	if err := os.RemoveAll(filepath.Join(e.dataDir, "images", collection.DirName, k.ID)); err != nil {
		t.Fatal(err)
	}
	names, data := entries(t, exportWith(t, e, all, nil))
	got := collectionsFile(t, data).Collections
	if len(got) != 1 || got[0].Slug != k.Slug || got[0].Picture != "" || got[0].PictureFocus != nil {
		t.Fatalf("collections = %+v", got)
	}
	if slices.Contains(names, "collection-"+k.Slug+".jpg") {
		t.Fatalf("entries = %v", names)
	}
}

func TestExportWithoutCollectionsIsUnchanged(t *testing.T) {
	e := newEnv(t)
	a := e.recipe(t, "Apfel")
	e.collection(t, "Leer")
	plain := exportWith(t, e, []string{a.ID}, &[]string{})
	names, _ := entries(t, plain)
	if !slices.Equal(names, []string{a.Slug + "/recipe.json"}) {
		t.Fatalf("entries = %v", names)
	}
	if !bytes.Equal(exportWith(t, e, []string{a.ID}, nil), plain) {
		t.Fatal("an export no collection touches differs from one without collections")
	}
}

func TestExportSelectedCollections(t *testing.T) {
	e := newEnv(t)
	a, b := e.recipe(t, "Apfel"), e.recipe(t, "Birne")
	e.collection(t, "K", a.ID)
	m := e.collection(t, "M", b.ID)
	_, data := entries(t, exportWith(t, e, []string{a.ID, b.ID}, &[]string{m.ID}))
	if f := collectionsFile(t, data); len(f.Collections) != 1 || f.Collections[0].Slug != m.Slug {
		t.Fatalf("file = %+v", f)
	}
	if names, _ := entries(t, exportWith(t, e, []string{a.ID, b.ID}, &[]string{})); slices.Contains(names, "collections.json") {
		t.Fatalf("empty selection wrote collections: %v", names)
	}
}

func TestExportSelectedButEmpty(t *testing.T) {
	e := newEnv(t)
	a, x := e.recipe(t, "Apfel"), e.recipe(t, "Xeres")
	l := e.collection(t, "L", x.ID)
	if names, _ := entries(t, exportWith(t, e, []string{a.ID}, &[]string{l.ID})); slices.Contains(names, "collections.json") {
		t.Fatalf("entries = %v", names)
	}
}

func TestExportUnknownCollection(t *testing.T) {
	e := newEnv(t)
	a := e.recipe(t, "Apfel")
	if _, err := e.svc.Export(context.Background(), []string{a.ID}, &[]string{"missing"}, ""); !errors.Is(err, collection.ErrNotFound) {
		t.Fatalf("err = %v, want collection.ErrNotFound", err)
	}
}

func TestExportRefusesMoreThanAHundred(t *testing.T) {
	e := newEnv(t)
	a := e.recipe(t, "Apfel")
	for i := range 101 {
		e.collection(t, fmt.Sprint("K", i), a.ID)
	}
	if _, err := e.svc.Export(context.Background(), []string{a.ID}, nil, ""); !errors.Is(err, transfer.ErrTooManyCollections) {
		t.Fatalf("err = %v, want ErrTooManyCollections", err)
	}
}
