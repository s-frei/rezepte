import type { Locator, Page } from '@playwright/test';
import type { Recipe } from '../src/lib/api/recipes';
import type { LinkedAdd, ShoppingList } from '../src/lib/api/shopping';
import {
	apiRequests,
	expect,
	frames,
	holdToasts,
	openDialog,
	personalPlanId,
	test,
	uniqueToken
} from './helpers';
import { create, createDough, createTart, emptyRest, holdBack, line } from './linked-helpers';

test.beforeEach(({ page }) => holdToasts(page));

const listsApi = '/api/v1/shopping-lists';
const refs = (recipe: Recipe) =>
	recipe.ingredientGroups.flatMap((g, group) =>
		g.ingredients.map((_, index) => ({ group, index }))
	);

async function newList(page: Page, name: string): Promise<string> {
	const made = await page.request.post(listsApi, { data: { name } });
	expect(made.ok(), await made.text()).toBe(true);
	return ((await made.json()) as ShoppingList).id;
}

/** Puts a recipe on a list through the API, by default with every ingredient. */
async function put(
	page: Page,
	listId: string,
	recipe: Recipe,
	over: { servings?: number; ingredients?: ReturnType<typeof refs>; linked?: LinkedAdd[] } = {}
) {
	const made = await page.request.post(`${listsApi}/${listId}/recipes`, {
		data: { recipeId: recipe.id, servings: recipe.servings, ingredients: refs(recipe), ...over }
	});
	expect(made.ok(), await made.text()).toBe(true);
}

const listOf = async (page: Page, listId: string) =>
	(await (await page.request.get(`${listsApi}/${listId}`)).json()) as ShoppingList;

/** Ticks a list's items of these names through the API. */
async function ticked(page: Page, listId: string, names: string[]) {
	const { items } = await listOf(page, listId);
	const made = await page.request.post(`${listsApi}/${listId}/items/check`, {
		data: {
			itemIds: items.filter((i) => names.includes(i.name)).map((i) => i.id),
			checked: true
		}
	});
	expect(made.ok(), await made.text()).toBe(true);
}

/** Opens a shopping list by recipe; helpers' `openList` is the overview's. */
async function openList(page: Page, listId: string) {
	await page.goto(`/lists/${listId}`);
	await page.getByRole('radio', { name: 'Recipe' }).click();
}

const headings = (page: Page) => page.locator('[data-entry-block] h2');
const block = (page: Page, recipe: Recipe) =>
	page
		.locator('[data-entry-block]')
		.filter({ has: page.getByRole('heading', { name: recipe.title }) });
const pointer = (page: Page, from: Recipe, to: Recipe) =>
	block(page, from).getByRole('button', { name: `1 serving ${to.title}`, exact: true });

async function openMenu(page: Page, recipe: Recipe) {
	// The menu before may still be on its way out.
	await expect(page.getByRole('menu')).toHaveCount(0);
	await block(page, recipe)
		.getByRole('button', { name: `Actions for ${recipe.title}` })
		.click();
	return page.getByRole('menu');
}
const removeEntry = async (page: Page, recipe: Recipe) =>
	(await openMenu(page, recipe)).getByRole('menuitem', { name: 'Remove from list' }).click();

/** Ticks a row and waits for the service: the row looks ticked before it is. */
async function tick(row: Locator) {
	const sent = row.page().waitForResponse((r) => r.url().endsWith('/items/check'));
	await row.click();
	await sent;
}

const openAdd = async (page: Page, recipe: Recipe) => {
	await page.goto(`/recipes/${recipe.slug}`);
	return openDialog(
		page,
		page.getByRole('button', { name: 'Add to shopping list', exact: true }),
		'Add to shopping list'
	);
};
const LIST = 'GET /shopping-lists/:id';
const BLOCKS = 'GET /shopping-lists/:id/linked-recipes';

const ENOUGH = /Enough already\s·\s2 of 3 needed/;
const GROWS = 'Already on the list, the amounts grow with it';
const box = (scope: Locator, name: string) => scope.getByRole('checkbox', { name, exact: true });

/** The recipes planned for tomorrow; returns the plan and its entries. */
async function onPlan(page: Page, recipes: Recipe[]) {
	await page.clock.setFixedTime(new Date('2026-11-18T10:00:00'));
	const planId = await personalPlanId(page);
	for (const { id } of recipes) {
		const made = await page.request.post(`/api/v1/meal-plans/${planId}/entries`, {
			data: { day: '2026-11-19', recipeId: id }
		});
		expect(made.ok(), await made.text()).toBe(true);
	}
	return planId;
}

/** The recipes planned for tomorrow, and the dialog open for a new list. */
async function planned(page: Page, recipes: Recipe[]) {
	const planId = await onPlan(page, recipes);
	await page.goto(`/plans/${planId}?from=2026-11-16`);
	return openDialog(
		page,
		page.getByRole('main').getByRole('button', { name: /^Put on the list/ }),
		'Put on the list'
	);
}

/** The tart planned, and put on the list from there through the API; returns the plan. */
async function putFromPlan(page: Page, listId: string, tart: Recipe) {
	const planId = await onPlan(page, [tart]);
	const days = 'from=2026-11-16&to=2026-11-22';
	const plan = (await (await page.request.get(`/api/v1/meal-plans/${planId}?${days}`)).json()) as {
		entries: { id: string }[];
	};
	const made = await page.request.post(`/api/v1/meal-plans/${planId}/shopping?${days}`, {
		data: { listId, picks: [{ entryId: plan.entries[0].id, ingredients: refs(tart) }] }
	});
	expect(made.ok(), await made.text()).toBe(true);
	return planId;
}

/** The tart's mushrooms alone: what the list has of it once the dough was taken off. */
const noDough = (tart: Recipe) => ({ ingredients: refs(tart).slice(-1) });

/** A fresh user with the dough, a tart of one serving of it, and an empty list. */
async function kitchen(page: Page) {
	const token = uniqueToken();
	const dough = await createDough(page, token);
	const tart = await createTart(page, token, dough);
	return { token, dough, tart, listId: await newList(page, `List ${token}`) };
}
/** A second recipe that needs one serving of the dough. */
const createPizza = (page: Page, token: string, dough: Recipe) =>
	create(page, {
		title: `Pizza ${token}`,
		ingredientGroups: [
			{
				name: null,
				ingredients: [
					line('Dough', 1, { linkedRecipeId: dough.id, linkedAs: 'servings' }),
					line('Cheese', 100, { unit: 'g' })
				]
			}
		]
	});
/** Nothing to buy but a serving of the dough. */
const createFlatbread = (page: Page, token: string, dough: Recipe) =>
	create(page, {
		title: `Flatbread ${token}`,
		ingredientGroups: [
			{
				name: null,
				ingredients: [line('Dough', 1, { linkedRecipeId: dough.id, linkedAs: 'servings' })]
			}
		]
	});

