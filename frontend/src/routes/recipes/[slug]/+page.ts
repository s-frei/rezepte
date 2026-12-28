import { getLocalTimeZone, today } from '@internationalized/date';
import { listComments } from '#lib/api/comments.js';
import { getRecipePlanDates } from '#lib/api/mealplan.js';
import { getMyPublicShare } from '#lib/api/shares.js';
import { recentSettings } from '#lib/api/settings.js';
import { loadRecipeBySlug } from '#lib/recipe/load.js';
import type { PageLoad } from './$types';

/**
 * Loads the recipe for this slug, plus what the pass-on sheet's public link
 * needs: the instance's settings (is sharing on, what lifetimes) and the
 * caller's own link for this recipe, if any; and the recipe's dates in the
 * reader's plans, unless they switched those off (then nothing is asked).
 * The dates come with the page, not after it: arriving later they grew the
 * head, and the desktop photo stretching with it, under the page transition.
 *
 * Settings, the share, the comments and the plan dates all fail soft (`null`, `[]`) rather than failing the
 * whole page - a recipe is still worth showing without them, just without
 * the public link. Runs in the browser only (`ssr =
 * false` is set for the whole app in the root layout), so this is a plain
 * client fetch rather than something SvelteKit needs to serialize across
 * the network.
 */
export const load: PageLoad = async ({ params, parent }) => {
	const settingsPromise = recentSettings().catch(() => null);
	const recipe = await loadRecipeBySlug(params.slug);
	const { user } = await parent();
	// The day the dates are counted from, as `getRecipePlanDates` sends it.
	const planToday = today(getLocalTimeZone()).toString();
	const [settings, share, comments, planDates] = await Promise.all([
		settingsPromise,
		getMyPublicShare(recipe.id).catch(() => null),
		listComments(recipe.id).catch(() => null),
		user?.showPlanDates ? getRecipePlanDates(recipe.id).catch(() => []) : Promise.resolve([])
	]);
	return { recipe, settings, share, comments, planDates, planToday };
};
