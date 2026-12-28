import type { Locator, Page, Route } from '@playwright/test';
import type { Collection } from '../src/lib/api/collections';
import type { Recipe } from '../src/lib/api/recipes';
import {
	type Caller,
	createCollection,
	createRecipe,
	createUser,
	expect,
	expectCollectionsScope,
	expectNoToast,
	frames,
	holdToasts,
	listOnly,
	liveToasts,
	signedInAs,
	signInAs,
	stopClock,
	test,
	tinyPng,
	uniqueToken
} from './helpers';

test.beforeEach(({ page }) => holdToasts(page));

const save = (page: Page) => page.getByRole('button', { name: 'Save', exact: true }).click();

async function stored(page: Page, slug: string): Promise<Collection> {
	const response = await page.request.get(`/api/v1/collections/by-slug/${slug}`);
	expect(response.ok()).toBeTruthy();
	return (await response.json()) as Collection;
}

/** One recipe per name, each titled "<name> <token>". */
async function dishes(page: Page, token: string, names: string[]): Promise<Recipe[]> {
	const recipes: Recipe[] = [];
	for (const name of names) {
		recipes.push(
			await createRecipe(page, {
				title: `${name} ${token}`,
				description: '',
				servings: 2,
				prepMinutes: null,
				cookMinutes: null,
				sourceUrl: null,
				sourceName: null,
				tags: [],
				ingredientGroups: [
					{ name: '', ingredients: [{ name: 'Salz', quantity: null, unit: null, note: null }] }
				],
				steps: [{ text: 'Kochen.', references: [], times: [] }]
			})
		);
	}
	return recipes;
}

/** Signs in and opens the editor of a new collection holding Anis, Brot and Curry. */
async function openWithThree(page: Page) {
	const token = uniqueToken();
	const [a, b, c] = await dishes(page, token, ['Anis', 'Brot', 'Curry']);
	const own = await createCollection(page, {
		title: `Drei ${token}`,
		recipeIds: [a.id, b.id, c.id]
	});
	await page.goto(`/collections/${own.slug}/edit`);
	await expectRows(page, [a, b, c]);
	return { token, own, a, b, c };
}

const rows = (page: Page) =>
	page.getByRole('list', { name: 'Recipes', exact: true }).getByRole('listitem');

/** The rows show exactly these recipes, in this order. */
async function expectRows(page: Page, recipes: { title: string }[]) {
	await expect(rows(page)).toHaveCount(recipes.length);
	for (const [i, { title }] of recipes.entries()) {
		await expect(rows(page).nth(i)).toHaveAccessibleName(title);
	}
}

/** Saves and lands on the collection, which then holds these recipes in this order. */
async function saveAndExpect(page: Page, slug: string, recipes: { title: string }[]) {
	await save(page);
	await expect(page).toHaveURL(`/collections/${slug}`);
	expect((await stored(page, slug)).recipes.map((r) => r.title)).toEqual(
		recipes.map((r) => r.title)
	);
}

/** Two members of the test's own: mila creates, jonas visits. */
async function members(owner: Caller) {
	const token = uniqueToken();
	const mila = `mila${token}`.slice(0, 20);
	const jonas = `jonas${token}`.slice(0, 20);
	await createUser(owner, { username: mila, displayName: 'Mila' });
	await createUser(owner, { username: jonas, displayName: 'Jonas' });
	return { token, mila, jonas };
}

test('a new collection is saved and opens', async ({ page }) => {
	const title = `Grillabende ${uniqueToken()}`;
	await page.goto('/collections/new');

	const field = page.getByRole('textbox', { name: 'Title', exact: true });
	await save(page);
	await expect(field).toHaveAttribute('aria-invalid', 'true');
	await expect(field).toBeFocused();
	await expect(page).toHaveURL('/collections/new');

	await field.fill(title);
	await page.getByRole('textbox', { name: 'Description' }).fill('Für warme Abende.');
	await save(page);
	await expect(page).toHaveURL(/\/collections\/grillabende-e2e[a-z0-9]+$/);
	await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible();
});

test('the editing rights are the last section, as in the recipe editor', async ({
	page
}, testInfo) => {
	const own = await createCollection(page, { title: `Reihe ${uniqueToken()}` });
	await page.goto(`/collections/${own.slug}/edit`);

	const order = ['Basics', 'Picture', 'Recipes', 'Editing'];
	await expect(page.locator('form').getByRole('heading', { level: 2 })).toHaveText(order);
	if (testInfo.project.name === 'mobile') {
		await page.getByRole('button', { name: 'Basics, open contents', exact: true }).click();
		const entries = page.getByRole('dialog', { name: 'Contents' }).getByRole('listitem');
		await expect(entries).toContainText(order);
	} else {
		const rail = page.getByRole('navigation', { name: 'Sections' });
		await expect(rail.getByRole('button')).toContainText(order);
	}
});

test('title, description and lock of a collection are changed', async ({ page }) => {
	const own = await createCollection(page, { title: `Sonntag ${uniqueToken()}` });
	await page.goto(`/collections/${own.slug}/edit`);

	const renamed = `${own.title} neu`;
	await page.getByRole('textbox', { name: 'Title', exact: true }).fill(renamed);
	await page.getByRole('textbox', { name: 'Description' }).fill('Was es sonntags gibt.');
	await page.getByRole('radio', { name: 'Locked' }).click();
	await save(page);
	await expect(page).toHaveURL(`/collections/${own.slug}`);

	const after = await stored(page, own.slug);
	expect(after.title).toBe(renamed);
	expect(after.description).toBe('Was es sonntags gibt.');
	expect(after.slug).toBe(own.slug);
	expect(after.editPolicy).toBe('locked');
});

test(
	'leaving with changes asks, after saving it does not',
	{ tag: '@desktop-only' },
	async ({ page }) => {
		const own = await createCollection(page, { title: `Brunch ${uniqueToken()}` });
		await page.goto(`/collections/${own.slug}/edit`);
		const home = page.getByRole('banner').getByRole('link', { name: 'Rezepte', exact: true });

		await page.getByRole('textbox', { name: 'Title', exact: true }).fill(`${own.title}!`);
		await home.click();
		const dialog = page.getByRole('dialog');
		await expect(dialog.getByText('Discard changes?')).toBeVisible();
		await dialog.getByRole('button', { name: 'Cancel' }).click();
		await expect(dialog).toBeHidden();
		await expect(page).toHaveURL(`/collections/${own.slug}/edit`);

		await save(page);
		await expect(page).toHaveURL(`/collections/${own.slug}`);
		await home.click();
		await expect(page).toHaveURL('/');
	}
);

test('without the right to edit the editor leads back to the collection', async ({
	page,
	owner
}) => {
	const { token, mila, jonas } = await members(owner);
	await signInAs(page, mila);
	const locked = await createCollection(page, { title: `Mila ${token}`, editPolicy: 'locked' });

	await signInAs(page, jonas);
	await page.goto(`/collections/${locked.slug}/edit`);
	await expect(page).toHaveURL(`/collections/${locked.slug}`);
	await expect(page.getByRole('heading', { level: 1, name: locked.title })).toBeVisible();
});

test(
	'a member who is not the creator sees the lock but cannot change it',
	{ tag: '@desktop-only' },
	async ({ page, owner }) => {
		const { token, mila, jonas } = await members(owner);
		await signInAs(page, mila);
		const open = await createCollection(page, { title: `Offen ${token}`, editPolicy: 'open' });

		await signInAs(page, jonas);
		await page.goto(`/collections/${open.slug}/edit`);
		await expect(
			page.getByText('Mila opened this collection for everyone.', { exact: true })
		).toBeVisible();
		await expect(page.getByRole('radio')).toHaveCount(0);
	}
);

test("a scrolled description leaves its field's corner whole", async ({ page }) => {
	await page.goto('/collections/new');
	const description = page.getByRole('textbox', { name: 'Description' });
	await description.fill('Line\n'.repeat(40));
	const box = description.locator('xpath=ancestor::*[@data-limit-box][1]');
	await description.evaluate((el) => (el.scrollTop = 60));
	await expect(box).toHaveAttribute('data-above');
	// The square fade starts right of where the corner's curve meets its top.
	const { left, curve } = await box.evaluate((el) => {
		const fade = getComputedStyle(el, '::before');
		const radius = parseFloat(getComputedStyle(el).borderTopLeftRadius);
		const top = parseFloat(fade.top);
		return {
			left: parseFloat(fade.left),
			curve: radius - Math.sqrt(radius ** 2 - (radius - top) ** 2)
		};
	});
	expect(curve).toBeGreaterThan(0);
	expect(left).toBeGreaterThanOrEqual(curve);
});

