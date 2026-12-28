package recipe

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"time"
	"unicode"
	"uuid"

	"github.com/s-frei/rezepte/service/internal/db"
	"github.com/s-frei/rezepte/service/internal/db/sqlc"
	"github.com/s-frei/rezepte/service/internal/user"
)

// Service creates, updates, deletes and loads recipes, keeping slugs, tags
// and the full-text search index consistent with the stored documents.
type Service struct {
	conn     *sql.DB
	q        *sqlc.Queries
	now      func() time.Time
	imageDir string // "" disables image directory cleanup on Delete
	notifier CommentNotifier
	tasty    TastyNotifier
	public   PublicLookup
	// names is what IngredientSuggestions keeps between saves.
	names struct {
		sync.Mutex
		all     suggestionNames
		version int
	}
}

// NewService returns a Service backed by conn. imageDir tells Delete where
// recipe image directories live (<dir>/<recipeId>) so it can remove them
// after the recipe row is gone; "" disables that cleanup.
func NewService(conn *sql.DB, imageDir string) *Service {
	return &Service{conn: conn, q: sqlc.New(conn), now: time.Now, imageDir: imageDir}
}

// CommentNotifier hears of every comment added, after it was committed.
type CommentNotifier interface {
	CommentAdded(ctx context.Context, recipeID string, commentID int64)
}

// SetCommentNotifier hands every added comment to n; nil (the default) is off.
func (s *Service) SetCommentNotifier(n CommentNotifier) { s.notifier = n }

// TastyNotifier hears of every new tasty mark, after it was stored; not of
// a mark that existed already, nor of one cleared.
type TastyNotifier interface {
	TastyMarked(ctx context.Context, userID, recipeID string)
}

// SetTastyNotifier hands every new tasty mark to n; nil (the default) is off.
func (s *Service) SetTastyNotifier(n TastyNotifier) { s.tasty = n }

// PublicLookup reports which of the recipes a public link serves right now,
// so not by one that is paused, limited or expired.
type PublicLookup func(ctx context.Context, recipeIDs []string) (map[string]bool, error)

// SetPublicLookup tells recipes whether they are public; with nil (the
// default) none is.
func (s *Service) SetPublicLookup(f PublicLookup) { s.public = f }

// publicOf reports whether a public link serves the recipe id, and which of
// its direct users, usedIn, one serves: a public page unfolds one level.
func (s *Service) publicOf(ctx context.Context, id string, usedIn []Ref) (public bool, through []Ref, err error) {
	through = []Ref{}
	if s.public == nil {
		return false, through, nil
	}
	ids := make([]string, len(usedIn), len(usedIn)+1)
	for i, r := range usedIn {
		ids[i] = r.ID
	}
	serving, err := s.public(ctx, append(ids, id))
	if err != nil {
		return false, nil, fmt.Errorf("look up public recipes: %w", err)
	}
	for _, r := range usedIn {
		if serving[r.ID] {
			through = append(through, r)
		}
	}
	return serving[id], through, nil
}

// SetClock overrides the time source. Intended for tests and the demo seed.
func (s *Service) SetClock(now func() time.Time) { s.now = now }

// Create stores a new recipe as createdBy, assigning it a slug derived from
// the title (numbered on collision), and indexes it for search. It announces
// nothing: archive import and the demo seed create through it.
func (s *Service) Create(ctx context.Context, createdBy string, in Input) (Recipe, error) {
	return s.create(ctx, createdBy, in, false)
}

// CreateAnnounced is Create for a recipe a person adds through the app, the
// API or MCP: it also queues the recipe for the daily digest, in the same
// transaction.
func (s *Service) CreateAnnounced(ctx context.Context, createdBy string, in Input) (Recipe, error) {
	return s.create(ctx, createdBy, in, true)
}

func (s *Service) create(ctx context.Context, createdBy string, in Input, announce bool) (Recipe, error) {
	in, err := trimInput(in)
	if err != nil {
		return Recipe{}, err
	}
	tags := NormalizeTags(in.Tags)
	targets, err := resolveRefs(in.IngredientGroups, in.Steps)
	if err != nil {
		return Recipe{}, err
	}
	if err := ValidateLinks(in.IngredientGroups); err != nil {
		return Recipe{}, err
	}
	if err := ValidatePhotos(in.Steps, nil); err != nil {
		return Recipe{}, err
	}
	var id string
	err = db.Tx(ctx, s.conn, func(q *sqlc.Queries) error {
		base := Slugify(in.Title)
		if base == "" {
			base = "recipe"
		}
		if err := checkLinks(ctx, q, "", in.IngredientGroups); err != nil {
			return err
		}
		slug, err := freeSlug(ctx, q, base)
		if err != nil {
			return err
		}
		id = uuid.NewV7().String()
		now := db.FormatTime(s.now())
		if _, err := q.InsertRecipe(ctx, sqlc.InsertRecipeParams{
			ID:              id,
			Slug:            slug,
			Title:           in.Title,
			Description:     in.Description,
			Servings:        int64(in.Servings),
			PrepMinutes:     db.Conv[int64](in.PrepMinutes),
			CookMinutes:     db.Conv[int64](in.CookMinutes),
			SourceUrl:       in.SourceURL,
			SourceName:      nonEmpty(trimmed(in.SourceName)),
			CreatedBy:       createdBy,
			CreatedAt:       now,
			UpdatedBy:       createdBy,
			UpdatedAt:       now,
			EditPolicy:      in.EditPolicy.ToDB(),
			AnnouncePending: announce,
		}); err != nil {
			return fmt.Errorf("insert recipe: %w", err)
		}
		if err := writeChildren(ctx, q, id, in, targets); err != nil {
			return err
		}
		if err := writeTags(ctx, q, id, tags); err != nil {
			return err
		}
		return reindex(ctx, q, id, in, tags)
	})
	if err != nil {
		return Recipe{}, err
	}
	s.namesChanged()
	return s.ByID(ctx, id)
}

