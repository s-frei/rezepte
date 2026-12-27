-- name: InsertImage :one
INSERT INTO images (id, recipe_id, filename, width, height, size_bytes, position, created_at)
VALUES (?, ?, ?, ?, ?, ?, ?, ?)
RETURNING *;

-- name: ListImagesByRecipe :many
SELECT * FROM images WHERE recipe_id = ? ORDER BY position, id;

-- name: ListImagesByRecipes :many
SELECT * FROM images WHERE recipe_id IN (sqlc.slice(recipe_ids)) ORDER BY recipe_id, position, id;

-- name: GetImage :one
SELECT * FROM images WHERE recipe_id = ? AND id = ?;

-- A photo a public link to recipe_id shows: one of the recipe's own or of a
-- recipe its lines link right now. One level deep, as the public page is.
-- name: GetPublicImage :one
SELECT p.* FROM images p
WHERE p.id = sqlc.arg(id) AND (
    p.recipe_id = sqlc.arg(recipe_id)
    OR p.recipe_id IN (
        SELECT i.linked_recipe_id FROM ingredients i
        JOIN ingredient_groups g ON g.id = i.group_id
        WHERE g.recipe_id = sqlc.arg(recipe_id)
    )
);

-- Whether an image of any recipe has this id.
-- name: ImageExists :one
SELECT EXISTS (SELECT 1 FROM images WHERE id = ?);

-- name: DeleteImage :execrows
DELETE FROM images WHERE recipe_id = ? AND id = ?;

-- name: CountImagesByRecipe :one
SELECT COUNT(*) FROM images WHERE recipe_id = ?;

-- name: NextImagePosition :one
SELECT CAST(COALESCE(MAX(position), -1) + 1 AS INTEGER) FROM images WHERE recipe_id = ?;

-- name: UpdateImagePosition :exec
UPDATE images SET position = ? WHERE recipe_id = ? AND id = ?;

-- name: SetRecipeCover :exec
UPDATE recipes
SET cover_image_id = ?, updated_by = ?, updated_at = ?
WHERE id = ?;

-- name: TouchRecipe :exec
UPDATE recipes SET updated_by = ?, updated_at = ? WHERE id = ?;

-- How many photos each recipe of a page has and the bytes of all three
-- variants on disk, batched like ListTagNamesForRecipes. An export carries
-- only the largest, so the export page's size estimate runs high; covered
-- by images_recipe_idx.
-- name: ImageStatsForRecipes :many
SELECT recipe_id,
       CAST(COUNT(*) AS INTEGER) AS image_count,
       CAST(COALESCE(SUM(size_bytes), 0) AS INTEGER) AS image_bytes
FROM images
WHERE recipe_id IN (sqlc.slice(recipe_ids))
GROUP BY recipe_id;

-- The pixel size and focus point of each page recipe's cover photo, so a
-- card can hold the photo's shape before it loads and crop it around the
-- point; recipes without a cover get no row.
-- name: CoverSizesForRecipes :many
SELECT r.id AS recipe_id, i.width, i.height, i.focus_x, i.focus_y
FROM recipes r
JOIN images i ON i.id = r.cover_image_id
WHERE r.id IN (sqlc.slice(recipe_ids));

-- name: UpdateImageFocus :execrows
UPDATE images SET focus_x = ?, focus_y = ? WHERE recipe_id = ? AND id = ?;
