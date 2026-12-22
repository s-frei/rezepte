import { describe, expect, it, vi } from 'vitest';
import type { IngredientGroup, LinkedRecipe } from '#lib/api/recipes.js';
import { fullList, shoppingList } from './ingredient-text';

vi.mock('#lib/paraglide/runtime.js', () => ({
	getLocale: () => 'en',
	experimentalStaticLocale: undefined
}));

const groups: IngredientGroup[] = [
	{
		name: 'Dough',
		ingredients: [
			{ quantity: 250, unit: 'g', name: 'Flour', note: 'sifted' },
			{ quantity: 2, unit: null, name: 'Eggs', note: null }
		]
	},
	{
		name: 'Filling',
		ingredients: [
			{ quantity: null, unit: null, name: 'Salt', note: 'a pinch' },
			{ quantity: 0.5, unit: 'tsp', name: 'Cinnamon', note: null }
		]
	}
];

const none = () => false;

describe('shoppingList', () => {
	it('lists every open ingredient flat, without group names or notes', () => {
		expect(shoppingList(groups, 4, 4, none)).toBe('250 g Flour\n2 Eggs\nSalt\n½ tsp Cinnamon');
	});

	it('leaves out what is checked', () => {
		const checked = (g: number, i: number) => g === 0 && i === 0;
		expect(shoppingList(groups, 4, 4, checked)).toBe('2 Eggs\nSalt\n½ tsp Cinnamon');
	});

	it('scales the quantities to the chosen servings', () => {
		expect(shoppingList(groups, 4, 8, none)).toBe('500 g Flour\n4 Eggs\nSalt\n1 tsp Cinnamon');
	});

	it('is empty when everything is checked', () => {
		expect(shoppingList(groups, 4, 4, () => true)).toBe('');
	});
});

describe('fullList', () => {
	it('keeps group names and notes, a blank line between groups', () => {
		expect(fullList(groups, 4, 4)).toBe(
			'Dough\n250 g Flour (sifted)\n2 Eggs\n\nFilling\nSalt (a pinch)\n½ tsp Cinnamon'
		);
	});

	it('writes an unnamed group without a heading', () => {
		const plain: IngredientGroup[] = [
			{ name: null, ingredients: [{ quantity: 1, unit: null, name: 'Onion', note: null }] }
		];
		expect(fullList(plain, 2, 2)).toBe('1 Onion');
	});
});

describe('a linked line', () => {
	const mayonnaise: LinkedRecipe = {
		id: 'mayo',
		slug: 'mayo',
		title: 'Lemon basil mayonnaise',
		coverImageId: null,
		servings: 4,
		totalMinutes: null,
		ingredientGroups: [
			{
				name: 'Base',
				ingredients: [
					{ quantity: 200, unit: 'ml', name: 'Oil', note: 'neutral' },
					{
						quantity: 1,
						unit: null,
						name: 'Mustard',
						note: null,
						linkedRecipeId: 'mustard',
						linkedAs: 'recipes'
					}
				]
			}
		],
		steps: [],
		images: [],
		links: [
			{ id: 'mustard', slug: 'mustard', title: 'Coarse mustard', coverImageId: null, servings: 4 }
		]
	};
	const sandwich: IngredientGroup[] = [
		{
			name: null,
			ingredients: [
				{ quantity: 2, unit: null, name: 'Rolls', note: null },
				{
					quantity: 1,
					unit: null,
					name: 'Mayo',
					note: 'chilled',
					linkedRecipeId: 'mayo',
					linkedAs: 'recipes'
				}
			]
		}
	];

	it('stands in the full list with what its recipe takes, indented', () => {
		expect(fullList(sandwich, 2, 2, [mayonnaise])).toBe(
			'2 Rolls\n1 × Lemon basil mayonnaise (chilled)\n    200 ml Oil (neutral)\n    1 × Coarse mustard'
		);
		expect(fullList(sandwich, 2, 1, [mayonnaise])).toContain('\n    100 ml Oil (neutral)\n    ½ ×');
		const gone = structuredClone(sandwich);
		gone[0].ingredients[1].linkedRecipeId = null;
		expect(fullList(gone, 2, 2, [mayonnaise])).toBe('2 Rolls\n1 × Mayo (chilled)');
	});

	it('gives way to the scaled ingredients of its recipe on a shopping list', () => {
		expect(shoppingList(sandwich, 2, 4, none, [mayonnaise])).toBe(
			'4 Rolls\n400 ml Oil\n2 × Coarse mustard'
		);
	});

	it('leaves out what is checked inside it', () => {
		const oil = (g: number, i: number, child?: { g: number; i: number }) =>
			i === 1 && child?.g === 0 && child.i === 0;
		expect(shoppingList(sandwich, 2, 2, oil, [mayonnaise])).toBe('2 Rolls\n1 × Coarse mustard');
	});

	it('stands for itself once its recipe is gone or has no ingredients', () => {
		const gone = structuredClone(sandwich);
		gone[0].ingredients[1].linkedRecipeId = null;
		expect(shoppingList(gone, 2, 2, none)).toBe('2 Rolls\n1 × Mayo');
		expect(shoppingList(sandwich, 2, 2, none, [{ ...mayonnaise, ingredientGroups: [] }])).toBe(
			'2 Rolls\n1 × Lemon basil mayonnaise'
		);
	});
});
