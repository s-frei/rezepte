import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { forgetMostUsed, mostUsedIngredients } from './ingredients';
import { createRecipe, deleteRecipe, updateRecipe, type RecipeInput } from './recipes';

const fetched = vi.fn(async () => Response.json({ items: [] }));
beforeEach(() => {
	forgetMostUsed();
	fetched.mockClear();
	vi.stubGlobal('fetch', fetched);
});
afterEach(() => vi.unstubAllGlobals());

it('asks for the most used names once', async () => {
	await Promise.all([mostUsedIngredients(), mostUsedIngredients()]);
	await mostUsedIngredients();
	expect(fetched.mock.calls).toEqual([['/api/v1/ingredients?q=&limit=50', expect.anything()]]);
});

it.each([
	['created', () => createRecipe({} as RecipeInput)],
	['changed', () => updateRecipe('r1', {} as RecipeInput)],
	['deleted', () => deleteRecipe('r1')]
])('asks again once a recipe is %s', async (_, write) => {
	await mostUsedIngredients();
	await write();
	fetched.mockClear();
	await mostUsedIngredients();
	expect(fetched).toHaveBeenCalledOnce();
});

it('does not keep a failure', async () => {
	fetched.mockResolvedValueOnce(new Response('{}', { status: 500 }));
	await expect(mostUsedIngredients()).rejects.toThrow();
	await expect(mostUsedIngredients()).resolves.toEqual([]);
});
