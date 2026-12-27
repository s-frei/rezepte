package mealplan

import (
	"context"
	"fmt"
	"slices"

	"github.com/s-frei/rezepte/service/internal/db/sqlc"
	"github.com/s-frei/rezepte/service/internal/ingredient"
	"github.com/s-frei/rezepte/service/internal/problem"
	"github.com/s-frei/rezepte/service/internal/recipe"
	"github.com/s-frei/rezepte/service/internal/shopping"
)

// ToListPick is a recipe entry to put on a list with the ingredients to
// include.
type ToListPick struct {
	EntryID string                    `json:"entryId"`
	Include []shopping.IngredientPick `json:"include"`
}

// ToList is what ToList puts where: exactly one of ListID (an existing list
// the caller can access) and NewListName (a new list of the caller's).
type ToList struct {
	ListID      *string      `json:"listId,omitempty"`
	NewListName *string      `json:"newListName,omitempty"`
	Picks       []ToListPick `json:"picks"`
	// AlsoListed skips an entry only when it is on this list already, so
	// one entry can go on a second list (its ⋯ "Auf eine Liste…"), and
	// replaces its block there when that has no items left; without it an
	// entry on any list the caller can access is skipped, as bulk callers
	// and MCP expect.
	AlsoListed bool `json:"alsoListed,omitempty"`
	// Linked says how single linked recipes go on the list, each once for all
	// picks; one left out goes on in full, as much as is needed.
	Linked []shopping.LinkedAdd `json:"linked,omitempty"`
}

// ToList puts recipe entries of a plan on a list at their planned servings,
// linked so later plan changes follow. An entry already on a list the caller
// can access is skipped (with AlsoListed, only one already on this list);
// one only on lists they cannot access is added, so two people shopping
// separately each get it. Returns the plan for from..to and the list's id.
func (s *Service) ToList(ctx context.Context, userID, planID, from, to string, in ToList) (Plan, string, error) {
	if (in.ListID == nil) == (in.NewListName == nil) {
		return Plan{}, "", shopping.InvalidAt("listId", problem.NeedsExactlyOne, "give either a list or a new list name")
	}
	if len(in.Picks) == 0 {
		return Plan{}, "", invalid(problem.Required, "pick at least one entry")
	}
	var name string
	if in.NewListName != nil {
		var err error
		if name, err = shopping.Clean("newListName", *in.NewListName, 80); err != nil {
			return Plan{}, "", err
		}
	}
	var listID string
	p, err := s.mutate(ctx, userID, planID, from, to, func(q *sqlc.Queries) error {
		if in.ListID != nil {
			listID = *in.ListID
		} else {
			listID = newID()
			now := s.stamp()
			if err := q.InsertShoppingList(ctx, sqlc.InsertShoppingListParams{ID: listID, Name: name, CreatedBy: userID, CreatedAt: now, UpdatedAt: now, UpdatedBy: &userID}); err != nil {
				return fmt.Errorf("insert shopping list: %w", err)
			}
		}
		links, err := q.ListMealPlanEntryLists(ctx, sqlc.ListMealPlanEntryListsParams{PlanID: planID, UserID: userID})
		if err != nil {
			return fmt.Errorf("list meal plan entry lists: %w", err)
		}
		picked := map[string]bool{}
		for _, pick := range in.Picks {
			picked[pick.EntryID] = true
		}
		skip := map[string]bool{}
		for _, l := range links {
			if l.PlanEntryID == nil {
				continue
			}
			if in.AlsoListed && l.ListID == listID && !l.HasItems && picked[*l.PlanEntryID] {
				// Its block was shopped and cleared: a fresh one replaces it.
				if _, err := q.DeleteShoppingEntry(ctx, sqlc.DeleteShoppingEntryParams{ID: l.ShoppingEntryID, ListID: listID}); err != nil {
					return fmt.Errorf("replace cleared entry: %w", err)
				}
				continue
			}
			if !in.AlsoListed || l.ListID == listID {
				skip[*l.PlanEntryID] = true
			}
		}
		ids := make([]string, len(in.Picks))
		for i, pick := range in.Picks {
			ids[i] = pick.EntryID
		}
		rows, err := q.ListLiveMealPlanEntries(ctx, sqlc.ListLiveMealPlanEntriesParams{PlanID: planID, Ids: ids})
		if err != nil {
			return fmt.Errorf("list meal plan entries: %w", err)
		}
		live := make(map[string]sqlc.ListLiveMealPlanEntriesRow, len(rows))
		for _, e := range rows {
			live[e.ID] = e
		}
		var adds []shopping.PlannedRecipe
		for _, pick := range in.Picks {
			e, ok := live[pick.EntryID]
			if !ok {
				return ErrNotFound
			}
			if e.RecipeID == nil || e.Servings == nil {
				return invalid(problem.NotAllowed, "only a recipe goes on a list")
			}
			if skip[e.ID] {
				continue
			}
			skip[e.ID] = true
			adds = append(adds, shopping.PlannedRecipe{PlanEntryID: e.ID, RecipeID: *e.RecipeID, Servings: int(*e.Servings), Include: pick.Include})
		}
		return s.lists.AddPlanned(ctx, q, userID, listID, adds, in.Linked)
	})
	if err != nil {
		return Plan{}, "", err
	}
	s.lists.Hub().Publish(listID)
	return p, listID, nil
}