test('title and description stop at their limits', { tag: '@desktop-only' }, async ({ page }) => {
	const own = await createCollection(page, { title: `Lang ${uniqueToken()}` });
	await page.goto(`/collections/${own.slug}/edit`);

	const title = page.getByRole('textbox', { name: 'Title', exact: true });
	const description = page.getByRole('textbox', { name: 'Description' });
	const box = (field: typeof title) => field.locator('xpath=ancestor::*[@data-limit-box][1]');
	await expect(box(title).locator('[data-limit-line]')).toHaveCount(1);
	await expect(box(description).locator('[data-limit-line]')).toHaveCount(1);

	await title.fill('a'.repeat(185));
	await expect(box(title).getByRole('status')).toHaveText('15 characters left');
	await title.fill('a'.repeat(200));
	await description.fill('b'.repeat(2000));
	await save(page);
	await expect(page).toHaveURL(`/collections/${own.slug}`);
	const after = await stored(page, own.slug);
	expect(after.title).toHaveLength(200);
	expect(after.description).toHaveLength(2000);
});

test(
	'saving a collection deleted elsewhere says so and leaves',
	{ tag: '@desktop-only' },
	async ({ page }) => {
		const own = await createCollection(page, { title: `Weg ${uniqueToken()}` });
		const token = uniqueToken();
		const stays = await createCollection(page, { title: `Bleibt ${token}` });
		await listOnly(page, token);
		await page.goto(`/collections/${own.slug}`);
		await page.getByRole('link', { name: 'Edit', exact: true }).click();
		await page.getByRole('textbox', { name: 'Description' }).fill('Zu spät.');
		expect((await page.request.delete(`/api/v1/collections/${own.id}`)).ok()).toBeTruthy();
		const left = page.waitForURL('/?scope=collections');
		await save(page);
		await left;
		await expect(
			page.getByText('This collection no longer exists.', { exact: true })
		).toBeVisible();
		await expectCollectionsScope(page, stays);
	}
);

test(
	'saving a collection locked meanwhile names who may edit it',
	{ tag: '@desktop-only' },
	async ({ page, owner, browser }) => {
		const { token, mila, jonas } = await members(owner);
		await signInAs(page, mila);
		const open = await createCollection(page, { title: `Offen ${token}`, editPolicy: 'open' });
		await signInAs(page, jonas);
		await page.goto(`/collections/${open.slug}/edit`);
		const description = page.getByRole('textbox', { name: 'Description' });
		await description.fill('Von Jonas.');

		// The admin locks it in a session of its own.
		const admin = await createUser(owner, { username: 'boss', role: 'admin' });
		const { context: other, page: boss } = await signedInAs(browser, admin.username);
		const locked = await boss.request.put(`/api/v1/collections/${open.id}`, {
			data: { title: open.title, description: '', editPolicy: 'locked', recipeIds: [] }
		});
		expect(locked.ok(), await locked.text()).toBeTruthy();
		await other.close();

		await save(page);
		await expect(
			page.getByText('Only Mila and admins can edit this collection.', { exact: true })
		).toBeVisible();
		await expect(page).toHaveURL(`/collections/${open.slug}/edit`);
		await expect(description).toHaveValue('Von Jonas.');
	}
);

test('Back with unsaved changes asks and Discard leaves', async ({ page }) => {
	const own = await createCollection(page, { title: `Zurück ${uniqueToken()}` });
	await page.goto(`/collections/${own.slug}`);
	await page.getByRole('link', { name: 'Edit', exact: true }).click();
	const description = page.getByRole('textbox', { name: 'Description' });
	await description.fill('Nie gespeichert.');

	await page.goBack();
	const dialog = page.getByRole('dialog');
	await expect(dialog.getByText('Discard changes?')).toBeVisible();
	await dialog.getByRole('button', { name: 'Cancel' }).click();
	await expect(dialog).toBeHidden();
	await expect(page).toHaveURL(`/collections/${own.slug}/edit`);
	await expect(description).toHaveValue('Nie gespeichert.');

	await page.goBack();
	await dialog.getByRole('button', { name: 'Discard' }).click();
	await expect(page).toHaveURL(`/collections/${own.slug}`);
	expect((await stored(page, own.slug)).description).toBe('');
});

test(
	'the arrow keys of both axes choose who may edit',
	{ tag: '@desktop-only' },
	async ({ page }) => {
		await page.goto('/collections/new');
		const choice = page.getByRole('radiogroup', { name: 'Who may edit this collection' });
		const radio = (name: string) => choice.getByRole('radio', { name });
		await radio('Default').focus();
		await page.keyboard.press('ArrowRight');
		await expect(radio('Everyone')).toBeChecked();
		await page.keyboard.press('ArrowDown');
		await expect(radio('Locked')).toBeChecked();
		await expect(radio('Locked')).toBeFocused();
	}
);

test(
	'an admin edits a collection its creator locked',
	{ tag: '@desktop-only' },
	async ({ page, owner }) => {
		const { token, mila } = await members(owner);
		await signInAs(page, mila);
		const locked = await createCollection(page, { title: `Mila ${token}`, editPolicy: 'locked' });
		const admin = await createUser(owner, { username: 'boss', role: 'admin' });
		await signInAs(page, admin.username);
		await page.goto(`/collections/${locked.slug}/edit`);
		await expect(
			page.getByText('Only Mila and admins may edit and delete.', { exact: true })
		).toBeVisible();
		await expect(page.getByRole('radio', { name: 'Locked' })).toBeChecked();
		await page.getByRole('textbox', { name: 'Description' }).fill('Vom Admin.');
		await save(page);
		await expect(page).toHaveURL(`/collections/${locked.slug}`);
		const after = await stored(page, locked.slug);
		expect(after.description).toBe('Vom Admin.');
		expect(after.editPolicy).toBe('locked');
		expect(after.createdBy.displayName).toBe('Mila');
	}
);

test(
	'recipes are dragged into order and the order is saved',
	{ tag: '@desktop-only' },
	async ({ page }) => {
		const { own, a, b, c } = await openWithThree(page);
		const handle = rows(page)
			.nth(2)
			.getByRole('button', { name: /^Move / });
		await handle.scrollIntoViewIfNeeded();
		const from = (await handle.boundingBox())!;
		const target = (await rows(page).nth(0).boundingBox())!;
		const x = from.x + from.width / 2;
		const y = from.y + from.height / 2;
		await page.mouse.move(x, y);
		await page.mouse.down();
		// The library places the slot on an interval: let go only once it stands first.
		await page.mouse.move(x, y - 12, { steps: 4 });
		await expect(page.locator('#dnd-action-dragged-el')).toBeAttached();
		await page.mouse.move(x, target.y + target.height / 4, { steps: 12 });
		await expect(page.locator('[data-collection-rows] > li').first()).toHaveAttribute('data-slot');
		await page.mouse.up();

		await expectRows(page, [c, a, b]);
		await saveAndExpect(page, own.slug, [c, a, b]);
	}
);

test('a row is moved with the keyboard', { tag: '@desktop-only' }, async ({ page }) => {
	const { own, a, b, c } = await openWithThree(page);
	const handleOf = (title: string) =>
		page.getByRole('button', { name: new RegExp(`^Move ${title}, position`) });

	await handleOf(b.title).focus();
	await page.keyboard.press('Space');
	await page.keyboard.press('ArrowDown');
	await expect(
		page.getByText(`Moved “${b.title}” to position 3 of 3 in the list Recipes.`)
	).toBeAttached();
	await page.keyboard.press('Space');
	await expectRows(page, [a, c, b]);
	await expect(handleOf(b.title)).toBeFocused();

	// Escape puts a lifted row back.
	await page.keyboard.press('Space');
	await page.keyboard.press('ArrowUp');
	await expectRows(page, [a, b, c]);
	await page.keyboard.press('Escape');
	await expectRows(page, [a, c, b]);
	await saveAndExpect(page, own.slug, [a, c, b]);
});

