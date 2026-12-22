// Package recipe manages recipes: creation, editing, deletion and lookup,
// including tag normalization, slug assignment and full-text search
// indexing.
package recipe

import (
	"encoding/json"
	"errors"
	"reflect"
	"time"

	"github.com/danielgtaylor/huma/v2"
)

// ErrNotFound is returned when a recipe id or slug has no match.
var ErrNotFound = errors.New("recipe not found")

// ErrOwnRecipe is returned when the author marks their own recipe tasty. A
// tasty mark is feedback to whoever wrote the recipe, so the author has
// nothing to tell themselves.
var ErrOwnRecipe = errors.New("recipe is your own")

// Ingredient is a single ingredient line within an IngredientGroup.
type Ingredient struct {
	Quantity *float64 `json:"quantity" minimum:"0" nullable:"true"`
	Unit     *string  `json:"unit" maxLength:"30" nullable:"true"`
	Name     string   `json:"name" minLength:"1" maxLength:"120" pattern:"\\S"`
	Note     *string  `json:"note" maxLength:"200" nullable:"true"`
	// The link is left out of a plain line, so a recipe without links reads
	// as it did before there were any.
	LinkedRecipeID *string  `json:"linkedRecipeId,omitempty" required:"false" nullable:"true" doc:"The recipe this line links, by id. The line's quantity then counts that recipe (see linkedAs) and its unit must be null. A save rewrites the line: leaving this out unlinks it, so send back what GET returned. Absent or null with linkedAs set, the linked recipe was deleted. A 422 refuses a quantity that is not above 0, more than 20 linked lines, a recipe that does not exist and one that leads back to this recipe; what the linked recipe links in turn is not followed."`
	LinkedAs       LinkForm `json:"linkedAs,omitempty" required:"false" enum:"recipes,servings" doc:"How the amount of a linked line was written: recipes (1 × the whole recipe) or servings."`
}

// IngredientGroup is a named (or unnamed) group of ingredients, used to
// split a recipe's shopping list into sections such as "Sauce" or "Teig".
type IngredientGroup struct {
	Name        *string      `json:"name" maxLength:"60" nullable:"true"`
	Ingredients []Ingredient `json:"ingredients" maxItems:"100" nullable:"false"`
}

// Input is the recipe payload accepted by Service.Create and Service.Update.
//
// SourceName is optional where every other field is required: it came
// after API tokens and MCP clients did, and a required field would turn
// every one of their writes into a 422. Left out, it is absent, the same
// as null.
//
// SourceURL carries a pattern on top of format:"uri" because a URI only
// has to have some scheme: without it "javascript:alert(1)" validates and
// the frontend renders it as a link the user can click.
//
// The lists (here and IngredientGroup.Ingredients) carry nullable:"false":
// huma makes every slice nullable by default, and a null would slip past
// minItems and replace the stored tags, groups or steps with nothing.
type Input struct {
	Title            string            `json:"title" minLength:"1" maxLength:"200" pattern:"\\S"`
	Description      string            `json:"description" maxLength:"2000"`
	Servings         int               `json:"servings" minimum:"1" maximum:"99"`
	PrepMinutes      *int              `json:"prepMinutes" minimum:"0" maximum:"1440" nullable:"true"`
	CookMinutes      *int              `json:"cookMinutes" minimum:"0" maximum:"1440" nullable:"true"`
	SourceURL        *string           `json:"sourceUrl" maxLength:"500" format:"uri" pattern:"^https?://" nullable:"true"`
	SourceName       *string           `json:"sourceName" maxLength:"200" nullable:"true" required:"false" doc:"Where the recipe comes from - a book, a website or a person. Shown after \"Adapted from\"; it is text, never a link target."`
	Tags             []string          `json:"tags" maxItems:"20" minLength:"1" maxLength:"40" nullable:"false"`
	IngredientGroups []IngredientGroup `json:"ingredientGroups" minItems:"1" maxItems:"20" nullable:"false"`
	Steps            []Step            `json:"steps" maxItems:"50" nullable:"false"`
	// EditPolicy is who besides the author and admins may edit. On create,
	// empty means "default". On update, empty keeps the stored policy, so a
	// client that does not know the field cannot reset or trip it.
	EditPolicy Policy `json:"editPolicy,omitempty" enum:"default,open,locked" required:"false"`
}

