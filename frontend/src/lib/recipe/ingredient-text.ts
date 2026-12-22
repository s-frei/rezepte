import type { Ingredient, IngredientGroup, LinkedContent } from '#lib/api/recipes.js';
import { hasIngredients } from './fill';
import { lineAmount, linkedServings, linkOf, linkTitle } from './links';

/**
 * The ingredient list as plain text for the clipboard, at the chosen
 * servings. Two shapes: `shoppingList` is one ingredient per line and nothing
 * else, because reminder and to-do apps turn every pasted line into an item;
 * `fullList` is the list as the page shows it, for a message or a note, with
 * what a linked recipe takes under its line.
 */

function line(
	ingredient: Ingredient,
	from: number,
	to: number,
	withNote: boolean,
	linked: Pick<LinkedContent, 'id' | 'title'>[] = []
): string {
	const title = linkTitle(ingredient, linkOf(ingredient, linked));
	const text = [lineAmount(ingredient, from, to), title].filter(Boolean).join(' ');
	return withNote && ingredient.note ? `${text} (${ingredient.note})` : text;
}

/** One ingredient as the page reads it, unscaled: amount, unit, name, (note). */
export const ingredientText = (ingredient: Ingredient): string => line(ingredient, 1, 1, true);

/**
 * Every ingredient not checked off, one per line, without groups or notes. A
 * line that links a recipe gives way to that recipe's own ingredients, as
 * much of them as it needs; `child` is where one stands in there.
 */
export function shoppingList(
	groups: IngredientGroup[],
	from: number,
	to: number,
	isChecked: (
		groupIndex: number,
		ingredientIndex: number,
		child?: { g: number; i: number }
	) => boolean,
	linked: LinkedContent[] = []
): string {
	return groups
		.flatMap((group, g) =>
			group.ingredients.flatMap((ing, i) => {
				const recipe = linkOf(ing, linked)?.recipe;
				if (!recipe || !hasIngredients(recipe.ingredientGroups))
					return isChecked(g, i) ? [] : [line(ing, from, to, false, linked)];
				const need = linkedServings(ing, recipe, from, to);
				return recipe.ingredientGroups.flatMap((inner, cg) =>
					inner.ingredients
						.filter((_, ci) => !isChecked(g, i, { g: cg, i: ci }))
						.map((child) => line(child, recipe.servings, need, false, recipe.links))
				);
			})
		)
		.join('\n');
}

/**
 * Every ingredient with its note, each named group under its name. Below a
 * line that links a recipe stand that recipe's own, indented, as much of them
 * as it needs.
 */
export function fullList(
	groups: IngredientGroup[],
	from: number,
	to: number,
	linked: LinkedContent[] = []
): string {
	return groups
		.map((group) =>
			[
				group.name,
				...group.ingredients.flatMap((ing) => {
					const recipe = linkOf(ing, linked)?.recipe;
					const need = recipe ? linkedServings(ing, recipe, from, to) : 0;
					return [
						line(ing, from, to, true, linked),
						...(recipe?.ingredientGroups ?? [])
							.flatMap((inner) => inner.ingredients)
							.map((child) => `    ${line(child, recipe!.servings, need, true, recipe!.links)}`)
					];
				})
			]
				.filter(Boolean)
				.join('\n')
		)
		.join('\n\n');
}
