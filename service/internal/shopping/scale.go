package shopping

import (
	"math"
	"strings"
)

// Mirrors frontend/src/lib/recipe/scale.ts; testdata/scale.json holds the
// vectors both test suites read.

var (
	// kitchen are the fractions an amount reads as, KITCHEN in
	// frontend/src/lib/recipe/format.ts: of two equally near the first wins.
	kitchen = []float64{0, 1, 0.5, 1.0 / 3, 2.0 / 3, 0.25, 0.75, 0.125}
	// weighed are the weights and volumes of MEASURES in
	// frontend/src/lib/recipe/measures.ts, in grams or milliliters.
	weighed = map[string]float64{"mg": 0.001, "g": 1, "kg": 1000, "ml": 1, "cl": 10, "dl": 100, "l": 1000}
)

// gramsPer is how many grams or milliliters a weight or volume holds, 0 for
// any other unit.
func gramsPer(unit string) float64 { return weighed[strings.ToLower(strings.TrimSpace(unit))] }

// ScaleQuantity multiplies q from `from` servings to `to` servings. Equal or
// non-positive servings return q untouched.
func ScaleQuantity(q, from, to float64) float64 {
	if from == to || from <= 0 || to <= 0 {
		return q
	}
	return q * to / from
}

// Scaled is q at `to` servings for a recipe written for `from`, as a list
// holds it: at the baseline the stored value untouched, so a number the
// author typed never changes (readFor in scale.ts); otherwise scaled, and
// rounded by RoundScaled.
func Scaled(q float64, unit string, from, to float64) float64 {
	if from == to {
		return q
	}
	return RoundScaled(ScaleQuantity(q, from, to), unit)
}

// RoundScaled rounds a scaled quantity as far as the arithmetic has to: in a
// unit other than mg, g, kg, ml, cl, dl or l it is a whole number from 10 on.
// Below that, and in those units, it stays exact, so nothing scales to 0 and
// sums stay true. The sign is preserved.
func RoundScaled(q float64, unit string) float64 {
	if gramsPer(unit) > 0 || math.Abs(q) < 10 {
		return q
	}
	return math.Copysign(jsRound(math.Abs(q)), q)
}

// Reads is the amount a list shows for a scaled q. A weight or volume counts
// in grams or milliliters: whole ones, from a kilo up with two decimals of it,
// below one a telling digit. Anything else is the nearest kitchen fraction,
// at least an eighth.
func Reads(q float64, unit string) float64 {
	if q <= 0 {
		return q
	}
	if grams := q * gramsPer(unit); grams > 0 {
		switch {
		case grams < 0.1:
			digit := math.Pow(10, math.Floor(math.Log10(grams)))
			return jsRound(grams/digit) * digit
		case grams < 1:
			return jsRound(grams*10) / 10
		case grams < 999.5:
			return jsRound(grams)
		}
		return jsRound(grams/10) * 10
	}
	whole := math.Floor(q)
	best := kitchen[0]
	for _, k := range kitchen[1:] {
		// The epsilon settles a tie that binary representation pushed off center.
		if math.Abs(q-whole-k) < math.Abs(q-whole-best)-1e-9 {
			best = k
		}
	}
	return max(whole+best, 0.125)
}

// jsRound is Math.round for non-negative x: halves round up.
func jsRound(x float64) float64 { return math.Floor(x + 0.5) }
