import { expect, test, type Locator, type Page } from '@playwright/test';
import type { Ingredient, Recipe, RecipeInput } from '../src/lib/api/recipes';
import { createRecipe, createUser, openDialog, signIn, uniqueToken, type Refusal } from './helpers';

const line = (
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
const emptyRest = {
	description: '',
	prepMinutes: null,
	cookMinutes: null,
	sourceUrl: null,
	sourceName: null,
	tags: []
};
const create = (page: Page, input: Partial<RecipeInput> & { title: string }) =>
	createRecipe(page, {
		...emptyRest,
		servings: 1,
		ingredientGroups: [{ name: null, ingredients: [] }],
		steps: [],
		...input
	});

/** The dough: 3 servings from 500 g of flour, in two steps. */
const createDough = (page: Page, token: string) =>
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
const createTart = (page: Page, token: string, dough: Recipe) =>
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

const stored = async (page: Page, recipe: Recipe): Promise<Recipe> =>
	(await page.request.get(`/api/v1/recipes/${recipe.id}`)).json();
const save = (page: Page) => page.getByRole('button', { name: 'Save', exact: true }).click();
const chip = (page: Page, title: string) =>
	page.getByRole('button', { name: `Linked recipe: ${title}` });

/** The picker, open from the first group, with the search done for `query`. */
async function pickerFor(page: Page, query: string) {
	const dialog = await openDialog(
		page,
		page.getByRole('button', { name: 'Add recipe' }).first(),
		'Add recipe'
	);
	await dialog.getByRole('combobox', { name: 'Search recipes' }).fill(query);
	return dialog;
}

test.describe('the editor', () => {
	test('links a recipe from an ingredient line', async ({ page }) => {
		const token = uniqueToken();
		await signIn(page);
		const dough = await createDough(page, token);
		const tart = await create(page, {
			title: `Tart ${token}`,
			ingredientGroups: [{ name: null, ingredients: [line('Mushrooms', 250, { unit: 'g' })] }]
		});

		await page.goto(`/recipes/${tart.slug}/edit`);
		const dialog = await pickerFor(page, dough.title);
		await dialog.getByRole('option', { name: dough.title }).click();
		await expect(dialog).toBeHidden();
		await expect(chip(page, dough.title)).toBeVisible();

		const row = page.getByRole('listitem', { name: dough.title });
		const amount = row.getByRole('textbox', { name: 'Amount' });
		await expect(amount).toBeFocused();
		await expect(amount).toHaveValue('1');
		await row.getByRole('button', { name: 'Unit' }).click();
		await page.getByRole('option', { name: 'servings' }).click();
		await expect(amount).toHaveValue('3');
		await expect(row.getByText('Whole recipe: 3 servings')).toBeVisible();

		await amount.fill('1');
		await save(page);
		await page.waitForURL(`**/recipes/${tart.slug}`);
		expect((await stored(page, tart)).ingredientGroups[0].ingredients[1]).toEqual(
			line(dough.title, 1, { linkedRecipeId: dough.id, linkedAs: 'servings' })
		);
	});

	test('refuses a circular link in the picker', async ({ page }) => {
		const token = uniqueToken();
		await signIn(page);
		const dough = await createDough(page, token);
		const tart = await createTart(page, token, dough);

		await page.goto(`/recipes/${dough.slug}/edit`);
		const dialog = await pickerFor(page, token);
		const blocked = dialog.getByRole('option', { name: tart.title });
		await expect(blocked).toHaveAttribute('aria-disabled', 'true');
		await expect(blocked).toContainText('Uses this recipe, so it can’t be linked here');
		await expect(dialog.getByRole('option', { name: dough.title })).toContainText(
			'The recipe you are editing'
		);
		// eslint-disable-next-line no-restricted-syntax -- Playwright waits for a disabled option to become enabled
		await blocked.click({ force: true });
		await expect(dialog).toBeVisible();
		await page.keyboard.press('Escape');
		await expect(dialog).toBeHidden();
		await expect(chip(page, tart.title)).toHaveCount(0);
	});

	test('unlink leaves a plain line', async ({ page }) => {
		const token = uniqueToken();
		await signIn(page);
		const dough = await createDough(page, token);
		const tart = await createTart(page, token, dough);

		await page.goto(`/recipes/${tart.slug}/edit`);
		await chip(page, dough.title).click();
		const rows = page.getByRole('menuitem');
		await expect(rows).toHaveText(['Open recipe', 'Another recipe…', 'Unlink']);
		await rows.last().click();
		const name = page.getByRole('textbox', { name: 'Ingredient', exact: true }).first();
		await expect(name).toHaveValue(dough.title);
		await expect(name).toBeFocused();

		await save(page);
		await page.waitForURL(`**/recipes/${tart.slug}`);
		const after = await stored(page, tart);
		expect(after.ingredientGroups[0].ingredients[0]).toEqual({
			...line(dough.title, 1),
			unit: 'serving'
		});
		// The step names the row, not its old name.
		expect(after.steps[1].references[0].ingredientName).toBe(dough.title);
	});

	test('unlink answers with an undo that links again', async ({ page }) => {
		const token = uniqueToken();
		await signIn(page);
		const dough = await createDough(page, token);
		const tart = await createTart(page, token, dough);

		await page.goto(`/recipes/${tart.slug}/edit`);
		await chip(page, dough.title).click();
		await page.getByRole('menuitem', { name: 'Unlink' }).click();
		await expect(chip(page, dough.title)).toHaveCount(0);
		await expect(page.getByText(`${dough.title} is no longer linked`)).toBeVisible();
		await page.getByRole('button', { name: 'Undo', exact: true }).click();
		await expect(chip(page, dough.title)).toBeVisible();
		await expect(
			page.getByRole('listitem', { name: 'Dough' }).getByRole('textbox', { name: 'Amount' })
		).toHaveValue('1');
	});

	test('the undo goes as soon as the row says something else', async ({ page }) => {
		const token = uniqueToken();
		await signIn(page);
		const dough = await createDough(page, token);
		const tart = await createTart(page, token, dough);

		await page.goto(`/recipes/${tart.slug}/edit`);
		await chip(page, dough.title).click();
		await page.getByRole('menuitem', { name: 'Unlink' }).click();
		const undo = page.getByRole('button', { name: 'Undo', exact: true });
		await expect(undo).toBeVisible();
		const name = page.getByRole('textbox', { name: 'Ingredient', exact: true }).first();
		await name.fill('Bought dough');
		await expect(undo).toHaveCount(0);
		await expect(name).toHaveValue('Bought dough');
	});

	test('the undo goes once another link took the last place', async ({ page }) => {
		const token = uniqueToken();
		await signIn(page);
		const dough = await createDough(page, token);
		const full = await create(page, {
			title: `Feast ${token}`,
			ingredientGroups: [
				{
					name: null,
					ingredients: Array.from({ length: 20 }, (_, i) =>
						line(`Dough ${i + 1}`, 1, { linkedRecipeId: dough.id, linkedAs: 'servings' })
					)
				}
			]
		});
		await page.goto(`/recipes/${full.slug}/edit`);
		await chip(page, dough.title).first().click();
		await page.getByRole('menuitem', { name: 'Unlink' }).click();
		const undo = page.getByRole('button', { name: 'Undo', exact: true });
		await expect(undo).toBeVisible();
		await (await pickerFor(page, dough.title)).getByRole('option', { name: dough.title }).click();
		await expect(chip(page, dough.title)).toHaveCount(20);
		await expect(undo).toHaveCount(0);
	});

	test(
		"the unlink toast leaves the editor's bar free",
		{ tag: '@mobile-only' },
		async ({ page }) => {
			const token = uniqueToken();
			await signIn(page);
			const dough = await createDough(page, token);
			const tart = await createTart(page, token, dough);
			await page.goto(`/recipes/${tart.slug}/edit`);
			await chip(page, dough.title).click();
			await page.getByRole('menuitem', { name: 'Unlink' }).click();
			const toast = page.locator('[data-sonner-toast]');
			await expect(toast).toBeVisible();
			const bar = (await page.locator('[data-editor-bar]').boundingBox())!;
			await expect
				.poll(async () => (await toast.boundingBox())!.y)
				.toBeGreaterThanOrEqual(bar.y + bar.height);
			for (const name of ['Cancel', 'Save'])
				await page.getByRole('button', { name, exact: true }).click({ trial: true });
		}
	);

	test('a linked amount and the unit it leaves show whole on a narrow phone', async ({ page }) => {
		const token = uniqueToken();
		await signIn(page);
		const dough = await createDough(page, token);
		const tart = await createTart(page, token, dough);
		await page.setViewportSize({ width: 320, height: 700 });
		await page.goto(`/recipes/${tart.slug}/edit`);
		const row = page.getByRole('listitem', { name: 'Dough' });
		const amount = row.getByRole('textbox', { name: 'Amount' });
		const unit = row.getByRole('button', { name: 'Unit' });
		const start = (box: Locator) => box.evaluate((el) => getComputedStyle(el).paddingLeft);
		const inset = await start(unit);
		await unit.click();
		await page.getByRole('option', { name: /recipe/ }).click();
		// The caption below says the same number.
		await expect(amount).toHaveValue('0.333');
		await expect(row.getByText('0.333 × = 1 serving')).toBeVisible();
		await expect
			.poll(() => amount.evaluate((el) => el.scrollWidth - el.clientWidth))
			.toBeLessThanOrEqual(0);
		await unit.click();
		await page.getByRole('option', { name: 'servings' }).click();
		await chip(page, dough.title).click();
		await page.getByRole('menuitem', { name: 'Unlink' }).click();
		const plain = page.getByRole('combobox', { name: 'Unit' }).first();
		await expect(plain).toHaveValue('serving');
		expect(await start(plain)).toBe(inset);
	});

	test('"Portionen" shows whole on a narrow phone', async ({ page }) => {
		const token = uniqueToken();
		await signIn(page);
		const tart = await createTart(page, token, await createDough(page, token));
		const username = `eng${token}`.slice(0, 20);
		await createUser(page, { username, role: 'admin', locale: 'de' });
		await page.context().clearCookies();
		await signIn(page, username);
		await page.setViewportSize({ width: 320, height: 700 });
		await page.goto(`/recipes/${tart.slug}/edit`);
		const unit = page.getByRole('listitem', { name: 'Dough' }).getByRole('button', {
			name: 'Einheit'
		});
		await unit.click();
		await page.getByRole('option', { name: 'Portionen' }).click();
		await page.getByRole('listitem', { name: 'Dough' }).getByLabel('Menge').fill('2');
		await expect(unit).toHaveText('Portionen');
		// Not `scrollWidth`: it rounds, and half a pixel too little draws "Portione…".
		await expect
			.poll(() =>
				unit.getByText('Portionen').evaluate((el) => {
					const text = document.createRange();
					text.selectNodeContents(el);
					return text.getBoundingClientRect().width - el.getBoundingClientRect().width;
				})
			)
			.toBeLessThanOrEqual(0);
	});

	test('a linked amount is replaced by typing, and what is no number stays', async ({ page }) => {
		const token = uniqueToken();
		await signIn(page);
		const tart = await createTart(page, token, await createDough(page, token));
		await page.goto(`/recipes/${tart.slug}/edit`);
		const row = page.getByRole('listitem', { name: 'Dough' });
		const amount = row.getByRole('textbox', { name: 'Amount' });
		const unit = row.getByRole('button', { name: 'Unit' });
		await amount.fill('1.6667');
		// Going into the field by keyboard selects all of it.
		await unit.focus();
		await page.keyboard.press('Shift+Tab');
		await expect(amount).toBeFocused();
		await page.keyboard.type('3');
		await expect(amount).toHaveValue('3');
		await amount.fill('1.2345x');
		await amount.blur();
		await expect(amount).toHaveValue('1.2345x');
	});

	test('the keys pass what cannot be linked', async ({ page }) => {
		const token = uniqueToken();
		await signIn(page);
		const dough = await createDough(page, token);
		await createTart(page, token, dough);
		const soup = await create(page, { title: `Soup ${token}` });
		const stew = await create(page, { title: `Stew ${token}` });
		await page.goto(`/recipes/${dough.slug}/edit`);
		const dialog = await pickerFor(page, token);
		await expect(dialog.getByRole('option')).toHaveCount(4);
		const selected = dialog.getByRole('option', { selected: true });
		const seen: string[] = [];
		for (let i = 0; i < 3; i++) {
			await expect(selected).toHaveAttribute('aria-disabled', 'false');
			seen.push((await selected.innerText()).trim());
			await page.keyboard.press('ArrowDown');
		}
		expect(new Set(seen.map((text) => text.split('\n').at(-1)))).toEqual(
			new Set([soup.title, stew.title])
		);
		await page.keyboard.press('Enter');
		await expect(dialog).toBeHidden();
	});

	test('the picker keeps its height on a phone with rows that say why not', async ({ page }) => {
		const token = uniqueToken();
		await signIn(page);
		const dough = await createDough(page, token);
		for (let i = 1; i <= 8; i++) await createTart(page, `${i} ${token}`, dough);
		await page.setViewportSize({ width: 320, height: 844 });
		await page.goto(`/recipes/${dough.slug}/edit`);
		const dialog = await pickerFor(page, 'no such recipe');
		await expect(dialog.getByRole('option')).toHaveCount(0);
		const height = async () => (await dialog.boundingBox())!.height;
		const empty = await height();
		await dialog.getByRole('combobox', { name: 'Search recipes' }).fill(token);
		await expect(dialog.getByRole('option')).toHaveCount(8);
		await expect.poll(height).toBeCloseTo(empty, 0);
	});

	test('the picker keeps its height from the first paint to a search', async ({ page }) => {
		const token = uniqueToken();
		await signIn(page);
		const dough = await createDough(page, token);
		await page.goto(`/recipes/${dough.slug}/edit`);
		let answer = () => {};
		const held = new Promise<void>((done) => (answer = done));
		await page.route('**/api/v1/recipes?*', async (route) => {
			await held;
			await route.continue();
		});
		const dialog = await pickerFor(page, '');
		const height = async () => (await dialog.boundingBox())!.height;
		const full = await height();
		answer();
		await expect(dialog.getByRole('option').first()).toBeVisible();
		await expect.poll(height).toBeCloseTo(full, 0);
		await dialog.getByRole('combobox', { name: 'Search recipes' }).fill(dough.title);
		await expect(dialog.getByRole('option')).toHaveCount(1);
		await expect.poll(height).toBeCloseTo(full, 0);
	});

	test('another recipe replaces the link of its own row', async ({ page }) => {
		const token = uniqueToken();
		await signIn(page);
		const dough = await createDough(page, token);
		const sourdough = await create(page, { title: `Sourdough ${token}`, servings: 2 });
		const tart = await create(page, {
			title: `Tart ${token}`,
			ingredientGroups: [
				{
					name: null,
					ingredients: [
						line('Mushrooms', 250, { unit: 'g' }),
						line('Dough', 2, { linkedRecipeId: dough.id, linkedAs: 'servings', note: 'cold' })
					]
				}
			],
			steps: [
				{
					text: 'Roll out the Dough.',
					references: [{ word: 'Dough', groupName: null, ingredientName: 'Dough' }],
					times: []
				}
			]
		});

		await page.goto(`/recipes/${tart.slug}/edit`);
		await chip(page, dough.title).click();
		await page.getByRole('menuitem', { name: 'Another recipe…' }).click();
		const dialog = page.getByRole('dialog', { name: 'Another recipe' });
		await dialog.getByRole('combobox', { name: 'Search recipes' }).fill(sourdough.title);
		await dialog.getByRole('option', { name: sourdough.title }).click();
		await expect(chip(page, sourdough.title)).toBeVisible();
		await expect(chip(page, dough.title)).toHaveCount(0);
		await save(page);
		await page.waitForURL(`**/recipes/${tart.slug}`);
		const after = await stored(page, tart);
		// Two servings of the one say nothing about the other: once whole. The
		// step's word goes on naming the row.
		expect(after.ingredientGroups[0].ingredients).toEqual([
			line('Mushrooms', 250, { unit: 'g' }),
			line(sourdough.title, 1, {
				linkedRecipeId: sourdough.id,
				linkedAs: 'recipes',
				note: 'cold'
			})
		]);
		expect(after.steps[0].references[0]).toMatchObject({
			word: 'Dough',
			ingredientName: sourdough.title
		});
	});

	test('a pick that answers late links nothing', async ({ page }) => {
		const token = uniqueToken();
		await signIn(page);
		const dough = await createDough(page, token);
		const other = await create(page, { title: `Pesto ${token}`, servings: 2 });
		const tart = await create(page, {
			title: `Tart ${token}`,
			ingredientGroups: [
				{
					name: null,
					ingredients: [
						line('Dough', 1, { linkedRecipeId: dough.id, linkedAs: 'servings' }),
						line('Mushrooms', 250, { unit: 'g' })
					]
				}
			]
		});
		await page.goto(`/recipes/${tart.slug}/edit`);
		await expect(chip(page, dough.title)).toBeVisible();
		const held: (() => void)[] = [];
		await page.route(`**/api/v1/recipes/${other.id}`, async (route) => {
			await new Promise<void>((go) => held.push(go));
			await route.continue();
		});
		const pick = async (open: Locator, title: string) => {
			const dialog = await openDialog(page, open, title);
			await dialog.getByRole('combobox', { name: 'Search recipes' }).fill(other.title);
			await dialog.getByRole('option', { name: other.title }).click();
			await expect.poll(() => held.length).toBe(1);
			await page.keyboard.press('Escape');
			await expect(dialog).toBeHidden();
		};
		const answered = () =>
			page.waitForResponse((response) => response.url().endsWith(`/recipes/${other.id}`));

		// Closed: the answer has nowhere to go.
		await pick(page.getByRole('button', { name: 'Add recipe' }).first(), 'Add recipe');
		let answer = answered();
		held.pop()!();
		await answer;
		// Opened again for the dough's row: it is not that row's answer.
		await pick(page.getByRole('button', { name: 'Add recipe' }).first(), 'Add recipe');
		await chip(page, dough.title).click();
		await page.getByRole('menuitem', { name: 'Another recipe…' }).click();
		const second = page.getByRole('dialog', { name: 'Another recipe' });
		await expect(second).toBeVisible();
		answer = answered();
		held.pop()!();
		await answer;
		await expect(second.getByRole('option').first()).toBeVisible();
		await expect(second).toBeVisible();
		await page.keyboard.press('Escape');
		await expect(second).toBeHidden();
		await expect(chip(page, dough.title)).toBeVisible();
		await expect(chip(page, other.title)).toHaveCount(0);
		await expect(page.getByRole('textbox', { name: 'Ingredient', exact: true })).toHaveValue(
			'Mushrooms'
		);
	});

	test('Enter before the search has answered links nothing', async ({ page }) => {
		const token = uniqueToken();
		await signIn(page);
		const dough = await createDough(page, token);
		const tart = await create(page, { title: `Tart ${token}` });
		await page.goto(`/recipes/${tart.slug}/edit`);
		const dialog = await openDialog(
			page,
			page.getByRole('button', { name: 'Add recipe' }).first(),
			'Add recipe'
		);
		await expect(dialog.getByRole('option').first()).toBeVisible();
		const held: (() => void)[] = [];
		await page.route(/\/api\/v1\/recipes\?/, async (route) => {
			await new Promise<void>((go) => held.push(go));
			await route.continue();
		});
		const field = dialog.getByRole('combobox', { name: 'Search recipes' });
		await field.fill(dough.title);
		await field.press('Enter');
		await expect(dialog.getByRole('listbox')).toHaveAttribute('aria-busy', 'true');
		await expect.poll(() => held.length).toBe(1);
		await expect(dialog).toBeVisible();
		held[0]();
		await expect(dialog.getByRole('listbox')).toHaveAttribute('aria-busy', 'false');
		await field.press('Enter');
		await expect(chip(page, dough.title)).toBeVisible();
	});

	test('a 422 for a circle lands on the row', async ({ page }) => {
		const token = uniqueToken();
		await signIn(page);
		const dough = await createDough(page, token);
		const tart = await createTart(page, token, dough);
		await page.route(`**/api/v1/recipes/${tart.id}`, (route) =>
			route.request().method() === 'PUT'
				? route.fulfill({
						status: 422,
						contentType: 'application/problem+json',
						json: {
							title: 'Unprocessable Entity',
							status: 422,
							detail: 'validation failed',
							errors: [
								{
									location: 'body.ingredientGroups[0].ingredients[0].linkedRecipeId',
									code: 'circular_link',
									message: 'already leads back to this recipe'
								}
							] satisfies Refusal[]
						}
					})
				: route.fallback()
		);

		await page.goto(`/recipes/${tart.slug}/edit`);
		await save(page);
		const row = page.getByRole('listitem', { name: 'Dough' });
		await expect(
			row.getByText('Dough already uses this recipe, so it cannot be linked here.')
		).toBeVisible();
		await expect(chip(page, dough.title)).toBeFocused();
	});

	test('saving the tart without touching the dough’s line keeps the link', async ({ page }) => {
		const token = uniqueToken();
		await signIn(page);
		const dough = await createDough(page, token);
		const tart = await createTart(page, token, dough);

		await page.goto(`/recipes/${tart.slug}/edit`);
		await page.getByRole('textbox', { name: 'Title' }).fill(`Better ${tart.title}`);
		await save(page);
		await expect(
			page.getByRole('heading', { level: 1, name: `Better ${tart.title}` })
		).toBeVisible();
		expect((await stored(page, tart)).ingredientGroups).toEqual(tart.ingredientGroups);
	});

	test('a deleted recipe leaves a plain field that says so', async ({ page }) => {
		const token = uniqueToken();
		await signIn(page);
		const dough = await createDough(page, token);
		const link = { linkedRecipeId: dough.id, linkedAs: 'servings' } as const;
		const tart = await create(page, {
			title: `Tart ${token}`,
			ingredientGroups: [
				{
					name: null,
					ingredients: [line('Dough', 1, link), line('Crust', 2, link), line('Rim', 2, link)]
				}
			]
		});
		await page.request.delete(`/api/v1/recipes/${dough.id}`);
		const other = await create(page, { title: `Rye dough ${token}` });

		// The amount keeps its form, and a save changes nothing about the lines.
		await page.goto(`/recipes/${tart.slug}/edit`);
		const row = (name: string) => page.getByRole('listitem', { name });
		const unit = (name: string) => row(name).getByRole('combobox', { name: 'Unit' });
		await expect(row('Dough').getByRole('textbox', { name: 'Ingredient' })).toHaveValue('Dough');
		await expect(row('Dough').getByText('Recipe deleted')).toBeVisible();
		await expect(unit('Dough')).toHaveValue('serving');
		await expect(unit('Crust')).toHaveValue('servings');
		await page.getByRole('textbox', { name: 'Title' }).fill(`Better ${tart.title}`);
		await save(page);
		await expect(
			page.getByRole('heading', { level: 1, name: `Better ${tart.title}` })
		).toBeVisible();
		const gone = { linkedAs: 'servings' } as const;
		expect((await stored(page, tart)).ingredientGroups[0].ingredients).toEqual([
			line('Dough', 1, gone),
			line('Crust', 2, gone),
			line('Rim', 2, gone)
		]);

		// The marker offers the two ways on: another recipe, or a plain ingredient.
		await page.goto(`/recipes/${tart.slug}/edit`);
		const marker = (name: string) => row(name).getByRole('button', { name: 'Recipe deleted' });
		await marker('Crust').click();
		await page.getByRole('menuitem', { name: 'Unlink' }).click();
		await expect(marker('Crust')).toHaveCount(0);
		await expect(unit('Crust')).toHaveValue('servings');
		await marker('Dough').click();
		await page.getByRole('menuitem', { name: 'Another recipe' }).click();
		const picker = page.getByRole('dialog', { name: 'Another recipe' });
		await picker.getByRole('combobox', { name: 'Search recipes' }).fill(other.title);
		await picker.getByRole('option', { name: other.title }).click();
		await expect(chip(page, other.title)).toBeVisible();

		// A unit of its own or another name makes a line a plain ingredient.
		await page.goto(`/recipes/${tart.slug}/edit`);
		await unit('Crust').fill('kg');
		await row('Rim').getByRole('textbox', { name: 'Ingredient' }).fill('Eggs');
		await expect(page.getByText('Recipe deleted')).toHaveCount(1);
		await save(page);
		await page.waitForURL(`**/recipes/${tart.slug}`);
		expect((await stored(page, tart)).ingredientGroups[0].ingredients).toEqual([
			line('Dough', 1, gone),
			line('Crust', 2, { unit: 'kg' }),
			line('Eggs', 2)
		]);
	});
});
