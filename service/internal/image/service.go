package image

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"
	"time"
	"uuid"

	"github.com/s-frei/rezepte/service/internal/db"
	"github.com/s-frei/rezepte/service/internal/db/sqlc"
	"github.com/s-frei/rezepte/service/internal/recipe"
	"github.com/s-frei/rezepte/service/internal/user"
)

// MaxUploadBytes caps an upload body; the handler enforces it on the wire,
// the service reads at most this much so a bug there cannot exhaust memory.
const MaxUploadBytes = 10 << 20

// variantSuffixes maps the public variant names to file name suffixes.
var variantSuffixes = map[string]string{"original": "", "detail": "_detail", "thumb": "_thumb"}

// Service stores and serves recipe images.
type Service struct {
	conn *sql.DB
	q    *sqlc.Queries
	dir  string
	now  func() time.Time
	// decodeSlots is a counting semaphore around the only expensive part
	// of an upload. Everything else (the queries, the 10 MiB body) is
	// cheap, but a decoded image costs up to maxPixels x 4 bytes and the
	// resize allocates another one, so unbounded concurrency would let a
	// handful of clients exhaust memory. Buffered to concurrentDecodes;
	// the rest of an upload runs outside it.
	decodeSlots chan struct{}
}

// NewService returns a Service writing files below dir (one subdirectory
// per recipe id).
func NewService(conn *sql.DB, dir string) *Service {
	return &Service{
		conn:        conn,
		q:           sqlc.New(conn),
		dir:         dir,
		now:         time.Now,
		decodeSlots: make(chan struct{}, concurrentDecodes),
	}
}

// SetClock overrides the time source. Intended for tests and the demo seed.
func (s *Service) SetClock(now func() time.Time) { s.now = now }

// readUpload reads r whole, at most MaxUploadBytes of it. Errors:
// ErrFileTooLarge.
func readUpload(r io.Reader) ([]byte, error) {
	data, err := io.ReadAll(io.LimitReader(r, MaxUploadBytes+1))
	if err != nil {
		return nil, fmt.Errorf("read upload: %w", err)
	}
	if len(data) > MaxUploadBytes {
		return nil, ErrFileTooLarge
	}
	return data, nil
}

// Upload decodes the image in r, writes its variants and records it as the
// last image of recipeID. When the recipe has no cover yet, the new image
// becomes its cover. actor is recorded as the recipe's editor, since the
// upload moves its updated_at; the edit rule is checked before the body is
// read and again inside the transaction. Errors: ErrNotFound (recipe),
// recipe.ErrEditForbidden, ErrUnsupported, ErrInvalid, ErrTooLarge,
// ErrTooMany.
func (s *Service) Upload(ctx context.Context, recipeID string, actor user.User, r io.Reader) (recipe.Image, error) {
	if !IsID(recipeID) {
		return recipe.Image{}, ErrNotFound
	}
	// Cheap checks before decoding a possibly 10 MiB body.
	if _, err := guard(ctx, s.q, actor, recipeID); err != nil {
		return recipe.Image{}, err
	}
	if n, err := s.q.CountImagesByRecipe(ctx, recipeID); err != nil {
		return recipe.Image{}, fmt.Errorf("count images: %w", err)
	} else if n >= maxImages {
		return recipe.Image{}, ErrTooMany
	}
	data, err := readUpload(r)
	if err != nil {
		return recipe.Image{}, err
	}
	id := uuid.NewV7().String()
	recipeDir := filepath.Join(s.dir, recipeID)
	w, err := s.render(ctx, data, recipeDir, id)
	if err != nil {
		return recipe.Image{}, err
	}

	var out recipe.Image
	err = db.Tx(ctx, s.conn, func(q *sqlc.Queries) error {
		row, err := guard(ctx, q, actor, recipeID)
		if err != nil {
			return err
		}
		out, err = s.insertRecipeImage(ctx, q, row, actor.ID, id, int64(w.Width), int64(w.Height), w.Size)
		return err
	})
	if err != nil {
		RemoveRendered(recipeDir, id)
		return recipe.Image{}, err
	}
	return out, nil
}

