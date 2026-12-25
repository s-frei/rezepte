package collection

import (
	"context"
	"encoding/json"
	"fmt"
	"slices"
	"strings"

	"github.com/s-frei/rezepte/service/internal/db"
	"github.com/s-frei/rezepte/service/internal/db/sqlc"
	"github.com/s-frei/rezepte/service/internal/recipe"
	"github.com/s-frei/rezepte/service/internal/user"
)

// Bounds of ListParams.Limit, as the recipe list's, and the size of a
// card's preview.
const (
	defaultListLimit = 24
	maxListLimit     = 100
	previewSize      = 5
)

// CollectionCard is a collection as the list shows it.
type CollectionCard struct { //nolint:revive // the prefix is the API schema name, apart from recipe.Card
	ID          string                                  `json:"id"`
	Slug        string                                  `json:"slug"`
	Title       string                                  `json:"title"`
	Description string                                  `json:"description"`
	RecipeCount int                                     `json:"recipeCount"`
	Picture     recipe.OrNull[recipe.CollectionPicture] `json:"picture"`
	// Locked is the collection's own lock, the policy resolved against the
	// instance switch; an admin may still edit a locked one. CanEdit is for
	// the caller, so a picker offers only what it may change.
	Locked    bool          `json:"locked"`
	CanEdit   bool          `json:"canEdit"`
	CreatedBy recipe.Person `json:"createdBy"`
	// Preview is the first recipes by position.
	Preview []CollectionRecipe `json:"preview" nullable:"false"`
	// RecipeIDs are every member in order, an empty array for an empty
	// collection; absent without ListParams.Members.
	RecipeIDs []string `json:"recipeIds,omitzero" required:"false" nullable:"false"`
	// TitleMatch is the title in parts, the search's words in it marked;
	// absent when it holds none.
	TitleMatch []recipe.FindPart `json:"titleMatch,omitempty" required:"false" nullable:"false"`
}

// CollectionPage is one page of cards.
type CollectionPage struct { //nolint:revive // the prefix is the API schema name, apart from recipe.Page
	Items []CollectionCard `json:"items" nullable:"false"`
	Page  int              `json:"page"`
	Limit int              `json:"limit"`
	Total int              `json:"total"`
}

// ListParams says which page of which collections List returns. Limit is
// clamped to [1, 100], 0 meaning 24; Page is at least 1.
type ListParams struct {
	// Query keeps the collections whose folded title or description holds
	// every word of it.
	Query string
	// Members adds RecipeIDs to every card.
	Members bool
	Page    int
	Limit   int
}

// List returns one page of collections, newest created first.
func (s *Service) List(ctx context.Context, actor user.User, p ListParams) (CollectionPage, error) {
	limit := p.Limit
	if limit == 0 {
		limit = defaultListLimit
	}
	limit = min(max(limit, 1), maxListLimit)
	page := max(p.Page, 1)

	rows, err := s.q.ListCollections(ctx)
	if err != nil {
		return CollectionPage{}, fmt.Errorf("list collections: %w", err)
	}
	// ponytail: filters in Go over every collection; move to SQL when an instance holds thousands
	if words := strings.Fields(db.FoldWords(p.Query)); len(words) > 0 {
		kept := rows[:0]
		for _, r := range rows {
			text := db.Fold(r.Title + " " + r.Description)
			if !slices.ContainsFunc(words, func(w string) bool { return !strings.Contains(text, w) }) {
				kept = append(kept, r)
			}
		}
		rows = kept
	}
	total := len(rows)
	start := total // a page past the end, however large, is empty
	if page-1 <= total/limit {
		start = min((page-1)*limit, total)
	}
	rows = rows[start:min(start+limit, total)]

	byDefault, err := lockedByDefault(ctx, s.q)
	if err != nil {
		return CollectionPage{}, err
	}
	ids := make([]string, len(rows))
	for i, r := range rows {
		ids[i] = r.ID
	}
	previews := map[string][]CollectionRecipe{}
	members := map[string][]string{}
	if len(ids) > 0 {
		idsJSON, err := json.Marshal(ids)
		if err != nil {
			return CollectionPage{}, fmt.Errorf("marshal collection ids: %w", err)
		}
		prows, err := s.q.ListCollectionPreviews(ctx, sqlc.ListCollectionPreviewsParams{CollectionIds: string(idsJSON), PerCollection: previewSize})
		if err != nil {
			return CollectionPage{}, fmt.Errorf("list collection previews: %w", err)
		}
		for _, m := range prows {
			previews[m.CollectionID] = append(previews[m.CollectionID],
				toRecipe(m.ID, m.Slug, m.Title, m.CoverImageID, m.CoverWidth, m.CoverHeight, m.CoverFocusX, m.CoverFocusY))
		}
		if p.Members {
			mrows, err := s.q.ListCollectionRecipeIDs(ctx, ids)
			if err != nil {
				return CollectionPage{}, fmt.Errorf("list collection recipe ids: %w", err)
			}
			for _, id := range ids {
				members[id] = []string{}
			}
			for _, m := range mrows {
				members[m.CollectionID] = append(members[m.CollectionID], m.RecipeID)
			}
		}
	}

	items := make([]CollectionCard, len(rows))
	for i, r := range rows {
		g := recipe.Guarded{CreatedBy: r.CreatedBy, Policy: recipe.PolicyFromDB(r.EditPolicy)}
		preview := previews[r.ID]
		if preview == nil {
			preview = []CollectionRecipe{}
		}
		items[i] = CollectionCard{
			ID: r.ID, Slug: r.Slug, Title: r.Title, Description: r.Description,
			RecipeCount: int(r.RecipeCount),
			Picture:     recipe.PictureOf(r.PictureID, r.PictureWidth, r.PictureHeight, r.PictureFocusX, r.PictureFocusY),
			Locked:      recipe.Locked(g, byDefault),
			CanEdit:     actor.ID != "" && recipe.CanEdit(actor, g, byDefault),
			CreatedBy: recipe.Person{
				ID: r.CreatedBy, Username: r.CreatorUsername, DisplayName: r.CreatorDisplayName,
				Color: r.CreatorColor, AvatarID: r.CreatorAvatarID,
			},
			Preview:    preview,
			RecipeIDs:  members[r.ID],
			TitleMatch: recipe.TitleParts(r.Title, p.Query),
		}
	}
	return CollectionPage{Items: items, Page: page, Limit: limit, Total: total}, nil
}
