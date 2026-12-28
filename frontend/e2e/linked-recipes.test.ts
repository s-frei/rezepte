import type { Locator, Page } from '@playwright/test';
import type { Recipe } from '../src/lib/api/recipes';
import {
	createUser,
	expect,
	holdToasts,
	openDialog,
	openRecipeMenu,
	type Refusal,
	signInAs,
	test,
	uniqueToken
} from './helpers';
import {
	create,
	createDough,
	createTart,
	holdBack,
	line,
	lineOf,
	photographDough,
	stepsOf
} from './linked-helpers';

test.beforeEach(({ page }) => holdToasts(page));

const stored = async (page: Page, recipe: Recipe): Promise<Recipe> =>
	(await page.request.get(`/api/v1/recipes/${recipe.id}`)).json();
const save = (page: Page) => page.getByRole('button', { name: 'Save', exact: true }).click();
const chip = (page: Page, title: string) =>
	page.getByRole('button', { name: `Linked recipe: ${title}` });

/** 44px answer to a tap around the middle of `target`, however small it looks. */
const expectTap = (target: Locator) =>
	expect
		.poll(() =>
			target.evaluate((el) => {
				el.scrollIntoView({ block: 'center' });
				const box = el.getBoundingClientRect();
				const [x, y] = [box.left + box.width / 2, box.top + box.height / 2];
				return [-21, 21].map((dy) => {
					const hit = document.elementFromPoint(x, y + dy);
					return el.contains(hit) ? 'hit' : (hit?.outerHTML.slice(0, 200) ?? 'outside');
				});
			})
		)
		.toEqual(['hit', 'hit']);

/** The picker, open from the first group, with the search done for `query`. */
async function pickerFor(page: Page, query: string) {
	const dialog = await openDialog(
		page,
		page.getByRole('button', { name: 'Add recipe', exact: true }).first(),
		'Add recipe'
	);
	await dialog.getByRole('combobox', { name: 'Search recipes' }).fill(query);
	return dialog;
}