// PreviewEntry is a recipe entry as the "Auf die Liste" dialog offers it.
// AlreadyListed is whether it is on a list the caller can access; Day is nil
// on the tray.
type PreviewEntry struct {
	EntryID       string              `json:"entryId"`
	Day           *string             `json:"day" nullable:"true" doc:"The planned day (YYYY-MM-DD); null on the tray"`
	Title         string              `json:"title"`
	Servings      int                 `json:"servings"`
	BaseServings  int                 `json:"baseServings" doc:"Servings the recipe is written for: at these every quantity is as typed"`
	AlreadyListed bool                `json:"alreadyListed"`
	Ingredients   []PreviewIngredient `json:"ingredients" nullable:"false"`
}

// PreviewIngredient is one recipe ingredient, by group and position, its
// quantity scaled to the planned servings; Staple is whether it is a staple
// of the plan. A line that links a recipe names it and has no quantity: what
// it needs is in that recipe's PreviewLinked.
type PreviewIngredient struct {
	Group          int             `json:"group"`
	Index          int             `json:"index"`
	Name           string          `json:"name"`
	Quantity       *float64        `json:"quantity,omitempty" doc:"The amount, unrounded (833.3333333333334), except that one scaled in a unit other than mg, g, kg, ml, cl, dl or l is a whole number from 10 up: round it for display"`
	Unit           *string         `json:"unit,omitempty"`
	LinkedAs       recipe.LinkForm `json:"linkedAs,omitempty" enum:"recipes,servings" doc:"What the quantity counts on a line whose linked recipe has nothing to buy; without linkedRecipeId it was deleted"`
	Staple         bool            `json:"staple"`
	LinkedRecipeID *string         `json:"linkedRecipeId,omitempty" doc:"The recipe this line links; one in linked goes on the list as an entry of its own"`
}

// PreviewLinked is a recipe that previewed entries link, once for all of
// them, with what each needs of it.
type PreviewLinked struct {
	RecipeID    string              `json:"recipeId"`
	Title       string              `json:"title"`
	Batch       int                 `json:"batch" doc:"Servings one recipe makes"`
	For         []PreviewNeed       `json:"for" nullable:"false" doc:"The entries that need it; without those on a list already, unless the preview is for one entry"`
	Ingredients []PreviewIngredient `json:"ingredients" nullable:"false" doc:"Its ingredients by its own group and position, their quantities for one batch"`
}

// PreviewNeed is how much of a linked recipe one planned entry needs.
type PreviewNeed struct {
	EntryID string  `json:"entryId"`
	Need    float64 `json:"need" doc:"Servings of the linked recipe, at the entry's planned servings"`
	Typed   bool    `json:"typed,omitempty" doc:"The need is the number the recipe's line has, so it reads as typed (2.6); any other is rounded for display"`
}

// PreviewList is what planned recipes would put on a list, and the response
// body of the shopping-preview operation.
type PreviewList struct {
	Entries []PreviewEntry  `json:"entries" nullable:"false"`
	Linked  []PreviewLinked `json:"linked" nullable:"false" doc:"The recipes the entries link, each once, in the order of first use"`
}

// WithoutStaples is what goes on a list when nobody picks by hand: every
// ingredient but the plan's staples, of the entries and of the recipes they
// link. An entry or a linked recipe of nothing but staples is left out.
func (p PreviewList) WithoutStaples() ([]ToListPick, []shopping.LinkedAdd) {
	include := func(ings []PreviewIngredient, skip map[string]bool) []shopping.IngredientPick {
		var out []shopping.IngredientPick
		for _, ing := range ings {
			if !ing.Staple && !skip[recipe.Deref(ing.LinkedRecipeID)] {
				out = append(out, shopping.IngredientPick{Group: ing.Group, Index: ing.Index})
			}
		}
		return out
	}
	var linked []shopping.LinkedAdd
	atHome := map[string]bool{}
	for _, l := range p.Linked {
		if picks := include(l.Ingredients, nil); len(picks) > 0 {
			linked = append(linked, shopping.LinkedAdd{RecipeID: l.RecipeID, Include: picks})
		} else {
			atHome[l.RecipeID] = true
		}
	}
	var picks []ToListPick
	for _, e := range p.Entries {
		if in := include(e.Ingredients, atHome); len(in) > 0 {
			picks = append(picks, ToListPick{EntryID: e.EntryID, Include: in})
		}
	}
	return picks, linked
}

// Preview lists the recipe entries from..to (and the tray when tray is set)
// with what ToList would put on a list for each. A recipe planned twice is
// read once; one deleted meanwhile is left out.
func (s *Service) Preview(ctx context.Context, userID, planID, from, to string, tray bool) (PreviewList, error) {
	p, err := s.Get(ctx, userID, planID, from, to)
	if err != nil {
		return PreviewList{}, err
	}
	entries := slices.DeleteFunc(slices.Clone(p.Entries), func(e PlanEntry) bool { return e.Day == nil && !tray })
	pv, err := s.previewer(ctx, planID, entries)
	if err != nil {
		return PreviewList{}, err
	}
	for _, e := range entries {
		pv.add(e, len(e.Lists) == 0)
	}
	return pv.out, nil
}

