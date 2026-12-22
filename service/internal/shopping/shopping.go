// Package shopping holds the pure rules behind shopping lists: how item names
// merge, which department an item belongs to, and how quantities scale.
package shopping

import (
	"errors"
	"time"

	"github.com/s-frei/rezepte/service/internal/recipe"
)

// ErrNotFound is returned for a list that does not exist or is not
// visible to the caller; the two look the same on purpose.
var ErrNotFound = errors.New("shopping list not found")

// ErrRecipeNotFound is returned when the recipe to add does not exist.
var ErrRecipeNotFound = errors.New("recipe not found")

// ErrInvalid is returned, wrapped with a field message, for input that fails
// validation.
var ErrInvalid = errors.New("invalid input")

// List is a shopping list with its recipe entries and items. OpenCount and
// DoneCount count rows (items merged by NameKey), not items.
type List struct {
	ID        string    `json:"id"`
	Name      string    `json:"name"`
	CreatedBy string    `json:"createdBy"`
	CreatedAt time.Time `json:"createdAt"`
	UpdatedAt time.Time `json:"updatedAt"`
	// Revision counts the list's changes; the live stream sends it too.
	Revision  int64   `json:"revision"`
	OpenCount int     `json:"openCount"`
	DoneCount int     `json:"doneCount"`
	Entries   []Entry `json:"entries" nullable:"false"`
	Items     []Item  `json:"items" nullable:"false"`
	// Owner is the creator. Members are the accepted people, oldest first;
	// Pending are invitees still waiting and is empty unless the caller is
	// the creator.
	Owner   ListPerson   `json:"owner"`
	Members []ListPerson `json:"members" nullable:"false"`
	Pending []ListPerson `json:"pending" nullable:"false"`
}

// Entry is a recipe copied onto a list. RecipeID, RecipeSlug and the cover
// fields are nil once the recipe is deleted; Title stays. CoverWidth,
// CoverHeight and CoverFocus are the cover's pixel size and focus point.
type Entry struct {
	ID           string                           `json:"id"`
	RecipeID     *string                          `json:"recipeId" nullable:"true"`
	RecipeSlug   *string                          `json:"recipeSlug" nullable:"true"`
	CoverImageID *string                          `json:"coverImageId" nullable:"true"`
	CoverWidth   *int                             `json:"coverWidth" nullable:"true"`
	CoverHeight  *int                             `json:"coverHeight" nullable:"true"`
	CoverFocus   recipe.OrNull[recipe.ImageFocus] `json:"coverFocus"`
	Title        string                           `json:"title"`
	BaseServings int                              `json:"baseServings"`
	Servings     int                              `json:"servings"`
	// PlanDay is set when the entry came from a meal plan's day; nil for an
	// entry on the plan's tray or added by hand.
	PlanDay *string `json:"planDay" nullable:"true"`
	PlanRef
	Linked *LinkedBlock `json:"linked,omitempty" required:"false" doc:"Set on the block of a linked recipe: its amounts follow the entries that need it, and its servings mean nothing"`
	Links  []EntryLink  `json:"links" nullable:"false" doc:"The linked recipes this entry needs, each a block of its own on the list"`
}

// EntryLink points from an entry to the block of a linked recipe it needs.
type EntryLink struct {
	EntryID  *string `json:"entryId" nullable:"true" doc:"The linked recipe's block; null when it was left out or is no longer on the list"`
	RecipeID *string `json:"recipeId" nullable:"true" doc:"The linked recipe; null once it is deleted"`
	Title    string  `json:"title"`
}

// LinkedBlock is what a linked recipe's block is for. All amounts count
// servings of that recipe, of which it makes the entry's baseServings.
type LinkedBlock struct {
	Need   float64   `json:"need" doc:"Servings the entries in for need together, a fraction where they need one"`
	Bought float64   `json:"bought" doc:"Servings the items are scaled to: need, or with whole the next full recipe, so that bought / baseServings is how many recipes that is"`
	Whole  bool      `json:"whole" doc:"Bought as whole recipes"`
	For    []NeedRef `json:"for" nullable:"false" doc:"The entries that need it, in list order"`
}