test.describe('the add dialog', () => {
	test('takes the dough along as a group, whole or in part', async ({ page }) => {
		const { dough, tart } = await kitchen(page);
		const dialog = await openAdd(page, tart);
		const group = box(dialog, dough.title);
		await expect(group).toBeChecked();
		await expect(dialog.getByText('167 g Flour')).toBeVisible();
		await expect(dialog.getByText('Ingredients · 3 of 3')).toBeVisible();

		await box(dialog, 'Yeast').click();
		await expect(group).toBeChecked({ indeterminate: true });
		await dialog.getByRole('button', { name: 'Add', exact: true }).click();
		await page.getByRole('button', { name: 'Open list', exact: true }).click();
		await page.getByRole('radio', { name: 'Recipe' }).click();

		await expect(headings(page)).toHaveText([tart.title, dough.title]);
		await expect(block(page, dough)).toContainText('1 of 3 servings');
		await expect(block(page, dough)).toContainText(`for ${tart.title}`);
		await expect(
			block(page, dough).getByRole('button', { name: 'Flour', exact: true })
		).toBeVisible();
		await expect(
			block(page, dough).getByRole('button', { name: 'Yeast', exact: true })
		).toHaveCount(0);
	});

	// What opening costs, in counts, never in time: the rows of a dish that
	// links many recipes come a screen at a time (`LinkedGroup`), and all of
	// them are there a moment later.
	test('builds the rows of many linked recipes a few recipes at a time', async ({ page }) => {
		const token = uniqueToken();
		const sides: Recipe[] = [];
		for (let n = 1; n <= 6; n++) {
			const ingredients = Array.from({ length: 10 }, (_, i) => line(`Thing ${n}.${i + 1}`, 1));
			sides.push(
				await create(page, {
					title: `Side ${n} ${token}`,
					ingredientGroups: [{ name: null, ingredients }]
				})
			);
		}
		const feast = await create(page, {
			title: `Feast ${token}`,
			ingredientGroups: [
				{
					name: null,
					ingredients: sides.map((side) =>
						line(side.title, 1, { linkedRecipeId: side.id, linkedAs: 'servings' })
					)
				}
			]
		});
		await newList(page, `List ${token}`);
		// The most boxes that any one task put into the page.
		await page.addInitScript(() => {
			const cost = ((window as unknown as { cost: { most: number } }).cost = { most: 0 });
			const boxes = (added: Node) =>
				added instanceof Element
					? added.querySelectorAll('[role=checkbox]').length +
						Number(added.matches('[role=checkbox]'))
					: 0;
			new MutationObserver((records) => {
				const added = records.flatMap((r) => [...r.addedNodes]).reduce((n, a) => n + boxes(a), 0);
				cost.most = Math.max(cost.most, added);
			}).observe(document, { subtree: true, childList: true });
		});
		const dialog = await openAdd(page, feast);
		await expect(dialog.getByText('Ingredients · 60 of 60')).toBeVisible();
		// One box per recipe and one per ingredient: the same as built at once.
		await expect(dialog.getByRole('checkbox')).toHaveCount(66);
		await expect(box(dialog, 'Thing 6.10')).toBeChecked();
		// Six heads and the rows of the first two recipes, not all 66.
		await expect
			.poll(() => page.evaluate(() => (window as unknown as { cost: { most: number } }).cost.most))
			.toBe(26);

		// "Deselect all" and a tick in the last recipe reach rows built late.
		await dialog.getByRole('button', { name: 'Deselect all' }).click();
		await expect(dialog.getByText('Ingredients · 0 of 60')).toBeVisible();
		await box(dialog, 'Thing 6.10').click();
		await expect(dialog.getByText('Ingredients · 1 of 60')).toBeVisible();
		await expect(box(dialog, sides[5].title)).toBeChecked({ indeterminate: true });
		await expect(box(dialog, sides[4].title)).not.toBeChecked();
	});

	test('leaves the dough off when its group is unticked', async ({ page }) => {
		const { dough, tart } = await kitchen(page);
		const dialog = await openAdd(page, tart);
		await box(dialog, dough.title).click();
		await expect(box(dialog, 'Flour')).not.toBeChecked();
		await expect(dialog.getByText('Nothing of it is added')).toBeVisible();
		await expect(dialog.getByRole('switch')).toHaveCount(0);
		await dialog.getByRole('button', { name: 'Add', exact: true }).click();
		await expect(page.getByText('1 ingredient added', { exact: true })).toBeVisible();
		await page.getByRole('button', { name: 'Open list', exact: true }).click();
		await page.getByRole('radio', { name: 'Recipe' }).click();
		await expect(headings(page)).toHaveText([tart.title]);
		// The same trace as of one taken off later, and the same way back.
		await expect(block(page, tart)).toContainText(`${dough.title} · not on the list`);
		await (
			await openMenu(page, tart)
		)
			.getByRole('menuitem', { name: `Put ${dough.title} back on the list` })
			.click();
		await expect(block(page, dough)).toContainText('1 of 3 servings');
	});

	test('buys the whole recipe, unless a whole one is needed anyway', async ({ page }) => {
		const { dough, tart } = await kitchen(page);
		const dialog = await openAdd(page, tart);
		const whole = dialog.getByRole('switch', { name: 'Buy the whole recipe' });
		await whole.click();
		await expect(dialog.getByText('3 servings · 1 of them needed')).toBeVisible();
		await expect(dialog.getByText('500 g Flour')).toBeVisible();

		const more = dialog.getByRole('button', { name: 'More servings' });
		await more.click();
		await more.click();
		await expect(whole).toHaveCount(0);
		await expect(dialog.getByText(/needed|of 3 servings/)).toHaveCount(0);
		await dialog.getByRole('button', { name: 'Fewer servings' }).click();
		await dialog.getByRole('button', { name: 'Add', exact: true }).click();
		await page.getByRole('button', { name: 'Open list', exact: true }).click();
		await page.getByRole('radio', { name: 'Recipe' }).click();
		await expect(block(page, dough)).toContainText('3 servings · 2 of them needed');
	});

	test.describe('with the whole dough on the list', () => {
		/** The tart's dough bought whole, its yeast taken off and its flour ticked. */
		async function whole(page: Page) {
			const all = await kitchen(page);
			const pizza = await createPizza(page, all.token, all.dough);
			await put(page, all.listId, all.tart, { linked: [{ recipeId: all.dough.id, whole: true }] });
			const { items } = await listOf(page, all.listId);
			const gone = await page.request.post(`${listsApi}/${all.listId}/items/remove`, {
				data: { itemIds: items.filter((i) => i.name === 'Yeast').map((i) => i.id) }
			});
			expect(gone.ok(), await gone.text()).toBe(true);
			await ticked(page, all.listId, ['Flour']);
			return { ...all, pizza };
		}

		test('adds nothing of it while that is enough', async ({ page }) => {
			const { dough, pizza, tart } = await whole(page);
			const dialog = await openAdd(page, pizza);
			await expect(dialog.getByText(ENOUGH)).toBeVisible();
			await expect(box(dialog, dough.title)).toBeChecked();
			await expect(box(dialog, dough.title)).toBeDisabled();
			await expect(box(dialog, 'Flour')).toHaveCount(0);
			await expect(dialog.getByRole('switch')).toHaveCount(0);
			await expect(dialog.getByText('Ingredient · 1 of 1')).toBeVisible();
			await dialog.getByRole('button', { name: 'Add', exact: true }).click();
			await page.getByRole('button', { name: 'Open list', exact: true }).click();
			await page.getByRole('radio', { name: 'Recipe' }).click();

			await expect(block(page, dough)).toContainText('3 servings · 2 of them needed');
			await expect(headings(page)).toHaveText([tart.title, dough.title, pizza.title]);
			// The flour stays ticked, and the yeast off the list.
			await expect(block(page, dough).getByRole('listitem')).toHaveCount(0);
			await expect(page.getByText('Yeast', { exact: true })).toHaveCount(0);
		});

		test('counts on it for a recipe that needs nothing else', async ({ page }) => {
			const { token, dough } = await whole(page);
			const flatbread = await createFlatbread(page, token, dough);
			const dialog = await openAdd(page, flatbread);
			await expect(dialog.getByText(ENOUGH)).toBeVisible();
			const submit = dialog.getByRole('button', { name: 'Update amounts' });
			await dialog.getByRole('button', { name: 'Deselect all' }).click();
			await expect(submit).toHaveCount(0);
			await box(dialog, dough.title).click();
			await submit.click();
			await page.getByRole('button', { name: 'Open list', exact: true }).click();
			await page.getByRole('radio', { name: 'Recipe' }).click();
			await expect(block(page, dough)).toContainText('3 servings · 2 of them needed');
			await expect(block(page, flatbread)).toBeVisible();
		});

		test('leaves it alone when the pizza does not count on it', async ({ page }) => {
			const { dough, pizza } = await whole(page);
			const dialog = await openAdd(page, pizza);
			await dialog.getByRole('button', { name: 'Deselect all' }).click();
			await box(dialog, 'Cheese').click();
			await dialog.getByRole('button', { name: 'Add', exact: true }).click();
			await page.getByRole('button', { name: 'Open list', exact: true }).click();
			await page.getByRole('radio', { name: 'Recipe' }).click();
			await expect(block(page, dough)).toContainText('3 servings · 1 of them needed');
			await expect(block(page, pizza)).toContainText(`${dough.title} · not counted in`);
		});

		test('adds the second one that the pizza takes', async ({ page }) => {
			const { dough, pizza, listId } = await whole(page);
			const dialog = await openAdd(page, pizza);
			const more = dialog.getByRole('button', { name: 'More servings' });
			await more.click();
			await more.click();
			await expect(dialog.getByText(GROWS)).toBeVisible();
			await expect(dialog.getByText('Then 6 servings, 4 needed')).toBeVisible();
			await expect(dialog.getByText('500 g Flour')).toBeVisible();
			await expect(box(dialog, 'Flour')).toBeDisabled();
			await expect(dialog.getByRole('switch')).toHaveCount(0);
			// Off the list, the yeast is the reader's choice.
			await box(dialog, 'Yeast').click();
			// The flour is on the list already and only grows.
			await dialog.getByRole('button', { name: 'Add', exact: true }).click();
			await expect(
				page.getByText(`1 ingredient added · ${dough.title} now 6 servings · 1 open again`)
			).toBeVisible();
			await openList(page, listId);
			await expect(block(page, dough)).toContainText('6 servings · 4 of them needed');
			// The ticked flour is to buy again.
			await expect(
				block(page, dough).getByRole('button', { name: 'Flour', exact: true })
			).toBeVisible();
			await expect(block(page, dough)).toContainText('1 kg');
			await expect(page.getByText('Yeast', { exact: true })).toHaveCount(0);
		});
	});
});