// insertRecipeImage records the rendered files of image id as the last photo
// of row, its cover when it has none, with actorID as the recipe's editor.
// Errors: ErrTooMany.
func (s *Service) insertRecipeImage(ctx context.Context, q *sqlc.Queries, row sqlc.Recipe, actorID, id string, width, height, size int64) (recipe.Image, error) {
	n, err := q.CountImagesByRecipe(ctx, row.ID)
	if err != nil {
		return recipe.Image{}, fmt.Errorf("count images: %w", err)
	}
	if n >= maxImages {
		return recipe.Image{}, ErrTooMany
	}
	pos, err := q.NextImagePosition(ctx, row.ID)
	if err != nil {
		return recipe.Image{}, fmt.Errorf("next position: %w", err)
	}
	now := db.FormatTime(s.now())
	inserted, err := q.InsertImage(ctx, sqlc.InsertImageParams{
		ID: id, RecipeID: row.ID, Filename: id + ".jpg",
		Width: width, Height: height, SizeBytes: size,
		Position: pos, CreatedAt: now,
	})
	if err != nil {
		return recipe.Image{}, fmt.Errorf("insert image: %w", err)
	}
	if row.CoverImageID == nil {
		if err := q.SetRecipeCover(ctx, sqlc.SetRecipeCoverParams{CoverImageID: &id, UpdatedBy: actorID, UpdatedAt: now, ID: row.ID}); err != nil {
			return recipe.Image{}, fmt.Errorf("set cover: %w", err)
		}
	} else if err := q.TouchRecipe(ctx, sqlc.TouchRecipeParams{UpdatedBy: actorID, UpdatedAt: now, ID: row.ID}); err != nil {
		return recipe.Image{}, fmt.Errorf("touch recipe: %w", err)
	}
	return recipe.ToImage(inserted)
}

// guard runs recipe.GuardEdit and translates its not-found into this
// package's ErrNotFound, which the handler already maps to 404.
func guard(ctx context.Context, q *sqlc.Queries, actor user.User, recipeID string) (sqlc.Recipe, error) {
	row, err := recipe.GuardEdit(ctx, q, actor, recipeID)
	if errors.Is(err, recipe.ErrNotFound) {
		return sqlc.Recipe{}, ErrNotFound
	}
	return row, err
}

// render decodes data and writes the variants of id into recipeDir while
// holding one of the decodeSlots, so at most concurrentDecodes uploads are
// ever decoding or resizing at the same time. A client that gives up while
// queued releases its place through ctx.
func (s *Service) render(ctx context.Context, data []byte, recipeDir, id string) (written, error) {
	select {
	case s.decodeSlots <- struct{}{}:
	case <-ctx.Done():
		return written{}, fmt.Errorf("wait for decode slot: %w", ctx.Err())
	}
	defer func() { <-s.decodeSlots }()

	img, err := decode(data)
	if err != nil {
		return written{}, err
	}
	return writeVariants(recipeDir, id, img)
}

// RenderInto renders the upload in r as the three variants a recipe photo
// gets, <dir>/<id>{,_detail,_thumb}.jpg, for a package that keeps its own
// pictures (collections), as RenderAvatar does for avatars. It reads at most
// MaxUploadBytes. Errors: ErrFileTooLarge, ErrUnsupported, ErrInvalid,
// ErrTooLarge.
func (s *Service) RenderInto(ctx context.Context, r io.Reader, dir, id string) (width, height int, err error) {
	data, err := readUpload(r)
	if err != nil {
		return 0, 0, err
	}
	w, err := s.render(ctx, data, dir, id)
	if err != nil {
		return 0, 0, err
	}
	return w.Width, w.Height, nil
}

// Delete removes imageID from recipeID: the row, then (after commit) the
// files. If it was the cover, the first remaining image by position takes
// over, or the cover is cleared. Remaining positions are renumbered 0..n-1.
// actor is recorded as the recipe's editor. Errors: ErrNotFound,
// recipe.ErrEditForbidden.
func (s *Service) Delete(ctx context.Context, recipeID, imageID string, actor user.User) error {
	if !IsID(recipeID) || !IsID(imageID) {
		return ErrNotFound
	}
	err := db.Tx(ctx, s.conn, func(q *sqlc.Queries) error {
		row, err := guard(ctx, q, actor, recipeID)
		if err != nil {
			return err
		}
		n, err := q.DeleteImage(ctx, sqlc.DeleteImageParams{RecipeID: recipeID, ID: imageID})
		if err != nil {
			return fmt.Errorf("delete image: %w", err)
		}
		if n == 0 {
			return ErrNotFound
		}
		rest, err := q.ListImagesByRecipe(ctx, recipeID)
		if err != nil {
			return fmt.Errorf("list images: %w", err)
		}
		if err := renumber(ctx, q, recipeID, rest); err != nil {
			return err
		}
		now := db.FormatTime(s.now())
		if row.CoverImageID != nil && *row.CoverImageID == imageID {
			var cover *string
			if len(rest) > 0 {
				cover = &rest[0].ID
			}
			if err := q.SetRecipeCover(ctx, sqlc.SetRecipeCoverParams{CoverImageID: cover, UpdatedBy: actor.ID, UpdatedAt: now, ID: recipeID}); err != nil {
				return fmt.Errorf("set cover: %w", err)
			}
			return nil
		}
		if err := q.TouchRecipe(ctx, sqlc.TouchRecipeParams{UpdatedBy: actor.ID, UpdatedAt: now, ID: recipeID}); err != nil {
			return fmt.Errorf("touch recipe: %w", err)
		}
		return nil
	})
	if err != nil {
		return err
	}
	RemoveRendered(filepath.Join(s.dir, recipeID), imageID)
	return nil
}

