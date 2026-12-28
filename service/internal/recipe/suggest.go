package recipe

import (
	"cmp"
	"context"
	"fmt"
	"slices"
	"strings"

	"github.com/s-frei/rezepte/service/internal/db"
	"github.com/s-frei/rezepte/service/internal/db/sqlc"
	"github.com/s-frei/rezepte/service/internal/ingredient"
)

// maxAlso caps IngredientSuggestion.Also.
const maxAlso = 3

// IngredientSuggestion is an ingredient name to offer as a chip. Name is the
// most frequent spelling of Key; Count is the distinct recipes using any
// name Key covers; Also are other names Key covers, most used first.
type IngredientSuggestion struct {
	Name  string   `json:"name"`
	Key   string   `json:"key"`
	Count int      `json:"count"`
	Also  []string `json:"also" nullable:"false"`
}

// IngredientSuggestions returns the ingredient names with a word starting
// with q (folded), the names starting with q as a whole first, then the most
// used. limit is clamped to 1..50, 10 when unset.
//
// The names are read and counted once and kept until a recipe is saved or
// deleted (namesChanged): a keystroke costs no statement.
func (s *Service) IngredientSuggestions(ctx context.Context, q string, limit int) ([]IngredientSuggestion, error) {
	if limit <= 0 {
		limit = 10
	}
	limit = min(limit, 50)
	s.names.Lock()
	names, version := s.names.all, s.names.version
	s.names.Unlock()
	if names == nil {
		rows, err := s.q.ListIngredientNames(ctx)
		if err != nil {
			return nil, fmt.Errorf("list ingredient names: %w", err)
		}
		names = countNames(rows)
		s.names.Lock()
		// Rows read before a save that has ended since are not kept.
		if s.names.version == version {
			s.names.all = names
		}
		s.names.Unlock()
	}
	return names.starting(q, limit), nil
}

// namesChanged drops what IngredientSuggestions keeps. Create, Update and
// Delete call it once their transaction is committed: nothing else writes an
// ingredient line.
func (s *Service) namesChanged() {
	s.names.Lock()
	s.names.version++
	s.names.all = nil
	s.names.Unlock()
}

// suggestionNames is every ingredient name as a suggestion, in key order, each
// with the folded words of its name.
type suggestionNames []struct {
	IngredientSuggestion
	words []string
}

// countNames groups rows by key and counts each key's recipes.
func countNames(rows []sqlc.ListIngredientNamesRow) suggestionNames {
	type group struct {
		spellings map[string]int
		recipes   map[string]bool
		name      string
	}
	groups := map[string]*group{}
	keyOf := ingredient.Keyer()
	for _, r := range rows {
		name := strings.TrimSpace(r.Name)
		key := keyOf(name)
		if key == "" {
			continue
		}
		g := groups[key]
		if g == nil {
			g = &group{spellings: map[string]int{}, recipes: map[string]bool{}}
			groups[key] = g
		}
		g.spellings[name]++
		g.recipes[r.RecipeID] = true
	}
	keys := make([]string, 0, len(groups))
	for key, g := range groups {
		for name, n := range g.spellings {
			if n > g.spellings[g.name] || (n == g.spellings[g.name] && (g.name == "" || name < g.name)) {
				g.name = name
			}
		}
		keys = append(keys, key)
	}
	slices.Sort(keys) // a stable order for ties
	index := ingredient.NewIndex(keys)

	out := make(suggestionNames, len(keys))
	for n, key := range keys {
		g := groups[key]
		covered := map[string]bool{}
		type other struct {
			name string
			n    int
		}
		var others []other
		for _, k2 := range index.Covered(key) {
			for id := range groups[k2].recipes {
				covered[id] = true
			}
			if k2 != key && groups[k2].name != g.name {
				others = append(others, other{groups[k2].name, len(groups[k2].recipes)})
			}
		}
		slices.SortStableFunc(others, func(a, b other) int { return cmp.Compare(b.n, a.n) })
		also := []string{}
		for _, o := range others[:min(maxAlso, len(others))] {
			also = append(also, o.name)
		}
		out[n].IngredientSuggestion = IngredientSuggestion{g.name, key, len(covered), also}
		out[n].words = strings.Fields(db.FoldWords(g.name))
	}
	return out
}

// starting returns the names with a word starting with q; see
// IngredientSuggestions.
func (names suggestionNames) starting(q string, limit int) []IngredientSuggestion {
	fq := db.FoldWords(q)
	type hit struct {
		IngredientSuggestion
		first bool
	}
	var hits []hit
	for _, name := range names {
		start := -1
		for i := range name.words {
			if strings.HasPrefix(strings.Join(name.words[i:], " "), fq) {
				start = i
				break
			}
		}
		if start >= 0 {
			hits = append(hits, hit{name.IngredientSuggestion, start == 0})
		}
	}
	slices.SortStableFunc(hits, func(a, b hit) int {
		if a.first != b.first {
			if a.first {
				return -1
			}
			return 1
		}
		return cmp.Compare(b.Count, a.Count)
	})
	out := make([]IngredientSuggestion, 0, min(limit, len(hits)))
	for _, h := range hits[:min(limit, len(hits))] {
		out = append(out, h.IngredientSuggestion)
	}
	return out
}
