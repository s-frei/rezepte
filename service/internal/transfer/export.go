package transfer

import (
	"archive/zip"
	"cmp"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"os"
	"slices"
	"strconv"
	"time"

	"github.com/s-frei/rezepte/service/internal/collection"
	"github.com/s-frei/rezepte/service/internal/recipe"
	"github.com/s-frei/rezepte/service/internal/user"
)

// Export writes the recipes with the given ids into a zip in a temp file
// and returns it rewound, with the collections of collectionIDs that hold
// at least one of them. collectionIDs nil means every collection holding an
// exported recipe, and more than maxCollections of those is
// ErrTooManyCollections; empty means none. The caller closes and removes
// the file. Every id is loaded before the file is created, so an unknown
// id (recipe.ErrNotFound, collection.ErrNotFound) costs no disk. A
// collection whose picture file is gone travels without one. locale is the
// language of the unit a link gets whose recipe is not among the exported
// ones.
func (s *Service) Export(ctx context.Context, ids []string, collectionIDs *[]string, locale user.Locale) (*os.File, error) {
	if len(ids) > maxExportRecipes {
		return nil, fmt.Errorf("export: at most %d recipes", maxExportRecipes)
	}
	recipes := make([]recipe.Recipe, 0, len(ids))
	for _, id := range ids {
		r, err := s.recipes.ArchiveByID(ctx, id)
		if err != nil {
			return nil, fmt.Errorf("export %s: %w", id, err)
		}
		recipes = append(recipes, r)
	}
	cols, err := s.exportCollections(ctx, ids, collectionIDs)
	if err != nil {
		return nil, err
	}
	f, err := os.CreateTemp(s.tmpDir, "export-*.zip")
	if err != nil {
		return nil, fmt.Errorf("create export file: %w", err)
	}
	err = s.writeZip(ctx, f, recipes, cols, locale)
	if err == nil {
		if _, serr := f.Seek(0, io.SeekStart); serr != nil {
			err = fmt.Errorf("rewind export file: %w", serr)
		}
	}
	if err != nil {
		_ = f.Close()
		_ = os.Remove(f.Name())
		return nil, err
	}
	return f, nil
}

// exportCollections loads the collections Export carries; see Export.
func (s *Service) exportCollections(ctx context.Context, ids []string, collectionIDs *[]string) ([]collection.Collection, error) {
	var picked []string
	if collectionIDs != nil {
		picked = *collectionIDs
	} else {
		holding, err := s.collections.Holding(ctx, ids)
		if err != nil {
			return nil, fmt.Errorf("export: %w", err)
		}
		picked = holding
	}
	if len(picked) > maxCollections {
		return nil, ErrTooManyCollections
	}
	return s.loadCollections(ctx, ids, picked, collectionIDs != nil)
}

// loadCollections loads the collections picked, cut to the recipes ids. One
// deleted meanwhile is an error when the caller named it, else skipped.
func (s *Service) loadCollections(ctx context.Context, ids, picked []string, named bool) ([]collection.Collection, error) {
	exported := make(map[string]bool, len(ids))
	for _, id := range ids {
		exported[id] = true
	}
	cols := make([]collection.Collection, 0, len(picked))
	for _, id := range picked {
		c, err := s.collections.ByID(ctx, user.User{}, id)
		if !named && errors.Is(err, collection.ErrNotFound) {
			continue
		}
		if err != nil {
			return nil, fmt.Errorf("export collection %s: %w", id, err)
		}
		// A partial export carries the partial collection; one holding none
		// of the exported recipes is left out.
		c.Recipes = slices.DeleteFunc(c.Recipes, func(r collection.CollectionRecipe) bool { return !exported[r.ID] })
		if len(c.Recipes) > 0 {
			cols = append(cols, c)
		}
	}
	// As the overview lists them, whatever order the caller named them in.
	slices.SortFunc(cols, func(a, b collection.Collection) int {
		return cmp.Or(b.CreatedAt.Compare(a.CreatedAt), cmp.Compare(b.ID, a.ID))
	})
	return cols, nil
}