// Update replaces every editable field of the recipe id - title,
// description, servings, prep and cook minutes, source URL and name, edit policy -
// along with all its child rows (ingredient groups, ingredients, steps,
// tags), keeping its slug and creation metadata. An empty in.EditPolicy
// keeps the stored policy. actor is recorded as the editor. Errors:
// ErrNotFound, ErrEditForbidden (actor may not edit, or may not change the
// policy).
func (s *Service) Update(ctx context.Context, id string, actor user.User, in Input) (Recipe, error) {
	in, err := trimInput(in)
	if err != nil {
		return Recipe{}, err
	}
	tags := NormalizeTags(in.Tags)
	targets, err := resolveRefs(in.IngredientGroups, in.Steps)
	if err != nil {
		return Recipe{}, err
	}
	if err := ValidateLinks(in.IngredientGroups); err != nil {
		return Recipe{}, err
	}
	err = db.Tx(ctx, s.conn, func(q *sqlc.Queries) error {
		row, err := GuardEdit(ctx, q, actor, id)
		if err != nil {
			return err
		}
		imgs, err := q.ListImagesByRecipe(ctx, id)
		if err != nil {
			return fmt.Errorf("list images: %w", err)
		}
		imageIDs := make(map[string]struct{}, len(imgs))
		for _, im := range imgs {
			imageIDs[im.ID] = struct{}{}
		}
		if in.Steps, err = dropDeletedPhotos(ctx, q, in.Steps, imageIDs); err != nil {
			return err
		}
		if err := ValidatePhotos(in.Steps, imageIDs); err != nil {
			return err
		}
		if err := checkLinks(ctx, q, id, in.IngredientGroups); err != nil {
			return err
		}
		policy := PolicyFromDB(row.EditPolicy)
		if in.EditPolicy != "" && in.EditPolicy != policy {
			if !CanChangePolicy(actor, guarded(row)) {
				return ErrEditForbidden
			}
			policy = in.EditPolicy
		}
		now := db.FormatTime(s.now())
		if _, err := q.UpdateRecipe(ctx, sqlc.UpdateRecipeParams{
			ID:          id,
			Title:       in.Title,
			Description: in.Description,
			Servings:    int64(in.Servings),
			PrepMinutes: db.Conv[int64](in.PrepMinutes),
			CookMinutes: db.Conv[int64](in.CookMinutes),
			SourceUrl:   in.SourceURL,
			SourceName:  nonEmpty(trimmed(in.SourceName)),
			UpdatedBy:   actor.ID,
			UpdatedAt:   now,
			EditPolicy:  policy.ToDB(),
		}); err != nil {
			return fmt.Errorf("update recipe: %w", err)
		}
		if err := q.DeleteIngredientGroupsByRecipe(ctx, id); err != nil {
			return fmt.Errorf("delete ingredient groups: %w", err)
		}
		if err := q.DeleteStepsByRecipe(ctx, id); err != nil {
			return fmt.Errorf("delete steps: %w", err)
		}
		if err := q.DeleteRecipeTags(ctx, id); err != nil {
			return fmt.Errorf("delete recipe tags: %w", err)
		}
		if err := writeChildren(ctx, q, id, in, targets); err != nil {
			return err
		}
		if err := writeTags(ctx, q, id, tags); err != nil {
			return err
		}
		if err := q.DeleteOrphanTags(ctx); err != nil {
			return fmt.Errorf("delete orphan tags: %w", err)
		}
		return reindex(ctx, q, id, in, tags)
	})
	if err != nil {
		return Recipe{}, err
	}
	s.namesChanged()
	return s.ByID(ctx, id)
}

// Delete removes the recipe id and all of its children (via ON DELETE
// CASCADE), drops it from the search index and prunes tags left orphaned by
// the deletion. Only actor's own recipes, or any as an admin. Errors:
// ErrNotFound, ErrDeleteForbidden.
func (s *Service) Delete(ctx context.Context, id string, actor user.User) error {
	err := db.Tx(ctx, s.conn, func(q *sqlc.Queries) error {
		row, err := q.GetRecipe(ctx, id)
		if errors.Is(err, sql.ErrNoRows) {
			return ErrNotFound
		}
		if err != nil {
			return fmt.Errorf("get recipe %s: %w", id, err)
		}
		if !CanDelete(actor, guarded(row)) {
			return ErrDeleteForbidden
		}
		rowid, err := q.GetRecipeRowID(ctx, id)
		if errors.Is(err, sql.ErrNoRows) {
			return ErrNotFound
		}
		if err != nil {
			return fmt.Errorf("get recipe rowid %s: %w", id, err)
		}
		if err := keepTitle(ctx, q, row); err != nil {
			return err
		}
		n, err := q.DeleteRecipe(ctx, id)
		if err != nil {
			return fmt.Errorf("delete recipe %s: %w", id, err)
		}
		if n == 0 {
			return ErrNotFound
		}
		if err := q.DeleteFTS(ctx, rowid); err != nil {
			return fmt.Errorf("delete fts: %w", err)
		}
		return q.DeleteOrphanTags(ctx)
	})
	if err != nil {
		return err
	}
	s.namesChanged()
	if s.imageDir != "" {
		// Best effort: the rows are gone (and with them every reference to
		// the files); a leftover directory is an orphan, not an inconsistency.
		if err := os.RemoveAll(filepath.Join(s.imageDir, id)); err != nil {
			slog.Warn("recipe: remove image dir failed", "recipe", id, "err", err)
		}
	}
	return nil
}

