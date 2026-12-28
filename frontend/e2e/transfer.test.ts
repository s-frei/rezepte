import { readFileSync } from 'node:fs';
import type { Locator, Page } from '@playwright/test';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import type { Recipe, RecipeInput } from '../src/lib/api/recipes';
import type { PdfRequest } from '../src/lib/recipe/pdf-document';
import { tintFor } from '../src/lib/recipe/placeholder';
import {
	createCollection,
	createRecipe,
	createUser,
	expect,
	frames,
	liveToasts,
	loadFixture,
	openImport,
	signInAs,
	stopClock,
	test,
	tinyPng,
	uniqueToken,
	uploadImage,
	visit
} from './helpers';

// Export and zip import are an admin's.
test.use({ account: 'admin' });

test('an exported recipe comes back with its photos after an import', async ({ page }) => {
	const title = `Transfer ${uniqueToken()}`;
	const recipe = await createRecipe(page, { ...loadFixture(0), title });
	await uploadImage(page, recipe.id, tinyPng([180, 83, 9]));
	await uploadImage(page, recipe.id, tinyPng([127, 176, 105]));

	await page.goto('/settings/transfer');
	await page.getByRole('searchbox').fill(title);
	await page.getByRole('checkbox', { name: title }).check();
	const downloading = page.waitForEvent('download');
	await page.getByRole('button', { name: 'Export .zip', exact: true }).click();
	const file = await (await downloading).path();

	const deleted = await page.request.delete(`/api/v1/recipes/${recipe.id}`);
	expect(deleted.ok()).toBeTruthy();
	await page.reload();

	await page.getByLabel('Choose a file', { exact: true }).setInputFiles(file);
	await expect(page.getByRole('checkbox', { name: title })).toBeChecked();
	await page.getByRole('button', { name: 'Import 1 recipe', exact: true }).click();
	await expect(page.getByText('✓ Imported', { exact: true })).toBeVisible();

	const res = await page.request.get(`/api/v1/recipes?q=${encodeURIComponent(title)}`);
	const { items } = await res.json();
	expect(items).toHaveLength(1);
	expect(items[0].imageCount).toBe(2);
});

test('a long list on the export slip fades out where it goes on', async ({ page }) => {
	const token = uniqueToken();
	await Promise.all(
		Array.from({ length: 12 }, (_, i) =>
			createRecipe(page, { ...loadFixture(i % 3), title: `F${i} ${token}` })
		)
	);
	await page.setViewportSize({ width: 390, height: 780 });
	await page.goto('/settings/transfer');
	await page.getByRole('searchbox').fill(token);
	const rows = page.getByRole('listitem').filter({ hasText: token });
	await expect(rows).toHaveCount(12);
	const list = rows.first().locator('xpath=..');
	const fades = list.locator('xpath=..');
	await expect(fades).toHaveAttribute('data-below');
	await expect(fades).not.toHaveAttribute('data-above');
	await list.evaluate((el) => (el.scrollTop = el.scrollHeight));
	await expect(fades).toHaveAttribute('data-above');
	await expect(fades).not.toHaveAttribute('data-below');
});

test('the export slip counts the ticked recipes in its stamp', async ({ page }) => {
	const token = uniqueToken();
	const titles = [`Stamp A ${token}`, `Stamp B ${token}`];
	for (const [i, title] of titles.entries()) await createRecipe(page, { ...loadFixture(i), title });
	await visit(page, '/settings/transfer', page.getByText('Nothing selected', { exact: true }));
	await page.getByRole('searchbox').fill(token);
	for (const title of titles) await page.getByRole('checkbox', { name: title }).check();
	await expect(page.getByText('Selected · 2 recipes', { exact: true })).toBeVisible();
});

/**
 * Recipes a, b, c and two collections, K holding all three and L only c,
 * opened on the Export card with a and b ticked through the search.
 */
async function exportWithCollections(page: Page) {
	const token = uniqueToken();
	const [a, b, c] = await Promise.all(
		['A', 'B', 'C'].map((t, i) => createRecipe(page, { ...loadFixture(i), title: `${t} ${token}` }))
	);
	const k = await createCollection(page, {
		title: `K ${token}`,
		recipeIds: [a.id, b.id, c.id]
	});
	const l = await createCollection(page, { title: `L ${token}`, recipeIds: [c.id] });
	await page.goto('/settings/transfer');
	await page.getByRole('searchbox').fill(token);
	await page.getByRole('checkbox', { name: a.title }).check();
	await page.getByRole('checkbox', { name: b.title }).check();
	return { a, b, c, k, l };
}

/** The slip's row of a collection or recipe, found by its title. */
const rowOf = (page: Page, title: string, within: Page | Locator = page) =>
	within
		.getByRole('listitem')
		.filter({ has: page.getByRole('checkbox', { name: title, exact: true }) });

test('the export offers the collections of the ticked recipes', async ({ page }) => {
	const { k, l } = await exportWithCollections(page);
	await expect(page.getByRole('heading', { name: /^Collections ·/ })).toBeVisible();
	await expect(page.getByRole('list', { name: /^Collections ·/ })).toBeVisible();
	await expect(page.getByRole('checkbox', { name: k.title, exact: true })).toBeChecked();
	await expect(rowOf(page, k.title).getByRole('button', { name: '2 of 3 recipes' })).toBeVisible();
	await expect(page.getByRole('checkbox', { name: l.title, exact: true })).not.toBeChecked();
	await expect(rowOf(page, l.title).getByRole('button', { name: '1 recipe' })).toBeVisible();
	// L is the newer one, yet K leads, having a ticked recipe; unticking K
	// itself moves nothing.
	const rows = page
		.getByRole('list', { name: /^Collections ·/ })
		.getByRole('listitem')
		.filter({ hasText: k.title.slice(2) });
	await expect(rows).toContainText([k.title, l.title]);
	await page.getByRole('checkbox', { name: k.title, exact: true }).uncheck();
	await expect(rows).toContainText([k.title, l.title]);
});

test('ticking a collection ticks its recipes and exports both', async ({ page }) => {
	const token = uniqueToken();
	const [a, b, c] = await Promise.all(
		['A', 'B', 'C'].map((t, i) => createRecipe(page, { ...loadFixture(i), title: `${t} ${token}` }))
	);
	const k = await createCollection(page, { title: `K ${token}`, recipeIds: [b.id, a.id] });
	const l = await createCollection(page, { title: `L ${token}`, recipeIds: [a.id, c.id] });
	await page.goto('/settings/transfer');
	// Nothing is ticked, and the search hides the recipes: both change nothing.
	await page.getByRole('searchbox').fill('no such recipe');
	await expect(page.getByText('Nothing selected', { exact: true })).toBeVisible();
	const box = page.getByRole('checkbox', { name: k.title, exact: true });
	await box.check();
	await expect(page.getByText('Selected · 2 recipes', { exact: true })).toBeVisible();
	// L shares a recipe with K, but was not picked.
	await expect(page.getByRole('checkbox', { name: l.title, exact: true })).not.toBeChecked();

	// One recipe less, and the collection still goes with the other; ticked
	// anew it takes both.
	await page.getByRole('searchbox').fill(token);
	await page.getByRole('checkbox', { name: a.title }).uncheck();
	await expect(rowOf(page, k.title).getByRole('button', { name: '1 of 2 recipes' })).toBeVisible();
	await expect(box).toBeChecked();
	await box.uncheck();
	await box.check();
	await expect(page.getByRole('checkbox', { name: a.title })).toBeChecked();

	const sending = page.waitForRequest('**/api/v1/export');
	await page.getByRole('button', { name: 'Export .zip', exact: true }).click();
	const body = (await sending).postDataJSON();
	expect(body.recipeIds.sort()).toEqual([a.id, b.id].sort());
	expect(body.collectionIds).toEqual([k.id]);

	// Cleared, a recipe brings its collections along as at the start.
	await page.getByRole('button', { name: 'Clear', exact: true }).click();
	await expect(page.getByText('Nothing selected', { exact: true })).toBeVisible();
	await page.getByRole('checkbox', { name: a.title }).check();
	await expect(page.getByRole('checkbox', { name: l.title, exact: true })).toBeChecked();
});

/** Recipes a, b, c with A holding a and b, B holding b and c, and D holding c, none ticked. */
async function overlapping(page: Page) {
	const token = uniqueToken();
	const [a, b, c] = await Promise.all(
		['a', 'b', 'c'].map((t, i) => createRecipe(page, { ...loadFixture(i), title: `${t} ${token}` }))
	);
	const make = (title: string, recipeIds: string[]) =>
		createCollection(page, { title: `${title} ${token}`, recipeIds });
	const A = await make('A', [a.id, b.id]);
	const B = await make('B', [b.id, c.id]);
	const D = await make('D', [c.id]);
	await page.goto('/settings/transfer');
	await page.getByRole('searchbox').fill(token);
	const box = (of: { title: string }) =>
		page.getByRole('checkbox', { name: of.title, exact: true });
	const sent = async () => {
		const sending = page.waitForRequest('**/api/v1/export');
		await page.getByRole('button', { name: 'Export .zip', exact: true }).click();
		return (await sending).postDataJSON().collectionIds.sort();
	};
	return { c, A, B, D, box, sent };
}

test('Tick all after ticking a collection takes every collection along', async ({ page }) => {
	const { A, B, D, box, sent } = await overlapping(page);
	await box(A).check();
	await expect(box(B)).not.toBeChecked();
	await page.getByRole('button', { name: 'Tick all', exact: true }).click();
	await expect(box(B)).toBeChecked();
	expect(await sent()).toEqual([A.id, B.id, D.id].sort());
});

test('a recipe ticked after a collection brings its own along, but none unticked', async ({
	page
}) => {
	const { c, A, B, D, box, sent } = await overlapping(page);
	await box(A).check();
	await expect(box(D)).not.toBeChecked();
	await box(c).check();
	await expect(box(B)).toBeChecked();
	await expect(box(D)).toBeChecked();
	// One the user unticked stays behind, whatever is ticked after it.
	await box(B).uncheck();
	await box(A).uncheck();
	await box(A).check();
	await page.getByRole('button', { name: 'Tick all', exact: true }).click();
	await expect(box(B)).not.toBeChecked();
	expect(await sent()).toEqual([A.id, D.id].sort());
});

test('unticking a collection leaves its recipes ticked', async ({ page }) => {
	const a = await createRecipe(page, { ...loadFixture(0), title: `A ${uniqueToken()}` });
	const k = await createCollection(page, { title: `K ${a.title}`, recipeIds: [a.id] });
	await page.goto('/settings/transfer');
	// Found by the search: the list mounts its first rows only.
	await page.getByRole('searchbox').fill(a.title);
	const box = page.getByRole('checkbox', { name: k.title, exact: true });
	await box.check();
	await box.uncheck();
	await expect(page.getByRole('checkbox', { name: a.title, exact: true })).toBeChecked();
	const sending = page.waitForRequest('**/api/v1/export');
	await page.getByRole('button', { name: 'Export .zip', exact: true }).click();
	expect((await sending).postDataJSON()).toEqual({ recipeIds: [a.id], collectionIds: [] });
});

test('a collection ticked in the list stays where it is', async ({ page }) => {
	const token = uniqueToken();
	const a = await createRecipe(page, { ...loadFixture(0), title: `A ${token}` });
	const b = await createRecipe(page, { ...loadFixture(1), title: `B ${token}` });
	const old = await createCollection(page, { title: `Old ${token}`, recipeIds: [a.id] });
	const young = await createCollection(page, { title: `Young ${token}`, recipeIds: [b.id] });
	await page.goto('/settings/transfer');
	const rows = page
		.getByRole('list', { name: /^Collections ·/ })
		.getByRole('listitem')
		.filter({ hasText: token });
	await expect(rows).toContainText([young.title, old.title]);
	await page.getByRole('checkbox', { name: old.title, exact: true }).check();
	await expect(page.getByText('Selected · 1 recipe', { exact: true })).toBeVisible();
	await frames(page);
	expect(await rows.allInnerTexts()).toEqual([
		expect.stringContaining(young.title),
		expect.stringContaining(old.title)
	]);
});