// Reorder assigns positions 0..n-1 following ids, which must name every
// image of recipeID exactly once (ErrBadOrder otherwise), and returns the
// images in their new order. actor is recorded as the recipe's editor.
// Errors: ErrNotFound, recipe.ErrEditForbidden, ErrBadOrder.
func (s *Service) Reorder(ctx context.Context, recipeID string, actor user.User, ids []string) ([]recipe.Image, error) {
	if !IsID(recipeID) {
		return nil, ErrNotFound
	}
	var out []recipe.Image
	err := db.Tx(ctx, s.conn, func(q *sqlc.Queries) error {
		if _, err := guard(ctx, q, actor, recipeID); err != nil {
			return err
		}
		current, err := q.ListImagesByRecipe(ctx, recipeID)
		if err != nil {
			return fmt.Errorf("list images: %w", err)
		}
		out, err = s.order(ctx, q, actor, recipeID, current, ids)
		return err
	})
	if err != nil {
		return nil, err
	}
	return out, nil
}

// SetCover makes imageID the cover of recipeID: it moves it to the front,
// like Reorder. The image must belong to the recipe (ErrNotFound
// otherwise). actor is recorded as the recipe's editor. Errors:
// ErrNotFound, recipe.ErrEditForbidden.
func (s *Service) SetCover(ctx context.Context, recipeID, imageID string, actor user.User) error {
	if !IsID(recipeID) || !IsID(imageID) {
		return ErrNotFound
	}
	return db.Tx(ctx, s.conn, func(q *sqlc.Queries) error {
		if _, err := guard(ctx, q, actor, recipeID); err != nil {
			return err
		}
		current, err := q.ListImagesByRecipe(ctx, recipeID)
		if err != nil {
			return fmt.Errorf("list images: %w", err)
		}
		ids := []string{imageID}
		for _, im := range current {
			if im.ID != imageID {
				ids = append(ids, im.ID)
			}
		}
		// Nothing was left out: imageID is not one of the recipe's.
		if len(ids) > len(current) {
			return ErrNotFound
		}
		_, err = s.order(ctx, q, actor, recipeID, current, ids)
		return err
	})
}

// order puts current, the recipe's images, in the order of ids, which must
// name each of them once (ErrBadOrder otherwise), and makes the first the
// cover. actor is recorded as the recipe's editor.
func (s *Service) order(ctx context.Context, q *sqlc.Queries, actor user.User, recipeID string, current []sqlc.Image, ids []string) ([]recipe.Image, error) {
	byID := make(map[string]sqlc.Image, len(current))
	for _, im := range current {
		byID[im.ID] = im
	}
	if len(ids) != len(current) {
		return nil, ErrBadOrder
	}
	ordered := make([]sqlc.Image, 0, len(ids))
	seen := make(map[string]bool, len(ids))
	for _, id := range ids {
		im, ok := byID[id]
		if !ok || seen[id] {
			return nil, ErrBadOrder
		}
		seen[id] = true
		ordered = append(ordered, im)
	}
	if err := renumber(ctx, q, recipeID, ordered); err != nil {
		return nil, err
	}
	// The cover is always the first photo; SetRecipeCover also records the editor.
	now := db.FormatTime(s.now())
	if len(ordered) == 0 {
		if err := q.TouchRecipe(ctx, sqlc.TouchRecipeParams{UpdatedBy: actor.ID, UpdatedAt: now, ID: recipeID}); err != nil {
			return nil, fmt.Errorf("touch recipe: %w", err)
		}
	} else if err := q.SetRecipeCover(ctx, sqlc.SetRecipeCoverParams{CoverImageID: &ordered[0].ID, UpdatedBy: actor.ID, UpdatedAt: now, ID: recipeID}); err != nil {
		return nil, fmt.Errorf("set cover: %w", err)
	}
	out := make([]recipe.Image, len(ordered))
	for i, im := range ordered {
		im.Position = int64(i)
		var err error
		if out[i], err = recipe.ToImage(im); err != nil {
			return nil, err
		}
	}
	return out, nil
}