// GuardEdit loads recipeID inside q (a transaction, or the plain queries for
// a cheap pre-check) and returns its row when actor may edit it. Errors:
// ErrNotFound, ErrEditForbidden. The image service calls it too, so the
// rule lives in one place.
func GuardEdit(ctx context.Context, q *sqlc.Queries, actor user.User, recipeID string) (sqlc.Recipe, error) {
	row, err := q.GetRecipe(ctx, recipeID)
	if errors.Is(err, sql.ErrNoRows) {
		return sqlc.Recipe{}, ErrNotFound
	}
	if err != nil {
		return sqlc.Recipe{}, fmt.Errorf("get recipe %s: %w", recipeID, err)
	}
	locked, err := lockedByDefault(ctx, q)
	if err != nil {
		return sqlc.Recipe{}, err
	}
	if !CanEdit(actor, guarded(row), locked) {
		return sqlc.Recipe{}, ErrEditForbidden
	}
	return row, nil
}

func guarded(row sqlc.Recipe) Guarded {
	return Guarded{CreatedBy: row.CreatedBy, Policy: PolicyFromDB(row.EditPolicy)}
}

func lockedByDefault(ctx context.Context, q *sqlc.Queries) (bool, error) {
	s, err := q.GetInstanceSettings(ctx)
	if err != nil {
		return false, fmt.Errorf("get instance settings: %w", err)
	}
	return s.RecipesLockedByDefault, nil
}

// FillCaller sets r's caller-dependent fields for actor: the favorite star,
// actor's own tasty mark and, through FillAccess, what actor may do. REST
// and MCP both call it after loading a recipe, with the caller they
// resolved from the request - never one the request names.
func (s *Service) FillCaller(ctx context.Context, actor user.User, r *Recipe) error {
	fav, err := s.IsFavorite(ctx, actor.ID, r.ID)
	if err != nil {
		return fmt.Errorf("read favorite: %w", err)
	}
	r.Favorite = fav
	tasty, err := s.IsTasty(ctx, actor.ID, r.ID)
	if err != nil {
		return fmt.Errorf("read tasty: %w", err)
	}
	r.Tasty = tasty
	if err := s.FillAccess(ctx, actor, r); err != nil {
		return fmt.Errorf("fill access: %w", err)
	}
	return nil
}

// FillAccess sets r's Locked and Can* fields for actor. It reads the
// instance-wide default on every call, so a switch by the owner shows at once.
func (s *Service) FillAccess(ctx context.Context, actor user.User, r *Recipe) error {
	locked, err := lockedByDefault(ctx, s.q)
	if err != nil {
		return err
	}
	g := Guarded{CreatedBy: r.CreatedBy.ID, Policy: r.EditPolicy}
	r.Locked = Locked(g, locked)
	r.CanEdit = CanEdit(actor, g, locked)
	r.CanDelete = CanDelete(actor, g)
	r.CanChangePolicy = CanChangePolicy(actor, g)
	return nil
}

// row reads a recipe's own row, or ErrNotFound when no such recipe exists.
func (s *Service) row(ctx context.Context, id string) (sqlc.Recipe, error) {
	row, err := s.q.GetRecipe(ctx, id)
	if errors.Is(err, sql.ErrNoRows) {
		return row, ErrNotFound
	}
	if err != nil {
		return row, fmt.Errorf("get recipe %s: %w", id, err)
	}
	return row, nil
}

// ByID loads a recipe by id. It returns ErrNotFound when no such recipe
// exists.
func (s *Service) ByID(ctx context.Context, id string) (Recipe, error) {
	row, err := s.row(ctx, id)
	if err != nil {
		return Recipe{}, err
	}
	return s.load(ctx, row)
}

// IDOf resolves a recipe named by its id or, with id empty, by its slug to
// its id, without loading it. It returns ErrNotFound when no such recipe
// exists.
func (s *Service) IDOf(ctx context.Context, id, slug string) (string, error) {
	get, key := s.q.GetRecipe, id
	if id == "" {
		get, key = s.q.GetRecipeBySlug, slug
	}
	row, err := get(ctx, key)
	if errors.Is(err, sql.ErrNoRows) {
		return "", ErrNotFound
	}
	if err != nil {
		return "", fmt.Errorf("get recipe %s: %w", key, err)
	}
	return row.ID, nil
}

// PageByID loads what a public page shows of a recipe, by id: its content and
// that of the recipes it links. Whatever is about the instance stays empty:
// people, marks, collections, links' names and which recipes use it. It
// returns ErrNotFound when no such recipe exists.
func (s *Service) PageByID(ctx context.Context, id string) (Recipe, error) {
	row, err := s.row(ctx, id)
	if err != nil {
		return Recipe{}, err
	}
	return s.page(ctx, row)
}

// ArchiveByID loads what an archive takes of a recipe, by id: its content
// and, of the recipes it links, their names alone, in one statement. A linked
// recipe in full is eight statements per link, to read a title. It returns
// ErrNotFound when no such recipe exists.
func (s *Service) ArchiveByID(ctx context.Context, id string) (Recipe, error) {
	r, _, err := s.archive(ctx, id)
	return r, err
}

