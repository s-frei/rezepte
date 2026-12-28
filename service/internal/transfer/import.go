package transfer

import (
	"archive/zip"
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"maps"
	"slices"

	"github.com/s-frei/rezepte/service/internal/collection"
	"github.com/s-frei/rezepte/service/internal/db"
	"github.com/s-frei/rezepte/service/internal/image"
	"github.com/s-frei/rezepte/service/internal/problem"
	"github.com/s-frei/rezepte/service/internal/recipe"
	"github.com/s-frei/rezepte/service/internal/recipeimport"
	"github.com/s-frei/rezepte/service/internal/user"
)

// Created names a recipe an import created, or a collection it created or
// extended.
type Created struct {
	ID    string `json:"id"`
	Slug  string `json:"slug"`
	Title string `json:"title"`
}

// CreatedRecipe names a recipe an import created and the links it lost.
type CreatedRecipe struct {
	Created
	// Unlinked is empty, never nil, when every link was carried over.
	Unlinked []Unlinked `json:"unlinked" nullable:"false" doc:"The lines whose link was not carried over; each kept its name and amount"`
}

// Unlinked is a line that linked a recipe in the archive and links none here.
type Unlinked struct {
	Location string `json:"location" doc:"The line, e.g. ingredientGroups[0].ingredients[2]"`
	Name     string `json:"name" doc:"The line's name"`
	Folder   string `json:"folder" doc:"The folder it linked"`
	Reason   Reason `json:"reason" enum:"missing,gone" doc:"missing: neither the zip nor the request has a recipe for the folder; gone: the recipe the request named for it no longer exists"`
}

// Reason is why a link was not carried over.
type Reason string

// The reasons.
const (
	ReasonMissing Reason = "missing"
	ReasonGone    Reason = "gone"
)

// ImportCollection is what an import did with one collection of the file.
type ImportCollection struct {
	Slug       string                 `json:"slug"`
	Title      string                 `json:"title"`
	Outcome    string                 `json:"outcome" enum:"created,extended,failed"`
	Added      int                    `json:"added" doc:"How many recipes went into the collection; 0 when it held them all, or failed"`
	Collection *Created               `json:"collection,omitempty" required:"false" doc:"The collection written; absent when it failed"`
	Error      *ImportCollectionError `json:"error,omitempty" required:"false" doc:"Why it failed; absent otherwise"`
}

// ImportCollectionError is why one collection failed, located in
// collections.json.
type ImportCollectionError struct {
	Location string       `json:"location"`
	Code     problem.Code `json:"code"`
	Message  string       `json:"message"`
}

// Result is what an import created: its recipes, and one entry per
// collection it wrote or tried to.
type Result struct {
	Created     []CreatedRecipe
	Collections []ImportCollection
}

// Import checks the whole zip, then creates its recipes in zip order with
// actor as author. Any failure deletes every recipe this call created, so
// the recipes of one call are all or nothing. Only then come the
// collections, each on its own: a failing one is reported in
// Result.Collections and rolls nothing back. Errors about the file are
// *Error.
//
// A line that links a folder of the zip links the recipe made from it, and
// one of outside, the folders of the export that an earlier call imported, the
// recipe whose id stands there. A line left without a recipe to link arrives
// as a plain one and is reported in CreatedRecipe.Unlinked.
func (s *Service) Import(ctx context.Context, actor user.User, r io.ReaderAt, size int64, outside map[string]string) (res Result, err error) {
	if size > maxImportBytes {
		return Result{}, &Error{Msg: fmt.Sprintf("larger than %d bytes", maxImportBytes)}
	}
	zr, err := zip.NewReader(r, size)
	if err != nil {
		return Result{}, &Error{Msg: "not a zip file"}
	}
	c, err := s.check(zr)
	if err != nil {
		return Result{}, err
	}
	created := []CreatedRecipe{}
	defer func() {
		if err == nil {
			return
		}
		// The request may be gone; the rollback must still run. Deleting a
		// recipe also removes its image directory.
		cleanup := context.WithoutCancel(ctx)
		for _, c := range created {
			derr := s.recipes.Delete(cleanup, c.ID, actor)
			// The writer the import gave up on may still be at it. A recipe
			// left here would be there twice after a repeat, so its delete
			// waits as long as that takes.
			for db.IsBusy(derr) {
				derr = s.recipes.Delete(cleanup, c.ID, actor)
			}
			if derr != nil {
				err = errors.Join(err, fmt.Errorf("roll back %s: %w", c.Slug, derr))
			}
		}
		res = Result{}
	}()
	recipeIDs := map[string]string{}
	maps.Copy(recipeIDs, outside)
	photoIDs := make([]map[string]string, len(c.folders))
	for i, f := range c.folders {
		cr, photos, cerr := s.create(ctx, actor, f)
		if cr.ID != "" {
			created = append(created, CreatedRecipe{Created: cr})
		}
		if cerr != nil {
			return Result{}, cerr
		}
		recipeIDs[f.name], photoIDs[i] = cr.ID, photos
	}
	for i, f := range c.folders {
		if err := s.link(ctx, actor, created[i].ID, f, recipeIDs, photoIDs[i]); err != nil {
			return Result{}, err
		}
		created[i].Unlinked = unlinked(f.file.IngredientGroups, recipeIDs, outside)
	}
	// The recipes are committed: a client hanging up now must not cost the
	// collections, since a repeat would import every recipe again.
	return Result{Created: created, Collections: s.importCollections(context.WithoutCancel(ctx), actor, c, created)}, nil
}

