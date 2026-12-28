import type { Page } from '@playwright/test';
import type { Collection } from '../src/lib/api/collections';
import type { Recipe } from '../src/lib/api/recipes';
import { coverMotifs } from '../src/lib/recipe/motif';
import {
	type Caller,
	cards,
	createCollection,
	createRecipe,
	createUser,
	expect,
	expectCollectionsScope,
	frames,
	historyLength,
	holdToasts,
	isPhone,
	listOnly,
	loadFixture,
	setCollectionPicture,
	signedInAs,
	signInAs,
	test,
	uniqueToken
} from './helpers';

/** `n` recipes of the test's own, titled `<name> <token> <i>`. */
async function recipes(page: Page, token: string, n: number, name = 'Dish'): Promise<Recipe[]> {
	const made: Recipe[] = [];
	for (let i = 0; i < n; i++) {
		made.push(await createRecipe(page, { ...loadFixture(0), title: `${name} ${token} ${i}` }));
	}
	return made;
}

async function open(page: Page, slug: string, title: string) {
	await page.goto(`/collections/${slug}`);
	await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible();
	// What a test measures next is laid out in the web fonts.
	await page.evaluate(() => document.fonts.ready);
}

const header = (page: Page) => page.getByRole('main').locator('header');
/** The line between the header and the cards, with the count at its end. */
const recipesHeading = (page: Page) =>
	page.getByRole('main').getByRole('heading', { level: 2, name: 'Recipes', exact: true });
const recipesLine = (page: Page) => recipesHeading(page).locator('..');
/** The collection's own picture in the header, not the creator's avatar. */
const cover = (page: Page) => header(page).locator('img[src*="/collection-pictures/"]');

test.beforeEach(async ({ page }) => {
	await holdToasts(page);
});

test('the collection shows its header and its recipes in its order', async ({ page, me }) => {
	const token = uniqueToken();
	const [a, b, c] = await recipes(page, token, 3);
	const collection = await createCollection(page, {
		title: `Sunday ${token}`,
		description: 'What we cook when everyone comes.',
		recipeIds: [c.id, a.id, b.id]
	});
	await open(page, collection.slug, collection.title);

	await expect(page.getByText('What we cook when everyone comes.', { exact: true })).toBeVisible();
	const byline = header(page).locator('[data-byline]');
	await expect(byline.locator('[data-name]')).toHaveText(`by ${me.username}`);
	await expect(byline).not.toContainText('recipes');
	await expect(recipesLine(page)).toHaveText(/^\s*Recipes\s+3\srecipes\s*$/);
	await expect(cards(page)).toHaveText([c.title, a.title, b.title]);
	await expect(page).toHaveTitle(`${collection.title} · Rezepte`);

	// Header and cards, nothing else: no search, no filters, no card size.
	const main = page.getByRole('main');
	await expect(main.getByRole('searchbox')).toHaveCount(0);
	await expect(main.getByRole('button', { name: /Filters/ })).toHaveCount(0);
	await expect(main.getByRole('radiogroup')).toHaveCount(0);
});

/** Interleaved, so neither the newest-first default nor the oldest-first order matches it. */
const interleaved = <T>(list: T[]) =>
	list.map((_, i) => list[i % 2 ? list.length - 1 - (i >> 1) : i >> 1]);

/** Saves the collection's whole document with `recipeIds` in this order. */
async function reorder(page: Page, collection: Collection, ids: string[]) {
	const response = await page.request.put(`/api/v1/collections/${collection.id}`, {
		data: { title: collection.title, description: collection.description, recipeIds: ids }
	});
	expect(response.ok(), await response.text()).toBeTruthy();
}

test('a long collection pages in its order', async ({ page }) => {
	const token = uniqueToken();
	const order = interleaved(await recipes(page, token, 30));
	const collection = await createCollection(page, {
		title: `Many ${token}`,
		recipeIds: order.map((r) => r.id)
	});
	await open(page, collection.slug, collection.title);
	await expect(cards(page)).toHaveCount(24);
	await page.getByRole('button', { name: 'Load more', exact: true }).click();
	await expect(cards(page)).toHaveText(order.map((r) => r.title));
	await expect(page.getByRole('button', { name: 'Load more', exact: true })).toHaveCount(0);
});

test('a recipe moved across the page boundary shows once', async ({ page }) => {
	const token = uniqueToken();
	const made = await recipes(page, token, 30);
	const collection = await createCollection(page, {
		title: `Moved ${token}`,
		recipeIds: made.map((r) => r.id)
	});
	await open(page, collection.slug, collection.title);
	await expect(cards(page)).toHaveCount(24);
	// The 25th goes first: page 2 now starts with the 24th, already shown.
	await reorder(
		page,
		collection,
		[made[24], ...made.slice(0, 24), ...made.slice(25)].map((r) => r.id)
	);
	await page.getByRole('button', { name: 'Load more', exact: true }).click();
	await expect(cards(page)).toHaveText(
		[...made.slice(0, 24), ...made.slice(25)].map((r) => r.title)
	);
	await expect(page.getByRole('button', { name: 'Load more', exact: true })).toHaveCount(0);
});

test('a recipe taken out after the first page ends "Load more"', async ({ page }) => {
	const token = uniqueToken();
	const made = await recipes(page, token, 25);
	const collection = await createCollection(page, {
		title: `Shrunk ${token}`,
		recipeIds: made.map((r) => r.id)
	});
	await open(page, collection.slug, collection.title);
	await expect(cards(page)).toHaveCount(24);
	await reorder(
		page,
		collection,
		made.slice(0, 23).map((r) => r.id)
	);
	const reply = page.waitForResponse((r) => r.url().includes('/api/v1/recipes?'));
	await page.getByRole('button', { name: 'Load more', exact: true }).click();
	await reply;
	await expect(page.getByRole('button', { name: 'Load more', exact: true })).toHaveCount(0);
	await expect(cards(page)).toHaveCount(24);
});