func (s *Service) archive(ctx context.Context, id string) (Recipe, sqlc.Recipe, error) {
	row, err := s.row(ctx, id)
	if err != nil {
		return Recipe{}, row, err
	}
	r, err := s.own(ctx, row)
	if err != nil {
		return Recipe{}, row, err
	}
	names, err := refs(ctx, s.q, linkTargets(r.IngredientGroups))
	if err != nil {
		return Recipe{}, row, err
	}
	r.LinkedRecipes = make([]LinkedRecipe, len(names))
	for i, n := range names {
		r.LinkedRecipes[i] = LinkedRecipe{Ref: n.Ref, Servings: n.Servings}
	}
	return r, row, nil
}

// PrintByID is ArchiveByID with who created and last changed the recipe:
// what a PDF prints of it, whose linked recipes arrive from the browser.
func (s *Service) PrintByID(ctx context.Context, id string) (Recipe, error) {
	r, row, err := s.archive(ctx, id)
	if err != nil {
		return Recipe{}, err
	}
	return r, s.people(ctx, row, &r)
}

// BySlug loads a recipe by slug. It returns ErrNotFound when no such recipe
// exists.
func (s *Service) BySlug(ctx context.Context, slug string) (Recipe, error) {
	row, err := s.q.GetRecipeBySlug(ctx, slug)
	if errors.Is(err, sql.ErrNoRows) {
		return Recipe{}, ErrNotFound
	}
	if err != nil {
		return Recipe{}, fmt.Errorf("get recipe by slug %s: %w", slug, err)
	}
	return s.load(ctx, row)
}

// TagsFor returns the tags carried by the recipes p's filters match, each
// with how many of those recipes carry it, most used first. Sort, Page and
// Limit are ignored. Given the same filters as the grid, every tag it
// returns narrows that grid and none empties it.
func (s *Service) TagsFor(ctx context.Context, p ListParams) ([]TagCount, error) {
	rows, err := s.q.ListTagCounts(ctx, p.filter())
	if err != nil {
		return nil, fmt.Errorf("list tags: %w", err)
	}
	out := make([]TagCount, len(rows))
	for i, r := range rows {
		out[i] = TagCount{Name: r.Name, Count: int(r.Count)}
	}
	return out, nil
}

// Authors returns everyone who wrote at least one recipe, together with how
// many they wrote, most recipes first. Somebody who has only edited other
// people's recipes is not among them: the filter this feeds narrows by
// created_by.
func (s *Service) Authors(ctx context.Context) ([]AuthorCount, error) {
	rows, err := s.q.ListAuthorsWithCount(ctx)
	if err != nil {
		return nil, fmt.Errorf("list authors: %w", err)
	}
	out := make([]AuthorCount, len(rows))
	for i, r := range rows {
		out[i] = AuthorCount{
			ID: r.ID, Username: r.Username, DisplayName: r.DisplayName, Color: r.Color, AvatarID: r.AvatarID,
			Count: int(r.RecipeCount),
		}
	}
	return out, nil
}

// CountsByCreator returns how many recipes each person wrote.
func (s *Service) CountsByCreator(ctx context.Context) (map[string]int, error) {
	rows, err := s.q.CountRecipesByCreator(ctx)
	if err != nil {
		return nil, fmt.Errorf("count recipes by creator: %w", err)
	}
	out := make(map[string]int, len(rows))
	for _, r := range rows {
		out[r.CreatedBy] = int(r.Recipes)
	}
	return out, nil
}

// LastTitlesByCreator returns the title of each person's most recently
// updated recipe.
func (s *Service) LastTitlesByCreator(ctx context.Context) (map[string]string, error) {
	rows, err := s.q.LastRecipeTitleByCreator(ctx)
	if err != nil {
		return nil, fmt.Errorf("last recipe titles: %w", err)
	}
	out := make(map[string]string, len(rows))
	for _, r := range rows {
		out[r.CreatedBy] = r.Title
	}
	return out, nil
}

// LatestRecipe is one of a person's newest recipes as the people list shows it.
type LatestRecipe struct {
	ID           string             `json:"id" doc:"Recipe id"`
	Slug         string             `json:"slug" doc:"The recipe's URL slug"`
	Title        string             `json:"title" doc:"Recipe title"`
	CoverImageID *string            `json:"coverImageId" nullable:"true" doc:"The cover photo, served at /images/{id}/{coverImageId}/thumb.jpg; null when it has none"`
	CoverWidth   *int               `json:"coverWidth" nullable:"true" doc:"The cover's width in pixels; null without a cover"`
	CoverHeight  *int               `json:"coverHeight" nullable:"true" doc:"The cover's height in pixels; null without a cover"`
	CoverFocus   OrNull[ImageFocus] `json:"coverFocus" doc:"The cover's focus point; null without a cover"`
}

// LatestByCreator returns each person's four newest created recipes, newest
// created first; people without recipes are absent.
func (s *Service) LatestByCreator(ctx context.Context) (map[string][]LatestRecipe, error) {
	rows, err := s.q.LatestRecipesByCreator(ctx)
	if err != nil {
		return nil, fmt.Errorf("latest recipes by creator: %w", err)
	}
	out := map[string][]LatestRecipe{}
	for _, r := range rows {
		out[r.CreatedBy] = append(out[r.CreatedBy], LatestRecipe{
			ID: r.ID, Slug: r.Slug, Title: r.Title, CoverImageID: r.CoverImageID,
			CoverWidth: db.Conv[int](r.CoverWidth), CoverHeight: db.Conv[int](r.CoverHeight), CoverFocus: FocusOf(r.CoverFocusX, r.CoverFocusY),
		})
	}
	return out, nil
}