// Image is a photo attached to a recipe. Width and height describe the
// original JPEG variant on disk (longest side at most 2400 px); the
// variants are served at /images/{recipeId}/{id}/{thumb|detail|original}.jpg.
type Image struct {
	ID       string     `json:"id"`
	Width    int        `json:"width"`
	Height   int        `json:"height"`
	Position int        `json:"position"`
	Focus    ImageFocus `json:"focus"`
	// SizeBytes is the disk space the photo takes, across its three variants.
	SizeBytes int64 `json:"sizeBytes"`
	// CreatedAt is when the photo was added to the recipe.
	CreatedAt time.Time `json:"createdAt"`
}

// ImageFocus is the point of a photo that stays in view wherever it is
// cropped, as fractions of the upright image: 0 is the left or top edge,
// 1 the right or bottom one. A photo nobody set it on is centered.
type ImageFocus struct {
	X float64 `json:"x" minimum:"0" maximum:"1"`
	Y float64 `json:"y" minimum:"0" maximum:"1"`
}

// OrNull is an object or null. huma refuses nullable on an object
// reference (a *T field), so Schema spells the choice out as a oneOf.
type OrNull[T any] struct{ V *T }

// MarshalJSON writes null for no value, else the object.
func (n OrNull[T]) MarshalJSON() ([]byte, error) { return json.Marshal(n.V) }

// UnmarshalJSON reads null or the object.
func (n *OrNull[T]) UnmarshalJSON(b []byte) error { return json.Unmarshal(b, &n.V) }

// Schema documents the field as the object or null.
func (OrNull[T]) Schema(r huma.Registry) *huma.Schema {
	return &huma.Schema{OneOf: []*huma.Schema{r.Schema(reflect.TypeFor[T](), true, ""), {Type: "null"}}}
}

// FocusOf is the point x,y as an OrNull, for the queries that read a
// photo's focus through a LEFT JOIN: null when the row has no photo.
func FocusOf(x, y *float64) OrNull[ImageFocus] {
	if x == nil || y == nil {
		return OrNull[ImageFocus]{}
	}
	return OrNull[ImageFocus]{V: &ImageFocus{X: *x, Y: *y}}
}

// Person is somebody a recipe names - who wrote it, who last changed it -
// with what the app shows of them. The whole of it travels with the recipe,
// so a card names and colors its author without a second request, and a
// token scoped to recipes:read, which cannot read /api/v1/people, still gets
// the names.
type Person struct {
	ID          string  `json:"id"`
	Username    string  `json:"username" doc:"Login name, which ?author= filters by"`
	DisplayName string  `json:"displayName"`
	Color       string  `json:"color" enum:"amber,clay,rose,plum,sage,olive,teal,slate"`
	AvatarID    *string `json:"avatarId" nullable:"true" doc:"The account's picture, served at /avatars/{id}/{avatarId}.jpg; null when it has none"`
}

// CollectionPicture is a collection's one picture. It lives here rather
// than in package collection because CollectionRef carries it and recipe
// may not import collection; both packages use this one type.
type CollectionPicture struct {
	ID     string     `json:"id"`
	Width  int        `json:"width"`
	Height int        `json:"height"`
	Focus  ImageFocus `json:"focus"`
}

// CollectionRef is a collection a recipe sits in, as the recipe page lists
// it. Locked is the collection's policy resolved against the instance
// switch for collections.
type CollectionRef struct {
	ID          string                    `json:"id"`
	Slug        string                    `json:"slug"`
	Title       string                    `json:"title"`
	Picture     OrNull[CollectionPicture] `json:"picture"`
	RecipeCount int                       `json:"recipeCount"`
	Locked      bool                      `json:"locked"`
}

