import type { Locator, Page } from '@playwright/test';
import type { Recipe } from '../src/lib/api/recipes';
import type { Collection, CollectionCard, CollectionPage } from '../src/lib/api/collections';
import {
	type Caller,
	cards,
	createCollection,
	createRecipe,
	createUser,
	expect,
	expectNoToast,
	frames,
	holdToasts,
	liveToasts,
	loadFixture,
	openRecipeMenu,
	setCollectionPicture,
	signInAs,
	test,
	uniqueToken
} from './helpers';

/** A recipe of the test's own. */
const ownRecipe = (page: Page, token: string) =>
	createRecipe(page, { ...loadFixture(0), title: `Pie ${token}` });

async function open(page: Page, recipe: Recipe) {
	await page.goto(`/recipes/${recipe.slug}`);
	await expect(page.getByRole('heading', { level: 1, name: recipe.title })).toBeVisible();
}

/** Opens "Add to collection" from the recipe's menu. */
async function openPicker(page: Page) {
	await openRecipeMenu(page);
	await page.getByRole('menuitem', { name: 'Add to collection' }).click();
	const dialog = page.getByRole('dialog', { name: 'Add to collection' });
	await expect(dialog).toBeVisible();
	return dialog;
}

/** Two members of the test's own. */
async function twoMembers(owner: Caller) {
	const { username: mila } = await createUser(owner, { username: 'mila' });
	const { username: jonas } = await createUser(owner, { username: 'jonas' });
	return { mila, jonas };
}

test.beforeEach(async ({ page }) => {
	await holdToasts(page);
});

test('a recipe in no collection shows no pill', async ({ page }) => {
	const recipe = await ownRecipe(page, uniqueToken());
	await open(page, recipe);
	const main = page.getByRole('main');
	await expect(main.getByRole('link', { name: /collection/i })).toHaveCount(0);
	await expect(main.getByRole('button', { name: /collection/i })).toHaveCount(0);
});

test('a recipe in one collection links straight to it', async ({ page }) => {
	const token = uniqueToken();
	const recipe = await ownRecipe(page, token);
	const collection = await createCollection(page, {
		title: `Sunday ${token}`,
		recipeIds: [recipe.id]
	});
	await open(page, recipe);
	const pill = page.getByRole('main').getByRole('link', { name: `In ${collection.title}` });
	await expect(pill).toHaveAttribute('href', new RegExp(`/collections/${collection.slug}$`));
});

test('a recipe in three collections opens their list', async ({ page }) => {
	const token = uniqueToken();
	const recipe = await ownRecipe(page, token);
	const other = await createRecipe(page, { ...loadFixture(1), title: `Tart ${token}` });
	// Created out of title order: the list is by title.
	const c = await createCollection(page, { title: `Gamma ${token}`, recipeIds: [recipe.id] });
	const a = await createCollection(page, {
		title: `Alpha ${token}`,
		recipeIds: [recipe.id, other.id]
	});
	const b = await createCollection(page, {
		title: `Beta ${token}`,
		recipeIds: [recipe.id],
		editPolicy: 'locked'
	});
	await open(page, recipe);

	await page.getByRole('button', { name: 'In 3 collections', exact: true }).click();
	const dialog = page.getByRole('dialog', { name: 'In 3 collections' });
	const rows = dialog.getByRole('link');
	await expect(rows).toHaveCount(3);
	await expect(rows.nth(0)).toContainText(a.title);
	await expect(rows.nth(0)).toContainText('2 recipes');
	await expect(rows.nth(1)).toContainText(b.title);
	await expect(rows.nth(1)).toContainText('1 recipe');
	await expect(rows.nth(1).getByRole('img', { name: 'Locked' })).toBeVisible();
	await expect(rows.nth(2)).toContainText(c.title);
	await expect(rows.nth(0).getByRole('img', { name: 'Locked' })).toHaveCount(0);
	const add = dialog.getByRole('button', { name: 'Add to collection' });
	await expect(add).toBeVisible();
	// Its box, which hover and focus draw, holds its label.
	await expect
		.poll(() => add.evaluate((el) => el.scrollWidth - el.clientWidth))
		.toBeLessThanOrEqual(0);
});

test('a collection without a picture shows the placeholder in the list', async ({ page }) => {
	const token = uniqueToken();
	const recipe = await ownRecipe(page, token);
	const pictured = await createCollection(page, {
		title: `Pictured ${token}`,
		recipeIds: [recipe.id]
	});
	await setCollectionPicture(page, pictured.id);
	const bare = await createCollection(page, { title: `Bare ${token}`, recipeIds: [recipe.id] });
	await open(page, recipe);

	await page.getByRole('button', { name: 'In 2 collections', exact: true }).click();
	const dialog = page.getByRole('dialog', { name: 'In 2 collections' });
	const bareRow = dialog.getByRole('link', { name: bare.title });
	await expect(bareRow.locator('[data-motif="shelf"]')).toBeVisible();
	await expect(bareRow.locator('img')).toHaveCount(0);
	const picturedRow = dialog.getByRole('link', { name: pictured.title });
	await expect(picturedRow.locator('img')).toBeVisible();
	await expect(picturedRow.locator('[data-motif="shelf"]')).toHaveCount(0);
});

test('the recipe menu adds the recipe to a collection', async ({ page }) => {
	const token = uniqueToken();
	const recipe = await ownRecipe(page, token);
	const own = await createCollection(page, { title: `Shelf ${token}` });
	await open(page, recipe);
	const pill = page.getByRole('main').getByRole('link', { name: `In ${own.title}` });

	const dialog = await openPicker(page);
	const box = dialog.getByRole('checkbox', { name: own.title });
	await expect(box).not.toBeChecked();
	await box.click();
	await expect(box).toBeChecked();
	await expect(page.getByText(`Added to “${own.title}”`)).toBeVisible();
	await page.keyboard.press('Escape');
	await expect(dialog).toBeHidden();
	await expect(pill).toBeVisible();
});

test('the recipe menu takes the recipe out of a collection, and Undo puts it back', async ({
	page
}) => {
	const token = uniqueToken();
	const recipe = await ownRecipe(page, token);
	const own = await createCollection(page, { title: `Shelf ${token}`, recipeIds: [recipe.id] });
	await open(page, recipe);
	const pill = page.getByRole('main').getByRole('link', { name: `In ${own.title}` });
	await expect(pill).toBeVisible();

	const dialog = await openPicker(page);
	await dialog.getByRole('checkbox', { name: own.title }).click();
	await expect(page.getByText(`Removed from “${own.title}”`)).toBeVisible();
	await page.keyboard.press('Escape');
	await expect(dialog).toBeHidden();
	await expect(pill).toHaveCount(0);

	await page
		.getByRole('listitem')
		.filter({ hasText: `Removed from “${own.title}”` })
		.getByRole('button', { name: 'Undo' })
		.click();
	await expect(pill).toBeVisible();
});

