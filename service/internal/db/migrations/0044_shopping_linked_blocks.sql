-- A recipe that another one links goes on a shopping list as a block of
-- its own (docs/memory/content/features/linked-recipes-shopping.mdx): an
-- entry with linked set, once per list and recipe. whole_batch says it is
-- bought as whole recipes. shopping_list_entry_needs records which entry
-- needs how many of its servings, and how many of those one recipe made when
-- they were counted (batch); linked_entry_id goes NULL once the block
-- left the list, or when it was left out of the add; title still names it
-- and recipe_id is the way back. linked_as on an item is the form
-- of a line whose linked recipe is gone, '' on any other, since its amount
-- reads "2 servings" or "2 ×". hidden_shopping_entries is the
-- one place that says which entries no reader sees and no count includes.
-- Down turns a linked block into an ordinary one at its recipe's servings.
-- A hidden one is deleted: the meal it was for is off the list, and as an
-- ordinary entry it would turn up on it.
-- +goose Up
ALTER TABLE shopping_list_entries ADD COLUMN linked INTEGER NOT NULL DEFAULT 0 CHECK (linked IN (0, 1));
ALTER TABLE shopping_list_entries ADD COLUMN whole_batch INTEGER NOT NULL DEFAULT 0 CHECK (whole_batch IN (0, 1));
ALTER TABLE shopping_list_items ADD COLUMN linked_as TEXT NOT NULL DEFAULT '' CHECK (linked_as IN ('', 'recipes', 'servings'));
CREATE UNIQUE INDEX shopping_list_entries_linked_idx ON shopping_list_entries(list_id, recipe_id) WHERE linked = 1;
CREATE TABLE shopping_list_entry_needs (
    entry_id        TEXT NOT NULL REFERENCES shopping_list_entries(id) ON DELETE CASCADE,
    position        INTEGER NOT NULL,
    linked_entry_id TEXT REFERENCES shopping_list_entries(id) ON DELETE SET NULL,
    recipe_id       TEXT REFERENCES recipes(id) ON DELETE SET NULL,
    title           TEXT NOT NULL,
    need            REAL NOT NULL CHECK (need > 0), -- at the needing entry's base_servings
    batch           INTEGER NOT NULL CHECK (batch > 0),
    PRIMARY KEY (entry_id, position)
);
CREATE INDEX shopping_list_entry_needs_linked_idx ON shopping_list_entry_needs(linked_entry_id);
CREATE INDEX shopping_list_entry_needs_recipe_idx ON shopping_list_entry_needs(recipe_id);
CREATE VIEW hidden_shopping_entries AS
SELECT e.id FROM shopping_list_entries e
JOIN meal_plan_entries p ON p.id = e.plan_entry_id
WHERE p.removed_at IS NOT NULL
UNION ALL
SELECT b.id FROM shopping_list_entries b
WHERE b.linked = 1 AND NOT EXISTS (
    SELECT 1 FROM shopping_list_entry_needs n
    JOIN shopping_list_entries e ON e.id = n.entry_id
    LEFT JOIN meal_plan_entries p ON p.id = e.plan_entry_id
    WHERE n.linked_entry_id = b.id AND p.removed_at IS NULL);

-- +goose Down
DELETE FROM shopping_list_entries WHERE linked = 1 AND id IN (SELECT id FROM hidden_shopping_entries);
DROP VIEW hidden_shopping_entries;
DROP TABLE shopping_list_entry_needs;
DROP INDEX shopping_list_entries_linked_idx;
ALTER TABLE shopping_list_items DROP COLUMN linked_as;
ALTER TABLE shopping_list_entries DROP COLUMN whole_batch;
ALTER TABLE shopping_list_entries DROP COLUMN linked;
