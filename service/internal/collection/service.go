package collection

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"log/slog"
	"os"
	"path/filepath"
	"slices"
	"time"
	"uuid"

	"github.com/s-frei/rezepte/service/internal/db"
	"github.com/s-frei/rezepte/service/internal/db/sqlc"
	"github.com/s-frei/rezepte/service/internal/image"
	"github.com/s-frei/rezepte/service/internal/recipe"
	"github.com/s-frei/rezepte/service/internal/user"
)

// Service creates, reads, updates and deletes collections.
type Service struct {
	conn   *sql.DB
	q      *sqlc.Queries
	dir    string
	images *image.Service
	now    func() time.Time
}

// NewService returns a Service backed by conn. dir is where the pictures
// live (<dir>/<collectionId>/), inside the images directory; images renders
// them.
func NewService(conn *sql.DB, dir string, images *image.Service) *Service {
	return &Service{conn: conn, q: sqlc.New(conn), dir: dir, images: images, now: time.Now}
}

// SetClock overrides the time source. Intended for tests and the demo seed.
func (s *Service) SetClock(now func() time.Time) { s.now = now }

// reservedSlug is the frontend's route for a new collection.
const reservedSlug = "new"

// Create stores a new collection as actor, with a slug from the title that
// is numbered on collision and never changes. Errors: *recipe.BlankError for
// a blank title, ErrFull for more than MaxRecipes recipes.
func (s *Service) Create(ctx context.Context, actor user.User, in CollectionInput) (Collection, error) {
	in, err := trim(in)
	if err != nil {
		return Collection{}, err
	}
	id := uuid.NewV7().String()
	err = db.Tx(ctx, s.conn, func(q *sqlc.Queries) error {
		base := recipe.Slugify(in.Title)
		if base == "" {
			base = "collection"
		}
		taken, err := q.ListCollectionSlugsNumberedFrom(ctx, base)
		if err != nil {
			return fmt.Errorf("list slugs from %q: %w", base, err)
		}
		slug := recipe.UniqueSlug(base, append(taken, reservedSlug))
		now := db.FormatTime(s.now())
		if err := q.InsertCollection(ctx, sqlc.InsertCollectionParams{
			ID: id, Slug: slug, Title: in.Title, Description: in.Description, EditPolicy: in.EditPolicy.ToDB(),
			CreatedBy: actor.ID, CreatedAt: now, UpdatedBy: actor.ID, UpdatedAt: now,
		}); err != nil {
			return fmt.Errorf("insert collection: %w", err)
		}
		_, err = appendMembers(ctx, q, id, in.RecipeIDs)
		return err
	})
	if err != nil {
		return Collection{}, err
	}
	return s.ByID(ctx, actor, id)
}

// Update replaces the title, the description, the members and, when
// in.EditPolicy is set, the policy of the collection id; the slug stays.
// Errors: ErrNotFound, ErrEditForbidden (actor may not edit, or may not
// change the policy), ErrFull, *recipe.BlankError.
func (s *Service) Update(ctx context.Context, id string, actor user.User, in CollectionInput) (Collection, error) {
	in, err := trim(in)
	if err != nil {
		return Collection{}, err
	}
	err = db.Tx(ctx, s.conn, func(q *sqlc.Queries) error {
		row, err := GuardEdit(ctx, q, actor, id)
		if err != nil {
			return err
		}
		policy := recipe.PolicyFromDB(row.EditPolicy)
		if in.EditPolicy != "" && in.EditPolicy != policy {
			if !recipe.CanChangePolicy(actor, guarded(row)) {
				return ErrEditForbidden
			}
			policy = in.EditPolicy
		}
		if err := q.UpdateCollection(ctx, sqlc.UpdateCollectionParams{
			ID: id, Title: in.Title, Description: in.Description, EditPolicy: policy.ToDB(),
			UpdatedBy: actor.ID, UpdatedAt: db.FormatTime(s.now()),
		}); err != nil {
			return fmt.Errorf("update collection: %w", err)
		}
		if err := q.DeleteCollectionRecipes(ctx, id); err != nil {
			return fmt.Errorf("delete collection recipes: %w", err)
		}
		_, err = appendMembers(ctx, q, id, in.RecipeIDs)
		return err
	})
	if err != nil {
		return Collection{}, err
	}
	return s.ByID(ctx, actor, id)
}

