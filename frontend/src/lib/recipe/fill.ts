import type { IngredientGroup } from '#lib/api/recipes.js';

/** Whether any group holds an ingredient; a named empty group does not count. */
export const hasIngredients = (groups: IngredientGroup[]) =>
	groups.some((g) => g.ingredients.length > 0);

/** Whether there is a step to read: the recipe's own, or one of a recipe it links. */
export const hasSteps = (recipe: {
	steps: unknown[];
	linkedRecipes?: { steps: unknown[] }[];
}): boolean =>
	recipe.steps.length > 0 || !!recipe.linkedRecipes?.some((linked) => linked.steps.length > 0);
