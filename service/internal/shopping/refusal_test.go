package shopping_test

import (
	"errors"
	"testing"

	"github.com/s-frei/rezepte/service/internal/problem"
	"github.com/s-frei/rezepte/service/internal/shopping"
)

// TestRefusalIsCoded: a service refusal names its field, its reason and the
// bound it broke.
func TestRefusalIsCoded(t *testing.T) {
	_, blank := shopping.Clean("name", "   ", 80)
	_, long := shopping.Clean("name", "abcdef", 5)
	for name, c := range map[string]struct {
		err      error
		location string
		code     problem.Code
		limit    float64 // negative for none
	}{
		"no servings":       {shopping.CheckServings(0), "body.servings", problem.BelowMin, 1},
		"too many servings": {shopping.CheckServings(100), "body.servings", problem.AboveMax, 99},
		"blank":             {blank, "body.name", problem.Blank, -1},
		"too long":          {long, "body.name", problem.TooLong, 5},
		"by its message":    {shopping.InvalidAt("listId", problem.NeedsExactlyOne, "give either"), "body.listId", problem.NeedsExactlyOne, -1},
	} {
		var got *problem.ErrorModel
		if !errors.As(shopping.Refusal(c.err, "fallback"), &got) || got.Status != 422 || len(got.Errors) != 1 {
			t.Errorf("%s: got %+v", name, got)
			continue
		}
		d := got.Errors[0]
		if d.Location != c.location || d.Code != c.code || (c.limit < 0) != (d.Limit == nil) || (d.Limit != nil && *d.Limit != c.limit) {
			t.Errorf("%s: got %+v, want %s %s %v", name, d, c.location, c.code, c.limit)
		}
	}
	if shopping.CheckServings(4) != nil {
		t.Error("4 servings are fine")
	}
}
