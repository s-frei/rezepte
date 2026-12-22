package shopping

import (
	"context"
	"fmt"
	"math"
	"slices"
	"strings"

	"github.com/s-frei/rezepte/service/internal/db/sqlc"
	"github.com/s-frei/rezepte/service/internal/recipe"
)

// pieces are the units a list counts whole, as MEASURES has them in
// frontend/src/lib/recipe/measures.ts.
var pieces = []string{"", "stück", "stücke", "stk", "pc", "pcs", "piece", "pieces"}

// reopenGrown runs change and unticks what the list then shows more of: that
// is to buy again. An item without an amount keeps its tick, as does an egg
// that a third and two thirds of come to alike. testdata/grows.json holds the
// vectors the add dialog's words are tested against too. A restored meal does
// not pass here: its undo brings the ticks back.
func reopenGrown(ctx context.Context, q *sqlc.Queries, listID string, change func() error) error {
	before, err := tickedAmounts(ctx, q, listID)
	if err != nil {
		return err
	}
	if err := change(); err != nil || len(before) == 0 {
		return err
	}
	after, err := tickedAmounts(ctx, q, listID)
	if err != nil {
		return err
	}
	var grown []string
	for id, amount := range after {
		if was, ok := before[id]; ok && amount > was {
			grown = append(grown, id)
		}
	}
	if len(grown) == 0 {
		return nil
	}
	if err := q.SetShoppingItemsChecked(ctx, sqlc.SetShoppingItemsCheckedParams{ListID: listID, Ids: grown}); err != nil {
		return fmt.Errorf("untick grown items: %w", err)
	}
	return nil
}

// tickedAmounts is how much a list shows of each ticked item with an amount.
func tickedAmounts(ctx context.Context, q *sqlc.Queries, listID string) (map[string]float64, error) {
	rows, err := q.ListTickedShoppingAmounts(ctx, listID)
	if err != nil {
		return nil, fmt.Errorf("list ticked amounts: %w", err)
	}
	amounts := make(map[string]float64, len(rows))
	for _, r := range rows {
		servings := float64(r.Servings)
		if r.Linked != 0 {
			servings = Bought(r.Need, int(r.BaseServings), r.WholeBatch != 0)
		}
		unit := recipe.Deref(r.Unit)
		amount := Reads(Scaled(recipe.Deref(r.Quantity), unit, float64(r.BaseServings), servings), unit)
		if r.LinkedAs == "" && slices.Contains(pieces, strings.ToLower(strings.TrimSpace(unit))) {
			amount = math.Ceil(amount)
		}
		amounts[r.ID] = amount
	}
	return amounts, nil
}
