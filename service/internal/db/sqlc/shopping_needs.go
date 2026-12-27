package sqlc

import "context"

// ListLinkedShoppingNeeds is a hand-written companion to the generated
// queries, for the reason fts.go gives: it orders by "rowid", which sqlc
// rejects. That is the order in which SQLite's SUM over a block's needs meets
// them (shopping_list_entry_needs_linked_idx), and a sum of REALs depends on
// its order in the last bit.
const listLinkedShoppingNeeds = `-- name: ListLinkedShoppingNeeds :many
SELECT n.linked_entry_id, n.need * u.servings / u.base_servings AS need
FROM shopping_list_entry_needs n
JOIN shopping_list_entries b ON b.id = n.linked_entry_id
JOIN shopping_list_entries u ON u.id = n.entry_id
WHERE b.list_id = ? AND b.linked = 1
  AND NOT EXISTS (SELECT 1 FROM hidden_shopping_entries h WHERE h.id = u.id)
ORDER BY n.rowid
`

// ListLinkedShoppingNeedsRow is one entry's need of a block.
type ListLinkedShoppingNeedsRow struct {
	LinkedEntryID string
	Need          float64
}

// ListLinkedShoppingNeeds returns what the entries readers see need of each
// linked recipe's block on a list, in servings at the entry's own, oldest
// need first.
func (q *Queries) ListLinkedShoppingNeeds(ctx context.Context, listID string) ([]ListLinkedShoppingNeedsRow, error) {
	rows, err := q.db.QueryContext(ctx, listLinkedShoppingNeeds, listID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	items := []ListLinkedShoppingNeedsRow{}
	for rows.Next() {
		var i ListLinkedShoppingNeedsRow
		if err := rows.Scan(&i.LinkedEntryID, &i.Need); err != nil {
			return nil, err
		}
		items = append(items, i)
	}
	if err := rows.Close(); err != nil {
		return nil, err
	}
	return items, rows.Err()
}
