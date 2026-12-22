package shopping

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"math"
	"slices"

	"github.com/s-frei/rezepte/service/internal/db/sqlc"
	"github.com/s-frei/rezepte/service/internal/problem"
	"github.com/s-frei/rezepte/service/internal/recipe"
)

// wholeSlack is how much more than whole recipes still counts as whole. An
// amount in "×" is stored with three decimals, so 0.667 × of 3 servings,
// tripled, is 2.001 recipes. frontend/src/lib/recipe/links.ts says why 1 %.
const wholeSlack = 1.01

// Bought is how many servings of a linked recipe go on a list when need are
// needed and batch are one recipe: need itself, or with whole as many whole
// recipes as cover it. A need that is whole recipes but for rounding is those
// recipes, so their amounts stay as typed. testdata/need.json holds the
// vectors the browser's copy is tested against too.
func Bought(need float64, batch int, whole bool) float64 {
	recipes := need / float64(batch)
	count := math.Round(recipes)
	if recipes > count*wholeSlack {
		count = math.Ceil(recipes)
	}
	full := count * float64(batch)
	if whole || need*wholeSlack >= full {
		return full
	}
	return need
}

// placeLinked fills in what each block of a linked recipe is for and what
// each other entry links, and moves every such block behind the first entry
// that needs it.
func placeLinked(entries []Entry, needs []sqlc.ListShoppingEntryNeedsRow) []Entry {
	blocks := map[string]*Entry{}
	for i := range entries {
		entries[i].Links = []EntryLink{}
		if entries[i].Linked != nil {
			blocks[entries[i].ID] = &entries[i]
		}
	}
	byEntry := map[string][]sqlc.ListShoppingEntryNeedsRow{}
	for _, n := range needs {
		byEntry[n.EntryID] = append(byEntry[n.EntryID], n)
	}
	for i := range entries {
		e := &entries[i]
		for _, n := range byEntry[e.ID] {
			link := EntryLink{EntryID: n.LinkedEntryID, RecipeID: n.RecipeID, Title: n.Title}
			if b := blocks[recipe.Deref(n.LinkedEntryID)]; b != nil {
				// The recipe may have been renamed between two adds.
				link.Title = b.Title
				need := ScaleQuantity(n.Need, float64(e.BaseServings), float64(e.Servings))
				b.Linked.Need += need
				b.Linked.For = append(b.Linked.For, NeedRef{EntryID: e.ID, Title: e.Title, Need: need, Typed: n.Typed})
			}
			e.Links = append(e.Links, link)
		}
	}
	out := make([]Entry, 0, len(entries))
	for _, e := range entries {
		if e.Linked != nil {
			continue
		}
		out = append(out, e)
		for _, link := range e.Links {
			if b := blocks[recipe.Deref(link.EntryID)]; b != nil && b.Linked.For[0].EntryID == e.ID {
				b.Linked.Bought = Bought(b.Linked.Need, b.BaseServings, b.Linked.Whole)
				out = append(out, *b)
			}
		}
	}
	return out
}

// checkLinked refuses adds that name one recipe twice.
func checkLinked(adds []LinkedAdd) error {
	seen := map[string]bool{}
	for i, a := range adds {
		if seen[a.RecipeID] {
			return InvalidAt(fmt.Sprintf("linked[%d].recipeId", i), problem.NotUnique, "each linked recipe is given once")
		}
		seen[a.RecipeID] = true
	}
	return nil
}