test('"Load more" reaches the recipes added since the page was opened', async ({ page }) => {
	const token = uniqueToken();
	const made = await recipes(page, token, 50);
	const collection = await createCollection(page, {
		title: `Grown ${token}`,
		recipeIds: made.slice(0, 30).map((r) => r.id)
	});
	await open(page, collection.slug, collection.title);
	await expect(cards(page)).toHaveCount(24);
	await reorder(
		page,
		collection,
		made.map((r) => r.id)
	);
	const more = page.getByRole('button', { name: 'Load more', exact: true });
	await more.click();
	await expect(cards(page)).toHaveCount(48);
	await more.click();
	await expect(cards(page)).toHaveCount(50);
	await expect(more).toHaveCount(0);
});

test('a failed "Load more" says so and keeps the button', async ({ page }) => {
	const token = uniqueToken();
	const made = await recipes(page, token, 25);
	const collection = await createCollection(page, {
		title: `Failing ${token}`,
		recipeIds: made.map((r) => r.id)
	});
	await open(page, collection.slug, collection.title);
	await page.route('**/api/v1/recipes?*page=2*', (route) => route.fulfill({ status: 500 }));
	await page.getByRole('button', { name: 'Load more', exact: true }).click();
	await expect(page.getByText('Recipes could not be loaded.', { exact: true })).toBeVisible();
	await expect(page.getByRole('button', { name: 'Load more', exact: true })).toBeEnabled();
	await expect(cards(page)).toHaveCount(24);
});

test('the page shows the order saved since it was last open', async ({ page }) => {
	const token = uniqueToken();
	const made = await recipes(page, token, 3);
	const collection = await createCollection(page, {
		title: `Reordered ${token}`,
		recipeIds: made.map((r) => r.id)
	});
	await listOnly(page, token);
	await page.goto('/?scope=collections');
	await page.getByRole('link', { name: collection.title }).click();
	await expect(cards(page)).toHaveText(made.map((r) => r.title));
	await page.getByRole('link', { name: 'Back to collections', exact: true }).click();
	await expect(page).toHaveURL(/\/\?scope=collections$/);
	const order = [made[2], made[0], made[1]];
	await reorder(
		page,
		collection,
		order.map((r) => r.id)
	);
	await page.goForward();
	await expect(page.getByRole('heading', { level: 1, name: collection.title })).toBeVisible();
	await expect(cards(page)).toHaveText(order.map((r) => r.title));
});

test('a card without a photo draws on the recipe page what it drew in the collection', async ({
	page
}) => {
	const token = uniqueToken();
	// Text cards step on past their neighbors' drawings, so some card's
	// drawing in the list differs from the one its recipe picks alone.
	const made: Recipe[] = [];
	let moved: Recipe | undefined;
	while (!moved) {
		made.push(
			await createRecipe(page, {
				...loadFixture(0),
				title: `Dish ${token} ${made.length}`,
				tags: []
			})
		);
		const listed = coverMotifs(made);
		moved = made.find(
			(r) => listed.get(r.id) !== coverMotifs([{ ...r, coverImageId: null }]).get(r.id)
		);
	}
	const collection = await createCollection(page, {
		title: `Drawn ${token}`,
		recipeIds: made.map((r) => r.id)
	});
	await open(page, collection.slug, collection.title);
	const card = page.locator(`main [data-card="${moved.id}"]`);
	const drawn = coverMotifs(made).get(moved.id)!;
	await expect(card.locator('svg[data-motif]')).toHaveAttribute('data-motif', drawn);
	await card.getByRole('heading', { level: 3 }).click();
	await expect(page.getByRole('heading', { level: 1, name: moved.title })).toBeVisible();
	await expect(page.locator('main [data-cover] svg[data-motif]').first()).toHaveAttribute(
		'data-motif',
		drawn
	);
});

test('the way back leads to the collections', async ({ page }) => {
	const token = uniqueToken();
	const collection = await createCollection(page, { title: `Back ${token}` });
	await listOnly(page, token);
	await open(page, collection.slug, collection.title);
	await page.getByRole('link', { name: 'Back to collections', exact: true }).click();
	await expectCollectionsScope(page, collection);
});

test('the way back steps back to the overview as it was left', async ({ page }) => {
	const token = uniqueToken();
	const collection = await createCollection(page, { title: `Back ${token}` });
	await page.goto(`/?scope=collections&q=${token}`);
	await page.getByRole('link', { name: collection.title }).click();
	await expect(page.getByRole('heading', { level: 1, name: collection.title })).toBeVisible();
	const entries = await historyLength(page);
	await page.getByRole('link', { name: 'Back to collections', exact: true }).click();
	await expect(page).toHaveURL(/scope=collections/);
	expect(new URL(page.url()).searchParams.get('q')).toBe(token);
	// A step back, not one more entry.
	expect(await historyLength(page)).toBe(entries);
	await page.goForward();
	await expect(page.getByRole('heading', { level: 1, name: collection.title })).toBeVisible();
});

test(
	"a recipe's back button returns to the collection it was opened from",
	{ tag: '@mobile-only' },
	async ({ page }) => {
		const token = uniqueToken();
		const [a] = await recipes(page, token, 1);
		const collection = await createCollection(page, { title: `Way ${token}`, recipeIds: [a.id] });
		await open(page, collection.slug, collection.title);
		await cards(page).filter({ hasText: a.title }).click();
		await expect(page.getByRole('heading', { level: 1, name: a.title })).toBeVisible();
		await page.getByRole('button', { name: 'Back', exact: true }).click();
		await expect(page).toHaveURL(`/collections/${collection.slug}`);

		// Straight on the recipe it leads to the overview.
		await page.goto(`/lists`);
		await page.goto(`/recipes/${a.slug}`);
		await page.getByRole('button', { name: 'Back', exact: true }).click();
		await expect(page).toHaveURL('/');
	}
);

