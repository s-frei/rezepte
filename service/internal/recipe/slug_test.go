package recipe

import (
	"strings"
	"testing"
)

func TestSlugify(t *testing.T) {
	cases := map[string]string{
		"Käsespätzle":                           "kaesespaetzle",
		"Rote Grütze mit Vanillesoße":           "rote-gruetze-mit-vanillesosse",
		"  Schweineschnitzel & Bratkartoffeln ": "schweineschnitzel-bratkartoffeln",
		"Crème brûlée":                          "creme-brulee",
		"!!!":                                   "",
	}
	for in, want := range cases {
		if got := Slugify(in); got != want {
			t.Errorf("Slugify(%q) = %q, want %q", in, got, want)
		}
	}
}

func TestNormalizeTags(t *testing.T) {
	got := NormalizeTags([]string{" Fleisch", "fleisch", "", "Süß ", "klassiker"})
	want := []string{"fleisch", "süß", "klassiker"}
	if len(got) != len(want) {
		t.Fatalf("got %v, want %v", got, want)
	}
	for i := range want {
		if got[i] != want[i] {
			t.Fatalf("got %v, want %v", got, want)
		}
	}
}

func TestUniqueSlugTakesTheFirstFreeNumber(t *testing.T) {
	for want, taken := range map[string][]string{
		"cookies":   {"cookies-2", "new"},
		"cookies-3": {"cookies", "cookies-2", "cookies-20-minutes"},
		"cookies-2": {"cookies", "cookies-3"}, // a gap is filled
		"new-2":     {"new"},
	} {
		base, _, _ := strings.Cut(want, "-")
		if got := UniqueSlug(base, taken); got != want {
			t.Errorf("UniqueSlug(%q, %v) = %q, want %q", base, taken, got, want)
		}
	}
}