// addLinked records what the lines of an entry need of the recipes they link,
// and puts each of those a picked line links in its block (join). One no
// picked line links is left out of the add; its need is kept without a block,
// as that of a block taken off the list is. adds refines single linked
// recipes; one it names that no picked line links is ignored, since a plan
// sends one adds for all its recipes.
func (s *Service) addLinked(ctx context.Context, q *sqlc.Queries, userID, listID, entryID string, picked []pickedLine, needs []recipe.LinkedNeed, adds []LinkedAdd) error {
	for position, n := range needs {
		row := sqlc.InsertShoppingEntryNeedParams{EntryID: entryID, Position: int64(position), RecipeID: &n.RecipeID, Title: n.Title, Need: n.Need, Batch: int64(n.Servings)}
		need := 0.0
		for _, p := range picked {
			if p.LinkedRecipeID != nil && *p.LinkedRecipeID == n.RecipeID {
				need += recipe.LinkedServings(p.Ingredient, n.Servings)
			}
		}
		if need == 0 {
			if err := q.InsertShoppingEntryNeed(ctx, row); err != nil {
				return fmt.Errorf("insert shopping entry need: %w", err)
			}
			continue
		}
		var add LinkedAdd
		at := slices.IndexFunc(adds, func(a LinkedAdd) bool { return a.RecipeID == n.RecipeID })
		if at >= 0 {
			add = adds[at]
		}
		lines, err := linkedLines(n, add, fmt.Sprintf("linked[%d].include", at))
		if err != nil {
			return err
		}
		if err := s.join(ctx, q, userID, listID, n, lines, add.Whole, func(blockID string, base, perServing float64) error {
			row.LinkedEntryID, row.Need, row.Batch = &blockID, need*perServing, int64(base)
			return q.InsertShoppingEntryNeed(ctx, row)
		}); err != nil {
			return err
		}
	}
	return nil
}

// join puts lines of the linked recipe n in its block: the one on the list,
// which gains the ingredients it lacks, or a new one. A block bought as whole
// recipes that still cover the need stays as it is, or a line someone took
// off would come back for nothing. record stores the needs that make it grow;
// base is the servings one batch of the block makes and perServing how many of
// them one of n's is, since a block counts in the servings, and batches of the
// size, its recipe had when it was added.
func (s *Service) join(ctx context.Context, q *sqlc.Queries, userID, listID string, n recipe.LinkedNeed, lines []pickedLine, whole bool, record func(blockID string, base, perServing float64) error) error {
	perServing := 1.0
	block, err := q.GetLinkedShoppingEntry(ctx, sqlc.GetLinkedShoppingEntryParams{ListID: listID, RecipeID: &n.RecipeID})
	switch {
	case errors.Is(err, sql.ErrNoRows):
		block = sqlc.GetLinkedShoppingEntryRow{ID: newID(), BaseServings: int64(n.Servings)}
		if err := q.InsertLinkedShoppingEntry(ctx, sqlc.InsertLinkedShoppingEntryParams{
			ID: block.ID, ListID: listID, RecipeID: &n.RecipeID, Title: n.Title,
			Servings: block.BaseServings, CreatedAt: s.stamp(), AddedBy: &userID,
		}); err != nil {
			return fmt.Errorf("insert linked shopping entry: %w", err)
		}
	case err != nil:
		return fmt.Errorf("get linked shopping entry: %w", err)
	default:
		has, err := q.ListShoppingEntryItems(ctx, &block.ID)
		if err != nil {
			return fmt.Errorf("list shopping entry items: %w", err)
		}
		if block.Hidden {
			// What was bought for a meal since removed is not there for this
			// one. The row stays, for that meal's undo.
			if err := startOver(ctx, q, block.ID); err != nil {
				return err
			}
		}
		grown, items := meet(n.Groups, lines, n.Servings, int(block.BaseServings), has)
		perServing = float64(block.BaseServings) / float64(n.Servings) * grown
		lines = lacking(lines, items)
	}
	if err := record(block.ID, float64(block.BaseServings), perServing); err != nil {
		return fmt.Errorf("record shopping entry need: %w", err)
	}
	if block.WholeBatch != 0 && !block.Hidden {
		now, err := q.GetLinkedShoppingEntry(ctx, sqlc.GetLinkedShoppingEntryParams{ListID: listID, RecipeID: &n.RecipeID})
		if err != nil {
			return fmt.Errorf("get linked shopping entry: %w", err)
		}
		batch := int(block.BaseServings)
		if Bought(now.Need, batch, true) == Bought(block.Need, batch, true) {
			lines = nil
		}
	}
	if err := s.insertPicked(ctx, q, listID, block.ID, lines); err != nil {
		return err
	}
	if whole {
		if err := q.SetShoppingEntryWhole(ctx, sqlc.SetShoppingEntryWholeParams{WholeBatch: 1, ID: block.ID}); err != nil {
			return fmt.Errorf("set linked entry whole: %w", err)
		}
	}
	return nil
}