test('back into a long collection returns to the place in its cards', async ({ page }) => {
	const token = uniqueToken();
	const made = await recipes(page, token, 30);
	const collection = await createCollection(page, {
		title: `Place ${token}`,
		recipeIds: made.map((r) => r.id)
	});
	await open(page, collection.slug, collection.title);
	await page.getByRole('button', { name: 'Load more', exact: true }).click();
	await expect(cards(page)).toHaveCount(30);
	const last = cards(page).filter({ hasText: made[29].title });
	await last.evaluate((el) => el.scrollIntoView({ block: 'center' }));
	await frames(page);
	const y = await page.evaluate(() => scrollY);
	await last.click();
	await expect(page.getByRole('heading', { level: 1, name: made[29].title })).toBeVisible();
	await page.goBack();
	await expect(cards(page)).toHaveCount(30);
	await expect(last).toBeInViewport();
	await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(y - 20);
});

test('the picture is a banner above the title on a phone, beside it on a desktop', async ({
	page
}, testInfo) => {
	const collection = await createCollection(page, { title: `Banner ${uniqueToken()}` });
	await setCollectionPicture(page, collection.id);
	await open(page, collection.slug, collection.title);

	// The page's largest picture, on screen at once: never put off.
	await expect(cover(page)).toHaveAttribute('loading', 'eager');
	const picture = await cover(page).boundingBox();
	const title = await page.getByRole('heading', { level: 1 }).boundingBox();
	if (isPhone(testInfo)) {
		expect(picture!.y + picture!.height).toBeLessThanOrEqual(title!.y);
		expect(picture!.width / picture!.height).toBeCloseTo(2, 1);
	} else {
		expect(picture!.x + picture!.width).toBeLessThanOrEqual(title!.x);
		expect(picture!.width / picture!.height).toBeCloseTo(1.5, 1);
	}
});

test('without a picture the header shows the shelf', async ({ page }) => {
	const collection = await createCollection(page, { title: `Shelf ${uniqueToken()}` });
	await open(page, collection.slug, collection.title);
	await expect(header(page).locator('[data-motif="shelf"]')).toBeVisible();
	await expect(cover(page)).toHaveCount(0);
});

test('a long title shows in full and a long description folds and unfolds', async ({ page }) => {
	const token = uniqueToken();
	const title = `${token} ${'Long title of a collection '.repeat(7)}`.slice(0, 200);
	const description = 'Slow Sunday cooking for the whole family. '.repeat(48).slice(0, 2000);
	const collection = await createCollection(page, { title, description });
	await page.setViewportSize({ width: 320, height: 800 });
	await open(page, collection.slug, title.trim());

	const h1 = page.getByRole('heading', { level: 1 });
	const { lines, cut } = await h1.evaluate((el) => {
		const line = parseFloat(getComputedStyle(el).lineHeight);
		return {
			lines: el.clientHeight / line,
			cut: (el.scrollHeight - el.clientHeight) / line
		};
	});
	expect(lines).toBeGreaterThan(3.5);
	// The last line's descenders reach a little past the box, a line does not.
	expect(cut).toBeLessThan(0.5);

	// The text itself, not the cut copy drawn over it while folded.
	const text = page.locator('p:not([aria-hidden])', { hasText: /^Slow Sunday cooking/ });
	const folded = (await text.boundingBox())!.height;
	const more = page.getByRole('button', { name: 'Show more', exact: true });
	await expect(more).toHaveAttribute('aria-expanded', 'false');
	await more.click();
	await expect(page.getByRole('button', { name: 'Show less', exact: true })).toHaveAttribute(
		'aria-expanded',
		'true'
	);
	await expect.poll(async () => (await text.boundingBox())!.height).toBeGreaterThan(folded);
	await expect
		.poll(() => page.evaluate(() => document.documentElement.scrollWidth))
		.toBeLessThanOrEqual(320);
});

test('a description keeps the paragraphs typed in the editor', async ({ page }) => {
	const collection = await createCollection(page, {
		title: `Paragraphs ${uniqueToken()}`,
		description: 'Soups.\n\nStews.'
	});
	await open(page, collection.slug, collection.title);
	const lines = await page
		.locator('p:not([aria-hidden])', { hasText: /^Soups\./ })
		.evaluate((el) => el.clientHeight / parseFloat(getComputedStyle(el).lineHeight));
	expect(Math.round(lines)).toBe(3);
});

test('a folded description shows no empty line', async ({ page }) => {
	const collection = await createCollection(page, {
		title: `Folded ${uniqueToken()}`,
		description: `Soups.\n\nStews.\n\n${'Slow Sunday cooking for the whole family. '.repeat(20)}`
	});
	await open(page, collection.slug, collection.title);
	const more = page.getByRole('button', { name: 'Show more', exact: true });
	await expect(more).toBeVisible();
	const cut = page.locator('p[data-cut^="Soups."]');
	await expect(cut).toHaveAttribute('data-cut', /^Soups\.\nStews/);

	const text = page.locator('p:not([aria-hidden])', { hasText: /^Soups\./ });
	await more.click();
	await expect.poll(() => text.textContent()).toContain('\n\nStews.\n\n');
	await page.getByRole('button', { name: 'Show less', exact: true }).click();
	await expect(cut).toBeVisible();
});