test.describe('the editor', () => {
	test('links a recipe from an ingredient line', async ({ page }) => {
		const token = uniqueToken();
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
		await page.getByRole('option', { name: 'servings', exact: true }).click();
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
			page
				.getByRole('listitem', { name: 'Dough', exact: true })
				.getByRole('textbox', { name: 'Amount' })
		).toHaveValue('1');
	});

	test('the undo goes as soon as the row says something else', async ({ page }) => {
		const token = uniqueToken();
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
		const dough = await createDough(page, token);
		const tart = await createTart(page, token, dough);
		await page.setViewportSize({ width: 320, height: 700 });
		await page.goto(`/recipes/${tart.slug}/edit`);
		const row = page.getByRole('listitem', { name: 'Dough', exact: true });
		const amount = row.getByRole('textbox', { name: 'Amount' });
		const unit = row.getByRole('button', { name: 'Unit' });
		const start = (box: Locator) => box.evaluate((el) => getComputedStyle(el).paddingLeft);
		const inset = await start(unit);
		await unit.click();
		await page.getByRole('option', { name: '× whole recipe', exact: true }).click();
		// The caption below says the same number.
		await expect(amount).toHaveValue('0.333');
		await expect(row.getByText('0.333 × = 1 serving')).toBeVisible();
		await expect
			.poll(() => amount.evaluate((el) => el.scrollWidth - el.clientWidth))
			.toBeLessThanOrEqual(0);
		await unit.click();
		await page.getByRole('option', { name: 'servings', exact: true }).click();
		await chip(page, dough.title).click();
		await page.getByRole('menuitem', { name: 'Unlink' }).click();
		const plain = page.getByRole('combobox', { name: 'Unit' }).first();
		await expect(plain).toHaveValue('serving');
		expect(await start(plain)).toBe(inset);
	});

	test('"Portionen" shows whole on a narrow phone', async ({ page, owner }) => {
		const token = uniqueToken();
		const tart = await createTart(page, token, await createDough(page, token));
		const username = `eng${token}`.slice(0, 20);
		await createUser(owner, { username, role: 'admin', locale: 'de' });
		await signInAs(page, username);
		await page.setViewportSize({ width: 320, height: 700 });
		await page.goto(`/recipes/${tart.slug}/edit`);
		const unit = page.getByRole('listitem', { name: 'Dough', exact: true }).getByRole('button', {
			name: 'Einheit'
		});
		await unit.click();
		await page.getByRole('option', { name: 'Portionen', exact: true }).click();
		await page.getByRole('listitem', { name: 'Dough', exact: true }).getByLabel('Menge').fill('2');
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
		const tart = await createTart(page, token, await createDough(page, token));
		await page.goto(`/recipes/${tart.slug}/edit`);
		const row = page.getByRole('listitem', { name: 'Dough', exact: true });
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
		const dough = await createDough(page, token);
		await page.goto(`/recipes/${dough.slug}/edit`);
		const answer = await holdBack(page, '**/api/v1/recipes?*');
		const dialog = await pickerFor(page, '');
		const height = async () => (await dialog.boundingBox())!.height;
		const full = await height();
		await answer();
		await expect(dialog.getByRole('option').first()).toBeVisible();
		await expect.poll(height).toBeCloseTo(full, 0);
		await dialog.getByRole('combobox', { name: 'Search recipes' }).fill(dough.title);
		await expect(dialog.getByRole('option')).toHaveCount(1);
		await expect.poll(height).toBeCloseTo(full, 0);
	});

	test('another recipe replaces the link of its own row', async ({ page }) => {
		const token = uniqueToken();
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
		await chip(page, dough.title).waitFor();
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
		await pick(page.getByRole('button', { name: 'Add recipe', exact: true }).first(), 'Add recipe');
		let answer = answered();
		held.pop()!();
		await answer;
		// Opened again for the dough's row: it is not that row's answer.
		await pick(page.getByRole('button', { name: 'Add recipe', exact: true }).first(), 'Add recipe');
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
		const dough = await createDough(page, token);
		const tart = await create(page, { title: `Tart ${token}` });
		await page.goto(`/recipes/${tart.slug}/edit`);
		const dialog = await openDialog(
			page,
			page.getByRole('button', { name: 'Add recipe', exact: true }).first(),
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
		const row = page.getByRole('listitem', { name: 'Dough', exact: true });
		await expect(
			row.getByText('Dough already uses this recipe, so it cannot be linked here.')
		).toBeVisible();
		await expect(chip(page, dough.title)).toBeFocused();
	});

	test('saving the tart without touching the dough’s line keeps the link', async ({ page }) => {
		const token = uniqueToken();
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

	/** What the lines of a recipe say once the one they linked is deleted. */
	const gone = { linkedAs: 'servings' } as const;
	const row = (page: Page, name: string) => page.getByRole('listitem', { name });
	const unit = (page: Page, name: string) =>
		row(page, name).getByRole('combobox', { name: 'Unit' });

	/** A tart of three lines whose linked recipe is deleted, open in the editor. */
	async function editWithoutDough(page: Page) {
		const token = uniqueToken();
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
		const deleted = await page.request.delete(`/api/v1/recipes/${dough.id}`);
		expect(deleted.ok(), await deleted.text()).toBe(true);
		await page.goto(`/recipes/${tart.slug}/edit`);
		return { token, tart };
	}

	test('a deleted recipe leaves a plain field that says so', async ({ page }) => {
		const { tart } = await editWithoutDough(page);
		// The amount keeps its form, and a save changes nothing about the lines.
		await expect(row(page, 'Dough').getByRole('textbox', { name: 'Ingredient' })).toHaveValue(
			'Dough'
		);
		await expect(row(page, 'Dough').getByText('Recipe deleted')).toBeVisible();
		await expect(unit(page, 'Dough')).toHaveValue('serving');
		await expect(unit(page, 'Crust')).toHaveValue('servings');
		await page.getByRole('textbox', { name: 'Title' }).fill(`Better ${tart.title}`);
		await save(page);
		await expect(
			page.getByRole('heading', { level: 1, name: `Better ${tart.title}` })
		).toBeVisible();
		expect((await stored(page, tart)).ingredientGroups[0].ingredients).toEqual([
			line('Dough', 1, gone),
			line('Crust', 2, gone),
			line('Rim', 2, gone)
		]);
	});

	test('the marker of a deleted recipe offers another one, or a plain line', async ({ page }) => {
		const { token } = await editWithoutDough(page);
		const other = await create(page, { title: `Rye dough ${token}` });
		const marker = (name: string) =>
			row(page, name).getByRole('button', { name: 'Recipe deleted' });
		await marker('Crust').click();
		await page.getByRole('menuitem', { name: 'Unlink' }).click();
		await expect(marker('Crust')).toHaveCount(0);
		await expect(unit(page, 'Crust')).toHaveValue('servings');
		await marker('Dough').click();
		await page.getByRole('menuitem', { name: 'Another recipe' }).click();
		const picker = page.getByRole('dialog', { name: 'Another recipe' });
		await picker.getByRole('combobox', { name: 'Search recipes' }).fill(other.title);
		await picker.getByRole('option', { name: other.title }).click();
		await expect(chip(page, other.title)).toBeVisible();
	});

	test('a unit or a name of its own makes the line of a deleted recipe plain', async ({ page }) => {
		const { tart } = await editWithoutDough(page);
		await unit(page, 'Crust').fill('kg');
		await row(page, 'Rim').getByRole('textbox', { name: 'Ingredient' }).fill('Eggs');
		await expect(page.getByText('Recipe deleted', { exact: true })).toHaveCount(1);
		await save(page);
		await page.waitForURL(`**/recipes/${tart.slug}`);
		expect((await stored(page, tart)).ingredientGroups[0].ingredients).toEqual([
			line('Dough', 1, gone),
			line('Crust', 2, { unit: 'kg' }),
			line('Eggs', 2)
		]);
	});
});

test.describe('the recipe page', () => {
	const panel = async (trigger: Locator) =>
		trigger.page().locator(`[id="${await trigger.getAttribute('aria-controls')}"]`);

	async function openTart(page: Page) {
		const token = uniqueToken();
		const dough = await createDough(page, token);
		const tart = await createTart(page, token, dough);
		await page.goto(`/recipes/${tart.slug}`);
		const line = lineOf(page, dough.title);
		// The app's start has the test's time, not one check's.
		await line.waitFor();
		return { token, dough, tart, line };
	}

	test('unfolds the dough under its line and under the step that names it', async ({ page }) => {
		const { dough, line } = await openTart(page);
		await expect(line).toHaveText(new RegExp(`^\\s*1\\s+serving\\s+${dough.title}\\s*$`));
		await expect(line).toHaveAttribute('aria-expanded', 'false');
		await expect(page.getByText(/^Knead the/)).toHaveCount(0);
		await line.click();
		const ingredients = await panel(line);
		await expect(ingredients.getByRole('listitem')).toHaveText([/167\s+g\s+Flour/, /⅓\s+Yeast/]);
		await expect(ingredients.getByRole('link', { name: 'Open recipe' })).toHaveAttribute(
			'href',
			`/recipes/${dough.slug}?need=1`
		);

		// The steps fold on their own, under step 2, with their own numbers.
		await expect(page.getByText(/^Knead the/)).toHaveCount(0);
		const second = page.getByRole('listitem').filter({ hasText: 'Roll out the Dough' });
		await expect(second).toContainText('Dough (1 serving)');
		const steps = stepsOf(page, dough.title);
		await expect(steps).toHaveText(/Separate recipe · 2 steps/);
		await steps.click();
		await expect((await panel(steps)).getByRole('listitem')).toHaveText([
			/1\s*Knead the Flour \(167 g\)/,
			/2\s*Let it rise/
		]);
	});

	test('the amounts of the dough are quieter than the tart’s own', async ({ page }) => {
		const { dough, line } = await openTart(page);
		await line.click();
		await stepsOf(page, dough.title).click();
		const ink = (of: Locator) => of.evaluate((el) => getComputedStyle(el).color);
		const parts = [await panel(line), await panel(stepsOf(page, dough.title))];
		for (const colorScheme of ['light', 'dark'] as const) {
			await page.emulateMedia({ colorScheme });
			const own = await ink(line.getByText('serving', { exact: true }));
			const quiet = [
				await ink(parts[0].getByText('167', { exact: true })),
				await ink(parts[1].getByText('(167 g)'))
			];
			expect(quiet[0]).toBe(quiet[1]);
			expect(quiet[0]).not.toBe(own);
		}
	});

	test('the ring stands beside the way to the recipe, however tall the line', async ({ page }) => {
		await page.setViewportSize({ width: 320, height: 640 });
		const token = uniqueToken();
		const dough = await create(page, {
			title: `Slowly risen yeast dough with butter and milk ${token}`,
			servings: 3,
			ingredientGroups: [{ name: null, ingredients: [line('Flour', 500, { unit: 'g' })] }]
		});
		const linked = (over = {}) =>
			line('Dough', 1, { linkedRecipeId: dough.id, linkedAs: 'servings', ...over });
		const tart = await create(page, {
			title: `Tart ${token}`,
			ingredientGroups: [
				{ name: null, ingredients: [linked({ note: 'the day before, and kept cool until noon' })] }
			]
		});
		await page.goto(`/recipes/${tart.slug}`);
		await lineOf(page, dough.title).click();
		const middle = (target: Locator) =>
			target.evaluate((el) => {
				const box = el.getBoundingClientRect();
				return box.top + box.height / 2;
			});
		const way = page.getByRole('link', { name: 'Open recipe', exact: true });
		await expect
			.poll(async () =>
				Math.abs((await middle(page.locator('[data-thread-ring]'))) - (await middle(way)))
			)
			.toBeLessThan(2);
	});

	test('Back from the linked recipe finds what was unfolded', async ({ page }) => {
		const { dough, line } = await openTart(page);
		await line.click();
		await stepsOf(page, dough.title).click();
		await page.getByRole('link', { name: 'Open recipe', exact: true }).first().click();
		await expect(page.getByRole('heading', { level: 1, name: dough.title })).toBeVisible();
		await page.goBack();
		await expect(line).toHaveAttribute('aria-expanded', 'true');
		await expect(stepsOf(page, dough.title)).toHaveAttribute('aria-expanded', 'true');
	});

	test('amounts read as typed until the servings change', async ({ page }) => {
		const token = uniqueToken();
		const dough = await createDough(page, token);
		const tart = await create(page, {
			title: `Tart ${token}`,
			servings: 2,
			ingredientGroups: [
				{
					name: null,
					ingredients: [
						line('Eggs', 2.6),
						line('Cream', 1.1, { unit: 'cup' }),
						line('Dough', 2.6, { linkedRecipeId: dough.id, linkedAs: 'servings' })
					]
				}
			]
		});
		await page.goto(`/recipes/${tart.slug}`);
		const row = (name: string) => page.getByRole('listitem').filter({ hasText: name }).first();
		await row('Eggs').waitFor();
		await expect(row('Eggs')).toContainText(/2\.6\s+Eggs/);
		await expect(row('Cream')).toContainText(/1\.1\s+cup/);
		await expect(row(dough.title)).toContainText(/2\.6\s+servings/);
		await lineOf(page, dough.title).click();
		await expect(page.getByText(/^2\.6 of 3\sservings/)).toBeVisible();
		await page.getByRole('button', { name: 'More servings', exact: true }).first().click();
		await expect(row('Eggs')).toContainText(/4\s+Eggs/);
		await expect(row('Cream')).toContainText(/1\s⅔\s+cup/);
	});

	test('the name in the step folds the dough', async ({ page }) => {
		await openTart(page);
		const chip = page.getByRole('listitem').getByRole('button', { name: 'Dough', exact: true });
		await expect(chip).toHaveAttribute('aria-expanded', 'false');
		await chip.click();
		await expect(page.getByText(/^Knead the/)).toBeVisible();
		await chip.press('Enter');
		await expect(page.getByText(/^Knead the/)).toHaveCount(0);
	});

	test('named again by a later step, the name leads up to the fold', async ({ page }) => {
		const token = uniqueToken();
		const dough = await createDough(page, token);
		const again = await create(page, {
			title: `Twice ${token}`,
			ingredientGroups: [
				{
					name: null,
					ingredients: [line('Dough', 1, { linkedRecipeId: dough.id, linkedAs: 'servings' })]
				}
			],
			steps: ['Roll out the Dough.', 'Fold the Dough.'].map((text) => ({
				text,
				references: [{ word: 'Dough', groupName: null, ingredientName: 'Dough' }],
				times: []
			}))
		});
		await page.goto(`/recipes/${again.slug}`);
		const chips = page.getByRole('button', { name: 'Dough', exact: true });
		const fold = stepsOf(page, dough.title);
		// It leads there and toggles nothing, so it is no disclosure.
		await chips.first().waitFor();
		await expect(chips.first()).toHaveAttribute('aria-controls', /./);
		await expect(chips.nth(1)).not.toHaveAttribute('aria-expanded');
		await expect(chips.nth(1)).not.toHaveAttribute('aria-controls');
		await chips.nth(1).click();
		await expect(page.getByText(/^Knead the/)).toBeVisible();
		await expect(fold).toBeFocused();
		// Open already, it stays open, and the way still ends at its head.
		await chips.nth(1).press('Enter');
		await expect(fold).toHaveAttribute('aria-expanded', 'true');
		await expect(fold).toBeFocused();
		await expect(fold).toBeInViewport({ ratio: 1 });
	});

	test('the way to an open fold taller than the screen ends at its head', async ({ page }) => {
		const token = uniqueToken();
		const text = 'Knead it well and let it rest under a cloth. '.repeat(6);
		const dough = await create(page, {
			title: `Long dough ${token}`,
			steps: Array.from({ length: 12 }, () => ({ text, references: [], times: [] }))
		});
		const pie = await create(page, {
			title: `Pie ${token}`,
			ingredientGroups: [
				{
					name: null,
					ingredients: [line('Dough', 1, { linkedRecipeId: dough.id, linkedAs: 'servings' })]
				}
			],
			steps: ['Roll out the Dough.', 'Fold the Dough.'].map((text) => ({
				text,
				references: [{ word: 'Dough', groupName: null, ingredientName: 'Dough' }],
				times: []
			}))
		});
		await page.goto(`/recipes/${pie.slug}`);
		const fold = stepsOf(page, dough.title);
		await fold.click();
		await expect(fold).toHaveAttribute('aria-expanded', 'true');
		await page.getByRole('button', { name: 'Dough', exact: true }).nth(1).click();
		await expect(fold).toBeFocused();
		await expect(fold).toBeInViewport({ ratio: 1 });
	});

	test('puts a linked recipe no step names before step 1', async ({ page }) => {
		const token = uniqueToken();
		const dough = await createDough(page, token);
		const tart = await create(page, {
			title: `Plain tart ${token}`,
			ingredientGroups: [
				{
					name: null,
					ingredients: [line('Dough', 1, { linkedRecipeId: dough.id, linkedAs: 'servings' })]
				}
			],
			steps: [{ text: 'Bake it.', references: [], times: [] }]
		});
		await page.goto(`/recipes/${tart.slug}`);
		const bar = (await stepsOf(page, dough.title).boundingBox())!;
		const first = (await page.getByText('Bake it.', { exact: true }).boundingBox())!;
		expect(bar.y + bar.height).toBeLessThanOrEqual(first.y);
	});

	test('counts the linked recipes past the third before step 1', async ({ page }) => {
		const token = uniqueToken();
		const parts: Recipe[] = [];
		for (const name of ['One', 'Two', 'Three', 'Four', 'Five']) {
			parts.push(
				await create(page, {
					title: `${name} ${token}`,
					steps: [{ text: 'Stir.', references: [], times: [] }]
				})
			);
		}
		const menu = await create(page, {
			title: `Menu ${token}`,
			ingredientGroups: [
				{
					name: null,
					ingredients: parts.map(({ id, title }) =>
						line(title, 1, { linkedRecipeId: id, linkedAs: 'servings' })
					)
				}
			],
			steps: [{ text: 'Serve it.', references: [], times: [] }]
		});
		await page.goto(`/recipes/${menu.slug}`);
		await stepsOf(page, parts[2].title).waitFor();
		await expect(stepsOf(page, parts[3].title)).toHaveCount(0);
		await page.getByRole('button', { name: '2 more', exact: true }).click();
		await expect(stepsOf(page, parts[4].title)).toBeVisible();
		await expect(stepsOf(page, parts[3].title)).toBeFocused();
	});

	test('shows the dough’s steps when the tart has none of its own', async ({ page }) => {
		const token = uniqueToken();
		const dough = await createDough(page, token);
		const tart = await create(page, {
			title: `Bare tart ${token}`,
			ingredientGroups: [
				{
					name: null,
					ingredients: [line('Dough', 1, { linkedRecipeId: dough.id, linkedAs: 'servings' })]
				}
			]
		});
		await page.goto(`/recipes/${tart.slug}`);
		await stepsOf(page, dough.title).click();
		await expect(page.getByText('Let it rise.', { exact: true })).toBeVisible();
	});

	test('scaling the tart scales the dough', async ({ page }) => {
		const { dough, line } = await openTart(page);
		await line.click();
		await page.getByRole('button', { name: 'More servings', exact: true }).click();
		await expect(line).toHaveText(new RegExp(`2\\s+servings\\s+${dough.title}`));
		await expect(await panel(line)).toContainText('2 of 3 servings');
		await expect((await panel(line)).getByRole('listitem').first()).toHaveText(/333\s+g\s+Flour/);
		await expect(page.getByText(/^Roll out the/)).toContainText('(2 servings)');
	});

	test('the linked recipe opens at the amount needed, after a reload too', async ({ page }) => {
		const { dough, line } = await openTart(page);
		await line.click();
		await (await panel(line)).getByRole('link', { name: 'Open recipe' }).click();
		await expect(page.getByRole('heading', { level: 1, name: dough.title })).toBeVisible();
		await expect(page.getByText('1 serving', { exact: true })).toBeVisible();
		await expect(page.getByRole('listitem').filter({ hasText: 'Flour' }).first()).toContainText(
			'167'
		);
		await page.reload();
		await page.getByText('1 serving', { exact: true }).waitFor();
	});

	test('a recipe opened for itself does not know the amount needed before', async ({ page }) => {
		const dough = await createDough(page, uniqueToken());
		await page.goto(`/recipes/${dough.slug}?need=1`);
		await page.getByText('1 serving', { exact: true }).waitFor();
		await page.goto(`/recipes/${dough.slug}`);
		await page.getByText('3 servings', { exact: true }).waitFor();
	});

	test('the amount needed resets to the servings of the recipe', async ({ page }) => {
		const dough = await createDough(page, uniqueToken());
		await page.goto(`/recipes/${dough.slug}?need=1`);
		await page.getByRole('button', { name: 'Back to 3 servings', exact: true }).click();
		await expect(page.getByText('3 servings', { exact: true })).toBeVisible();
		await expect(page).not.toHaveURL(/need=/);
	});

	test('servings picked in cook mode end the amount needed', async ({ page }) => {
		const { dough } = await openTart(page);
		const servings = (count: string) => page.getByText(count, { exact: true }).first();
		await page.goto(`/recipes/${dough.slug}?need=1`);
		await servings('1 serving').waitFor();
		await page
			.getByRole('link', { name: /^(Start cook|Cook) mode$/ })
			.filter({ visible: true })
			.click();
		await page.getByRole('button', { name: /^Ingredients · / }).click();
		const sheet = page.getByRole('dialog', { name: /Ingredients/ });
		await sheet.getByRole('button', { name: 'More servings' }).click();
		await expect(sheet.getByText('2 servings', { exact: true })).toBeVisible();
		await page.goBack();
		await expect(sheet).toBeHidden();
		await page.goBack();
		await expect(page).toHaveURL(`/recipes/${dough.slug}`);
		await expect(servings('2 servings')).toBeVisible();
	});

	test('servings picked after a photo end the amount needed', async ({ page }) => {
		const { dough } = await openTart(page);
		await photographDough(page, dough);
		const servings = (count: string) => page.getByText(count, { exact: true }).first();
		await page.goto(`/recipes/${dough.slug}?need=1`);
		await servings('1 serving').waitFor();
		await page.getByRole('button', { name: /^Show photo: Knead/ }).click();
		await expect(page.getByRole('dialog')).toBeVisible();
		await page.keyboard.press('Escape');
		await expect(page.getByRole('dialog')).toBeHidden();
		await page.getByRole('button', { name: 'More servings', exact: true }).click();
		await expect(servings('2 servings')).toBeVisible();
		await expect(page).not.toHaveURL(/need=/);
	});

	test('a dough linked twice is made once, and opens at the sum', async ({ page }) => {
		const token = uniqueToken();
		const dough = await createDough(page, token);
		const link = { linkedRecipeId: dough.id, linkedAs: 'servings' } as const;
		const step = (word: string) => ({
			text: `Roll out the ${word}.`,
			references: [{ word, groupName: null, ingredientName: word }],
			times: []
		});
		const pie = await create(page, {
			title: `Pie ${token}`,
			ingredientGroups: [
				{ name: null, ingredients: [line('Base', 1, link), line('Lid', 0.5, link)] }
			],
			steps: [step('Base'), step('Lid')]
		});
		await page.goto(`/recipes/${pie.slug}`);
		const once = page.getByText('Make it once: 1 ½ servings in all', { exact: true });
		const made = page.getByText('Made at step 1 already', { exact: true });
		await once.first().waitFor();
		await expect(once).toHaveCount(1);
		await expect(made).toHaveCount(1);
		expect((await once.boundingBox())!.y).toBeLessThan((await made.boundingBox())!.y);
		await lineOf(page, dough.title).click();
		await (
			await panel(lineOf(page, dough.title))
		)
			.getByRole('link', { name: 'Open recipe' })
			.click();
		await expect(page.getByText('1 ½ servings', { exact: true })).toBeVisible();

		// Made at the first place, all of it; the second only refers to it.
		await page.goto(`/recipes/${pie.slug}`);
		// The later fold's caption is part of its name.
		const folds = page.getByRole('button', {
			name: new RegExp(`^${dough.title}\\s+Separate recipe`)
		});
		const [first, second] = [folds.first(), folds.last()];
		await first.click();
		await expect(await panel(first)).toContainText('1 ½ of 3 servings');
		await expect(once).toHaveCount(0);
		await expect(first).toContainText(/Make it once\s*$/);
		await second.click();
		await expect(await panel(second)).toContainText('½ of 3 servings');
		await expect(await panel(second)).not.toContainText('1 ½');
	});

	test('the unfolded part says how many servings it is for, a whole recipe too', async ({
		page
	}) => {
		const token = uniqueToken();
		const dough = await createDough(page, token);
		const mayonnaise = await create(page, {
			title: `Mayonnaise ${token}`,
			servings: 4,
			ingredientGroups: [{ name: null, ingredients: [line('Rapeseed oil', 150, { unit: 'ml' })] }]
		});
		const sandwich = await create(page, {
			title: `Sandwich ${token}`,
			ingredientGroups: [
				{
					name: null,
					ingredients: [
						line('Dough', 1, { linkedRecipeId: dough.id, linkedAs: 'servings' }),
						line('Mayonnaise', 1, { linkedRecipeId: mayonnaise.id, linkedAs: 'recipes' })
					]
				}
			]
		});
		await page.goto(`/recipes/${sandwich.slug}`);
		await lineOf(page, dough.title).click();
		await expect(await panel(lineOf(page, dough.title))).toContainText('1 of 3 servings');
		const sauce = lineOf(page, mayonnaise.title);
		await expect(sauce).toHaveText(new RegExp(`1\\s+×\\s+${mayonnaise.title}`));
		await sauce.click();
		await expect(await panel(sauce)).toHaveText(
			/^\s*4\sservings\s·\s*Open recipe\s*150\s+ml\s+Rapeseed oil\s*$/
		);
		await page.getByRole('button', { name: 'More servings', exact: true }).click();
		await expect(await panel(sauce)).toContainText('8 servings · 2 recipes');
	});

	test('a deleted linked recipe leaves a readable line', async ({ page }) => {
		const { dough, tart } = await openTart(page);
		await page.request.delete(`/api/v1/recipes/${dough.id}`);
		await page.goto(`/recipes/${tart.slug}`);
		await page.getByRole('listitem').filter({ hasText: 'Recipe deleted' }).waitFor();
		await expect(page.getByRole('listitem').filter({ hasText: 'Recipe deleted' })).toHaveText(
			new RegExp(`1\\s+serving\\s+${dough.title}\\s+Recipe deleted`)
		);
		await expect(page.getByRole('button', { name: dough.title })).toHaveCount(0);
	});

	test('a recipe the linked one links leads there and does not unfold', async ({ page }) => {
		const token = uniqueToken();
		const dough = await createDough(page, token);
		const tart = await createTart(page, token, dough);
		const menu = await create(page, {
			title: `Menu ${token}`,
			ingredientGroups: [
				{
					name: null,
					ingredients: [line('Tart', 1, { linkedRecipeId: tart.id, linkedAs: 'recipes' })]
				}
			]
		});
		await page.goto(`/recipes/${menu.slug}`);
		const outer = lineOf(page, tart.title);
		await outer.click();
		const inner = (await panel(outer)).getByRole('link', { name: dough.title });
		await inner.click();
		await expect(page).toHaveURL(new RegExp(`/recipes/${dough.slug}$`));
	});

	test('the line’s tick stands for every ingredient of the dough', async ({ page }) => {
		const { dough, line } = await openTart(page);
		const whole = page.getByRole('checkbox', { name: dough.title });
		await line.click();
		await page.getByRole('checkbox', { name: 'Yeast', exact: true }).click();
		await expect(whole).toHaveAttribute('aria-checked', 'mixed');
		await expect(page.getByText(/^2 of 3 ingredients/)).toBeVisible();
		await whole.click();
		await expect(page.getByRole('checkbox', { name: 'Flour', exact: true })).toBeChecked();
		await expect(page.getByText(/^1 of 3 ingredients/)).toBeVisible();
		await page.reload();
		await whole.waitFor();
		await expect(whole).toBeChecked();
		await whole.click();
		await expect(whole).not.toBeChecked();
	});

	test('the add dialog reads the ticks of the dough', async ({ page }) => {
		const { line, dough: yeast } = await openTart(page);
		const whole = page.getByRole('checkbox', { name: yeast.title });
		const dialogRow = async () => {
			const dialog = await openDialog(
				page,
				page.getByRole('button', { name: 'Add to shopping list', exact: true }),
				'Add to shopping list'
			);
			return { dialog, dough: dialog.getByRole('checkbox', { name: /Yeast dough/ }) };
		};
		await line.click();
		await page.getByRole('checkbox', { name: 'Yeast', exact: true }).click();
		const { dialog, dough } = await dialogRow();
		await expect(dough).toBeChecked({ indeterminate: true });
		await expect(dialog.getByRole('checkbox', { name: 'Yeast', exact: true })).not.toBeChecked();
		await expect(dialog.getByRole('checkbox', { name: 'Flour', exact: true })).toBeChecked();
		await page.keyboard.press('Escape');
		await expect(dialog).toBeHidden();
		await whole.click();
		await expect((await dialogRow()).dough).not.toBeChecked();
	});

	test('the cook sheet and the page share the tick of the dough', async ({ page }) => {
		const { tart, dough } = await openTart(page);
		const whole = page.getByRole('checkbox', { name: dough.title });
		await whole.click();
		await expect(whole).toBeChecked();
		await page.goto(`/recipes/${tart.slug}/cook`);
		await page.getByRole('button', { name: /^Ingredients · / }).click();
		const inSheet = page.getByRole('dialog').getByRole('checkbox', { name: /Yeast dough/ });
		await expect(inSheet).toBeChecked();
		await inSheet.click();
		await expect(inSheet).not.toBeChecked();
		await page.goto(`/recipes/${tart.slug}`);
		await whole.waitFor();
		await expect(whole).not.toBeChecked();
	});

	test('one ingredient of the dough half ticks it on the cook sheet too', async ({ page }) => {
		const { tart, line, dough } = await openTart(page);
		const whole = page.getByRole('checkbox', { name: dough.title });
		await line.click();
		await page.getByRole('checkbox', { name: 'Yeast', exact: true }).click();
		await expect(whole).toBeChecked({ indeterminate: true });
		await page.goto(`/recipes/${tart.slug}/cook`);
		await page.getByRole('button', { name: /^Ingredients · / }).click();
		await expect(
			page.getByRole('dialog').getByRole('checkbox', { name: /Yeast dough/ })
		).toBeChecked({ indeterminate: true });
	});

	test('what leads to the recipe takes a 44px tap', async ({ page }) => {
		const { dough, line } = await openTart(page);
		await line.click();
		await expectTap(page.getByRole('link', { name: 'Open recipe', exact: true }).first());
		await page.goto(`/recipes/${dough.slug}`);
		await openRecipeMenu(page);
		const confirm = await openDialog(
			page,
			page.getByRole('menuitem', { name: 'Delete' }),
			'Delete recipe?'
		);
		await expectTap(confirm.getByRole('button', { name: 'Which recipe?' }));
	});

	test('a photo in the dough’s steps opens among the dough’s photos', async ({ page }) => {
		const token = uniqueToken();
		const dough = await createDough(page, token);
		const image = await photographDough(page, dough);
		const tart = await createTart(page, token, dough);
		await page.goto(`/recipes/${tart.slug}`);
		await stepsOf(page, dough.title).click();
		await page.getByRole('button', { name: /^Show photo: Knead/ }).click();
		// Its step is the dough's, not the tart's; the caption above stays out of the light.
		await expect(
			page.getByRole('dialog', { name: `${dough.title}, step 1 · Knead` })
		).toBeVisible();
		const clear = await page
			.locator('[data-step]')
			.first()
			.evaluate((step) => {
				const caption = step.closest('ol')!.previousElementSibling!.querySelector('span')!;
				return step.getBoundingClientRect().top - caption.getBoundingClientRect().bottom;
			});
		// The spotlight stands out by 10px (`SPOTLIGHT_MARGIN`).
		expect(clear).toBeGreaterThanOrEqual(10);
		await page.getByRole('button', { name: 'View large', exact: true }).click();
		const lightbox = page.getByRole('dialog', { name: dough.title });
		await expect(lightbox.locator(`img[src*="${image.id}"]`).first()).toBeVisible();
	});
});

test.describe('where a recipe is used', () => {
	const pill = (page: Page) => page.locator('[data-used-in]');

	/** The dough and `count` tarts that use it. */
	async function createUsed(page: Page, count: number) {
		const token = uniqueToken();
		const dough = await createDough(page, token);
		const tarts: Recipe[] = [];
		for (let i = 1; i <= count; i++) {
			tarts.push(await createTart(page, `${i} ${token}`, dough));
		}
		return { dough, tarts };
	}

	test('the dough says where it is used', async ({ page }) => {
		const { dough, tarts } = await createUsed(page, 4);
		await page.goto(`/recipes/${dough.slug}`);
		await pill(page).waitFor();
		await expect(pill(page)).toHaveText(/Used in\s+4\srecipes/);
		await expect(pill(page).locator(':scope > span[aria-hidden] > *')).toHaveCount(3);
		const list = await openDialog(page, pill(page), 'Used in 4 recipes');
		await expect(list).toContainText('What you change here changes in all of them.');
		const links = list.getByRole('listitem').getByRole('link');
		await expect(links).toHaveText(tarts.map((tart) => new RegExp(tart.title)));
		await links.nth(1).click();
		await expect(page).toHaveURL(new RegExp(`/recipes/${tarts[1].slug}$`));
		await expect(list).toBeHidden();
		await expect(pill(page)).toHaveCount(0);
	});

	test('one user leads straight to that recipe', async ({ page }) => {
		const { dough, tarts } = await createUsed(page, 1);
		await page.goto(`/recipes/${dough.slug}`);
		await page.getByRole('link', { name: `Used in ${tarts[0].title}` }).click();
		await expect(page).toHaveURL(new RegExp(`/recipes/${tarts[0].slug}$`));
	});

	test(
		'the arrow steps back to the recipe one came from, then to the overview',
		{ tag: '@mobile-only' },
		async ({ page }) => {
			const { dough, tarts } = await createUsed(page, 1);
			const at = (recipe: Recipe) => new RegExp(`/recipes/${recipe.slug}(\\?need=1)?$`);
			const arrow = page.getByRole('button', { name: 'Back', exact: true });
			await page.goto('/');
			await page.goto(`/recipes/${dough.slug}`);
			const depth = await page.evaluate(() => navigation.entries().length);
			await page.getByRole('link', { name: `Used in ${tarts[0].title}` }).click();
			await expect(page).toHaveURL(at(tarts[0]));
			await lineOf(page, dough.title).click();
			await page.getByRole('link', { name: 'Open recipe', exact: true }).first().click();
			await expect(page).toHaveURL(at(dough));
			await arrow.click();
			await expect(page).toHaveURL(at(tarts[0]));
			await expect(lineOf(page, dough.title)).toHaveAttribute('aria-expanded', 'true');
			await arrow.click();
			await expect(page).toHaveURL(at(dough));
			// Every step was one back: none added an entry.
			await expect.poll(() => page.evaluate(() => navigation.currentEntry!.index)).toBe(depth - 1);
			await arrow.click();
			await expect(page).toHaveURL(/\/$/);
		}
	);

	test('deleting the dough says how many recipes use it and what stays there', async ({ page }) => {
		const { dough, tarts } = await createUsed(page, 2);
		await page.goto(`/recipes/${dough.slug}`);
		await openRecipeMenu(page);
		const confirm = await openDialog(
			page,
			page.getByRole('menuitem', { name: 'Delete' }),
			'Delete recipe?'
		);
		await expect(confirm).toContainText(
			`“${dough.title}” is used in 2 recipes. Its name and amount stay there; its ingredients and steps will be missing.`
		);
		// Enter never confirms unasked.
		await expect(confirm.getByRole('button', { name: 'Delete' })).not.toBeFocused();
		const list = await openDialog(
			page,
			confirm.getByRole('button', { name: 'Which recipes?' }),
			'Used in 2 recipes'
		);
		await expect(list.getByRole('listitem')).toHaveText(tarts.map((t) => new RegExp(t.title)));
		// Names only: following one would drop the question.
		await expect(list.getByRole('link')).toHaveCount(0);
		await page.keyboard.press('Escape');
		await expect(list).toBeHidden();
		await expect(confirm).toBeVisible();
		await confirm.getByRole('button', { name: 'Delete' }).click();
		await expect(page.getByText('Recipe deleted', { exact: true })).toBeVisible();
	});

	test('on a phone the pill spans the content', { tag: '@mobile-only' }, async ({ page }) => {
		const { dough } = await createUsed(page, 2);
		await page.goto(`/recipes/${dough.slug}`);
		const across = async (part: Locator) => {
			const box = (await part.boundingBox())!;
			return [box.x, box.width];
		};
		const cook = page.getByRole('link', { name: 'Start cook mode', exact: true });
		await expect
			.poll(async () => {
				const [x, width] = await across(cook);
				const [pillX, pillWidth] = await across(pill(page));
				return [pillX - x, pillWidth - width];
			})
			.toEqual([0, 0]);
	});
});

test('a linked name moves up to its amount as it unfolds, each line the same', async ({ page }) => {
	const token = uniqueToken();
	const dough = await create(page, {
		title: `Rye sourdough pizza dough with olive oil ${token}`,
		servings: 3
	});
	const tart = await createTart(page, token, dough);
	await page.setViewportSize({ width: 320, height: 700 });
	await page.goto(`/recipes/${tart.slug}`);
	const head = lineOf(page, dough.title);
	/** How far the name begins behind the amount, and on which line each of its letters stands. */
	const read = () =>
		head.evaluate((button) => {
			const letters: DOMRect[] = [];
			const text = document.createTreeWalker(
				button.querySelector('.font-medium')!,
				NodeFilter.SHOW_TEXT
			);
			while (text.nextNode()) {
				const range = document.createRange();
				for (let i = 0; i < text.currentNode.textContent!.length; i++) {
					range.setStart(text.currentNode, i);
					range.setEnd(text.currentNode, i + 1);
					letters.push(...range.getClientRects());
				}
			}
			const shown = letters.filter((box) => box.width > 0);
			const unit = button.querySelector('.font-semibold.strike')!.getBoundingClientRect();
			return {
				gap: shown[0].left - unit.right,
				lines: shown.map((box) => Math.round(box.top - shown[0].top)).join()
			};
		});
	// Laid out in its own fonts: they come after the line does.
	await head.waitFor();
	await page.evaluate(async () => void (await document.fonts.ready));
	await expect.poll(async () => (await read()).gap).toBeGreaterThan(15);
	const folded = await read();
	await head.click();
	await expect.poll(async () => (await read()).gap).toBeLessThan(6);
	await expect.poll(async () => (await read()).lines).toBe(folded.lines);
});
