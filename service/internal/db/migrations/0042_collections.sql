-- Collections: hand-kept, ordered lists of recipes with a title, a
-- description and one picture. Positions may have gaps: a deleted recipe
-- leaves one by cascade, the next save closes it. picture_id names files,
-- like users.avatar_id, so it has no foreign key. The second instance switch
-- locks collections on the default policy, apart from the recipe one.
-- +goose Up
CREATE TABLE collections (
    id               TEXT PRIMARY KEY,
    slug             TEXT NOT NULL UNIQUE,
    title            TEXT NOT NULL,
    description      TEXT NOT NULL DEFAULT '',
    edit_policy      TEXT CHECK (edit_policy IN ('open', 'locked')),
    picture_id       TEXT,
    picture_width    INTEGER,
    picture_height   INTEGER,
    picture_focus_x  REAL NOT NULL DEFAULT 0.5 CHECK (picture_focus_x BETWEEN 0 AND 1),
    picture_focus_y  REAL NOT NULL DEFAULT 0.5 CHECK (picture_focus_y BETWEEN 0 AND 1),
    created_by       TEXT NOT NULL REFERENCES users(id),
    created_at       TEXT NOT NULL,
    updated_by       TEXT NOT NULL REFERENCES users(id),
    updated_at       TEXT NOT NULL
);
CREATE INDEX collections_created_by_idx ON collections(created_by);
CREATE TABLE collection_recipes (
    collection_id TEXT NOT NULL REFERENCES collections(id) ON DELETE CASCADE,
    recipe_id     TEXT NOT NULL REFERENCES recipes(id) ON DELETE CASCADE,
    position      INTEGER NOT NULL,
    PRIMARY KEY (collection_id, recipe_id)
);
CREATE INDEX collection_recipes_recipe_idx ON collection_recipes(recipe_id);
ALTER TABLE instance_settings ADD COLUMN collections_locked_by_default BOOLEAN NOT NULL DEFAULT 0;

-- +goose Down
DROP INDEX collection_recipes_recipe_idx;
DROP TABLE collection_recipes;
DROP INDEX collections_created_by_idx;
DROP TABLE collections;
ALTER TABLE instance_settings DROP COLUMN collections_locked_by_default;