test('a click beside the title ticks the row, one on its count does not', async ({ page }) => {
	const { a, k } = await exportWithCollections(page);
	const recipe = page.getByRole('checkbox', { name: a.title });
	await expect(recipe).toBeChecked();
	const row = rowOf(page, a.title);
	const { height } = (await row.boundingBox())!;
	await row.click({ position: { x: 200, y: height - 12 } });
	await expect(recipe).not.toBeChecked();
	const collection = page.getByRole('checkbox', { name: k.title, exact: true });
	await rowOf(page, k.title).getByRole('button', { name: '1 of 3 recipes' }).click();
	await expect(page.getByRole('dialog', { name: k.title })).toBeVisible();
	await page.keyboard.press('Escape');
	await expect(collection).toBeChecked();
});

test("a collection's count opens its recipes", async ({ page }) => {
	const { a, b, c, k } = await exportWithCollections(page);
	await rowOf(page, k.title).getByRole('button', { name: '2 of 3 recipes' }).click();
	const dialog = page.getByRole('dialog', { name: k.title });
	await expect(dialog.getByText('2 of 3 recipes come along')).toBeVisible();
	await expect(dialog.getByRole('listitem')).toHaveText([
		a.title,
		b.title,
		`${c.title} not ticked`
	]);
});

test("a long word in a collection's list title wraps inside the phone's sheet", async ({
	page
}) => {
	const { id, title } = await createRecipe(page, {
		...loadFixture(0),
		title: `R ${uniqueToken()}`
	});
	const k = await createCollection(page, {
		title: `Kindergeburtstagsüberraschungen${uniqueToken()}`,
		recipeIds: [id]
	});
	await page.setViewportSize({ width: 320, height: 640 });
	await page.goto('/settings/transfer');
	await page.getByRole('searchbox').fill(title);
	await page.getByRole('checkbox', { name: title }).check();
	await rowOf(page, k.title).getByRole('button', { name: '1 recipe' }).click();
	const heading = page.getByRole('dialog').getByRole('heading', { name: k.title });
	await expect(heading).toBeVisible();
	await expect
		.poll(() => heading.evaluate((el) => el.scrollWidth - el.clientWidth))
		.toBeLessThanOrEqual(0);
});

test('the export sends the ticked collections', async ({ page }) => {
	const { a, b, k } = await exportWithCollections(page);
	const request = page.waitForRequest('**/api/v1/export');
	const downloading = page.waitForEvent('download');
	await page.getByRole('button', { name: 'Export .zip', exact: true }).click();
	expect((await request).postDataJSON().collectionIds).toEqual([k.id]);
	const zip = unzipSync(readFileSync(await (await downloading).path()));
	const file = JSON.parse(new TextDecoder().decode(zip['collections.json']));
	expect(file.collections).toHaveLength(1);
	expect(file.collections[0]).toMatchObject({ title: k.title, recipes: [a.slug, b.slug] });
});

test('an unticked collection stays out of the file while its recipes go', async ({ page }) => {
	const { a, b, k } = await exportWithCollections(page);
	await page.getByRole('checkbox', { name: k.title, exact: true }).uncheck();
	const request = page.waitForRequest('**/api/v1/export');
	const downloading = page.waitForEvent('download');
	await page.getByRole('button', { name: 'Export .zip', exact: true }).click();
	expect((await request).postDataJSON().collectionIds).toEqual([]);
	const zip = unzipSync(readFileSync(await (await downloading).path()));
	expect(Object.keys(zip)).not.toContain('collections.json');
	expect(Object.keys(zip)).toEqual(
		expect.arrayContaining([`${a.slug}/recipe.json`, `${b.slug}/recipe.json`])
	);
});

test('an export whose collections did not load says it goes without them', async ({ page }) => {
	let broken = true;
	await page.route('**/api/v1/collections?*', (route) =>
		broken ? route.fulfill({ status: 500, json: {} }) : route.continue()
	);
	const token = uniqueToken();
	const a = await createRecipe(page, { ...loadFixture(0), title: `A ${token}` });
	const k = await createCollection(page, { title: `K ${token}`, recipeIds: [a.id] });
	await page.goto('/settings/transfer');
	await page.getByRole('searchbox').fill(token);
	await page.getByRole('checkbox', { name: a.title }).check();
	const line = page.getByText(/^The collections could not be loaded\./);
	await expect(line).toBeVisible();
	const request = page.waitForRequest('**/api/v1/export');
	await page.getByRole('button', { name: 'Export .zip', exact: true }).click();
	expect((await request).postDataJSON().collectionIds).toEqual([]);
	broken = false;
	await page.getByRole('button', { name: 'Try again', exact: true }).click();
	await expect(page.getByRole('checkbox', { name: k.title, exact: true })).toBeChecked();
	await expect(line).toHaveCount(0);
});

test('an export names a collection deleted meanwhile and goes without it', async ({ page }) => {
	await page.clock.install();
	const { a, b, k } = await exportWithCollections(page);
	expect((await page.request.delete(`/api/v1/collections/${k.id}`)).ok()).toBe(true);
	await stopClock(page);
	await page.getByRole('button', { name: 'Export .zip', exact: true }).click();
	await expect(
		page.getByText(`The collection “${k.title}” no longer exists. Export again to go without it.`)
	).toBeVisible();
	await page.clock.resume();
	await expect(page.getByRole('checkbox', { name: k.title, exact: true })).toHaveCount(0);
	const request = page.waitForRequest('**/api/v1/export');
	const downloading = page.waitForEvent('download');
	await page.getByRole('button', { name: 'Export .zip', exact: true }).click();
	const sent = (await request).postDataJSON();
	expect(sent.collectionIds).toEqual([]);
	expect(sent.recipeIds.sort()).toEqual([a.id, b.id].sort());
	await downloading;
});

test('an export carries the first 100 collections and says so', async ({ page }) => {
	const a = await createRecipe(page, { ...loadFixture(0), title: `A ${uniqueToken()}` });
	await page.route('**/api/v1/collections?*', async (route) => {
		const n = Number(new URL(route.request().url()).searchParams.get('page'));
		const items = Array.from({ length: n === 1 ? 100 : 1 }, (_, i) => ({
			id: `c${n}-${i}`,
			slug: `c${n}-${i}`,
			title: `C ${n}-${i}`,
			picture: null,
			recipeIds: [a.id]
		}));
		await route.fulfill({ json: { items, page: n, limit: 100, total: 101 } });
	});
	await page.route('**/api/v1/export', (route) => route.fulfill({ status: 500, json: {} }));
	await page.goto('/settings/transfer');
	await page.getByRole('searchbox').fill(a.title);
	await page.getByRole('checkbox', { name: a.title }).check();
	await expect(
		page.getByText('At most 100 collections at once; the first 100 go along.', { exact: true })
	).toBeVisible();
	await expect(page.getByText('Collections · 100 of 101', { exact: true })).toBeVisible();
	const request = page.waitForRequest('**/api/v1/export');
	await page.getByRole('button', { name: 'Export .zip', exact: true }).click();
	expect((await request).postDataJSON().collectionIds).toHaveLength(100);
	await page.getByRole('checkbox', { name: 'C 1-0', exact: true }).uncheck();
	await expect(page.getByText(/^At most 100 collections/)).toHaveCount(0);
});

test('the export waits for the collections before it can start', async ({ page }) => {
	let release!: () => void;
	const held = new Promise<void>((resolve) => (release = resolve));
	await page.route('**/api/v1/collections?*', async (route) => {
		await held;
		await route.continue();
	});
	const a = await createRecipe(page, { ...loadFixture(0), title: `A ${uniqueToken()}` });
	await page.goto('/settings/transfer');
	await page.getByRole('searchbox').fill(a.title);
	await page.getByRole('checkbox', { name: a.title }).check();
	await expect(page.getByText('Selected · 1 recipe', { exact: true })).toBeVisible();
	await expect(page.getByRole('button', { name: 'Export .zip', exact: true })).toBeDisabled();
	release();
	await expect(page.getByRole('button', { name: 'Export .zip', exact: true })).toBeEnabled();
});

/**
 * An archive of recipes a, b, c and collection K holding them in that order,
 * exported through the API and then deleted here, loaded into the Import card.
 * `prepare` may change the archive's entries before the file is chosen.
 */
async function importWithCollection(
	page: Page,
	{
		collections = true,
		order = [0, 1, 2],
		names = ['A', 'B', 'C'],
		prepare,
		mangle
	}: {
		collections?: boolean;
		/** K's order of a, b, c. */
		order?: number[];
		/** The recipes' titles before the token; two may be the same. */
		names?: string[];
		prepare?: (files: Record<string, Uint8Array>) => void;
		/** Changes the finished zip's bytes in place. */
		mangle?: (zip: Buffer) => void;
	} = {}
) {
	const token = uniqueToken();
	const recipes = await Promise.all(
		names.map((t, i) => createRecipe(page, { ...loadFixture(i), title: `${t} ${token}` }))
	);
	const ids = recipes.map((r) => r.id);
	const k = await createCollection(page, {
		title: `K ${token}`,
		recipeIds: order.map((i) => ids[i])
	});
	const res = await page.request.post('/api/v1/export', {
		data: { recipeIds: ids, collectionIds: collections ? [k.id] : [] }
	});
	expect(res.ok(), await res.text()).toBe(true);
	let buffer = await res.body();
	if (prepare) {
		const files = unzipSync(buffer);
		prepare(files);
		buffer = Buffer.from(zipSync(files));
	}
	mangle?.(buffer);
	for (const id of ids)
		expect((await page.request.delete(`/api/v1/recipes/${id}`)).ok()).toBe(true);
	expect((await page.request.delete(`/api/v1/collections/${k.id}`)).ok()).toBe(true);
	/** Loads the page anew and chooses the file. */
	const choose = async () => {
		await page.goto('/settings/transfer');
		await page
			.locator('#import input[type=file]')
			.setInputFiles({ name: `${token}.zip`, mimeType: 'application/zip', buffer });
	};
	await choose();
	await expect(page.getByRole('checkbox', { name: recipes[0].title })).toBeChecked();
	return {
		token,
		titles: recipes.map((r) => r.title),
		folders: recipes.map((r) => r.slug),
		k,
		choose
	};
}

/** The titles of the collections matching `token`, each with its recipes' titles in order. */
async function collectionsOf(page: Page, token: string) {
	const res = await page.request.get(`/api/v1/collections?q=${token}`);
	const { items } = (await res.json()) as { items: { id: string; title: string }[] };
	return Promise.all(
		items.map(async (c) => {
			const full = await (await page.request.get(`/api/v1/collections/${c.id}`)).json();
			return { title: c.title, recipes: full.recipes.map((r: { title: string }) => r.title) };
		})
	);
}

/** Whether a request to /import is the closing one: its zip carries created.json. */
const isClosing = (body: Buffer | null) =>
	!!body && 'created.json' in unzipSync(new Uint8Array(body));

test("an archive's collections are listed and created with the import", async ({ page }) => {
	const { token, titles, k } = await importWithCollection(page);
	await expect(page.getByText('Collections · 1', { exact: true })).toBeVisible();
	await expect(page.getByRole('checkbox', { name: k.title, exact: true })).toBeChecked();
	await expect(rowOf(page, k.title).getByRole('button', { name: '3 recipes' })).toBeVisible();
	await page.getByRole('button', { name: /^Import 3 recipes/ }).click();
	const row = rowOf(page, k.title);
	await expect(row.getByText('✓ Created')).toBeVisible();
	expect(await collectionsOf(page, token)).toEqual([{ title: k.title, recipes: titles }]);
	// In a new tab, so the outcome list stays.
	const tab = page.waitForEvent('popup');
	await row.getByRole('link', { name: `Open the collection ${k.title}` }).click();
	const opened = await tab;
	await expect(opened).toHaveURL(`/collections/${k.slug}`);
	await expect(opened.getByRole('heading', { level: 1, name: k.title })).toBeVisible();
});