// NeedRef is an entry that needs a linked recipe.
type NeedRef struct {
	EntryID string  `json:"entryId"`
	Title   string  `json:"title"`
	Need    float64 `json:"need" doc:"Servings of the linked recipe this entry needs at its own servings"`
	Typed   bool    `json:"typed,omitempty" doc:"The need is the number its recipe's line has, so it reads as typed (2.6); any other is rounded for display"`
}

// PlanRef is the meal plan a list entry came from, as the reader may see it.
// PlanMember says the reader created or accepted that plan; only then are
// PlanName and PlanPersonal set, so a plan's name never reaches someone
// outside it, and only then may a client link to the plan. Such a reader is
// shown PlanAddedBy instead. All are empty for an entry added by hand.
type PlanRef struct {
	PlanID *string `json:"planId" nullable:"true"`
	// PlanEntryID is the plan entry it came from, which a link to the plan can mark.
	PlanEntryID *string `json:"planEntryId" nullable:"true"`
	PlanMember  bool    `json:"planMember"`
	// PlanName is the shared plan's name, nil for the reader's personal plan
	// (the client words it, as for Plan.Name) and for a plan they are not in.
	PlanName *string `json:"planName" nullable:"true"`
	// PlanPersonal marks the reader's own personal plan.
	PlanPersonal bool `json:"planPersonal"`
	// PlanAddedBy is who put the entry on the list from the plan, a list
	// member at the time; nil once that account is gone or for a row from
	// before it was recorded.
	PlanAddedBy recipe.OrNull[ListPerson] `json:"planAddedBy"`
}

// planRow is what a list entry read gives planRef; readerPlanID is set only
// when the reader is in the plan.
type planRow struct {
	planID, planEntryID, readerPlanID, name     *string
	personal                                    *int64
	adderID, adderName, adderColor, adderAvatar *string
}

func planRef(r planRow) PlanRef {
	if r.planEntryID == nil {
		return PlanRef{}
	}
	ref := PlanRef{PlanID: r.planID, PlanEntryID: r.planEntryID}
	if r.adderID != nil && r.adderName != nil && r.adderColor != nil {
		ref.PlanAddedBy.V = &ListPerson{ID: *r.adderID, DisplayName: *r.adderName, Color: *r.adderColor, AvatarID: r.adderAvatar}
	}
	if r.readerPlanID != nil {
		ref.PlanMember = true
		ref.PlanName = r.name
		ref.PlanPersonal = r.personal != nil && *r.personal == 1
	}
	return ref
}

// NeedFirst is what the API and MCP say about adding a recipe that others link.
const NeedFirst = "If recipes on the list miss this one, their need is filled first, whatever servings you ask for; only servings beyond it become an entry of its own. Not when an ingredient you add links another recipe."

// Item is one line of a list. Quantity is already scaled to the entry's
// servings; AddedBy is set for free items only.
type Item struct {
	ID         string                    `json:"id"`
	EntryID    *string                   `json:"entryId" nullable:"true"`
	Name       string                    `json:"name"`
	NameKey    string                    `json:"nameKey"`
	Quantity   *float64                  `json:"quantity" nullable:"true" doc:"The amount, unrounded (833.3333333333334), except that one scaled in a unit other than mg, g, kg, ml, cl, dl or l is a whole number from 10 up: round it for display"`
	Unit       *string                   `json:"unit" nullable:"true"`
	LinkedAs   recipe.LinkForm           `json:"linkedAs,omitempty" enum:"recipes,servings" doc:"What the quantity counts on a line that linked a recipe with nothing to buy behind it: recipes (2 ×) or servings"`
	Note       *string                   `json:"note" nullable:"true"`
	Group      *string                   `json:"group" nullable:"true"`
	Department Department                `json:"department" enum:"produce,bakery,chilled,meat,pantry,frozen,drinks,household,other"`
	AddedBy    recipe.OrNull[ListPerson] `json:"addedBy"`
	Checked    bool                      `json:"checked"`
	// CheckedBy is who ticked it; nil while open, or once that account is gone.
	CheckedBy recipe.OrNull[ListPerson] `json:"checkedBy"`
}