test('the picker offers only collections the reader may edit', async ({ page, owner }) => {
	const token = uniqueToken();
	const { mila, jonas } = await twoMembers(owner);
	await signInAs(page, mila);
	const recipe = await ownRecipe(page, token);
	const milaOpen = await createCollection(page, { title: `Open ${token}`, editPolicy: 'open' });
	const milaLocked = await createCollection(page, {
		title: `Closed ${token}`,
		editPolicy: 'locked'
	});
	await signInAs(page, jonas);
	const jonasLocked = await createCollection(page, {
		title: `Mine ${token}`,
		editPolicy: 'locked'
	});
	await open(page, recipe);

	const dialog = await openPicker(page);
	await expect(dialog.getByRole('checkbox', { name: milaOpen.title })).toHaveCount(1);
	await expect(dialog.getByRole('checkbox', { name: jonasLocked.title })).toHaveCount(1);
	const lockOf = (title: string) =>
		dialog.locator('li').filter({ hasText: title }).getByRole('img', { name: 'Locked' });
	await expect(lockOf(jonasLocked.title)).toBeVisible();
	await expect(lockOf(milaOpen.title)).toHaveCount(0);
	const boxOf = (title: string) => dialog.getByRole('checkbox', { name: title });
	await expect(boxOf(jonasLocked.title)).toHaveAccessibleDescription('Locked');
	await expect(boxOf(milaOpen.title)).toHaveAccessibleDescription('');
	await expect(dialog.getByRole('checkbox', { name: milaLocked.title })).toHaveCount(0);
});

test('a reader adds a recipe they may not edit to their own collection', async ({
	page,
	owner
}) => {
	const token = uniqueToken();
	const { mila, jonas } = await twoMembers(owner);
	await signInAs(page, mila);
	const recipe = await createRecipe(page, {
		...loadFixture(0),
		title: `Locked pie ${token}`,
		editPolicy: 'locked'
	});
	await signInAs(page, jonas);
	const own = await createCollection(page, { title: `Jonas ${token}` });
	await open(page, recipe);

	const dialog = await openPicker(page);
	await dialog.getByRole('checkbox', { name: own.title }).click();
	await expect(page.getByText(`Added to “${own.title}”`)).toBeVisible();
	await page.keyboard.press('Escape');
	await expect(page.getByRole('main').getByRole('link', { name: `In ${own.title}` })).toBeVisible();
});

test('with more than eight collections a search field narrows the list', async ({ page }) => {
	const token = uniqueToken();
	const recipe = await ownRecipe(page, token);
	const titles: string[] = [];
	for (let i = 0; i < 9; i++) {
		titles.push((await createCollection(page, { title: `Shelf ${uniqueToken()}` })).title);
	}
	await open(page, recipe);

	const dialog = await openPicker(page);
	const search = dialog.getByLabel('Search collections');
	await search.fill(titles[4].split(' ')[1]);
	await expect(dialog.getByRole('checkbox')).toHaveCount(1);
	await expect(dialog.getByRole('checkbox', { name: titles[4] })).toBeVisible();
	const plus = dialog.getByRole('button', { name: 'New collection…' }).locator('svg');
	const under = (await plus.boundingBox())!.x;
	await search.fill(`${token}zz`);
	await expect(dialog.getByRole('checkbox')).toHaveCount(0);
	// It keeps its place under the pictures, no hit or not.
	expect((await plus.boundingBox())!.x).toBe(under);
	await expect(dialog.getByRole('status')).toHaveText(`No collection called “${token}zz”.`);
	// What was not found is what the new one is called.
	await dialog.getByRole('button', { name: 'New collection…' }).click();
	const title = dialog.getByLabel('Title of the new collection');
	await expect(title).toHaveValue(`${token}zz`);
	await dialog.getByRole('button', { name: 'Clear search' }).click();
	await expect(search).toHaveValue('');
	await expect(search).toBeFocused();
	await expect(dialog.getByRole('checkbox', { name: titles[0] })).toHaveCount(1);
});

const inPicker = (dialog: Locator, token: string) => dialog.getByRole('checkbox', { name: token });

/** The names of the picker's rows that hold `token`, top to bottom. */
const rowNames = (dialog: Locator, token: string) =>
	inPicker(dialog, token).evaluateAll((all) => all.map((el) => el.getAttribute('aria-label')));

test('collections that hold the recipe lead the picker, and a tick moves none', async ({
	page
}) => {
	const token = uniqueToken();
	const recipe = await ownRecipe(page, token);
	// Newest first, as the list has them: 9 down to 0.
	const held = [1, 4, 8];
	for (let i = 0; i < 10; i++) {
		await createCollection(page, {
			title: `Shelf ${i} ${token}`,
			recipeIds: held.includes(i) ? [recipe.id] : []
		});
	}
	const names = (order: number[]) => order.map((i) => `Shelf ${i} ${token}`);
	const first = names([8, 4, 1, 9, 7, 6, 5, 3, 2, 0]);
	await open(page, recipe);
	const dialog = await openPicker(page);
	await expect(inPicker(dialog, token)).toHaveCount(10);
	expect(await rowNames(dialog, token)).toEqual(first);

	await dialog.getByRole('checkbox', { name: names([4])[0] }).click();
	await expect(page.getByText(`Removed from “${names([4])[0]}”`)).toBeVisible();
	await dialog.getByRole('checkbox', { name: names([0])[0] }).click();
	await expect(page.getByText(`Added to “${names([0])[0]}”`)).toBeVisible();
	expect(await rowNames(dialog, token)).toEqual(first);
	await dialog.getByLabel('Search collections').fill(token);
	await expect.poll(() => rowNames(dialog, token)).toEqual(first);

	await page.keyboard.press('Escape');
	await expect(dialog).toBeHidden();
	// Clicked past the toasts of the two ticks, which still stand over the button. Not
	// by key: the menu focuses its first item twice, and a quick Enter lands there.
	await page.getByRole('button', { name: 'More actions', exact: true }).press('Enter');
	await page.getByRole('menuitem', { name: 'Add to collection' }).dispatchEvent('click');
	await expect(inPicker(dialog, token)).toHaveCount(10);
	expect(await rowNames(dialog, token)).toEqual(names([8, 1, 0, 9, 7, 6, 5, 4, 3, 2]));
});