test(
	'on a phone the row menu moves a row and takes it out',
	{ tag: '@mobile-only' },
	async ({ page }) => {
		const { own, a, b, c } = await openWithThree(page);
		const pick = async (title: string, item: string) => {
			await page.getByRole('button', { name: `More for ${title}` }).click();
			await page.getByRole('menuitem', { name: item }).click();
			// Two menus at once would both hold the next item.
			await expect(page.getByRole('menu')).toHaveCount(0);
		};

		await pick(c.title, 'Move up');
		await expectRows(page, [a, c, b]);
		await expect(page.getByText(`${c.title}, position 2 of 3`)).toBeAttached();

		await pick(a.title, 'Take out');
		await expectRows(page, [c, b]);
		await page.getByRole('button', { name: 'Undo', exact: true }).click();
		await expectRows(page, [a, c, b]);
		await saveAndExpect(page, own.slug, [a, c, b]);
	}
);

test('a recipe taken out is gone after saving and its recipe stays', async ({ page }, testInfo) => {
	const { own, a, b, c } = await openWithThree(page);
	if (testInfo.project.name === 'mobile') {
		await page.getByRole('button', { name: `More for ${b.title}` }).click();
		await page.getByRole('menuitem', { name: 'Take out' }).click();
	} else {
		await page.getByRole('button', { name: `Take ${b.title} out of the collection` }).click();
	}
	await expect(page.getByText(`${b.title} taken out`)).toBeVisible();
	await expectRows(page, [a, c]);
	await saveAndExpect(page, own.slug, [a, c]);
	expect((await page.request.get(`/api/v1/recipes/${b.id}`)).status()).toBe(200);
});

test(
	'a recipe deleted elsewhere does not block the save',
	{ tag: '@desktop-only' },
	async ({ page }) => {
		const { own, a, b, c } = await openWithThree(page);
		expect((await page.request.delete(`/api/v1/recipes/${b.id}`)).ok()).toBeTruthy();
		await page.getByRole('textbox', { name: 'Description' }).fill('Ohne Brot.');
		await saveAndExpect(page, own.slug, [a, c]);
	}
);

const onPhone = (page: Page) => page.viewportSize()!.width < 768;

/** What takes a row out: its menu on a phone, its x on a computer. */
const wayOut = (page: Page, title: string) =>
	page.getByRole('button', {
		name: onPhone(page) ? `More for ${title}` : `Take ${title} out of the collection`
	});

async function takeOut(page: Page, title: string) {
	await wayOut(page, title).click();
	if (onPhone(page)) await page.getByRole('menuitem', { name: 'Take out' }).click();
}

test('Undo outlives a leave that was called off', { tag: '@desktop-only' }, async ({ page }) => {
	const { a, b, c } = await openWithThree(page);
	await takeOut(page, b.title);
	await page.getByRole('banner').getByRole('link', { name: 'Rezepte', exact: true }).click();
	const dialog = page.getByRole('dialog');
	await dialog.getByRole('button', { name: 'Cancel' }).click();
	await expect(dialog).toBeHidden();
	await page.getByRole('button', { name: 'Undo', exact: true }).click();
	await expectRows(page, [a, b, c]);
});

test('a changed order alone asks before leaving', { tag: '@desktop-only' }, async ({ page }) => {
	const { own, a, b, c } = await openWithThree(page);
	await page.getByRole('button', { name: new RegExp(`^Move ${c.title}, position`) }).focus();
	await page.keyboard.press('Space');
	await page.keyboard.press('ArrowUp');
	await page.keyboard.press('Space');
	await expectRows(page, [a, c, b]);
	await page.getByRole('button', { name: 'Cancel', exact: true }).click();
	const dialog = page.getByRole('dialog');
	await expect(dialog.getByText('Discard changes?')).toBeVisible();
	await dialog.getByRole('button', { name: 'Discard' }).click();
	await expect(page).toHaveURL(`/collections/${own.slug}`);
	expect((await stored(page, own.slug)).recipes.map((r) => r.id)).toEqual([a.id, b.id, c.id]);
});

/** The one under the list; a filled list has another in the section's head. */
const addButton = (page: Page) =>
	page.getByRole('button', { name: 'Add recipes', exact: true }).last();

test('several recipes are added at the end in the order they were ticked', async ({ page }) => {
	const token = uniqueToken();
	const [a, b, c] = await dishes(page, token, ['Anis', 'Brot', 'Curry']);
	const own = await createCollection(page, { title: `Eins ${token}`, recipeIds: [b.id] });
	await page.goto(`/collections/${own.slug}/edit`);

	// The one at the head of the list, which a long one does not push away.
	await page.getByRole('button', { name: 'Add recipes', exact: true }).first().click();
	const dialog = page.getByRole('dialog');
	await expect(dialog.getByRole('button', { name: 'Add', exact: true })).toBeDisabled();
	await dialog.getByRole('textbox', { name: 'Search' }).fill(token);
	// What the collection holds already is ticked for good.
	await expect(dialog.getByRole('checkbox', { name: b.title })).toBeChecked();
	await expect(dialog.getByRole('checkbox', { name: b.title })).toBeDisabled();
	await dialog.getByRole('checkbox', { name: c.title }).click();
	await dialog.getByRole('checkbox', { name: a.title }).click();
	await dialog.getByRole('button', { name: 'Add (2)' }).click();

	await expect(dialog).toBeHidden();
	await expectRows(page, [b, c, a]);
	await saveAndExpect(page, own.slug, [b, c, a]);
});

test('a long word in a recipe name breaks inside its row', async ({ page }) => {
	const token = uniqueToken();
	const [a] = await dishes(page, token, ['Donaudampfschifffahrtsgesellschaftskapitaen'.repeat(3)]);
	const own = await createCollection(page, { title: `Lang ${token}`, recipeIds: [a.id] });
	await page.setViewportSize({ width: 320, height: 800 });
	await page.goto(`/collections/${own.slug}/edit`);
	const spill = (name: Locator) => name.evaluate((el) => el.scrollWidth - el.clientWidth);
	const row = rows(page).getByText(a.title, { exact: true });
	await expect(row).toBeVisible();
	await expect.poll(() => spill(row)).toBeLessThanOrEqual(0);

	await addButton(page).click();
	const dialog = page.getByRole('dialog');
	await dialog.getByRole('textbox', { name: 'Search' }).fill(token);
	const option = dialog.getByText(a.title, { exact: true });
	await expect(option).toBeVisible();
	await expect.poll(() => spill(option)).toBeLessThanOrEqual(0);
});

test(
	'the search finds a recipe by its title and says when nothing matches',
	{ tag: '@desktop-only' },
	async ({ page }) => {
		const token = uniqueToken();
		const [a, b] = await dishes(page, token, ['Anis', 'Brot']);
		await page.goto('/collections/new');
		await addButton(page).click();
		const dialog = page.getByRole('dialog');
		const search = dialog.getByRole('textbox', { name: 'Search' });

		await search.fill(a.title);
		await expect(dialog.getByRole('checkbox', { name: a.title })).toBeVisible();
		await expect(dialog.getByRole('checkbox', { name: b.title })).toHaveCount(0);

		// A tick outlives the search it was made in.
		await dialog.getByRole('checkbox', { name: a.title }).click();
		await search.fill(`nichts${token}`);
		await expect(dialog.getByText(`No recipe matches “nichts${token}”.`)).toBeVisible();
		await expect(dialog.getByRole('button', { name: 'Add (1)' })).toBeEnabled();
		await dialog.getByRole('button', { name: 'Clear search' }).first().click();
		await expect(search).toHaveValue('');
		await expect(search).toBeFocused();
		await expect(dialog.getByText('Recently changed')).toBeVisible();
	}
);

/**
 * A collection is full at five recipes: the page's own limit is rewritten on
 * its way in, since 500 rows take a busy machine longer than a test may last.
 * The real number stands in "a full collection takes no more".
 */