// ListPerson is a person shown on a list: its creator, a member, an invitee,
// whoever changed it last or whoever added a free item.
type ListPerson struct {
	ID          string  `json:"id"`
	DisplayName string  `json:"displayName"`
	Color       string  `json:"color" enum:"amber,clay,rose,plum,sage,olive,teal,slate"`
	AvatarID    *string `json:"avatarId" nullable:"true"`
}

// Summary is a list as shown in the overview; its counts are rows, as List's.
type Summary struct {
	ID        string          `json:"id"`
	Name      string          `json:"name"`
	OpenCount int             `json:"openCount"`
	DoneCount int             `json:"doneCount"`
	Recipes   []SummaryRecipe `json:"recipes" nullable:"false"`
	UpdatedAt time.Time       `json:"updatedAt"`
	Owner     ListPerson      `json:"owner"`
	Members   []ListPerson    `json:"members" nullable:"false"`
	// UpdatedBy is nil once the account of whoever changed the list last is gone.
	UpdatedBy recipe.OrNull[ListPerson] `json:"updatedBy"`
}

// Invitation is a list the caller was invited to and has not accepted yet; it
// shows no items or entries.
type Invitation struct {
	ListID    string     `json:"listId"`
	ListName  string     `json:"listName"`
	From      ListPerson `json:"from"`
	OpenCount int        `json:"openCount"`
	InvitedAt time.Time  `json:"invitedAt"`
}

// SummaryRecipe is a recipe on a list, with its servings.
type SummaryRecipe struct {
	Title    string `json:"title"`
	Servings int    `json:"servings"`
	// RecipeID is nil once the recipe is deleted; the app uses it to say a recipe is on a list already.
	RecipeID *string `json:"recipeId"`
	PlanRef
}

// IngredientPick points at one ingredient of a recipe by group and position.
type IngredientPick struct {
	Group int `json:"group" minimum:"0"`
	Index int `json:"index" minimum:"0"`
}

// LinkedOnList is a linked recipe as it is today against its block on a
// list, or without one, when entries only miss it.
type LinkedOnList struct {
	RecipeID string       `json:"recipeId"`
	Batch    float64      `json:"batch" doc:"What one recipe makes today, in the servings its block counts in; differs from the block's baseServings when the recipe became larger or smaller"`
	Items    []LinkedItem `json:"items" nullable:"false" doc:"The ingredients the block has already, which another add only raises"`
	Missing  []NeedRef    `json:"missing" nullable:"false" doc:"The entries that need it and have none of it on the list, in the servings it makes today; the recipe added by itself goes to them first, unless an ingredient added with it links another recipe"`
}

// LinkedItem is an ingredient of a linked recipe and the item that is it.
type LinkedItem struct {
	IngredientPick
	ItemID string `json:"itemId"`
}

// LinkedAdd says how a linked recipe goes on a list with the recipe that
// links it.
type LinkedAdd struct {
	RecipeID string           `json:"recipeId" minLength:"1" doc:"A recipe the added one links; any other is ignored"`
	Include  []IngredientPick `json:"include,omitempty" minItems:"1" doc:"The linked recipe's ingredients to copy, by its own group and position; left out, all of them"`
	Whole    bool             `json:"whole,omitempty" doc:"Buy whole recipes: the amounts round up to the next full one. False leaves a block already on the list as it is"`
}