test.describe('the add dialog and the list', () => {
	test('adds to a dough bought by need, and opens what grows', async ({ page }) => {
		const { token, dough, tart, listId } = await kitchen(page);
		const pizza = await createPizza(page, token, dough);
		await put(page, listId, tart);
		await ticked(page, listId, ['Flour', 'Yeast']);

		const dialog = await openAdd(page, pizza);
		await expect(dialog.getByText(GROWS)).toBeVisible();
		await expect(dialog.getByText('Then 2 servings, 1 of them new')).toBeVisible();
		// A third of a yeast and two thirds are one to buy.
		await expect(
			dialog.getByRole('listitem').filter({ hasText: '167 g Flour' }).last()
		).toContainText('Checked off already, will be open again');
		await expect(dialog.getByRole('listitem').filter({ hasText: 'Yeast' }).last()).toContainText(
			'Checked off on the list already'
		);
		await dialog.getByRole('button', { name: 'Add', exact: true }).click();
		await expect(
			page.getByText(`1 ingredient added · ${dough.title} now 2 servings · 1 open again`, {
				exact: true
			})
		).toBeVisible();
		await openList(page, listId);
		await expect(block(page, dough)).toContainText('2 of 3 servings');
		await expect(block(page, dough)).toContainText('333 g');
		await expect(block(page, dough).getByRole('button', { name: 'Check off Flour' })).toBeVisible();
		await expect(block(page, dough).getByRole('button', { name: 'Check off Yeast' })).toHaveCount(
			0
		);
	});

	test('says that only amounts change', async ({ page }) => {
		const { token, dough, tart, listId } = await kitchen(page);
		await put(page, listId, tart);
		const dialog = await openAdd(page, await createFlatbread(page, token, dough));
		await expect(dialog.getByText('Ingredients · 2 of 2')).toBeVisible();
		// Unticked, the dough says what the list has of it and offers nothing more.
		await box(dialog, dough.title).click();
		await expect(dialog.getByText('On the list: 1 serving')).toBeVisible();
		await box(dialog, dough.title).click();
		await expect(dialog.getByText(GROWS)).toBeVisible();
		await dialog.getByRole('button', { name: 'Update amounts' }).click();
		await expect(page.getByText(`${dough.title} now 2 servings`, { exact: true })).toBeVisible();
		await openList(page, listId);
		await expect(block(page, dough)).toContainText('2 of 3 servings');
	});

	test('names servings of a deleted recipe there and on the list', async ({ page }) => {
		const { dough, tart, listId } = await kitchen(page);
		await page.request.delete(`/api/v1/recipes/${dough.id}`);
		const dialog = await openAdd(page, tart);
		await expect(dialog.getByText(`1 serving ${dough.title}`)).toBeVisible();
		await dialog.getByRole('button', { name: 'Add', exact: true }).click();
		await expect(page.getByRole('button', { name: 'Open list', exact: true })).toBeVisible();
		await openList(page, listId);
		await expect(block(page, tart).getByText('1 serving', { exact: true }).last()).toBeVisible();
		await expect(block(page, tart).getByRole('listitem').first()).toContainText('1 serving');
	});
});

