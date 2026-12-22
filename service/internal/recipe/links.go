package recipe

import (
	"fmt"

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
