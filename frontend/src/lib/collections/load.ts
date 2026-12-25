import { error } from '@sveltejs/kit';
import { ApiError } from '#lib/api/client.js';
import { getCollectionBySlug, type Collection } from '#lib/api/collections.js';
import { m } from '#lib/paraglide/messages.js';

/**
 * The `load` body the collection's page and its editor share, as
 * `loadRecipeBySlug` is the recipe's: an unknown slug is SvelteKit's 404,
 * any other failure propagates.
 */
export async function loadCollectionBySlug(slug: string): Promise<Collection> {
	try {
		return await getCollectionBySlug(slug);
	} catch (err) {
		if (err instanceof ApiError && err.status === 404) {
			error(404, m.not_found());
		}
		throw err;
	}
}
