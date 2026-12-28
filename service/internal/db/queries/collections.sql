-- name: InsertCollection :exec
INSERT INTO collections (
    id, slug, title, description, edit_policy, created_by, created_at, updated_by, updated_at
) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?);

-- name: GetCollection :one
SELECT * FROM collections WHERE id = ?;

-- name: GetCollectionBySlug :one
SELECT * FROM collections WHERE slug = ?;

-- name: CollectionSlugTaken :one
SELECT EXISTS (SELECT 1 FROM collections WHERE slug = ?);

-- As ListSlugsNumberedFrom, for collections.
-- name: ListCollectionSlugsNumberedFrom :many
SELECT slug FROM collections
WHERE slug >= CAST(sqlc.arg(base) AS TEXT) AND slug < CAST(sqlc.arg(base) AS TEXT) || '-:';

-- name: UpdateCollection :exec
UPDATE collections
SET title = ?, description = ?, edit_policy = ?, updated_by = ?, updated_at = ?
WHERE id = ?;

-- name: TouchCollection :exec
UPDATE collections SET updated_by = ?, updated_at = ? WHERE id = ?;

-- name: DeleteCollection :exec
DELETE FROM collections WHERE id = ?;

-- Every collection, newest created first, with its creator and how many
-- recipes it holds. The list filters and pages in Go.
-- name: ListCollections :many
SELECT c.id, c.slug, c.title, c.description, c.edit_policy,
       c.picture_id, c.picture_width, c.picture_height, c.picture_focus_x, c.picture_focus_y,
       c.created_by,
       u.username AS creator_username, u.display_name AS creator_display_name,
       u.color AS creator_color, u.avatar_id AS creator_avatar_id,
       CAST((SELECT COUNT(*) FROM collection_recipes cr WHERE cr.collection_id = c.id) AS INTEGER) AS recipe_count
FROM collections c
JOIN users u ON u.id = c.created_by
ORDER BY c.created_at DESC, c.id DESC;

-- The recipes of one collection in its order, with what a card needs of
-- their cover. Positions may have gaps; the id breaks a tie.
-- name: ListCollectionRecipes :many
SELECT r.id, r.slug, r.title, r.cover_image_id,
       ci.width AS cover_width, ci.height AS cover_height, ci.focus_x AS cover_focus_x, ci.focus_y AS cover_focus_y,
       cr.position
FROM collection_recipes cr
JOIN recipes r ON r.id = cr.recipe_id
LEFT JOIN images ci ON ci.id = r.cover_image_id
WHERE cr.collection_id = ?
ORDER BY cr.position, cr.recipe_id;

-- The first per_collection recipes of each named collection, in order, for
-- the cards' preview: one statement for a page of cards. The ids travel as
-- a JSON array read with json_each(), since sqlc.slice() beside sqlc.arg()
-- binds only for exactly one id (howtos/add-query.mdx).
-- name: ListCollectionPreviews :many
SELECT p.collection_id, r.id, r.slug, r.title, r.cover_image_id,
       ci.width AS cover_width, ci.height AS cover_height, ci.focus_x AS cover_focus_x, ci.focus_y AS cover_focus_y
FROM (
    SELECT collection_id, recipe_id, position,
        ROW_NUMBER() OVER (PARTITION BY collection_id ORDER BY position, recipe_id) AS n
    FROM collection_recipes
    WHERE collection_id IN (SELECT value FROM json_each(sqlc.arg(collection_ids)))
) p
JOIN recipes r ON r.id = p.recipe_id
LEFT JOIN images ci ON ci.id = r.cover_image_id
WHERE p.n <= CAST(sqlc.arg(per_collection) AS INTEGER)
ORDER BY p.collection_id, p.n;

-- name: ListCollectionRecipeIDs :many
SELECT collection_id, recipe_id FROM collection_recipes
WHERE collection_id IN (sqlc.slice(collection_ids))
ORDER BY collection_id, position, recipe_id;

-- name: DeleteCollectionRecipes :exec
DELETE FROM collection_recipes WHERE collection_id = ?;