// SetFocus stores f as the focus point of imageID, which must be one of
// recipeID's photos (ErrNotFound otherwise), and returns the photo. actor
// is recorded as the recipe's editor. Errors: ErrNotFound,
// recipe.ErrEditForbidden.
func (s *Service) SetFocus(ctx context.Context, recipeID, imageID string, actor user.User, f recipe.ImageFocus) (recipe.Image, error) {
	if !IsID(recipeID) || !IsID(imageID) {
		return recipe.Image{}, ErrNotFound
	}
	var out recipe.Image
	err := db.Tx(ctx, s.conn, func(q *sqlc.Queries) error {
		if _, err := guard(ctx, q, actor, recipeID); err != nil {
			return err
		}
		n, err := q.UpdateImageFocus(ctx, sqlc.UpdateImageFocusParams{FocusX: f.X, FocusY: f.Y, RecipeID: recipeID, ID: imageID})
		if err != nil {
			return fmt.Errorf("update focus: %w", err)
		}
		if n == 0 {
			return ErrNotFound
		}
		if err := q.TouchRecipe(ctx, sqlc.TouchRecipeParams{UpdatedBy: actor.ID, UpdatedAt: db.FormatTime(s.now()), ID: recipeID}); err != nil {
			return fmt.Errorf("touch recipe: %w", err)
		}
		im, err := q.GetImage(ctx, sqlc.GetImageParams{RecipeID: recipeID, ID: imageID})
		if err != nil {
			return fmt.Errorf("get image: %w", err)
		}
		out, err = recipe.ToImage(im)
		return err
	})
	if err != nil {
		return recipe.Image{}, err
	}
	return out, nil
}

// Open returns the file of one variant ("thumb", "detail" or "original")
// for reading. Unknown variants, malformed ids and missing files are all
// ErrNotFound; ids are checked against the UUID alphabet so no path
// component can escape the image directory.
func (s *Service) Open(recipeID, imageID, variant string) (*os.File, error) {
	if !IsID(recipeID) {
		return nil, ErrNotFound
	}
	return OpenRendered(filepath.Join(s.dir, recipeID), imageID, variant)
}

// OpenRendered is Open for the variants RenderInto wrote into dir: an
// unknown variant, an id that is not a UUID and a missing file are all
// ErrNotFound.
func OpenRendered(dir, id, variant string) (*os.File, error) {
	suffix, ok := variantSuffixes[variant]
	if !ok || !IsID(id) {
		return nil, ErrNotFound
	}
	f, err := os.Open(filepath.Join(dir, id+suffix+".jpg"))
	if errors.Is(err, os.ErrNotExist) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, fmt.Errorf("open image: %w", err)
	}
	return f, nil
}

// renumber writes positions 0..n-1 onto images in slice order.
func renumber(ctx context.Context, q *sqlc.Queries, recipeID string, images []sqlc.Image) error {
	for i, im := range images {
		if int(im.Position) == i {
			continue
		}
		if err := q.UpdateImagePosition(ctx, sqlc.UpdateImagePositionParams{Position: int64(i), RecipeID: recipeID, ID: im.ID}); err != nil {
			return fmt.Errorf("update position: %w", err)
		}
	}
	return nil
}

// RemoveRendered deletes every variant of imageID in recipeDir; missing
// files are fine.
func RemoveRendered(recipeDir, imageID string) {
	for _, v := range variants {
		_ = os.Remove(filepath.Join(recipeDir, imageID+v.suffix+".jpg"))
	}
}

// IsID accepts the canonical 36-character UUID spelling and nothing else.
// uuid.Parse also takes the braced, URN and dashless forms and upper case,
// which the length and the lower-case check rule out.
func IsID(s string) bool {
	_, err := uuid.Parse(s)
	return err == nil && len(s) == 36 && s == strings.ToLower(s)
}