// meetNeeds puts the needs of recipe n that have no block into it, of one
// entry or of all on the list, with lines of n. It returns the servings of n
// they need together, 0 when there are none and nothing was done.
func (s *Service) meetNeeds(ctx context.Context, q *sqlc.Queries, userID, listID string, entryID *string, n recipe.LinkedNeed, lines []pickedLine) (float64, error) {
	unmet, err := q.ListUnmetShoppingNeeds(ctx, sqlc.ListUnmetShoppingNeedsParams{ListID: listID, RecipeID: &n.RecipeID, EntryID: entryID})
	if err != nil {
		return 0, fmt.Errorf("list unmet shopping needs: %w", err)
	}
	if len(unmet) == 0 {
		return 0, nil
	}
	total := 0.0
	err = s.join(ctx, q, userID, listID, n, lines, false, func(blockID string, base, perServing float64) error {
		for _, u := range unmet {
			need := recounted(u, n.Servings, base, perServing)
			total += need / perServing * u.Times
			if err := q.MeetShoppingEntryNeed(ctx, sqlc.MeetShoppingEntryNeedParams{
				LinkedEntryID: &blockID, Title: n.Title, Need: need, Batch: int64(base), EntryID: u.EntryID, Position: u.Position,
			}); err != nil {
				return err
			}
		}
		return nil
	})
	return total, err
}

// recounted is a need that has no block, in the servings of one of base
// servings a batch. One counted in the recipe as it is today, which makes
// servings, converts as an add does (perServing). One counted before the
// recipe was edited is that many batches, which a block it came off still has.
func recounted(u sqlc.ListUnmetShoppingNeedsRow, servings int, base, perServing float64) float64 {
	if u.Batch == int64(servings) {
		return u.Need * perServing
	}
	return ScaleQuantity(u.Need, float64(u.Batch), base)
}

// links says whether an entry of the list links the recipe; without it there
// is nothing to put back or take off.
func links(ctx context.Context, q *sqlc.Queries, listID, entryID, recipeID string) error {
	linked, err := q.ShoppingEntryLinks(ctx, sqlc.ShoppingEntryLinksParams{EntryID: entryID, RecipeID: &recipeID, ListID: listID})
	if err != nil {
		return fmt.Errorf("get shopping entry link: %w", err)
	}
	if !linked {
		return ErrNotFound
	}
	return nil
}

// AddLink puts what an entry needs of a linked recipe back on the list, after
// its block was taken off or left out of the add. One that is there stays.
func (s *Service) AddLink(ctx context.Context, userID, listID, entryID, recipeID string) (List, error) {
	return s.mutate(ctx, userID, listID, func(q *sqlc.Queries) error {
		if err := dropEmptyEntries(ctx, q, listID); err != nil {
			return err
		}
		n, err := recipe.Linked(ctx, q, recipeID)
		if errors.Is(err, sql.ErrNoRows) {
			return ErrRecipeNotFound
		}
		if err != nil {
			return err
		}
		if err := links(ctx, q, listID, entryID, recipeID); err != nil {
			return err
		}
		_, err = s.meetNeeds(ctx, q, userID, listID, &entryID, n, allLines(n.Groups))
		return err
	})
}

// RemoveLink takes what an entry needs of a linked recipe off the list, and
// the block with it when nothing else needs it. One that is off stays off.
func (s *Service) RemoveLink(ctx context.Context, userID, listID, entryID, recipeID string) (List, error) {
	return s.mutate(ctx, userID, listID, func(q *sqlc.Queries) error {
		if err := links(ctx, q, listID, entryID, recipeID); err != nil {
			return err
		}
		if err := q.UnmeetShoppingEntryNeed(ctx, sqlc.UnmeetShoppingEntryNeedParams{EntryID: entryID, RecipeID: &recipeID}); err != nil {
			return fmt.Errorf("take need off its block: %w", err)
		}
		return dropEmptyEntries(ctx, q, listID)
	})
}

