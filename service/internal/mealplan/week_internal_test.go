package mealplan

import (
	"errors"
	"testing"

	"github.com/s-frei/rezepte/service/internal/problem"
	"github.com/s-frei/rezepte/service/internal/shopping"
)

func TestCheckDayIsCoded(t *testing.T) {
	day := "montag"
	var fe *shopping.FieldError
	if err := checkDay(&day); !errors.As(err, &fe) || fe.Location != "day" || fe.Code != problem.NotDate {
		t.Errorf("checkDay(montag) = %v", err)
	}
}

func TestCheckRangeIsCoded(t *testing.T) {
	for name, c := range map[string]struct {
		from, to string
		code     problem.Code
		limit    bool
	}{
		"backward": {"2026-03-02", "2026-03-01", problem.RangeReversed, false},
		"too long": {"2026-01-01", "2026-06-01", problem.RangeTooLong, true},
		"no day":   {"montag", "2026-03-01", problem.NotDate, false},
	} {
		var fe *shopping.FieldError
		err := checkRange(c.from, c.to)
		if !errors.As(err, &fe) || fe.Code != c.code || (fe.Limit != nil) != c.limit || (c.limit && *fe.Limit != maxSpan) {
			t.Errorf("%s: %v", name, err)
		}
	}
}