test("a phone's rows keep their height through an import", async ({ page }) => {
	const { token, titles, k } = await importWithCollection(page);
	await page.setViewportSize({ width: 320, height: 640 });
	let release = () => {};
	const held = new Promise<void>((resolve) => (release = resolve));
	await page.route('**/api/v1/import', async (route) => {
		if (isClosing(route.request().postDataBuffer())) await held;
		await route.continue();
	});
	const heights = () =>
		Promise.all(
			[...titles, k.title].map((t) =>
				rowOf(page, t).evaluate((li) => Math.round(li.getBoundingClientRect().height))
			)
		);
	const row = rowOf(page, k.title);
	await expect(row.getByText('will be created')).toBeVisible();
	// A font arriving between the measures would change the heights.
	await page.evaluate(() => document.fonts.ready);
	const before = await heights();
	await page.getByRole('button', { name: /^Import 3 recipes/ }).click();
	await expect(row.getByText('Processing')).toBeVisible();
	await expect.poll(heights).toEqual(before);
	release();
	await expect(row.getByText('✓ Created')).toBeVisible();
	await expect.poll(heights).toEqual(before);
	expect(await collectionsOf(page, token)).toEqual([{ title: k.title, recipes: titles }]);
});

test("a phone's unticked collection row keeps no line for its plan", async ({ page }) => {
	const { titles, k } = await importWithCollection(page);
	await page.setViewportSize({ width: 390, height: 780 });
	const row = rowOf(page, k.title);
	const height = () => row.evaluate((li) => li.getBoundingClientRect().height);
	/** The words' middle against the row's. */
	const off = () =>
		row.evaluate((li) => {
			const middle = (r: { top: number; bottom: number }) => (r.top + r.bottom) / 2;
			const words = {
				top: li.querySelector('label > :last-child')!.getBoundingClientRect().top,
				bottom: li.querySelector('button:not([role])')!.getBoundingClientRect().bottom
			};
			return Math.abs(middle(words) - middle(li.getBoundingClientRect()));
		});
	await expect(row.getByText('will be created')).toBeVisible();
	// A font arriving between the measures would change the height.
	await page.evaluate(() => document.fonts.ready);
	const ticked = await height();
	const line = await row
		.getByRole('button', { name: k.title })
		.evaluate((el) => parseFloat(getComputedStyle(el).lineHeight));
	const box = page.getByRole('checkbox', { name: k.title, exact: true });
	await box.uncheck();
	await expect(row.getByText('will be created')).toBeHidden();
	await expect.poll(height).toBeLessThan(ticked - line / 2);
	await expect.poll(off).toBeLessThanOrEqual(3);

	for (const title of titles) await page.getByRole('checkbox', { name: title }).uncheck();
	await expect(row.getByRole('button', { name: 'no recipe ticked' })).toBeVisible();
	await expect.poll(height).toBeLessThan(ticked - line / 2);
	await expect.poll(off).toBeLessThanOrEqual(3);
});

test('an unticked collection is skipped while its recipes are imported', async ({ page }) => {
	const { token, k } = await importWithCollection(page);
	await page.getByRole('checkbox', { name: k.title, exact: true }).uncheck();
	await expect(page.getByText('Collections · 0 of 1', { exact: true })).toBeVisible();
	await page.getByRole('button', { name: 'Import 3 recipes', exact: true }).click();
	await expect(page.getByText('✓ Imported', { exact: true })).toHaveCount(3);
	const res = await page.request.get(`/api/v1/recipes?q=${token}`);
	expect((await res.json()).total).toBe(3);
	expect(await collectionsOf(page, token)).toEqual([]);
	await expect(rowOf(page, k.title).getByText(/Created|Extended|Failed/)).toHaveCount(0);
});

test('a collection with no ticked recipe cannot come along', async ({ page }) => {
	const { titles, k } = await importWithCollection(page);
	for (const title of titles) await page.getByRole('checkbox', { name: title }).uncheck();
	await expect(page.getByRole('checkbox', { name: k.title, exact: true })).toBeDisabled();
	await rowOf(page, k.title).getByRole('button', { name: 'no recipe ticked' }).click();
	await expect(page.getByRole('dialog', { name: k.title })).toBeVisible();
});

test('an import into a collection already here appends its recipes', async ({ page }) => {
	const { token, titles, k } = await importWithCollection(page);
	// The collection is here again, under its slug, holding another recipe.
	const x = await createRecipe(page, { ...loadFixture(3), title: `X ${token}` });
	const again = await createCollection(page, { title: k.title, recipeIds: [x.id] });
	expect(again.slug).toBe(k.slug);
	await page.getByRole('button', { name: /^Import 3 recipes/ }).click();
	const row = rowOf(page, k.title);
	await expect(row.getByText('✓ Extended')).toBeVisible();
	await row.getByRole('button', { name: '3 recipes' }).click();
	const dialog = page.getByRole('dialog', { name: k.title });
	await expect(dialog.getByText('3 of 3 recipes added by this import')).toBeVisible();
	expect(await collectionsOf(page, token)).toEqual([
		{ title: k.title, recipes: [x.title, ...titles] }
	]);
});

test('a recipe imported in a later run joins its collection at the end', async ({ page }) => {
	const { token, titles, folders, k } = await importWithCollection(page, { order: [2, 1, 0] });
	const [a, b, c] = titles;
	// b fails once, so the first run creates a alone and K with it.
	let failed = false;
	await page.route('**/api/v1/import', async (route) => {
		const body = route.request().postDataBuffer();
		const isB = !!body && `${folders[1]}/recipe.json` in unzipSync(new Uint8Array(body));
		if (failed || !isB) return route.continue();
		failed = true;
		await route.abort();
	});
	await page.getByRole('button', { name: /^Import 3 recipes/ }).click();
	const row = rowOf(page, k.title);
	await expect(row.getByText('✓ Created')).toBeVisible();
	expect(await collectionsOf(page, token)).toEqual([{ title: k.title, recipes: [a] }]);
	// The row and its list tell what went in, not what is still ticked.
	await row.getByRole('button', { name: '1 of 3 recipes' }).click();
	const dialog = page.getByRole('dialog', { name: k.title });
	await expect(dialog.getByText('1 of 3 recipes is in')).toBeVisible();
	await expect(dialog.getByRole('listitem')).toHaveText([
		`${c} not imported`,
		`${b} not imported`,
		a
	]);
	await page.keyboard.press('Escape');
	// Unticked for the next run, c still was not imported by this one.
	const box = page.locator('#import').getByRole('checkbox', { name: c });
	await box.uncheck();
	await row.getByRole('button', { name: '1 of 3 recipes' }).click();
	await expect(dialog.getByRole('listitem').first()).toHaveText(`${c} not imported`);
	await page.keyboard.press('Escape');
	await box.check();
	await page.getByRole('button', { name: 'Import remaining', exact: true }).click();
	await expect(row.getByText('✓ Extended')).toBeVisible();
	await row.getByRole('button', { name: ': show 3 recipes' }).click();
	await expect(dialog.getByText('3 of 3 recipes added by this import')).toBeVisible();
	expect(await collectionsOf(page, token)).toEqual([{ title: k.title, recipes: [a, c, b] }]);
});

/** Answers every closing request with `code` as the reason `slug` failed. */
async function failCollection(page: Page, k: { slug: string; title: string }, code: string) {
	await page.route('**/api/v1/import', (route) =>
		isClosing(route.request().postDataBuffer())
			? route.fulfill({
					status: 201,
					json: {
						created: [],
						collections: [
							{
								slug: k.slug,
								title: k.title,
								outcome: 'failed',
								added: 0,
								error: { location: 'collections.json: collections[0]', code, message: 'M' }
							}
						]
					}
				})
			: route.continue()
	);
}

test('a recipe here that is unticked after the run still joins its collection', async ({
	page
}) => {
	const { token, titles, folders, k, choose } = await importWithCollection(page, {
		names: ['A', 'B'],
		order: [0, 1]
	});
	const [a, b] = titles;
	await page.getByRole('checkbox', { name: k.title, exact: true }).uncheck();
	await page.getByRole('button', { name: 'Import 2 recipes', exact: true }).click();
	await expect(page.getByText('✓ Imported', { exact: true })).toHaveCount(2);

	// A is ticked for a second copy, which fails; K is created with B alone.
	await choose();
	const box = page.locator('#import').getByRole('checkbox', { name: a });
	await box.check();
	await page.route('**/api/v1/import', (route) => {
		const files = Object.keys(unzipSync(new Uint8Array(route.request().postDataBuffer()!)));
		return files[0].startsWith(`${folders[0]}/`) ? route.abort() : route.continue();
	});
	await page.getByRole('button', { name: 'Import 1 recipe and 1 collection', exact: true }).click();
	const row = rowOf(page, k.title);
	await expect(row.getByText('✓ Created')).toBeVisible();
	await expect(row.getByRole('button', { name: '1 of 2 recipes' })).toBeVisible();

	// Unticked, A joins as the recipe already here.
	await box.uncheck();
	await page.getByRole('button', { name: 'Import 1 collection', exact: true }).click();
	await expect(row.getByText('✓ Extended')).toBeVisible();
	await expect(row.getByRole('button', { name: ': show 2 recipes' })).toBeVisible();
	await expect(page.getByRole('button', { name: 'Imported', exact: true })).toBeDisabled();
	expect(await collectionsOf(page, token)).toEqual([{ title: k.title, recipes: [b, a] }]);
});

test('a collection keeps its link when a later run fails to extend it', async ({ page }) => {
	const { token, titles, k } = await importWithCollection(page);
	const [a, b, c] = titles;
	const box = page.locator('#import').getByRole('checkbox', { name: c });
	await box.uncheck();
	await page.getByRole('button', { name: /^Import 2 recipes/ }).click();
	const row = rowOf(page, k.title);
	await expect(row.getByText('✓ Created')).toBeVisible();
	await page.route('**/api/v1/import', (route) =>
		isClosing(route.request().postDataBuffer()) ? route.abort() : route.continue()
	);
	await box.check();
	await page.getByRole('button', { name: 'Import remaining', exact: true }).click();
	await expect(row.getByText('✗ Failed')).toBeVisible();
	await expect(row.getByRole('link', { name: `Open the collection ${k.title}` })).toBeVisible();
	await expect(row.getByRole('button', { name: '2 of 3 recipes' })).toBeVisible();
	await page.unroute('**/api/v1/import');
	await row.getByRole('button', { name: 'Try again' }).click();
	await expect(row.getByText('✓ Extended')).toBeVisible();
	expect(await collectionsOf(page, token)).toEqual([{ title: k.title, recipes: [a, b, c] }]);
});

test("a collection's link stands clear of a later failure's reason", async ({ page }) => {
	const { titles, k } = await importWithCollection(page);
	await page.setViewportSize({ width: 390, height: 800 });
	const box = page.locator('#import').getByRole('checkbox', { name: titles[2] });
	await box.uncheck();
	await page.getByRole('button', { name: /^Import 2 recipes/ }).click();
	const row = rowOf(page, k.title);
	await expect(row.getByText('✓ Created')).toBeVisible();
	await page.route('**/api/v1/import', (route) =>
		isClosing(route.request().postDataBuffer()) ? route.abort() : route.continue()
	);
	await box.check();
	await page.getByRole('button', { name: 'Import remaining', exact: true }).click();
	const reason = row.getByText('No connection to Rezepte.');
	await expect(reason).toBeVisible();
	await expect(row.getByRole('link', { name: `Open the collection ${k.title}` })).toBeVisible();
	// The lines as printed, not the note's box, and any other text of the row.
	const met = () =>
		row.evaluate((li) => {
			const link = li.querySelector('a')!.getBoundingClientRect();
			const texts = document.createTreeWalker(li, NodeFilter.SHOW_TEXT);
			const met: string[] = [];
			while (texts.nextNode()) {
				const range = document.createRange();
				range.selectNodeContents(texts.currentNode);
				if (getComputedStyle(texts.currentNode.parentElement!).visibility === 'hidden') continue;
				for (const line of range.getClientRects())
					if (
						line.right > link.left &&
						line.left < link.right &&
						line.bottom > link.top + 1 &&
						line.top < link.bottom - 1
					)
						met.push(texts.currentNode.textContent!);
			}
			return met;
		});
	await expect.poll(met).toEqual([]);
	await page.setViewportSize({ width: 320, height: 800 });
	await expect.poll(met).toEqual([]);
});