// meet holds lines of a recipe that makes servings today against the items a
// block of base servings has: how much larger a batch is now (batchRatio), and
// the item of each line (match). It gives lines the amounts of the block's
// batch.
func meet(groups []recipe.IngredientGroup, lines []pickedLine, servings, base int, has []sqlc.ListShoppingEntryItemsRow) (grown float64, items []string) {
	grown = 1
	if servings != base {
		grown = batchRatio(groups, has)
	}
	for i := range lines {
		if grown != 1 && lines[i].Quantity != nil {
			lines[i].Quantity = new(*lines[i].Quantity / grown)
		}
	}
	return grown, match(lines, has)
}

// startOver unticks a block's items and buys it by need again.
func startOver(ctx context.Context, q *sqlc.Queries, blockID string) error {
	if err := q.UntickShoppingEntry(ctx, &blockID); err != nil {
		return fmt.Errorf("untick shopping entry: %w", err)
	}
	if err := q.SetShoppingEntryWhole(ctx, sqlc.SetShoppingEntryWholeParams{ID: blockID}); err != nil {
		return fmt.Errorf("set linked entry whole: %w", err)
	}
	return nil
}

// batchRatio is how much larger one batch of a recipe is now than the one
// whose items a block has. The first line decides that has an amount on both
// sides and whose name the recipe lists once; without one, the batch is taken
// to be the same.
func batchRatio(groups []recipe.IngredientGroup, has []sqlc.ListShoppingEntryItemsRow) float64 {
	lines := allLines(groups)
	listed := map[string]int{}
	for _, p := range lines {
		listed[p.key]++
	}
	for _, p := range lines {
		if listed[p.key] != 1 {
			continue
		}
		i := slices.IndexFunc(has, p.isItem)
		if i >= 0 && recipe.Deref(p.Quantity) > 0 && recipe.Deref(has[i].Quantity) > 0 {
			return *p.Quantity / *has[i].Quantity
		}
	}
	return 1
}

// isItem reports whether it is this line on a list, whatever its amount.
func (p pickedLine) isItem(it sqlc.ListShoppingEntryItemsRow) bool {
	return it.NameKey == p.key && recipe.Deref(it.Unit) == recipe.Deref(p.Unit) &&
		recipe.Deref(it.GroupName) == recipe.Deref(p.group)
}

// linkedLines are the lines of a linked recipe that add picks, all without a
// pick; a pick of no line is an ErrInvalid at field.
func linkedLines(n recipe.LinkedNeed, add LinkedAdd, field string) ([]pickedLine, error) {
	if add.Include != nil {
		if len(add.Include) == 0 {
			return nil, InvalidAt(field, problem.Required, "pick at least one ingredient of "+n.Title)
		}
		return pick(n.Groups, add.Include, field)
	}
	return allLines(n.Groups), nil
}

func allLines(groups []recipe.IngredientGroup) (lines []pickedLine) {
	for _, g := range groups {
		for _, ing := range g.Ingredients {
			lines = append(lines, newPickedLine(ing, g.Name))
		}
	}
	return lines
}

// lacking are the lines without an item.
func lacking(lines []pickedLine, items []string) (out []pickedLine) {
	for i, item := range items {
		if item == "" {
			out = append(out, lines[i])
		}
	}
	return out
}

// match is the id of the item that has holds for each line, "" for none. An
// item stands for one line of its name, unit and group: the one with its
// amount if there is one, else any, since the recipe may have changed since.
//
// ponytail: every line looks through the items left, lines x items compares
// of three strings; both are one recipe's lines. Group the items by key in a
// map if a recipe ever has thousands.
func match(lines []pickedLine, has []sqlc.ListShoppingEntryItemsRow) []string {
	ids := make([]string, len(lines))
	has = slices.Clone(has)
	for _, exact := range []bool{true, false} {
		for i, p := range lines {
			if ids[i] != "" {
				continue
			}
			at := slices.IndexFunc(has, func(it sqlc.ListShoppingEntryItemsRow) bool {
				return p.isItem(it) && (!exact || recipe.Deref(it.Quantity) == recipe.Deref(p.Quantity))
			})
			if at >= 0 {
				ids[i] = has[at].ID
				has = slices.Delete(has, at, at+1)
			}
		}
	}
	return ids
}

