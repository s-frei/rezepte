import type { IngredientGroup, LinkedRecipe } from '#lib/api/recipes.js';
import { lineKeys, tickKey } from '#lib/recipe/checked.js';
import { linkOf } from '#lib/recipe/links.js';

/** Selection keys use the same `group:index` shape as the recipe page's checks. */
export const pickKey = (group: number, index: number) => `${group}:${index}`;

/**
 * Everything not yet ticked on the recipe page: what is still to buy. No
 * staple is left out: "Haben wir immer" belongs to a plan, and this recipe
 * comes from none. A line that links one of `linked` is ticked once all of
 * that recipe is (`lineKeys`).
 */
export function preselected(
	recipeId: string,
	groups: IngredientGroup[],
	isChecked: (key: string) => boolean,
	linked: LinkedRecipe[] = []
): Set<string> {
	const picked = new Set<string>();
	groups.forEach((group, g) =>
		group.ingredients.forEach((line, i) => {
			const recipe = linkOf(line, linked)?.recipe;
			const keys = lineKeys(tickKey(recipeId, g, i), recipe?.ingredientGroups);
			if (!keys.every(isChecked)) picked.add(pickKey(g, i));
		})
	);
	return picked;
}

/** The request body's ingredient refs, in recipe order. */
export function pickedRefs(groups: IngredientGroup[], picked: Set<string>) {
	return groups
		.flatMap((g, group) => g.ingredients.map((_, index) => ({ group, index })))
		.filter((r) => picked.has(pickKey(r.group, r.index)));
}
