-- An ingredient line may link another recipe
-- (docs/memory/content/features/linked-recipes.mdx). linked_as says how its
-- quantity was written: whole recipes ("1 ×") or servings; '' is a plain
-- line. linked_as set with linked_recipe_id NULL is a line whose recipe was
-- deleted. The index serves that SET NULL and "used in".
-- Down keeps every line as a plain one. SQLite cannot drop a column that
-- carries a foreign key, so the table is rebuilt, and step_references is kept
-- aside meanwhile: dropping ingredients cascades to it.
-- +goose Up
ALTER TABLE ingredients ADD COLUMN linked_recipe_id TEXT REFERENCES recipes(id) ON DELETE SET NULL;
ALTER TABLE ingredients ADD COLUMN linked_as TEXT NOT NULL DEFAULT ''
    CHECK (linked_as IN ('', 'recipes', 'servings'));
CREATE INDEX ingredients_linked_recipe_idx ON ingredients(linked_recipe_id)
    WHERE linked_recipe_id IS NOT NULL;

-- +goose Down
CREATE TEMP TABLE step_references_kept AS SELECT * FROM step_references;
CREATE TABLE ingredients_old (
    id       TEXT PRIMARY KEY,
    group_id TEXT NOT NULL REFERENCES ingredient_groups(id) ON DELETE CASCADE,
    quantity REAL,
    unit     TEXT,
    name     TEXT NOT NULL,
    note     TEXT,
    position INTEGER NOT NULL
);
INSERT INTO ingredients_old (id, group_id, quantity, unit, name, note, position)
SELECT id, group_id, quantity, unit, name, note, position FROM ingredients;
DROP TABLE ingredients;
ALTER TABLE ingredients_old RENAME TO ingredients;
CREATE INDEX ingredients_group_idx ON ingredients(group_id, position);
INSERT INTO step_references (step_id, ingredient_id, word, position)
SELECT step_id, ingredient_id, word, position FROM step_references_kept;
DROP TABLE step_references_kept;
