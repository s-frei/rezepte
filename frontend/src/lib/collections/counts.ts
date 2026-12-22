import { m } from '#lib/paraglide/messages.js';
import { getLocale } from '#lib/paraglide/runtime.js';
import { rules } from '#lib/validation/fields.js';

/** How many recipes a collection takes. */
export const MAX_RECIPES = rules.collection.recipes.maxItems ?? 0;

/** Why a full collection takes no more. */
export const collectionFull = (): string =>
	m.collection_full({ max: MAX_RECIPES.toLocaleString(getLocale()) });

/** "3 collections". */
export const collectionsCount = (count: number): string =>
	count === 1 ? m.overview_collections_count_one() : m.overview_collections_count({ count });