test('"Done" closes the picker on a phone', { tag: '@mobile-only' }, async ({ page }) => {
	const recipe = await ownRecipe(page, uniqueToken());
	await open(page, recipe);
	const dialog = await openPicker(page);
	await dialog.getByRole('button', { name: 'Done' }).click();
	await expect(dialog).toBeHidden();
});

const recipeIds = async (page: Page, id: string) =>
	((await (await page.request.get(`/api/v1/collections/${id}`)).json()) as Collection).recipes.map(
		(r) => r.id
	);

const undoOf = (page: Page, text: string) =>
	page.getByRole('listitem').filter({ hasText: text }).getByRole('button', { name: 'Undo' });

test('Undo puts a recipe back where it stood', async ({ page }) => {
	const token = uniqueToken();
	const recipe = await ownRecipe(page, token);
	const others = [
		await createRecipe(page, { ...loadFixture(1), title: `Tart ${token}` }),
		await createRecipe(page, { ...loadFixture(1), title: `Cake ${token}` })
	];
	const order = [recipe.id, ...others.map((r) => r.id)];
	const shelf = await createCollection(page, { title: `Shelf ${token}`, recipeIds: order });
	await open(page, recipe);
	const dialog = await openPicker(page);
	await dialog.getByRole('checkbox', { name: shelf.title }).click();
	const removed = `Removed from “${shelf.title}”`;
	await expect(page.getByText(removed)).toBeVisible();
	expect(await recipeIds(page, shelf.id)).toEqual(order.slice(1));
	await page.keyboard.press('Escape');
	await expect(dialog).toBeHidden();
	await undoOf(page, removed).click();
	await expect.poll(() => recipeIds(page, shelf.id)).toEqual(order);
});

test(
	'after a tap on Undo the next tap in the picker does its work',
	{ tag: ['@mobile-only', '@webkit-phone'] },
	async ({ page }) => {
		const token = uniqueToken();
		const recipe = await ownRecipe(page, token);
		const shelf = await createCollection(page, { title: `Shelf ${token}` });
		await open(page, recipe);
		const dialog = await openPicker(page);
		const box = dialog.getByRole('checkbox', { name: shelf.title });
		const undo = undoOf(page, `Added to “${shelf.title}”`);
		// On the row's words, whose tap ticks through the label.
		const row = dialog.getByText(shelf.title);
		await row.tap();
		await undo.tap();
		await expect(box).not.toBeChecked();
		await expect(undo).toHaveCount(0);
		await row.tap();
		await expect(box).toBeChecked();
		await undo.tap();
		await expect(box).not.toBeChecked();
		await dialog.getByRole('button', { name: 'New collection…' }).tap();
		await expect(dialog.getByLabel('Title of the new collection')).toBeVisible();
	}
);

test(
	'a toast leaves the picker its Close in a low window',
	{ tag: '@desktop-only' },
	async ({ page }) => {
		await page.setViewportSize({ width: 1024, height: 768 });
		const token = uniqueToken();
		const recipe = await ownRecipe(page, token);
		// More than eight: the search and the list at their full height.
		for (let i = 0; i < 9; i++) await createCollection(page, { title: `Shelf ${i} ${token}` });
		await open(page, recipe);
		const dialog = await openPicker(page);
		await dialog.getByRole('checkbox', { name: `Shelf 8 ${token}` }).click();
		const toast = page.locator('[data-sonner-toast]');
		await expect(toast).toBeVisible();
		const gap = async () => {
			const over = (await toast.boundingBox())!;
			const close = (await dialog.getByRole('button', { name: 'Close' }).boundingBox())!;
			const field = (await dialog.getByLabel('Search collections').boundingBox())!;
			return Math.min(close.y, field.y) - (over.y + over.height);
		};
		await expect.poll(gap).toBeGreaterThan(0);
	}
);

test('Undo works after the recipe page is left', async ({ page }) => {
	const token = uniqueToken();
	const recipe = await ownRecipe(page, token);
	const shelf = await createCollection(page, { title: `Shelf ${token}` });
	await page.goto(`/?q=${token}`);
	await cards(page).filter({ hasText: recipe.title }).click();
	await expect(page.getByRole('heading', { level: 1, name: recipe.title })).toBeVisible();
	const dialog = await openPicker(page);
	await dialog.getByRole('checkbox', { name: shelf.title }).click();
	const added = `Added to “${shelf.title}”`;
	await expect(page.getByText(added)).toBeVisible();
	await page.keyboard.press('Escape');
	await expect(dialog).toBeHidden();
	await page.goBack();
	await expect(cards(page).filter({ hasText: recipe.title })).toBeVisible();
	await undoOf(page, added).click();
	await expect.poll(() => recipeIds(page, shelf.id)).toEqual([]);
});

test('a long name is whole in either pill, which has its row to itself', async ({ page }) => {
	const token = uniqueToken();
	const recipe = await ownRecipe(page, token);
	const names = [
		`Weihnachtsplätzchensammlungsschublade${token}`,
		`Everything my grandmother baked for the whole village on the Sundays before Christmas ${token}`
	];
	await createCollection(page, { title: names[0], recipeIds: [recipe.id] });
	await createRecipe(page, {
		...loadFixture(0),
		title: names[1],
		steps: [],
		ingredientGroups: [
			{
				name: null,
				ingredients: [
					{
						quantity: 1,
						unit: null,
						name: recipe.title,
						note: null,
						linkedRecipeId: recipe.id,
						linkedAs: 'servings'
					}
				]
			}
		]
	});
	for (const width of [320, 820]) {
		await page.setViewportSize({ width, height: 900 });
		await open(page, recipe);
		const main = page.getByRole('main');
		const boxes = [];
		for (const pill of [
			main.getByRole('link', { name: `In ${names[0]}` }),
			main.getByRole('link', { name: `Used in ${names[1]}` })
		]) {
			boxes.push((await pill.boundingBox())!);
			// Nothing of the name is cut or runs out of the pill.
			const text = pill.locator(':scope > span').last();
			await expect
				.poll(() =>
					text.evaluate((el) => {
						const range = document.createRange();
						range.selectNodeContents(el);
						const ink = range.getBoundingClientRect();
						const frame = el.parentElement!.getBoundingClientRect();
						return [
							el.scrollWidth <= el.clientWidth,
							el.scrollHeight <= el.clientHeight,
							ink.left >= frame.left && ink.right <= frame.right,
							ink.top >= frame.top && ink.bottom <= frame.bottom
						];
					})
				)
				.toEqual([true, true, true, true]);
		}
		// The collection first, the other below it; the long one took a second line.
		expect(boxes[1].y).toBeGreaterThanOrEqual(boxes[0].y + boxes[0].height);
		expect(boxes[1].height).toBeGreaterThan(50);
	}
});