// At 320px the German retry fills the line, and the link goes under it.
test("a collection's link leaves the retry over it to the finger", async ({ page, owner }) => {
	const { titles, k, choose } = await importWithCollection(page);
	const username = `de-${uniqueToken()}`;
	await createUser(owner, { username, role: 'admin', locale: 'de' });
	await signInAs(page, username);
	await page.setViewportSize({ width: 320, height: 800 });
	await choose();
	const box = page.locator('#import').getByRole('checkbox', { name: titles[2] });
	await box.uncheck();
	await page
		.getByRole('button', { name: '2 Rezepte und 1 Sammlung importieren', exact: true })
		.click();
	const row = rowOf(page, k.title);
	await expect(row.getByText('✓ Angelegt')).toBeVisible();
	await page.route('**/api/v1/import', (route) =>
		isClosing(route.request().postDataBuffer()) ? route.abort() : route.continue()
	);
	await box.check();
	await page.getByRole('button', { name: 'Restliche importieren', exact: true }).click();
	const retry = row.getByRole('button', { name: 'Erneut versuchen' });
	await expect(retry).toBeVisible();
	await expect(row.getByRole('link')).toBeVisible();
	// Every point of the printed words belongs to the button.
	const lost = () =>
		retry.evaluate((button) => {
			button.scrollIntoView({ block: 'center' });
			const range = document.createRange();
			range.selectNodeContents(button);
			const { left, right, top, bottom } = range.getBoundingClientRect();
			let lost = 0;
			for (let x = left + 1; x < right; x += 2)
				for (let y = top + 1; y < bottom; y += 2)
					if (!button.contains(document.elementFromPoint(x, y))) lost++;
			return lost;
		});
	await expect.poll(lost).toBe(0);
});

test('a full collection offers no second try', async ({ page }) => {
	const { k } = await importWithCollection(page);
	await failCollection(page, k, 'too_many');
	await page.getByRole('button', { name: /^Import 3 recipes/ }).click();
	const row = rowOf(page, k.title);
	await expect(row.getByText(`“${k.title}” is full.`)).toBeVisible();
	await expect(row.getByRole('button', { name: 'Try again' })).toHaveCount(0);
	await expect(page.getByRole('button', { name: 'Import remaining', exact: true })).toBeDisabled();
});

test('a collection ticked after the import is created on its own', async ({ page }) => {
	const { token, titles, k } = await importWithCollection(page);
	const box = page.getByRole('checkbox', { name: k.title, exact: true });
	await box.uncheck();
	await page.getByRole('button', { name: 'Import 3 recipes', exact: true }).click();
	await expect(page.getByText('✓ Imported', { exact: true })).toHaveCount(3);
	const button = page.getByRole('button', { name: 'Import remaining', exact: true });
	await expect(button).toBeDisabled();
	await box.check();
	await button.click();
	await expect(rowOf(page, k.title).getByText('✓ Created')).toBeVisible();
	expect(await collectionsOf(page, token)).toEqual([{ title: k.title, recipes: titles }]);
	const res = await page.request.get(`/api/v1/recipes?q=${token}`);
	expect((await res.json()).total).toBe(3);
});

test('the same file again after an interrupted import creates the collection', async ({ page }) => {
	const { token, titles, k, choose } = await importWithCollection(page, { order: [2, 0, 1] });
	const [a, b, c] = titles;
	await page.route('**/api/v1/import', (route) =>
		isClosing(route.request().postDataBuffer()) ? route.abort() : route.continue()
	);
	await page.getByRole('button', { name: /^Import 3 recipes/ }).click();
	await expect(rowOf(page, k.title).getByText('✗ Failed')).toBeVisible();
	expect(await collectionsOf(page, token)).toEqual([]);
	await page.unroute('**/api/v1/import');

	await choose();
	// The Export card lists K as well, once it is here.
	const row = rowOf(page, k.title, page.locator('#import'));
	await expect(page.locator('#import').getByRole('checkbox', { name: a })).not.toBeChecked();
	await expect(page.getByRole('checkbox', { name: k.title, exact: true })).toBeChecked();
	await row.getByRole('button', { name: '3 recipes · will be created' }).click();
	const dialog = page.getByRole('dialog', { name: k.title });
	await expect(dialog.getByRole('listitem')).toHaveText([
		`${c} already here`,
		`${a} already here`,
		`${b} already here`
	]);
	await page.keyboard.press('Escape');
	await page.getByRole('button', { name: 'Import 1 collection', exact: true }).click();
	await expect(row.getByText('✓ Created')).toBeVisible();
	expect(await collectionsOf(page, token)).toEqual([{ title: k.title, recipes: [c, a, b] }]);

	// Nothing is left, and the button says so rather than "Import 0 recipes".
	await expect(page.getByRole('button', { name: 'Imported', exact: true })).toBeDisabled();
});

/** A file with collection K of `c, a, b` imported whole, ready to be chosen again. */
async function importedWhole(page: Page) {
	const { token, titles, k, choose } = await importWithCollection(page, { order: [2, 0, 1] });
	const row = rowOf(page, k.title, page.locator('#import'));
	await page.getByRole('button', { name: /^Import 3 recipes/ }).click();
	await expect(row.getByText('✓ Created')).toBeVisible();
	return { token, titles, k, choose, row };
}

test('the same file again after a whole import adds only what is ticked', async ({ page }) => {
	const { token, titles, k, choose, row } = await importedWhole(page);
	const [a, b, c] = titles;
	const dialog = page.getByRole('dialog', { name: k.title });
	// Nothing is left to do, so nothing is ticked and nothing counts.
	await choose();
	await expect(row.getByRole('button', { name: '3 recipes · nothing new' })).toBeVisible();
	await expect(row.getByText('already here')).toBeVisible();
	const tick = row.getByRole('checkbox', { name: k.title, exact: true });
	await expect(tick).not.toBeChecked();
	await expect(page.getByRole('button', { name: 'Import 0 recipes', exact: true })).toBeDisabled();
	// Ticked by hand it runs, and the row says that nothing was added.
	await tick.check();
	await page.getByRole('button', { name: 'Import 1 collection', exact: true }).click();
	await expect(row.getByText('✓ Unchanged')).toBeVisible();
	await row.getByRole('button', { name: ': show 3 recipes' }).click();
	await expect(dialog.getByText('3 of 3 recipes are in')).toBeVisible();
	expect(await collectionsOf(page, token)).toEqual([{ title: k.title, recipes: [c, a, b] }]);
	const res = await page.request.get(`/api/v1/recipes?q=${token}`);
	expect((await res.json()).total).toBe(3);
});

test('with the collections here unknown the service says that nothing was added', async ({
	page
}) => {
	const { token, titles, k, choose, row } = await importedWhole(page);
	const [a, b, c] = titles;
	await page.route('**/api/v1/collections?*', (route) => route.fulfill({ status: 500, json: {} }));
	await choose();
	await expect(row.getByRole('button', { name: ': show 3 recipes' })).toBeVisible();
	await page.getByRole('button', { name: 'Import 1 collection', exact: true }).click();
	await expect(row.getByText('✓ Unchanged')).toBeVisible();
	expect(await collectionsOf(page, token)).toEqual([{ title: k.title, recipes: [c, a, b] }]);
});

test('a second copy of a recipe is one more in its collection', async ({ page }) => {
	const { token, titles, k, choose, row } = await importedWhole(page);
	const [a, b, c] = titles;
	await choose();
	await page.locator('#import').getByRole('checkbox', { name: a }).check();
	await expect(row.getByRole('button', { name: '3 recipes · 1 new' })).toBeVisible();
	await page.getByRole('button', { name: 'Import 1 recipe and 1 collection', exact: true }).click();
	await expect(row.getByText('✓ Extended')).toBeVisible();
	expect(await collectionsOf(page, token)).toEqual([{ title: k.title, recipes: [c, a, b, a] }]);
});

test('of two recipes with one title, the one in the collection stands for its row', async ({
	page
}) => {
	const { token, titles, k, choose } = await importWithCollection(page);
	await page.getByRole('button', { name: /^Import 3 recipes/ }).click();
	await expect(rowOf(page, k.title).getByText('✓ Created')).toBeVisible();
	// Edited last, so listed before the imported one.
	await createRecipe(page, { ...loadFixture(3), title: titles[0] });
	await choose();
	const row = rowOf(page, k.title, page.locator('#import'));
	await expect(row.getByRole('button', { name: '3 recipes · nothing new' })).toBeVisible();
	await row.getByRole('checkbox', { name: k.title, exact: true }).check();
	await page.getByRole('button', { name: 'Import 1 collection', exact: true }).click();
	await expect(row.getByText('✓ Unchanged')).toBeVisible();
	expect(await collectionsOf(page, token)).toEqual([{ title: k.title, recipes: titles }]);
});

test('a folder and a slug named like a built-in are plain names', async ({ page }) => {
	const { titles, k } = await importWithCollection(page, {
		prepare: (files) => {
			const file = JSON.parse(new TextDecoder().decode(files['collections.json']));
			const [first] = file.collections;
			const old = first.recipes[0];
			first.slug = first.recipes[0] = 'constructor';
			delete first.picture;
			delete first.pictureFocus;
			files['collections.json'] = strToU8(JSON.stringify(file));
			for (const name of Object.keys(files).filter((n) => n.startsWith(`${old}/`))) {
				files[name.replace(old, 'constructor')] = files[name];
				delete files[name];
			}
		}
	});
	await expect(
		rowOf(page, k.title).getByRole('button', { name: '3 recipes · will be created' })
	).toBeVisible();
	await expect(rowOf(page, titles[0]).getByText('already here')).toHaveCount(0);
	await expect(page.getByRole('button', { name: /^Import 3 recipes/ })).toBeEnabled();
});

test('the footer counts the ticks the boxes show, after the import too', async ({ page }) => {
	const { titles, k } = await importWithCollection(page);
	await page.getByRole('checkbox', { name: titles[2] }).uncheck();
	const count = page.locator('#import').getByText('2 of 3 recipes · 1 of 1 collection');
	await expect(count).toBeVisible();
	await page.getByRole('button', { name: /^Import 2 recipes/ }).click();
	await expect(rowOf(page, k.title).getByText('✓ Created')).toBeVisible();
	await expect(page.locator('#import').getByRole('checkbox', { checked: true })).toHaveCount(3);
	await expect(count).toBeVisible();
});

test("a collection's row shows the archive's picture, or the shelf for a broken one", async ({
	page
}) => {
	let second!: { title: string };
	const { k } = await importWithCollection(page, {
		prepare: (files) => {
			const all = withSecond(files);
			second = all[1];
			files[`collection-${all[0].slug}.jpg`] = tinyPng();
			files[`collection-${all[1].slug}.jpg`] = strToU8('not a picture');
		}
	});
	const picture = rowOf(page, k.title).locator('img');
	await expect(picture).toHaveJSProperty('complete', true);
	await expect(picture).toHaveJSProperty('naturalWidth', 64);
	await expect(rowOf(page, second.title).locator('img')).toHaveCount(0);
	await expect(rowOf(page, second.title).locator('.cloth')).toBeVisible();
});

test('the German "already here" is whole on a phone', async ({ page, owner }) => {
	const username = `de-${uniqueToken()}`;
	await createUser(owner, { username, role: 'admin', locale: 'de' });
	const { id, title } = await createRecipe(page, {
		...loadFixture(0),
		title: `Käsespätzle ${uniqueToken()}`
	});
	const res = await page.request.post('/api/v1/export', {
		data: { recipeIds: [id], collectionIds: [] }
	});
	const buffer = await res.body();
	await signInAs(page, username);
	await page.setViewportSize({ width: 360, height: 780 });
	await page.goto('/settings/transfer');
	await page
		.locator('#import input[type=file]')
		.setInputFiles({ name: 'a.zip', mimeType: 'application/zip', buffer });
	const badge = rowOf(page, title).getByText('schon da');
	await expect(badge).toBeVisible();
	const cut = () =>
		badge.evaluate((el) => {
			const right = el.getBoundingClientRect().right;
			for (let box = el.parentElement; box?.tagName !== 'LI'; box = box!.parentElement)
				if (right > box!.getBoundingClientRect().right + 1) return true;
			return false;
		});
	await expect.poll(cut).toBe(false);
});

