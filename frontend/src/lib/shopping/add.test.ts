import { describe, expect, it } from 'vitest';
import type { IngredientGroup, LinkedRecipe } from '#lib/api/recipes.js';
import {
	countLines,
	hostLines,
	hostNeed,
	hostsOf,
	linkedAdd,
	ownKeys,
	pickedRefs,
	preselected,
	preselectedOf
} from './add';
import type { Join } from './join';

const groups = [
	{ name: 'A', ingredients: [{}, {}] },
	{ name: 'B', ingredients: [{}] }
] as unknown as IngredientGroup[];

const link = (id: string, quantity: number, linkedAs = 'servings') => ({
	name: id,
	quantity,
	linkedRecipeId: id,
	linkedAs
});
/** A pie of a base and a lid from one dough, a filling and a spice mix nobody wrote ingredients for. */
const pie = [
	{ name: 'Base', ingredients: [link('dough', 1), { name: 'Plums' }] },
	{ name: 'Lid', ingredients: [link('dough', 1), link('spice', 1)] }
] as unknown as IngredientGroup[];
const linked = [
	{
		id: 'dough',
		servings: 3,
		ingredientGroups: [
			{
				name: null,
				ingredients: [
					{ name: 'Flour', quantity: 500, unit: 'g', note: 'sifted' },
					{ name: 'starter', quantity: 1, linkedRecipeId: 's', linkedAs: 'recipes' }
				]
			}
		],
		links: [{ id: 's', title: 'Sourdough starter' }]
	},
	{ id: 'spice', servings: 1, ingredientGroups: [{ name: null, ingredients: [] }], links: [] }
] as unknown as LinkedRecipe[];

describe('add to list', () => {
	it('preselects what is not checked on the recipe', () => {
		expect(preselected('r1', groups, (k) => k === 'r1:0:1')).toEqual(['0:0', '1:0']);
	});
	it('orders refs by recipe position', () => {
		expect(pickedRefs(groups, new Set(['1:0', '0:1', '0:0']))).toEqual([
			{ group: 0, index: 0 },
			{ group: 0, index: 1 },
			{ group: 1, index: 0 }
		]);
	});
});

describe('linked recipes of the add dialog', () => {
	const hosts = hostsOf(pie, linked);
	const [dough] = hosts;

	it('stand once, with every line that links them, and only with ingredients', () => {
		expect(hosts.map((h) => [h.recipe.id, h.keys])).toEqual([['dough', ['0:0', '1:0']]]);
	});
	it('need what their lines need together, at the servings bought', () => {
		expect(hostNeed(dough, pie, 1, 1)).toBe(2);
		expect(hostNeed(dough, pie, 1, 3)).toBe(6);
	});
	it('name a recipe they link in turn by its title', () => {
		expect(hostLines(dough)).toEqual([
			{ key: '0:0', name: 'Flour', quantity: 500, unit: 'g', note: 'sifted' },
			{ key: '0:1', name: 'Sourdough starter', quantity: 1, linkedAs: 'recipes' }
		]);
	});
	it('leave out an ingredient ticked under every line that links them', () => {
		const picks = (...keys: string[]) => preselectedOf(dough, 'r1', (k) => keys.includes(k));
		expect(picks('r1:0:0:0:0')).toEqual(['0:0', '0:1']);
		expect(picks('r1:0:0:0:0', 'r1:1:0:0:0')).toEqual(['0:1']);
	});
	it('are named in the request only when changed', () => {
		const keys = ['0:0', '0:1'];
		const add = (picked: string[], whole: boolean) =>
			linkedAdd('dough', {
				lines: keys.map((key) => ({ key })),
				picked: new Set(picked),
				whole
			} as Join);
		expect(add(keys, false)).toEqual([]);
		expect(add(keys, true)).toEqual([{ recipeId: 'dough', whole: true }]);
		expect(add(['0:1'], false)).toEqual([{ recipeId: 'dough', include: [{ group: 0, index: 1 }] }]);
	});

	it('count in place of the lines that link them', () => {
		const own = ownKeys(pie, hosts);
		expect(own).toEqual(['0:1', '1:1']);
		const along = [{ lines: hostLines(dough), picked: new Set(['0:0']) }];
		expect(countLines(along, own, new Set(['0:1', '1:0']))).toEqual({ selected: 2, total: 4 });
	});
});
