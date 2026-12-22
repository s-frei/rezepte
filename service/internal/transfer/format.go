// Package transfer moves recipes between Rezepte instances as a zip: one
// folder per recipe with a recipe.json and its photos, and at the root a
// collections.json with the pictures it names. It is not a backup;
// see docs/memory/content/features/import-export.mdx.
package transfer

import (
	"encoding/json"
	"fmt"

	"github.com/s-frei/rezepte/service/internal/problem"
	"github.com/s-frei/rezepte/service/internal/recipe"
)

// Format and Version identify recipe.json. A reader refuses any other
// format and any higher version.
const (
	Format  = "rezepte.recipe"
	Version = 1
)

// CollectionsFormat and CollectionsVersion identify collections.json, read
// as strictly as recipe.json.
const (
	CollectionsFormat  = "rezepte.collections"
	CollectionsVersion = 1
	collectionsName    = "collections.json"
	// maxCollections is how many collections one file or one export holds.
	maxCollections = 100
)

// ErrTooManyCollections refuses an export that would carry more
// collections than an import reads.
var ErrTooManyCollections = fmt.Errorf("more than %d collections", maxCollections)

const (
	maxExportRecipes = 500
	maxImportBytes   = 1 << 30
	maxJSONBytes     = 1 << 20 // recipe.json and created.json
	// maxCollectionsBytes caps collections.json above the largest one an
	// export writes, about 6 MiB: 100 collections, each with 500 slugs of up
	// to 90 bytes, a title of 200 and a description of 2000 characters that
	// JSON may escape to 6 bytes each.
	maxCollectionsBytes = 8 << 20
	maxPhotoBytes       = 10 << 20
	maxPhotos           = 20
)

// File is recipe.json: the recipe as the API accepts it, plus the format
// header and the photos of its folder in display order. ImageFocus runs
// parallel to Images; an archive without it, or with fewer entries, leaves
// the rest centered. Export leaves it out while every photo is centered:
// a Rezepte from before focus points validates recipe.json strictly and
// refuses the key.
//
// A line's linkedRecipeId holds the folder of the linked recipe, not an id.
// A line whose linked recipe is not in the export is written as a plain one,
// its form as the unit's text ("2 servings", "1 ×").
type File struct {
	Format  string `json:"format"`
	Version int    `json:"version"`
	recipe.Input
	Images     []string  `json:"images"`
	Cover      *string   `json:"cover"`
	ImageFocus FocusList `json:"imageFocus,omitempty"`
}

// FocusList is recipe.json's imageFocus. It decodes leniently: a point is
// display data, so a list that is not one reads as absent and an entry
// that is not {x, y} as centered, never as a reason to refuse the archive.
type FocusList []recipe.ImageFocus

// UnmarshalJSON never fails; see FocusList.
func (l *FocusList) UnmarshalJSON(b []byte) error {
	var raw []json.RawMessage
	if json.Unmarshal(b, &raw) != nil {
		*l = nil
		return nil
	}
	*l = make(FocusList, len(raw))
	for i, r := range raw {
		var p struct{ X, Y *float64 }
		if json.Unmarshal(r, &p) != nil || p.X == nil || p.Y == nil {
			(*l)[i] = recipe.ImageFocus{X: 0.5, Y: 0.5}
			continue
		}
		(*l)[i] = recipe.ImageFocus{X: *p.X, Y: *p.Y}
	}
	return nil
}

// archiveStep is how recipe.json writes a step: a photo link's imageId holds
// the archive file name ("3.jpg"), the way cover does, because the ids of an
// export mean nothing to the instance that imports it. Photos shadows the
// embedded Step's to leave the key out without links, so an older Rezepte
// still reads the step.
type archiveStep struct {
	recipe.Step
	Photos []recipe.StepPhoto `json:"photos,omitempty"`
}

// Error is a problem with one entry of an import, located by its path
// inside the zip (and, for a schema error, the field inside recipe.json).
type Error struct {
	Location string
	Msg      string
	// Detail is the coded refusal of a schema error or a recipe link, nil
	// for any other.
	Detail *problem.ErrorDetail
}

// linkError places a refused recipe link in the recipe.json of folder dir.
func linkError(dir string, le *recipe.LinkError) *Error {
	return &Error{
		Location: dir + "/recipe.json: " + le.Location(), Msg: le.Msg,
		Detail: &problem.ErrorDetail{Code: le.Code, Limit: le.Limit},
	}
}

func (e *Error) Error() string { return fmt.Sprintf("%s: %s", e.Location, e.Msg) }

// CollectionsFile is collections.json. It names collections by slug and
// their recipes by the folder names of the same archive; ids, creators and
// edit policies stay behind, as they do for recipes.
type CollectionsFile struct {
	Format      string              `json:"format"`
	Version     int                 `json:"version"`
	Collections []ArchiveCollection `json:"collections"`
}

// ArchiveCollection is one entry of collections.json.
type ArchiveCollection struct {
	Slug        string `json:"slug"`
	Title       string `json:"title"`
	Description string `json:"description"`
	// Picture is a root file name, collection-<slug>.jpg; empty without one.
	Picture string `json:"picture,omitempty"`
	// PictureFocus is written only when the point is not the center.
	PictureFocus *recipe.ImageFocus `json:"pictureFocus,omitempty"`
	// Recipes are folder names of this archive, in the collection's order.
	Recipes []string `json:"recipes"`
}

// pictureName is the root file a collection's picture travels in.
func pictureName(slug string) string { return "collection-" + slug + ".jpg" }
