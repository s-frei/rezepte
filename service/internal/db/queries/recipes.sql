-- name: InsertRecipe :one
INSERT INTO recipes (
    id, slug, title, description, servings, prep_minutes, cook_minutes, source_url,
    source_name, created_by, created_at, updated_by, updated_at, edit_policy,
    announce_pending
) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
RETURNING *;

-- name: UpdateRecipe :one
UPDATE recipes
SET title = ?, description = ?, servings = ?, prep_minutes = ?, cook_minutes = ?,
    source_url = ?, source_name = ?, updated_by = ?, updated_at = ?, edit_policy = ?
WHERE id = ?
RETURNING *;

-- name: DeleteRecipe :execrows
DELETE FROM recipes WHERE id = ?;

-- name: GetRecipe :one
SELECT * FROM recipes WHERE id = ?;

-- name: GetRecipeBySlug :one
SELECT * FROM recipes WHERE slug = ?;

-- Hand-written beside the generated code in internal/db/sqlc: GetRecipeRowID,
-- InsertFTS and DeleteFTS (fts.go), because sqlc rejects the "rowid"
-- pseudo-column, and ListRecipes, CountRecipes and ListTagCounts
-- (recipe_list.go), because their conditions and order depend on the request.

-- The slugs a new recipe titled base could collide with: base itself and
-- every base-<digit>..., read once through the slug index. ':' is the
-- character behind '9', so the range ends behind the numbered ones.
-- name: ListSlugsNumberedFrom :many
SELECT slug FROM recipes
WHERE slug >= CAST(sqlc.arg(base) AS TEXT) AND slug < CAST(sqlc.arg(base) AS TEXT) || '-:';

-- name: InsertIngredientGroup :exec
INSERT INTO ingredient_groups (id, recipe_id, name, position) VALUES (?, ?, ?, ?);

-- name: InsertIngredient :exec
INSERT INTO ingredients (id, group_id, quantity, unit, name, note, position, linked_recipe_id, linked_as)
VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?);

-- name: RenameIngredient :exec
UPDATE ingredients SET name = ? WHERE id = ?;

-- What each recipe of a page links, once per linked recipe.
-- name: LinksForRecipes :many
SELECT DISTINCT g.recipe_id, i.linked_recipe_id FROM ingredients i
JOIN ingredient_groups g ON g.id = i.group_id
WHERE g.recipe_id IN (sqlc.slice(recipe_ids)) AND i.linked_recipe_id IS NOT NULL;

-- The recipes with a line that links this one, by title.
-- name: ListRecipeUsers :many
SELECT DISTINCT r.id, r.slug, r.title, r.cover_image_id FROM recipes r
JOIN ingredient_groups g ON g.recipe_id = r.id
JOIN ingredients i ON i.group_id = g.id
WHERE i.linked_recipe_id = ?
ORDER BY r.title COLLATE unicode, r.id;

-- The ids of every recipe that leads to this one through any chain of links,
-- in one statement however many there are.
-- name: ListRecipesLeadingTo :many
WITH RECURSIVE leading AS (
    SELECT g.recipe_id FROM ingredients i
    JOIN ingredient_groups g ON g.id = i.group_id
    WHERE i.linked_recipe_id = sqlc.arg(id)
    UNION
    SELECT g.recipe_id FROM leading l
    JOIN ingredients i ON i.linked_recipe_id = l.recipe_id
    JOIN ingredient_groups g ON g.id = i.group_id
)
SELECT recipe_id FROM leading ORDER BY recipe_id;

-- name: ListRecipesByID :many
SELECT * FROM recipes WHERE id IN (sqlc.slice(ids));

-- name: ListRecipeRefs :many
SELECT id, slug, title, cover_image_id, servings FROM recipes WHERE id IN (sqlc.slice(ids));

-- name: InsertStep :exec
INSERT INTO steps (id, recipe_id, position, text) VALUES (?, ?, ?, ?);

-- name: DeleteIngredientGroupsByRecipe :exec
DELETE FROM ingredient_groups WHERE recipe_id = ?;

-- name: DeleteStepsByRecipe :exec
DELETE FROM steps WHERE recipe_id = ?;

-- A recipe's content is read for any number of recipes in one statement per
-- table (the seven ...ByRecipes): the recipes a recipe links are read with
-- it, and a statement per linked recipe is what that must never cost.
--
-- The groups of several recipes, each recipe's in order.
-- name: ListIngredientGroupsByRecipes :many
SELECT * FROM ingredient_groups WHERE recipe_id IN (sqlc.slice(recipe_ids)) ORDER BY recipe_id, position;

