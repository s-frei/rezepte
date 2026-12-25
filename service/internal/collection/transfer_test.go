package collection_test

import (
	"context"
	"fmt"
	"testing"

	"github.com/s-frei/rezepte/service/internal/db/sqlc"
)

// insertRecipes writes n bare recipes of author straight into the table.
func insertRecipes(t *testing.T, q *sqlc.Queries, author string, n int) []string {
	t.Helper()
	ids := make([]string, n)
	for i := range ids {
		ids[i] = fmt.Sprint("r", i)
		if _, err := q.InsertRecipe(context.Background(), sqlc.InsertRecipeParams{
			ID: ids[i], Slug: ids[i], Title: ids[i], Servings: 1,
			CreatedBy: author, CreatedAt: "2026-01-01T00:00:00Z", UpdatedBy: author, UpdatedAt: "2026-01-01T00:00:00Z",
		}); err != nil {
			t.Fatal(err)
		}
	}
	return ids
}
