import { describe, expect, it } from 'vitest';
import type { IngredientGroup, LinkedRecipe } from '#lib/api/recipes.js';
import { pickedRefs, preselected } from './add';

const groups = [
	{ name: 'A', ingredients: [{}, {}] },
	{ name: 'B', ingredients: [{}] }
] as unknown as IngredientGroup[];

describe('add to list', () => {
	it('preselects what is not checked on the recipe', () => {
		const picked = preselected('r1', groups, (k) => k === 'r1:0:1');
		expect([...picked]).toEqual(['0:0', '1:0']);
	});
	it('takes a linked line as ticked only with every ingredient of its recipe', () => {
		const tart = [
			{ name: null, ingredients: [{ linkedRecipeId: 'd', linkedAs: 'servings' }, {}] }
		] as unknown as IngredientGroup[];
		const dough = [
			{ id: 'd', ingredientGroups: [{ name: null, ingredients: [{}, {}] }] }
		] as unknown as LinkedRecipe[];
		const ticked = (...keys: string[]) => [
			...preselected('r1', tart, (k) => keys.includes(k), dough)
		];
		expect(ticked('r1:0:0:0:0')).toEqual(['0:0', '0:1']);
		expect(ticked('r1:0:0:0:0', 'r1:0:0:0:1')).toEqual(['0:1']);
	});
	it('orders refs by recipe position', () => {
		expect(pickedRefs(groups, new Set(['1:0', '0:1', '0:0']))).toEqual([
			{ group: 0, index: 0 },
			{ group: 0, index: 1 },
			{ group: 1, index: 0 }
		]);
	});
});