test('recipes already here join a collection beside the imported ones', async ({ page }) => {
	const { token, titles, k, choose } = await importWithCollection(page, { order: [2, 0, 1] });
	const [a, b, c] = titles;
	await page.getByRole('checkbox', { name: k.title, exact: true }).uncheck();
	await page.getByRole('checkbox', { name: c }).uncheck();
	await page.getByRole('button', { name: 'Import 2 recipes', exact: true }).click();
	await expect(page.getByText('✓ Imported', { exact: true })).toHaveCount(2);

	await choose();
	const row = rowOf(page, k.title);
	await row.getByRole('button', { name: '3 recipes · will be created' }).click();
	const dialog = page.getByRole('dialog', { name: k.title });
	await expect(dialog.getByRole('listitem')).toHaveText([
		c,
		`${a} already here`,
		`${b} already here`
	]);
	await page.keyboard.press('Escape');
	await page.getByRole('button', { name: 'Import 1 recipe and 1 collection', exact: true }).click();
	await expect(row.getByText('✓ Created')).toBeVisible();
	expect(await collectionsOf(page, token)).toEqual([{ title: k.title, recipes: [c, a, b] }]);
	const res = await page.request.get(`/api/v1/recipes?q=${token}`);
	expect((await res.json()).total).toBe(3);
});

test('an unreadable recipe counts among those that stay out', async ({ page }) => {
	const { k } = await importWithCollection(page, {
		prepare: (files) => {
			const c = Object.keys(files).filter((n) => n.endsWith('/recipe.json'))[2];
			files[c] = strToU8('null');
		}
	});
	await expect(rowOf(page, k.title).getByRole('button', { name: '2 of 3 recipes' })).toBeVisible();
});

test('leaving the page asks first while an import runs', async ({ page }) => {
	const { k } = await importWithCollection(page);
	let release!: () => void;
	const held = new Promise<void>((resolve) => (release = resolve));
	await page.route('**/api/v1/import', async (route) => {
		if (isClosing(route.request().postDataBuffer())) await held;
		await route.continue();
	});
	const asks = () =>
		page.evaluate(() => !window.dispatchEvent(new Event('beforeunload', { cancelable: true })));
	expect(await asks()).toBe(false);
	await page.getByRole('button', { name: /^Import 3 recipes/ }).click();
	const row = rowOf(page, k.title);
	await expect(row.getByText('Processing…')).toBeVisible();
	expect(await asks()).toBe(true);
	await expect(page.getByRole('button', { name: 'Other file', exact: true })).toBeDisabled();
	// A link inside the app asks too, and staying lets the import end.
	await page.getByRole('link', { name: 'People', exact: true }).click();
	const question = page.getByRole('dialog', { name: 'Stop the import?' });
	await question.getByRole('button', { name: 'Keep importing' }).click();
	await expect(question).toBeHidden();
	await expect(page).toHaveURL('/settings/transfer');
	release();
	await expect(row.getByText('✓ Created')).toBeVisible();
	await expect(page.getByRole('button', { name: 'Other file', exact: true })).toBeEnabled();
	expect(await asks()).toBe(false);
});

test('an import left midway stops, and the same file finishes it', async ({ page }) => {
	const { token, titles, folders, k, choose } = await importWithCollection(page, {
		order: [2, 0, 1]
	});
	const [a, b, c] = titles;
	const sent: string[] = [];
	await page.route('**/api/v1/import', (route) => {
		const files = Object.keys(unzipSync(new Uint8Array(route.request().postDataBuffer()!)));
		sent.push(files.includes('created.json') ? 'collections' : files[0].split('/')[0]);
		// The second recipe never gets an answer.
		return files[0].startsWith(`${folders[1]}/`) ? undefined : route.continue();
	});
	await page.getByRole('button', { name: /^Import 3 recipes/ }).click();
	await expect(rowOf(page, b).getByText(/Uploading|Processing/)).toBeVisible();
	const given = page.waitForEvent('requestfailed', (r) => r.url().endsWith('/api/v1/import'));
	await page.getByRole('link', { name: 'People', exact: true }).click();
	await page.getByRole('button', { name: 'Stop and leave', exact: true }).click();
	await expect(page).toHaveURL('/settings/users');
	await given;
	await frames(page);
	expect(sent).toEqual([folders[0], folders[1]]);
	await page.unrouteAll();

	await choose();
	await expect(rowOf(page, a).getByText('already here')).toBeVisible();
	await page.getByRole('button', { name: /^Import 2 recipes/ }).click();
	await expect(rowOf(page, k.title).getByText('✓ Created')).toBeVisible();
	expect(await collectionsOf(page, token)).toEqual([{ title: k.title, recipes: [c, a, b] }]);
	const res = await page.request.get(`/api/v1/recipes?q=${token}`);
	expect((await res.json()).total).toBe(3);
});

test('while another file is read, the slip before it stays whole and waits', async ({ page }) => {
	const { k } = await importWithCollection(page);
	await page.getByRole('button', { name: /^Import 3 recipes/ }).click();
	const row = rowOf(page, k.title);
	await expect(row.getByText('✓ Created')).toBeVisible();
	await page.evaluate(() => {
		const read = Blob.prototype.arrayBuffer;
		Blob.prototype.arrayBuffer = async function () {
			await new Promise((done) => addEventListener('read-on', done, { once: true }));
			return read.call(this);
		};
	});
	await page
		.getByLabel('Choose a file', { exact: true })
		.setInputFiles({ name: 'other.zip', mimeType: 'application/zip', buffer: Buffer.from('x') });
	await expect(page.getByRole('button', { name: 'Other file', exact: true })).toBeDisabled();
	await expect(row.getByText('✓ Created')).toBeVisible();
	await page.evaluate(() => dispatchEvent(new Event('read-on')));
	await expect(
		page.getByText('This file is not a zip, or it is incomplete', { exact: true })
	).toBeVisible();
});

test('a failed collection can be tried again', async ({ page }) => {
	const { token, titles, k } = await importWithCollection(page);
	let failed = false;
	await page.route('**/api/v1/import', async (route) => {
		if (failed || !isClosing(route.request().postDataBuffer())) return route.continue();
		failed = true;
		await route.fulfill({
			status: 201,
			json: {
				created: [],
				collections: [
					{
						slug: k.slug,
						title: k.title,
						outcome: 'failed',
						error: { location: 'collections.json: collections[0]', code: 'invalid', message: 'M' }
					}
				]
			}
		});
	});
	await page.getByRole('button', { name: /^Import 3 recipes/ }).click();
	const row = rowOf(page, k.title);
	await expect(row.getByText('The import failed. Try again later.')).toBeVisible();
	await row.getByRole('button', { name: 'Try again' }).click();
	await expect(row.getByText('✓ Created')).toBeVisible();
	expect(await collectionsOf(page, token)).toEqual([{ title: k.title, recipes: titles }]);
	const res = await page.request.get(`/api/v1/recipes?q=${token}`);
	expect((await res.json()).total).toBe(3);
});

test('a collection whose first answer was lost still reads as created', async ({ page }) => {
	const { token, titles, k } = await importWithCollection(page);
	let lost = false;
	await page.route('**/api/v1/import', async (route) => {
		if (lost || !isClosing(route.request().postDataBuffer())) return route.continue();
		lost = true;
		await route.fetch();
		await route.abort();
	});
	await page.getByRole('button', { name: /^Import 3 recipes/ }).click();
	const row = rowOf(page, k.title);
	await row.getByRole('button', { name: 'Try again' }).click();
	await expect(row.getByText('✓ Created')).toBeVisible();
	expect(await collectionsOf(page, token)).toEqual([{ title: k.title, recipes: titles }]);
});

test("a collection's placeholder in the import has its own tint", async ({ page }) => {
	const { k, token, choose } = await importWithCollection(page);
	const tint = (id: string) => new RegExp(`(^| )${tintFor(id)}( |$)`);
	const cloth = rowOf(page, k.title).locator('.cloth');
	await expect(cloth).toHaveClass(tint(k.slug));
	// Made here since, under the slug the file carries.
	const make = () => createCollection(page, { title: `K ${token}`, recipeIds: [] });
	let { slug, id } = await make();
	// Three tints and random ids: made anew until the id's is another than the slug's.
	for (let i = 0; i < 30 && tintFor(id) === tintFor(k.slug); i++) {
		expect((await page.request.delete(`/api/v1/collections/${id}`)).ok()).toBe(true);
		({ slug, id } = await make());
	}
	expect(tintFor(id)).not.toBe(tintFor(k.slug));
	expect(slug).toBe(k.slug);
	await choose();
	await expect(cloth).toHaveClass(tint(id));
});

test('a closing request that fails as a whole leaves the recipes imported', async ({ page }) => {
	const { k } = await importWithCollection(page);
	await page.route('**/api/v1/import', (route) =>
		isClosing(route.request().postDataBuffer()) ? route.abort() : route.continue()
	);
	await page.getByRole('button', { name: /^Import 3 recipes/ }).click();
	await expect(page.getByText('✓ Imported', { exact: true })).toHaveCount(3);
	const row = rowOf(page, k.title);
	await expect(row.getByText('✗ Failed')).toBeVisible();
	const live = page.locator('#import [aria-live]');
	await expect(live).toContainText(`${k.title}: Failed`);
	// A second failure in the same words is said again: the region empties
	// while the request is out.
	let release!: () => void;
	const held = new Promise<void>((resolve) => (release = resolve));
	await page.route('**/api/v1/import', async (route) => {
		await held;
		await route.fulfill({ status: 500, json: {} });
	});
	await row.getByRole('button', { name: 'Try again' }).click();
	// The button is gone, so the row's count holds the focus.
	await expect(row.getByRole('button', { name: '3 recipes' })).toBeFocused();
	await expect(live).toBeEmpty();
	release();
	await expect(row.getByText('This collection could not be imported.')).toBeVisible();
	await expect(live).toContainText(`${k.title}: Failed`);
});

test('collections from a newer Rezepte are named as such', async ({ page }) => {
	await importWithCollection(page, {
		prepare: (files) => {
			const file = JSON.parse(new TextDecoder().decode(files['collections.json']));
			files['collections.json'] = strToU8(JSON.stringify({ ...file, version: 2 }));
		}
	});
	await expect(
		page.getByText(
			'The collections in this file come from a newer Rezepte; update this one first.',
			{ exact: true }
		)
	).toBeVisible();
	await expect(page.getByRole('button', { name: 'Import 3 recipes', exact: true })).toBeEnabled();
});

test('two recipes of one title each keep their place, after an interrupted import too', async ({
	page
}) => {
	const { token, titles, k, choose } = await importWithCollection(page, { names: ['A', 'B', 'B'] });
	// The third recipe does not get through, and the collection neither.
	let sent = 0;
	await page.route('**/api/v1/import', (route) => (++sent > 2 ? route.abort() : route.continue()));
	await page.getByRole('button', { name: /^Import 3 recipes/ }).click();
	await expect(page.getByText('✓ Imported', { exact: true })).toHaveCount(2);
	await expect(rowOf(page, k.title).getByText('✗ Failed')).toBeVisible();
	await page.unroute('**/api/v1/import');

	// One of the two is here: the other still comes from the file.
	await choose();
	const row = rowOf(page, k.title);
	await expect(row.getByRole('button', { name: '3 recipes · will be created' })).toBeVisible();
	await page.route('**/api/v1/import', (route) =>
		isClosing(route.request().postDataBuffer()) ? route.abort() : route.continue()
	);
	await page.getByRole('button', { name: 'Import 1 recipe and 1 collection', exact: true }).click();
	await expect(row.getByText('✗ Failed')).toBeVisible();
	await page.unroute('**/api/v1/import');

	await choose();
	await page.getByRole('button', { name: 'Import 1 collection', exact: true }).click();
	await expect(row.getByText('✓ Created')).toBeVisible();
	expect(await collectionsOf(page, token)).toEqual([{ title: k.title, recipes: titles }]);
	const res = await page.request.get(`/api/v1/recipes?q=${token}`);
	expect((await res.json()).total).toBe(3);
});

