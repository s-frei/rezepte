import type { Locator, Page } from '@playwright/test';
import {
	createCollection,
	createRecipe,
	expect,
	loadFixture,
	setCollectionPicture,
	test,
	uniqueToken,
	visit
} from './helpers';

test.beforeEach(async ({ page }) => {
	await visit(page, '/');
});

/** Opens the palette as the device does and types `text`. */
async function find(page: Page, isMobile: boolean, text: string) {
	if (isMobile) await page.getByRole('button', { name: 'Search', exact: true }).click();
	else await page.keyboard.press('Control+k');
	const palette = page.getByRole('dialog', { name: 'Command palette' });
	await palette.getByRole('combobox').fill(text);
	return palette;
}
/**
 * The rows of a group that answer the typed text: their hit is marked. The
 * newest recipes, a test's own, stand there unmarked until the answer is in.
 */
const answers = (palette: Locator, group: string) =>
	palette
		.getByRole('group', { name: group })
		.getByRole('option')
		.filter({ has: palette.page().locator('b') });
const RECIPES = '**/api/v1/recipes?*';
const COLLECTIONS = '**/api/v1/collections?*';

test('the palette finds collections under the recipes', async ({ page, isMobile }) => {
	const token = uniqueToken();
	const recipe = await createRecipe(page, { ...loadFixture(1), title: `${token} Sonntag` });
	const made = await createCollection(page, {
		title: `${token} Sonntagsbraten`,
		recipeIds: [recipe.id]
	});
	await setCollectionPicture(page, made.id);
	await createCollection(
		page,
		{ title: 'Leer', description: `${token} sonntags am Tisch` },
		{ verbatim: true }
	);

	const palette = await find(page, isMobile, `${token} sonntag`);
	const collections = palette.getByRole('group', { name: 'Collections' });
	await expect(collections.getByRole('option')).toHaveCount(2);
	const hit = collections.getByRole('option', { name: `${token} Sonntagsbraten 1 recipe` });
	await expect(hit.locator('img')).toBeVisible();
	const empty = collections.getByRole('option', { name: 'Leer No recipes yet' });
	await expect(empty.locator('[data-motif="shelf"]')).toBeVisible();
	await expect(palette.getByText(/^(Recipes|Collections|Actions)$/)).toHaveText([
		'Recipes',
		'Collections',
		'Actions'
	]);
	// The arrows walk from group to group: the recipe, "All results", then here.
	const recipes = answers(palette, 'Recipes');
	await expect(recipes).toHaveCount(1);
	await expect(recipes.first()).toHaveAttribute('aria-selected', 'true');
	await page.keyboard.press('ArrowDown');
	await page.keyboard.press('ArrowDown');
	await expect(collections.getByRole('option').first()).toHaveAttribute('aria-selected', 'true');

	await hit.click();
	await expect(page).toHaveURL(`/collections/${made.slug}`);
	await expect(palette).toHaveCount(0);
});

test('a long collection title takes two lines, a recipe without a photo its drawing', async ({
	page,
	isMobile
}) => {
	const token = uniqueToken();
	await createRecipe(page, { ...loadFixture(1), title: `${token} Suppe` });
	await createCollection(page, { title: `${token} ${'everything for winter '.repeat(5)}`.trim() });
	const palette = await find(page, isMobile, token);
	const title = palette
		.getByRole('group', { name: 'Collections' })
		.getByText(/everything for winter/)
		.first();
	await expect(title).toBeVisible();
	await expect
		.poll(() =>
			title.evaluate((el) =>
				Math.round(el.clientHeight / parseFloat(getComputedStyle(el).lineHeight))
			)
		)
		.toBe(2);
	const recipe = palette.getByRole('option', { name: `${token} Suppe` });
	await expect(recipe.locator('[data-motif]')).toBeVisible();
});

test('Enter opens a collection when no recipe matches', async ({ page, isMobile }) => {
	const token = uniqueToken();
	const made = await createCollection(page, { title: `${token} Allein` });
	const palette = await find(page, isMobile, token);
	const hit = palette.getByRole('option', { name: `${token} Allein` });
	await expect(hit).toHaveAttribute('aria-selected', 'true');
	await expect(palette.getByText(/^No recipes/).filter({ hasNotText: 'yet' })).toHaveCount(0);
	await expect(palette.getByRole('group', { name: 'Recipes' })).toHaveCount(0);
	await page.keyboard.press('Enter');
	await expect(page).toHaveURL(`/collections/${made.slug}`);
});