-- Adds the recipes of a JSON array of ids behind position last, in the
-- array's order, in one statement however many they are. An id no recipe
-- has, one the collection holds already and a repeated one add nothing and
-- take no position.
-- name: InsertCollectionRecipes :execrows
INSERT INTO collection_recipes (collection_id, recipe_id, position)
SELECT sqlc.arg(collection_id), j.value, CAST(sqlc.arg(last) AS INTEGER) + ROW_NUMBER() OVER (ORDER BY MIN(j.key))
FROM json_each(sqlc.arg(recipe_ids)) j
WHERE j.value IN (SELECT id FROM recipes)
  AND j.value NOT IN (SELECT cr.recipe_id FROM collection_recipes cr WHERE cr.collection_id = sqlc.arg(collection_id))
GROUP BY j.value;

-- The position of the recipe at the 0-based place of a collection.
-- name: CollectionPositionAt :one
SELECT position FROM collection_recipes
WHERE collection_id = sqlc.arg(collection_id)
ORDER BY position, recipe_id
LIMIT 1 OFFSET sqlc.arg(place);

-- Makes room at a position by moving it and everything behind it one on.
-- name: ShiftCollectionRecipes :exec
UPDATE collection_recipes SET position = position + 1 WHERE collection_id = ? AND position >= ?;

-- name: SetCollectionRecipePosition :exec
UPDATE collection_recipes SET position = ? WHERE collection_id = ? AND recipe_id = ?;

-- name: DeleteCollectionRecipe :execrows
DELETE FROM collection_recipes WHERE collection_id = ? AND recipe_id = ?;

-- -1 for an empty collection, so the next position is always this plus one.
-- name: MaxCollectionPosition :one
SELECT CAST(COALESCE(MAX(position), -1) AS INTEGER) FROM collection_recipes WHERE collection_id = ?;

-- name: CountCollectionRecipes :one
SELECT COUNT(*) FROM collection_recipes WHERE collection_id = ?;

-- name: ExistingRecipeIDs :many
SELECT id FROM recipes WHERE id IN (sqlc.slice(ids));

-- A new picture starts on the center.
-- name: SetCollectionPicture :exec
UPDATE collections
SET picture_id = ?, picture_width = ?, picture_height = ?, picture_focus_x = 0.5, picture_focus_y = 0.5
WHERE id = ?;

-- name: SetCollectionPictureFocus :exec
UPDATE collections SET picture_focus_x = ?, picture_focus_y = ? WHERE id = ?;

-- name: ClearCollectionPicture :exec
UPDATE collections
SET picture_id = NULL, picture_width = NULL, picture_height = NULL, picture_focus_x = 0.5, picture_focus_y = 0.5
WHERE id = ?;

-- The collections holding at least one of the recipes, newest created
-- first, for the export.
-- name: ListCollectionIDsHolding :many
SELECT c.id FROM collections c
WHERE EXISTS (SELECT 1 FROM collection_recipes cr WHERE cr.collection_id = c.id AND cr.recipe_id IN (sqlc.slice(recipe_ids)))
ORDER BY c.created_at DESC, c.id DESC;

-- The collections one recipe sits in, for the recipe page.
-- name: ListCollectionsOfRecipe :many
SELECT c.id, c.slug, c.title, c.edit_policy, c.created_by,
       c.picture_id, c.picture_width, c.picture_height, c.picture_focus_x, c.picture_focus_y,
       CAST((SELECT COUNT(*) FROM collection_recipes n WHERE n.collection_id = c.id) AS INTEGER) AS recipe_count
FROM collection_recipes cr
JOIN collections c ON c.id = cr.collection_id
WHERE cr.recipe_id = ?
ORDER BY c.title COLLATE unicode, c.id;

-- Hands a deleted account's collections to new_owner, as ReassignRecipes
-- does its recipes.
-- name: ReassignCollections :exec
UPDATE collections
SET created_by = CASE WHEN created_by = sqlc.arg(old_owner) THEN sqlc.arg(new_owner) ELSE created_by END,
    updated_by = CASE WHEN updated_by = sqlc.arg(old_owner) THEN sqlc.arg(new_owner) ELSE updated_by END
WHERE created_by = sqlc.arg(old_owner) OR updated_by = sqlc.arg(old_owner);
