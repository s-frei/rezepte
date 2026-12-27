package shopping_test

import (
	"slices"
	"strings"
	"testing"

	"github.com/s-frei/rezepte/service/internal/db/dbtest"
	"github.com/s-frei/rezepte/service/internal/shopping"
)

// A tick, an untick, a typed item and a deletion make nothing grow, so they
// do not read the ticked amounts; a change of servings reads them before and
// after.
func TestOnlyAChangeThatCanGrowReadsTheTickedAmounts(t *testing.T) {
	k := newKitchen(t)
	l := k.add(k.tarte)
	flour, milk := k.item(l, "Yeast dough", "Flour"), k.item(l, "Yeast dough", "Milk")

	conn, seen := dbtest.Noted(t, k.conn)
	svc := shopping.NewService(conn)
	reads := func(change func() (shopping.List, error)) int {
		t.Helper()
		*seen = nil
		k.must(change())
		return len(slices.DeleteFunc(*seen, func(q string) bool { return !strings.Contains(q, "name: ListTickedShoppingAmounts ") }))
	}

	// Something is ticked throughout, or there would be nothing to compare.
	k.must(svc.SetChecked(t.Context(), k.a.ID, k.id, []string{k.item(l, "Custard", "Eggs").ID}, true))
	ids := []string{flour.ID}
	for _, c := range []struct {
		name   string
		change func() (shopping.List, error)
	}{
		{"a tick", func() (shopping.List, error) { return svc.SetChecked(t.Context(), k.a.ID, k.id, ids, true) }},
		{"an untick", func() (shopping.List, error) { return svc.SetChecked(t.Context(), k.a.ID, k.id, ids, false) }},
		{"a typed item", func() (shopping.List, error) { return svc.AddItem(t.Context(), k.a.ID, k.id, "2 l milk", nil, nil) }},
		{"a typed line", func() (shopping.List, error) { return svc.AddFree(t.Context(), k.a.ID, k.id, "1 kg sugar") }},
		{"pasted items", func() (shopping.List, error) { return svc.ImportItems(t.Context(), k.a.ID, k.id, "salt\npepper") }},
		{"a deletion", func() (shopping.List, error) { return svc.RemoveItems(t.Context(), k.a.ID, k.id, []string{milk.ID}) }},
	} {
		if got := reads(c.change); got != 0 {
			t.Errorf("%s read the ticked amounts %d times, want 0", c.name, got)
		}
	}
	k.must(svc.SetChecked(t.Context(), k.a.ID, k.id, ids, true))
	tarte := k.block(l, "Tarte").ID
	if got := reads(func() (shopping.List, error) { return svc.SetServings(t.Context(), k.a.ID, k.id, tarte, 4) }); got != 2 {
		t.Errorf("more servings read the ticked amounts %d times, want 2", got)
	}
	if got := reads(func() (shopping.List, error) { return svc.ClearChecked(t.Context(), k.a.ID, k.id) }); got != 0 {
		t.Errorf("clearing read the ticked amounts %d times, want 0", got)
	}
}
