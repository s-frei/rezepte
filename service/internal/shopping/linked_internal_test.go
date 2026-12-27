package shopping

import (
	"slices"
	"testing"

	"github.com/s-frei/rezepte/service/internal/db/sqlc"
	"github.com/s-frei/rezepte/service/internal/recipe"
)

// A line's key is worked out once, where the line is made, and matching reads
// that: a name is never normalized again per item it is held against. The
// lines here carry a key their name does not give, so a match proves it.
func TestMatchingReadsTheKeyALineWasMadeWith(t *testing.T) {
	groups := []recipe.IngredientGroup{{Ingredients: []recipe.Ingredient{
		{Name: "Tomatoes", Quantity: new(4.0)}, {Name: "Onions", Quantity: new(2.0)},
	}}}
	lines := allLines(groups)
	picked, err := pick(groups, []IngredientPick{{Index: 1}}, "include")
	if err != nil {
		t.Fatal(err)
	}
	if lines[0].key != "tomato" || lines[1].key != "onion" || picked[0].key != "onion" {
		t.Fatalf("keys = %q, %q and %q, want tomato, onion and onion", lines[0].key, lines[1].key, picked[0].key)
	}

	has := []sqlc.ListLinkedShoppingItemsRow{{ID: "a", NameKey: "flour", Quantity: new(2.0)}}
	odd := []pickedLine{{recipe.Ingredient{Name: "Never read", Quantity: new(4.0)}, nil, "flour"}}
	if got := match(odd, has); !slices.Equal(got, []string{"a"}) {
		t.Fatalf("match = %q, want the item of the line's key", got)
	}
	if !odd[0].isItem(has[0]) {
		t.Fatal("isItem did not go by the line's key")
	}
}
