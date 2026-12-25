package collection_test

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"runtime"
	"slices"
	"strings"
	"sync"
	"testing"

	"github.com/s-frei/rezepte/service/internal/collection"
	"github.com/s-frei/rezepte/service/internal/db/sqlc"
	"github.com/s-frei/rezepte/service/internal/recipe"
)

func TestValidSlug(t *testing.T) {
	for _, s := range []string{"a", "omas-plaetzchen", strings.Repeat("a", 80) + "-12", strings.Repeat("a", 90)} {
		if !collection.ValidSlug(s) {
			t.Errorf("%q refused", s)
		}
	}
	for _, s := range []string{"", "new", "A", "a--b", "-a", "a-", "a/b", "a.b", "..", "ä", strings.Repeat("a", 91)} {
		if collection.ValidSlug(s) {
			t.Errorf("%q accepted", s)
		}
	}
}

func TestImportCreatesUnderTheGivenSlug(t *testing.T) {
	e := setup(t)
	focus := recipe.ImageFocus{X: 0.2, Y: 0.8}
	res, err := e.svc.Import(context.Background(), e.admin, collection.ImportInput{
		Slug: "tarte", Title: " Tarte levée gratinée ", Description: "Sonntags", RecipeIDs: []string{e.c, "gone", e.a, e.c},
		Picture: bytes.NewReader(pngBytes(t, 240, 160)), Focus: &focus,
	})
	if err != nil {
		t.Fatal(err)
	}
	c := e.read(t, res.ID)
	if res != (collection.Imported{ID: c.ID, Slug: "tarte", Title: "Tarte levée gratinée", Outcome: collection.OutcomeCreated, Added: 2}) {
		t.Fatalf("res = %+v", res)
	}
	if c.Slug != "tarte" || c.Title != "Tarte levée gratinée" || c.Description != "Sonntags" {
		t.Fatalf("got %+v", c)
	}
	if !slices.Equal(recipeIDs(c), []string{e.c, e.a}) || c.CreatedBy.ID != e.admin.ID || c.EditPolicy != recipe.PolicyDefault {
		t.Fatalf("got %+v", c)
	}
	if c.Picture.V == nil || c.Picture.V.Focus != focus {
		t.Fatalf("picture = %+v", c.Picture.V)
	}
}

func TestImportExtendsAtTheEnd(t *testing.T) {
	e := setup(t)
	ctx := context.Background()
	old := e.create(t, e.mila, collection.CollectionInput{Title: "Old", RecipeIDs: []string{e.a, e.c}})
	pic := e.setPicture(t, old.ID)
	res, err := e.svc.Import(ctx, e.admin, collection.ImportInput{
		Slug: old.Slug, Title: "New", Description: "new", RecipeIDs: []string{e.a, e.b, "gone", e.c},
		Picture: bytes.NewReader([]byte("not read")),
	})
	if err != nil {
		t.Fatal(err)
	}
	got := e.read(t, old.ID)
	if res != (collection.Imported{ID: old.ID, Slug: old.Slug, Title: "Old", Outcome: collection.OutcomeExtended, Added: 1}) || got.Title != "Old" || got.Picture.V == nil || got.Picture.V.ID != pic.ID {
		t.Fatalf("res %+v, got %+v", res, got)
	}
	if !slices.Equal(recipeIDs(got), []string{e.a, e.c, e.b}) || got.UpdatedBy.ID != e.admin.ID {
		t.Fatalf("got %v by %s", recipeIDs(got), got.UpdatedBy.ID)
	}
}

// racer is a picture whose first read runs meanwhile: another import that
// lands between this one's lookup of the slug and its insert.
type racer struct {
	io.Reader
	meanwhile func()
}

func (r *racer) Read(p []byte) (int, error) {
	if r.meanwhile != nil {
		r.meanwhile()
		r.meanwhile = nil
	}
	return r.Reader.Read(p)
}

func TestImportExtendsACollectionCreatedMeanwhile(t *testing.T) {
	e := setup(t)
	ctx := context.Background()
	var first collection.Imported
	picture := &racer{Reader: bytes.NewReader(pngBytes(t, 240, 160)), meanwhile: func() {
		var err error
		if first, err = e.svc.Import(ctx, e.mila, collection.ImportInput{Slug: "k", Title: "K", RecipeIDs: []string{e.a}}); err != nil {
			t.Error(err)
		}
	}}
	res, err := e.svc.Import(ctx, e.admin, collection.ImportInput{Slug: "k", Title: "Other", RecipeIDs: []string{e.b, e.a}, Picture: picture})
	if err != nil {
		t.Fatal(err)
	}
	got := e.read(t, first.ID)
	if res != (collection.Imported{ID: first.ID, Slug: "k", Title: "K", Outcome: collection.OutcomeExtended, Added: 1}) || got.Title != "K" || got.Picture.V != nil || !slices.Equal(recipeIDs(got), []string{e.a, e.b}) {
		t.Fatalf("res %+v, got %+v", res, got)
	}
	if entries, _ := os.ReadDir(e.dir); len(entries) != 0 {
		t.Fatalf("the unused picture stayed: %v", entries)
	}
}

