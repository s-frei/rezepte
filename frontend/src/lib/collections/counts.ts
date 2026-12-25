import { m } from '#lib/paraglide/messages.js';
import { getLocale } from '#lib/paraglide/runtime.js';
import { rules } from '#lib/validation/fields.js';

/** How many recipes a collection takes. */
export const MAX_RECIPES = rules.collection.recipes.maxItems ?? 0;

/** Why a full collection takes no more. */
export const collectionFull = (): string =>
	m.collection_full({ max: MAX_RECIPES.toLocaleString(getLocale()) });

/** "3 recipes", as a collection counts what it holds; words for an empty one. */
export function recipesCount(count: number): string {
	if (count === 0) return m.recipe_collections_count_none();
	return count === 1 ? m.recipe_collections_count_one() : m.recipe_collections_count({ count });
}

/** "3 collections". */
export const collectionsCount = (count: number): string =>
	count === 1 ? m.overview_collections_count_one() : m.overview_collections_count({ count });
