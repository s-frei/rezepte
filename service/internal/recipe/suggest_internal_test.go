package recipe

import (
	"fmt"
	"reflect"
	"testing"
	"time"

	"github.com/s-frei/rezepte/service/internal/db/sqlc"
)

func TestSuggestions(t *testing.T) {
	var rows []sqlc.ListIngredientNamesRow
	for id, names := range [][]string{
		{"Zwiebel", "Mehl"},
		{"Zwiebeln", "Zwiebeln", "rote Zwiebeln"},
		{"Zwiebeln", "Röstzwiebeln", "Mehl"},
		{"Frühlingszwiebel", "Salz", "Mehl"},
		{"weiße Zwiebel", "Röstzwiebeln", "Zwieback"},
	} {
		for _, name := range names {
			rows = append(rows, sqlc.ListIngredientNamesRow{RecipeID: fmt.Sprint(id), Name: name})
		}
	}
	zwiebeln := IngredientSuggestion{"Zwiebeln", "zwiebel", 5, []string{"Röstzwiebeln", "Frühlingszwiebel", "rote Zwiebeln"}}
	fruehling := IngredientSuggestion{"Frühlingszwiebel", "frühlingszwiebel", 4, []string{"Zwiebeln"}}
	roest := IngredientSuggestion{"Röstzwiebeln", "röstzwiebel", 4, []string{"Zwiebeln"}}
	rote := IngredientSuggestion{"rote Zwiebeln", "rote zwiebel", 3, []string{"Zwiebeln"}}
	weisse := IngredientSuggestion{"weiße Zwiebel", "weiße zwiebel", 4, []string{"Zwiebeln"}}
	mehl := IngredientSuggestion{"Mehl", "mehl", 3, []string{}}
	salz := IngredientSuggestion{"Salz", "salz", 1, []string{}}
	zwieback := IngredientSuggestion{"Zwieback", "zwieback", 1, []string{}}
	for _, tc := range []struct {
		q     string
		limit int
		want  []IngredientSuggestion
	}{
		{"", 50, []IngredientSuggestion{zwiebeln, fruehling, roest, weisse, mehl, rote, salz, zwieback}},
		{"", 2, []IngredientSuggestion{zwiebeln, fruehling}},
		{"zwie", 50, []IngredientSuggestion{zwiebeln, zwieback, weisse, rote}},
		{"ro", 50, []IngredientSuggestion{roest, rote}},
		{"rote zw", 50, []IngredientSuggestion{rote}},
		{"xx", 50, []IngredientSuggestion{}},
	} {
		if got := suggestions(rows, tc.q, tc.limit); !reflect.DeepEqual(got, tc.want) {
			t.Errorf("suggestions(%q, %d) =\n%+v, want\n%+v", tc.q, tc.limit, got, tc.want)
		}
	}
}

// manyNames is n recipes with ten ingredients each, five of them their own.
func manyNames(n int) []sqlc.ListIngredientNamesRow {
	rows := make([]sqlc.ListIngredientNamesRow, 0, 10*n)
	for i := range n {
		for j := range 5 {
			rows = append(rows,
				sqlc.ListIngredientNamesRow{RecipeID: fmt.Sprint(i), Name: fmt.Sprintf("Gewürz%d", (i+j)%100)},
				sqlc.ListIngredientNamesRow{RecipeID: fmt.Sprint(i), Name: fmt.Sprintf("Kraut%dwurzel", 5*i+j)})
		}
	}
	return rows
}

// The empty text, which every visit to the overview may ask, matches every
// name: comparing each with each took minutes here.
func TestSuggestionsManyNames(t *testing.T) {
	rows := manyNames(10_000)
	start := time.Now()
	suggestions(rows, "", 50)
	if took := time.Since(start); took > 10*time.Second {
		t.Errorf("took %v", took)
	}
}

func BenchmarkSuggestions(b *testing.B) {
	for _, n := range []int{100, 500, 2000} {
		rows := manyNames(n)
		for _, q := range []string{"", "k"} {
			b.Run(fmt.Sprintf("%d/%q", n, q), func(b *testing.B) {
				for b.Loop() {
					suggestions(rows, q, 50)
				}
			})
		}
	}
}