// beginHook is a context that calls before when a transaction is about to
// begin with it. database/sql asks for Done under the pool's lock, so before
// must not touch the database.
type beginHook struct {
	context.Context
	before func()
}

func (c beginHook) Done() <-chan struct{} {
	pcs := make([]uintptr, 16)
	frames := runtime.CallersFrames(pcs[:runtime.Callers(2, pcs)])
	for more := true; more; {
		var f runtime.Frame
		if f, more = frames.Next(); f.Function == "database/sql.(*DB).BeginTx" {
			c.before()
			break
		}
	}
	return c.Context.Done()
}

// The test's transaction holds the write lock, so Import still sees the
// collection in its first lookup and waits to begin its own; only then the
// delete commits.
func TestImportCreatesACollectionDeletedMeanwhile(t *testing.T) {
	e := setup(t)
	ctx := context.Background()
	old := e.create(t, e.mila, collection.CollectionInput{Title: "K", RecipeIDs: []string{e.a}})
	tx, err := e.conn.BeginTx(ctx, nil)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = tx.Rollback() }()
	if err := sqlc.New(tx).DeleteCollection(ctx, old.ID); err != nil {
		t.Fatal(err)
	}
	var res collection.Imported
	looked := make(chan struct{})
	hooked := beginHook{ctx, sync.OnceFunc(func() { close(looked) })}
	done := make(chan error, 1)
	go func() {
		var err error
		res, err = e.svc.Import(hooked, e.admin, collection.ImportInput{Slug: old.Slug, Title: "K", RecipeIDs: []string{e.b}})
		done <- err
	}()
	select {
	case <-looked:
	case err := <-done:
		t.Fatalf("Import ended without a transaction: %v", err)
	}
	if err := tx.Commit(); err != nil {
		t.Fatal(err)
	}
	if err := <-done; err != nil {
		t.Fatal(err)
	}
	if got := e.read(t, res.ID); res.Outcome != collection.OutcomeCreated || res.ID == old.ID || got.Slug != old.Slug || !slices.Equal(recipeIDs(got), []string{e.b}) {
		t.Fatalf("res %+v, got %+v", res, got)
	}
}

func TestImportRepeatAddsNothing(t *testing.T) {
	e := setup(t)
	stepClock(e)
	ctx := context.Background()
	in := collection.ImportInput{Slug: "k", Title: "K", RecipeIDs: []string{e.b, e.a}}
	res, err := e.svc.Import(ctx, e.admin, in)
	if err != nil {
		t.Fatal(err)
	}
	first := e.read(t, res.ID)
	res, err = e.svc.Import(ctx, e.mila, in)
	if err != nil {
		t.Fatal(err)
	}
	again := e.read(t, res.ID)
	if res.Outcome != collection.OutcomeExtended || res.Added != 0 || !slices.Equal(recipeIDs(again), recipeIDs(first)) || !again.UpdatedAt.Equal(first.UpdatedAt) || again.UpdatedBy.ID != e.admin.ID {
		t.Fatalf("first %+v, again %+v", first, again)
	}
}

func TestImportRespectsTheLock(t *testing.T) {
	e := setup(t)
	c := e.create(t, e.mila, collection.CollectionInput{Title: "Locked", EditPolicy: recipe.PolicyLocked})
	_, err := e.svc.Import(context.Background(), e.jon, collection.ImportInput{Slug: c.Slug, Title: "x", RecipeIDs: []string{e.a}})
	if !errors.Is(err, collection.ErrEditForbidden) {
		t.Fatalf("err = %v", err)
	}
}

// insertRecipes writes n bare recipes of author straight into the table.
func insertRecipes(t *testing.T, q *sqlc.Queries, author string, n int) []string {
	t.Helper()
	ids := make([]string, n)
	for i := range ids {
		ids[i] = fmt.Sprint("r", i)
		if _, err := q.InsertRecipe(context.Background(), sqlc.InsertRecipeParams{
			ID: ids[i], Slug: ids[i], Title: ids[i], Servings: 1,
			CreatedBy: author, CreatedAt: "2026-01-01T00:00:00Z", UpdatedBy: author, UpdatedAt: "2026-01-01T00:00:00Z",
		}); err != nil {
			t.Fatal(err)
		}
	}
	return ids
}