test.describe('the plan’s dialog', () => {
	test('adds up the dough two recipes share', async ({ page }) => {
		const { token, dough, tart } = await kitchen(page);
		const pizza = await createPizza(page, token, dough);
		const dialog = await planned(page, [tart, pizza]);
		await expect(dialog.getByText('Along with · 2 of 2')).toBeVisible();
		await expect(dialog.getByText('2 of 3 servings')).toBeVisible();
		await expect(dialog.getByText('333 g Flour')).toBeVisible();
		// The meal counts the rows it unfolds, the dough among them.
		await expect(
			dialog.getByRole('button', { name: `Ingredients of ${tart.title}` })
		).toContainText('2 of 2');

		// A recipe that does not need it any more lowers it; none left, it goes.
		await dialog.getByRole('button', { name: `Ingredients of ${tart.title}` }).click();
		const entries = dialog.getByRole('checkbox', { name: dough.title, exact: true });
		await entries.first().click();
		await expect(dialog.getByText('1 of 3 servings')).toBeVisible();
		await entries.last().click();
		await expect(box(dialog, 'Flour')).not.toBeChecked();
		// Back on, for both.
		await entries.last().click();
		await expect(entries.first()).toBeChecked();
		await expect(dialog.getByText('2 of 3 servings')).toBeVisible();

		await dialog.getByRole('button', { name: `Ingredients below: ${dough.title}` }).click();
		await expect(dialog.locator('[data-group-fold]')).toBeFocused();
		await dialog.getByRole('button', { name: 'Add 2 recipes' }).click();
		await page.getByRole('button', { name: 'Open list', exact: true }).click();
		await page.getByRole('radio', { name: 'Recipe' }).click();
		await expect(headings(page)).toHaveText([tart.title, dough.title, pizza.title]);
		await expect(block(page, dough)).toContainText('2 of 3 servings');
	});

	test('says when the list has enough dough', async ({ page }) => {
		const { token, dough, tart, listId } = await kitchen(page);
		const pizza = await createPizza(page, token, dough);
		await put(page, listId, tart, { linked: [{ recipeId: dough.id, whole: true }] });
		const dialog = await planned(page, [pizza, pizza]);
		await dialog.getByRole('button', { name: 'Pick a list' }).click();
		await expect(dialog.getByText(/Enough already\s·\s3 of 3 needed/)).toBeVisible();
		await expect(box(dialog, 'Flour')).toHaveCount(0);
		await dialog.getByRole('button', { name: 'Add 2 recipes' }).click();
		await expect(page.getByRole('button', { name: 'Open list', exact: true })).toBeVisible();
		await openList(page, listId);
		await expect(block(page, dough)).toContainText('3 servings');
		await expect(block(page, dough)).toContainText('500 g');
	});

	test('adds the dough past what the list has of it', async ({ page }) => {
		const { token, dough, tart, listId } = await kitchen(page);
		const pizza = await createPizza(page, token, dough);
		await put(page, listId, tart, {
			servings: 3,
			linked: [{ recipeId: dough.id, whole: true }]
		});
		const dialog = await planned(page, [pizza]);
		await dialog.getByRole('button', { name: 'Pick a list' }).click();
		await expect(dialog.getByText('Then 6 servings, 4 needed')).toBeVisible();
		await expect(dialog.getByText('500 g Flour')).toBeVisible();
		await dialog.getByRole('button', { name: 'Add 1 recipe' }).click();
		await expect(page.getByText(`${dough.title} now 6 servings`)).toBeVisible();
		await openList(page, listId);
		await expect(block(page, dough)).toContainText('6 servings · 4 of them needed');
		await expect(block(page, dough)).toContainText('1 kg');
	});

	/** The box of the dough in the recipes' own section or, last, of its group. */
	const doughs = (dialog: Locator, dough: Recipe) => box(dialog, dough.title);

	test('buys the whole dough', async ({ page }) => {
		const { dough, tart } = await kitchen(page);
		const dialog = await planned(page, [tart]);
		await dialog.getByRole('switch', { name: 'Buy the whole recipe' }).click();
		await expect(dialog.getByText('3 servings · 1 of them needed')).toBeVisible();
		await dialog.getByRole('button', { name: 'Add 1 recipe' }).click();
		await page.getByRole('button', { name: 'Open list', exact: true }).click();
		await page.getByRole('radio', { name: 'Recipe' }).click();
		await expect(block(page, dough)).toContainText('3 servings · 1 of them needed');
		await expect(block(page, dough)).toContainText('500 g');
	});

	test('leaves the dough off once it was taken off', async ({ page }) => {
		const { token, dough, tart } = await kitchen(page);
		const pizza = await createPizza(page, token, dough);
		const dialog = await planned(page, [tart, pizza]);
		await doughs(dialog, dough).last().click();
		await expect(doughs(dialog, dough).last()).not.toBeChecked();
		// Ticking a recipe again does not bring it back, nor does a new preview.
		await box(dialog, pizza.title).click();
		await box(dialog, pizza.title).click();
		await expect(box(dialog, pizza.title)).toBeChecked();
		await expect(doughs(dialog, dough).last()).not.toBeChecked();
		await dialog.getByRole('button', { name: `Ingredients of ${tart.title}` }).click();
		await dialog.getByRole('button', { name: 'We always have Mushrooms' }).click();
		await expect(box(dialog, 'Mushrooms')).not.toBeChecked();
		await expect(doughs(dialog, dough).last()).not.toBeChecked();
		// The reader does.
		await doughs(dialog, dough).last().click();
		await expect(dialog.getByText('1 of 3 servings')).toBeVisible();
	});

	test('leaves a dough of nothing but staples at home', async ({ page }) => {
		const { dough, tart } = await kitchen(page);
		const dialog = await planned(page, [tart]);
		await dialog.getByRole('button', { name: 'We always have Yeast' }).click();
		await expect(box(dialog, 'Yeast')).not.toBeChecked();
		await dialog.getByRole('button', { name: 'We always have Flour' }).click();
		await expect(doughs(dialog, dough).last()).not.toBeChecked();
		// The tart's own line went with it.
		await dialog.getByRole('button', { name: `Ingredients of ${tart.title}` }).click();
		await expect(doughs(dialog, dough).first()).not.toBeChecked();
		await box(dialog, tart.title).click();
		await box(dialog, tart.title).click();
		await expect(box(dialog, 'Mushrooms')).toBeChecked();
		await expect(doughs(dialog, dough).last()).not.toBeChecked();
	});

	test('has one row for a dough that two lines link', async ({ page }) => {
		const { token, dough } = await kitchen(page);
		const link = { linkedRecipeId: dough.id, linkedAs: 'servings' as const };
		const calzone = await create(page, {
			title: `Calzone ${token}`,
			ingredientGroups: [{ name: null, ingredients: [line('Base', 1, link), line('Lid', 1, link)] }]
		});
		const dialog = await planned(page, [calzone]);
		await dialog.getByRole('button', { name: `Ingredients of ${calzone.title}` }).click();
		// Its row in the recipe, and its group.
		await expect(doughs(dialog, dough)).toHaveCount(2);
		await expect(dialog.getByText(/^2\sservings\s/)).toBeVisible();
		await expect(dialog.getByText('2 of 3 servings')).toBeVisible();
	});

	test('takes along from the tray only what its recipes need', async ({ page }) => {
		const { token, dough, tart } = await kitchen(page);
		const soup = await create(page, {
			title: `Soup ${token}`,
			ingredientGroups: [{ name: null, ingredients: [line('Leeks', 2)] }]
		});
		await page.clock.setFixedTime(new Date('2026-11-25T10:00:00'));
		const planId = await personalPlanId(page);
		for (const data of [{ day: '2026-11-17', recipeId: tart.id }, { recipeId: soup.id }]) {
			const made = await page.request.post(`/api/v1/meal-plans/${planId}/entries`, { data });
			expect(made.ok(), await made.text()).toBe(true);
		}
		await page.goto(`/plans/${planId}?from=2026-11-16`);
		const dialog = await openDialog(
			page,
			page.getByRole('main').getByRole('button', { name: /^Put on the list/ }),
			'Put on the list'
		);
		await expect(dialog.getByText(soup.title)).toBeVisible();
		await expect(dialog.getByText(tart.title)).toHaveCount(0);
		await expect(dialog.getByText(dough.title)).toHaveCount(0);
		await expect(dialog.getByText(/^Along with/)).toHaveCount(0);
	});

	test('puts one meal on a list, its dough whole and without yeast', async ({ page }) => {
		const { dough, tart } = await kitchen(page);
		const pages = await planned(page, [tart]);
		await pages.getByRole('button', { name: 'Cancel' }).click();
		await page.getByRole('button', { name: `Actions for ${tart.title}` }).click();
		await page.getByRole('menuitem', { name: 'Put on a list…' }).click();
		const dialog = page.getByRole('dialog', { name: 'Put on a list' });
		await expect(dialog.getByText('1 of 3 servings')).toBeVisible();
		await dialog.getByRole('switch', { name: 'Buy the whole recipe' }).click();
		await box(dialog, 'Yeast').click();
		await dialog.getByRole('button', { name: 'Put on the list' }).click();
		await page.getByRole('button', { name: 'Open list', exact: true }).click();
		await page.getByRole('radio', { name: 'Recipe' }).click();
		await expect(headings(page)).toHaveText([tart.title, dough.title]);
		await expect(block(page, dough)).toContainText('3 servings · 1 of them needed');
		await expect(block(page, dough)).toContainText('500 g');
		await expect(page.getByText('Yeast', { exact: true })).toHaveCount(0);
	});

	test('marks an ingredient of the dough as always at home, there and on the list', async ({
		page
	}) => {
		const { dough, tart } = await kitchen(page);
		const dialog = await planned(page, [tart]);
		await dialog.getByRole('button', { name: 'We always have Yeast' }).click();
		await expect(box(dialog, 'Yeast')).not.toBeChecked();
		await expect(box(dialog, dough.title).last()).toBeChecked({ indeterminate: true });
		await dialog.getByRole('button', { name: 'Add 1 recipe' }).click();
		await page.getByRole('button', { name: 'Open list', exact: true }).click();
		await page.getByRole('radio', { name: 'Recipe' }).click();

		const flour = page.getByRole('main').getByRole('button', { name: 'Flour', exact: true });
		const sheet = await openDialog(page, flour, 'Flour');
		const always = sheet.getByRole('switch', { name: 'We always have Flour in My plan' });
		await always.click();
		await expect(always).toBeChecked();
	});
});

