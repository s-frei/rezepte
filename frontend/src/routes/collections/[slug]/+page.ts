import { listRecipes } from '#lib/api/recipes.js';
import { loadCollectionBySlug } from '#lib/collections/load.js';
import type { PageLoad } from './$types';

/**
 * The collection for this slug (`loadCollectionBySlug`), with the first
 * page of its recipe cards in the collection's order, so the cards arrive
 * with the header; the page loads the rest on "Load more".
 */
export const load: PageLoad = async ({ params }) => {
	const collection = await loadCollectionBySlug(params.slug);
	const recipes = await listRecipes({ collection: collection.id, sort: 'collection' });
	return { collection, recipes };
};