test('a word longer than the page wraps in title and description', async ({ page }) => {
	const word = `${uniqueToken()}${'donaudampfschifffahrt'.repeat(10)}`.slice(0, 60);
	const collection = await createCollection(page, { title: word, description: word.repeat(6) });
	for (const width of [320, 1280]) {
		await page.setViewportSize({ width, height: 800 });
		await open(page, collection.slug, word);
		for (const text of [
			page.getByRole('heading', { level: 1 }),
			header(page).locator('p:not([aria-hidden])', { hasText: word.repeat(6) })
		]) {
			// The text itself, not its box: a clamped box also hides what runs out.
			const { right, spill } = await text.evaluate((el) => ({
				right: el.getBoundingClientRect().right,
				spill: el.scrollWidth - el.clientWidth
			}));
			expect(right).toBeLessThanOrEqual(width);
			expect(spill).toBeLessThanOrEqual(0);
		}
		if (width === 320)
			await expect(page.getByRole('button', { name: 'Show more', exact: true })).toBeVisible();
	}
});

// Its hyphens gave the drawn text a line more than the text itself: the fold
// followed the one, then the other, and the page never answered again.
test('a description whose hyphens need another line does not freeze the page', async ({ page }) => {
	const word = `e2el3zelx640i${'donaudampfschifffahrt'.repeat(10)}`.slice(0, 60);
	const title = `Long words ${uniqueToken()}`;
	const collection = await createCollection(page, { title, description: word.repeat(6) });
	await page.setViewportSize({ width: 1280, height: 800 });
	await open(page, collection.slug, title);
	for (let width = 1280; width >= 320; width -= 60) {
		await page.setViewportSize({ width, height: 800 });
		await expect.poll(() => page.evaluate(() => innerWidth)).toBe(width);
	}
});

test('an editor gets Edit', async ({ page }) => {
	const collection = await createCollection(page, { title: `Mine ${uniqueToken()}` });
	await open(page, collection.slug, collection.title);
	await expect(header(page).getByRole('link', { name: 'Edit' })).toHaveAttribute(
		'href',
		`/collections/${collection.slug}/edit`
	);
	await expect(header(page).getByText(/can edit this collection/)).toHaveCount(0);
});

test('a member sees the lock and no actions on a locked collection', async ({ page, owner }) => {
	const token = uniqueToken();
	const mila = `mila${token}`.slice(0, 20);
	const jonas = `jonas${token}`.slice(0, 20);
	await createUser(owner, { username: mila });
	await createUser(owner, { username: jonas });
	await signInAs(page, mila);
	const collection = await createCollection(page, {
		title: `Locked ${token}`,
		editPolicy: 'locked'
	});
	await open(page, collection.slug, collection.title);
	await expect(
		header(page).getByText('Only you and admins can edit this collection.')
	).toBeVisible();

	await signInAs(page, jonas);
	await open(page, collection.slug, collection.title);
	await expect(
		header(page).getByText(`Only ${mila} and admins can edit this collection.`)
	).toBeVisible();
	await expect(header(page).getByRole('link', { name: 'Edit' })).toHaveCount(0);
	await expect(header(page).getByRole('button', { name: 'More actions' })).toHaveCount(0);
});

test('an unknown collection shows the not-found state', async ({ page }) => {
	await page.goto(`/collections/nothing-${uniqueToken()}`);
	await expect(
		page.getByRole('heading', { level: 1, name: 'This page isn’t in the book', exact: true })
	).toBeVisible();
	await expect(
		page.getByText('The link may be old, or the collection has been deleted.', { exact: true })
	).toBeVisible();
	await page.getByRole('link', { name: 'Back to collections', exact: true }).click();
	await expect(page).toHaveURL('/?scope=collections');
});

/** The empty page's note and the circles its steps draw. */
const note = (page: Page) => page.getByRole('main').locator('[data-empty]');
const addRecipes = (page: Page) => header(page).getByRole('button', { name: 'Add recipes' });
const circles = (page: Page) => note(page).locator('li > span[aria-hidden="true"]');

test('an empty collection says how to fill it', async ({ page }) => {
	const collection = await createCollection(page, { title: `Empty ${uniqueToken()}` });
	await open(page, collection.slug, collection.title);
	await expect(note(page).getByRole('heading', { name: 'No recipes yet' })).toBeVisible();
	await expect(note(page).getByRole('listitem')).toHaveCount(3);
	// The note says it; no heading line over nothing.
	await expect(recipesHeading(page)).toHaveCount(0);
	await expect(circles(page)).toHaveCount(3);
	// The one way to start stands in the header, above a phone's fold.
	await expect(note(page).getByRole('button')).toHaveCount(0);
	await expect(addRecipes(page)).toBeInViewport({ ratio: 1 });
	await expect(page.getByRole('main').locator('[data-card]')).toHaveCount(0);
});

test('Edit and its menu stay on one line at every width', async ({ page, owner }) => {
	const token = uniqueToken();
	const username = `mila${token}`.slice(0, 20);
	// The longer labels.
	await createUser(owner, { username, locale: 'de' });
	await signInAs(page, username);
	const collection = await createCollection(page, { title: `Buttons ${token}` });
	for (const width of [320, 360, 768, 1280]) {
		await page.setViewportSize({ width, height: 800 });
		await open(page, collection.slug, collection.title);
		const edit = (await header(page).getByRole('link', { name: 'Bearbeiten' }).boundingBox())!;
		const menu = (await header(page).locator('button[aria-haspopup="menu"]').boundingBox())!;
		expect(Math.abs(edit.y + edit.height / 2 - menu.y - menu.height / 2)).toBeLessThan(2);
	}
});

