package recipe

import (
	"context"
	"fmt"
	"iter"
	"slices"
	"strings"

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

// Unlinked returns groups with every line's link taken off, for a recipe
// saved before the ones it links are there. groups is left as it was.
func Unlinked(groups []IngredientGroup) []IngredientGroup {
	out := slices.Clone(groups)
	for g := range out {
		out[g].Ingredients = slices.Clone(out[g].Ingredients)
		for i := range out[g].Ingredients {
			out[g].Ingredients[i].LinkedRecipeID = nil
			out[g].Ingredients[i].LinkedAs = ""
		}
	}
	return out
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
	if len(linkTargets(groups)) == 0 {
		return nil
	}
	var circular []string
	if selfID != "" {
		var err error
		if _, circular, err = users(ctx, q, selfID); err != nil {
			return err
		}
	}
	// One statement for all of them, not one per line.
	targets, err := refs(ctx, q, linkTargets(groups))
	if err != nil {
		return err
	}
	for g, group := range groups {
		for i, ing := range group.Ingredients {
			if ing.LinkedRecipeID == nil {
				continue
			}
			refuse := func(code problem.Code, msg string) error {
				return &LinkError{Group: g, Ingredient: i, Field: "linkedRecipeId", Code: code, Msg: msg}
			}
			n := slices.IndexFunc(targets, func(r LinkRef) bool { return r.ID == *ing.LinkedRecipeID })
			if n < 0 {
				return refuse(problem.NotFound, ErrNotFound.Error())
			}
			target := targets[n]
			if target.ID == selfID {
				return refuse(problem.CircularLink, "a recipe cannot link itself")
			}
			if slices.Contains(circular, target.ID) {
				return refuse(problem.CircularLink, fmt.Sprintf("%q already leads back to this recipe", target.Title))
			}
		}
	}
	return nil
}

// linkedRecipes loads the recipes the lines of groups link, each once in the
// order of first use, in eight statements however many there are. Their own
// links are not followed; nameLinks names them.
func (s *Service) linkedRecipes(ctx context.Context, groups []IngredientGroup) ([]LinkedRecipe, error) {
	out := []LinkedRecipe{}
	ids := linkTargets(groups)
	if len(ids) == 0 {
		return out, nil
	}
	rows, err := s.q.ListRecipesByID(ctx, ids)
	if err != nil {
		return nil, fmt.Errorf("list linked recipes: %w", err)
	}
	content, err := s.contents(ctx, ids)
	if err != nil {
		return nil, fmt.Errorf("load linked recipes: %w", err)
	}
	for _, id := range ids {
		// One that is missing was deleted since the lines were read.
		i := slices.IndexFunc(rows, func(r sqlc.Recipe) bool { return r.ID == id })
		if i < 0 {
			continue
		}
		row, c := rows[i], content[id]
		out = append(out, LinkedRecipe{
			ID: row.ID, Slug: row.Slug, Title: row.Title, CoverImageID: row.CoverImageID,
			Servings: int(row.Servings), TotalMinutes: totalMinutes(row.PrepMinutes, row.CookMinutes),
			IngredientGroups: c.groups, Steps: c.steps, Images: c.images,
		})
	}
	return out, nil
}

// nameLinks names the recipes that the lines of each of linked link in turn,
// in one statement for all of them.
func (s *Service) nameLinks(ctx context.Context, linked []LinkedRecipe) error {
	var all []string
	for _, l := range linked {
		for _, id := range linkTargets(l.IngredientGroups) {
			if !slices.Contains(all, id) {
				all = append(all, id)
			}
		}
	}
	names, err := refs(ctx, s.q, all)
	if err != nil {
		return err
	}
	for i := range linked {
		linked[i].Links = []LinkRef{}
		for _, id := range linkTargets(linked[i].IngredientGroups) {
			if n := slices.IndexFunc(names, func(r LinkRef) bool { return r.ID == id }); n >= 0 {
				linked[i].Links = append(linked[i].Links, names[n])
			}
		}
	}
	return nil
}

// linkTargets are the ids the lines of groups link, each once in the order
// of first use.
func linkTargets(groups []IngredientGroup) []string {
	var ids []string
	for _, group := range groups {
		for _, ing := range group.Ingredients {
			if id := ing.LinkedRecipeID; id != nil && !slices.Contains(ids, *id) {
				ids = append(ids, *id)
			}
		}
	}
	return ids
}

// maxNameLength is how many characters Ingredient.Name takes; a title may have
// more, and the editor cuts it at the same place (nameOf in
// frontend/src/lib/recipe/form.ts).
const maxNameLength = 120

// titled returns groups with every line that links a recipe titles names under
// that title. A line keeps its own name where another line of its group has or
// gets the same: a step finds its line by name. groups is left as it was.
func titled(groups []IngredientGroup, titles map[string]string) []IngredientGroup {
	title := func(ing Ingredient) string {
		if ing.LinkedRecipeID == nil {
			return ""
		}
		t := []rune(titles[*ing.LinkedRecipeID])
		return strings.TrimSpace(string(t[:min(len(t), maxNameLength)]))
	}
	out := slices.Clone(groups)
	for g, group := range groups {
		out[g].Ingredients = slices.Clone(group.Ingredients)
		for i, ing := range group.Ingredients {
			name := title(ing)
			shared := slices.ContainsFunc(group.Ingredients, func(other Ingredient) bool {
				return other.Name != ing.Name && (other.Name == name || title(other) == name)
			})
			if name != "" && !shared {
				out[g].Ingredients[i].Name = name
			}
		}
	}
	return out
}

// WithCurrentTitles is the recipe's Input with every linked line, and the step
// references to it, under the current title of the recipe it links; the line
// itself stores the title of when it was saved.
func (r Recipe) WithCurrentTitles() Input {
	titles := make(map[string]string, len(r.LinkedRecipes))
	for _, l := range r.LinkedRecipes {
		titles[l.ID] = l.Title
	}
	in := r.Input
	in.IngredientGroups = titled(r.IngredientGroups, titles)
	in.Steps = slices.Clone(r.Steps)
	for s := range in.Steps {
		refs := slices.Clone(in.Steps[s].References)
		for n, ref := range refs {
			for g, group := range r.IngredientGroups {
				i := slices.IndexFunc(group.Ingredients, func(ing Ingredient) bool { return ing.Name == ref.IngredientName })
				if i >= 0 && Deref(group.Name) == Deref(ref.GroupName) {
					refs[n].IngredientName = in.IngredientGroups[g].Ingredients[i].Name
				}
			}
		}
		in.Steps[s].References = refs
	}
	return in
}

// keepTitle writes the title of recipe, which is about to be deleted, into
// the lines that link it: from then on their name is all that says what it was.
func keepTitle(ctx context.Context, q *sqlc.Queries, recipe sqlc.Recipe) error {
	holders, err := q.ListRecipeUsers(ctx, &recipe.ID)
	if err != nil {
		return fmt.Errorf("list users of recipe %s: %w", recipe.ID, err)
	}
	if len(holders) == 0 {
		return nil
	}
	ids := make([]string, len(holders))
	for i, holder := range holders {
		ids[i] = holder.ID
	}
	// What the loop reads of the holders, in four statements for all of them.
	held, lines, err := groupsAndLines(ctx, q, ids)
	if err != nil {
		return err
	}
	rows, err := q.ListRecipesByID(ctx, ids)
	if err != nil {
		return fmt.Errorf("list users of recipe %s: %w", recipe.ID, err)
	}
	tagRows, err := q.ListTagNamesForRecipes(ctx, ids)
	if err != nil {
		return fmt.Errorf("list tag names of the users of recipe %s: %w", recipe.ID, err)
	}
	tags := map[string][]string{}
	for _, t := range tagRows {
		tags[t.RecipeID] = append(tags[t.RecipeID], t.Name)
	}
	for _, row := range rows {
		groups := titled(held[row.ID], map[string]string{recipe.ID: recipe.Title})
		n := 0
		for _, group := range groups {
			for _, ing := range group.Ingredients {
				if line := lines[row.ID][n]; ing.Name != line.Name {
					if err := q.RenameIngredient(ctx, sqlc.RenameIngredientParams{Name: ing.Name, ID: line.ID}); err != nil {
						return fmt.Errorf("rename ingredient %s: %w", line.ID, err)
					}
				}
				n++
			}
		}
		// The search finds a recipe by the names of its ingredients.
		in := Input{Title: row.Title, Description: row.Description, IngredientGroups: groups}
		if err := reindex(ctx, q, row.ID, in, tags[row.ID]); err != nil {
			return err
		}
	}
	return nil
}

// LinkedServings is how many servings of a linked recipe, which makes
// linkedServings of them, the line ing needs at its own recipe's servings.
func LinkedServings(ing Ingredient, linkedServings int) float64 {
	if ing.LinkedAs == LinkRecipes {
		return Deref(ing.Quantity) * float64(linkedServings)
	}
	return Deref(ing.Quantity)
}

// LinkedNeed is one recipe that the lines of another link, as a shopping
// list takes it: its ingredients, where a link of its own is a name only.
type LinkedNeed struct {
	RecipeID string
	Title    string
	Servings int     // what the ingredients in Groups make
	Need     float64 // servings all linking lines need, at the linking recipe's servings
	Typed    bool    // Need is the servings one line has, as somebody typed them
	Groups   []IngredientGroup
}

// Listed is a recipe as a shopping list takes it: its ingredient groups, a
// linked line under its recipe's current title, and the recipes they link in
// the order of first use. One without ingredients has no LinkedNeed: its line
// is bought as it stands, as that of a deleted recipe is.
type Listed struct {
	Title    string
	Servings int
	Groups   []IngredientGroup
	Needs    []LinkedNeed
}

// ListedByID loads recipes as shopping lists take them, by id, in seven
// statements at most however many they are and link; an id no recipe has is
// left out. What it returns is read, never changed: the caller holds it for
// one request and hands it to every add.
func ListedByID(ctx context.Context, q *sqlc.Queries, ids []string) (map[string]Listed, error) {
	out := map[string]Listed{}
	rows, groups, targets, err := listed(ctx, q, ids)
	if err != nil {
		return nil, err
	}
	linked, err := LinkedByID(ctx, q, targets)
	if err != nil {
		return nil, err
	}
	for _, r := range rows {
		l := Listed{Title: r.Title, Servings: r.Servings, Groups: groups[r.ID]}
		if l.Groups == nil {
			l.Groups = []IngredientGroup{}
		}
		for _, id := range linkTargets(l.Groups) {
			n, ok := linked[id]
			if !ok {
				continue // deleted since the lines were read
			}
			for ing := range linksTo(l.Groups, id) {
				n.Typed = n.Need == 0 && ing.LinkedAs == LinkServings
				n.Need += LinkedServings(*ing, n.Servings)
				ing.Name = n.Title
			}
			if slices.ContainsFunc(n.Groups, func(g IngredientGroup) bool { return len(g.Ingredients) > 0 }) {
				l.Needs = append(l.Needs, n)
			}
		}
		out[r.ID] = l
	}
	return out, nil
}

// LinkedByID loads recipes as others that link them take them to a shopping
// list, without a need, by id in four statements at most; an id no recipe has
// is left out. A link of their own is a line like any other, its amount in
// the form it was written in.
func LinkedByID(ctx context.Context, q *sqlc.Queries, ids []string) (map[string]LinkedNeed, error) {
	out := map[string]LinkedNeed{}
	rows, groups, targets, err := listed(ctx, q, ids)
	if err != nil {
		return nil, err
	}
	nested, err := refs(ctx, q, targets)
	if err != nil {
		return nil, err
	}
	for _, r := range rows {
		n := LinkedNeed{RecipeID: r.ID, Title: r.Title, Servings: r.Servings, Groups: groups[r.ID]}
		if n.Groups == nil {
			n.Groups = []IngredientGroup{}
		}
		for _, to := range nested {
			for ing := range linksTo(n.Groups, to.ID) {
				ing.Name, ing.LinkedRecipeID = to.Title, nil
			}
		}
		out[r.ID] = n
	}
	return out, nil
}

// listed reads the recipes ids with their ingredient groups by id, in three
// statements, and names the recipes their lines link, each once.
func listed(ctx context.Context, q *sqlc.Queries, ids []string) (rows []LinkRef, groups map[string][]IngredientGroup, targets []string, err error) {
	ids = slices.Compact(slices.Sorted(slices.Values(ids)))
	if rows, err = refs(ctx, q, ids); err != nil || len(rows) == 0 {
		return nil, nil, nil, err
	}
	if groups, _, err = groupsAndLines(ctx, q, ids); err != nil {
		return nil, nil, nil, err
	}
	for _, r := range rows {
		targets = append(targets, linkTargets(groups[r.ID])...)
	}
	return rows, groups, targets, nil
}

// Needs reports whether ing links one of needs, which goes on a list as an
// entry of its own.
func (ing Ingredient) Needs(needs []LinkedNeed) bool {
	return ing.LinkedRecipeID != nil && slices.ContainsFunc(needs, func(n LinkedNeed) bool { return n.RecipeID == *ing.LinkedRecipeID })
}

// linksTo are the lines of groups that link the recipe id, to change in place.
func linksTo(groups []IngredientGroup, id string) iter.Seq[*Ingredient] {
	return func(yield func(*Ingredient) bool) {
		for _, g := range groups {
			for i := range g.Ingredients {
				ing := &g.Ingredients[i]
				if ing.LinkedRecipeID != nil && *ing.LinkedRecipeID == id && !yield(ing) {
					return
				}
			}
		}
	}
}

// refs names the recipes ids, in their order.
func refs(ctx context.Context, q *sqlc.Queries, ids []string) ([]LinkRef, error) {
	out := []LinkRef{}
	if len(ids) == 0 {
		return out, nil
	}
	rows, err := q.ListRecipeRefs(ctx, ids)
	if err != nil {
		return nil, fmt.Errorf("list recipe refs: %w", err)
	}
	for _, r := range rows {
		out = append(out, LinkRef{Ref{ID: r.ID, Slug: r.Slug, Title: r.Title, CoverImageID: r.CoverImageID}, int(r.Servings)})
	}
	slices.SortFunc(out, func(a, b LinkRef) int {
		return slices.Index(ids, a.ID) - slices.Index(ids, b.ID)
	})
	return out, nil
}

// users returns the recipes with a line that links id, by title, and the ids
// of every recipe that leads to id through any chain, by id: two statements
// however many lead to it.
func users(ctx context.Context, q *sqlc.Queries, id string) (usedIn []Ref, cannotLink []string, err error) {
	rows, err := q.ListRecipeUsers(ctx, &id)
	if err != nil {
		return nil, nil, fmt.Errorf("list users of recipe %s: %w", id, err)
	}
	usedIn = make([]Ref, len(rows))
	for i, r := range rows {
		usedIn[i] = Ref(r)
	}
	if cannotLink, err = q.ListRecipesLeadingTo(ctx, &id); err != nil {
		return nil, nil, fmt.Errorf("list recipes leading to %s: %w", id, err)
	}
	return usedIn, cannotLink, nil
}