test('a failed recipe is still announced once its collection is written', async ({ page }) => {
	const { titles, folders, k } = await importWithCollection(page);
	await page.route('**/api/v1/import', (route) => {
		const body = route.request().postDataBuffer();
		const isB = !!body && `${folders[1]}/recipe.json` in unzipSync(new Uint8Array(body));
		return isB ? route.abort() : route.continue();
	});
	await page.getByRole('button', { name: /^Import 3 recipes/ }).click();
	await expect(rowOf(page, k.title).getByText('✓ Created')).toBeVisible();
	const live = page.locator('#import [aria-live]');
	await expect(live).toContainText(`${titles[1]}: Failed`);
	await expect(live).toContainText(`${k.title}: Created`);
});

/** Adds a second collection M beside K, holding the same recipes. */
const withSecond = (files: Record<string, Uint8Array>) => {
	const file = JSON.parse(new TextDecoder().decode(files['collections.json']));
	const [first] = file.collections;
	file.collections.push({
		...first,
		slug: `m-${first.slug.slice(2)}`,
		title: `M${first.title.slice(1)}`
	});
	files['collections.json'] = strToU8(JSON.stringify(file));
	return file.collections as { slug: string; title: string; picture?: string }[];
};
const selectedOf = (body: Buffer) =>
	JSON.parse(new TextDecoder().decode(unzipSync(new Uint8Array(body))['created.json']))
		.selected as string[];

test('a collection the service refuses fails alone and for good', async ({ page }) => {
	let bad!: { slug: string; title: string };
	const { k } = await importWithCollection(page, {
		prepare: (files) => void (bad = withSecond(files)[1])
	});
	const closings: string[][] = [];
	await page.route('**/api/v1/import', (route) => {
		const body = route.request().postDataBuffer();
		if (isClosing(body)) closings.push(selectedOf(body!));
		return isClosing(body) && selectedOf(body!).includes(bad.slug)
			? route.fulfill({
					status: 422,
					json: {
						errors: [{ location: 'collections.json: collections[1]', code: 'unreadable_file' }]
					}
				})
			: route.continue();
	});
	await page.getByRole('button', { name: /^Import 3 recipes/ }).click();
	const row = rowOf(page, bad.title);
	await expect(row.getByText('This collection cannot be imported.')).toBeVisible();
	await expect(row.getByRole('button', { name: 'Try again' })).toHaveCount(0);
	await expect(rowOf(page, k.title).getByText('✓ Created')).toBeVisible();
	expect(closings).toEqual([[bad.slug], [k.slug]]);
});

test('imported collections keep the order of the file', async ({ page }) => {
	let second!: { title: string };
	const { token, k } = await importWithCollection(page, {
		prepare: (files) => void (second = withSecond(files)[1])
	});
	const foot = page.locator('#import');
	await expect(foot.getByText('3 of 3 recipes · 2 of 2 collections')).toBeVisible();
	const button = page.getByRole('button', {
		name: 'Import 3 recipes and 2 collections',
		exact: true
	});
	// Whole on the smallest phone.
	const { width, height } = page.viewportSize()!;
	await page.setViewportSize({ width: 320, height: 640 });
	const slack = async () => {
		const [card, own] = [(await foot.boundingBox())!, (await button.boundingBox())!];
		return Math.min(own.x - card.x, card.x + card.width - own.x - own.width);
	};
	await expect.poll(slack).toBeGreaterThan(20);
	await page.setViewportSize({ width, height });
	await button.click();
	for (const { title } of [k, second])
		await expect(rowOf(page, title).getByText('✓ Created')).toBeVisible();
	expect((await collectionsOf(page, token)).map((c) => c.title)).toEqual([k.title, second.title]);
});

test('a collections.json refused as a whole is sent once', async ({ page }) => {
	let second!: { slug: string; title: string };
	const { k } = await importWithCollection(page, {
		prepare: (files) => void (second = withSecond(files)[1])
	});
	let closings = 0;
	await page.route('**/api/v1/import', (route) => {
		if (!isClosing(route.request().postDataBuffer())) return route.continue();
		closings++;
		return route.fulfill({
			status: 422,
			json: { errors: [{ location: 'collections.json', code: 'unreadable_file' }] }
		});
	});
	await page.getByRole('button', { name: /^Import 3 recipes/ }).click();
	for (const { title } of [k, second]) {
		await expect(rowOf(page, title).getByText('This collection cannot be imported.')).toBeVisible();
	}
	await expect(page.getByRole('button', { name: 'Other file', exact: true })).toBeEnabled();
	expect(closings).toBe(1);
});

test('a damaged collection picture fails only its own collection', async ({ page }) => {
	let second!: { slug: string; title: string };
	let picture = '';
	const { k } = await importWithCollection(page, {
		prepare: (files) => {
			const all = withSecond(files);
			second = all[1];
			picture = `collection-${all[0].slug}.jpg`;
			all[0].picture = picture;
			const file = JSON.parse(new TextDecoder().decode(files['collections.json']));
			files['collections.json'] = strToU8(JSON.stringify({ ...file, collections: all }));
			files[picture] = tinyPng();
		},
		mangle: (zip) => zip.writeUInt16LE(99, zip.lastIndexOf(picture) - 36)
	});
	const closing: { selected: string[]; files: string[] }[] = [];
	await page.route('**/api/v1/import', (route) => {
		const body = route.request().postDataBuffer();
		if (!isClosing(body)) return route.continue();
		closing.push({
			selected: selectedOf(body!),
			files: Object.keys(unzipSync(new Uint8Array(body!))).sort()
		});
		return route.fulfill({
			status: 201,
			json: {
				created: [],
				collections: [{ ...second, outcome: 'created', added: 3, collection: second }]
			}
		});
	});
	await page.getByRole('button', { name: /^Import 3 recipes/ }).click();
	const row = rowOf(page, k.title);
	await expect(row.getByText('Its picture cannot be read.')).toBeVisible();
	await expect(row.getByRole('button', { name: 'Try again' })).toHaveCount(0);
	await expect(rowOf(page, second.title).getByText('✓ Created')).toBeVisible();
	expect(closing).toEqual([
		{ selected: [second.slug], files: ['collections.json', 'created.json'] }
	]);
});

test("a cover that does not decode leaves the plain tile in the collection's list", async ({
	page
}) => {
	const { titles, k } = await importWithCollection(page, {
		prepare: (files) => {
			const name = Object.keys(files).find((n) => n.endsWith('/recipe.json'))!;
			const recipe = JSON.parse(new TextDecoder().decode(files[name]));
			files[name] = strToU8(JSON.stringify({ ...recipe, images: ['1.jpg'], cover: '1.jpg' }));
			files[name.replace('recipe.json', '1.jpg')] = strToU8('not a picture');
		}
	});
	await rowOf(page, k.title).getByRole('button', { name: '3 recipes' }).click();
	const dialog = page.getByRole('dialog', { name: k.title });
	await expect(dialog.getByRole('listitem').filter({ hasText: titles[0] })).toBeVisible();
	await expect(dialog.locator('img')).toHaveCount(0);
});

test('an archive without collections has no section', async ({ page }) => {
	await importWithCollection(page, { collections: false });
	await expect(page.locator('#import').getByText(/^Collections ·/)).toHaveCount(0);
	await expect(
		page.getByText('The collections in this file cannot be read.', { exact: true })
	).toHaveCount(0);
});

test('a broken collections.json is named and the recipes still import', async ({ page }) => {
	await importWithCollection(page, {
		prepare: (files) => (files['collections.json'] = strToU8('not json'))
	});
	await expect(page.locator('#import').getByText(/^Collections ·/)).toHaveCount(0);
	const warning = page.locator('#import').getByRole('alert');
	await expect(warning).toContainText('The collections in this file cannot be read.');
	await expect(warning).toContainText('The recipes can still be imported.');
	await page.getByRole('button', { name: 'Import 3 recipes', exact: true }).click();
	await expect(page.getByText('✓ Imported', { exact: true })).toHaveCount(3);
	// The collections are not in, so the button claims the recipes only.
	await expect(page.getByRole('button', { name: 'Recipes imported', exact: true })).toBeDisabled();
});

/** A cake whose one line links `dough`, listed before it: the import turns the two around. */
function createCake(page: Page, token: string, doughId: string) {
	return createRecipe(page, {
		...loadFixture(1),
		title: `Cake ${token}`,
		steps: [],
		ingredientGroups: [
			{
				name: null,
				ingredients: [
					{
						quantity: 1,
						unit: null,
						name: 'Base',
						note: null,
						linkedRecipeId: doughId,
						linkedAs: 'recipes'
					}
				]
			}
		]
	});
}

/** The export of a cake and the dough it links; both are still here. */
async function linkedExport(page: Page) {
	const token = uniqueToken();
	const dough = await createRecipe(page, { ...loadFixture(0), title: `Dough ${token}` });
	const cake = await createCake(page, token, dough.id);
	const res = await page.request.post('/api/v1/export', {
		data: { recipeIds: [cake.id, dough.id] }
	});
	const file = { name: 'linked.zip', mimeType: 'application/zip', buffer: await res.body() };
	const remove = async (id: string) =>
		expect((await page.request.delete(`/api/v1/recipes/${id}`)).ok()).toBeTruthy();
	/** Every recipe of this test now here, in full. */
	const here = async (title: string): Promise<Recipe[]> => {
		const { items } = await (await page.request.get(`/api/v1/recipes?q=${token}`)).json();
		return Promise.all(
			(items as Recipe[])
				.filter((r) => r.title === title)
				.map(async (r) => (await page.request.get(`/api/v1/recipes/${r.id}`)).json())
		);
	};
	return { token, dough, cake, file, remove, here };
}

const importCard = (page: Page) => page.getByRole('region', { name: 'Import', exact: true });

test('recipes that link each other come back linked after an import', async ({ page }) => {
	const { dough, cake, file, remove, here } = await linkedExport(page);
	await remove(cake.id);
	await remove(dough.id);

	await page.goto('/settings/transfer');
	await page.getByLabel('Choose a file', { exact: true }).setInputFiles(file);
	await page.getByRole('button', { name: 'Import 2 recipes', exact: true }).click();
	await expect(page.getByText('✓ Imported', { exact: true })).toHaveCount(2);

	const [back] = await here(cake.title);
	expect(back.linkedRecipes.map((r) => r.title)).toEqual([dough.title]);
	expect(back.ingredientGroups[0].ingredients[0]).toMatchObject({
		quantity: 1,
		linkedAs: 'recipes'
	});
});

test('ticking a recipe ticks the one it links with its reason, and the link goes to the copy', async ({
	page
}) => {
	const { dough, cake, file, remove, here } = await linkedExport(page);
	await remove(cake.id);

	await page.goto('/settings/transfer');
	await page.getByLabel('Choose a file', { exact: true }).setInputFiles(file);
	const card = importCard(page);
	const doughBox = card.getByRole('checkbox', { name: dough.title });
	const reason = card.getByText(`Needed by ${cake.title}`);
	// The dough is already here; the cake brings its own.
	await expect(doughBox).toBeChecked();
	await expect(reason).toBeVisible();
	await expect(card.getByText('already here')).toBeVisible();

	// Without the cake nothing needs the dough: no second copy by accident.
	const cakeBox = card.getByRole('checkbox', { name: cake.title });
	await cakeBox.uncheck();
	await expect(reason).toHaveCount(0);
	await expect(doughBox).not.toBeChecked();
	// Ticked by hand it stays, whatever becomes of the cake.
	await doughBox.check();
	await cakeBox.check();
	await cakeBox.uncheck();
	await expect(doughBox).toBeChecked();
	await cakeBox.check();
	await expect(doughBox).toBeChecked();

	await page.getByRole('button', { name: 'Import 2 recipes', exact: true }).click();
	await expect(page.getByText('✓ Imported', { exact: true })).toHaveCount(2);
	const doughs = await here(dough.title);
	const copy = doughs.find((r) => r.id !== dough.id)!;
	expect(doughs).toHaveLength(2);
	expect(copy.usedIn.map((r) => r.title)).toEqual([cake.title]);
	expect(doughs.find((r) => r.id === dough.id)!.usedIn).toEqual([]);
});

