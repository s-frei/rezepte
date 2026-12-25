import { listRecipes, type RecipeCard } from '#lib/api/recipes.js';
import { LiveSearch } from '#lib/live-search.svelte.js';

/** What an empty text leaves out (`listRecipes`). */
export type LeftOut = { notInCollection?: string; exclude?: string[] };

/**
 * A `LiveSearch` over the recipes; an empty text answers the ones changed
 * last, without those `leaveOut` names at that moment. A typed one finds all.
 */
export class RecipeSearch extends LiveSearch<RecipeCard> {
	constructor({ limit, leaveOut }: { limit: number; leaveOut?: () => LeftOut }) {
		super((params, init) => listRecipes(params.q ? params : { ...params, ...leaveOut?.() }, init), {
			limit
		});
	}
}