// LinkedRecipes says how each linked recipe on a list meets its block there,
// by the rules an add follows, and what entries miss of it. A block whose
// recipe is deleted has none. It reads as Get does, outside a transaction: one
// here would hold the database's write lock for a hundred statements that
// write nothing.
func (s *Service) LinkedRecipes(ctx context.Context, userID, listID string) ([]LinkedOnList, error) {
	l, err := get(ctx, s.q, userID, listID)
	if err != nil {
		return nil, err
	}
	blocks := map[string]Entry{}
	var ids []string
	for _, e := range l.Entries {
		if e.Linked != nil && e.RecipeID != nil {
			blocks[*e.RecipeID] = e
			ids = append(ids, *e.RecipeID)
		}
		for _, link := range e.Links {
			if link.EntryID == nil && link.RecipeID != nil {
				ids = append(ids, *link.RecipeID)
			}
		}
	}
	slices.Sort(ids)
	out := []LinkedOnList{}
	for _, id := range slices.Compact(ids) {
		n, err := recipe.Linked(ctx, s.q, id)
		if errors.Is(err, sql.ErrNoRows) {
			continue // deleted since the list was read
		}
		if err != nil {
			return nil, err
		}
		r, err := onList(ctx, s.q, listID, n, blocks[id])
		if err != nil {
			return nil, err
		}
		out = append(out, r)
	}
	return out, nil
}

// onList is the linked recipe n against its block, the zero Entry for none.
func onList(ctx context.Context, q *sqlc.Queries, listID string, n recipe.LinkedNeed, block Entry) (LinkedOnList, error) {
	r := LinkedOnList{RecipeID: n.RecipeID, Batch: float64(n.Servings), Items: []LinkedItem{}, Missing: []NeedRef{}}
	base, perServing := float64(n.Servings), 1.0
	if block.ID != "" {
		has, err := q.ListShoppingEntryItems(ctx, &block.ID)
		if err != nil {
			return r, fmt.Errorf("list shopping entry items: %w", err)
		}
		grown, ids := meet(n.Groups, allLines(n.Groups), n.Servings, block.BaseServings, has)
		base = float64(block.BaseServings)
		r.Batch = base * grown
		perServing = r.Batch / float64(n.Servings)
		for g, group := range n.Groups {
			for i := range group.Ingredients {
				if ids[0] != "" {
					r.Items = append(r.Items, LinkedItem{IngredientPick{Group: g, Index: i}, ids[0]})
				}
				ids = ids[1:]
			}
		}
	}
	unmet, err := q.ListUnmetShoppingNeeds(ctx, sqlc.ListUnmetShoppingNeedsParams{ListID: listID, RecipeID: &n.RecipeID})
	if err != nil {
		return r, fmt.Errorf("list unmet shopping needs: %w", err)
	}
	for _, u := range unmet {
		r.Missing = append(r.Missing, NeedRef{EntryID: u.EntryID, Title: u.Title, Need: recounted(u, n.Servings, base, perServing) / perServing * u.Times, Typed: u.Typed && u.Batch == int64(n.Servings)})
	}
	return r, nil
}

// isLinked reports whether an entry of the list is a linked recipe's block.
func isLinked(ctx context.Context, q *sqlc.Queries, listID, entryID string) (bool, error) {
	linked, err := q.IsLinkedShoppingEntry(ctx, sqlc.IsLinkedShoppingEntryParams{ID: entryID, ListID: listID})
	if errors.Is(err, sql.ErrNoRows) {
		return false, ErrNotFound
	}
	if err != nil {
		return false, fmt.Errorf("get shopping entry: %w", err)
	}
	return linked != 0, nil
}

// SetWhole says whether a linked recipe's block is bought as whole recipes.
func (s *Service) SetWhole(ctx context.Context, userID, listID, entryID string, whole bool) (List, error) {
	return s.mutate(ctx, userID, listID, func(q *sqlc.Queries) error {
		if linked, err := isLinked(ctx, q, listID, entryID); err != nil {
			return err
		} else if !linked {
			return InvalidAt("whole", problem.Invalid, "only the block of a linked recipe is bought as whole recipes")
		}
		p := sqlc.SetShoppingEntryWholeParams{ID: entryID}
		if whole {
			p.WholeBatch = 1
		}
		if err := q.SetShoppingEntryWhole(ctx, p); err != nil {
			return fmt.Errorf("set linked entry whole: %w", err)
		}
		return nil
	})
}
