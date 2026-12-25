import { redirect } from '@sveltejs/kit';
import { resolve } from '$app/paths';
import { loadCollectionBySlug } from '#lib/collections/load.js';
import type { PageLoad } from './$types';

/**
 * Loads the collection to edit. Someone who may not edit it lands on the
 * collection instead of an editor that would refuse to save, as in the
 * recipe editor.
 */
export const load: PageLoad = async ({ params }) => {
	const collection = await loadCollectionBySlug(params.slug);
	if (!collection.canEdit) {
		redirect(307, resolve('/collections/[slug]', { slug: collection.slug }));
	}
	return { collection };
};