test('a collection that slid onto the next page shows once', async ({ page }) => {
	const token = uniqueToken();
	const recipe = await ownRecipe(page, token);
	const own = await createCollection(page, { title: `Slid ${token}` });
	await open(page, recipe);
	// One created between the two requests moves page 1's last onto page 2.
	const card: CollectionCard = { ...own, preview: [], recipeIds: [] };
	await page.route('**/api/v1/collections?*', async (route) => {
		const n = Number(new URL(route.request().url()).searchParams.get('page'));
		const others = Array.from({ length: 99 }, (_, i) => ({
			...card,
			id: `o${i}`,
			title: `O ${i}`
		}));
		const last = { ...card, id: 'last', title: 'Last', recipeIds: [recipe.id] };
		const items = n === 1 ? [...others, card] : [card, last];
		await route.fulfill({ json: { items, page: n, limit: 100, total: 102 } });
	});
	const dialog = await openPicker(page);
	// From the second page, membership included.
	await expect(dialog.getByRole('checkbox', { name: 'Last' })).toBeChecked();
	await expect(dialog.getByRole('checkbox', { name: own.title })).toHaveCount(1);
});

test('without a collection to edit the picker offers only a new one', async ({ page }) => {
	const recipe = await ownRecipe(page, uniqueToken());
	// Other tests' collections are open to everyone; an instance of its own is the stub.
	const card = (title: string): CollectionCard => ({
		id: title,
		slug: title,
		title,
		description: '',
		recipeCount: 0,
		picture: null,
		locked: true,
		canEdit: false,
		createdBy: { id: 'x', username: 'x', displayName: 'X', color: 'amber', avatarId: null },
		preview: [],
		recipeIds: []
	});
	const stub: CollectionPage = {
		items: [card('Ours'), card('Theirs')],
		page: 1,
		limit: 100,
		total: 2
	};
	await page.route('**/api/v1/collections?*', (route) => route.fulfill({ json: stub }));
	await open(page, recipe);

	const dialog = await openPicker(page);
	await expect(
		dialog.getByText(
			'There is no collection you may add to yet. Start one, and this recipe goes in first.'
		)
	).toBeVisible();
	await expect(dialog.getByRole('checkbox')).toHaveCount(0);
	await expect(dialog.getByRole('button', { name: 'New collection…' })).toBeVisible();

	// With none at all it is not a matter of rights.
	stub.items = [];
	await page.keyboard.press('Escape');
	await expect(dialog).toBeHidden();
	await openPicker(page);
	await expect(dialog.getByRole('status')).toHaveText(
		'There are no collections yet. Start one, and this recipe goes in first.'
	);
});

/** Makes a collection with "New collection …"; answers its row's box. */
async function createInPicker(dialog: Locator, title: string) {
	await dialog.getByRole('button', { name: 'New collection…' }).click();
	await dialog.getByLabel('Title of the new collection').fill(title);
	await dialog.getByRole('button', { name: 'Create' }).click();
	const box = dialog.getByRole('checkbox', { name: title });
	await expect(box).toBeChecked();
	return box;
}

test('a new collection is created from the picker with the recipe in it', async ({ page }) => {
	const token = uniqueToken();
	const recipe = await ownRecipe(page, token);
	await open(page, recipe);

	const dialog = await openPicker(page);
	await dialog.getByRole('button', { name: 'New collection…' }).click();
	const create = dialog.getByRole('button', { name: 'Create' });
	await expect(create).toBeDisabled();
	const title = `Grill ${token}`;
	await dialog.getByLabel('Title of the new collection').fill(title);
	await create.click();
	const box = dialog.getByRole('checkbox', { name: title });
	await expect(box).toBeChecked();
	// The form went with its button: the focus is on the new row.
	await expect(box).toBeFocused();
	await expect(page.getByText(`Collection “${title}” created`)).toBeVisible();

	const found = (await (
		await page.request.get(`/api/v1/collections?q=${token}`)
	).json()) as CollectionPage;
	expect(found.items.map((c) => c.title)).toEqual([title]);
	const made = (await (
		await page.request.get(`/api/v1/collections/${found.items[0].id}`)
	).json()) as Collection;
	expect(made.recipes.map((r) => r.id)).toEqual([recipe.id]);
});

test('the title of a new collection is left for the list before the picker', async ({
	page,
	isMobile
}) => {
	const token = uniqueToken();
	const recipe = await ownRecipe(page, token);
	await createCollection(page, { title: `Shelf ${token}` });
	await open(page, recipe);
	const dialog = await openPicker(page);
	const add = dialog.getByRole('button', { name: 'New collection…' });
	const field = dialog.getByLabel('Title of the new collection');
	const done = dialog.getByRole('button', { name: isMobile ? 'Done' : 'Close' });
	await expect(done).toBeVisible();

	await add.click();
	await field.fill('Half a ti');
	await expect(done).toHaveCount(0);
	await dialog.getByRole('button', { name: 'Cancel' }).click();
	await expect(field).toHaveCount(0);
	await expect(add).toBeFocused();
	await expect(done).toBeVisible();

	await add.click();
	await expect(field).toHaveValue('');
	await page.keyboard.press('Escape');
	await expect(add).toBeFocused();
	await page.keyboard.press('Escape');
	await expect(dialog).toBeHidden();
});

test('Undo of a new collection takes the collection away', async ({ page }) => {
	const token = uniqueToken();
	const recipe = await ownRecipe(page, token);
	await open(page, recipe);
	const dialog = await openPicker(page);
	await createInPicker(dialog, `Grill ${token}`);
	await undoOf(page, `Collection “Grill ${token}” created`).click();
	await expect(dialog.getByRole('checkbox', { name: `Grill ${token}` })).toHaveCount(0);
	const found = await page.request.get(`/api/v1/collections?q=${token}`);
	expect(((await found.json()) as CollectionPage).items).toEqual([]);
	await page.keyboard.press('Escape');
	await expect(page.getByRole('main').getByRole('link', { name: /^In / })).toHaveCount(0);
});

