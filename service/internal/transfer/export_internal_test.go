package transfer

import (
	"archive/zip"
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"slices"
	"strings"
	"testing"

	"github.com/s-frei/rezepte/service/internal/collection"
	"github.com/s-frei/rezepte/service/internal/db/dbtest"
	"github.com/s-frei/rezepte/service/internal/recipe"
	"github.com/s-frei/rezepte/service/internal/user"
)

func TestWriteZipStopsWhenTheClientIsGone(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	// The zero Service has no image store: reaching a recipe's photos would
	// panic, so returning at all proves the loop checked ctx first.
	err := (&Service{}).writeZip(ctx, io.Discard, []recipe.Recipe{{}}, nil, "")
	if !errors.Is(err, context.Canceled) {
		t.Fatalf("err = %v, want context.Canceled", err)
	}
}

// A collection deleted between Holding and its load is skipped; one the
// caller named is an error.
func TestLoadCollectionsDeletedMeanwhile(t *testing.T) {
	ctx := context.Background()
	conn := dbtest.Open(t)
	admin, err := user.NewService(conn, "").Create(ctx, user.CreateParams{Username: "sam", Password: "pw", Role: user.RoleAdmin})
	if err != nil {
		t.Fatal(err)
	}
	r, err := recipe.NewService(conn, "").Create(ctx, admin.ID, recipe.Input{Title: "Apfel", Servings: 1})
	if err != nil {
		t.Fatal(err)
	}
	colls := collection.NewService(conn, "", nil)
	k, err := colls.Create(ctx, admin, collection.CollectionInput{Title: "Kuchen", RecipeIDs: []string{r.ID}})
	if err != nil {
		t.Fatal(err)
	}
	s := &Service{collections: colls}
	picked := []string{"deleted", k.ID}
	got, err := s.loadCollections(ctx, []string{r.ID}, picked, false)
	if err != nil || len(got) != 1 || got[0].ID != k.ID {
		t.Fatalf("got %+v, %v; want Kuchen alone", got, err)
	}
	if _, err := s.loadCollections(ctx, []string{r.ID}, picked, true); !errors.Is(err, collection.ErrNotFound) {
		t.Fatalf("named: err = %v, want collection.ErrNotFound", err)
	}
}

// The largest collections.json the limits allow is one the import reads:
// 100 collections of 500 recipes, slugs, title and description at their
// longest, in characters JSON escapes to six bytes.
func TestLargestCollectionsFileIsImportable(t *testing.T) {
	recipes := make([]collection.CollectionRecipe, collection.MaxRecipes)
	names := make([]string, len(recipes))
	for i := range recipes {
		names[i] = fmt.Sprintf("%s-%09d", strings.Repeat("r", 80), i)
		recipes[i].Slug = names[i]
	}
	cols := make([]collection.Collection, maxCollections)
	for i := range cols {
		cols[i] = collection.Collection{
			Slug:  fmt.Sprintf("%s-%09d", strings.Repeat("c", 80), i),
			Title: strings.Repeat("<", 200), Description: strings.Repeat("<", 2000), Recipes: recipes,
		}
	}
	var buf bytes.Buffer
	zw := zip.NewWriter(&buf)
	s := collectionChecker(t)
	if err := s.writeCollections(zw, cols); err != nil {
		t.Fatal(err)
	}
	if err := zw.Close(); err != nil {
		t.Fatal(err)
	}
	zr, err := zip.NewReader(bytes.NewReader(buf.Bytes()), int64(buf.Len()))
	if err != nil {
		t.Fatal(err)
	}
	got, err := s.readCollections(zr.File[0], nil, nil, func(name string) bool { return slices.Contains(names, name) })
	if err != nil {
		t.Fatal(err)
	}
	if len(got) != maxCollections || len(got[0].Recipes) != collection.MaxRecipes {
		t.Fatalf("read %d collections", len(got))
	}
}