// Recipe is a stored recipe: an Input plus the fields the service assigns.
type Recipe struct {
	ID   string `json:"id"`
	Slug string `json:"slug"`
	Input
	// TotalMinutes is prep plus cook minutes, null when neither is set: the
	// same sum a Card carries, so no client adds them up by its own rule.
	TotalMinutes *int      `json:"totalMinutes" nullable:"true"`
	CoverImageID *string   `json:"coverImageId" nullable:"true"`
	Images       []Image   `json:"images" nullable:"false"`
	CreatedAt    time.Time `json:"createdAt"`
	CreatedBy    Person    `json:"createdBy"`
	UpdatedAt    time.Time `json:"updatedAt"`
	UpdatedBy    Person    `json:"updatedBy"`
	// Favorite reports whether the caller has starred this recipe. It is
	// caller-dependent, not a property (*Service).ByID or (*Service).BySlug
	// fill in themselves: every handler operation that returns a Recipe
	// populates it by calling fillCaller (handler.go) after loading it, and
	// every mcpserver tool that returns one does the same through its
	// caller.fill, both running (*Service).FillCaller. A future caller of
	// ByID/BySlug - a new handler operation, say - gets false unless it also
	// calls FillCaller.
	Favorite bool `json:"favorite"`
	// TastyCount and TastyBy are how many members marked the recipe tasty
	// and who, in the order they did. Unlike Favorite they are the same for
	// every caller, so ByID and BySlug fill them. Tasty is whether the
	// caller is one of them, filled with Favorite by fillCaller.
	TastyCount int      `json:"tastyCount"`
	TastyBy    []Person `json:"tastyBy" nullable:"false"`
	Tasty      bool     `json:"tasty"`
	// Locked is the effective state: the recipe's policy resolved against
	// the instance-wide default. The Can* fields are for the caller and, like
	// Favorite, are filled by the handler (FillAccess), not by ByID/BySlug.
	Locked          bool `json:"locked"`
	CanEdit         bool `json:"canEdit"`
	CanDelete       bool `json:"canDelete"`
	CanChangePolicy bool `json:"canChangePolicy"`
	// Collections are the collections the recipe sits in, by title.
	Collections []CollectionRef `json:"collections" nullable:"false"`
	// How the recipe hangs together with others, the same for every caller,
	// so ByID and BySlug fill it.
	LinkedRecipes []LinkedRecipe `json:"linkedRecipes" nullable:"false" doc:"The recipes its lines link, each once in the order of first use; a link of theirs is not followed"`
	UsedIn        []Ref          `json:"usedIn" nullable:"false" doc:"The recipes with a line that links this one, by title"`
	CannotLink    []string       `json:"cannotLink" nullable:"false" doc:"Ids of every recipe that links this one, directly or through others; linking one of them from here would close a circle"`
	// Public is the same for every caller, so that everyone learns what a
	// stranger may read; it never says who shared it.
	Public bool `json:"public" doc:"Whether a public link serves this recipe right now. Says nothing about who shared it."`
	// PublicThrough is the same for every caller too.
	PublicThrough []Ref `json:"publicThrough" nullable:"false" doc:"Recipes that link this one and are served by a public link right now, so this recipe is readable through them. Says nothing about who shared them."`
}

// Ref names another recipe: enough to show it and link to it. Not RecipeRef:
// the OpenAPI document needs every schema name once, and share has that one.
type Ref struct {
	ID           string  `json:"id"`
	Slug         string  `json:"slug"`
	Title        string  `json:"title"`
	CoverImageID *string `json:"coverImageId" nullable:"true"`
}