func TestImportFull(t *testing.T) {
	e := setup(t)
	ctx := context.Background()
	ids := insertRecipes(t, e.q, e.admin.ID, collection.MaxRecipes-1)
	c := e.create(t, e.admin, collection.CollectionInput{Title: "Full", RecipeIDs: ids})
	if _, err := e.svc.Import(ctx, e.admin, collection.ImportInput{Slug: c.Slug, Title: "Full", RecipeIDs: []string{e.a, e.b}}); !errors.Is(err, collection.ErrFull) {
		t.Fatalf("err = %v, want ErrFull", err)
	}
	if got := e.read(t, c.ID).RecipeCount; got != collection.MaxRecipes-1 {
		t.Fatalf("count = %d", got)
	}
	if _, err := e.svc.Import(ctx, e.admin, collection.ImportInput{Slug: "new-one", Title: "N", RecipeIDs: append(ids, e.a, e.b)}); !errors.Is(err, collection.ErrFull) {
		t.Fatalf("new: err = %v, want ErrFull", err)
	}
	if _, err := e.svc.BySlug(ctx, e.admin, "new-one"); !errors.Is(err, collection.ErrNotFound) {
		t.Fatalf("new full collection stored: %v", err)
	}
}

func TestImportPictureThatDoesNotDecode(t *testing.T) {
	e := setup(t)
	ctx := context.Background()
	_, err := e.svc.Import(ctx, e.admin, collection.ImportInput{Slug: "k", Title: "K", RecipeIDs: []string{e.a}, Picture: bytes.NewReader([]byte("not an image"))})
	if !errors.Is(err, collection.ErrPicture) {
		t.Fatalf("err = %v, want ErrPicture", err)
	}
	if _, err := e.svc.BySlug(ctx, e.admin, "k"); !errors.Is(err, collection.ErrNotFound) {
		t.Fatalf("stored: %v", err)
	}
	entries, _ := os.ReadDir(e.dir)
	if len(entries) != 0 {
		t.Fatalf("left behind: %v", entries)
	}
}

func TestImportRefusesABadSlugOrTitle(t *testing.T) {
	e := setup(t)
	for _, in := range []collection.ImportInput{{Slug: "../x", Title: "X", RecipeIDs: []string{e.a}}, {Slug: "new", Title: "X", RecipeIDs: []string{e.a}}, {Slug: "x", Title: " ", RecipeIDs: []string{e.a}}} {
		if _, err := e.svc.Import(context.Background(), e.admin, in); err == nil {
			t.Errorf("%+v accepted", in)
		}
	}
	if _, err := os.Stat(filepath.Join(e.dir, "..", "x")); err == nil {
		t.Fatal("a path was built from the slug")
	}
}

func TestHolding(t *testing.T) {
	e := setup(t)
	stepClock(e)
	a := e.create(t, e.admin, collection.CollectionInput{Title: "A", RecipeIDs: []string{e.a, e.b}})
	b := e.create(t, e.admin, collection.CollectionInput{Title: "B", RecipeIDs: []string{e.c}})
	e.create(t, e.admin, collection.CollectionInput{Title: "C"})
	got, err := e.svc.Holding(context.Background(), []string{e.a, e.c, e.b})
	if err != nil {
		t.Fatal(err)
	}
	if !slices.Equal(got, []string{b.ID, a.ID}) {
		t.Fatalf("got %v, want B then A", got)
	}
	if got, err := e.svc.Holding(context.Background(), nil); err != nil || len(got) != 0 {
		t.Fatalf("nil: %v %v", got, err)
	}
}

func TestImportWithoutAnyKnownRecipe(t *testing.T) {
	e := setup(t)
	ctx := context.Background()
	for _, ids := range [][]string{nil, {"gone"}} {
		if _, err := e.svc.Import(ctx, e.admin, collection.ImportInput{Slug: "k", Title: "K", RecipeIDs: ids}); !errors.Is(err, collection.ErrNoRecipes) {
			t.Fatalf("%v: err = %v, want ErrNoRecipes", ids, err)
		}
	}
	if _, err := e.svc.BySlug(ctx, e.admin, "k"); !errors.Is(err, collection.ErrNotFound) {
		t.Fatalf("created empty: %v", err)
	}
}