// Delete removes the collection id and, after the commit, its pictures. Its
// recipes stay. Errors: ErrNotFound, ErrDeleteForbidden.
func (s *Service) Delete(ctx context.Context, id string, actor user.User) error {
	err := db.Tx(ctx, s.conn, func(q *sqlc.Queries) error {
		row, err := get(ctx, q, id)
		if err != nil {
			return err
		}
		if !recipe.CanDelete(actor, guarded(row)) {
			return ErrDeleteForbidden
		}
		if err := q.DeleteCollection(ctx, id); err != nil {
			return fmt.Errorf("delete collection %s: %w", id, err)
		}
		return nil
	})
	if err != nil {
		return err
	}
	// Best effort: the row is gone, a leftover directory is an orphan.
	if err := os.RemoveAll(filepath.Join(s.dir, id)); err != nil {
		slog.Warn("collection: remove picture dir failed", "collection", id, "err", err)
	}
	return nil
}

// GuardEdit loads the collection id inside q (a transaction) and returns its
// row when actor may edit it. Errors: ErrNotFound, ErrEditForbidden.
func GuardEdit(ctx context.Context, q *sqlc.Queries, actor user.User, id string) (sqlc.Collection, error) {
	row, err := get(ctx, q, id)
	if err != nil {
		return sqlc.Collection{}, err
	}
	locked, err := lockedByDefault(ctx, q)
	if err != nil {
		return sqlc.Collection{}, err
	}
	if !recipe.CanEdit(actor, guarded(row), locked) {
		return sqlc.Collection{}, ErrEditForbidden
	}
	return row, nil
}

// ByID loads the collection id for actor. A zero actor (the export) gets no
// Can* flags. Errors: ErrNotFound.
func (s *Service) ByID(ctx context.Context, actor user.User, id string) (Collection, error) {
	row, err := get(ctx, s.q, id)
	if err != nil {
		return Collection{}, err
	}
	return s.load(ctx, actor, row)
}

// Exists returns ErrNotFound when no collection has id, without loading its
// recipes.
func (s *Service) Exists(ctx context.Context, id string) error {
	_, err := get(ctx, s.q, id)
	return err
}

// BySlug is ByID by the collection's slug.
func (s *Service) BySlug(ctx context.Context, actor user.User, slug string) (Collection, error) {
	row, err := s.q.GetCollectionBySlug(ctx, slug)
	if errors.Is(err, sql.ErrNoRows) {
		return Collection{}, ErrNotFound
	}
	if err != nil {
		return Collection{}, fmt.Errorf("get collection by slug %s: %w", slug, err)
	}
	return s.load(ctx, actor, row)
}

func (s *Service) load(ctx context.Context, actor user.User, row sqlc.Collection) (Collection, error) {
	members, err := s.q.ListCollectionRecipes(ctx, row.ID)
	if err != nil {
		return Collection{}, fmt.Errorf("list collection recipes: %w", err)
	}
	recipes := make([]CollectionRecipe, len(members))
	for i, m := range members {
		recipes[i] = toRecipe(m.ID, m.Slug, m.Title, m.CoverImageID, m.CoverWidth, m.CoverHeight, m.CoverFocusX, m.CoverFocusY)
	}
	people, err := s.q.ListAuthorsForIDs(ctx, []string{row.CreatedBy, row.UpdatedBy})
	if err != nil {
		return Collection{}, fmt.Errorf("list collection people: %w", err)
	}
	person := func(id string) recipe.Person {
		for _, p := range people {
			if p.ID == id {
				return recipe.Person{ID: p.ID, Username: p.Username, DisplayName: p.DisplayName, Color: p.Color, AvatarID: p.AvatarID}
			}
		}
		return recipe.Person{ID: id}
	}
	created, err := db.ParseTime(row.CreatedAt)
	if err != nil {
		return Collection{}, err
	}
	updated, err := db.ParseTime(row.UpdatedAt)
	if err != nil {
		return Collection{}, err
	}
	byDefault, err := lockedByDefault(ctx, s.q)
	if err != nil {
		return Collection{}, err
	}
	g := guarded(row)
	c := Collection{
		ID: row.ID, Slug: row.Slug, Title: row.Title, Description: row.Description,
		EditPolicy:  g.Policy,
		Locked:      recipe.Locked(g, byDefault),
		Picture:     recipe.PictureOf(row.PictureID, row.PictureWidth, row.PictureHeight, row.PictureFocusX, row.PictureFocusY),
		RecipeCount: len(recipes),
		Recipes:     recipes,
		CreatedAt:   created,
		CreatedBy:   person(row.CreatedBy),
		UpdatedAt:   updated,
		UpdatedBy:   person(row.UpdatedBy),
	}
	if actor.ID != "" {
		c.CanEdit = recipe.CanEdit(actor, g, byDefault)
		c.CanDelete = recipe.CanDelete(actor, g)
		c.CanChangePolicy = recipe.CanChangePolicy(actor, g)
	}
	return c, nil
}