test('a member sees the empty note without an action', async ({ page, owner }) => {
	const token = uniqueToken();
	const mila = `mila${token}`.slice(0, 20);
	const jonas = `jonas${token}`.slice(0, 20);
	await createUser(owner, { username: mila });
	await createUser(owner, { username: jonas });
	await signInAs(page, mila);
	const collection = await createCollection(page, {
		title: `Grill ${token}`,
		editPolicy: 'locked'
	});
	await signInAs(page, jonas);
	await open(page, collection.slug, collection.title);
	await expect(note(page).getByRole('heading', { name: 'No recipes yet' })).toBeVisible();
	await expect(note(page).getByRole('listitem')).toHaveCount(2);
	await expect(note(page).getByText(`${mila} fills it`)).toBeVisible();
	await expect(note(page).getByRole('link')).toHaveCount(0);
	await expect(note(page).getByRole('button')).toHaveCount(0);
	await expect(circles(page)).toHaveCount(0);
});

test('an empty collection is filled in place', async ({ page }) => {
	const token = uniqueToken();
	const [a, b] = await recipes(page, token, 2);
	const collection = await createCollection(page, {
		title: `Filled ${token}`,
		description: 'Stays as it is.',
		editPolicy: 'open'
	});
	await open(page, collection.slug, collection.title);
	await addRecipes(page).click();
	const dialog = page.getByRole('dialog');
	await dialog.getByRole('textbox', { name: 'Search' }).fill(token);
	await dialog.getByRole('checkbox', { name: b.title }).click();
	await dialog.getByRole('checkbox', { name: a.title }).click();
	await dialog.getByRole('button', { name: 'Add (2)' }).click();

	await expect(dialog).toBeHidden();
	await expect(cards(page)).toHaveText([b.title, a.title]);
	await expect(page).toHaveURL(`/collections/${collection.slug}`);
	await expect(recipesLine(page)).toHaveText(/2\srecipes/);
	await expect(page.getByText(`Added to “${collection.title}”`)).toBeVisible();
	await expect(addRecipes(page)).toBeFocused();
	const after = (await (
		await page.request.get(`/api/v1/collections/${collection.id}`)
	).json()) as Collection;
	expect(after.recipes.map((r) => r.id)).toEqual([b.id, a.id]);
	expect(after.description).toBe('Stays as it is.');
	expect(after.editPolicy).toBe('open');
});

/** The picker's plain list holds only this test's own, whatever the tests beside it make. */
const recentOnly = (page: Page, token: string) =>
	page.route(/\/api\/v1\/recipes(\?(?!.*\bq=[^&])|$)/, (route) =>
		route.continue({ url: `${route.request().url()}&q=${token}&sort=title` })
	);

test('the picker offers what is not in yet, and names what is once searched', async ({ page }) => {
	const token = uniqueToken();
	const [a, b] = await recipes(page, token, 2);
	const collection = await createCollection(page, { title: `Shelf ${token}`, recipeIds: [b.id] });
	await open(page, collection.slug, collection.title);
	await recentOnly(page, token);
	await addRecipes(page).click();
	const dialog = page.getByRole('dialog');
	await expect(dialog.getByRole('checkbox', { name: a.title })).toBeEnabled();
	await expect(dialog.getByRole('checkbox', { name: b.title })).toHaveCount(0);
	const search = dialog.getByRole('textbox', { name: 'Search' });
	await search.fill(token);
	await expect(dialog.getByRole('checkbox', { name: b.title })).toBeDisabled();
	await expect(dialog.getByText('Already in')).toBeVisible();

	await search.fill(`${token}zz`);
	await expect(dialog.getByText(`No recipe matches “${token}zz”.`)).toBeVisible();
	// The field's own, and the one under the sentence.
	await dialog.getByRole('button', { name: 'Clear search' }).last().click();
	await expect(search).toHaveValue('');
	await expect(search).toBeFocused();
	await expect(dialog.getByRole('checkbox', { name: a.title })).toBeVisible();
});

test('the picks outlive a closed picker and lead its list', async ({ page }) => {
	const token = uniqueToken();
	const all = await recipes(page, token, 3);
	const collection = await createCollection(page, { title: `Shelf ${token}` });
	await open(page, collection.slug, collection.title);
	await recentOnly(page, token);
	const dialog = page.getByRole('dialog');
	const boxes = dialog.getByRole('checkbox');
	const names = () => boxes.evaluateAll((els) => els.map((el) => el.getAttribute('aria-label')));
	await addRecipes(page).click();
	await expect(boxes).toHaveCount(3);
	const order = (await names()) as string[];
	expect([...order].sort()).toEqual(all.map((r) => r.title).sort());
	await dialog.getByRole('checkbox', { name: order[2] }).click();
	await expect(dialog.getByText('1 selected')).toBeVisible();
	expect(await names()).toEqual(order);

	await page.keyboard.press('Escape');
	await expect(dialog).toBeHidden();
	await addRecipes(page).click();
	await expect(dialog.getByText('1 selected')).toBeVisible();
	await expect(boxes.first()).toBeChecked();
	expect(await names()).toEqual([order[2], order[0], order[1]]);
	// A tick moves nothing; the list as it comes back after a search is sorted anew.
	await dialog.getByRole('checkbox', { name: order[1] }).click();
	await expect(dialog.getByText('2 selected')).toBeVisible();
	expect(await names()).toEqual([order[2], order[0], order[1]]);

	await dialog.getByRole('button', { name: 'Cancel' }).click();
	await expect(dialog).toBeHidden();
	await addRecipes(page).click();
	await expect(boxes).toHaveCount(3);
	expect(await names()).toEqual(order);
	await expect(dialog.getByRole('checkbox', { checked: true })).toHaveCount(0);
});

