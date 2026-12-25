// Package collection keeps collections: hand-kept, ordered lists of recipes
// with a title, a description and one picture. A collection only points at
// recipes; it follows the recipe's editing rule (recipe.CanEdit and its
// siblings) under its own instance switch.
package collection

import (
	"errors"
	"time"

	"github.com/s-frei/rezepte/service/internal/recipe"
)

// MaxRecipes is how many recipes a collection holds at most: the export cap.
const MaxRecipes = 500

// DirName is the folder below the image directory that holds the pictures,
// for every caller that builds a Service: the server and the demo seed.
const DirName = "collections"

// Errors the handler maps to statuses.
var (
	ErrNotFound        = errors.New("collection not found")
	ErrEditForbidden   = errors.New("collection edit locked")
	ErrDeleteForbidden = errors.New("collection delete not allowed")
	ErrFull            = errors.New("collection holds 500 recipes")
	ErrRecipeNotFound  = errors.New("recipe not found")
	ErrNoPicture       = errors.New("collection has no picture")
)

// CollectionInput is the whole document a create or an update writes. The
// Go types carry the package's name because huma names a schema after the
// type alone.
type CollectionInput struct { //nolint:revive // the prefix is the API schema name, apart from recipe.Input
	Title       string `json:"title" minLength:"1" maxLength:"200" pattern:"\\S"`
	Description string `json:"description" maxLength:"2000"`
	// RecipeIDs are the members in order. Repeated ids and ids no recipe
	// has are dropped, so a recipe deleted meanwhile never blocks a save.
	RecipeIDs []string `json:"recipeIds" maxItems:"500" nullable:"false"`
	// EditPolicy is who besides the creator and admins may edit; empty on
	// an update keeps the stored one.
	EditPolicy recipe.Policy `json:"editPolicy,omitempty" enum:"default,open,locked" required:"false"`
}

// CollectionRecipe is a member as a collection shows it: what a card needs.
type CollectionRecipe struct { //nolint:revive // the prefix is the API schema name
	ID           string                           `json:"id"`
	Slug         string                           `json:"slug"`
	Title        string                           `json:"title"`
	CoverImageID *string                          `json:"coverImageId" nullable:"true"`
	CoverWidth   *int                             `json:"coverWidth" nullable:"true"`
	CoverHeight  *int                             `json:"coverHeight" nullable:"true"`
	CoverFocus   recipe.OrNull[recipe.ImageFocus] `json:"coverFocus"`
}

// Collection is a stored collection with its members in order and what the
// caller may do with it.
type Collection struct {
	ID          string        `json:"id"`
	Slug        string        `json:"slug"`
	Title       string        `json:"title"`
	Description string        `json:"description"`
	EditPolicy  recipe.Policy `json:"editPolicy" enum:"default,open,locked"`
	// Locked is the policy resolved against the instance switch for
	// collections; the Can* fields are for the caller.
	Locked          bool                                    `json:"locked"`
	CanEdit         bool                                    `json:"canEdit"`
	CanDelete       bool                                    `json:"canDelete"`
	CanChangePolicy bool                                    `json:"canChangePolicy"`
	Picture         recipe.OrNull[recipe.CollectionPicture] `json:"picture"`
	RecipeCount     int                                     `json:"recipeCount"`
	Recipes         []CollectionRecipe                      `json:"recipes" nullable:"false"`
	CreatedAt       time.Time                               `json:"createdAt"`
	CreatedBy       recipe.Person                           `json:"createdBy"`
	UpdatedAt       time.Time                               `json:"updatedAt"`
	UpdatedBy       recipe.Person                           `json:"updatedBy"`
}