// Count returns how many recipes exist.
func (s *Service) Count(ctx context.Context) (int, error) {
	n, err := s.q.CountRecipes(ctx, sqlc.RecipeFilter{})
	if err != nil {
		return 0, fmt.Errorf("count recipes: %w", err)
	}
	return int(n), nil
}

// SetFavorite marks recipeID as favorited (on=true) or removes it
// (on=false) for userID. Setting the same state twice is not an error: the
// star is a state, not an event. Both branches key on userID directly, not
// on anything derived from recipeID or an ambient value, so a caller can
// only ever change its own favorites.
//
// Starring (on=true) returns ErrNotFound for a recipe that doesn't exist -
// checked explicitly, the same way Update and Delete check first, rather
// than letting the insert fail: favorites.recipe_id has a foreign key to
// recipes(id), and INSERT OR IGNORE only ignores its own uniqueness
// conflict (a duplicate (user_id, recipe_id) row), not a foreign key
// violation, so an unchecked insert against a missing recipe would surface
// as a raw constraint-violation error instead of the caller-facing
// ErrNotFound the handler maps to 404. Unstarring (on=false) is not
// checked this way on purpose: deleting a favorite that was never there,
// or whose recipe is already gone, is not an error - it's the same
// "already in the desired state" idempotency DELETE gives everywhere else
// in this package.
func (s *Service) SetFavorite(ctx context.Context, userID, recipeID string, on bool) error {
	if on {
		if _, err := s.q.GetRecipe(ctx, recipeID); err != nil {
			if errors.Is(err, sql.ErrNoRows) {
				return ErrNotFound
			}
			return fmt.Errorf("get recipe %s: %w", recipeID, err)
		}
		if err := s.q.SetFavorite(ctx, sqlc.SetFavoriteParams{
			UserID: userID, RecipeID: recipeID, CreatedAt: db.FormatTime(s.now()),
		}); err != nil {
			return fmt.Errorf("set favorite: %w", err)
		}
		return nil
	}
	if err := s.q.DeleteFavorite(ctx, sqlc.DeleteFavoriteParams{UserID: userID, RecipeID: recipeID}); err != nil {
		return fmt.Errorf("delete favorite: %w", err)
	}
	return nil
}

// IsFavorite reports whether userID has favorited recipeID. An empty
// userID always reports false without querying, the same guard toCards
// applies to the per-page favorite batch - unauthenticated callers must
// never be told anything is favorited.
func (s *Service) IsFavorite(ctx context.Context, userID, recipeID string) (bool, error) {
	if userID == "" {
		return false, nil
	}
	mine, err := s.favoritesOf(ctx, userID, []string{recipeID})
	if err != nil {
		return false, err
	}
	return mine[recipeID], nil
}

// favoritesOf returns which of ids userID favorited, in one query.
func (s *Service) favoritesOf(ctx context.Context, userID string, ids []string) (map[string]bool, error) {
	idsJSON, err := json.Marshal(ids)
	if err != nil {
		return nil, fmt.Errorf("marshal recipe ids: %w", err)
	}
	rows, err := s.q.ListFavoriteRecipeIDs(ctx, sqlc.ListFavoriteRecipeIDsParams{
		UserID: userID, RecipeIds: string(idsJSON),
	})
	if err != nil {
		return nil, fmt.Errorf("list favorite recipe ids: %w", err)
	}
	mine := make(map[string]bool, len(rows))
	for _, id := range rows {
		mine[id] = true
	}
	return mine, nil
}

// load assembles a Recipe from its row plus child tables.
func (s *Service) load(ctx context.Context, row sqlc.Recipe) (Recipe, error) {
	r, err := s.page(ctx, row)
	if err != nil {
		return Recipe{}, err
	}
	if err := s.nameLinks(ctx, r.LinkedRecipes); err != nil {
		return Recipe{}, err
	}
	if r.UsedIn, r.CannotLink, err = users(ctx, s.q, row.ID); err != nil {
		return Recipe{}, err
	}
	if r.Public, r.PublicThrough, err = s.publicOf(ctx, row.ID, r.UsedIn); err != nil {
		return Recipe{}, err
	}
	if err := s.people(ctx, row, &r); err != nil {
		return Recipe{}, err
	}
	tastyRows, err := s.q.ListTastyUsers(ctx, row.ID)
	if err != nil {
		return Recipe{}, fmt.Errorf("list tasty users: %w", err)
	}
	// Never nil, like the steps' references: "nobody yet" is an empty list.
	r.TastyBy = make([]Person, len(tastyRows))
	for i, u := range tastyRows {
		r.TastyBy[i] = Person{ID: u.ID, Username: u.Username, DisplayName: u.DisplayName, Color: u.Color, AvatarID: u.AvatarID}
	}
	r.TastyCount = len(r.TastyBy)
	if r.Collections, err = s.collectionsOf(ctx, row.ID); err != nil {
		return Recipe{}, err
	}
	return r, nil
}