/** Jonas has picked a recipe for mila's open collection; the add is still to be pressed. */
async function pickAsVisitor(page: Page, owner: Caller) {
	const token = uniqueToken();
	const mila = `mila${token}`.slice(0, 20);
	const jonas = `jonas${token}`.slice(0, 20);
	const [a] = await recipes(page, token, 1);
	await createUser(owner, { username: mila });
	await createUser(owner, { username: jonas });
	await signInAs(page, mila);
	const collection = await createCollection(page, { title: `Late ${token}`, editPolicy: 'open' });
	await signInAs(page, jonas);
	await open(page, collection.slug, collection.title);
	await addRecipes(page).click();
	const dialog = page.getByRole('dialog');
	await dialog.getByRole('textbox', { name: 'Search' }).fill(token);
	await dialog.getByRole('checkbox', { name: a.title }).click();
	return { mila, a, collection, dialog };
}

test('recipes that could not be added leave the note and say why', async ({ page, owner }) => {
	const { a, collection, dialog } = await pickAsVisitor(page, owner);
	await page.route(`**/api/v1/collections/${collection.id}/recipes/*`, (route) =>
		route.fulfill({ status: 500 })
	);
	await dialog.getByRole('button', { name: 'Add (1)' }).click();
	// Said in the dialog: a toast would cover a phone's title.
	const failed = dialog.getByRole('alert');
	await expect(failed).toContainText(`“${collection.title}” could not be changed.`);
	await expect(failed).toContainText('The server had a problem. Try again later.');
	await expect(page.locator('[data-sonner-toast]')).toHaveCount(0);
	// The dialog keeps the pick for another try.
	await expect(dialog.getByRole('checkbox', { name: a.title })).toBeChecked();
	await expect(dialog.getByRole('button', { name: 'Add (1)' })).toBeEnabled();
});

test('a collection locked while recipes are picked says who may edit it', async ({
	page,
	browser,
	owner
}) => {
	const { mila, collection, dialog } = await pickAsVisitor(page, owner);
	// Locked by an admin in a session of its own.
	const admin = await createUser(owner, { username: 'boss', role: 'admin' });
	const { context, page: boss } = await signedInAs(browser, admin.username);
	const locked = await boss.request.put(`/api/v1/collections/${collection.id}`, {
		data: { title: collection.title, description: '', editPolicy: 'locked', recipeIds: [] }
	});
	expect(locked.ok(), await locked.text()).toBeTruthy();
	await context.close();
	await dialog.getByRole('button', { name: 'Add (1)' }).click();
	const sentence = `Only ${mila} and admins can edit this collection.`;
	await expect(
		page.getByRole('region', { name: /^Notifications/ }).getByText(sentence)
	).toBeVisible();
	// The page shows the lock too, and offers nothing more.
	await expect(header(page).getByText(sentence)).toBeVisible();
	await expect(addRecipes(page)).toHaveCount(0);
	await expect(page.getByRole('link', { name: 'Back to collections', exact: true })).toBeFocused();
});

test('filling an empty collection keeps what others changed meanwhile', async ({ page }) => {
	const token = uniqueToken();
	const [a, b] = await recipes(page, token, 2);
	const collection = await createCollection(page, { title: `Shared ${token}` });
	await open(page, collection.slug, collection.title);
	const changed = await page.request.put(`/api/v1/collections/${collection.id}`, {
		data: { title: `Shared ${token} new`, description: 'Theirs.', recipeIds: [a.id] }
	});
	expect(changed.ok(), await changed.text()).toBeTruthy();
	await addRecipes(page).click();
	const dialog = page.getByRole('dialog');
	await dialog.getByRole('textbox', { name: 'Search' }).fill(token);
	await dialog.getByRole('checkbox', { name: b.title }).click();
	await dialog.getByRole('button', { name: 'Add (1)' }).click();
	await expect(cards(page)).toHaveText([a.title, b.title]);
	await expect(page.getByRole('heading', { level: 1, name: `Shared ${token} new` })).toBeVisible();
	await expect(page.getByText('Theirs.', { exact: true })).toBeVisible();
});

test('recipes that went in only in part say how many, and the rest stay picked', async ({
	page
}) => {
	const token = uniqueToken();
	const [a, b, c] = await recipes(page, token, 3);
	const collection = await createCollection(page, { title: `Part ${token}` });
	await open(page, collection.slug, collection.title);
	await addRecipes(page).click();
	const dialog = page.getByRole('dialog');
	await dialog.getByRole('textbox', { name: 'Search' }).fill(token);
	for (const { title } of [a, b, c]) await dialog.getByRole('checkbox', { name: title }).click();
	// One deleted elsewhere is left out; the next is refused.
	expect((await page.request.delete(`/api/v1/recipes/${b.id}`)).ok()).toBeTruthy();
	const refused = `**/api/v1/collections/*/recipes/${c.id}`;
	await page.route(refused, (route) => route.fulfill({ status: 500 }));
	await dialog.getByRole('button', { name: 'Add (3)' }).click();
	await expect(dialog.getByRole('alert')).toContainText('1 of 3 recipes is in, the rest are not.');
	await expect(dialog.getByRole('checkbox', { name: a.title })).toBeDisabled();
	await page.unroute(refused);
	await dialog.getByRole('button', { name: 'Add (2)' }).click();
	await expect(dialog).toBeHidden();
	await expect(
		page.getByText('Recipes that no longer exist were left out.', { exact: true })
	).toBeVisible();
	await expect(cards(page)).toHaveText([a.title, c.title]);
	await expect(addRecipes(page)).toBeFocused();
});