func (s *Service) writeZip(ctx context.Context, w io.Writer, recipes []recipe.Recipe, cols []collection.Collection, locale user.Locale) error {
	folders := make(map[string]string, len(recipes))
	for _, r := range recipes {
		folders[r.ID] = r.Slug
	}
	zw := zip.NewWriter(w)
	for _, r := range recipes {
		// A client that gave up gets nothing from the rest of a large export.
		if err := ctx.Err(); err != nil {
			return fmt.Errorf("export: %w", err)
		}
		in := r.WithCurrentTitles()
		in.EditPolicy = "" // omitempty: the target's default applies
		in.IngredientGroups, _ = relink(in.IngredientGroups, folders, locale)
		file := File{Format: Format, Version: Version, Input: in, Images: []string{}}
		// Image id -> file name; r.Images is ordered by position.
		names := make(map[string]string, len(r.Images))
		for i, im := range r.Images {
			name := strconv.Itoa(i+1) + ".jpg"
			file.Images = append(file.Images, name)
			names[im.ID] = name
		}
		centered := recipe.ImageFocus{X: 0.5, Y: 0.5}
		if slices.ContainsFunc(r.Images, func(im recipe.Image) bool { return im.Focus != centered }) {
			for _, im := range r.Images {
				file.ImageFocus = append(file.ImageFocus, im.Focus)
			}
		}
		if r.CoverImageID != nil {
			if name, ok := names[*r.CoverImageID]; ok {
				file.Cover = &name
			}
		}
		steps := make([]archiveStep, len(in.Steps))
		for i, st := range in.Steps {
			steps[i] = archiveStep{Step: st, Photos: make([]recipe.StepPhoto, len(st.Photos))}
			for j, ph := range st.Photos {
				steps[i].Photos[j] = recipe.StepPhoto{Phrase: ph.Phrase, ImageID: names[ph.ImageID]}
			}
		}
		// Steps at depth 0 shadow the embedded Input's.
		raw, err := json.MarshalIndent(struct {
			File
			Steps []archiveStep `json:"steps"`
		}{file, steps}, "", "  ")
		if err != nil {
			return fmt.Errorf("encode %s: %w", r.Slug, err)
		}
		jw, err := zw.CreateHeader(&zip.FileHeader{Name: r.Slug + "/recipe.json", Method: zip.Deflate, Modified: r.UpdatedAt})
		if err != nil {
			return fmt.Errorf("zip %s: %w", r.Slug, err)
		}
		if _, err := jw.Write(raw); err != nil {
			return fmt.Errorf("zip %s: %w", r.Slug, err)
		}
		for _, im := range r.Images {
			if err := s.copyPhoto(zw, r.ID, im.ID, r.Slug+"/"+names[im.ID], r.UpdatedAt); err != nil {
				return err
			}
		}
	}
	if err := s.writeCollections(zw, cols); err != nil {
		return err
	}
	if err := zw.Close(); err != nil {
		return fmt.Errorf("finish zip: %w", err)
	}
	return nil
}

// writeCollections adds the collections' pictures and then collections.json,
// which names the ones that were there, at the root; nothing without collections, so such an archive is the one from
// before collections. A recipe's folder name is its slug.
func (s *Service) writeCollections(zw *zip.Writer, cols []collection.Collection) error {
	if len(cols) == 0 {
		return nil
	}
	file := CollectionsFile{Format: CollectionsFormat, Version: CollectionsVersion, Collections: make([]ArchiveCollection, len(cols))}
	var modified time.Time
	for i, c := range cols {
		ac := ArchiveCollection{Slug: c.Slug, Title: c.Title, Description: c.Description, Recipes: make([]string, len(c.Recipes))}
		for j, r := range c.Recipes {
			ac.Recipes[j] = r.Slug
		}
		if p := c.Picture.V; p != nil {
			found, err := s.copyPicture(zw, c)
			if err != nil {
				return err
			}
			if found {
				ac.Picture = pictureName(c.Slug)
				if p.Focus != (recipe.ImageFocus{X: 0.5, Y: 0.5}) {
					ac.PictureFocus = &p.Focus
				}
			}
		}
		file.Collections[i] = ac
		if c.UpdatedAt.After(modified) {
			modified = c.UpdatedAt
		}
	}
	raw, err := json.Marshal(file)
	if err != nil {
		return fmt.Errorf("encode %s: %w", collectionsName, err)
	}
	jw, err := zw.CreateHeader(&zip.FileHeader{Name: collectionsName, Method: zip.Deflate, Modified: modified})
	if err != nil {
		return fmt.Errorf("zip %s: %w", collectionsName, err)
	}
	if _, err := jw.Write(raw); err != nil {
		return fmt.Errorf("zip %s: %w", collectionsName, err)
	}
	return nil
}

// copyPicture stores the picture of c, which has one, and says whether its
// file was there.
func (s *Service) copyPicture(zw *zip.Writer, c collection.Collection) (bool, error) {
	src, err := s.collections.OpenPicture(c.ID, c.Picture.V.ID, "original")
	if errors.Is(err, collection.ErrNotFound) {
		slog.Warn("transfer: collection picture missing", "collection", c.ID, "picture", c.Picture.V.ID)
		return false, nil
	}
	if err != nil {
		return false, fmt.Errorf("open picture of %s: %w", c.Slug, err)
	}
	defer func() { _ = src.Close() }()
	return true, copyEntry(zw, src, pictureName(c.Slug), c.UpdatedAt)
}

// copyPhoto stores the largest variant as it is: a JPEG gains nothing
// from deflate. Every entry carries the recipe's last change as its date,
// rather than the zip format's 1980 default.
func (s *Service) copyPhoto(zw *zip.Writer, recipeID, imageID, name string, modified time.Time) error {
	src, err := s.images.Open(recipeID, imageID, "original")
	if err != nil {
		return fmt.Errorf("open %s: %w", name, err)
	}
	defer func() { _ = src.Close() }()
	return copyEntry(zw, src, name, modified)
}

// copyEntry stores src as name, not deflated.
func copyEntry(zw *zip.Writer, src io.Reader, name string, modified time.Time) error {
	dst, err := zw.CreateHeader(&zip.FileHeader{Name: name, Method: zip.Store, Modified: modified})
	if err != nil {
		return fmt.Errorf("zip %s: %w", name, err)
	}
	if _, err := io.Copy(dst, src); err != nil {
		return fmt.Errorf("zip %s: %w", name, err)
	}
	return nil
}