// LinkedRecipe is a recipe a line links, as much of it as the linking recipe
// shows.
type LinkedRecipe struct {
	Ref
	Servings int `json:"servings"`
	// TotalMinutes is the sum a Recipe carries, for a cook who plans when to
	// start the linked one.
	TotalMinutes     *int              `json:"totalMinutes" nullable:"true"`
	IngredientGroups []IngredientGroup `json:"ingredientGroups" nullable:"false"`
	Steps            []Step            `json:"steps" nullable:"false"`
	Images           []Image           `json:"images" nullable:"false"`
	Links            []LinkRef         `json:"links" nullable:"false" doc:"The recipes its own lines link; shown as links, never unfolded"`
}

// LinkRef is a recipe a linked one links in turn.
type LinkRef struct {
	Ref
	Servings int `json:"servings" doc:"What one times the recipe makes"`
}

// Card is the summary of a recipe shown in listings.
type Card struct {
	ID    string `json:"id"`
	Slug  string `json:"slug"`
	Title string `json:"title"`
	// Summary is the description's first sentence, at most 160 characters,
	// for the subtitle of a card without a photo; empty without a
	// description.
	Summary      string    `json:"summary"`
	Tags         []string  `json:"tags" nullable:"false"`
	TotalMinutes *int      `json:"totalMinutes" nullable:"true"`
	CoverImageID *string   `json:"coverImageId" nullable:"true"`
	UpdatedAt    time.Time `json:"updatedAt"`
	Favorite     bool      `json:"favorite"`
	// TastyCount is how many members marked the recipe tasty; Tasty is
	// whether the caller is one of them.
	TastyCount int  `json:"tastyCount"`
	Tasty      bool `json:"tasty"`
	// NewComments is whether the recipe has comments the caller has not
	// seen and should: they wrote the recipe or a comment on it.
	NewComments bool `json:"newComments"`
	// ImageCount and ImageBytes are how many photos the recipe has and the
	// bytes of all three variants on disk; an export carries only the
	// largest, so the size estimate runs high.
	ImageCount int   `json:"imageCount"`
	ImageBytes int64 `json:"imageBytes"`
	// LinkedRecipeIDs are the recipes its lines link, so the export card can
	// say which a selection leaves out; absent without links.
	LinkedRecipeIDs []string `json:"linkedRecipeIds,omitempty" required:"false" nullable:"false" doc:"The recipes its ingredient lines link, each once; absent without links"`
	// CoverWidth and CoverHeight are the cover's pixel size, so a card can
	// hold its photo's shape before it loads.
	CoverWidth  *int `json:"coverWidth" nullable:"true"`
	CoverHeight *int `json:"coverHeight" nullable:"true"`
	// CoverFocus is the cover's focus point; null without a cover.
	CoverFocus OrNull[ImageFocus] `json:"coverFocus"`
	// Who wrote the recipe and who last changed it, in the same shape as on
	// Recipe. The card shows them as initials.
	CreatedBy Person `json:"createdBy"`
	UpdatedBy Person `json:"updatedBy"`
	// Match says where a search found the recipe; it is there only on a
	// search's results.
	Match *Match `json:"match,omitempty" required:"false"`
	// Pantry says how the recipe fits the ingredients searched for; it is
	// there only when ListParams.Ingredients is set.
	Pantry *CardPantry `json:"pantry,omitempty" required:"false"`
}

// TagCount is a tag name paired with how many recipes currently use it.
type TagCount struct {
	Name  string `json:"name"`
	Count int    `json:"count"`
}

// AuthorCount is an author paired with how many recipes they wrote. Username
// is what the ?author= filter matches and what a filter link therefore has to
// survive a rename with. The rest of Person is what the facet shows: the
// name, and the picture or the initial on the color, as on a card.
type AuthorCount struct {
	Person
	Count int `json:"count"`
}

// Deref is what p points to, or T's zero value for nil.
func Deref[T any](p *T) T {
	var v T
	if p != nil {
		v = *p
	}
	return v
}