test('a collection filled up meanwhile offers only what still fits', async ({ page }) => {
	const token = uniqueToken();
	const [a, b] = await recipes(page, token, 2);
	const collection = await createCollection(page, { title: `Tight ${token}` });
	await open(page, collection.slug, collection.title);
	await addRecipes(page).click();
	const dialog = page.getByRole('dialog');
	await dialog.getByRole('textbox', { name: 'Search' }).fill(token);
	for (const { title } of [a, b]) await dialog.getByRole('checkbox', { name: title }).click();

	// Others filled it since: 500 real recipes would only cost time.
	let members = 499;
	await page.route(`**/api/v1/collections/by-slug/${collection.slug}`, (route) =>
		route.fulfill({
			json: {
				...collection,
				recipeCount: members,
				recipes: Array.from({ length: members }, (_, i) => ({
					id: `r${i}`,
					slug: `r${i}`,
					title: 'R'
				}))
			}
		})
	);
	await page.route(`**/api/v1/collections/${collection.id}/recipes/*`, (route) =>
		route.fulfill({
			status: 422,
			contentType: 'application/problem+json',
			json: {
				status: 422,
				title: 'Unprocessable Entity',
				errors: [{ location: '', code: 'too_many', message: 'too many' }]
			}
		})
	);
	await dialog.getByRole('button', { name: 'Add (2)' }).click();
	await expect(dialog.getByRole('button', { name: 'Add (2)' })).toBeDisabled();
	// The button that held the focus can no longer.
	await expect(dialog.getByRole('textbox', { name: 'Search' })).toBeFocused();
	await dialog.getByRole('checkbox', { name: a.title }).click();
	await expect(dialog.getByRole('button', { name: 'Add (1)' })).toBeEnabled();

	members = 500;
	await dialog.getByRole('button', { name: 'Add (1)' }).click();
	await expect(dialog.getByRole('button', { name: 'Add (1)' })).toBeDisabled();
	await dialog.getByRole('button', { name: 'Cancel' }).click();
	await expect(addRecipes(page)).toBeDisabled();
});

test('recipes are added to a long collection without losing the place', async ({ page }) => {
	const token = uniqueToken();
	const made = await recipes(page, token, 27);
	const extra = await createRecipe(page, { ...loadFixture(1), title: `Extra ${token}` });
	const collection = await createCollection(page, {
		title: `Long ${token}`,
		recipeIds: made.map((r) => r.id)
	});
	await open(page, collection.slug, collection.title);
	await page.getByRole('button', { name: 'Load more', exact: true }).click();
	await expect(cards(page)).toHaveCount(27);
	await addRecipes(page).click();
	const dialog = page.getByRole('dialog');
	await dialog.getByRole('textbox', { name: 'Search' }).fill(token);
	await dialog.getByRole('checkbox', { name: extra.title }).click();
	await dialog.getByRole('button', { name: 'Add (1)' }).click();
	await expect(dialog).toBeHidden();
	await expect(cards(page)).toHaveCount(28);
	await expect(cards(page).last()).toHaveText(extra.title);
});

test('a full collection takes no more recipes', async ({ page }, testInfo) => {
	const collection = await createCollection(page, { title: `Full ${uniqueToken()}` });
	// The loader runs in the browser; 500 real recipes would only cost time.
	await page.route(`**/api/v1/collections/by-slug/${collection.slug}`, async (route) => {
		const response = await route.fetch();
		const body = (await response.json()) as Collection;
		const full = Array.from({ length: 500 }, (_, i) => ({
			id: `r${i}`,
			slug: `r${i}`,
			title: 'R'
		}));
		await route.fulfill({ response, json: { ...body, recipes: full, recipeCount: 500 } });
	});
	await open(page, collection.slug, collection.title);
	const text = 'A collection holds at most 500 recipes.';
	await expect(addRecipes(page)).toBeDisabled();
	await expect(header(page).getByText(text)).toBeVisible();
	if (!isPhone(testInfo)) return;
	await page.getByRole('button', { name: 'New', exact: true }).click();
	const entry = page.getByRole('dialog').getByRole('button', { name: /^Add to this collection/ });
	await expect(entry).toBeDisabled();
	await expect(entry).toContainText(text);
});

test(
	'the phone\'s "+" adds to the open collection first',
	{ tag: '@mobile-only' },
	async ({ page }) => {
		const token = uniqueToken();
		const [a] = await recipes(page, token, 1);
		const collection = await createCollection(page, { title: `Plus ${token}` });
		await open(page, collection.slug, collection.title);
		const sheet = page.getByRole('dialog');
		const plus = page.getByRole('button', { name: 'New', exact: true });
		await plus.click();
		await expect(sheet.getByRole('button').filter({ hasText: /\w/ })).toHaveText([
			/Add to this collection/,
			/New collection/,
			/Import/,
			/Scan recipe/
		]);
		await sheet.getByRole('button', { name: /^Add to this collection/ }).click();
		await sheet.getByRole('textbox', { name: 'Search' }).fill(token);
		await sheet.getByRole('checkbox', { name: a.title }).click();
		await sheet.getByRole('button', { name: 'Add (1)' }).click();
		await expect(cards(page)).toHaveText([a.title]);
		await expect(addRecipes(page)).toBeFocused();

		await plus.click();
		await sheet.getByRole('button', { name: /^New collection/ }).click();
		await expect(page).toHaveURL('/collections/new');
	}
);

test(
	'the phone\'s "+" makes a new collection at once for who may not edit the open one',
	{ tag: '@mobile-only' },
	async ({ page, owner }) => {
		const token = uniqueToken();
		const mila = `mila${token}`.slice(0, 20);
		await createUser(owner, { username: mila });
		const collection = await createCollection(page, {
			title: `Plus ${token}`,
			editPolicy: 'locked'
		});
		await signInAs(page, mila);
		await open(page, collection.slug, collection.title);
		await page.getByRole('button', { name: 'New collection', exact: true }).click();
		await expect(page).toHaveURL('/collections/new');
	}
);