test(
	'a long title leaves the toast three lines',
	{ tag: '@mobile-only' },
	async ({ page, owner }) => {
		const token = uniqueToken();
		// The longer words.
		const { username } = await createUser(owner, { locale: 'de' });
		await signInAs(page, username);
		const recipe = await ownRecipe(page, token);
		const title = `Omas liebste Weihnachtsbäckerei für die ganze Familie ${token}`;
		await createCollection(page, { title });
		await page.setViewportSize({ width: 360, height: 780 });
		await open(page, recipe);
		await page
			.getByRole('button', { name: 'Weitere Aktionen', exact: true })
			.filter({ visible: true })
			.click();
		await page.getByRole('menuitem', { name: 'Zur Sammlung hinzufügen' }).click();
		const dialog = page.getByRole('dialog');
		const lines = (text: string) => async () =>
			page
				.locator('[data-sonner-toast]')
				.filter({ hasText: text })
				.locator('[data-title]')
				.evaluate((el) => el.clientHeight / parseFloat(getComputedStyle(el).lineHeight));
		const box = dialog.getByRole('checkbox', { name: title });
		await box.click();
		await expect.poll(lines('gelegt')).toBeLessThan(3.5);
		await expect(box).toBeChecked();
		await box.click();
		await expect.poll(lines('genommen')).toBeLessThan(3.5);
		await dialog.getByRole('button', { name: 'Neue Sammlung …' }).click();
		await dialog.getByLabel('Titel der neuen Sammlung').fill(title);
		await dialog.getByRole('button', { name: 'Anlegen' }).click();
		await expect.poll(lines('angelegt')).toBeLessThan(3.5);
	}
);

test('Undo of a new collection others filled only takes the recipe out', async ({ page }) => {
	const token = uniqueToken();
	const recipe = await ownRecipe(page, token);
	const other = await createRecipe(page, { ...loadFixture(1), title: `Tart ${token}` });
	await open(page, recipe);
	const dialog = await openPicker(page);
	const box = await createInPicker(dialog, `Grill ${token}`);
	const found = await page.request.get(`/api/v1/collections?q=${token}`);
	const { id } = ((await found.json()) as CollectionPage).items[0];
	const added = await page.request.put(`/api/v1/collections/${id}/recipes/${other.id}`);
	expect(added.ok(), await added.text()).toBeTruthy();
	await undoOf(page, `Collection “Grill ${token}” created`).click();
	await expect(box).not.toBeChecked();
	await expect.poll(() => recipeIds(page, id)).toEqual([other.id]);
	// The row counts what the others put in, and the toast says why it is still there.
	await expect(dialog.locator(`[data-collection="${id}"]`)).toContainText('1 recipe');
	await expect(liveToasts(page, 'stays because it changed in the meantime')).toBeVisible();
});

/** Creates a collection while the list loads: every list asked for by now is
 * read at once and lands on `release`, the later ones as they come. */
async function createOverHeldList(page: Page, token: string) {
	const recipe = await ownRecipe(page, token);
	const shelf = await createCollection(page, { title: `Shelf ${token}` });
	await open(page, recipe);
	let release = () => {};
	const held = new Promise<void>((resolve) => (release = resolve));
	let read = 0;
	await page.route('**/api/v1/collections?*', async (route) => {
		const response = await route.fetch();
		if (++read <= 2) await held;
		await route.fulfill({ response }).catch(() => {});
	});
	const dialog = await openPicker(page);
	await expect.poll(() => read).toBe(1);
	const box = await createInPicker(dialog, `Grill ${token}`);
	// Read anew, with the collection just made.
	await expect.poll(() => read).toBe(2);
	return { release, dialog, box, shelf: dialog.getByRole('checkbox', { name: shelf.title }) };
}

test('a list read before Undo does not bring the new collection back', async ({ page }) => {
	const token = uniqueToken();
	const { release, box, shelf } = await createOverHeldList(page, token);
	await undoOf(page, `Collection “Grill ${token}” created`).click();
	await expect(box).toHaveCount(0);
	release();
	await expect(shelf).toBeVisible();
	await expect(box).toHaveCount(0);
});

test('Undo works after the page is left while its list still loads', async ({ page }) => {
	const token = uniqueToken();
	const errors: Error[] = [];
	page.on('pageerror', (error) => errors.push(error));
	const { release, box } = await createOverHeldList(page, token);
	await expect(box).toBeChecked();
	const { id } = (
		(await (
			await page.request.get(`/api/v1/collections?q=${token}+Grill`)
		).json()) as CollectionPage
	).items[0];
	// In the page: the open picker covers the button.
	await page
		.getByRole('button', { name: 'Back', exact: true, includeHidden: true })
		.first()
		.evaluate((el: HTMLElement) => el.click());
	await expect(page).toHaveURL(/\/$/);
	await expect(cards(page).first()).toBeVisible();
	const deleted = page.waitForResponse(
		(r) => r.request().method() === 'DELETE' && r.url().endsWith(`/api/v1/collections/${id}`)
	);
	await undoOf(page, `Collection “Grill ${token}” created`).click();
	expect((await deleted).status()).toBe(204);
	// The page has the answer, and would have asked for the list again by now.
	await frames(page);
	release();
	expect(errors).toEqual([]);
});

test('a list read before others filled the collection keeps no count', async ({ page }) => {
	const token = uniqueToken();
	const { release, dialog, box, shelf } = await createOverHeldList(page, token);
	const other = await createRecipe(page, { ...loadFixture(1), title: `Tart ${token}` });
	const found = await page.request.get(`/api/v1/collections?q=${token}+Grill`);
	const { id } = ((await found.json()) as CollectionPage).items[0];
	const added = await page.request.put(`/api/v1/collections/${id}/recipes/${other.id}`);
	expect(added.ok(), await added.text()).toBeTruthy();
	// The list lands while the recipe is on its way out.
	let letGo = () => {};
	const leaving = new Promise<void>((resolve) => (letGo = resolve));
	await page.route(`**/api/v1/collections/${id}/recipes/*`, async (route) => {
		await leaving;
		await route.continue();
	});
	const asked = page.waitForRequest((r) => r.method() === 'DELETE');
	await undoOf(page, `Collection “Grill ${token}” created`).click();
	await asked;
	release();
	await expect(shelf).toBeVisible();
	letGo();
	await expect(box).not.toBeChecked();
	await expect(dialog.locator(`[data-collection="${id}"]`)).toContainText('1 recipe');
});

