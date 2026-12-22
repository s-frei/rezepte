import type { IngredientGroup, LinkedContent } from '#lib/api/recipes.js';
import type { LinkedAdd } from '#lib/api/shopping.js';
import { tickKey } from '#lib/recipe/checked.js';
import { hasIngredients } from '#lib/recipe/fill.js';
import { linkedServings, linkOf, linkTitle } from '#lib/recipe/links.js';
import type { Join } from './join.js';

/** Selection keys use the same `group:index` shape as the recipe page's checks. */
export const pickKey = (group: number, index: number) => `${group}:${index}`;

/** The refs behind `pickKey`s, in the keys' order. */
const refsOf = (keys: string[]) =>
	keys.map((key) => {
		const [group, index] = key.split(':').map(Number);
		return { group, index };
	});

/** Every line's `pickKey`, in recipe order. */
const keysOf = (groups: IngredientGroup[]) =>
	groups.flatMap((g, group) => g.ingredients.map((_, index) => pickKey(group, index)));

/** A recipe that lines of another one link, with the `pickKey`s of those lines. */
export type Host = { recipe: LinkedContent; keys: string[] };

/**
 * The linked recipes that go on a list as a block of their own, in list
 * order; one that two lines link comes once, as the service adds those up.
 * One without ingredients is left out: its line stays a plain one.
 */
export function hostsOf(groups: IngredientGroup[], linked: LinkedContent[]): Host[] {
	const hosts: Host[] = [];
	groups.forEach((group, g) =>
		group.ingredients.forEach((line, i) => {
			const recipe = linkOf(line, linked)?.recipe;
			if (!recipe || !hasIngredients(recipe.ingredientGroups)) return;
			const host = hosts.find((h) => h.recipe.id === recipe.id);
			if (host) host.keys.push(pickKey(g, i));
			else hosts.push({ recipe, keys: [pickKey(g, i)] });
		})
	);
	return hosts;
}

/** Servings of a host all its lines need while the recipe, written for `from`, is bought for `to`. */
export const hostNeed = (host: Host, groups: IngredientGroup[], from: number, to: number) =>
	refsOf(host.keys).reduce(
		(sum, { group, index }) =>
			sum + linkedServings(groups[group].ingredients[index], host.recipe, from, to),
		0
	);

/** A host's ingredients as the list takes them: one that links a recipe in turn by its title, a line like any other. */
export const hostLines = ({ recipe }: Host) =>
	recipe.ingredientGroups.flatMap((group, g) =>
		group.ingredients.map((line, i) => {
			const key = pickKey(g, i);
			const nested = linkOf(line, recipe.links ?? []);
			return {
				key,
				name: nested?.recipe ? linkTitle(line, nested) : line.name,
				quantity: line.quantity,
				unit: line.unit,
				linkedAs: line.linkedAs,
				note: line.note
			};
		})
	);

/**
 * Everything not yet ticked on the recipe page: what is still to buy. No
 * staple is left out: "Haben wir immer" belongs to a plan, and this recipe
 * comes from none.
 */
export function preselected(
	recipeId: string,
	groups: IngredientGroup[],
	isChecked: (key: string) => boolean
): string[] {
	return keysOf(groups).filter((key) => !isChecked(`${recipeId}:${key}`));
}

/** `preselected` for a host's ingredients, whose ticks are kept under each line that links it. */
export function preselectedOf(
	host: Host,
	recipeId: string,
	isChecked: (key: string) => boolean
): string[] {
	const ticks = refsOf(host.keys).map(({ group, index }) => tickKey(recipeId, group, index));
	return keysOf(host.recipe.ingredientGroups).filter(
		(key) => !ticks.every((tick) => isChecked(`${tick}:${key}`))
	);
}

/** The request body's ingredient refs, in recipe order. */
export function pickedRefs(groups: IngredientGroup[], picked: { has: (key: string) => boolean }) {
	return refsOf(keysOf(groups).filter((key) => picked.has(key)));
}

/**
 * How many ingredients go on a list, of how many: the recipe's own and those
 * of each recipe it links, never the line that links one.
 */
export function countLines(
	along: { lines: unknown[]; picked: { size: number } }[],
	own: string[] = [],
	picked: { has: (key: string) => boolean } = new Set()
): { selected: number; total: number } {
	return {
		selected: along.reduce(
			(sum, l) => sum + l.picked.size,
			own.filter((key) => picked.has(key)).length
		),
		total: along.reduce((sum, l) => sum + l.lines.length, own.length)
	};
}

/** How many ingredients a recipe takes to cook: its own and those of the recipes it links. */
export function ingredientCount(groups: IngredientGroup[], linked: LinkedContent[]): number {
	const hosts = hostsOf(groups, linked);
	return hosts.reduce((sum, host) => sum + hostLines(host).length, ownKeys(groups, hosts).length);
}

/** The lines that go on the list themselves, not through a recipe they link. */
export const ownKeys = (groups: IngredientGroup[], hosts: Host[]): string[] =>
	keysOf(groups).filter((key) => !hosts.some((host) => host.keys.includes(key)));

/**
 * What a request says about one linked recipe: nothing when it goes on as it
 * would anyway, with every ingredient and as much as is needed. A request
 * takes few of these, and a plan's days can link many recipes.
 */
export function linkedAdd(recipeId: string, { lines, picked, whole }: Join): LinkedAdd[] {
	const all = picked.size === lines.length;
	if (all && !whole) return [];
	return [
		{
			recipeId,
			...(all ? {} : { include: refsOf(lines.map((l) => l.key).filter((key) => picked.has(key))) }),
			...(whole ? { whole } : {})
		}
	];
}