test('a recipe the same file brought before is linked, not copied', async ({ page }) => {
	const { dough, cake, file, remove, here } = await linkedExport(page);
	await remove(cake.id);
	await remove(dough.id);

	await page.goto('/settings/transfer');
	await page.getByLabel('Choose a file', { exact: true }).setInputFiles(file);
	const card = importCard(page);
	// The dough goes first; the cake never gets an answer.
	await page.route('**/api/v1/import?linked=*', (route) => route.abort());
	await page.getByRole('button', { name: 'Import 2 recipes', exact: true }).click();
	await expect(card.getByText('✗ Failed')).toBeVisible();
	await page.unroute('**/api/v1/import?linked=*');

	await page.reload();
	await page.getByLabel('Choose a file', { exact: true }).setInputFiles(file);
	await expect(card.getByText('already here')).toBeVisible();
	await expect(card.getByRole('checkbox', { name: cake.title })).toBeChecked();
	await expect(card.getByRole('checkbox', { name: dough.title })).not.toBeChecked();
	await expect(card.getByText(/^Needed by/)).toHaveCount(0);
	await page.getByRole('button', { name: 'Import 1 recipe', exact: true }).click();
	await expect(page.getByText('✓ Imported', { exact: true })).toHaveCount(1);
	await expect(page.getByText(/^Not linked:/)).toHaveCount(0);
	const doughs = await here(dough.title);
	expect(doughs).toHaveLength(1);
	expect(doughs[0].usedIn.map((r) => r.title)).toEqual([cake.title]);
});

test('a recipe in the matching collection is linked, unless it is ticked for a copy', async ({
	page
}) => {
	const { dough, cake, remove, here } = await linkedExport(page);
	await createCollection(page, { title: `K ${dough.title}`, recipeIds: [cake.id, dough.id] });
	const res = await page.request.post('/api/v1/export', {
		data: { recipeIds: [cake.id, dough.id] }
	});
	const file = { name: 'k.zip', mimeType: 'application/zip', buffer: await res.body() };
	await remove(cake.id);

	await page.goto('/settings/transfer');
	await page.getByLabel('Choose a file', { exact: true }).setInputFiles(file);
	const card = importCard(page);
	const doughBox = card.getByRole('checkbox', { name: dough.title, exact: true });
	const cakeBox = card.getByRole('checkbox', { name: cake.title });
	await expect(doughBox).not.toBeChecked();
	await doughBox.check();
	await expect(card.getByText(`Needed by ${cake.title}`)).toBeVisible();
	await doughBox.uncheck();
	await expect(cakeBox).toBeChecked();
	await page.getByRole('button', { name: 'Import 1 recipe and 1 collection', exact: true }).click();
	await expect(card.getByText('✓ Extended')).toBeVisible();
	const doughs = await here(dough.title);
	expect(doughs.map((r) => r.id)).toEqual([dough.id]);
	expect(doughs[0].usedIn.map((r) => r.title)).toEqual([cake.title]);
});

test('an unticked linked recipe leaves a plain line and the result says so', async ({ page }) => {
	const { dough, cake, file, remove, here } = await linkedExport(page);
	await remove(cake.id);

	await page.goto('/settings/transfer');
	await page.getByLabel('Choose a file', { exact: true }).setInputFiles(file);
	await importCard(page).getByRole('checkbox', { name: dough.title }).uncheck();
	await expect(
		page.getByText(
			`Needed by ${cake.title}. Without it, the line there is kept as an ordinary ingredient.`
		)
	).toBeVisible();
	await page.getByRole('button', { name: 'Import 1 recipe', exact: true }).click();
	await expect(
		page.getByText(
			`Not linked: “${dough.title}” was not imported, kept as an ordinary ingredient`,
			{
				exact: true
			}
		)
	).toBeVisible();
	const [back] = await here(cake.title);
	expect(back.linkedRecipes).toEqual([]);
	expect(back.ingredientGroups[0].ingredients[0]).toMatchObject({ quantity: 1, name: dough.title });
});

test('a linked recipe deleted after its import does not hold up the one that links it', async ({
	page
}) => {
	const { dough, cake, file, remove, here } = await linkedExport(page);
	await remove(cake.id);
	await remove(dough.id);

	await page.goto('/settings/transfer');
	await page.getByLabel('Choose a file', { exact: true }).setInputFiles(file);
	const cakeBox = importCard(page).getByRole('checkbox', { name: cake.title });
	await cakeBox.uncheck();
	await page.getByRole('button', { name: 'Import 1 recipe', exact: true }).click();
	await expect(page.getByText('✓ Imported', { exact: true })).toHaveCount(1);
	await remove((await here(dough.title))[0].id);
	await cakeBox.check();
	await page.getByRole('button', { name: 'Import remaining', exact: true }).click();
	await expect(page.getByText('✓ Imported', { exact: true })).toHaveCount(2);
	await expect(
		page.getByText(
			`Not linked: “${dough.title}” no longer exists here, kept as an ordinary ingredient`,
			{
				exact: true
			}
		)
	).toBeVisible();
});

/** An export of a cake on a dough on a spice, none of them here, as its files by path. */
async function chainExport(page: Page) {
	const token = uniqueToken();
	const spice = await createRecipe(page, { ...loadFixture(0), title: `Spice ${token}` });
	const dough = await createCake(page, `Dough ${token}`, spice.id);
	const cake = await createCake(page, token, dough.id);
	const recipes = [cake, dough, spice];
	const res = await page.request.post('/api/v1/export', {
		data: { recipeIds: recipes.map((r) => r.id) }
	});
	const files = unzipSync(new Uint8Array(await res.body()));
	for (const r of recipes)
		expect((await page.request.delete(`/api/v1/recipes/${r.id}`)).ok()).toBeTruthy();
	await page.goto('/settings/transfer');
	const box = (r: Recipe) => importCard(page).getByRole('checkbox', { name: r.title, exact: true });
	const choose = () =>
		page.getByLabel('Choose a file', { exact: true }).setInputFiles({
			name: 'chain.zip',
			mimeType: 'application/zip',
			buffer: Buffer.from(zipSync(files))
		});
	return { cake, dough, spice, files, box, choose };
}

test('ticking a recipe does not reach past one that is already imported', async ({ page }) => {
	const { cake, dough, spice, box, choose } = await chainExport(page);
	await choose();
	await box(cake).uncheck();
	await box(spice).uncheck();
	await page.getByRole('button', { name: 'Import 1 recipe', exact: true }).click();
	await expect(page.getByText('✓ Imported', { exact: true })).toHaveCount(1);
	await box(cake).check();
	await expect(box(dough)).toBeChecked();
	await expect(box(spice)).not.toBeChecked();
});

test('ticking a recipe does not reach past one that cannot be read', async ({ page }) => {
	const { cake, dough, spice, files, box, choose } = await chainExport(page);
	const path = `${dough.slug}/recipe.json`;
	files[path] = strToU8(JSON.stringify({ ...JSON.parse(strFromU8(files[path])), version: 99 }));
	await choose();
	await box(cake).uncheck();
	await box(spice).uncheck();
	await box(cake).check();
	await expect(box(dough)).not.toBeChecked();
	await expect(box(spice)).not.toBeChecked();
});

test('a circle in the file leaves its closing link plain and names it', async ({ page }) => {
	const { dough, cake, file, remove, here } = await linkedExport(page);
	await remove(cake.id);
	await remove(dough.id);
	// No Rezepte writes a circle; the dough gets a line that links the cake.
	const files = unzipSync(new Uint8Array(file.buffer));
	const json = (r: Recipe) => `${r.slug}/recipe.json`;
	const made = JSON.parse(strFromU8(files[json(dough)]));
	made.ingredientGroups[0].ingredients.push({
		name: 'Crumbs',
		quantity: 1,
		unit: null,
		note: null,
		linkedRecipeId: cake.slug,
		linkedAs: 'recipes'
	});
	files[json(dough)] = strToU8(JSON.stringify(made));

	await page.goto('/settings/transfer');
	await page
		.getByLabel('Choose a file', { exact: true })
		.setInputFiles({ ...file, buffer: Buffer.from(zipSync(files)) });
	await page.getByRole('button', { name: 'Import 2 recipes', exact: true }).click();
	await expect(page.getByText('✓ Imported', { exact: true })).toHaveCount(2);
	await expect(page.getByText(/^Not linked:/)).toHaveText([
		'Not linked: “Crumbs” would close a circle, kept as an ordinary ingredient'
	]);
	const [back] = await here(cake.title);
	expect(back.linkedRecipes.map((r) => r.title)).toEqual([dough.title]);
});

test('the export names a linked recipe the selection leaves out and includes it', async ({
	page
}) => {
	const { token, dough, cake } = await linkedExport(page);
	await page.goto('/settings/transfer');
	await page.getByRole('searchbox').fill(token);
	await page.getByRole('checkbox', { name: cake.title }).check();
	const notice = page
		.getByRole('paragraph')
		.filter({ hasText: '1 linked recipe is missing from the .zip export:' });
	await expect(notice).toContainText(
		`${dough.title}. Without it, its line becomes an ordinary ingredient on import.`
	);
	await page.getByRole('button', { name: 'Include', exact: true }).click();
	await expect(notice).toHaveCount(0);
	await expect(page.getByRole('checkbox', { name: dough.title })).toBeChecked();
	await expect(page.getByRole('button', { name: 'Export .zip', exact: true })).toBeFocused();
});

test('including a linked recipe ticks no collection beside the one picked', async ({ page }) => {
	const { token, dough, cake } = await linkedExport(page);
	const collect = (name: string, recipeIds: string[]) =>
		createCollection(page, { title: `${name} ${cake.title}`, recipeIds });
	const picked = await collect('Picked', [cake.id]);
	const others = [await collect('Dough', [dough.id]), await collect('Both', [cake.id, dough.id])];
	await page.goto('/settings/transfer');
	await page.getByRole('searchbox').fill(token);
	const box = (title: string) => page.getByRole('checkbox', { name: title, exact: true });
	await box(picked.title).check();
	await page.getByRole('button', { name: 'Include', exact: true }).click();
	await expect(box(dough.title)).toBeChecked();
	await expect(box(picked.title)).toBeChecked();
	for (const other of others) await expect(box(other.title)).not.toBeChecked();
});

test('an export of more recipes than the service takes is held back', async ({ page }) => {
	await createRecipe(page, { ...loadFixture(0), title: `Many ${uniqueToken()}` });
	// One real card, repeated: 501 rows without writing 501 recipes.
	await page.route('**/api/v1/recipes?*', async (route) => {
		const real = await (await route.fetch()).json();
		const card = real.items[0];
		const items = Array.from({ length: 501 }, (_, i) => ({
			...card,
			id: `${card.id}-${i}`,
			slug: `${card.slug}-${i}`,
			title: `${card.title} ${i}`
		}));
		await route.fulfill({ json: { ...real, items, page: 1, limit: 501, total: 501 } });
	});
	await page.goto('/settings/transfer');
	await page.getByRole('button', { name: 'Tick all', exact: true }).click();
	await expect(
		page.getByText('At most 500 recipes at once. Tick fewer.', { exact: true })
	).toBeVisible();
	await expect(page.getByRole('button', { name: 'Export .zip', exact: true })).toBeDisabled();
	await page.getByRole('checkbox').first().uncheck();
	await expect(
		page.getByText('At most 500 recipes at once. Tick fewer.', { exact: true })
	).toHaveCount(0);
	await expect(page.getByRole('button', { name: 'Export .zip', exact: true })).toBeEnabled();
});

test('the import waits for the recipe list before it takes a file', async ({ page }) => {
	// Hold the list back: until it arrives, a file would tick every duplicate.
	let release!: () => void;
	const held = new Promise<void>((resolve) => (release = resolve));
	await page.route('**/api/v1/recipes?*', async (route) => {
		await held;
		await route.continue();
	});
	await visit(
		page,
		'/settings/transfer',
		page.getByRole('heading', { name: 'Import', exact: true })
	);
	await expect(page.getByLabel('Choose a file', { exact: true })).toHaveCount(0);
	release();
	await expect(page.getByLabel('Choose a file', { exact: true })).toHaveCount(1);
});