const FULL = 5;
/** The script holding the limit, once a test of this worker has met it: only it is rewritten then. */
let limitScript: string | undefined;
const lowerLimit = (page: Page) =>
	page.route(limitScript ?? /\/_app\/immutable\/chunks\/[^/]+\.js$/, async (route) => {
		const response = await route.fetch();
		const text = await response.text();
		const body = text.replace(
			/(["'`]create-collection["'`]:\{.*?recipeIds:\{maxItems:)500/,
			`$1${FULL}`
		);
		if (body !== text) limitScript = route.request().url();
		await route.fulfill({ response, body });
	});

/** That many members cost too much to create: the loader's answer is filled in. */
async function stubMembers(page: Page, own: Collection, count: number) {
	await page.route(`**/api/v1/collections/by-slug/${own.slug}`, (route) =>
		route.fulfill({
			json: {
				...own,
				recipeCount: count,
				recipes: Array.from({ length: count }, (_, i) => ({
					id: `voll-${i}`,
					slug: `voll-${i}`,
					title: `Voll ${i}`,
					coverImageId: null,
					coverWidth: null,
					coverHeight: null,
					coverFocus: null
				}))
			}
		})
	);
}

test(
	'the picker takes no more than a collection has room for',
	{ tag: '@desktop-only' },
	async ({ page }) => {
		const token = uniqueToken();
		const [a, b] = await dishes(page, token, ['Anis', 'Brot']);
		const own = await createCollection(page, { title: `Voll ${token}` });
		await lowerLimit(page);
		await stubMembers(page, own, FULL - 1);

		await page.goto(`/collections/${own.slug}/edit`);
		await addButton(page).click();
		const dialog = page.getByRole('dialog');
		await dialog.getByRole('textbox', { name: 'Search' }).fill(token);
		await dialog.getByRole('checkbox', { name: a.title }).click();
		await expect(dialog.getByRole('checkbox', { name: b.title })).toBeDisabled();
		await expect(dialog.getByText('A collection holds at most 5 recipes.')).toBeVisible();
		await dialog.getByRole('checkbox', { name: a.title }).click();
		await expect(dialog.getByRole('checkbox', { name: b.title })).toBeEnabled();
	}
);

test('a full collection takes no more', { tag: '@desktop-only' }, async ({ page }) => {
	const own = await createCollection(page, { title: `Voll ${uniqueToken()}` });
	await stubMembers(page, own, 500);
	await page.goto(`/collections/${own.slug}/edit`);
	const adds = page.getByRole('button', { name: 'Add recipes', exact: true });
	// 500 rows take their time.
	await adds.last().waitFor();
	await expect(adds).toHaveCount(2);
	for (const add of await adds.all()) await expect(add).toBeDisabled();
	await expect(page.getByText(/^A collection holds at most 500 recipes\./)).toHaveCount(2);
});

test('filling a collection up hands the focus to the last row', async ({ page }) => {
	const token = uniqueToken();
	const [a] = await dishes(page, token, ['Anis']);
	const own = await createCollection(page, { title: `Voll ${token}` });
	await lowerLimit(page);
	await stubMembers(page, own, FULL - 1);
	await page.goto(`/collections/${own.slug}/edit`);
	await addButton(page).click();
	const dialog = page.getByRole('dialog');
	await dialog.getByRole('textbox', { name: 'Search' }).fill(token);
	await dialog.getByRole('checkbox', { name: a.title }).click();
	await dialog.getByRole('button', { name: 'Add (1)' }).click();
	await expect(dialog).toBeHidden();
	await expect(addButton(page)).toBeDisabled();
	await expect(wayOut(page, a.title)).toBeFocused();
});

test('taking rows out keeps the focus in the list', async ({ page }) => {
	const { a, b, c } = await openWithThree(page);
	await takeOut(page, b.title);
	await expect(wayOut(page, c.title)).toBeFocused();
	await takeOut(page, c.title);
	await expect(wayOut(page, a.title)).toBeFocused();
	await takeOut(page, a.title);
	await expect(addButton(page)).toBeFocused();
});

test(
	'Undo does not push a full collection over its limit',
	{ tag: '@desktop-only' },
	async ({ page }) => {
		const token = uniqueToken();
		await page.clock.install();
		const [a] = await dishes(page, token, ['Anis']);
		const own = await createCollection(page, { title: `Voll ${token}` });
		await lowerLimit(page);
		await stubMembers(page, own, FULL);
		await page.goto(`/collections/${own.slug}/edit`);
		await wayOut(page, 'Voll 0').waitFor();
		// Paused: on one CPU the steps up to Undo outlast its toast's 8 s.
		await stopClock(page);

		await takeOut(page, 'Voll 0');
		await expect(rows(page)).toHaveCount(FULL - 1);
		await addButton(page).click();
		const dialog = page.getByRole('dialog');
		await dialog.getByRole('textbox', { name: 'Search' }).fill(token);
		await page.clock.runFor(200);
		await dialog.getByRole('checkbox', { name: a.title }).click();
		await dialog.getByRole('button', { name: 'Add (1)' }).click();
		await expect(rows(page)).toHaveCount(FULL);

		await page.getByRole('button', { name: 'Undo', exact: true }).click();
		await expect(
			page
				.getByRole('region', { name: /^Notifications/ })
				.getByText('A collection holds at most 5 recipes.')
		).toBeVisible();
		await expect(rows(page)).toHaveCount(FULL);
	}
);

test(
	'the add dialog shows that it loads and that there are no recipes',
	{ tag: '@desktop-only' },
	async ({ page }) => {
		let release = () => {};
		const held = new Promise<void>((done) => (release = done));
		await page.route('**/api/v1/recipes?*', async (route) => {
			await held;
			await route.fulfill({ json: { items: [], page: 1, limit: 50, total: 0 } });
		});
		await page.goto('/collections/new');
		await addButton(page).click();
		const dialog = page.getByRole('dialog');
		await expect(dialog.getByRole('status')).toHaveText('Loading…');
		release();
		await expect(dialog.getByRole('status')).toHaveText('No recipes yet');
	}
);

test('a failed search says so, a cut-off one too', { tag: '@desktop-only' }, async ({ page }) => {
	const token = uniqueToken();
	const [a] = await dishes(page, token, ['Anis']);
	let answer: 'fail' | 'cut' = 'fail';
	await page.route(`**/api/v1/recipes?*q=${token}*`, async (route) => {
		if (answer === 'fail') return route.fulfill({ status: 500 });
		const response = await route.fetch();
		await route.fulfill({ json: { ...(await response.json()), total: 73 } });
	});
	await page.goto('/collections/new');
	await addButton(page).click();
	const dialog = page.getByRole('dialog');
	const search = dialog.getByRole('textbox', { name: 'Search' });
	await search.fill(token);
	await expect(dialog.getByText('Recipes could not be loaded.')).toBeVisible();
	await expect(dialog.getByText('No recipe matches')).toHaveCount(0);
	await expect(dialog.getByText('The server had a problem.')).toBeVisible();
	const height = () => dialog.evaluate((el) => el.clientHeight);
	const failed = await height();

	answer = 'cut';
	await dialog.getByRole('button', { name: 'Try again' }).click();
	await expect(dialog.getByRole('checkbox', { name: a.title })).toBeVisible();
	await expect(dialog.getByText('The first 1 of 73. Search to narrow them down.')).toBeVisible();
	expect(await height()).toBe(failed);
});

const png = (tint?: [number, number, number]) => ({
	name: 'bild.png',
	mimeType: 'image/png',
	buffer: tinyPng(tint)
});
const tile = (page: Page) => page.locator('[data-picture-frame] img');

/** Signs in and opens the editor of a new collection, with a stored picture if asked. */
async function openPictured(page: Page, pictured: boolean) {
	const own = await createCollection(page, { title: `Bild ${uniqueToken()}` });
	if (pictured) {
		const put = await page.request.put(`/api/v1/collections/${own.id}/picture`, {
			multipart: { file: png() }
		});
		expect(put.ok(), await put.text()).toBeTruthy();
	}
	await page.goto(`/collections/${own.slug}/edit`);
	await expect(tile(page)).toHaveCount(pictured ? 1 : 0);
	return own;
}

test('a picture is added, cropped and saved', async ({ page }) => {
	const own = await openPictured(page, false);
	await page.getByLabel('Add picture', { exact: true }).setInputFiles(png());
	await expect(tile(page)).toBeVisible();

	await page.getByRole('button', { name: 'Crop', exact: true }).click();
	const stage = page.getByRole('application');
	const box = (await stage.boundingBox())!;
	await page.mouse.click(box.x + box.width / 2, box.y + box.height * 0.3);
	// The dialog's own word: nothing is saved yet.
	await page.getByRole('dialog').getByRole('button', { name: 'Apply', exact: true }).click();
	await expect(page.getByRole('dialog')).toBeHidden();
	// Nothing is sent before the form's own Save.
	expect((await stored(page, own.slug)).picture).toBeNull();

	await save(page);
	await expect(page).toHaveURL(`/collections/${own.slug}`);
	const { picture } = await stored(page, own.slug);
	expect(picture).not.toBeNull();
	expect(picture!.focus.y).toBeLessThan(0.45);
});

test('a new collection is saved with its picture', { tag: '@desktop-only' }, async ({ page }) => {
	await page.goto('/collections/new');
	const title = `Mit Bild ${uniqueToken()}`;
	await page.getByRole('textbox', { name: 'Title', exact: true }).fill(title);
	await page.getByLabel('Add picture', { exact: true }).setInputFiles(png());
	await save(page);
	await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible();
	expect((await stored(page, new URL(page.url()).pathname.split('/').pop()!)).picture).toBeTruthy();
});

test('a picture is changed and removed', { tag: '@desktop-only' }, async ({ page }) => {
	const own = await openPictured(page, true);
	const before = (await stored(page, own.slug)).picture!.id;
	await expect(page.getByText('Your picture', { exact: true })).toBeVisible();
	const chooser = page.waitForEvent('filechooser');
	await page.getByRole('button', { name: 'Change picture', exact: true }).click();
	await (await chooser).setFiles(png([20, 90, 160]));
	await expect(tile(page)).toHaveAttribute('src', /^blob:/);
	await save(page);
	await expect(page).toHaveURL(`/collections/${own.slug}`);
	const after = (await stored(page, own.slug)).picture;
	expect(after).not.toBeNull();
	expect(after!.id).not.toBe(before);

	await page.goto(`/collections/${own.slug}/edit`);
	await page.getByRole('button', { name: 'Remove', exact: true }).click();
	await expect(page.getByText('No picture yet', { exact: true })).toBeVisible();
	await expect(page.getByLabel('Add picture', { exact: true })).toBeAttached();
	await save(page);
	await expect(page).toHaveURL(`/collections/${own.slug}`);
	expect((await stored(page, own.slug)).picture).toBeNull();
});

test(
	'on a phone the picture menu changes and removes it',
	{ tag: '@mobile-only' },
	async ({ page }) => {
		const own = await openPictured(page, true);
		await expect(page.getByRole('button', { name: 'Crop', exact: true })).toBeVisible();
		await page.getByRole('button', { name: 'Picture options', exact: true }).click();
		const chooser = page.waitForEvent('filechooser');
		await page.getByRole('menuitem', { name: 'Change picture' }).click();
		await (await chooser).setFiles(png([20, 90, 160]));
		await expect(tile(page)).toHaveAttribute('src', /^blob:/);

		await page.getByRole('button', { name: 'Picture options', exact: true }).click();
		await page.getByRole('menuitem', { name: 'Remove' }).click();
		await expect(tile(page)).toHaveCount(0);
		await save(page);
		await expect(page).toHaveURL(`/collections/${own.slug}`);
		expect((await stored(page, own.slug)).picture).toBeNull();
	}
);

test('a file the service refuses is reported and the collection is still saved', async ({
	page
}) => {
	const token = uniqueToken();
	await page.goto('/collections/new');
	await page.getByRole('textbox', { name: 'Title', exact: true }).fill(`Zu groß ${token}`);
	await page.getByLabel('Add picture', { exact: true }).setInputFiles(png());
	const isPicture = '**/api/v1/collections/*/picture';
	await page.route(isPicture, (route) => route.fulfill({ status: 413 }));
	await save(page);

	await expect(
		page.getByText('The collection is saved, its picture is not.', { exact: true })
	).toBeVisible();
	await expect(page.getByText('Photos can be 10 MB at most.', { exact: true })).toBeVisible();
	// The new collection has its own editor now, and the picture is still there to send.
	await expect(page).toHaveURL(/\/collections\/zu-gross-[a-z0-9]+\/edit$/);
	const slug = page.url().split('/').at(-2)!;
	expect((await stored(page, slug)).title).toBe(`Zu groß ${token}`);
	await expect(tile(page)).toHaveAttribute('src', /^blob:/);

	await page.unroute(isPicture);
	await save(page);
	await expect(page).toHaveURL(`/collections/${slug}`);
	expect((await stored(page, slug)).picture).not.toBeNull();
});

test('forward onto a new collection saved without its picture opens its editor', async ({
	page
}) => {
	const token = uniqueToken();
	// By the app's own link: Back stays inside the app.
	await page.goto('/?scope=collections');
	await page
		.getByRole(onPhone(page) ? 'button' : 'link', { name: 'New collection', exact: true })
		.filter({ visible: true })
		.click();
	await page.getByRole('textbox', { name: 'Title', exact: true }).fill(`Vor ${token}`);
	await page.getByLabel('Add picture', { exact: true }).setInputFiles(png());
	await page.route('**/api/v1/collections/*/picture', (route) => route.fulfill({ status: 413 }));
	await save(page);
	await expect(page).toHaveURL(/\/edit$/);
	const editor = page.url();

	await page.goBack();
	// The guard holds the step back: the dialog can stand before the address is the editor's again.
	await expect(page.getByRole('dialog')).toBeVisible();
	await expect(page).toHaveURL(editor);
	// By keyboard: the error's toast still stands over the button on a phone.
	await page.getByRole('dialog').getByRole('button', { name: 'Discard' }).press('Enter');
	await expect(page).toHaveURL('/?scope=collections');
	// Shown, not only addressed: Forward before that keeps the form that was left.
	await expect(page.getByRole('radio', { name: 'Collections' })).toBeChecked();
	await page.goForward();
	await expect(page).toHaveURL(editor);
	const title = page.getByRole('textbox', { name: 'Title', exact: true });
	await expect(title).toHaveValue(`Vor ${token}`);
	await title.fill(`Vor ${token} neu`);
	await save(page);
	await expect(page.getByRole('heading', { level: 1, name: `Vor ${token} neu` })).toBeVisible();
	const { total } = await (await page.request.get(`/api/v1/collections?q=${token}`)).json();
	expect(total).toBe(1);
});

test('what the service trimmed is not left as a change', async ({ page }) => {
	await page.goto('/collections/new');
	const title = `Rand ${uniqueToken()}`;
	await page.getByRole('textbox', { name: 'Title', exact: true }).fill(`  ${title} `);
	await page.getByRole('textbox', { name: 'Description' }).fill('Mit Rand. \n');
	await page.getByLabel('Add picture', { exact: true }).setInputFiles(png());
	await page.route('**/api/v1/collections/*/picture', (route) => route.fulfill({ status: 413 }));
	await save(page);
	await expect(page).toHaveURL(/\/edit$/);
	if (onPhone(page)) {
		await page.getByRole('button', { name: 'Picture options', exact: true }).click();
		await page.getByRole('menuitem', { name: 'Remove' }).click();
	} else {
		await page.getByRole('button', { name: 'Remove', exact: true }).click();
	}
	await page.getByRole('button', { name: 'Cancel', exact: true }).first().click();
	await expect(page.getByRole('heading', { level: 1, name: title, exact: true })).toBeVisible();
	await expect(page).not.toHaveURL(/\/edit$/);
});

test('a file that is no picture is not taken', { tag: '@desktop-only' }, async ({ page }) => {
	await openPictured(page, false);
	const input = page.getByLabel('Add picture', { exact: true });
	await input.setInputFiles({ name: 'a.txt', mimeType: 'text/plain', buffer: Buffer.from('x') });
	await expect(
		page.getByText('Only JPEG, PNG and WebP are supported.', { exact: true })
	).toBeVisible();
	await input.setInputFiles({ ...png(), buffer: Buffer.from('not a picture') });
	await expect(page.getByText(/^This photo cannot be read/)).toBeVisible();
	await expect(tile(page)).toHaveCount(0);
	await expect(page.getByText('No picture yet', { exact: true })).toBeVisible();
});

test('a picture can be dropped onto the card', { tag: '@desktop-only' }, async ({ page }) => {
	await openPictured(page, false);
	const data = await page.evaluateHandle(
		(bytes) => {
			const transfer = new DataTransfer();
			transfer.items.add(new File([new Uint8Array(bytes)], 'bild.png', { type: 'image/png' }));
			return transfer;
		},
		[...tinyPng()]
	);
	const card = page.locator('#collection-section-picture');
	await card.dispatchEvent('dragover', { dataTransfer: data });
	await expect(page.getByText('Let go to use it', { exact: true })).toBeVisible();
	await card.dispatchEvent('drop', { dataTransfer: data });
	await expect(tile(page)).toHaveAttribute('src', /^blob:/);
});

test('adding a picture moves the focus on to its actions', async ({ page }) => {
	await openPictured(page, false);
	const input = page.getByLabel('Add picture', { exact: true });
	await input.focus();
	await input.setInputFiles(png());
	await expect(
		page.getByRole('button', {
			name: onPhone(page) ? 'Picture options' : 'Change picture',
			exact: true
		})
	).toBeFocused();
});

test('removing the picture moves the focus to the add tile', async ({ page }) => {
	await openPictured(page, true);
	if (onPhone(page)) {
		await page.getByRole('button', { name: 'Picture options', exact: true }).click();
		await page.getByRole('menuitem', { name: 'Remove' }).click();
	} else {
		await page.getByRole('button', { name: 'Remove', exact: true }).click();
	}
	await expect(page.getByLabel('Add picture', { exact: true })).toBeFocused();
});

test(
	'nothing is changed while a save runs, and a failed one gives the form back',
	{ tag: '@desktop-only' },
	async ({ page }) => {
		const own = await openPictured(page, false);
		await page.getByLabel('Add picture', { exact: true }).setInputFiles(png());
		await expect(tile(page)).toBeVisible();
		let refuse = () => {};
		const held = new Promise<void>((done) => (refuse = done));
		await page.route('**/api/v1/collections/*/picture', async (route) => {
			await held;
			await route.fulfill({ status: 413 });
		});
		const sent = page.waitForRequest('**/api/v1/collections/*/picture');
		await save(page);
		await sent;
		// Text typed now would go with the page once the upload is through.
		const description = page.getByRole('textbox', { name: 'Description' });
		const form = page.locator('form:has(#collection-title)');
		await expect(form).toHaveJSProperty('inert', true);
		refuse();
		await expect(
			page.getByText('The collection is saved, its picture is not.', { exact: true })
		).toBeVisible();
		await expect(form).toHaveJSProperty('inert', false);
		await description.fill('Noch schnell getippt.');
		await expect(tile(page)).toHaveAttribute('src', /^blob:/);

		await page.unroute('**/api/v1/collections/*/picture');
		await save(page);
		await expect(page).toHaveURL(`/collections/${own.slug}`);
		const after = await stored(page, own.slug);
		expect(after.description).toBe('Noch schnell getippt.');
		expect(after.picture).not.toBeNull();
	}
);

test('deleting a collection keeps its recipes', async ({ page }) => {
	const { token, own, a, b, c } = await openWithThree(page);
	const stays = await createCollection(page, { title: `Bleibt ${token}` });
	await listOnly(page, token);
	// By the way a reader comes: from the collection's page.
	await page.goto(`/collections/${own.slug}`);
	await page.getByRole('link', { name: 'Edit', exact: true }).click();
	await expectRows(page, [a, b, c]);
	// Unsaved changes do not get in the way of a delete.
	await page.getByRole('textbox', { name: 'Description' }).fill('Bald weg.');
	await page.getByRole('button', { name: 'Delete collection', exact: true }).click();
	const dialog = page.getByRole('dialog');
	await expect(dialog.getByText(`Delete “${own.title}”?`)).toBeVisible();
	await expect(
		dialog.getByText(
			'Only the collection goes. The 3 recipes in it stay as they are. This cannot be undone.'
		)
	).toBeVisible();
	const left = page.waitForURL('/?scope=collections');
	await dialog.getByRole('button', { name: 'Delete collection' }).click();

	await left;
	await expect(page.getByText('Collection deleted', { exact: true })).toBeVisible();
	await expectCollectionsScope(page, stays);
	expect((await page.request.get(`/api/v1/collections/${own.id}`)).status()).toBe(404);
	for (const recipe of [a, b, c]) {
		expect((await page.request.get(`/api/v1/recipes/${recipe.id}`)).status()).toBe(200);
	}
});

test(
	'the delete question counts one recipe and none in words',
	{ tag: '@desktop-only' },
	async ({ page }) => {
		const token = uniqueToken();
		const [a] = await dishes(page, token, ['Anis']);
		const one = await createCollection(page, { title: `Eins ${token}`, recipeIds: [a.id] });
		const none = await createCollection(page, { title: `Leer ${token}` });
		for (const [slug, text] of [
			[
				one.slug,
				'Only the collection goes. The recipe in it stays as it is. This cannot be undone.'
			],
			[none.slug, 'It has no recipes.']
		]) {
			await page.goto(`/collections/${slug}/edit`);
			await page.getByRole('button', { name: 'Delete collection', exact: true }).click();
			await expect(page.getByRole('dialog').getByText(text)).toBeVisible();
		}
	}
);

test(
	'someone who may edit but not delete sees no delete',
	{ tag: '@desktop-only' },
	async ({ page, owner }) => {
		const { token, mila, jonas } = await members(owner);
		await signInAs(page, mila);
		const open = await createCollection(page, { title: `Offen ${token}`, editPolicy: 'open' });
		await page.goto(`/collections/${open.slug}/edit`);
		await expect(
			page.getByRole('button', { name: 'Delete collection', exact: true })
		).toBeVisible();
		await signInAs(page, jonas);
		await page.goto(`/collections/${open.slug}/edit`);
		await expect(page.getByRole('textbox', { name: 'Title', exact: true })).toBeVisible();
		await expect(page.getByRole('button', { name: 'Delete collection', exact: true })).toHaveCount(
			0
		);
	}
);

test(
	'an Undo while recipes are picked adds none twice',
	{ tag: '@desktop-only' },
	async ({ page }) => {
		const { token, own, a, b, c } = await openWithThree(page);
		const [d] = await dishes(page, token, ['Dill']);
		await takeOut(page, b.title);
		await addButton(page).click();
		const dialog = page.getByRole('dialog');
		await dialog.getByRole('textbox', { name: 'Search' }).fill(token);
		await dialog.getByRole('checkbox', { name: b.title }).click();
		await dialog.getByRole('checkbox', { name: d.title }).click();
		await page.getByText('Undo', { exact: true }).dispatchEvent('click');
		await expect(dialog.getByRole('checkbox', { name: b.title })).toBeDisabled();
		await dialog.getByRole('button', { name: 'Add (1)' }).click();
		await expect(dialog).toBeHidden();
		await expectRows(page, [a, b, c, d]);
		await saveAndExpect(page, own.slug, [a, b, c, d]);
	}
);

test(
	'an Undo while recipes are picked leaves the limit standing',
	{ tag: '@desktop-only' },
	async ({ page }) => {
		const token = uniqueToken();
		const [a] = await dishes(page, token, ['Anis']);
		const own = await createCollection(page, { title: `Voll ${token}` });
		await lowerLimit(page);
		await stubMembers(page, own, FULL);
		await page.goto(`/collections/${own.slug}/edit`);
		await takeOut(page, 'Voll 0');
		await addButton(page).click();
		const dialog = page.getByRole('dialog');
		await dialog.getByRole('textbox', { name: 'Search' }).fill(token);
		await dialog.getByRole('checkbox', { name: a.title }).click();
		await page.getByText('Undo', { exact: true }).dispatchEvent('click');
		await expect(dialog.getByRole('button', { name: 'Add (1)' })).toBeDisabled();
		await expect(dialog.getByText('A collection holds at most 5 recipes.')).toBeVisible();
		await dialog.getByRole('button', { name: 'Cancel' }).click();
		await expect(rows(page)).toHaveCount(FULL);
		await expect(rows(page).first()).toHaveAccessibleName('Voll 0');
	}
);

test('rows taken out go back where they stood, whichever is undone first', async ({ page }) => {
	const { own, a, b, c } = await openWithThree(page);
	const undo = (title: string) =>
		page
			.locator('[data-sonner-toast]')
			.filter({ hasText: `${title} taken out` })
			.getByRole('button', { name: 'Undo' });
	await takeOut(page, a.title);
	await takeOut(page, b.title);
	await expectRows(page, [c]);
	await undo(a.title).dispatchEvent('click');
	await expectRows(page, [a, c]);
	await expect(wayOut(page, a.title)).toBeFocused();
	await undo(b.title).dispatchEvent('click');
	await expectRows(page, [a, b, c]);
	await expect(wayOut(page, b.title)).toBeFocused();
	await page.getByRole('textbox', { name: 'Description' }).fill('Wie zuvor.');
	await saveAndExpect(page, own.slug, [a, b, c]);
});

/** Holds the reading of picked files; `read(i)` lets the i-th one through. */
async function holdPicks(page: Page) {
	await page.addInitScript(() => {
		const real = HTMLImageElement.prototype.decode;
		const held: (() => void)[] = [];
		(window as unknown as { picks: typeof held }).picks = held;
		HTMLImageElement.prototype.decode = function (this: HTMLImageElement) {
			if (this.isConnected || !this.src.startsWith('blob:')) return real.call(this);
			return new Promise<void>((done) => held.push(done)).then(() => real.call(this));
		};
	});
	const count = () => page.evaluate(() => (window as unknown as { picks: unknown[] }).picks.length);
	return {
		waiting: (n: number) => expect.poll(count).toBe(n),
		read: (i: number) =>
			page.evaluate((at) => (window as unknown as { picks: (() => void)[] }).picks[at](), i)
	};
}

test(
	'the picture keeps its words until reading takes a moment',
	{ tag: '@desktop-only' },
	async ({ page }) => {
		const picks = await holdPicks(page);
		await page.clock.install();
		await openPictured(page, false);
		await stopClock(page);
		await page.getByLabel('Add picture', { exact: true }).setInputFiles(png());
		await picks.waiting(1);
		const section = page.locator('#collection-section-picture');
		await page.clock.runFor(100);
		await expect(section.getByText('No picture yet')).toBeVisible();
		await expect(section.getByText('Loading…')).toHaveCount(0);
		await page.clock.runFor(300);
		await expect(section.getByText('Loading…')).toBeVisible();
		await expect(section.getByText('No picture yet')).toHaveCount(0);
		await picks.read(0);
		await expect(section.getByText('Your picture', { exact: true })).toBeVisible();
	}
);

test('Save waits for a picture still being read', async ({ page }) => {
	const picks = await holdPicks(page);
	const own = await openPictured(page, false);
	await page.getByLabel('Add picture', { exact: true }).setInputFiles(png());
	await picks.waiting(1);
	const sent: string[] = [];
	page.on('request', (request) => {
		if (request.method() !== 'GET') sent.push(request.url());
	});
	await save(page);
	await expect(
		page.getByRole('button', { name: 'Saving…', exact: true }).filter({ visible: true })
	).toBeVisible();
	await frames(page, 4);
	expect(sent).toEqual([]);
	await picks.read(0);
	await expect(page).toHaveURL(`/collections/${own.slug}`);
	expect((await stored(page, own.slug)).picture).not.toBeNull();
});

test(
	'a picture still being read asks before leaving',
	{ tag: '@desktop-only' },
	async ({ page }) => {
		const picks = await holdPicks(page);
		await openPictured(page, false);
		await page.getByLabel('Add picture', { exact: true }).setInputFiles(png());
		await picks.waiting(1);
		await page.getByRole('button', { name: 'Cancel', exact: true }).click();
		await expect(page.getByRole('dialog').getByText('Discard changes?')).toBeVisible();
	}
);

test(
	'of two pictures picked in a row the later one stays',
	{ tag: '@desktop-only' },
	async ({ page }) => {
		const picks = await holdPicks(page);
		await openPictured(page, false);
		const input = page.getByLabel('Add picture', { exact: true });
		await input.setInputFiles({ ...png(), buffer: tinyPng([200, 0, 0], 90, 60) });
		await input.setInputFiles({ ...png(), buffer: tinyPng([0, 0, 200], 120, 60) });
		await picks.waiting(2);
		await picks.read(1);
		await expect(tile(page)).toHaveAttribute('width', '120');
		await picks.read(0);
		await frames(page, 4);
		await expect(tile(page)).toHaveAttribute('width', '120');
	}
);

test('a broken picture picked after a good one keeps the good one', async ({ page }) => {
	const picks = await holdPicks(page);
	const own = await openPictured(page, false);
	const input = page.getByLabel('Add picture', { exact: true });
	await input.setInputFiles(png());
	await picks.waiting(1);
	await input.setInputFiles({ ...png(), buffer: Buffer.from('not a picture') });
	await picks.waiting(2);
	const sent: string[] = [];
	page.on('request', (request) => {
		if (request.method() !== 'GET') sent.push(request.url());
	});
	await save(page);
	await picks.read(1);
	await expect(page.getByText(/^This photo cannot be read/)).toBeVisible();
	// It failed after the press, so the save stops with that word.
	await expect(page.getByRole('button', { name: 'Save', exact: true })).toBeVisible();
	await frames(page, 4);
	expect(sent).toEqual([]);

	// Pressed once more, the save waits for the good one.
	await save(page);
	await expect(
		page.getByRole('button', { name: 'Saving…', exact: true }).filter({ visible: true })
	).toBeVisible();
	await picks.read(0);
	await expect(page).toHaveURL(`/collections/${own.slug}`);
	expect((await stored(page, own.slug)).picture).not.toBeNull();
});

test('a good picture outlives two broken ones picked after it', async ({ page }) => {
	const picks = await holdPicks(page);
	const own = await openPictured(page, false);
	const input = page.getByLabel('Add picture', { exact: true });
	const broken = { ...png(), buffer: Buffer.from('not a picture') };
	for (const [i, file] of [png(), broken, broken].entries()) {
		await input.setInputFiles(file);
		await picks.waiting(i + 1);
	}
	// The first broken one fails while the second still counts, silently.
	await picks.read(1);
	await frames(page);
	await picks.read(2);
	await expect(page.getByText(/^This photo cannot be read/)).toHaveCount(1);
	await save(page);
	await expect(
		page.getByRole('button', { name: 'Saving…', exact: true }).filter({ visible: true })
	).toBeVisible();
	await picks.read(0);
	await expect(page).toHaveURL(`/collections/${own.slug}`);
	expect((await stored(page, own.slug)).picture).not.toBeNull();
});

for (const [what, refuse, why] of [
	[
		'a server error',
		(route: Route) => route.fulfill({ status: 500 }),
		'The server had a problem. Try again later.'
	],
	['a lost connection', (route: Route) => route.abort(), 'Check your connection, then try again.']
] as const) {
	test(`${what} on saving keeps the draft`, { tag: '@desktop-only' }, async ({ page }) => {
		const { own, a, b, c } = await openWithThree(page);
		const description = page.getByRole('textbox', { name: 'Description' });
		await description.fill('Noch da.');
		await takeOut(page, b.title);
		const document = `**/api/v1/collections/${own.id}`;
		await page.route(document, refuse);
		await save(page);
		await expect(
			page.getByText('The collection could not be saved. Your changes are still here.', {
				exact: true
			})
		).toBeVisible();
		await expect(page.getByText(why)).toBeVisible();
		await expect(page).toHaveURL(`/collections/${own.slug}/edit`);
		await expect(description).toHaveValue('Noch da.');
		await expectRows(page, [a, c]);
		await page.unroute(document);
		await saveAndExpect(page, own.slug, [a, c]);
		expect((await stored(page, own.slug)).description).toBe('Noch da.');
	});
}

test('a new try takes the error of the one before', { tag: '@desktop-only' }, async ({ page }) => {
	const own = await openPictured(page, false);
	const input = page.getByLabel('Add picture', { exact: true });
	await input.setInputFiles({ ...png(), buffer: Buffer.from('not a picture') });
	await expect(liveToasts(page, 'This photo cannot be read')).toBeVisible();
	await input.setInputFiles(png());
	await expect(tile(page)).toBeVisible();
	await expectNoToast(page, 'This photo cannot be read');

	let release = () => {};
	const held = new Promise<void>((done) => (release = done));
	let tries = 0;
	await page.route(`**/api/v1/collections/${own.id}`, async (route) => {
		if (++tries === 1) return route.abort();
		await held;
		await route.continue();
	});
	await save(page);
	await expect(liveToasts(page, 'The collection could not be saved.')).toBeVisible();
	await save(page);
	await expect(page.getByRole('button', { name: 'Saving…', exact: true })).toBeVisible();
	await expectNoToast(page, 'The collection could not be saved.');
	release();
	await expect(page).toHaveURL(`/collections/${own.slug}`);
});

test('Save takes the Undo of a row taken out with it', async ({ page }) => {
	const { own, b } = await openWithThree(page);
	const undo = page.getByRole('button', { name: 'Undo', exact: true });
	await takeOut(page, b.title);
	await expect(undo).toBeVisible();
	let release = () => {};
	const held = new Promise<void>((done) => (release = done));
	await page.route(`**/api/v1/collections/${own.id}`, async (route) => {
		await held;
		await route.continue();
	});
	await save(page);
	await expect(undo).toHaveCount(0);
	release();
	await expect(page).toHaveURL(`/collections/${own.slug}`);
});

test('an upload without a network says to check the connection', async ({ page }) => {
	await openPictured(page, false);
	await page.getByLabel('Add picture', { exact: true }).setInputFiles(png());
	await expect(tile(page)).toBeVisible();
	await page.route('**/api/v1/collections/*/picture', (route) => route.abort());
	await save(page);
	const toast = liveToasts(page, 'The collection is saved, its picture is not.');
	await expect(toast).toContainText('Check your connection, then try again.');
});

test('recipes ticked and not added show at the button that opened the dialog', async ({ page }) => {
	const token = uniqueToken();
	const [a, b, c] = await dishes(page, token, ['Anis', 'Brot', 'Curry']);
	await page.goto('/collections/new');
	const dialog = page.getByRole('dialog');
	const hint = page.getByRole('main').getByText(/^\d+ recipes? selected, not added yet/);
	const tickIn = async (...recipes: { title: string }[]) => {
		await dialog.getByRole('textbox', { name: 'Search' }).fill(token);
		for (const { title } of recipes) await dialog.getByRole('checkbox', { name: title }).click();
	};
	await addButton(page).click();
	await tickIn(a);
	await page.keyboard.press('Escape');
	await expect(hint).toHaveText('1 recipe selected, not added yet');
	// "Save" stands beside the card on a computer, so the line comes to the reader.
	await expect(hint).toBeInViewport({ ratio: 1 });
	await addButton(page).click();
	await tickIn(b);
	await page.keyboard.press('Escape');
	await expect(hint).toHaveText('2 recipes selected, not added yet');
	await addButton(page).click();
	await dialog.getByRole('button', { name: 'Add (2)' }).click();
	await expect(dialog).toBeHidden();
	await expect(hint).toHaveCount(0);

	// Above the list now, where the other button stands.
	await page
		.getByRole('main')
		.getByRole('button', { name: 'Add recipes', exact: true })
		.first()
		.click();
	await tickIn(c);
	await page.keyboard.press('Escape');
	await expect(hint).toHaveText('1 recipe selected, not added yet');
	const row = page.locator('[data-collection-rows]');
	expect((await hint.boundingBox())!.y).toBeLessThan((await row.boundingBox())!.y);
	await page
		.getByRole('main')
		.getByRole('button', { name: 'Add recipes', exact: true })
		.first()
		.click();
	await dialog.getByRole('button', { name: 'Cancel' }).click();
	await expect(dialog).toBeHidden();
	await expect(hint).toHaveCount(0);
});

test('nothing deletes a collection while it is saved', async ({ page }) => {
	const own = await openPictured(page, false);
	let release = () => {};
	const held = new Promise<void>((done) => (release = done));
	await page.route(`**/api/v1/collections/${own.id}`, async (route) => {
		await held;
		await route.continue();
	});
	const remove = page.getByRole('button', { name: 'Delete collection', exact: true });
	await expect(remove).toBeEnabled();
	await page.getByRole('textbox', { name: 'Description' }).fill('Gleich.');
	await save(page);
	await expect(remove).toBeDisabled();
	release();
	await expect(page).toHaveURL(`/collections/${own.slug}`);
});

test(
	'the contents sheet leaves the Undo of a row taken out standing',
	{ tag: '@mobile-only' },
	async ({ page }) => {
		const { a, b, c } = await openWithThree(page);
		await takeOut(page, b.title);
		await page.getByRole('button', { name: /^[^,]+, open contents$/ }).click();
		const sheet = page.getByRole('dialog');
		await expect(sheet).toBeVisible();
		await page.keyboard.press('Escape');
		await expect(sheet).toBeHidden();
		await page.getByRole('button', { name: 'Undo', exact: true }).click();
		await expectRows(page, [a, b, c]);
	}
);

test('a row is dragged into place with a finger', { tag: '@mobile-only' }, async ({ page }) => {
	const { own, a, b, c } = await openWithThree(page);
	const handle = rows(page)
		.nth(2)
		.getByRole('button', { name: /^Move / });
	await handle.evaluate((el) => el.scrollIntoView({ block: 'center' }));
	const from = (await handle.boundingBox())!;
	const target = (await rows(page).nth(0).boundingBox())!;
	const x = from.x + from.width / 2;
	const y = from.y + from.height / 2;
	const cdp = await page.context().newCDPSession(page);
	const touch = (type: string, at?: number) =>
		cdp.send('Input.dispatchTouchEvent', {
			type: type as 'touchStart',
			touchPoints: at === undefined ? [] : [{ x, y: at }]
		});
	await touch('touchStart', y);
	await touch('touchMove', y - 12);
	await expect(page.locator('#dnd-action-dragged-el')).toBeAttached();
	const to = target.y + target.height / 4;
	for (let i = 1; i <= 12; i++) await touch('touchMove', y - 12 + ((to - y + 12) * i) / 12);
	await expect(page.locator('[data-collection-rows] > li').first()).toHaveAttribute('data-slot');
	await touch('touchEnd');
	await cdp.detach();
	await expectRows(page, [c, a, b]);
	await saveAndExpect(page, own.slug, [c, a, b]);
});

const locked = {
	status: 403,
	contentType: 'application/problem+json',
	body: JSON.stringify({
		status: 403,
		title: 'Forbidden',
		errors: [{ location: '', code: 'locked', message: 'locked' }]
	})
};

test(
	'a refused picture and a refused delete speak of the collection',
	{ tag: '@desktop-only' },
	async ({ page }) => {
		const own = await openPictured(page, false);
		await page.route('**/api/v1/collections/*/picture', (route) => route.fulfill(locked));
		await page.getByLabel('Add picture', { exact: true }).setInputFiles(png());
		await save(page);
		await expect(
			page.getByText('You can no longer edit this collection.', { exact: true })
		).toBeVisible();

		await page.route(`**/api/v1/collections/${own.id}`, (route) => route.fulfill(locked));
		await page.getByRole('button', { name: 'Delete collection', exact: true }).click();
		await page.getByRole('dialog').getByRole('button', { name: 'Delete collection' }).click();
		await expect(
			page.getByText('You may not delete this collection.', { exact: true })
		).toBeVisible();
		await expect(page).toHaveURL(`/collections/${own.slug}/edit`);
	}
);

test(
	'a picture sent without its crop sends only the crop next time',
	{ tag: '@desktop-only' },
	async ({ page }) => {
		const own = await openPictured(page, false);
		await page.getByLabel('Add picture', { exact: true }).setInputFiles(png());
		await page.getByRole('button', { name: 'Crop', exact: true }).click();
		const dialog = page.getByRole('dialog', { name: 'Crop' });
		// The words are the collection's, not a dish's.
		await expect(dialog.getByText(/^The card and the top of the collection/)).toBeVisible();
		const box = (await page.getByRole('application').boundingBox())!;
		await page.mouse.click(box.x + box.width / 2, box.y + box.height * 0.3);
		await dialog.getByRole('button', { name: 'Apply', exact: true }).click();
		await expect(dialog).toBeHidden();

		const methods: string[] = [];
		await page.route('**/api/v1/collections/*/picture', (route) => {
			methods.push(route.request().method());
			if (route.request().method() === 'PATCH' && methods.length === 2)
				return route.fulfill({ status: 500 });
			return route.continue();
		});
		await save(page);
		await expect(
			page.getByText('The collection is saved, its picture is not.', { exact: true })
		).toBeVisible();
		const { picture } = await stored(page, own.slug);
		expect(picture!.focus.y).toBe(0.5);
		// The tile shows the stored picture now, and the crop is still unsaved.
		await expect(tile(page)).toHaveAttribute('src', new RegExp(picture!.id));
		await expect(page.getByText(/^Shown on the collection.+A crop is set\.$/)).toBeVisible();

		await save(page);
		await expect(page).toHaveURL(`/collections/${own.slug}`);
		expect(methods).toEqual(['PUT', 'PATCH', 'PATCH']);
		expect((await stored(page, own.slug)).picture!.focus.y).toBeLessThan(0.45);
	}
);
