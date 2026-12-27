package recipe

import (
	"context"
	"fmt"

	"github.com/s-frei/rezepte/service/internal/db/sqlc"
)

// IngredientGroups loads a recipe's ingredient groups in order, each with its
// ingredients in order (never nil). groups[g].Ingredients[i] is the
// ingredient a (group, index) pick addresses (shopping.IngredientPick), so
// the recipe page, the lists and the plan preview all read it from here.
func IngredientGroups(ctx context.Context, q *sqlc.Queries, recipeID string) ([]IngredientGroup, error) {
	groups, _, err := groupsAndLines(ctx, q, []string{recipeID})
	if err != nil {
		return nil, err
	}
	if groups[recipeID] == nil {
		return []IngredientGroup{}, nil
	}
	return groups[recipeID], nil
}

// groupsAndLines is IngredientGroups for several recipes in two statements,
// by recipe id, one without groups having no key, with each recipe's stored
// lines in the same order: lines[id][n] is the n-th ingredient of the recipe,
// counted through its groups.
func groupsAndLines(ctx context.Context, q *sqlc.Queries, recipeIDs []string) (map[string][]IngredientGroup, map[string][]sqlc.Ingredient, error) {
	groups, err := q.ListIngredientGroupsByRecipes(ctx, recipeIDs)
	if err != nil {
		return nil, nil, fmt.Errorf("list ingredient groups: %w", err)
	}
	ingredients, err := q.ListIngredientsByRecipes(ctx, recipeIDs)
	if err != nil {
		return nil, nil, fmt.Errorf("list ingredients: %w", err)
	}
	lines := map[string][]sqlc.Ingredient{}
	type place struct {
		recipe string
		group  int
	}
	out := map[string][]IngredientGroup{}
	at := make(map[string]place, len(groups))
	for _, g := range groups {
		at[g.ID] = place{g.RecipeID, len(out[g.RecipeID])}
		out[g.RecipeID] = append(out[g.RecipeID], IngredientGroup{Name: g.Name, Ingredients: []Ingredient{}})
	}
	for _, ing := range ingredients {
		p, ok := at[ing.GroupID]
		if !ok {
			continue
		}
		g := &out[p.recipe][p.group]
		g.Ingredients = append(g.Ingredients, Ingredient{
			Quantity: ing.Quantity, Unit: ing.Unit, Name: ing.Name, Note: ing.Note,
			LinkedRecipeID: ing.LinkedRecipeID, LinkedAs: LinkForm(ing.LinkedAs),
		})
		lines[p.recipe] = append(lines[p.recipe], ing)
	}
	return out, lines, nil
}