test.describe('a member', () => {
	test.use({ account: 'member' });

	test('a member sees neither the page nor the zip import link', async ({ page }) => {
		await visit(page, '/?q=no-such-recipe', page.getByRole('main'));
		// The import dialog is for everyone; its zip-file row is for admins.
		await openImport(page);
		await expect(page.getByRole('link', { name: 'Import a zip file', exact: true })).toHaveCount(0);
		await page.keyboard.press('Escape');
		await page.goto('/settings/transfer');
		await expect(page).toHaveURL('/settings');
	});
});

test('a recipe that moves to the next page while the list loads is listed once', async ({
	page
}) => {
	const token = uniqueToken();
	await createRecipe(page, { ...loadFixture(0), title: `Moved ${token}` });
	await createRecipe(page, { ...loadFixture(1), title: `Stays ${token}` });
	// The list pages through the most recently updated first, so a recipe
	// somebody saves meanwhile pushes the last row of one page onto the next.
	// Play that: page 1 holds both, page 2 starts with the first again.
	const listed = await (await page.request.get(`/api/v1/recipes?q=${token}`)).json();
	await page.route('**/api/v1/recipes?*', async (route) => {
		const n = Number(new URL(route.request().url()).searchParams.get('page') ?? 1);
		const items = n === 1 ? listed.items : n === 2 ? [listed.items[1]] : [];
		await route.fulfill({ json: { ...listed, items, page: n, limit: 2, total: 3 } });
	});
	const moved = page.getByRole('checkbox', { name: `Moved ${token}` });
	await visit(page, '/settings/transfer', moved.first());
	await expect(moved).toHaveCount(1);
	await expect(page.getByLabel('Choose a file', { exact: true })).toHaveCount(1);
});

/** A recipe for the PDF export: 4 servings with 400 g of flour, so scaling shows in the body. */
function pdfRecipe(title: string): RecipeInput {
	return {
		title,
		description: '',
		servings: 4,
		prepMinutes: null,
		cookMinutes: null,
		sourceUrl: null,
		sourceName: null,
		tags: [],
		ingredientGroups: [
			{ name: null, ingredients: [{ quantity: 400, unit: 'g', name: 'Flour', note: null }] }
		],
		steps: [{ text: 'Mix the flour.', references: [], times: [] }]
	};
}

/**
 * Three recipes ticked through the search, created out of title order, so
 * "Title A–Z" and "Last changed" put them in different orders.
 */
async function tickThreeForPdf(page: Page): Promise<string[]> {
	const token = uniqueToken();
	const titles = ['Banana', 'Cherry', 'Apple'].map((t) => `${t} ${token}`);
	for (const title of titles) await createRecipe(page, pdfRecipe(title));
	await page.goto('/settings/transfer');
	await page.getByRole('searchbox').fill(token);
	await expect(page.getByRole('checkbox', { name: titles[0] })).toBeVisible();
	await page.getByRole('button', { name: 'Tick all', exact: true }).click();
	return titles;
}

/** The instance's settings with `pdf.available` answered, not set: the service decides it at startup. */
async function pdfAvailable(page: Page, available: boolean) {
	await page.route('**/api/v1/settings', async (route) => {
		const response = await route.fetch();
		const json = await response.json();
		await route.fulfill({
			response,
			json: { ...json, pdf: { ...json.pdf, available } }
		});
	});
}

test('a failed export says why', async ({ page }) => {
	await page.clock.install();
	await tickThreeForPdf(page);
	await page.route('**/api/v1/export', (route) => route.abort());
	await stopClock(page);
	await page.getByRole('button', { name: 'Export .zip', exact: true }).click();
	await expect(liveToasts(page, 'The export failed.')).toContainText('Check your connection');
});

test('a failed PDF says why', async ({ page }) => {
	await page.clock.install();
	await pdfAvailable(page, true);
	await tickThreeForPdf(page);
	await page.route('**/api/v1/pdf', (route) => route.fulfill({ status: 500, json: {} }));
	await page.getByRole('button', { name: 'As PDF', exact: true }).click();
	const create = page.getByRole('dialog').getByRole('button', { name: 'Create PDF' });
	await expect(create).toBeVisible();
	await stopClock(page);
	await create.click();
	await expect(liveToasts(page, 'The PDF could not be created.')).toContainText(
		'The server had a problem.'
	);
});

test('As PDF sends the ticked recipes in the list order, scaled to the chosen servings', async ({
	page
}) => {
	await pdfAvailable(page, true);
	const bodies: PdfRequest[] = [];
	await page.route('**/api/v1/pdf', async (route) => {
		bodies.push(route.request().postDataJSON());
		await route.fulfill({
			body: '%PDF-1.7\n',
			contentType: 'application/pdf',
			headers: { 'Content-Disposition': 'attachment; filename="rezepte-2026-11-25.pdf"' }
		});
	});
	const [banana, cherry, apple] = await tickThreeForPdf(page);

	await page.getByRole('button', { name: 'As PDF', exact: true }).click();
	const dialog = page.getByRole('dialog');
	await expect(dialog.getByText('3 recipes')).toBeVisible();
	await dialog.getByRole('radio', { name: 'Adjust' }).click();
	await expect(
		dialog.getByRole('group', { name: 'Servings' }).getByText('2', { exact: true })
	).toBeVisible();
	const downloading = page.waitForEvent('download');
	await dialog.getByRole('button', { name: 'Create PDF' }).click();
	await expect(dialog).toBeHidden();
	expect((await downloading).suggestedFilename()).toBe('rezepte-2026-11-25.pdf');

	const book = bodies[0];
	expect(book.options).toMatchObject({ bundle: 'book', paper: 'a4', linked: true });
	expect(book.recipes.map((r) => r.servings.value)).toEqual([2, 2, 2]);
	expect(book.recipes.map((r) => r.title)).toEqual([apple, banana, cherry]);
	expect(book.recipes[0].ingredientGroups[0].ingredients[0].quantity?.display).toBe('200');
	expect(book.book?.title).toBe('Recipes');
	expect(book.book?.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);

	// The other sort, as one PDF per recipe at their own servings.
	await page.getByRole('button', { name: 'Sort by', exact: true }).click();
	await page.getByRole('option', { name: 'Last changed', exact: true }).click();
	await page.getByRole('button', { name: 'As PDF', exact: true }).click();
	await dialog.getByRole('radio', { name: 'One per recipe (.zip)' }).click();
	await dialog.getByRole('radio', { name: 'As in recipe' }).click();
	await dialog.getByRole('switch', { name: 'Linked recipes' }).click();
	await dialog.getByRole('button', { name: 'Create PDF' }).click();
	await expect.poll(() => bodies.length).toBe(2);
	expect(bodies[1].options).toMatchObject({ bundle: 'zip', linked: false });
	expect(bodies[1].recipes.map((r) => r.servings.value)).toEqual([4, 4, 4]);
	expect(bodies[1].book).toBeNull();
	expect(bodies[1].recipes.map((r) => r.title)).toEqual([apple, cherry, banana]);
	expect(bodies[1].recipes[0].ingredientGroups[0].ingredients[0].quantity?.display).toBe('400');
});

test('without PDF rendering the Export card has no As PDF', async ({ page }) => {
	await pdfAvailable(page, false);
	await tickThreeForPdf(page);
	await expect(page.getByRole('button', { name: 'Export .zip', exact: true })).toBeEnabled();
	await expect(page.getByRole('button', { name: 'As PDF', exact: true })).toHaveCount(0);
});

// Against the real renderer: the files the service sends back.
test('As PDF downloads one cookbook PDF', async ({ page }) => {
	const titles = await tickThreeForPdf(page);
	const dialog = page.getByRole('dialog');
	await test.step('one cookbook PDF', async () => {
		await page.getByRole('button', { name: 'As PDF', exact: true }).click();
		const downloading = page.waitForEvent('download');
		await dialog.getByRole('button', { name: 'Create PDF' }).click();
		const download = await downloading;
		expect(download.suggestedFilename()).toMatch(/^rezepte-\d{4}-\d{2}-\d{2}\.pdf$/);
		expect(
			readFileSync(await download.path())
				.subarray(0, 4)
				.toString()
		).toBe('%PDF');
		await expect(dialog).toBeHidden();
	});
	await test.step('a zip with one PDF per recipe', async () => {
		await page.getByRole('button', { name: 'As PDF', exact: true }).click();
		await dialog.getByRole('radio', { name: 'One per recipe (.zip)' }).click();
		const downloading = page.waitForEvent('download');
		await dialog.getByRole('button', { name: 'Create PDF' }).click();
		const entries = unzipSync(readFileSync(await (await downloading).path()));
		expect(Object.keys(entries).sort()).toEqual(titles.map((t) => `${t}.pdf`).sort());
	});
});

/** The Export card over 200 rows, one real recipe repeated: no 200 recipes are written. */
async function longExportList(page: Page) {
	const token = uniqueToken();
	await createRecipe(page, { ...loadFixture(0), title: `Row ${token}` });
	const real = await (await page.request.get(`/api/v1/recipes?q=${token}`)).json();
	const [card] = real.items;
	const items = Array.from({ length: 200 }, (_, i) => ({
		...card,
		id: `${card.id}-${i}`,
		slug: `${card.slug}-${i}`,
		title: `${card.title} ${String(i).padStart(3, '0')}`
	}));
	await page.route('**/api/v1/recipes?*', (route) =>
		route.fulfill({ json: { ...real, items, page: 1, limit: 200, total: 200 } })
	);
	const list = page.getByRole('list', { name: 'Export', exact: true });
	const boxes = list.getByRole('checkbox');
	await visit(page, '/settings/transfer', boxes.first());
	const row = (i: number) =>
		list.getByRole('checkbox', { name: `Row ${token} ${String(i).padStart(3, '0')}` });
	return { token, list, boxes, row };
}

test('a long export list mounts its first rows, and "Tick all" goes by the whole list', async ({
	page
}) => {
	const { list, boxes } = await longExportList(page);
	// The cost this guards: every row in the DOM at once.
	await expect.poll(() => boxes.count()).toBeLessThan(100);
	// A screen reader still hears the whole list's length.
	await expect(list.getByRole('listitem').first()).toHaveAttribute('aria-setsize', '200');
	// "Tick all" goes by the list, not by the rows mounted.
	await page.getByRole('button', { name: 'Tick all', exact: true }).click();
	await expect(page.getByText('Selected · 200 recipes', { exact: true })).toBeVisible();
});

test('the keyboard walks on past the first rows of a long export list', async ({ page }) => {
	const { row } = await longExportList(page);
	// 30 rows are mounted first, a box and a link per row. The focus near
	// their end brings the next ones.
	await row(27).focus();
	await expect(row(32)).toBeAttached();
	for (let i = 0; i < 10; i++) await page.keyboard.press('Tab');
	await expect(row(32)).toBeFocused();
});

test('a long export list mounts the rest as it scrolls, ticked with "Tick all"', async ({
	page
}) => {
	const { list, row } = await longExportList(page);
	await page.getByRole('button', { name: 'Tick all', exact: true }).click();
	// The last row arrives by scrolling, a step of 30 at a time.
	for (const i of [59, 89, 119, 149, 179, 199]) {
		await list.evaluate((el) => (el.scrollTop = el.scrollHeight));
		await expect(row(i)).toBeAttached();
	}
	await expect(row(199)).toBeChecked();
	// Another order starts at its first row, not where the last one was left.
	await page.getByRole('button', { name: 'Sort by', exact: true }).click();
	await page.getByRole('option', { name: 'Last changed', exact: true }).click();
	await expect.poll(() => list.evaluate((el) => el.scrollTop)).toBe(0);
});

test('a search finds a row of a long export list that was never mounted', async ({ page }) => {
	const { token, boxes, row } = await longExportList(page);
	await expect(row(150)).toHaveCount(0);
	await page.getByRole('searchbox').fill(`${token} 150`);
	await expect(boxes).toHaveCount(1);
	await expect(row(150)).toBeVisible();
});