// people fills in who created and last changed r.
func (s *Service) people(ctx context.Context, row sqlc.Recipe, r *Recipe) error {
	authors, err := s.q.GetRecipeAuthors(ctx, row.ID)
	if err != nil {
		return fmt.Errorf("get recipe authors: %w", err)
	}
	r.CreatedBy = Person{
		ID:          row.CreatedBy,
		Username:    authors.CreatedByUsername,
		DisplayName: authors.CreatedByDisplayName,
		Color:       authors.CreatedByColor,
		AvatarID:    authors.CreatedByAvatarID,
	}
	r.UpdatedBy = Person{
		ID:          row.UpdatedBy,
		Username:    authors.UpdatedByUsername,
		DisplayName: authors.UpdatedByDisplayName,
		Color:       authors.UpdatedByColor,
		AvatarID:    authors.UpdatedByAvatarID,
	}
	return nil
}

// page assembles what a recipe's row and content say, without what load adds
// for members.
func (s *Service) page(ctx context.Context, row sqlc.Recipe) (Recipe, error) {
	r, err := s.own(ctx, row)
	if err != nil {
		return Recipe{}, err
	}
	if r.LinkedRecipes, err = s.linkedRecipes(ctx, r.IngredientGroups); err != nil {
		return Recipe{}, err
	}
	return r, nil
}

// own is page without the recipes the lines link.
func (s *Service) own(ctx context.Context, row sqlc.Recipe) (Recipe, error) {
	contents, err := s.contents(ctx, []string{row.ID})
	if err != nil {
		return Recipe{}, err
	}
	tagNames, err := s.q.ListTagNamesByRecipe(ctx, row.ID)
	if err != nil {
		return Recipe{}, fmt.Errorf("list tags: %w", err)
	}
	created, err := db.ParseTime(row.CreatedAt)
	if err != nil {
		return Recipe{}, err
	}
	updated, err := db.ParseTime(row.UpdatedAt)
	if err != nil {
		return Recipe{}, err
	}
	content := contents[row.ID]
	return Recipe{
		ID:               row.ID,
		Slug:             row.Slug,
		Title:            row.Title,
		Description:      row.Description,
		Servings:         int(row.Servings),
		PrepMinutes:      db.Conv[int](row.PrepMinutes),
		CookMinutes:      db.Conv[int](row.CookMinutes),
		SourceURL:        row.SourceUrl,
		SourceName:       row.SourceName,
		Tags:             tagNames,
		IngredientGroups: content.groups,
		Steps:            content.steps,
		EditPolicy:       PolicyFromDB(row.EditPolicy),
		TotalMinutes:     totalMinutes(row.PrepMinutes, row.CookMinutes),
		CoverImageID:     row.CoverImageID,
		Images:           content.images,
		CreatedAt:        created,
		UpdatedAt:        updated,
	}, nil
}

// recipeContent is what a recipe and one embedded in another both show: its
// ingredient groups, its steps with their references, times and photos, and
// its images. No list in it is nil.
type recipeContent struct {
	groups []IngredientGroup
	steps  []Step
	images []Image
}

// contents loads the content of any number of recipes in one statement per
// table, seven however many there are. Every id has an entry.
func (s *Service) contents(ctx context.Context, ids []string) (map[string]*recipeContent, error) {
	groups, _, err := groupsAndLines(ctx, s.q, ids)
	if err != nil {
		return nil, err
	}
	steps, err := s.q.ListStepsByRecipes(ctx, ids)
	if err != nil {
		return nil, fmt.Errorf("list steps: %w", err)
	}
	refRows, err := s.q.ListStepReferencesByRecipes(ctx, ids)
	if err != nil {
		return nil, fmt.Errorf("list step references: %w", err)
	}
	timeRows, err := s.q.ListStepTimesByRecipes(ctx, ids)
	if err != nil {
		return nil, fmt.Errorf("list step times: %w", err)
	}
	photoRows, err := s.q.ListStepPhotosByRecipes(ctx, ids)
	if err != nil {
		return nil, fmt.Errorf("list step photos: %w", err)
	}
	imgRows, err := s.q.ListImagesByRecipes(ctx, ids)
	if err != nil {
		return nil, fmt.Errorf("list images: %w", err)
	}

	out := make(map[string]*recipeContent, len(ids))
	for _, id := range ids {
		out[id] = &recipeContent{groups: groups[id], steps: []Step{}, images: []Image{}}
		if out[id].groups == nil {
			out[id].groups = []IngredientGroup{}
		}
	}
	// A step's lists are never nil: a null would break a GET -> PUT round-trip.
	for _, st := range steps {
		out[st.RecipeID].steps = append(out[st.RecipeID].steps, Step{
			Text: st.Text, References: []IngredientRef{}, Times: []StepTime{}, Photos: []StepPhoto{},
		})
	}
	// Only now: appending moved the steps while they were collected.
	stepAt, n := make(map[string]*Step, len(steps)), map[string]int{}
	for _, st := range steps {
		stepAt[st.ID] = &out[st.RecipeID].steps[n[st.RecipeID]]
		n[st.RecipeID]++
	}
	// The reads share no snapshot: a save between them gives the steps new ids,
	// and a row of one that was not read lands on a step nobody keeps.
	stepOf := func(id string) *Step {
		if st := stepAt[id]; st != nil {
			return st
		}
		return &Step{}
	}
	for _, r := range refRows {
		st := stepOf(r.StepID)
		st.References = append(st.References, IngredientRef{
			Word:           r.Word,
			GroupName:      r.GroupName,
			IngredientName: r.IngredientName,
		})
	}
	for _, r := range timeRows {
		st := stepOf(r.StepID)
		st.Times = append(st.Times, StepTime{
			Phrase:     r.Phrase,
			Seconds:    int(r.Seconds),
			MaxSeconds: db.Conv[int](r.MaxSeconds),
		})
	}
	for _, r := range photoRows {
		st := stepOf(r.StepID)
		st.Photos = append(st.Photos, StepPhoto{Phrase: r.Phrase, ImageID: r.ImageID})
	}
	for _, im := range imgRows {
		image, err := ToImage(im)
		if err != nil {
			return nil, err
		}
		out[im.RecipeID].images = append(out[im.RecipeID].images, image)
	}
	return out, nil
}