// importCollections writes the collections of c, the file's last one first:
// the overview lists the newest first, so they keep the order they had where
// the file comes from. The answers are in file order. A folder
// resolves to the recipe this call created from it, or in a closing request
// to the id created.json names; a collection none of whose folders resolves
// to a recipe here is skipped.
func (s *Service) importCollections(ctx context.Context, actor user.User, c checked, created []CreatedRecipe) []ImportCollection {
	folderIDs := map[string]string{}
	for i, f := range c.folders {
		folderIDs[f.name] = created[i].ID
	}
	if c.created != nil {
		folderIDs = c.created.Recipes
	}
	out := []ImportCollection{}
	for _, e := range slices.Backward(c.collections) {
		in := collection.ImportInput{Slug: e.Slug, Title: e.Title, Description: e.Description, Focus: e.PictureFocus}
		for _, name := range e.Recipes {
			if id, ok := folderIDs[name]; ok {
				in.RecipeIDs = append(in.RecipeIDs, id)
			}
		}
		result := ImportCollection{Slug: e.Slug, Title: e.Title}
		col, err := s.importCollection(ctx, actor, e, in)
		if errors.Is(err, collection.ErrNoRecipes) {
			continue
		}
		if err != nil {
			result.Outcome = "failed"
			result.Error = collectionFailure(ctx, e, err)
		} else {
			result.Outcome = string(col.Outcome)
			result.Added = col.Added
			result.Collection = &Created{ID: col.ID, Slug: col.Slug, Title: col.Title}
		}
		out = append(out, result)
	}
	slices.Reverse(out)
	return out
}

// importCollection hands one entry to the collection service, with its
// picture read from the zip.
func (s *Service) importCollection(ctx context.Context, actor user.User, e archiveEntry, in collection.ImportInput) (collection.Imported, error) {
	if e.picture != nil {
		// Read here, so a damaged entry is told apart from a full disk.
		raw, err := readLimited(e.picture, maxPhotoBytes)
		if err != nil {
			return collection.Imported{}, fmt.Errorf("%w: %w", collection.ErrPicture, err)
		}
		in.Picture = bytes.NewReader(raw)
	}
	return s.collections.Import(ctx, actor, in)
}

// collectionFailure says why the collection of e failed, for the answer.
func collectionFailure(ctx context.Context, e archiveEntry, err error) *ImportCollectionError {
	f := &ImportCollectionError{Location: fmt.Sprintf("%s: collections[%d]", collectionsName, e.index)}
	switch {
	case errors.Is(err, collection.ErrFull):
		f.Code, f.Message = problem.TooMany, fmt.Sprintf("a collection holds at most %d recipes", collection.MaxRecipes)
	case errors.Is(err, collection.ErrPicture):
		f.Code, f.Message = problem.UnreadableFile, "the picture "+e.Picture+" cannot be read"
	case errors.Is(err, collection.ErrEditForbidden):
		f.Code, f.Message = problem.Locked, "the collection here is locked"
	default:
		if _, ok := errors.AsType[*recipe.BlankError](err); ok {
			f.Code, f.Message = problem.Blank, "title is blank"
			break
		}
		slog.Default().ErrorContext(ctx, "transfer: import collection failed", "slug", e.Slug, "err", err)
		f.Code, f.Message = problem.Invalid, "the collection could not be saved"
	}
	return f
}

// clampFocus moves a point outside 0..1 to the edge: an archive is not the
// API, so such a point is never a reason to refuse the import.
func clampFocus(p recipe.ImageFocus) recipe.ImageFocus {
	return recipe.ImageFocus{X: min(max(p.X, 0), 1), Y: min(max(p.Y, 0), 1)}
}