test('a collection offers a new collection, and Recipes leads home to the recipes', async ({
	page,
	isMobile
}) => {
	const token = uniqueToken();
	const made = await recipes(page, token, 6);
	const collection = await createCollection(page, {
		title: `Bar ${token}`,
		recipeIds: made.map((r) => r.id)
	});
	const chosen = page.getByRole('radio', { name: 'Recipes', checked: true });
	await open(page, collection.slug, collection.title);
	if (!isMobile) {
		const bar = page.getByRole('banner');
		await expect(bar.getByRole('button', { name: 'Import' })).toBeVisible();
		await expect(bar.getByRole('link', { name: 'New recipe' })).toHaveCount(0);
		await expect(bar.getByRole('link', { name: 'New collection' })).toHaveAttribute(
			'href',
			'/collections/new'
		);
		await bar.getByRole('link', { name: 'Rezepte' }).click();
		await expect(page).toHaveURL('/');
		await expect(chosen).toBeVisible();
		await expect(bar.getByRole('link', { name: 'New recipe' })).toBeVisible();
		await page.goBack();
		await expect(page.getByRole('heading', { level: 1, name: collection.title })).toBeVisible();
	}
	// Also from further down, where the overview's own tap only scrolls up.
	await expect(cards(page)).toHaveCount(6);
	await page.evaluate(() => scrollTo(0, 300));
	await page
		.getByRole('navigation', { name: 'Main' })
		.getByRole('link', { name: 'Recipes' })
		.click();
	await expect(page).toHaveURL('/');
	await expect(chosen).toBeVisible();
});

test('leaving while recipes are added stops the rest', async ({ page }) => {
	const token = uniqueToken();
	const picks = await recipes(page, token, 3);
	const collection = await createCollection(page, { title: `Left ${token}` });
	await listOnly(page, token);
	await page.goto('/?scope=collections');
	await page.getByRole('link', { name: collection.title }).click();
	await expect(page.getByRole('heading', { level: 1, name: collection.title })).toBeVisible();
	let release!: () => void;
	const held = new Promise<void>((resolve) => (release = resolve));
	let sent = 0;
	const answered = page.waitForEvent('requestfinished', (r) => r.method() === 'PUT');
	await page.route(`**/api/v1/collections/${collection.id}/recipes/*`, async (route) => {
		sent++;
		await held;
		// As if somebody had deleted the collection: the page would leave for the overview.
		await route.fulfill({ status: 404, json: {} });
	});
	await addRecipes(page).click();
	const dialog = page.getByRole('dialog');
	await dialog.getByRole('textbox', { name: 'Search' }).fill(token);
	for (const { title } of picks) await dialog.getByRole('checkbox', { name: title }).click();
	await dialog.getByRole('button', { name: 'Add (3)' }).click();
	// What is ticked is on its way: nothing more goes along.
	await expect(dialog.getByRole('checkbox', { name: picks[0].title })).toBeDisabled();
	await expect(dialog.getByRole('textbox', { name: 'Search' })).toBeDisabled();
	await page.goBack();
	await expect(page).toHaveURL('/?scope=collections');
	release();
	await answered;
	await frames(page, 4);
	await expect(page).toHaveURL('/?scope=collections');
	expect(sent).toBe(1);
});

test('a collection is deleted from its page and Back passes it by', async ({ page }) => {
	const token = uniqueToken();
	const [a] = await recipes(page, token, 1);
	const collection = await createCollection(page, { title: `Gone ${token}`, recipeIds: [a.id] });
	const stays = await createCollection(page, { title: `Stays ${token}` });
	await page.goto('/lists');
	await open(page, collection.slug, collection.title);
	await header(page).getByRole('button', { name: 'More actions' }).click();
	await page.getByRole('menuitem', { name: 'Delete' }).click();
	const dialog = page.getByRole('dialog');
	await expect(dialog.getByText(`Delete “${collection.title}”?`)).toBeVisible();
	const left = page.waitForURL('/?scope=collections');
	await dialog.getByRole('button', { name: 'Delete collection' }).click();
	await left;
	await expect(page.getByText('Collection deleted', { exact: true })).toBeVisible();
	await expectCollectionsScope(page, stays);
	expect((await page.request.get(`/api/v1/collections/${collection.id}`)).status()).toBe(404);
	expect((await page.request.get(`/api/v1/recipes/${a.id}`)).status()).toBe(200);

	await page.goBack();
	await expect(page).toHaveURL('/lists');
});

test('a delete that fails keeps its question open for another try', async ({ page }) => {
	const collection = await createCollection(page, { title: `Kept ${uniqueToken()}` });
	await open(page, collection.slug, collection.title);
	await header(page).getByRole('button', { name: 'More actions' }).click();
	await page.getByRole('menuitem', { name: 'Delete' }).click();
	const dialog = page.getByRole('dialog');
	await expect(dialog.getByText('This cannot be undone.')).toBeVisible();
	const own = `**/api/v1/collections/${collection.id}`;
	await page.route(own, (route) => route.abort());
	const confirm = dialog.getByRole('button', { name: 'Delete collection' });
	await confirm.click();
	const failed = dialog.getByRole('alert');
	await expect(failed).toContainText('The collection could not be deleted.');
	await expect(failed).toContainText('Check your connection, then try again.');
	await page.unroute(own);
	await confirm.click();
	await expect(page).toHaveURL('/?scope=collections');
	await expect(dialog).toHaveCount(0);
	await expect(page.getByText('Collection deleted', { exact: true })).toBeVisible();
});

test('who may edit but not delete gets Edit without the menu', async ({ page, owner }) => {
	const token = uniqueToken();
	const jonas = `jonas${token}`.slice(0, 20);
	await createUser(owner, { username: jonas });
	const collection = await createCollection(page, { title: `Open ${token}`, editPolicy: 'open' });
	await signInAs(page, jonas);
	await open(page, collection.slug, collection.title);
	await expect(header(page).getByRole('link', { name: 'Edit' })).toBeVisible();
	await expect(header(page).getByRole('button', { name: 'More actions' })).toHaveCount(0);
});