test('Undo of a new collection leaves what others wrote into it', async ({ page }) => {
	const token = uniqueToken();
	const recipe = await ownRecipe(page, token);
	await open(page, recipe);
	const dialog = await openPicker(page);
	const box = await createInPicker(dialog, `Grill ${token}`);
	const found = await page.request.get(`/api/v1/collections?q=${token}`);
	const { id, title } = ((await found.json()) as CollectionPage).items[0];
	const written = await page.request.put(`/api/v1/collections/${id}`, {
		data: { title, description: 'Für den Sommer', recipeIds: [recipe.id] }
	});
	expect(written.ok(), await written.text()).toBeTruthy();
	await undoOf(page, `Collection “${title}” created`).click();
	await expect(liveToasts(page, 'stays because it changed in the meantime')).toBeVisible();
	await expect(box).not.toBeChecked();
	const kept = await page.request.get(`/api/v1/collections/${id}`);
	expect(await kept.json()).toMatchObject({ description: 'Für den Sommer', recipes: [] });
});

test('a new try in the picker takes the error of the one before', async ({ page }) => {
	const token = uniqueToken();
	const recipe = await ownRecipe(page, token);
	const own = await createCollection(page, { title: `Shelf ${token}` });
	await open(page, recipe);
	const dialog = await openPicker(page);
	const box = dialog.getByRole('checkbox', { name: own.title });
	const write = `**/api/v1/collections/${own.id}/recipes/${recipe.id}`;
	await page.route(write, (route) => route.abort());
	await box.click();
	await expect(liveToasts(page, `“${own.title}” could not be changed.`)).toBeVisible();
	await page.unroute(write);
	await box.click();
	await expect(liveToasts(page, `Added to “${own.title}”`)).toBeVisible();
	await expectNoToast(page, `“${own.title}” could not be changed.`);

	const create = '**/api/v1/collections';
	await page.route(create, (route) =>
		route.request().method() === 'POST' ? route.abort() : route.fallback()
	);
	await dialog.getByRole('button', { name: 'New collection…' }).click();
	await dialog.getByLabel('Title of the new collection').fill(`Grill ${token}`);
	await dialog.getByRole('button', { name: 'Create' }).click();
	await expect(liveToasts(page, 'Check your connection')).toBeVisible();
	await page.unroute(create);
	await dialog.getByRole('button', { name: 'Create' }).click();
	await expect(liveToasts(page, `Collection “Grill ${token}” created`)).toBeVisible();
	await expectNoToast(page, 'Check your connection');
});

test('a tick the service refuses goes back', async ({ page }) => {
	const token = uniqueToken();
	const recipe = await ownRecipe(page, token);
	const own = await createCollection(page, { title: `Shelf ${token}` });
	await page.route(`**/api/v1/collections/${own.id}/recipes/${recipe.id}`, (route) =>
		route.fulfill({
			status: 403,
			contentType: 'application/problem+json',
			json: { title: 'Forbidden', status: 403, errors: [{ code: 'locked', location: '' }] }
		})
	);
	await open(page, recipe);

	const dialog = await openPicker(page);
	const box = dialog.getByRole('checkbox', { name: own.title });
	await box.click();
	await expect(page.getByText(`“${own.title}” is locked now.`)).toBeVisible();
	await expect(box).not.toBeChecked();
});

test('refusals name what went wrong', async ({ page }) => {
	const token = uniqueToken();
	const recipe = await ownRecipe(page, token);
	const gone = await createCollection(page, { title: `Gone ${token}` });
	const full = await createCollection(page, { title: `Full ${token}` });
	const refuse = (id: string, status: number, errors: object[]) =>
		page.route(`**/api/v1/collections/${id}/recipes/${recipe.id}`, (route) =>
			route.fulfill({
				status,
				contentType: 'application/problem+json',
				json: { title: 'Refused', status, errors }
			})
		);
	// The service answers both a deleted collection and a deleted recipe with this 404.
	await refuse(gone.id, 404, []);
	await refuse(full.id, 422, [{ code: 'too_many', location: 'path.recipeId' }]);
	await open(page, recipe);

	const dialog = await openPicker(page);
	await dialog.getByRole('checkbox', { name: gone.title }).click();
	await expect(page.getByText(`“${gone.title}” or this recipe no longer exists.`)).toBeVisible();
	await dialog.getByRole('checkbox', { name: full.title }).click();
	await expect(page.getByText(`“${full.title}” is full.`)).toBeVisible();
	await expect(dialog.getByRole('checkbox', { name: full.title })).not.toBeChecked();
});

test('Undo takes out the recipe it was for, after moving on to another', async ({ page }) => {
	const token = uniqueToken();
	const first = await ownRecipe(page, token);
	const second = await createRecipe(page, { ...loadFixture(1), title: `Tart ${token}` });
	const shelf = await createCollection(page, { title: `Shelf ${token}`, recipeIds: [second.id] });
	await open(page, first);

	const dialog = await openPicker(page);
	await dialog.getByRole('checkbox', { name: shelf.title }).click();
	await expect(page.getByText(`Added to “${shelf.title}”`)).toBeVisible();
	await page.keyboard.press('Escape');
	await expect(dialog).toBeHidden();
	// A client-side move to the other recipe: SvelteKit keeps the page's component.
	await page.evaluate((href) => {
		const a = Object.assign(document.createElement('a'), { href });
		document.body.append(a);
		a.click();
	}, `/recipes/${second.slug}`);
	await expect(page.getByRole('heading', { level: 1, name: second.title })).toBeVisible();
	await page
		.getByRole('listitem')
		.filter({ hasText: `Added to “${shelf.title}”` })
		.getByRole('button', { name: 'Undo' })
		.click();

	await expect
		.poll(async () => {
			const c = (await (
				await page.request.get(`/api/v1/collections/${shelf.id}`)
			).json()) as Collection;
			return c.recipes.map((r) => r.id);
		})
		.toEqual([second.id]);
});

