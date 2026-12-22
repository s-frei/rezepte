import { expect, type Page } from '@playwright/test';
import type { Ingredient, Recipe, RecipeInput } from '../src/lib/api/recipes';
import { createRecipe, tinyPng, uploadImage } from './helpers';

// Recipes that link each other, made through the API, for the specs of
// linked recipes and of what a public link shows of them.

/** An ingredient line: a name, an amount and what else it says. */
export const line = (
	name: string,
	quantity: number | null,
	over: Partial<Ingredient> = {}
): Ingredient => ({
	name,
	quantity,
	unit: null,
	note: null,
	...over
});
/** What a recipe needs besides its title and content. */
export const emptyRest = {
	description: '',
	prepMinutes: null,
	cookMinutes: null,
	sourceUrl: null,
	sourceName: null,
	tags: []
};
/** A recipe of only what `input` names, one serving unless it says so. */
export const create = (page: Page, input: Partial<RecipeInput> & { title: string }) =>
	createRecipe(page, {
		...emptyRest,
		servings: 1,
		ingredientGroups: [{ name: null, ingredients: [] }],
		steps: [],
		...input
	});

/** The dough: 3 servings from 500 g of flour, in two steps. */
export const createDough = (page: Page, token: string) =>
	create(page, {
		title: `Yeast dough ${token}`,
		servings: 3,
		ingredientGroups: [
			{ name: null, ingredients: [line('Flour', 500, { unit: 'g' }), line('Yeast', 1)] }
		],
		steps: [
			{
				text: 'Knead the Flour.',
				references: [{ word: 'Flour', groupName: null, ingredientName: 'Flour' }],
				times: []
			},
			{ text: 'Let it rise.', references: [], times: [] }
		]
	});

/** One tart: a serving of the dough, which step 2 names, and mushrooms. */
export const createTart = (page: Page, token: string, dough: Recipe) =>
	create(page, {
		title: `Mushroom tart ${token}`,
		servings: 1,
		ingredientGroups: [
			{
				name: null,
				ingredients: [
					line('Dough', 1, { linkedRecipeId: dough.id, linkedAs: 'servings' }),
					line('Mushrooms', 250, { unit: 'g' })
				]
			}
		],
		steps: [
			{ text: 'Slice the mushrooms.', references: [], times: [] },
			{
				text: 'Roll out the Dough.',
				references: [{ word: 'Dough', groupName: null, ingredientName: 'Dough' }],
				times: []
			}
		]
	});

/** Gives the dough's first step a photo at "Knead", and `more` lines after its own. */
export async function photographDough(page: Page, dough: Recipe, more: Ingredient[] = []) {
	const image = await uploadImage(page, dough.id, tinyPng([200, 120, 40]));
	const { title, servings, ingredientGroups, steps } = dough;
	const [group] = ingredientGroups;
	const updated = await page.request.put(`/api/v1/recipes/${dough.id}`, {
		data: {
			...emptyRest,
			title,
			servings,
			ingredientGroups: [{ ...group, ingredients: [...group.ingredients, ...more] }],
			steps: [{ ...steps[0], photos: [{ phrase: 'Knead', imageId: image.id }] }, steps[1]]
		}
	});
	expect(updated.ok(), await updated.text()).toBe(true);
	return image;
}

/** The folded line of a linked recipe, in the ingredients. */
export const lineOf = (page: Page, title: string) =>
	page.locator('li').getByRole('button', { name: title }).first();
/** The bar its steps unfold from. */
export const stepsOf = (page: Page, title: string) =>
	page.getByRole('button', { name: new RegExp(`^${title}\\s+Separate recipe`) });

/** Holds the requests to `url` back until the returned call. */
export async function holdBack(page: Page, url: string) {
	let answer = () => {};
	const held = new Promise<void>((done) => (answer = done));
	await page.route(url, async (route) => {
		await held;
		await route.continue();
	});
	return async () => answer();
}