-- The ingredients of several recipes, each group's in order.
-- name: ListIngredientsByRecipes :many
SELECT i.*
FROM ingredients i
JOIN ingredient_groups g ON g.id = i.group_id
WHERE g.recipe_id IN (sqlc.slice(recipe_ids))
ORDER BY g.recipe_id, g.position, i.position;

-- The ingredient names of a page of search hits, batched like
-- ListTagNamesForRecipes, for what each card says it was found by.
-- name: ListIngredientNamesForRecipes :many
SELECT g.recipe_id, i.name
FROM ingredients i
JOIN ingredient_groups g ON g.id = i.group_id
WHERE g.recipe_id IN (sqlc.slice(recipe_ids))
ORDER BY g.recipe_id, g.position, i.position;

-- name: ListStepsByRecipes :many
SELECT * FROM steps WHERE recipe_id IN (sqlc.slice(recipe_ids)) ORDER BY recipe_id, position;

-- name: InsertStepReference :exec
INSERT INTO step_references (step_id, ingredient_id, word, position) VALUES (?, ?, ?, ?);

-- name: ListStepReferencesByRecipes :many
SELECT sr.step_id, sr.word, g.name AS group_name, i.name AS ingredient_name
FROM step_references sr
JOIN steps s ON s.id = sr.step_id
JOIN ingredients i ON i.id = sr.ingredient_id
JOIN ingredient_groups g ON g.id = i.group_id
WHERE s.recipe_id IN (sqlc.slice(recipe_ids))
ORDER BY s.recipe_id, s.position, sr.position;

-- name: InsertStepTime :exec
INSERT INTO step_times (step_id, phrase, seconds, max_seconds, position) VALUES (?, ?, ?, ?, ?);

-- name: ListStepTimesByRecipes :many
SELECT st.step_id, st.phrase, st.seconds, st.max_seconds
FROM step_times st
JOIN steps s ON s.id = st.step_id
WHERE s.recipe_id IN (sqlc.slice(recipe_ids))
ORDER BY s.recipe_id, s.position, st.position;

-- name: InsertStepPhoto :exec
INSERT INTO step_photos (step_id, image_id, phrase, position) VALUES (?, ?, ?, ?);

-- name: ListStepPhotosByRecipes :many
SELECT sp.step_id, sp.image_id, sp.phrase
FROM step_photos sp
JOIN steps s ON s.id = sp.step_id
WHERE s.recipe_id IN (sqlc.slice(recipe_ids))
ORDER BY s.recipe_id, s.position, sp.position;

-- name: ListTagNamesByRecipe :many
SELECT t.name
FROM tags t
JOIN recipe_tags rt ON rt.tag_id = t.id
WHERE rt.recipe_id = ?
ORDER BY t.name COLLATE unicode;

-- name: ListTagNamesForRecipes :many
SELECT rt.recipe_id, t.name
FROM tags t
JOIN recipe_tags rt ON rt.tag_id = t.id
WHERE rt.recipe_id IN (sqlc.slice(recipe_ids))
ORDER BY rt.recipe_id, t.name COLLATE unicode;

-- The people behind a page of recipes, batched like ListTagNamesForRecipes.
-- name: ListAuthorsForIDs :many
SELECT id, username, display_name, color, avatar_id FROM users WHERE id IN (sqlc.slice(ids));

-- Everyone who has written at least one recipe, most recipes first, for the
-- "added by" filter. Counting here rather than in Go keeps the list and
-- its counts one statement, the way ListTagCounts does.
-- name: ListAuthorsWithCount :many
SELECT u.id, u.username, u.display_name, u.color, u.avatar_id, COUNT(r.id) AS recipe_count
FROM users u
JOIN recipes r ON r.created_by = u.id
GROUP BY u.id, u.username, u.display_name, u.color, u.avatar_id
ORDER BY recipe_count DESC, u.username COLLATE unicode;

-- Recipes written per person; people with none are absent.
-- name: CountRecipesByCreator :many
SELECT created_by, COUNT(*) AS recipes FROM recipes GROUP BY created_by;

-- The title of each person's most recently updated recipe; of several
-- updated in the same second, the one stored last.
-- name: LastRecipeTitleByCreator :many
SELECT created_by, title FROM (
    SELECT created_by, title,
        ROW_NUMBER() OVER (PARTITION BY created_by ORDER BY updated_at DESC, rowid DESC) AS pos
    FROM recipes
) WHERE pos = 1;

