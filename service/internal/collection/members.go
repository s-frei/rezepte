package collection

import (
	"context"
	"fmt"
	"slices"

	"github.com/s-frei/rezepte/service/internal/db"
	"github.com/s-frei/rezepte/service/internal/db/sqlc"
	"github.com/s-frei/rezepte/service/internal/user"
)

// AddRecipe is AddRecipeAt at the end.
func (s *Service) AddRecipe(ctx context.Context, id, recipeID string, actor user.User) error {
	return s.AddRecipeAt(ctx, id, recipeID, MaxRecipes, actor)
}

// AddRecipeAt puts recipeID into the collection id at the 0-based place at,
// before the recipe standing there; a place past the last is the end. A
// recipe already in it keeps its place and nothing changes; an add that
// changes something moves updated_at and updated_by. The recipe itself is
// not touched, so a locked recipe of someone else may be added. Errors:
// ErrNotFound, ErrEditForbidden, ErrRecipeNotFound, ErrFull.
func (s *Service) AddRecipeAt(ctx context.Context, id, recipeID string, at int, actor user.User) error {
	return db.Tx(ctx, s.conn, func(q *sqlc.Queries) error {
		if _, err := GuardEdit(ctx, q, actor, id); err != nil {
			return err
		}
		found, err := q.ExistingRecipeIDs(ctx, []string{recipeID})
		if err != nil {
			return fmt.Errorf("check recipe %s: %w", recipeID, err)
		}
		if len(found) == 0 {
			return ErrRecipeNotFound
		}
		added, err := appendMembers(ctx, q, id, []string{recipeID})
		if err != nil || added == 0 {
			return err
		}
		if err := moveLast(ctx, q, id, at); err != nil {
			return err
		}
		return s.touch(ctx, q, id, actor)
	})
}

// moveLast moves the last recipe of the collection id to the 0-based place
// at by writing the members anew, as a save does; a place past the last
// leaves them alone.
func moveLast(ctx context.Context, q *sqlc.Queries, id string, at int) error {
	rows, err := q.ListCollectionRecipeIDs(ctx, []string{id})
	if err != nil {
		return fmt.Errorf("list collection recipe ids: %w", err)
	}
	last := len(rows) - 1
	if at >= last {
		return nil
	}
	ids := make([]string, last)
	for i := range ids {
		ids[i] = rows[i].RecipeID
	}
	if err := q.DeleteCollectionRecipes(ctx, id); err != nil {
		return fmt.Errorf("delete collection recipes: %w", err)
	}
	_, err = appendMembers(ctx, q, id, slices.Insert(ids, at, rows[last].RecipeID))
	return err
}

// RemoveRecipe takes recipeID out of the collection id; one that is not in
// it changes nothing. Errors: ErrNotFound, ErrEditForbidden.
func (s *Service) RemoveRecipe(ctx context.Context, id, recipeID string, actor user.User) error {
	return db.Tx(ctx, s.conn, func(q *sqlc.Queries) error {
		if _, err := GuardEdit(ctx, q, actor, id); err != nil {
			return err
		}
		n, err := q.DeleteCollectionRecipe(ctx, sqlc.DeleteCollectionRecipeParams{CollectionID: id, RecipeID: recipeID})
		if err != nil {
			return fmt.Errorf("delete collection recipe: %w", err)
		}
		if n == 0 {
			return nil
		}
		return s.touch(ctx, q, id, actor)
	})
}

func (s *Service) touch(ctx context.Context, q *sqlc.Queries, id string, actor user.User) error {
	if err := q.TouchCollection(ctx, sqlc.TouchCollectionParams{ID: id, UpdatedBy: actor.ID, UpdatedAt: db.FormatTime(s.now())}); err != nil {
		return fmt.Errorf("touch collection: %w", err)
	}
	return nil
}