test('two quick ticks on one box end as the second says', async ({ page }) => {
	const token = uniqueToken();
	const recipe = await ownRecipe(page, token);
	const shelf = await createCollection(page, { title: `Shelf ${token}` });
	let release = () => {};
	const held = new Promise<void>((resolve) => (release = resolve));
	await page.route(`**/api/v1/collections/${shelf.id}/recipes/${recipe.id}`, async (route) => {
		if (route.request().method() === 'PUT') await held;
		await route.continue();
	});
	await open(page, recipe);

	const dialog = await openPicker(page);
	const box = dialog.getByRole('checkbox', { name: shelf.title });
	await box.click();
	await expect(box).toBeChecked();
	await box.click();
	await expect(box).not.toBeChecked();
	release();

	await expect(page.getByText(`Removed from “${shelf.title}”`)).toBeVisible();
	await expect
		.poll(async () => {
			const c = (await (
				await page.request.get(`/api/v1/collections/${shelf.id}`)
			).json()) as Collection;
			return c.recipes.length;
		})
		.toBe(0);
	await expect(page.getByText(`Added to “${shelf.title}”`)).toHaveCount(0);
	await expect(box).not.toBeChecked();
});

test('the picker ticks what the service holds, not what the page was given', async ({ page }) => {
	const token = uniqueToken();
	const recipe = await ownRecipe(page, token);
	const shelf = await createCollection(page, { title: `Shelf ${token}` });
	await open(page, recipe);
	// Someone else adds it while the page stands.
	const put = await page.request.put(`/api/v1/collections/${shelf.id}/recipes/${recipe.id}`);
	expect(put.ok()).toBeTruthy();

	const dialog = await openPicker(page);
	await expect(dialog.getByRole('checkbox', { name: shelf.title })).toBeChecked();
});

test('an older reload of the recipe does not overwrite the pill', async ({ page }) => {
	const token = uniqueToken();
	const recipe = await ownRecipe(page, token);
	const a = await createCollection(page, { title: `Alpha ${token}` });
	const b = await createCollection(page, { title: `Beta ${token}` });
	await open(page, recipe);
	// The first reload's answer, fetched at once, arrives only when released.
	let release = () => {};
	const held = new Promise<void>((resolve) => (release = resolve));
	let reloads = 0;
	await page.route(`**/api/v1/recipes/by-slug/${recipe.slug}`, async (route) => {
		const response = await route.fetch();
		if (++reloads === 1) await held;
		await route.fulfill({ response });
	});

	const dialog = await openPicker(page);
	await dialog.getByRole('checkbox', { name: a.title }).click();
	await expect(page.getByText(`Added to “${a.title}”`)).toBeVisible();
	await expect.poll(() => reloads).toBe(1);
	await dialog.getByRole('checkbox', { name: b.title }).click();
	await page.keyboard.press('Escape');
	const pill = page
		.getByRole('main')
		.getByRole('button', { name: 'In 2 collections', exact: true });
	await expect(pill).toBeVisible();

	const stale = page.waitForResponse(`**/api/v1/recipes/by-slug/${recipe.slug}`);
	release();
	await stale;
	await frames(page);
	await expect(pill).toBeVisible();
});

test('closing the picker gives focus back to what opened it', async ({ page }) => {
	const token = uniqueToken();
	const recipe = await ownRecipe(page, token);
	await createCollection(page, { title: `Alpha ${token}`, recipeIds: [recipe.id] });
	await createCollection(page, { title: `Beta ${token}`, recipeIds: [recipe.id] });
	await open(page, recipe);

	let dialog = await openPicker(page);
	await page.keyboard.press('Escape');
	await expect(dialog).toBeHidden();
	await expect(page.getByRole('button', { name: 'More actions', exact: true })).toBeFocused();

	const pill = page
		.getByRole('main')
		.getByRole('button', { name: 'In 2 collections', exact: true });
	await pill.click();
	await page
		.getByRole('dialog', { name: 'In 2 collections' })
		.getByRole('button', { name: 'Add to collection' })
		.click();
	dialog = page.getByRole('dialog', { name: 'Add to collection' });
	await expect(dialog).toBeVisible();
	await page.keyboard.press('Escape');
	await expect(dialog).toBeHidden();
	await expect(pill).toBeFocused();
});

test('two quick ticks both refused leave the box as the service has it', async ({ page }) => {
	const token = uniqueToken();
	const recipe = await ownRecipe(page, token);
	const shelf = await createCollection(page, { title: `Shelf ${token}` });
	let release = () => {};
	const held = new Promise<void>((resolve) => (release = resolve));
	await page.route(`**/api/v1/collections/${shelf.id}/recipes/${recipe.id}`, async (route) => {
		if (route.request().method() === 'PUT') await held;
		await route.fulfill({
			status: 403,
			contentType: 'application/problem+json',
			json: { title: 'Forbidden', status: 403, errors: [{ code: 'locked', location: '' }] }
		});
	});
	await open(page, recipe);
	const dialog = await openPicker(page);
	const box = dialog.getByRole('checkbox', { name: shelf.title });
	await box.click();
	await box.click();
	release();
	await expect(page.getByText(`“${shelf.title}” is locked now.`)).toBeVisible();
	await expect(box).not.toBeChecked();
	await expect(dialog.locator('li').filter({ hasText: shelf.title })).toContainText(
		'No recipes yet'
	);
});

test('a tick that went through shows on the page though the next one is refused', async ({
	page
}) => {
	const token = uniqueToken();
	const recipe = await ownRecipe(page, token);
	const shelf = await createCollection(page, { title: `Shelf ${token}` });
	let release = () => {};
	const held = new Promise<void>((resolve) => (release = resolve));
	await page.route(`**/api/v1/collections/${shelf.id}/recipes/${recipe.id}`, async (route) => {
		if (route.request().method() === 'DELETE') return route.fulfill({ status: 500, json: {} });
		await held;
		await route.continue();
	});
	await open(page, recipe);
	const dialog = await openPicker(page);
	const box = dialog.getByRole('checkbox', { name: shelf.title });
	await box.click();
	await box.click();
	release();
	await expect(page.getByText(`“${shelf.title}” could not be changed.`)).toBeVisible();
	await expect(box).toBeChecked();
	await page.keyboard.press('Escape');
	await expect(
		page.getByRole('main').getByRole('link', { name: `In ${shelf.title}` })
	).toBeVisible();
});

test('the picker opened again during a write ends on what was written', async ({ page }) => {
	const token = uniqueToken();
	const recipe = await ownRecipe(page, token);
	const shelf = await createCollection(page, { title: `Shelf ${token}` });
	let release = () => {};
	const held = new Promise<void>((resolve) => (release = resolve));
	await page.route(`**/api/v1/collections/${shelf.id}/recipes/${recipe.id}`, async (route) => {
		await held;
		await route.continue();
	});
	await open(page, recipe);
	let dialog = await openPicker(page);
	await dialog.getByRole('checkbox', { name: shelf.title }).click();
	await page.keyboard.press('Escape');
	await expect(dialog).toBeHidden();
	dialog = await openPicker(page);
	const box = dialog.getByRole('checkbox', { name: shelf.title });
	const row = dialog.locator('li').filter({ hasText: shelf.title });
	await expect(box).toBeVisible();
	release();
	await expect(page.getByText(`Added to “${shelf.title}”`)).toBeVisible();
	await expect(box).toBeChecked();
	await expect(row).toContainText('1 recipe');
	// Undo moves the row on screen, though it was made before this list was loaded.
	await page.getByRole('button', { name: 'Undo', exact: true }).dispatchEvent('click');
	await expect(box).not.toBeChecked();
	await expect(row).toContainText('No recipes yet');
});