-- Each person's newest four created recipes, newest first, for the people
-- list's cover strip: one statement for every person, not one per card.
-- No visibility filter: every signed-in account reads every recipe.
-- name: LatestRecipesByCreator :many
SELECT l.created_by, l.id, l.slug, l.title, l.cover_image_id,
       ci.width AS cover_width, ci.height AS cover_height, ci.focus_x AS cover_focus_x, ci.focus_y AS cover_focus_y
FROM (
    SELECT created_by, id, slug, title, cover_image_id,
        ROW_NUMBER() OVER (PARTITION BY created_by ORDER BY created_at DESC, rowid DESC) AS pos
    FROM recipes
) l
LEFT JOIN images ci ON ci.id = l.cover_image_id
WHERE l.pos <= 4
ORDER BY l.created_by, l.pos;

-- name: SetFavorite :exec
INSERT OR IGNORE INTO favorites (user_id, recipe_id, created_at) VALUES (?, ?, ?);

-- name: DeleteFavorite :exec
DELETE FROM favorites WHERE user_id = ? AND recipe_id = ?;

-- name: ListFavoriteRecipeIDs :many
-- One query per page rather than one per card: toCards already batches the
-- tag lookup the same way. The recipe ids travel as a JSON array matched
-- with json_each(), not sqlc.slice(): sqlc.slice() cannot be combined with
-- sqlc.arg() in the same query. See
-- docs/memory/content/howtos/add-query.mdx.
SELECT recipe_id
FROM favorites
WHERE user_id = sqlc.arg(user_id)
  AND recipe_id IN (SELECT value FROM json_each(sqlc.arg(recipe_ids)));

-- name: SetTasty :execrows
-- Affects no row when the mark exists, so only a new mark is announced.
INSERT OR IGNORE INTO tasty (user_id, recipe_id, created_at) VALUES (?, ?, ?);

-- name: DeleteTasty :exec
DELETE FROM tasty WHERE user_id = ? AND recipe_id = ?;

-- name: ListTastyRecipeIDs :many
-- The caller's own marks among a page of recipes, batched the way
-- ListFavoriteRecipeIDs is and for the same reason.
SELECT recipe_id
FROM tasty
WHERE user_id = sqlc.arg(user_id)
  AND recipe_id IN (SELECT value FROM json_each(sqlc.arg(recipe_ids)));

-- name: ListTastyCounts :many
-- How many members marked each recipe of a page. Recipes nobody marked have
-- no row; the caller reads them as zero.
SELECT recipe_id, COUNT(*) AS tasty_count
FROM tasty
WHERE recipe_id IN (SELECT value FROM json_each(sqlc.arg(recipe_ids)))
GROUP BY recipe_id;

-- name: ListTastyUsers :many
-- Everyone who marked one recipe, in the order they did.
SELECT u.id, u.username, u.display_name, u.color, u.avatar_id
FROM tasty t
JOIN users u ON u.id = t.user_id
WHERE t.recipe_id = ?
ORDER BY t.created_at, u.id;

-- The people behind the detail view. They come from a query of their own
-- rather than a join in GetRecipe because that row is also what the image
-- service reads to check a recipe exists, and it has no use for people.
-- name: GetRecipeAuthors :one
SELECT c.username AS created_by_username, c.display_name AS created_by_display_name,
       c.color AS created_by_color,
       u.username AS updated_by_username, u.display_name AS updated_by_display_name,
       u.color AS updated_by_color,
       c.avatar_id AS created_by_avatar_id, u.avatar_id AS updated_by_avatar_id
FROM recipes r
JOIN users c ON c.id = r.created_by
JOIN users u ON u.id = r.updated_by
WHERE r.id = ?;

-- name: ListRecipesBySourcePrefix :many
-- Candidates for the import's duplicate check: recipes whose source starts
-- with a site's scheme and host. Go normalizes and compares exactly.
SELECT id, slug, title, source_url, created_by FROM recipes
WHERE source_url LIKE sqlc.arg(prefix) || '%'
ORDER BY created_at DESC, id DESC;

-- name: ListDueAnnouncements :many
-- Recipes waiting for the daily digest that were created before
-- created_before, oldest first; a deleted recipe is simply gone.
SELECT id, slug, title, servings, prep_minutes, cook_minutes, cover_image_id, created_by, created_at
FROM recipes
WHERE announce_pending AND created_at < sqlc.arg(created_before)
ORDER BY created_at, id;

-- name: ClearAnnouncements :exec
UPDATE recipes SET announce_pending = FALSE WHERE id IN (sqlc.slice(ids));

-- Every ingredient name with its recipe, for the ingredient suggestions.
-- name: ListIngredientNames :many
SELECT g.recipe_id, i.name
FROM ingredients i
JOIN ingredient_groups g ON g.id = i.group_id;
