package shopping_test

import (
	"context"
	"database/sql"
	"database/sql/driver"
	"slices"
	"strings"
	"testing"

	"modernc.org/sqlite"

	"github.com/s-frei/rezepte/service/internal/shopping"
)

// noted opens database/sql connections that note every statement they
// prepare; without the driver's shortcuts, database/sql prepares them all.
type noted struct {
	dsn  string
	seen *[]string
}

func (n noted) Connect(context.Context) (driver.Conn, error) {
	c, err := (&sqlite.Driver{}).Open(n.dsn)
	return notedConn{c, n.seen}, err
}

func (n noted) Driver() driver.Driver { return &sqlite.Driver{} }

type notedConn struct {
	driver.Conn
	seen *[]string
}

func (c notedConn) Prepare(query string) (driver.Stmt, error) {
	*c.seen = append(*c.seen, query)
	return c.Conn.Prepare(query)
}

// A tick, an untick, a typed item and a deletion make nothing grow, so they
// do not read the ticked amounts; a change of servings reads them before and
// after.
func TestOnlyAChangeThatCanGrowReadsTheTickedAmounts(t *testing.T) {
	k := newKitchen(t)
	l := k.add(k.tarte)
	flour, milk := k.item(l, "Yeast dough", "Flour"), k.item(l, "Yeast dough", "Milk")

	var path string
	if err := k.conn.QueryRow(`SELECT file FROM pragma_database_list WHERE name = 'main'`).Scan(&path); err != nil {
		t.Fatal(err)
	}
	var seen []string
	conn := sql.OpenDB(noted{"file:" + path + "?_pragma=busy_timeout(5000)&_pragma=foreign_keys(ON)&_txlock=immediate", &seen})
	t.Cleanup(func() { _ = conn.Close() })
	svc := shopping.NewService(conn)
	reads := func(change func() (shopping.List, error)) int {
		t.Helper()
		seen = nil
		k.must(change())
		return len(slices.DeleteFunc(seen, func(q string) bool { return !strings.Contains(q, "name: ListTickedShoppingAmounts ") }))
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