func get(ctx context.Context, q *sqlc.Queries, id string) (sqlc.Collection, error) {
	row, err := q.GetCollection(ctx, id)
	if errors.Is(err, sql.ErrNoRows) {
		return sqlc.Collection{}, ErrNotFound
	}
	if err != nil {
		return sqlc.Collection{}, fmt.Errorf("get collection %s: %w", id, err)
	}
	return row, nil
}

func guarded(row sqlc.Collection) recipe.Guarded {
	return recipe.Guarded{CreatedBy: row.CreatedBy, Policy: recipe.PolicyFromDB(row.EditPolicy)}
}

func lockedByDefault(ctx context.Context, q *sqlc.Queries) (bool, error) {
	s, err := q.GetInstanceSettings(ctx)
	if err != nil {
		return false, fmt.Errorf("get instance settings: %w", err)
	}
	return s.CollectionsLockedByDefault, nil
}

// trim trims the title and description and refuses a blank title, as the
// recipe service does.
func trim(in CollectionInput) (CollectionInput, error) {
	if in.Title = recipe.TrimText(in.Title); in.Title == "" {
		return in, &recipe.BlankError{Where: "body.title"}
	}
	in.Description = recipe.TrimText(in.Description)
	return in, nil
}

// appendMembers adds the recipes of ids to the collection id at the end, in
// order, dropping those it holds and ids no recipe has, and says how many it
// added. More than MaxRecipes afterwards is ErrFull, for the caller's
// transaction to roll back: MCP and the import reach here without huma's
// maxItems, and counting last lets a full collection take a member again.
func appendMembers(ctx context.Context, q *sqlc.Queries, id string, ids []string) (added int, err error) {
	existing, err := q.ExistingRecipeIDs(ctx, ids)
	if err != nil {
		return 0, fmt.Errorf("check recipe ids: %w", err)
	}
	last, err := q.MaxCollectionPosition(ctx, id)
	if err != nil {
		return 0, fmt.Errorf("max position: %w", err)
	}
	for _, r := range ids {
		if !slices.Contains(existing, r) {
			continue
		}
		n, err := q.InsertCollectionRecipe(ctx, sqlc.InsertCollectionRecipeParams{CollectionID: id, RecipeID: r, Position: last + 1})
		if err != nil {
			return 0, fmt.Errorf("insert collection recipe: %w", err)
		}
		if n > 0 {
			last++
			added++
		}
	}
	if added == 0 {
		return 0, nil
	}
	count, err := q.CountCollectionRecipes(ctx, id)
	if err != nil {
		return 0, fmt.Errorf("count collection recipes: %w", err)
	}
	if count > MaxRecipes {
		return 0, ErrFull
	}
	return added, nil
}

// UnknownRecipes returns the ids no recipe has, in their order. Create and
// Update drop those; MCP asks first, since a model that sends slugs would
// otherwise empty a collection and hear of a success.
func (s *Service) UnknownRecipes(ctx context.Context, ids []string) ([]string, error) {
	existing, err := s.q.ExistingRecipeIDs(ctx, ids)
	if err != nil {
		return nil, fmt.Errorf("check recipe ids: %w", err)
	}
	return slices.DeleteFunc(slices.Clone(ids), func(id string) bool { return slices.Contains(existing, id) }), nil
}

func toRecipe(id, slug, title string, cover *string, w, h *int64, fx, fy *float64) CollectionRecipe {
	return CollectionRecipe{
		ID: id, Slug: slug, Title: title, CoverImageID: cover,
		CoverWidth: db.Conv[int](w), CoverHeight: db.Conv[int](h),
		CoverFocus: recipe.FocusOf(fx, fy),
	}
}