// PreviewOne is Preview for one recipe entry, whatever its day, the tray
// included; a free text is ErrInvalid.
func (s *Service) PreviewOne(ctx context.Context, userID, planID, entryID string) (PreviewList, error) {
	e, err := liveEntry(ctx, s.q, planID, entryID)
	if err != nil {
		return PreviewList{}, err
	}
	// The plan read proves access and says which lists the entry is on; the
	// tray comes with any range, so a tray entry reads one day.
	day := s.today(ctx)
	if e.Day != nil {
		day = *e.Day
	}
	p, err := s.Get(ctx, userID, planID, day, day)
	if err != nil {
		return PreviewList{}, err
	}
	entries := slices.DeleteFunc(slices.Clone(p.Entries), func(en PlanEntry) bool { return en.ID != entryID })
	pv, err := s.previewer(ctx, planID, entries)
	if err != nil {
		return PreviewList{}, err
	}
	for _, en := range entries {
		// It can go on a second list, so what it needs counts though it is on one.
		pv.add(en, true)
	}
	if len(pv.out.Entries) == 0 {
		return PreviewList{}, invalid(problem.NotAllowed, "only a recipe goes on a list")
	}
	return pv.out, nil
}

// previewer collects a preview against one plan's staples and the recipes of
// the entries it is for, read once for all of them (recipe.ListedByID): the
// statements do not grow with the entries or with what their recipes link.
type previewer struct {
	isStaple map[string]bool
	recipes  map[string]recipe.Listed // without one deleted since the plan was read
	out      PreviewList
}

func (s *Service) previewer(ctx context.Context, planID string, entries []PlanEntry) (*previewer, error) {
	staples, err := s.staples(ctx, planID)
	if err != nil {
		return nil, err
	}
	pv := &previewer{isStaple: map[string]bool{}, out: PreviewList{Entries: []PreviewEntry{}, Linked: []PreviewLinked{}}}
	for _, st := range staples {
		pv.isStaple[st.NameKey] = true
	}
	var ids []string
	for _, e := range entries {
		if e.RecipeID != nil && e.Servings != nil {
			ids = append(ids, *e.RecipeID)
		}
	}
	if pv.recipes, err = recipe.ListedByID(ctx, s.q, ids); err != nil {
		return nil, err
	}
	return pv, nil
}

// add previews e and, with needed, what it needs of the recipes it links;
// a free text or a recipe deleted since the plan was read adds nothing.
func (pv *previewer) add(e PlanEntry, needed bool) {
	if e.RecipeID == nil || e.Servings == nil {
		return
	}
	rec, ok := pv.recipes[*e.RecipeID]
	if !ok {
		return
	}
	base := float64(rec.Servings)
	servings := float64(*e.Servings)
	pe := PreviewEntry{
		EntryID: e.ID, Day: e.Day, Title: e.Title, Servings: *e.Servings, BaseServings: rec.Servings, AlreadyListed: len(e.Lists) > 0,
		Ingredients: pv.ingredients(rec.Groups, rec.Needs, base, servings),
	}
	pv.out.Entries = append(pv.out.Entries, pe)
	for _, n := range rec.Needs {
		if !needed {
			break
		}
		at := slices.IndexFunc(pv.out.Linked, func(l PreviewLinked) bool { return l.RecipeID == n.RecipeID })
		if at < 0 {
			at = len(pv.out.Linked)
			batch := float64(n.Servings)
			pv.out.Linked = append(pv.out.Linked, PreviewLinked{
				RecipeID: n.RecipeID, Title: n.Title, Batch: n.Servings, Ingredients: pv.ingredients(n.Groups, nil, batch, batch),
			})
		}
		l := &pv.out.Linked[at]
		l.For = append(l.For, PreviewNeed{EntryID: e.ID, Need: shopping.ScaleQuantity(n.Need, base, servings), Typed: n.Typed && servings == base})
	}
}

// ingredients previews the lines of groups, written for from servings, at to.
// The amount of a line that links one of needs is that need's.
func (pv *previewer) ingredients(groups []recipe.IngredientGroup, needs []recipe.LinkedNeed, from, to float64) []PreviewIngredient {
	out := []PreviewIngredient{}
	for g, grp := range groups {
		for i, ing := range grp.Ingredients {
			pi := PreviewIngredient{
				Group: g, Index: i, Name: ing.Name, Unit: ing.Unit, Staple: pv.isStaple[ingredient.Key(ing.Name)],
				LinkedRecipeID: ing.LinkedRecipeID,
			}
			if !ing.Needs(needs) {
				pi.LinkedAs = ing.LinkedAs
				if ing.Quantity != nil {
					pi.Quantity = new(shopping.Scaled(*ing.Quantity, recipe.Deref(ing.Unit), from, to))
				}
			}
			out = append(out, pi)
		}
	}
	return out
}