test('a search that fails leaves the other one its hits', async ({ page, isMobile }) => {
	const token = uniqueToken();
	await createRecipe(page, { ...loadFixture(1), title: `${token} Suppe` });
	await createCollection(page, { title: `${token} Suppen` });
	await page.route(RECIPES, (route) => route.fulfill({ status: 500 }));
	const palette = await find(page, isMobile, token);
	await expect(palette.getByRole('option', { name: `${token} Suppen` })).toBeVisible();
	await expect(palette.getByText('Recipes could not be loaded.')).toBeVisible();

	await page.unroute(RECIPES);
	await page.route(COLLECTIONS, (route) => route.fulfill({ status: 500 }));
	await palette.getByRole('combobox').fill(`${token} Suppe`);
	await expect(palette.getByRole('option', { name: `${token} Suppe`, exact: true })).toBeVisible();
	await expect(palette.getByText('The collections could not be loaded.')).toBeVisible();
	await expect(palette.getByText('Recipes could not be loaded.')).toHaveCount(0);
});

test('the palette starts a new collection', async ({ page, isMobile }) => {
	const palette = await find(page, isMobile, '');
	await expect(palette.getByRole('group', { name: 'Collections' })).toHaveCount(0);
	await palette.getByRole('option', { name: 'New collection' }).click();
	await expect(page).toHaveURL('/collections/new');
});

/** Holds a list's answers until the returned function is called. */
async function hold(page: Page, url: string) {
	let release = () => {};
	const held = new Promise<void>((resolve) => (release = resolve));
	await page.route(url, async (route) => {
		await held;
		await route.continue().catch(() => {});
	});
	return release;
}

