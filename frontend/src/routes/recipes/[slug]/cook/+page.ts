import { redirect } from '@sveltejs/kit';
import { resolve } from '$app/paths';
import { hasSteps } from '#lib/recipe/fill.js';
import { loadKept } from '#lib/recipe/load.js';
import { cookPath, returnStep } from '#lib/recipe/timers.js';
import type { PageLoad } from './$types';

/**
 * Cooking mode needs the whole recipe (steps, ingredients, servings), like the detail page.
 * Without a step of its own or of a recipe it links there is nothing to cook through: the recipe
 * page takes over.
 *
 * `?from=` names the recipe a linked one was opened from. That `holder` comes along when it
 * can be read, links this recipe and has a cook mode to return to; any other `from` is
 * dropped, and the recipe cooks on its own.
 */
export const load: PageLoad = async ({ params, url }) => {
	const from = url.searchParams.get('from');
	const [recipe, named] = await Promise.all([
		loadKept(params.slug),
		from ? loadKept(from).catch(() => null) : null
	]);
	const holds = named && hasSteps(named) && named.linkedRecipes.some((r) => r.id === recipe.id);
	const holder = holds ? named : null;
	// Opened from its holder, what it links in turn is one level too deep.
	if (holder ? recipe.steps.length === 0 : !hasSteps(recipe)) {
		redirect(
			307,
			holder
				? resolve(cookPath({ slug: holder.slug, step: returnStep(url) }))
				: resolve('/recipes/[slug]', { slug: recipe.slug })
		);
	}
	return { recipe, holder };
};