// create writes one checked folder without its links, which link adds, and
// returns the id each photo got by file name. A non-empty Created comes back
// even on error, so the caller can roll the recipe back.
func (s *Service) create(ctx context.Context, actor user.User, f folder) (Created, map[string]string, error) {
	in := f.file.Input
	in.IngredientGroups = plain(in.IngredientGroups, actor.Locale)
	in.Steps = slices.Clone(in.Steps)
	for i := range in.Steps {
		in.Steps[i].Photos = []recipe.StepPhoto{}
	}
	rec, err := s.recipes.Create(ctx, actor.ID, in)
	if err != nil {
		return Created{}, nil, fmt.Errorf("create %s: %w", f.name, err)
	}
	c := Created{ID: rec.ID, Slug: rec.Slug, Title: rec.Title}
	ids := make(map[string]string, len(f.file.Images))
	for _, name := range f.file.Images {
		loc := f.name + "/" + name
		rc, err := f.photos[name].Open()
		if err != nil {
			return c, nil, &Error{Location: loc, Msg: "cannot be read"}
		}
		img, err := s.images.Upload(ctx, rec.ID, actor, rc)
		_ = rc.Close()
		if errors.Is(err, image.ErrUnsupported) || errors.Is(err, image.ErrInvalid) || errors.Is(err, image.ErrTooLarge) {
			return c, nil, &Error{Location: loc, Msg: err.Error()}
		}
		if err != nil {
			return c, nil, fmt.Errorf("upload %s: %w", loc, err)
		}
		ids[name] = img.ID
	}
	// The first upload became the cover; move it when the file says so.
	if f.file.Cover != nil && *f.file.Cover != f.file.Images[0] {
		if err := s.images.SetCover(ctx, rec.ID, ids[*f.file.Cover], actor); err != nil {
			return c, nil, fmt.Errorf("set cover of %s: %w", f.name, err)
		}
	}
	for i, name := range f.file.Images[:min(len(f.file.Images), len(f.file.ImageFocus))] {
		p := clampFocus(f.file.ImageFocus[i])
		if p == (recipe.ImageFocus{X: 0.5, Y: 0.5}) {
			continue // the upload is centered already
		}
		if _, err := s.images.SetFocus(ctx, rec.ID, ids[name], actor, p); err != nil {
			return c, nil, fmt.Errorf("set focus of %s/%s: %w", f.name, name, err)
		}
	}
	return c, ids, nil
}

// link writes what create left out because it names a recipe or a photo that
// did not exist yet: the lines that link a recipe and the steps that link a
// photo, with the ids both got here. A recipe deleted since recipeIDs was
// filled leaves it, and its lines stay plain.
func (s *Service) link(ctx context.Context, actor user.User, id string, f folder, recipeIDs, photoIDs map[string]string) error {
	in := f.file.Input
	photos := false
	in.Steps = slices.Clone(in.Steps)
	for i, st := range in.Steps {
		in.Steps[i].Photos = slices.Clone(st.Photos)
		for j, ph := range st.Photos {
			photos = true
			in.Steps[i].Photos[j].ImageID = photoIDs[ph.ImageID]
		}
	}
	for {
		groups, links := relink(f.file.IngredientGroups, recipeIDs, actor.Locale)
		if !links && !photos {
			return nil
		}
		in.IngredientGroups = groups
		_, err := s.recipes.Update(ctx, id, actor, in)
		le, ok := errors.AsType[*recipe.LinkError](err)
		switch {
		case ok && le.Code == problem.NotFound:
			// Every round takes a folder out, so this ends.
			delete(recipeIDs, *f.file.IngredientGroups[le.Group].Ingredients[le.Ingredient].LinkedRecipeID)
		case ok:
			return linkError(f.name, le)
		case err != nil:
			return fmt.Errorf("link %s: %w", f.name, err)
		default:
			return nil
		}
	}
}

// relink returns groups with every linked recipe named as names has it, and
// whether a link is left: a line whose recipe names has no name for becomes
// a plain one.
func relink(groups []recipe.IngredientGroup, names map[string]string, locale user.Locale) (out []recipe.IngredientGroup, links bool) {
	out = plain(groups, locale)
	for g, group := range groups {
		for i, ing := range group.Ingredients {
			if ing.LinkedRecipeID == nil {
				continue
			}
			if name := names[*ing.LinkedRecipeID]; name != "" {
				links = true
				out[g].Ingredients[i].LinkedRecipeID = &name
				out[g].Ingredients[i].LinkedAs = ing.LinkedAs
				out[g].Ingredients[i].Unit = ing.Unit
			}
		}
	}
	return out, links
}

// plain returns groups without links. A line that had one says what its
// amount counts as its unit, or "2 Shortcrust" would read as two of them.
func plain(groups []recipe.IngredientGroup, locale user.Locale) []recipe.IngredientGroup {
	out := recipe.Unlinked(groups)
	for g, group := range groups {
		for i, ing := range group.Ingredients {
			if ing.LinkedAs != "" && ing.Quantity != nil {
				out[g].Ingredients[i].Unit = new(recipeimport.LinkedUnit(ing, string(locale)))
			}
		}
	}
	return out
}

// unlinked lists the lines relink makes plain, given the same recipeIDs: one of
// outside had a recipe when the import began.
func unlinked(groups []recipe.IngredientGroup, recipeIDs, outside map[string]string) []Unlinked {
	out := []Unlinked{}
	for g, group := range groups {
		for i, ing := range group.Ingredients {
			if ing.LinkedRecipeID == nil || recipeIDs[*ing.LinkedRecipeID] != "" {
				continue
			}
			reason := ReasonMissing
			if outside[*ing.LinkedRecipeID] != "" {
				reason = ReasonGone
			}
			out = append(out, Unlinked{
				Location: fmt.Sprintf("ingredientGroups[%d].ingredients[%d]", g, i),
				Name:     ing.Name, Folder: *ing.LinkedRecipeID, Reason: reason,
			})
		}
	}
	return out
}
