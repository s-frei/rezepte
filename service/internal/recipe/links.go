package recipe

import (
	"context"
	"database/sql"
	"errors"
	"fmt"

	"github.com/s-frei/rezepte/service/internal/db/sqlc"
	"github.com/s-frei/rezepte/service/internal/problem"
)

// LinkForm is how the amount of a line that links a recipe was written. It
// decides what the line's quantity counts, so "1 ×" stays the whole recipe
// when the linked recipe's servings change.
type LinkForm string

// The two forms; a plain line has none.
const (
	LinkRecipes  LinkForm = "recipes"  // quantity counts whole recipes: "1 ×"
	LinkServings LinkForm = "servings" // quantity counts servings: "1 serving"
)

// MaxLinks is how many lines of one recipe may link another: every distinct
// link is one more recipe to load on each read.
const MaxLinks = 20

// LinkError says which ingredient line's link was refused and why. The
// handler turns it into a 422 whose location names the exact JSON path.
type LinkError struct {
	Group, Ingredient int
	Field             string // "linkedRecipeId", "linkedAs", "quantity" or "unit"
	Code              problem.Code
	Limit             *float64 // the bound Code is about, if it has one
	Msg               string
}

func (e *LinkError) Error() string {
	return fmt.Sprintf("ingredientGroups[%d].ingredients[%d].%s: %s", e.Group, e.Ingredient, e.Field, e.Msg)
}

// Location is the RFC 9457 pointer huma expects.
func (e *LinkError) Location() string {
	return fmt.Sprintf("body.ingredientGroups[%d].ingredients[%d].%s", e.Group, e.Ingredient, e.Field)
}

// ValidateLinks checks what every linked line must look like whatever recipe
// it names: a form, a quantity above 0 and no unit, on at most MaxLinks
// lines. A form without a recipe is a line whose recipe was deleted, held to
// the same shape. The error is a *LinkError.
func ValidateLinks(groups []IngredientGroup) error {
	links := 0
	for g, group := range groups {
		for i, ing := range group.Ingredients {
			refuse := func(field string, code problem.Code, limit *float64, msg string) error {
				return &LinkError{Group: g, Ingredient: i, Field: field, Code: code, Limit: limit, Msg: msg}
			}
			if ing.LinkedRecipeID != nil {
				links++
			}
			switch {
			case ing.LinkedRecipeID == nil && ing.LinkedAs == "":
			case ing.LinkedAs == "":
				return refuse("linkedAs", problem.Required, nil, "a linked line needs linkedAs, recipes or servings")
			case ing.Quantity == nil:
				return refuse("quantity", problem.Required, nil, "a linked line needs a quantity")
			case *ing.Quantity <= 0:
				return refuse("quantity", problem.NotAboveMin, new(0.0), "a linked line's quantity must be greater than 0")
			case nonEmpty(ing.Unit) != nil:
				return refuse("unit", problem.Invalid, nil, "a linked line has no unit; linkedAs says what its quantity counts")
			case links > MaxLinks:
				return refuse("linkedRecipeId", problem.TooMany, new(float64(MaxLinks)), fmt.Sprintf("a recipe has at most %d linked lines", MaxLinks))
			}
		}
	}
	return nil
}

// checkLinks refuses a line that links a recipe which does not exist or
// already leads back to selfID ("" on create, which nothing can lead to).
// It runs inside the save's transaction: that holds the write lock from its
// BEGIN, so two saves cannot close a circle between them. The refusal is a
// *LinkError.
func checkLinks(ctx context.Context, q *sqlc.Queries, selfID string, groups []IngredientGroup) error {
	// The recipes known not to lead to selfID, shared by all lines.
	safe := map[string]bool{}
	for g, group := range groups {
		for i, ing := range group.Ingredients {
			if ing.LinkedRecipeID == nil || safe[*ing.LinkedRecipeID] {
				continue
			}
			refuse := func(code problem.Code, msg string) error {
				return &LinkError{Group: g, Ingredient: i, Field: "linkedRecipeId", Code: code, Msg: msg}
			}
			target, err := q.GetRecipe(ctx, *ing.LinkedRecipeID)
			if errors.Is(err, sql.ErrNoRows) {
				return refuse(problem.NotFound, ErrNotFound.Error())
			}
			if err != nil {
				return fmt.Errorf("get linked recipe %s: %w", *ing.LinkedRecipeID, err)
			}
			if target.ID == selfID {
				return refuse(problem.CircularLink, "a recipe cannot link itself")
			}
			if selfID == "" {
				safe[target.ID] = true
				continue
			}
			circular, err := leadsTo(ctx, q, target.ID, selfID, safe)
			if err != nil {
				return err
			}
			if circular {
				return refuse(problem.CircularLink, fmt.Sprintf("%q already leads back to this recipe", target.Title))
			}
		}
	}
	return nil
}

// leadsTo reports whether from is goal or links it, directly or through
// others, walking breadth first past the recipes in visited, which it adds to.
func leadsTo(ctx context.Context, q *sqlc.Queries, from, goal string, visited map[string]bool) (bool, error) {
	visited[from] = true
	for queue := []string{from}; len(queue) > 0; queue = queue[1:] {
		if queue[0] == goal {
			return true, nil
		}
		links, err := q.ListRecipeLinks(ctx, queue[0])
		if err != nil {
			return false, fmt.Errorf("list links of recipe %s: %w", queue[0], err)
		}
		for _, id := range links {
			if !visited[*id] {
				visited[*id] = true
				queue = append(queue, *id)
			}
		}
	}
	return false, nil
}
