package collection

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"regexp"
	"uuid"

	"github.com/s-frei/rezepte/service/internal/db"
	"github.com/s-frei/rezepte/service/internal/db/sqlc"
	"github.com/s-frei/rezepte/service/internal/image"
	"github.com/s-frei/rezepte/service/internal/recipe"
	"github.com/s-frei/rezepte/service/internal/user"
)

// Outcome says what Import did with a collection.
type Outcome string

// The outcomes of Import.
const (
	OutcomeCreated  Outcome = "created"
	OutcomeExtended Outcome = "extended"
)

// Imported names the collection Import wrote and says how.
type Imported struct {
	ID, Slug, Title string
	Outcome         Outcome
	// Added is how many recipes went in; 0 for one that lacked none.
	Added int
}

// Errors of Import.
var (
	// ErrPicture wraps what is wrong with an imported picture itself; a
	// failure to store it is a plain error.
	ErrPicture = errors.New("picture cannot be read")
	// ErrNoRecipes is an import none of whose recipes exists here: the
	// collection is skipped, never created empty.
	ErrNoRecipes = errors.New("none of the collection's recipes is here")
)

// maxSlugLength is a slug's length at most: recipe.Slugify's 80 plus room
// for UniqueSlug's number.
const maxSlugLength = 90

var slugShape = regexp.MustCompile(`^[a-z0-9]+(-[a-z0-9]+)*$`)

// ValidSlug reports whether s has the shape of a stored slug:
// ^[a-z0-9]+(-[a-z0-9]+)*$, at most 90 bytes, not "new". An archive's slug
// is checked by it before anything is looked up or created under it.
func ValidSlug(s string) bool {
	return len(s) <= maxSlugLength && s != reservedSlug && slugShape.MatchString(s)
}

// ImportInput is one collection of an archive, its recipes already
// resolved to ids of this instance.
type ImportInput struct {
	Slug, Title, Description string
	// RecipeIDs are in the archive's order; unknown and repeated ids are
	// dropped.
	RecipeIDs []string
	// Picture is the picture's bytes, nil for none. Read only when the
	// collection is created.
	Picture io.Reader
	// Focus is the picture's focus point, nil for the center.
	Focus *recipe.ImageFocus
}

// Import creates the collection under in.Slug as actor, with its recipes in
// order and its picture, or, when the slug exists, appends the recipes it
// lacks at the end in the listed order and changes nothing else. Errors:
// ErrNoRecipes, ErrPicture (wrapping the render error), ErrFull,
// ErrEditForbidden, *recipe.BlankError, and an error for a slug ValidSlug
// refuses.
func (s *Service) Import(ctx context.Context, actor user.User, in ImportInput) (Imported, error) {
	if !ValidSlug(in.Slug) {
		return Imported{}, fmt.Errorf("import collection: invalid slug %q", in.Slug)
	}
	if found, err := s.q.ExistingRecipeIDs(ctx, in.RecipeIDs); err != nil {
		return Imported{}, fmt.Errorf("check recipe ids: %w", err)
	} else if len(found) == 0 {
		return Imported{}, ErrNoRecipes
	}
	// Decides only whether the picture is rendered, which must happen outside
	// the transaction; the lookup inside it decides between create and
	// extend. A collection deleted in between is created without its picture.
	exists, err := s.q.CollectionSlugTaken(ctx, in.Slug)
	if err != nil {
		return Imported{}, fmt.Errorf("check slug %q: %w", in.Slug, err)
	}
	trimmed, err := trim(CollectionInput{Title: in.Title, Description: in.Description})
	if err != nil {
		return Imported{}, err
	}
	id := uuid.NewV7().String()
	dir := filepath.Join(s.dir, id)
	var pictureID string
	var w, h int
	if in.Picture != nil && !exists {
		pictureID = uuid.NewV7().String()
		if w, h, err = s.images.RenderInto(ctx, in.Picture, dir, pictureID); err != nil {
			_ = os.RemoveAll(dir)
			// image.ErrFileTooLarge is an ErrInvalid.
			if errors.Is(err, image.ErrUnsupported) || errors.Is(err, image.ErrInvalid) || errors.Is(err, image.ErrTooLarge) {
				return Imported{}, fmt.Errorf("%w: %w", ErrPicture, err)
			}
			return Imported{}, fmt.Errorf("render picture: %w", err)
		}
	}
	out := Imported{ID: id, Slug: in.Slug, Title: trimmed.Title, Outcome: OutcomeCreated}
	err = db.Tx(ctx, s.conn, func(q *sqlc.Queries) error {
		row, err := q.GetCollectionBySlug(ctx, in.Slug)
		if err == nil {
			_ = os.RemoveAll(dir)
			out.ID, out.Title, out.Outcome = row.ID, row.Title, OutcomeExtended
			out.Added, err = s.extend(ctx, q, actor, row.ID, in.RecipeIDs)
			return err
		}
		if !errors.Is(err, sql.ErrNoRows) {
			return fmt.Errorf("get collection by slug %s: %w", in.Slug, err)
		}
		now := db.FormatTime(s.now())
		if err := q.InsertCollection(ctx, sqlc.InsertCollectionParams{
			ID: id, Slug: in.Slug, Title: trimmed.Title, Description: trimmed.Description,
			CreatedBy: actor.ID, CreatedAt: now, UpdatedBy: actor.ID, UpdatedAt: now,
		}); err != nil {
			return fmt.Errorf("insert collection: %w", err)
		}
		if out.Added, err = appendMembers(ctx, q, id, in.RecipeIDs); err != nil {
			return err
		}
		if pictureID == "" {
			return nil
		}
		if err := q.SetCollectionPicture(ctx, sqlc.SetCollectionPictureParams{
			ID: id, PictureID: &pictureID, PictureWidth: new(int64(w)), PictureHeight: new(int64(h)),
		}); err != nil {
			return fmt.Errorf("set collection picture: %w", err)
		}
		if f := in.Focus; f != nil {
			// Clamped by the transfer check; the columns' CHECK refuses a
			// point outside 0..1.
			if err := q.SetCollectionPictureFocus(ctx, sqlc.SetCollectionPictureFocusParams{
				ID: id, PictureFocusX: f.X, PictureFocusY: f.Y,
			}); err != nil {
				return fmt.Errorf("set collection picture focus: %w", err)
			}
		}
		return nil
	})
	if err != nil {
		_ = os.RemoveAll(dir)
		return Imported{}, err
	}
	return out, nil
}

// extend appends the recipes of ids the collection row lacks, in order, and
// says how many.
func (s *Service) extend(ctx context.Context, q *sqlc.Queries, actor user.User, id string, ids []string) (int, error) {
	if _, err := GuardEdit(ctx, q, actor, id); err != nil {
		return 0, err
	}
	added, err := appendMembers(ctx, q, id, ids)
	if err != nil || added == 0 {
		return 0, err
	}
	return added, s.touch(ctx, q, id, actor)
}

// Holding returns the ids of every collection holding at least one of
// recipeIDs, newest created first.
func (s *Service) Holding(ctx context.Context, recipeIDs []string) ([]string, error) {
	if len(recipeIDs) == 0 {
		return []string{}, nil
	}
	ids, err := s.q.ListCollectionIDsHolding(ctx, recipeIDs)
	if err != nil {
		return nil, fmt.Errorf("list collections holding recipes: %w", err)
	}
	return ids, nil
}
