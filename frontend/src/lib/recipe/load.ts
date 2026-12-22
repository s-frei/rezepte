import { error } from '@sveltejs/kit';
import { ApiError } from '#lib/api/client.js';
import { getRecipeBySlug, type Recipe } from '#lib/api/recipes.js';
import { m } from '#lib/paraglide/messages.js';

/**
 * The `load` body shared by the detail, edit and cook routes: fetch by slug
 * (client-side only - `ssr = false` is set for the whole app) and turn an
 * unknown slug into SvelteKit's 404, which the root `+error.svelte` renders.
 * Any other failure propagates.
 */
export async function loadRecipeBySlug(slug: string): Promise<Recipe> {
	try {
		return await getRecipeBySlug(slug);
	} catch (err) {
		if (err instanceof ApiError && err.status === 404) {
			error(404, m.not_found());
		}
		throw err;
	}
}

const kept = new Map<string, Promise<Recipe>>();

/** `loadRecipeBySlug`, but for a recipe `keepRecipes` holds without the way to the service. */
export const loadKept = (slug: string): Promise<Recipe> => kept.get(slug) ?? loadRecipeBySlug(slug);

/**
 * Reads the recipes ahead that cook mode switches between, so a switch shows
 * the next one at once. They stay as they are until `dropKept`, when the cook
 * leaves cook mode.
 */
export function keepRecipes(slugs: string[], here: Recipe[]): void {
	for (const recipe of here) kept.set(recipe.slug, Promise.resolve(recipe));
	for (const slug of slugs) {
		if (kept.has(slug)) continue;
		const read = loadRecipeBySlug(slug);
		kept.set(slug, read);
		read.catch(() => kept.delete(slug));
	}
}

export const dropKept = (): void => kept.clear();