// collectionsOf lists the collections recipeID sits in, by title.
func (s *Service) collectionsOf(ctx context.Context, recipeID string) ([]CollectionRef, error) {
	rows, err := s.q.ListCollectionsOfRecipe(ctx, recipeID)
	if err != nil {
		return nil, fmt.Errorf("list collections of recipe: %w", err)
	}
	if len(rows) == 0 {
		return []CollectionRef{}, nil
	}
	settings, err := s.q.GetInstanceSettings(ctx)
	if err != nil {
		return nil, fmt.Errorf("get instance settings: %w", err)
	}
	out := make([]CollectionRef, len(rows))
	for i, r := range rows {
		out[i] = CollectionRef{
			ID: r.ID, Slug: r.Slug, Title: r.Title, RecipeCount: int(r.RecipeCount),
			Picture: PictureOf(r.PictureID, r.PictureWidth, r.PictureHeight, r.PictureFocusX, r.PictureFocusY),
			Locked:  Locked(Guarded{CreatedBy: r.CreatedBy, Policy: PolicyFromDB(r.EditPolicy)}, settings.CollectionsLockedByDefault),
		}
	}
	return out, nil
}

// PictureOf is a collection's stored picture columns as an OrNull: null
// without a picture.
func PictureOf(id *string, w, h *int64, fx, fy float64) OrNull[CollectionPicture] {
	if id == nil || w == nil || h == nil {
		return OrNull[CollectionPicture]{}
	}
	return OrNull[CollectionPicture]{V: &CollectionPicture{ID: *id, Width: int(*w), Height: int(*h), Focus: ImageFocus{X: fx, Y: fy}}}
}

// writeChildren inserts the ingredient groups (with their ingredients) and
// steps of in under recipeID, in order, then the step references targets
// resolved against those same groups and steps.
func writeChildren(ctx context.Context, q *sqlc.Queries, recipeID string, in Input, targets map[[2]int]refTarget) error {
	// The ids minted for the ingredients are what the references point at, so
	// remember them while inserting rather than querying them back.
	ingredientIDs := make(map[refTarget]string, len(in.IngredientGroups))
	for gi, group := range in.IngredientGroups {
		groupID := uuid.NewV7().String()
		if err := q.InsertIngredientGroup(ctx, sqlc.InsertIngredientGroupParams{
			ID:       groupID,
			RecipeID: recipeID,
			Name:     nonEmpty(group.Name),
			Position: int64(gi),
		}); err != nil {
			return fmt.Errorf("insert ingredient group: %w", err)
		}
		for ii, ing := range group.Ingredients {
			ingredientID := uuid.NewV7().String()
			ingredientIDs[refTarget{Group: gi, Ingredient: ii}] = ingredientID
			if err := q.InsertIngredient(ctx, sqlc.InsertIngredientParams{
				ID:       ingredientID,
				GroupID:  groupID,
				Quantity: ing.Quantity,
				Unit:     nonEmpty(ing.Unit),
				Name:     ing.Name,
				Note:     nonEmpty(ing.Note),
				Position: int64(ii),

				LinkedRecipeID: ing.LinkedRecipeID,
				LinkedAs:       string(ing.LinkedAs),
			}); err != nil {
				return fmt.Errorf("insert ingredient: %w", err)
			}
		}
	}
	for si, step := range in.Steps {
		stepID := uuid.NewV7().String()
		if err := q.InsertStep(ctx, sqlc.InsertStepParams{
			ID:       stepID,
			RecipeID: recipeID,
			Position: int64(si),
			Text:     step.Text,
		}); err != nil {
			return fmt.Errorf("insert step: %w", err)
		}
		// References come after the step because they need its id.
		for ri, ref := range step.References {
			// Both lookups are checked rather than taking the zero value. A
			// missing key yields refTarget{0, 0} and then the first ingredient
			// of the first group - the one place in this feature that could
			// write a reference pointing at an ingredient nobody named. It
			// cannot happen today, because resolveRefs fills every key or
			// fails the whole write, but "no reference" is the only failure
			// this feature is allowed to have, so a wrong one stops the save.
			target, ok := targets[[2]int{si, ri}]
			if !ok {
				return fmt.Errorf("step %d reference %d: not resolved", si, ri)
			}
			ingredientID, ok := ingredientIDs[target]
			if !ok {
				return fmt.Errorf("step %d reference %d: resolved to ingredient %d of group %d, which was not written", si, ri, target.Ingredient, target.Group)
			}
			if err := q.InsertStepReference(ctx, sqlc.InsertStepReferenceParams{
				StepID:       stepID,
				IngredientID: ingredientID,
				Word:         strings.TrimSpace(ref.Word),
				Position:     int64(ri),
			}); err != nil {
				return fmt.Errorf("insert step reference: %w", err)
			}
		}
		for ti, tm := range step.Times {
			if err := q.InsertStepTime(ctx, sqlc.InsertStepTimeParams{
				StepID:     stepID,
				Phrase:     strings.TrimSpace(tm.Phrase),
				Seconds:    int64(tm.Seconds),
				MaxSeconds: db.Conv[int64](tm.MaxSeconds),
				Position:   int64(ti),
			}); err != nil {
				return fmt.Errorf("insert step time: %w", err)
			}
		}
		for pi, ph := range step.Photos {
			if err := q.InsertStepPhoto(ctx, sqlc.InsertStepPhotoParams{
				StepID:   stepID,
				ImageID:  ph.ImageID,
				Phrase:   strings.TrimSpace(ph.Phrase),
				Position: int64(pi),
			}); err != nil {
				return fmt.Errorf("insert step photo: %w", err)
			}
		}
	}
	return nil
}