for (const late of ['collections', 'recipes']) {
	test(`a row the reader went to stays theirs as the ${late} arrive`, async ({
		page,
		isMobile
	}) => {
		const token = uniqueToken();
		for (const n of [1, 2, 3]) {
			await createRecipe(page, { ...loadFixture(1), title: `${token} Suppe ${n}` });
			await createCollection(page, { title: `${token} Suppen ${n}` });
		}
		const release = await hold(page, late === 'recipes' ? RECIPES : COLLECTIONS);
		const palette = await find(page, isMobile, token);
		const [early, other] =
			late === 'recipes' ? ['Collections', 'Recipes'] : ['Recipes', 'Collections'];
		const rows = answers(palette, early);
		await expect(rows.nth(2)).toBeVisible();
		const target = rows.filter({ hasText: / 2/ });
		// Counted over all rows: "All results" may stand above them.
		const options = palette.getByRole('option');
		await expect(options.first()).toHaveAttribute('aria-selected', 'true');
		const place = await options.evaluateAll((all) =>
			all.findIndex((row) => row.querySelector('b') && / 2/.test(row.textContent!))
		);
		for (let i = 1; i <= place; i++) {
			await page.keyboard.press('ArrowDown');
			await expect(options.nth(i)).toHaveAttribute('aria-selected', 'true');
		}
		await expect(target).toHaveAttribute('aria-selected', 'true');
		release();
		await expect(answers(palette, other).nth(2)).toBeVisible();
		await expect(target).toHaveAttribute('aria-selected', 'true');
		await page.keyboard.press('Enter');
		await expect(page).toHaveURL(late === 'recipes' ? /\/collections\// : /\/recipes\//);
		await expect(page.getByRole('heading', { level: 1 })).toContainText(`${token} Suppe`);
		await expect(page.getByRole('heading', { level: 1 })).toContainText('2');
	});
}

test('Enter ahead of the answer opens the first hit of the new text', async ({
	page,
	isMobile
}) => {
	const token = uniqueToken();
	await createRecipe(page, { ...loadFixture(1), title: `${token} Suppe` });
	await createRecipe(page, { ...loadFixture(1), title: `${token} Klopse` });
	const palette = await find(page, isMobile, `${token} Suppe`);
	const old = palette.getByRole('option', { name: `${token} Suppe`, exact: true });
	await expect(old).toHaveAttribute('aria-selected', 'true');
	const release = await hold(page, RECIPES);
	await palette.getByRole('combobox').fill(`${token} Klopse`);
	await page.keyboard.press('Enter');
	// The row of the text before is still the first, and stays closed: opened,
	// it would be the recipe below.
	await expect(old).toBeVisible();
	release();
	await expect(page.getByRole('heading', { level: 1 })).toHaveText(`${token} Klopse`);
	await expect(palette).toHaveCount(0);
});

for (const [what, then] of [
	['a changed text', (page: Page) => page.keyboard.type('se')],
	['an arrow key', (page: Page) => page.keyboard.press('ArrowDown')]
] as const) {
	test(`${what} takes back an Enter ahead of the answer`, async ({ page, isMobile }) => {
		const token = uniqueToken();
		await createRecipe(page, { ...loadFixture(1), title: `${token} Suppe` });
		await createRecipe(page, { ...loadFixture(1), title: `${token} Klopse` });
		const palette = await find(page, isMobile, `${token} Suppe`);
		await expect(
			palette.getByRole('option', { name: `${token} Suppe`, exact: true })
		).toBeVisible();
		const release = await hold(page, RECIPES);
		await palette.getByRole('combobox').fill(`${token} Klop`);
		await page.keyboard.press('Enter');
		await then(page);
		release();
		await expect(answers(palette, 'Recipes').filter({ hasText: `${token} Klopse` })).toBeVisible();
		await expect(palette).toBeVisible();
		// Still open to close, over the page it was opened on.
		await page.keyboard.press('Escape');
		await expect(palette).toHaveCount(0);
		await expect(page).toHaveURL('/');
	});
}

test('Enter ahead of an answer that finds nothing opens nothing', async ({ page, isMobile }) => {
	const token = uniqueToken();
	await createCollection(page, { title: `${token} Suppen` });
	const palette = await find(page, isMobile, token);
	await expect(palette.getByRole('option', { name: `${token} Suppen` })).toBeVisible();
	const release = await hold(page, COLLECTIONS);
	const answered = page.waitForResponse((r) => r.url().includes('/api/v1/recipes?'));
	await palette.getByRole('combobox').fill(`${token} xyz`);
	await answered;
	await expect(palette.getByRole('group', { name: 'Recipes' })).toHaveCount(0);
	await page.keyboard.press('Enter');
	await expect(palette).toBeVisible();
	release();
	await expect(palette.getByText('No recipes or collections found')).toBeVisible();
	await page.keyboard.press('Escape');
	await expect(palette).toHaveCount(0);
	await expect(page).toHaveURL('/');
});

test('Enter on "All results" waits for no answer', async ({ page, isMobile }) => {
	const token = uniqueToken();
	const palette = await find(page, isMobile, `${token} xyz`);
	await expect(palette.getByText('No recipes or collections found')).toBeVisible();
	const release = await hold(page, RECIPES);
	await palette.getByRole('combobox').fill(token);
	await expect(palette.getByRole('option', { name: `All results for “${token}”` })).toHaveAttribute(
		'aria-selected',
		'true'
	);
	await page.keyboard.press('Enter');
	await expect(page).toHaveURL(`/?q=${token}`);
	await expect(palette).toHaveCount(0);
	release();
});

test('a collection is in sight under many recipes, its hit marked', async ({ page, isMobile }) => {
	if (!isMobile) await page.setViewportSize({ width: 1280, height: 800 });
	const token = uniqueToken();
	for (let i = 0; i < 9; i++) {
		await createRecipe(page, { ...loadFixture(1), title: `Suppe ${i} ${token}` });
	}
	await createCollection(page, { title: `Suppen ${token}` });
	await createCollection(
		page,
		{ title: 'Winter', description: `Heißes ${token}` },
		{ verbatim: true }
	);
	const palette = await find(page, isMobile, token);
	const recipes = palette.getByRole('group', { name: 'Recipes' }).getByRole('option');
	const collections = palette.getByRole('group', { name: 'Collections' }).getByRole('option');
	const titled = collections.filter({ hasText: `Suppen ${token}` });
	const described = collections.filter({ hasText: 'Winter' });
	await expect(titled.locator('b')).toHaveText(token);
	await expect(described).toBeVisible();
	await expect(described.locator('b')).toHaveCount(0);
	// Five recipes and "All results".
	await expect(answers(palette, 'Recipes')).toHaveCount(5);
	await expect(recipes).toHaveCount(6);
	await expect(collections.first()).toBeInViewport({ ratio: 1 });
	// Clear of the fade at the list's foot too.
	await expect
		.poll(() =>
			collections.first().evaluate((row) => {
				const list = row.closest('[data-command-list]')!;
				return list.getBoundingClientRect().bottom - row.getBoundingClientRect().bottom;
			})
		)
		.toBeGreaterThanOrEqual(40);
});

test('without a collection the palette shows eight recipes', async ({ page, isMobile }) => {
	const token = uniqueToken();
	for (let i = 0; i < 9; i++) {
		await createRecipe(page, { ...loadFixture(1), title: `Suppe ${i} ${token}` });
	}
	const palette = await find(page, isMobile, token);
	await expect(answers(palette, 'Recipes')).toHaveCount(8);
	await expect(palette.getByRole('option', { name: /^All results/ })).toBeVisible();
});

test('a recipe the reader went to stays as the collections arrive', async ({ page, isMobile }) => {
	const token = uniqueToken();
	for (let i = 0; i < 8; i++) {
		await createRecipe(page, { ...loadFixture(1), title: `Suppe ${i} ${token}` });
	}
	await createCollection(page, { title: `Suppen ${token}` });
	const release = await hold(page, COLLECTIONS);
	const palette = await find(page, isMobile, token);
	const recipes = answers(palette, 'Recipes');
	await expect(recipes).toHaveCount(8);
	await expect(recipes.first()).toHaveAttribute('aria-selected', 'true');
	for (let i = 0; i < 6; i++) await page.keyboard.press('ArrowDown');
	const seventh = recipes.nth(6);
	await expect(seventh).toHaveAttribute('aria-selected', 'true');
	release();
	await expect(palette.getByRole('option', { name: `Suppen ${token}` })).toBeAttached();
	await expect(seventh).toHaveAttribute('aria-selected', 'true');
});

test('the palette opens on its first row again', async ({ page, isMobile }) => {
	const palette = await find(page, isMobile, '');
	const first = palette.getByRole('option').first();
	await expect(palette.getByRole('group', { name: 'Recipes' }).getByRole('option')).not.toHaveCount(
		0
	);
	await expect(first).toHaveAttribute('aria-selected', 'true');
	await page.keyboard.press('ArrowUp');
	await expect(palette.getByRole('option', { name: 'Settings' })).toHaveAttribute(
		'aria-selected',
		'true'
	);
	await page.keyboard.press('Escape');
	await expect(palette).toHaveCount(0);
	const release = await hold(page, RECIPES);
	await find(page, isMobile, '');
	await expect(palette.getByRole('option', { name: 'Settings' })).toHaveAttribute(
		'aria-selected',
		'false'
	);
	await page.keyboard.press('Enter');
	await expect(palette).toBeVisible();
	release();
	await expect(palette.getByRole('group', { name: 'Recipes' })).toBeVisible();
	await expect(first).toHaveAttribute('aria-selected', 'true');
});

test('more collections than the palette shows are one row away', async ({ page, isMobile }) => {
	const token = uniqueToken();
	for (let i = 0; i < 9; i++) await createCollection(page, { title: `${token} ${i}` });
	const palette = await find(page, isMobile, token);
	const rows = palette.getByRole('group', { name: 'Collections' }).getByRole('option');
	await expect(rows).toHaveCount(9);
	await rows.filter({ hasText: `All collections for “${token}”` }).click();
	await expect(page).toHaveURL(`/?scope=collections&q=${token}`);
	await expect(page.locator('main article.collection-card')).toHaveCount(9);
});

test(
	'the list ends within a row at every window height',
	{ tag: '@desktop-only' },
	async ({ page, isMobile }) => {
		const token = uniqueToken();
		await createRecipe(page, { ...loadFixture(1), title: `${token} Soup` });
		for (let i = 0; i < 5; i++) await createCollection(page, { title: `${token} Soups ${i}` });
		const palette = await find(page, isMobile, token);
		await expect(
			palette.getByRole('group', { name: 'Collections' }).getByRole('option').nth(4)
		).toBeAttached();
		// How far the last row that shows reaches past the list's foot: between
		// two rows the fade has nothing to show, and nothing says it scrolls.
		const past = () =>
			palette.locator('[data-command-list]').evaluate((list) => {
				const foot = list.getBoundingClientRect().bottom;
				const rows = [...list.querySelectorAll('[data-command-item]')].map((row) =>
					row.getBoundingClientRect()
				);
				return rows.findLast((row) => row.top + 36 <= foot)!.bottom - foot;
			});
		// 60% of the height: 72px of list, more than a row and its gap.
		for (let height = 640; height <= 760; height += 15) {
			await page.setViewportSize({ width: 1280, height });
			await expect.poll(past, `at ${height}px`).toBeGreaterThan(0);
		}
	}
);
