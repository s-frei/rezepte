-- users.show_plan_dates is whether recipe pages show this person's plan dates
-- (docs/memory/content/features/meal-plan.mdx). On by default; a person turns
-- it off in the profile.
--
-- meal_plan_entries_recipe_idx serves the plan row a recipe page asks for on
-- every view (ListRecipePlanDates looks entries up by recipe and day); without
-- it each view scanned every entry ever planned, removed ones included.
-- +goose Up
ALTER TABLE users ADD COLUMN show_plan_dates BOOLEAN NOT NULL DEFAULT 1;
CREATE INDEX meal_plan_entries_recipe_idx ON meal_plan_entries(recipe_id, day);

-- +goose Down
DROP INDEX meal_plan_entries_recipe_idx;
ALTER TABLE users DROP COLUMN show_plan_dates;