test('a collection created while the list loads stays in it', async ({ page }) => {
	const token = uniqueToken();
	const recipe = await ownRecipe(page, token);
	const shelf = await createCollection(page, { title: `Shelf ${token}` });
	await open(page, recipe);
	// The first answer, read before the new one exists, arrives when released.
	let release = () => {};
	const held = new Promise<void>((resolve) => (release = resolve));
	let asked = 0;
	await page.route('**/api/v1/collections?*', async (route) => {
		const response = await route.fetch();
		if (++asked === 1) await held;
		await route.fulfill({ response });
	});
	const dialog = await openPicker(page);
	await expect.poll(() => asked).toBe(1);
	await dialog.getByRole('button', { name: 'New collection…' }).click();
	await dialog.getByLabel('Title of the new collection').fill(`Grill ${token}`);
	await dialog.getByRole('button', { name: 'Create' }).click();
	const made = dialog.getByRole('checkbox', { name: `Grill ${token}` });
	await expect(made).toBeChecked();
	release();
	await frames(page, 4);
	await expect(made).toBeChecked();
	await expect(dialog.getByRole('checkbox', { name: shelf.title })).toHaveCount(1);
});

test('a list that brings the new collection ahead of its answer shows it once', async ({
	page
}) => {
	const token = uniqueToken();
	const recipe = await ownRecipe(page, token);
	const title = `Grill ${token}`;
	await open(page, recipe);
	const errors: string[] = [];
	page.on('pageerror', (error) => errors.push(error.message));
	let stored = () => {};
	const made = new Promise<void>((done) => (stored = done));
	let release = () => {};
	const held = new Promise<void>((done) => (release = done));
	await page.route('**/api/v1/collections?*', async (route) => {
		await made;
		await route.fallback();
	});
	await page.route('**/api/v1/collections', async (route) => {
		const response = await route.fetch();
		stored();
		await held;
		await route.fulfill({ response });
	});
	const dialog = await openPicker(page);
	await dialog.getByRole('button', { name: 'New collection…' }).click();
	const field = dialog.getByLabel('Title of the new collection');
	await field.fill(title);
	await dialog.getByRole('button', { name: 'Create' }).click();
	const box = dialog.getByRole('checkbox', { name: title });
	await expect(box).toBeChecked();
	release();
	await expect(field).toHaveCount(0);
	await expect(box).toHaveCount(1);
	await expect(box).toBeFocused();
	expect(errors).toEqual([]);
});

test('a collection created after a failed load shows beside the error', async ({ page }) => {
	const token = uniqueToken();
	const recipe = await ownRecipe(page, token);
	await open(page, recipe);
	await page.route('**/api/v1/collections?*', (route) => route.fulfill({ status: 500, json: {} }));
	const dialog = await openPicker(page);
	const error = dialog.getByText('Your collections could not be loaded.');
	await expect(error).toBeVisible();
	await expect(dialog.getByText('The server had a problem.')).toBeVisible();
	await dialog.getByRole('button', { name: 'New collection…' }).click();
	await dialog.getByLabel('Title of the new collection').fill(`Grill ${token}`);
	await dialog.getByRole('button', { name: 'Create' }).click();
	const made = dialog.getByRole('checkbox', { name: `Grill ${token}` });
	await expect(made).toBeFocused();
	await expect(made).toBeChecked();
	// The others are still missing: the error stays, with the way to try again.
	await expect(error).toBeVisible();
	const again = dialog.getByRole('button', { name: 'Try again' });
	const failed = page.waitForResponse('**/api/v1/collections?*');
	await again.click();
	await failed;
	await expect(error).toBeVisible();
	await expect(made).toBeChecked();
	const other = await createCollection(page, { title: `Other ${token}` });
	await page.unroute('**/api/v1/collections?*');
	await again.click();
	await expect(dialog.getByRole('checkbox', { name: other.title })).toBeVisible();
	await expect(error).toHaveCount(0);
	await expect(made).toBeChecked();
	await expect(made).toHaveCount(1);
});

test('a second try that loads takes the focus where an opening does', async ({ page }, {
	project
}) => {
	const token = uniqueToken();
	const recipe = await ownRecipe(page, token);
	for (let i = 0; i < 9; i++) await createCollection(page, { title: `Shelf ${i} ${token}` });
	await open(page, recipe);
	await page.route('**/api/v1/collections?*', (route) => route.abort());
	const dialog = await openPicker(page);
	await expect(dialog.getByText('Check your connection')).toBeVisible();
	await page.unroute('**/api/v1/collections?*');
	await dialog.getByRole('button', { name: 'Try again' }).click();
	await expect(dialog.getByRole('checkbox', { name: `Shelf 0 ${token}` })).toBeVisible();
	const search = dialog.getByLabel('Search collections');
	// On a phone the field would raise the keyboard.
	if (project.name === 'desktop') await expect(search).toBeFocused();
	else {
		await expect(search).not.toBeFocused();
		await expect
			.poll(() => dialog.evaluate((el) => el.contains(document.activeElement)))
			.toBe(true);
	}
});

test('the picker starts on its search and keeps its size', async ({ page }, { project }) => {
	const token = uniqueToken();
	const recipe = await ownRecipe(page, token);
	for (let i = 0; i < 9; i++) await createCollection(page, { title: `Shelf ${i} ${token}` });
	await open(page, recipe);
	const dialog = await openPicker(page);
	const search = dialog.getByLabel('Search collections');
	await expect(search).toBeVisible();
	if (project.name === 'desktop') await expect(search).toBeFocused();
	await expect(dialog.getByRole('checkbox').first()).toBeVisible();
	const size = async () => (await dialog.boundingBox())!.height;
	const before = await size();
	await search.fill(`Shelf 3 ${token}`);
	await expect(dialog.getByRole('checkbox')).toHaveCount(1);
	expect(await size()).toBe(before);
});
