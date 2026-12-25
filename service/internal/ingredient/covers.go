package ingredient

import (
	"slices"
	"strings"
	"unicode/utf8"
)

// IsWater reports whether a key is plain water, which never counts as missing.
func IsWater(key string) bool { return key == "wasser" || key == "water" }

// Covers reports whether a pantry ingredient (have) serves a recipe
// ingredient (need). Both arguments are keys as returned by Key. Names match
// when they are equal, when one is the last word of the other, or when one
// single word of at least four runes ends the other's last word
// (Gurke/Salatgurke, Essig/Rotweinessig).
//
// ponytail: suffix matching on compound words, not a decompounder; false
// positives like Reis/Preis are possible. Add an exclusion list if that bites.
func Covers(have, need string) bool {
	if have == need {
		return true
	}
	a, b := lastWord(have), lastWord(need)
	return b == have || a == need ||
		(strings.HasSuffix(b, have) && oneLongWord(have)) ||
		(strings.HasSuffix(a, need) && oneLongWord(need))
}

func lastWord(key string) string {
	w := strings.FieldsFunc(key, func(r rune) bool { return r == ' ' || r == '-' })
	if len(w) == 0 {
		return ""
	}
	return w[len(w)-1]
}

func oneLongWord(key string) bool {
	return utf8.RuneCountInString(key) >= 4 && !strings.ContainsAny(key, " -")
}

// Index finds the keys Covers pairs with a key without comparing them all.
type Index struct {
	keys map[string]bool
	ends map[string][]string // the keys a name ends, by that name
}

// NewIndex indexes distinct keys.
func NewIndex(keys []string) Index {
	x := Index{keys: make(map[string]bool, len(keys)), ends: map[string][]string{}}
	for _, key := range keys {
		x.keys[key] = true
		for _, end := range endings(key) {
			x.ends[end] = append(x.ends[end], key)
		}
	}
	return x
}

// Covered returns the indexed keys k with Covers(key, k), sorted.
func (x Index) Covered(key string) []string {
	covered := slices.Clone(x.ends[key])
	for _, k := range append(endings(key), key) {
		if x.keys[k] {
			covered = append(covered, k)
		}
	}
	slices.Sort(covered)
	return slices.Compact(covered)
}

// endings returns every name that covers key as its end, by the rule of
// Covers: its last word, and what of at least four runes ends that word.
func endings(key string) []string {
	w := lastWord(key)
	if w == "" {
		return nil
	}
	out := []string{w}
	runes := utf8.RuneCountInString(w)
	for i := range w {
		if i > 0 && runes >= 4 {
			out = append(out, w[i:])
		}
		runes--
	}
	return out
}