// writeTags upserts each of tags and links it to recipeID.
func writeTags(ctx context.Context, q *sqlc.Queries, recipeID string, tags []string) error {
	for _, tag := range tags {
		tagID, err := q.UpsertTag(ctx, sqlc.UpsertTagParams{
			ID:   uuid.NewV7().String(),
			Name: tag,
		})
		if err != nil {
			return fmt.Errorf("upsert tag %q: %w", tag, err)
		}
		if err := q.SetRecipeTag(ctx, sqlc.SetRecipeTagParams{
			RecipeID: recipeID,
			TagID:    tagID,
		}); err != nil {
			return fmt.Errorf("set recipe tag %q: %w", tag, err)
		}
	}
	return nil
}

// reindex rebuilds the full-text entries for recipeID from in and tags.
func reindex(ctx context.Context, q *sqlc.Queries, recipeID string, in Input, tags []string) error {
	rowid, err := q.GetRecipeRowID(ctx, recipeID)
	if err != nil {
		return fmt.Errorf("get recipe rowid: %w", err)
	}
	if err := q.DeleteFTS(ctx, rowid); err != nil {
		return fmt.Errorf("delete fts: %w", err)
	}
	var names []string
	for _, group := range in.IngredientGroups {
		for _, ing := range group.Ingredients {
			names = append(names, ing.Name)
		}
	}
	if err := q.InsertFTS(ctx, sqlc.InsertFTSParams{
		Rowid:       rowid,
		Title:       in.Title,
		Description: in.Description,
		Ingredients: strings.Join(names, " "),
		Tags:        strings.Join(tags, " "),
	}); err != nil {
		return fmt.Errorf("insert fts: %w", err)
	}
	return nil
}

// TrimText trims surrounding whitespace and a byte order mark, which a paste
// from some editors carries and which is not whitespace to TrimSpace.
func TrimText(s string) string {
	return strings.TrimFunc(s, func(r rune) bool { return unicode.IsSpace(r) || r == '\uFEFF' })
}

// BlankError says a title, ingredient name or step text is empty once
// trimmed. The schema pattern \S cannot see it for non-ASCII spaces (Go's \S
// is ASCII only), so the service re-checks after trimming; Where is the
// JSON path of the field.
type BlankError struct{ Where string }

func (e *BlankError) Error() string { return strings.TrimPrefix(e.Where, "body.") + " is blank" }

// trimInput trims every text field (title, description, group names and
// each ingredient's name, unit and note, step text) before it is
// stored, copying the slices so the caller's input stays as it was. A field
// left empty is a *BlankError.
func trimInput(in Input) (Input, error) {
	if in.Title = TrimText(in.Title); in.Title == "" {
		return in, &BlankError{"body.title"}
	}
	in.Description = TrimText(in.Description)
	in.IngredientGroups = slices.Clone(in.IngredientGroups)
	for i := range in.IngredientGroups {
		g := &in.IngredientGroups[i]
		g.Name = trimmed(g.Name)
		g.Ingredients = slices.Clone(g.Ingredients)
		for j := range g.Ingredients {
			ing := &g.Ingredients[j]
			if ing.Name = TrimText(ing.Name); ing.Name == "" {
				return in, &BlankError{fmt.Sprintf("body.ingredientGroups[%d].ingredients[%d].name", i, j)}
			}
			ing.Unit, ing.Note = trimmed(ing.Unit), trimmed(ing.Note)
		}
	}
	in.Steps = slices.Clone(in.Steps)
	for i := range in.Steps {
		if in.Steps[i].Text = TrimText(in.Steps[i].Text); in.Steps[i].Text == "" {
			return in, &BlankError{fmt.Sprintf("body.steps[%d].text", i)}
		}
	}
	return in, nil
}

// trimmed is TrimText for optional text, so a value made of spaces is
// stored as absent (through nonEmpty) rather than as an invisible one.
func trimmed(p *string) *string {
	if p == nil {
		return nil
	}
	s := TrimText(*p)
	return &s
}

// nonEmpty turns a pointer to an empty string into nil, so optional text
// columns store NULL rather than "".
func nonEmpty(p *string) *string {
	if p == nil || *p == "" {
		return nil
	}
	return p
}

// ToImage maps a stored photo to its API shape.
func ToImage(im sqlc.Image) (Image, error) {
	created, err := db.ParseTime(im.CreatedAt)
	if err != nil {
		return Image{}, fmt.Errorf("image %s: %w", im.ID, err)
	}
	return Image{
		ID: im.ID, Width: int(im.Width), Height: int(im.Height), Position: int(im.Position),
		Focus: ImageFocus{X: im.FocusX, Y: im.FocusY}, SizeBytes: im.SizeBytes, CreatedAt: created,
	}, nil
}