test.describe('the list', () => {
	test('leads from a recipe to its dough, which has no servings but a whole switch', async ({
		page
	}) => {
		const { dough, tart, listId } = await kitchen(page);
		await put(page, listId, tart);
		await openList(page, listId);
		await pointer(page, tart, dough).click();
		await expect(block(page, dough).getByRole('heading')).toBeFocused();
		await expect(block(page, dough).getByRole('heading')).toBeInViewport();

		const menu = await openMenu(page, dough);
		await expect(menu.getByRole('menuitem', { name: 'Change servings' })).toHaveCount(0);
		const whole = menu.getByRole('menuitemcheckbox', { name: 'Buy the whole recipe' });
		await expect(whole).not.toBeChecked();
		await whole.click();
		await expect(block(page, dough)).toContainText('3 servings · 1 of them needed');
		await expect(block(page, dough)).toContainText('500 g');
		await openMenu(page, dough);
		await expect(whole).toBeChecked();
		await whole.click();
		await expect(block(page, dough)).toContainText('1 of 3 servings');
	});

	const openRow = (page: Page, name: string) =>
		page.getByRole('main').getByRole('button', { name: `Check off ${name}`, pressed: false });
	/** Changes the servings of a recipe on the list by one. */
	async function step(page: Page, recipe: Recipe, button: 'More servings' | 'Fewer servings') {
		await (await openMenu(page, recipe)).getByRole('menuitem', { name: 'Change servings' }).click();
		const dialog = page.getByRole('dialog', { name: 'Change servings' });
		await dialog.getByRole('button', { name: button }).click();
		await dialog.getByRole('button', { name: 'Save', exact: true }).click();
		await expect(dialog).toBeHidden();
	}

	test('opens ticked flour again when the tart asks for more', async ({ page }) => {
		const { dough, tart, listId } = await kitchen(page);
		await put(page, listId, tart);
		await ticked(page, listId, ['Flour', 'Yeast', 'Mushrooms']);
		await openList(page, listId);
		await expect(block(page, dough)).toBeVisible();
		await expect(openRow(page, 'Flour')).toHaveCount(0);

		await step(page, tart, 'More servings');
		await expect(block(page, dough)).toContainText('333 g');
		await expect(openRow(page, 'Flour')).toBeVisible();
		await expect(openRow(page, 'Mushrooms')).toBeVisible();
		// One yeast before and after.
		await expect(openRow(page, 'Yeast')).toHaveCount(0);
	});

	const switchWhole = async (page: Page, dough: Recipe) =>
		(await openMenu(page, dough))
			.getByRole('menuitemcheckbox', { name: 'Buy the whole recipe' })
			.click();

	test('opens ticked flour again for the whole recipe', async ({ page }) => {
		const { dough, tart, listId } = await kitchen(page);
		await put(page, listId, tart, { servings: 2 });
		await ticked(page, listId, ['Flour', 'Yeast', 'Mushrooms']);
		await openList(page, listId);
		await switchWhole(page, dough);
		await expect(block(page, dough)).toContainText('3 servings · 2 of them needed');
		await expect(openRow(page, 'Flour')).toBeVisible();
	});

	test('leaves flour ticked when the whole recipe is no longer bought', async ({ page }) => {
		const { dough, tart, listId } = await kitchen(page);
		await put(page, listId, tart, {
			servings: 2,
			linked: [{ recipeId: dough.id, whole: true }]
		});
		await ticked(page, listId, ['Flour', 'Yeast', 'Mushrooms']);
		await openList(page, listId);
		await switchWhole(page, dough);
		await expect(block(page, dough)).toContainText('2 of 3 servings');
		await expect(openRow(page, 'Flour')).toHaveCount(0);
	});

	test('leaves flour ticked when the tart asks for less', async ({ page }) => {
		const { dough, tart, listId } = await kitchen(page);
		await put(page, listId, tart, { servings: 2 });
		await ticked(page, listId, ['Flour', 'Yeast', 'Mushrooms']);
		await openList(page, listId);
		await step(page, tart, 'Fewer servings');
		await expect(block(page, dough)).toContainText('1 of 3 servings');
		await expect(openRow(page, 'Flour')).toHaveCount(0);
	});

	test('keeps the switch while whole recipes are all needed', async ({ page }) => {
		const { dough, tart, listId } = await kitchen(page);
		await put(page, listId, tart, {
			servings: 3,
			linked: [{ recipeId: dough.id, whole: true }]
		});
		await openList(page, listId);
		const menu = await openMenu(page, dough);
		await expect(
			menu.getByRole('menuitemcheckbox', { name: 'Buy the whole recipe' })
		).toBeChecked();
	});

	test('shows shoppers only what they can tick', async ({ page }) => {
		const { dough, tart, listId } = await kitchen(page);
		await put(page, listId, tart);
		await page.goto(`/lists/${listId}/shop`);
		await page.getByRole('radio', { name: 'Recipe' }).click();
		await expect(headings(page)).toHaveText([tart.title, dough.title]);
		await expect(page.getByText(`1 serving ${dough.title}`)).toHaveCount(0);
	});

	// A phone has no side panel.
	test(
		'names beside the list only recipes somebody added',
		{ tag: '@desktop-only' },
		async ({ page }) => {
			const { dough, tart, listId } = await kitchen(page);
			await put(page, listId, tart);
			await openList(page, listId);
			const side = page
				.locator('section, aside, div')
				.filter({
					has: page.getByRole('heading', { name: 'Recipes on the list', exact: true })
				})
				.last();
			await expect(side).toContainText(tart.title);
			// Its mushrooms and the dough's flour and yeast, as the add dialog counts them.
			await expect(side).toContainText('3 ingredients');
			await expect(side).not.toContainText(dough.title);
		}
	);

	test('buys two whole doughs for four servings', async ({ page }) => {
		const { dough, tart, listId } = await kitchen(page);
		await put(page, listId, tart, {
			servings: 4,
			linked: [{ recipeId: dough.id, whole: true }]
		});
		await openList(page, listId);
		await expect(block(page, dough)).toContainText('6 servings · 4 of them needed');
	});

	test('takes the dough along with its last recipe, and undo brings both back', async ({
		page
	}) => {
		const { token, dough, tart, listId } = await kitchen(page);
		const pizza = await createPizza(page, token, dough);
		await put(page, listId, tart);
		await put(page, listId, pizza);
		await openList(page, listId);
		await expect(block(page, dough)).toContainText('2 of 3 servings');

		await removeEntry(page, pizza);
		await expect(
			page.getByText(`${pizza.title} removed from the list, ${dough.title} adjusted`)
		).toBeVisible();
		await expect(block(page, dough)).toContainText('1 of 3 servings');
		await removeEntry(page, tart);
		await expect(headings(page)).toHaveCount(0);
		await page
			.getByRole('listitem')
			.filter({ hasText: `${tart.title} and ${dough.title} removed from the list` })
			.getByRole('button', { name: 'Undo' })
			.click();
		await expect(headings(page)).toHaveText([tart.title, dough.title]);
	});

	test('says so where a recipe’s dough was taken off by hand', async ({ page }) => {
		const { dough, tart, listId } = await kitchen(page);
		await put(page, listId, tart);
		await openList(page, listId);
		await removeEntry(page, dough);
		await expect(headings(page)).toHaveText([tart.title]);
		await expect(block(page, tart)).toContainText(`${dough.title} · not on the list`);
		await expect(pointer(page, tart, dough)).toHaveCount(0);
	});

	test('takes the dough back from the tart’s menu, and undo off again', async ({ page }) => {
		const { dough, tart, listId } = await kitchen(page);
		await put(page, listId, tart, { servings: 2 });
		await openList(page, listId);
		const back = `Put ${dough.title} back on the list`;
		await expect((await openMenu(page, tart)).getByRole('menuitem', { name: back })).toHaveCount(0);
		await page.keyboard.press('Escape');
		await removeEntry(page, dough);
		await expect(headings(page)).toHaveText([tart.title]);
		// The line itself adds nothing: the list is for ticking off.
		await expect(
			block(page, tart).getByRole('listitem').filter({ hasText: dough.title }).getByRole('button')
		).toHaveCount(0);

		await (await openMenu(page, tart)).getByRole('menuitem', { name: back }).click();
		await expect(headings(page)).toHaveText([tart.title, dough.title]);
		await expect(block(page, dough)).toContainText('2 of 3 servings');
		await expect(
			block(page, tart).getByRole('button', { name: `2 servings ${dough.title}`, exact: true })
		).toBeVisible();
		await page
			.getByRole('listitem')
			.filter({ hasText: `${dough.title} now 2 servings` })
			.getByRole('button', { name: 'Undo' })
			.click();
		await expect(headings(page)).toHaveText([tart.title]);
		await expect(block(page, tart)).toContainText(`${dough.title} · not on the list`);
	});

	test(
		'a toast at the top leaves the buttons of the list’s head free',
		{ tag: '@mobile-only' },
		async ({ page }) => {
			const { dough, tart, listId } = await kitchen(page);
			await put(page, listId, tart, { servings: 2 });
			await page.setViewportSize({ width: 320, height: 640 });
			await openList(page, listId);
			await removeEntry(page, dough);
			const toast = page.locator('[data-sonner-toast]');
			await expect(toast).toBeVisible();
			await page.evaluate(() => scrollTo(0, 0));
			const back = (await page.getByRole('link', { name: 'Back', exact: true }).boundingBox())!;
			await expect
				.poll(async () => (await toast.boundingBox())!.y)
				.toBeGreaterThanOrEqual(back.y + back.height);
		}
	);

	test('gives a dough added from its own page to the tart that misses it', async ({ page }) => {
		const { dough, tart, listId } = await kitchen(page);
		await put(page, listId, tart, noDough(tart));
		const dialog = await openAdd(page, dough);
		await expect(dialog.getByText(`${tart.title} needs 1 serving of it`)).toBeVisible();
		await expect(dialog.getByText('167 g Flour')).toBeVisible();
		await dialog.getByRole('button', { name: 'Add', exact: true }).click();
		const said = page
			.getByRole('listitem')
			.filter({ hasText: `2 ingredients added · ${dough.title} now 1 serving` });
		await expect(said).toBeVisible();
		await openList(page, listId);
		await expect(pointer(page, tart, dough)).toBeVisible();
		await expect(block(page, tart)).not.toContainText('not on the list');
		// The page's three servings are not asked for, only the one that is missing.
		await expect(headings(page)).toHaveText([tart.title, dough.title]);
	});

	test('keeps the servings with the list they were set for until the next is known', async ({
		page
	}) => {
		const { token, dough, listId } = await kitchen(page);
		const pizza = await createPizza(page, token, dough);
		const { ingredientGroups } = pizza;
		await put(page, listId, pizza, {
			servings: 1,
			linked: [{ recipeId: dough.id, whole: true }],
			ingredients: ingredientGroups[0].ingredients.map((_, index) => ({ group: 0, index }))
		});
		await newList(page, `Empty ${token}`);
		await page.addInitScript((id) => localStorage.setItem('rezepte:last-list', id), listId);
		const dialog = await openAdd(page, pizza);
		const servings = dialog.getByRole('group', { name: 'Servings' });
		await expect(dialog.getByText(ENOUGH)).toBeVisible();
		await servings.getByRole('button', { name: 'More servings' }).click();
		const cheese = dialog.getByText('200 g');
		await expect(cheese).toBeVisible();
		const answer = await holdBack(page, '**/linked-recipes');
		await dialog
			.getByRole('button')
			.filter({ hasText: `List ${token}` })
			.click();
		await page.getByRole('option', { name: `Empty ${token}` }).click();
		await expect(dialog.getByRole('button', { name: 'Add', exact: true })).toBeDisabled();
		await expect(cheese).toBeVisible();
		await expect(servings.getByText('2', { exact: true })).toBeVisible();
		await answer();
		await expect(servings).toContainText('1 serving');
		await expect(cheese).toHaveCount(0);
	});

	test('waits for what the list misses, and starts over for another list', async ({ page }) => {
		const { dough, tart, listId } = await kitchen(page);
		await put(page, listId, tart, noDough(tart));
		const answer = await holdBack(page, '**/linked-recipes');
		const dialog = await openAdd(page, dough);
		const servings = dialog.getByRole('group', { name: 'Servings' });
		const add = dialog.getByRole('button', { name: 'Add', exact: true });
		await expect(dialog.getByRole('button', { name: 'New list' })).toBeVisible();
		await expect(servings.getByText(/^3$/)).toBeHidden();
		await expect(add).toBeDisabled();
		await answer();
		await expect(servings).toContainText('1 serving');
		await expect(add).toBeEnabled();
		await servings.getByRole('button', { name: 'More servings' }).click();
		await expect(servings).toContainText('2 servings');
		await dialog.getByRole('button', { name: 'New list' }).click();
		await expect(servings).toContainText('3 servings');
		// Each list keeps the number set for it.
		await servings.getByRole('button', { name: 'More servings' }).click();
		await expect(servings).toContainText('4 servings');
		await dialog.getByRole('button', { name: 'Pick a list' }).click();
		await expect(servings).toContainText('2 servings');
		await dialog.getByRole('button', { name: 'New list' }).click();
		await expect(servings).toContainText('4 servings');
	});

	test('adds as ever without an answer about what the list misses', async ({ page }) => {
		const { dough, tart, listId } = await kitchen(page);
		await put(page, listId, tart, noDough(tart));
		await page.route('**/linked-recipes', (route) => route.abort());
		const again = await openAdd(page, dough);
		await expect(again.getByRole('button', { name: 'Add', exact: true })).toBeEnabled();
		await expect(again.getByRole('group', { name: 'Servings' })).toContainText('3 servings');
	});

	test('names what is asked for beyond that, and undo takes both back', async ({ page }) => {
		const { dough, tart, listId } = await kitchen(page);
		await put(page, listId, tart, noDough(tart));
		const dialog = await openAdd(page, dough);
		const servings = dialog.getByRole('group', { name: 'Servings' });
		await expect(servings).toContainText('1 serving');
		const fewer = servings.getByRole('button', { name: 'Fewer servings' });
		await expect(fewer).toHaveAttribute('aria-disabled', 'true');
		for (let i = 0; i < 2; i++)
			await servings.getByRole('button', { name: 'More servings' }).click();
		await expect(servings).toContainText('3 servings');
		await dialog.getByRole('button', { name: 'Add', exact: true }).click();
		const said = page
			.getByRole('listitem')
			.filter({ hasText: `2 ingredients added · ${dough.title} now 1 serving · 2 extra` });
		await expect(said).toBeVisible();
		// The block goes with its need, the extra as an entry of its own.
		const gone = [/\/links\/[^/]+$/, /\/recipes\/[^/]+$/].map((url) =>
			page.waitForResponse((r) => r.request().method() === 'DELETE' && url.test(r.url()))
		);
		const sent = apiRequests(page);
		await said.getByRole('button', { name: 'Undo' }).click();
		await Promise.all(gone);
		// The undo reads the list once, for what others changed since; each of its writes answers it.
		await frames(page);
		expect(sent.filter((request) => request.startsWith('GET'))).toEqual([LIST]);
		await openList(page, listId);
		await expect(headings(page)).toHaveText([tart.title]);
	});

	test('asks for a list once at each opening', async ({ page }) => {
		const { tart, listId } = await kitchen(page);
		await put(page, listId, tart);
		const sent = apiRequests(page);
		const reads = () => sent.filter((request) => request.startsWith(LIST)).sort();
		const add = (dialog: Locator) => dialog.getByRole('button', { name: 'Add', exact: true });
		const first = await openAdd(page, tart);
		await expect(add(first)).toBeEnabled();
		expect(reads()).toEqual([LIST, BLOCKS]);
		await page.keyboard.press('Escape');
		await expect(first).toBeHidden();

		// The second opening starts over before it asks: not once for the list of the first.
		sent.length = 0;
		const dialog = await openDialog(
			page,
			page.getByRole('button', { name: 'Add to shopping list', exact: true }),
			'Add to shopping list'
		);
		await expect(add(dialog)).toBeEnabled();
		expect(reads()).toEqual([LIST, BLOCKS]);
	});

	test('never asks for a list it just made', async ({ page }) => {
		const { token, tart, listId } = await kitchen(page);
		await put(page, listId, tart);
		// The recipe page's own request is no part of the adding.
		const link = page.waitForRequest(/\/share-link$/);
		const dialog = await openAdd(page, tart);
		const add = dialog.getByRole('button', { name: 'Add', exact: true });
		await expect(add).toBeEnabled();
		await link;
		// A new list is made and filled: its answers are all the dialog needs of it.
		const sent = apiRequests(page);
		await dialog.getByRole('button', { name: 'New list' }).click();
		await dialog.getByLabel('Name').fill(`Market ${token}`);
		await dialog.getByRole('button', { name: 'More servings' }).click();
		const adding = page.waitForRequest(/\/shopping-lists\/[^/]+\/recipes$/);
		await add.click();
		await expect(page.getByText('3 ingredients added', { exact: true })).toBeVisible();
		await frames(page);
		expect(sent).toEqual(['POST /shopping-lists', 'POST /shopping-lists/:id/recipes']);
		// The servings set for the new list go with it.
		expect((await adding).postDataJSON()).toMatchObject({ servings: tart.servings + 1 });
	});

	test('starts at the servings its caption names, one more is one extra', async ({ page }) => {
		const { token, listId } = await kitchen(page);
		const of = (servings: number) => ({
			title: `Pizza dough ${token}`,
			servings,
			ingredientGroups: [{ name: null, ingredients: [line('Flour', 500, { unit: 'g' })] }]
		});
		const dough = await create(page, of(6));
		const cake = await create(page, {
			title: `Plum cake ${token}`,
			ingredientGroups: [
				{
					name: null,
					ingredients: [
						line('Dough', 2.6, { linkedRecipeId: dough.id, linkedAs: 'servings' }),
						line('Plums', 1000, { unit: 'g' })
					]
				}
			]
		});
		await put(page, listId, cake);
		const { id } = (await listOf(page, listId)).entries.find((e) => e.recipeId === dough.id)!;
		const gone = await page.request.delete(`${listsApi}/${listId}/recipes/${id}`);
		expect(gone.ok(), await gone.text()).toBe(true);
		// Its amounts are for seven servings now, so the cake needs 3.0333 of them.
		const edited = await page.request.put(`/api/v1/recipes/${dough.id}`, {
			data: { ...emptyRest, steps: [], ...of(7) }
		});
		expect(edited.ok(), await edited.text()).toBe(true);
		const dialog = await openAdd(page, dough);
		await expect(dialog.getByText(`${cake.title} needs 3 servings of it`)).toBeVisible();
		const servings = dialog.getByRole('group', { name: 'Servings' });
		await expect(servings).toContainText('3 servings');
		await servings.getByRole('button', { name: 'More servings' }).click();
		await expect(servings).toContainText('4 servings');
		await dialog.getByRole('button', { name: 'Add', exact: true }).click();
		await expect(page.getByText('1 extra', { exact: true })).toBeVisible();
		await openList(page, listId);
		await expect(headings(page).filter({ hasText: dough.title })).toHaveCount(2);
	});

	test('covers all a recipe misses, again after an undo', async ({ page }) => {
		const { dough, tart, listId } = await kitchen(page);
		await put(page, listId, tart, { servings: 8, ...noDough(tart) });
		const missing = page.getByText(`${tart.title} needs 8 servings of it`);
		const dialog = await openAdd(page, dough);
		// The page shows three, eight are needed.
		await expect(missing).toBeVisible();
		await expect(dialog.getByRole('group', { name: 'Servings' })).toContainText('8 servings');
		await expect(dialog.getByText('1.33 kg Flour')).toBeVisible();
		await dialog.getByRole('button', { name: 'Add', exact: true }).click();
		const said = page
			.getByRole('listitem')
			.filter({ hasText: `2 ingredients added · ${dough.title} now 8 servings` });
		const taken = page.waitForResponse(
			(r) => r.request().method() === 'DELETE' && r.url().includes('/links/')
		);
		await said.getByRole('button', { name: 'Undo' }).click();
		await taken;

		const again = await openAdd(page, dough);
		await expect(missing).toBeVisible();
		await again.getByRole('button', { name: 'Add', exact: true }).click();
		await expect(said).toBeVisible();
	});

	test('adds a dough nobody misses as an entry of its own', async ({ page }) => {
		const { dough, tart, listId } = await kitchen(page);
		await put(page, listId, tart, { servings: 8 });
		const more = await openAdd(page, dough);
		await expect(more.getByText(`Already on the list: 8 servings for ${tart.title}`)).toBeVisible();
		await more.getByRole('button', { name: 'Add', exact: true }).click();
		await page.getByRole('button', { name: 'Open list', exact: true }).click();
		await page.getByRole('radio', { name: 'Recipe' }).click();
		await expect(headings(page)).toHaveText([tart.title, dough.title, dough.title]);

		// On the list by itself too, it still says what is there for whom.
		const third = await openAdd(page, dough);
		await expect(
			third.getByText(`Already on the list: 8 servings for ${tart.title} and 3 extra`)
		).toBeVisible();
	});

	for (const from of ['list', 'plan']) {
		test(`more servings in the ${from} say what they open, and undo closes it`, async ({
			page
		}) => {
			const { dough, tart, listId } = await kitchen(page);
			const plan = from === 'plan' && (await putFromPlan(page, listId, tart));
			if (!plan) await put(page, listId, tart);
			await ticked(page, listId, ['Flour']);
			const flour = block(page, dough).getByRole('button', { name: 'Check off Flour' });

			let dialog: Locator;
			if (plan) {
				await page.goto(`/plans/${plan}?from=2026-11-16`);
				await page.getByRole('button', { name: `Actions for ${tart.title}` }).click();
				await page.getByRole('menuitem', { name: 'Servings' }).click();
				dialog = page.getByRole('dialog', { name: 'Servings' });
			} else {
				await openList(page, listId);
				await (
					await openMenu(page, tart)
				)
					.getByRole('menuitem', { name: 'Change servings' })
					.click();
				dialog = page.getByRole('dialog', { name: 'Change servings' });
			}
			await dialog.getByRole('button', { name: 'More servings' }).click();
			await dialog.getByRole('button', { name: 'Save', exact: true }).click();
			const undone = page.waitForResponse((r) => r.url().endsWith('/items/check'));
			await page
				.getByRole('listitem')
				.filter({ hasText: `${dough.title} now 2 servings · 1 open again` })
				.getByRole('button', { name: 'Undo' })
				.click();
			await undone;
			await openList(page, listId);
			await expect(block(page, dough)).toContainText('1 of 3 servings');
			await expect(flour).toHaveCount(0);
		});
	}

	/** One more serving of the tart, set in the plan; returns its toast's Undo. */
	async function moreInPlan(page: Page, plan: string, tart: Recipe, dough: Recipe) {
		await page.goto(`/plans/${plan}?from=2026-11-16`);
		await page.getByRole('button', { name: `Actions for ${tart.title}` }).click();
		await page.getByRole('menuitem', { name: 'Servings' }).click();
		const servings = page.getByRole('dialog', { name: 'Servings' });
		await servings.getByRole('button', { name: 'More servings' }).click();
		await servings.getByRole('button', { name: 'Save', exact: true }).click();
		const undo = page
			.getByRole('listitem')
			.filter({ hasText: `${dough.title} now 2 servings` })
			.getByRole('button', { name: 'Undo' });
		await expect(undo).toBeVisible();
		return undo;
	}
	const bought = async (page: Page, listId: string) =>
		(await listOf(page, listId)).entries.find((e) => e.linked)?.linked?.bought;

	// The computer shows many weeks at once; only the phone turns to another.
	test(
		'the plan takes servings back from another week',
		{ tag: '@mobile-only' },
		async ({ page }) => {
			const { dough, tart, listId } = await kitchen(page);
			const undo = await moreInPlan(page, await putFromPlan(page, listId, tart), tart, dough);
			await page.getByRole('button', { name: 'Next week', exact: true }).click();
			await expect(page).toHaveURL(/from=2026-11-23/);
			await undo.click();
			await expect.poll(() => bought(page, listId)).toBe(1);
		}
	);

	test(
		'the plan says when it cannot take servings back',
		{ tag: '@mobile-only' },
		async ({ page }) => {
			const { dough, tart, listId } = await kitchen(page);
			const plan = await putFromPlan(page, listId, tart);
			const undo = await moreInPlan(page, plan, tart, dough);
			// Another device changed them since.
			const { entries } = await listOf(page, listId);
			const { planEntryId } = entries.find((e) => e.recipeId === tart.id)!;
			const changed = await page.request.patch(
				`/api/v1/meal-plans/${plan}/entries/${planEntryId}`,
				{ data: { servings: 3 } }
			);
			expect(changed.ok(), await changed.text()).toBe(true);
			await undo.click();
			await expect(
				page.getByText('Changed meanwhile, nothing undone', { exact: true })
			).toBeVisible();
			expect(await bought(page, listId)).toBe(3);
		}
	);

	test('fewer servings and switching off the whole recipe say so too', async ({ page }) => {
		const { dough, tart, listId } = await kitchen(page);
		await put(page, listId, tart, { servings: 2 });
		await openList(page, listId);
		const undo = (now: string) =>
			page
				.getByRole('listitem')
				.filter({ has: page.getByText(`${dough.title} now ${now}`, { exact: true }) })
				.getByRole('button', { name: 'Undo' });
		await (await openMenu(page, tart)).getByRole('menuitem', { name: 'Change servings' }).click();
		const dialog = page.getByRole('dialog', { name: 'Change servings' });
		await dialog.getByRole('button', { name: 'Fewer servings' }).click();
		await dialog.getByRole('button', { name: 'Save', exact: true }).click();
		await expect(block(page, dough)).toContainText('1 of 3 servings');
		await undo('1 serving').click();
		await expect(block(page, dough)).toContainText('2 of 3 servings');

		const whole = async () =>
			(await openMenu(page, dough)).getByRole('menuitemcheckbox', { name: 'Buy the whole recipe' });
		await (await whole()).click();
		await expect(block(page, dough)).toContainText('2 of them needed');
		await (await whole()).click();
		await undo('2 servings').click();
		await expect(block(page, dough)).toContainText('2 of them needed');
	});

	test('says what the switch opens again, and undo ticks it', async ({ page }) => {
		const { dough, tart, listId } = await kitchen(page);
		await put(page, listId, tart);
		await openList(page, listId);
		const flour = block(page, dough).getByRole('button', { name: 'Check off Flour' });
		await tick(flour);
		await expect(flour).toHaveCount(0);
		await (
			await openMenu(page, dough)
		)
			.getByRole('menuitemcheckbox', { name: 'Buy the whole recipe' })
			.click();
		await expect(flour).toBeVisible();
		await page
			.getByRole('listitem')
			.filter({ hasText: `${dough.title} now 3 servings · 1 open again` })
			.getByRole('button', { name: 'Undo' })
			.click();
		await expect(block(page, dough)).toContainText('1 of 3 servings');
		await expect(flour).toHaveCount(0);
	});

	test('an undo reads the list once and takes the rest from its own writes', async ({ page }) => {
		const { dough, tart, listId } = await kitchen(page);
		await put(page, listId, tart);
		// Without the stream: an event in the middle of the undo would read the list as well.
		await page.route(`**${listsApi}/*/events`, (route) => route.abort());
		const sent = apiRequests(page);
		await openList(page, listId);
		// What the shell reads as it starts is no part of the undo.
		await expect
			.poll(() => sent)
			.toEqual(
				expect.arrayContaining([
					'GET /settings',
					'GET /recipe-drafts/scans',
					'GET /shopping-lists',
					'GET /meal-plans'
				])
			);
		const flour = block(page, dough).getByRole('button', { name: 'Check off Flour' });
		await tick(flour);
		await expect(flour).toHaveCount(0);
		await (
			await openMenu(page, dough)
		)
			.getByRole('menuitemcheckbox', { name: 'Buy the whole recipe' })
			.click();
		await expect(flour).toBeVisible();
		sent.length = 0;
		await page
			.getByRole('listitem')
			.filter({ hasText: `${dough.title} now 3 servings · 1 open again` })
			.getByRole('button', { name: 'Undo' })
			.click();
		await expect(block(page, dough)).toContainText('1 of 3 servings');
		await expect(flour).toHaveCount(0);
		await frames(page);
		expect(sent).toEqual([
			LIST,
			'PATCH /shopping-lists/:id/recipes/:id',
			'POST /shopping-lists/:id/items/check'
		]);
	});

	test('keeps the head of a recipe with nothing but its dough to buy', async ({ page }) => {
		const { dough, tart, listId } = await kitchen(page);
		await put(page, listId, tart, { ingredients: [{ group: 0, index: 0 }] });
		await openList(page, listId);
		await expect(headings(page)).toHaveText([tart.title, dough.title]);
		await expect(pointer(page, tart, dough)).toBeVisible();
		await removeEntry(page, dough);
		await expect(headings(page)).toHaveCount(0);
	});

	test('names on the overview only what somebody put on the list', async ({ page }) => {
		const { dough, tart, listId } = await kitchen(page);
		await put(page, listId, tart);
		await page.goto('/lists');
		const card = page.getByRole('main').getByRole('link').filter({ hasText: tart.title });
		// The mushrooms, and the dough's flour and yeast.
		await card.waitFor();
		await expect(card).toContainText('3 open');
		await expect(card).not.toContainText(dough.title);
	});

	test('sets every head alike: picture and actions on the title’s first line', async ({ page }) => {
		const { token, dough, listId } = await kitchen(page);
		const long = await create(page, {
			title: `A tart with a name so long that it takes more than one line on any phone ${token}`,
			ingredientGroups: [
				{
					name: null,
					ingredients: [
						line('Dough', 1, { linkedRecipeId: dough.id, linkedAs: 'servings' }),
						line('Leeks', 2)
					]
				}
			]
		});
		await put(page, listId, long);
		await openList(page, listId);
		for (const recipe of [long, dough]) {
			const head = block(page, recipe);
			// Read in one go, so nothing moves in between: how far each stands from the heading.
			await expect(head.getByRole('button', { name: `Actions for ${recipe.title}` })).toBeVisible();
			const apart = () =>
				head.evaluate((element, name) => {
					const top = (part: Element) => part.getBoundingClientRect().top;
					const heading = element.querySelector('h2')!;
					const actions = element.querySelector(`button[aria-label="${CSS.escape(name)}"]`)!;
					const picture = element.querySelector('h2 + *, :has(+ h2)')!;
					return Math.max(...[actions, picture].map((part) => Math.abs(top(part) - top(heading))));
				}, `Actions for ${recipe.title}`);
			await expect.poll(apart).toBeLessThanOrEqual(3);
		}
	});
});
