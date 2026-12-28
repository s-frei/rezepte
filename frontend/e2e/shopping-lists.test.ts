import type { Browser, Page, Route } from '@playwright/test';
import {
	type Caller,
	createRecipe,
	createUser,
	expect,
	expectOnStoppedClock,
	frames,
	haloRoom,
	isPhone,
	loadFixture,
	type Refusal,
	SIGNED_OUT,
	signIn,
	signInAs,
	stopClock,
	test,
	uniqueToken,
	visit
} from './helpers';
import { stubAi } from './scan-helpers';
import type { Recipe } from '../src/lib/api/recipes';

// A list is its creator's alone, so each test signs in as a person of its
// own: the desktop and mobile projects run at the same time on one instance.
// German data on purpose - the department sorting reads German and English
// names, and "Zwiebel" and "Kapern" are what it has to place.

// The list import follows the instance's AI model, which ai-settings.test.ts
// sets while this file runs: pinned to none, a test that wants one stubs it.
test.beforeEach(async ({ page }) => {
	await stubAi(page, { text: null, image: null });
});

/** The department block headed `label` on the list page. */
const department = (page: Page, label: string) =>
	page
		.locator('section')
		.filter({ has: page.getByRole('heading', { name: new RegExp(`^${label}`) }) });

/** The place's switch, whose Lists segment carries the invitation dot. */
const phone = (page: Page) => (page.viewportSize()?.width ?? 1280) < 768;

/** Where the sides are picked: the switch under the title on a phone, the top bar's segments from `md`. */
const switchOf = (page: Page) =>
	phone(page)
		? page.getByRole('radiogroup', { name: 'Lists or plans' })
		: page.getByRole('banner').getByRole('navigation');

/** "New list" or the import: the top bar's on a desktop, the "+" sheet's on a phone. */
async function startFromLists(page: Page, way: 'new' | 'import') {
	if (phone(page)) {
		await page.getByRole('button', { name: 'New list', exact: true }).click();
		const sheet = page.getByRole('dialog', { name: 'New list' });
		await sheet
			.getByRole('button', { name: way === 'new' ? /Start one yourself/ : /Import/ })
			.click();
		return;
	}
	await page
		.getByRole('banner')
		.getByRole('button', { name: way === 'new' ? 'New list' : 'Import list', exact: true })
		.click();
}

/** A list of the signed-in person's with `items`, made through the API; gives its id. */
async function listOf(page: Page, name: string, ...items: string[]): Promise<string> {
	const made = await page.request.post('/api/v1/shopping-lists', { data: { name } });
	expect(made.ok(), await made.text()).toBe(true);
	const { id } = (await made.json()) as { id: string };
	for (const text of items) {
		const added = await page.request.post(`/api/v1/shopping-lists/${id}/items`, { data: { text } });
		expect(added.ok(), await added.text()).toBe(true);
	}
	return id;
}

/** Puts a recipe on a list through the API, all its ingredients or the ones picked; gives the list's items. */
async function putRecipe(
	page: Page,
	listId: string,
	recipe: Recipe,
	servings: number,
	picks = recipe.ingredientGroups.flatMap((g, group) =>
		g.ingredients.map((_, index) => ({ group, index }))
	)
): Promise<{ name: string }[]> {
	const added = await page.request.post(`/api/v1/shopping-lists/${listId}/recipes`, {
		data: { recipeId: recipe.id, servings, ingredients: picks }
	});
	expect(added.ok(), await added.text()).toBe(true);
	return ((await added.json()) as { items: { name: string }[] }).items;
}

/** Types into the name field alone: the server still reads "2 l Milch" as amount, unit and name. */
async function addFree(page: Page, text: string) {
	await page.getByLabel('What do you need?', { exact: true }).fill(text);
	await page.getByRole('button', { name: 'Add', exact: true }).click();
	await expect(page.getByLabel('What do you need?', { exact: true })).toHaveValue('');
}

test('a person without lists sees the steps, and the button starts one', async ({
	page,
	owner
}) => {
	const person = `empty${uniqueToken()}`.slice(0, 20);
	await createUser(owner, { username: person });
	await signInAs(page, person);
	await visit(page, '/lists', page.getByRole('main'));

	await expect(
		page.getByRole('heading', { level: 2, name: 'No shopping list yet', exact: true })
	).toBeVisible();
	const steps = page.getByRole('list').filter({ hasText: 'Add recipes' });
	await expect(steps.getByRole('listitem')).toHaveText([
		/Start a list/,
		/Add recipes/,
		/Add and share/
	]);
	// The note's own button from md; on a phone the bar's "+" right under it.
	const startEmpty = () =>
		phone(page)
			? startFromLists(page, 'new')
			: page.getByRole('main').getByRole('button', { name: 'New list', exact: true }).click();
	if (phone(page))
		await expect(
			page.getByRole('main').getByRole('button', { name: 'New list', exact: true })
		).toBeHidden();
	await startEmpty();

	// The draft: the name has the caret, "Create" waits for one, and the rest is not there yet.
	await expect(page).toHaveURL(/\/lists\/new$/);
	const name = page.getByLabel('Name', { exact: true });
	await expect(name).toBeFocused();
	await expect(page.getByRole('button', { name: 'Create list', exact: true })).toBeDisabled();
	await expect(page.locator('[inert] input[placeholder="What do you need?"]')).toHaveCount(1);

	// Cancel leaves nothing behind, a typed name included.
	await name.fill('Wochenmarkt');
	await page.getByRole('link', { name: 'Cancel', exact: true }).filter({ visible: true }).click();
	await expect(page).toHaveURL(/\/lists$/);
	await expect(
		page.getByRole('heading', { level: 2, name: 'No shopping list yet', exact: true })
	).toBeVisible();

	// Enter creates it, its page replaces the draft, and the caret waits for the first item.
	await startEmpty();
	await page.getByLabel('Name', { exact: true }).fill('Wochenmarkt');
	await page.getByLabel('Name', { exact: true }).press('Enter');
	await expect(
		page.getByRole('heading', { level: 1, name: 'Wochenmarkt', exact: true })
	).toBeVisible();
	await expect(page.getByLabel('What do you need?', { exact: true })).toBeFocused();
	await expect(
		page.getByRole('button', { name: 'Share', exact: true }).filter({ visible: true }).first()
	).toBeVisible();
	await page.goBack();
	await expect(page).toHaveURL(/\/lists$/);
	await expect(page.getByRole('link', { name: /^Wochenmarkt/ })).toBeVisible();
});

test(
	'a rename shows Saved on its button before the dialog closes',
	{ tag: '@desktop-only' },
	async ({ page, owner }) => {
		const token = uniqueToken();
		const person = `ren${token}`.slice(0, 20);
		await createUser(owner, { username: person });
		await signInAs(page, person);
		const now = Date.now();
		await page.clock.install({ time: now });
		await page.goto(`/lists/${await listOf(page, `Markt ${token}`)}`);
		await expect(page.getByRole('heading', { level: 1, name: `Markt ${token}` })).toBeVisible();

		// A paused clock holds the 420ms green pause, so Saved is seen, not raced.
		await page.clock.pauseAt(now + 30 * 60_000);
		await page.getByRole('main').getByRole('button', { name: 'More actions', exact: true }).click();
		await page.getByRole('menuitem', { name: 'Rename' }).click();
		const dialog = page.getByRole('dialog', { name: 'Rename' });
		await dialog.getByLabel('Name').fill(`Samstag ${token}`);
		await dialog.getByRole('button', { name: 'Save', exact: true }).click();
		// Green with its check while the dialog is still open; no toast says it again.
		const saved = dialog.getByRole('button', { name: 'Saved', exact: true });
		await expect(saved).toBeVisible();
		await expect(saved).toHaveClass(/\bbg-success-foreground\b/);
		await expect(dialog.getByRole('status').filter({ hasText: 'Saved' })).toBeAttached();
		await page.clock.runFor(1000);
		await expect(dialog).toBeHidden();
		await expect(page.getByRole('heading', { level: 1, name: `Samstag ${token}` })).toBeVisible();
		await expect(page.locator('[data-sonner-toaster]').getByText(/saved/i)).toHaveCount(0);
	}
);

test(
	"a recipe's servings change, then the dialog closes on the new count",
	{ tag: '@desktop-only' },
	async ({ page, owner }) => {
		const token = uniqueToken();
		const person = `srv${token}`.slice(0, 20);
		await createUser(owner, { username: person });
		await signInAs(page, person);
		const title = `Klopse ${token}`;
		const recipe = await createRecipe(page, { ...loadFixture(0, 'de'), title });
		const made = await page.request.post('/api/v1/shopping-lists', { data: { name: 'Markt' } });
		expect(made.ok(), await made.text()).toBe(true);
		const listId = ((await made.json()) as { id: string }).id;
		const added = await page.request.post(`/api/v1/shopping-lists/${listId}/recipes`, {
			data: { recipeId: recipe.id, servings: 2, ingredients: [{ group: 0, index: 0 }] }
		});
		expect(added.ok(), await added.text()).toBe(true);
		await page.goto(`/lists/${listId}`);

		// The recipe's menu heads its group; from `lg` the side column has one too.
		await page.getByRole('radio', { name: 'Recipe' }).click();
		await page
			.getByRole('button', { name: `Actions for ${title}` })
			.first()
			.click();
		await page.getByRole('menuitem', { name: 'Change servings' }).click();
		const dialog = page.getByRole('dialog', { name: 'Change servings' });
		await dialog.getByRole('button', { name: 'More servings' }).click();
		await dialog.getByRole('button', { name: 'Save', exact: true }).click();
		await expect(dialog).toBeHidden();
		await expect(
			page.getByRole('main').getByText('3 servings', { exact: true }).first()
		).toBeVisible();
	}
);

test('a shopping list fills from a recipe at the servings picked', async ({ page }) => {
	const token = uniqueToken();
	await page.clock.install();
	const recipe = await createRecipe(page, { ...loadFixture(0, 'de'), title: `Klopse ${token}` });
	await listOf(page, `Woche ${token}`);

	// From the recipe: six servings, without the salt kept at home.
	await page.goto(`/recipes/${recipe.slug}`);
	await page.getByRole('button', { name: 'Add to shopping list', exact: true }).click();
	const dialog = page.getByRole('dialog');
	await expect(dialog.getByText('Ingredients · 14 of 14')).toBeVisible();
	const salt = dialog.getByRole('checkbox', { name: 'Salz', exact: true });
	await salt.first().click();
	await salt.last().click();
	const more = dialog.getByRole('button', { name: 'More servings' });
	await more.click();
	await more.click();
	await stopClock(page);
	await dialog.getByRole('button', { name: 'Add', exact: true }).click();
	const open = page.getByRole('button', { name: 'Open list', exact: true });
	await expectOnStoppedClock(page, open);
	await open.click();
	await page.clock.resume();
	await expect(page.getByRole('heading', { level: 1, name: `Woche ${token}` })).toBeVisible();

	// Scaled to six: 500 g mince for four becomes 750 g.
	await expect(page.getByRole('button', { name: 'Rinderhackfleisch', exact: true })).toBeVisible();
	await expect(page.getByText('750 g', { exact: true })).toBeVisible();
	await expect(page.getByRole('button', { name: 'Salz', exact: true })).toHaveCount(0);
});

test('a recipe added again is said to be on the list already', async ({ page }) => {
	const token = uniqueToken();
	const recipe = await createRecipe(page, { ...loadFixture(0, 'de'), title: `Klopse ${token}` });
	await putRecipe(page, await listOf(page, `Woche ${token}`), recipe, 4);
	await page.goto(`/recipes/${recipe.slug}`);
	await page.getByRole('button', { name: 'Add to shopping list', exact: true }).click();
	await expect(
		page.getByRole('dialog').getByText('Already on this list: what you pick below is added to it.')
	).toBeVisible();
});

test("items typed in join the recipe's", async ({ page }) => {
	await page.clock.install();
	const recipe = await createRecipe(page, {
		...loadFixture(0, 'de'),
		title: `Klopse ${uniqueToken()}`
	});
	const id = await listOf(page, 'Woche');
	await putRecipe(page, id, recipe, 6);
	await page.goto(`/lists/${id}`);
	await addFree(page, '2 l Milch');
	await expect(page.getByRole('button', { name: 'Milch', exact: true })).toBeVisible();
	// "Eier" joins the recipe's "Ei": one row with two amounts.
	await addFree(page, '2 Eier');
	await expect(page.getByRole('button', { name: 'Check off Ei', exact: true })).toHaveCount(1);
	// Amount and unit in their own fields; the toast names where it was sorted.
	await page.getByLabel('Amount', { exact: true }).fill('1,5');
	await page.getByLabel('Unit', { exact: true }).fill('Becher');
	await page.getByLabel('What do you need?', { exact: true }).fill('Joghurt');
	await stopClock(page);
	await page.getByLabel('What do you need?', { exact: true }).press('Enter');
	await expectOnStoppedClock(
		page,
		page.getByText('Joghurt sorted under Dairy & chilled', { exact: true })
	);
	await expect(department(page, 'Dairy & chilled').getByText('1 ½ Becher')).toBeVisible();
});

test('the recipe view heads each recipe and sets typed items apart', async ({ page }) => {
	const title = `Klopse ${uniqueToken()}`;
	const recipe = await createRecipe(page, { ...loadFixture(0, 'de'), title });
	const id = await listOf(page, 'Woche', '2 l Milch');
	await putRecipe(page, id, recipe, 6);
	await page.goto(`/lists/${id}`);
	await page.getByRole('radio', { name: 'Recipe' }).click();
	await expect(page.getByRole('heading', { level: 2, name: title })).toBeVisible();
	await expect(page.getByText('6 servings', { exact: true }).first()).toBeVisible();
	await expect(
		page.getByRole('heading', { level: 2, name: 'Without a recipe', exact: true })
	).toBeVisible();
	await page.getByRole('radio', { name: 'Department' }).click();
	await expect(
		page.getByRole('heading', { level: 2, name: 'Without a recipe', exact: true })
	).toHaveCount(0);
});

test('a ticked item moves to Done, and "Remove done" takes it off', async ({ page }) => {
	await page.clock.install();
	await page.goto(`/lists/${await listOf(page, 'Woche', 'Zwiebel', 'Milch')}`);
	await page.getByRole('button', { name: 'Check off Zwiebel', exact: true }).click();
	await expect(page.getByRole('heading', { name: 'Done · 1', exact: true })).toBeVisible();
	const remove = page.getByRole('button', { name: 'Remove done', exact: true });
	await expect(remove).toBeVisible();
	await stopClock(page);
	await remove.click();
	await expectOnStoppedClock(
		page,
		page.getByText('1 done item removed from the list', { exact: true })
	);
	await expect(page.getByRole('heading', { name: /^Done/ })).toHaveCount(0);
	await expect(page.getByRole('button', { name: 'Check off Zwiebel', exact: true })).toHaveCount(0);
	await expect(page.getByRole('button', { name: 'Check off Milch', exact: true })).toBeVisible();
});

test('a shelf holds on every list', async ({ page }) => {
	const token = uniqueToken();
	// The shelf is the name's, for the whole instance.
	const capers = `Kapern ${token}`;
	const first = await listOf(page, `Woche ${token}`, capers);
	const second = await listOf(page, `Markt ${token}`);
	await page.goto(`/lists/${first}`);
	// Moved to the chilled shelf, capers stay there on every list.
	await page.getByRole('button', { name: capers, exact: true }).click();
	const sheet = page.getByRole('dialog', { name: capers });
	const moved = page.waitForResponse('**/api/v1/shopping-departments');
	await sheet.getByRole('radio', { name: 'Dairy & chilled' }).click();
	// The phone sheet's handle is labeled "Done" too; the footer button is the one with the word.
	await sheet
		.getByRole('button', { name: 'Done', exact: true })
		.filter({ hasText: 'Done' })
		.click();
	const chilled = department(page, 'Dairy & chilled').getByRole('button', {
		name: capers,
		exact: true
	});
	await expect(chilled).toBeVisible();

	// It moves at once: leaving before the answer would abort the save.
	expect((await moved).ok()).toBe(true);
	await page.goto(`/lists/${second}`);
	await addFree(page, capers);
	await expect(chilled).toBeVisible();
});

test('a deleted list leaves the overview, the other stays', async ({ page }) => {
	const token = uniqueToken();
	await listOf(page, `Woche ${token}`);
	await visit(page, `/lists/${await listOf(page, `Markt ${token}`)}`, page.getByRole('main'));
	await expect(page.getByRole('heading', { level: 1, name: `Markt ${token}` })).toBeVisible();
	// A press on the place's link preloaded the overview first (a tap preload,
	// kept until a navigation uses it): the delete's own way there must not
	// show that read. (The phone's list page hides the bar.)
	if (!phone(page)) {
		const overview = page.waitForResponse(
			(r) => r.url().endsWith('/api/v1/shopping-lists') && r.request().method() === 'GET'
		);
		await page
			.getByRole('link', { name: /^Lists/ })
			.filter({ visible: true })
			.dispatchEvent('mousedown');
		await overview;
	}
	// Opened from the keyboard, the row the arrows are on is highlighted, not
	// only outlined by the browser's focus ring (MenuItem).
	await page.getByRole('button', { name: 'More actions', exact: true }).focus();
	await page.keyboard.press('Enter');
	await page.keyboard.press('ArrowDown');
	const highlighted = page.getByRole('menuitem').and(page.locator('[data-highlighted]'));
	await expect(highlighted).toHaveCount(1);
	await expect
		.poll(() => highlighted.evaluate((el) => getComputedStyle(el).backgroundColor))
		.not.toBe('rgba(0, 0, 0, 0)');
	await page.getByRole('menuitem', { name: 'Delete list' }).click();
	await page.getByRole('dialog').getByRole('button', { name: 'Delete', exact: true }).click();
	await expect(page).toHaveURL('/lists');
	await expect(page.getByRole('heading', { level: 3, name: `Woche ${token}` })).toBeVisible();
	await expect(page.getByRole('heading', { level: 3, name: `Markt ${token}` })).toHaveCount(0);
});

test('the card and the list count the same rows', async ({ page }) => {
	const token = uniqueToken();
	// "Ei" and "2 Eier" are one row.
	await listOf(page, `Woche ${token}`, 'Kapern', 'Ei', '2 Eier');
	await visit(page, '/lists', page.getByRole('main'));
	const card = page.getByRole('link', { name: new RegExp(`Woche ${token}`) });
	await expect(card.getByText('2 open · 0 done', { exact: true })).toBeVisible();
	await card.click();
	// Wait for the list first, or the card still on screen answers for it.
	// The page says its counts three ways (the phone's Shop button, that
	// button's description, the desktop list card), all from the same rows.
	await expect(page.getByRole('heading', { level: 1, name: `Woche ${token}` })).toBeVisible();
	await expect(page.locator('#list-shop-counts')).toHaveText('2 open · 0 done');
});

/** Invites `name` from the open share dialog of the list page. */
async function shareWith(page: Page, name: string) {
	await page.getByRole('button', { name: 'Share', exact: true }).first().click();
	const dialog = page.getByRole('dialog');
	await dialog.getByRole('combobox', { name: 'Invite people' }).click();
	await dialog.getByRole('option', { name }).click();
	await dialog.getByRole('button', { name: 'Invite 1 person' }).click();
	await expect(dialog.getByText('Waiting for an answer')).toBeVisible();
	return dialog;
}

/** A list of the signed-in person with an invitation waiting, made through the API. */
async function invitedTo(page: Page, name: string, userId: string): Promise<string> {
	const made = await page.request.post('/api/v1/shopping-lists', { data: { name } });
	expect(made.ok(), await made.text()).toBe(true);
	const { id } = (await made.json()) as { id: string };
	const sent = await page.request.post(`/api/v1/shopping-lists/${id}/invitations`, {
		data: { userId }
	});
	expect(sent.ok(), await sent.text()).toBe(true);
	return id;
}

/** An owner with the list `Grill <token>` open, and three people to invite: two share a first name. */
async function grillList(page: Page, owner: Caller, invitedAlready = false) {
	const token = uniqueToken();
	const [host, a, b, c] = ['own', 'ina', 'inb', 'inc'].map((n) => `${n}${token}`.slice(0, 20));
	await createUser(owner, { username: host });
	// Two people with one first name tell apart by their username.
	const mila = await createUser(owner, { username: a, displayName: `Mila ${token}` });
	await createUser(owner, { username: b, displayName: `Mila ${token}` });
	const jonas = await createUser(owner, {
		username: c,
		role: 'user',
		displayName: `Jonas ${token}`
	});
	await signInAs(page, host);
	const id = await listOf(page, `Grill ${token}`);
	for (const { id: userId } of invitedAlready ? [mila, jonas] : []) {
		const sent = await page.request.post(`/api/v1/shopping-lists/${id}/invitations`, {
			data: { userId }
		});
		expect(sent.ok(), await sent.text()).toBe(true);
	}
	await page.goto(`/lists/${id}`);
	const invites: string[] = [];
	page.on('request', (r) => {
		if (r.method() === 'POST' && r.url().includes('/invitations')) invites.push(r.url());
	});
	const dialog = page.getByRole('dialog');
	return {
		token,
		a,
		b,
		c,
		invites,
		dialog,
		share: () => page.getByRole('button', { name: 'Share', exact: true }).first().click(),
		search: dialog.getByRole('combobox', { name: 'Invite people' }),
		picked: dialog.getByRole('button', { name: /off the selection$/ })
	};
}

test('people are suggested without typing, and typing filters them', async ({ page, owner }) => {
	const { token, a, c, dialog, share, search } = await grillList(page, owner);
	await share();
	await search.click();
	await expect(dialog.getByRole('option', { name: `@${c}` })).toBeVisible();
	// By username, then by name.
	await search.fill(a);
	await expect(dialog.getByRole('option')).toHaveCount(1);
	await expect(dialog.getByRole('option', { name: `@${a}` })).toBeVisible();
	await search.fill(`jonas ${token}`);
	await expect(dialog.getByRole('option', { name: `@${c}` })).toBeVisible();
	await expect(dialog.getByRole('option')).toHaveCount(1);
});

test('Backspace in the empty field takes the last pick off again', async ({ page, owner }) => {
	const { token, a, c, dialog, share, search, picked } = await grillList(page, owner);
	await share();
	for (const username of [a, c]) {
		await search.fill(username);
		await dialog.getByRole('option', { name: `@${username}` }).click();
	}
	await expect(picked).toHaveCount(2);
	await search.press('Backspace');
	await expect(picked).toHaveCount(1);
	await expect(picked).toHaveAccessibleName(new RegExp(`Mila ${token}`));
});

test('people are picked first and invited together', async ({ page, owner }) => {
	const { token, a, c, invites, dialog, share, search, picked } = await grillList(page, owner);
	await share();
	for (const username of [a, c]) {
		await search.fill(username);
		await dialog.getByRole('option', { name: `@${username}` }).click();
	}
	await expect(picked).toHaveCount(2);

	// Picking sent nothing yet: the two sent now are the only ones.
	await expect(dialog.getByText('Waiting for an answer')).toHaveCount(0);
	expect(invites).toEqual([]);
	await dialog.getByRole('button', { name: 'Invite 2 people' }).click();
	await expect(dialog.getByRole('status')).toHaveText(
		`Invited: Mila ${token} and Jonas ${token}. Notifications are on their way.`
	);
	await expect(dialog.getByText('Waiting for an answer')).toHaveCount(2);
	await expect(dialog.getByRole('button', { name: /^Invite \d/ })).toHaveCount(0);
	expect(invites).toHaveLength(2);
});

test('the invited are not suggested again, and closing drops a pick', async ({ page, owner }) => {
	const { a, b, c, invites, dialog, share, search, picked } = await grillList(page, owner, true);
	await share();
	await expect(dialog.getByText('Waiting for an answer')).toHaveCount(2);
	// Other tests' accounts share the instance, so this looks at these three only.
	await search.click();
	const other = dialog.getByRole('option', { name: `@${b}` });
	await expect(other).toBeVisible();
	await expect(dialog.getByRole('option', { name: `@${a}` })).toHaveCount(0);
	await expect(dialog.getByRole('option', { name: `@${c}` })).toHaveCount(0);
	await other.click();
	await expect(picked).toHaveCount(1);
	// The first Escape closes the suggestions, the second the dialog.
	await page.keyboard.press('Escape');
	await page.keyboard.press('Escape');
	await expect(dialog).toHaveCount(0);
	await share();
	await expect(dialog.getByText('Waiting for an answer')).toHaveCount(2);
	await expect(dialog.getByRole('button', { name: /^Remove / })).toHaveCount(2);
	await expect(picked).toHaveCount(0);
	expect(invites).toEqual([]);
});

test('withdrawing an invitation asks first; Cancel keeps it', async ({ page, owner }) => {
	const { token, dialog, share } = await grillList(page, owner, true);
	await share();
	await dialog.getByRole('button', { name: `Remove Mila ${token}` }).click();
	const withdraw = page.getByRole('dialog', { name: `Withdraw the invitation to Mila ${token}?` });
	await withdraw.getByRole('button', { name: 'Cancel' }).click();
	await expect(withdraw).toHaveCount(0);
	await expect(dialog.getByText('Waiting for an answer')).toHaveCount(2);
});

test(
	'a failed invitation keeps its pick to try again',
	{ tag: '@desktop-only' },
	async ({ page, owner }) => {
		const token = uniqueToken();
		const host = `own${token}`.slice(0, 20);
		const [a, b] = ['a', 'b'].map((s) => `fl${s}${token}`.slice(0, 20));
		await createUser(owner, { username: host });
		await createUser(owner, { username: a, displayName: `Ada ${token}` });
		const bea = await createUser(owner, { username: b, displayName: `Bea ${token}` });
		await signInAs(page, host);
		await page.goto(`/lists/${await listOf(page, `Fest ${token}`)}`);

		// Bea's invitation fails once; Ada's goes through.
		let failOnce = true;
		await page.route('**/api/v1/shopping-lists/*/invitations', async (route) => {
			const body = route.request().postDataJSON() as { userId: string };
			if (failOnce && body.userId === bea.id) {
				failOnce = false;
				await route.fulfill({ status: 500, body: '{}' });
			} else await route.continue();
		});

		await page.getByRole('button', { name: 'Share', exact: true }).first().click();
		const dialog = page.getByRole('dialog');
		const search = dialog.getByRole('combobox', { name: 'Invite people' });
		await search.click();
		await search.fill(a);
		await dialog.getByRole('option', { name: `@${a}` }).click();
		await search.fill(b);
		await dialog.getByRole('option', { name: `@${b}` }).click();
		await dialog.getByRole('button', { name: 'Invite 2 people' }).click();

		await expect(dialog.getByRole('status')).toHaveText(
			`Could not invite Bea ${token}. They are still picked - try again.`
		);
		await expect(dialog.getByText('Waiting for an answer')).toHaveCount(1);
		await expect(dialog.getByText('Not invited')).toHaveCount(1);
		await expect(
			dialog.getByRole('button', { name: `Take Bea ${token} off the selection` })
		).toBeVisible();

		await dialog.getByRole('button', { name: 'Invite 1 person' }).click();
		await expect(dialog.getByRole('status')).toHaveText(
			`Invited: Bea ${token}. A notification is on its way.`
		);
		await expect(dialog.getByText('Waiting for an answer')).toHaveCount(2);
		await expect(dialog.getByRole('button', { name: /off the selection$/ })).toHaveCount(0);
	}
);

/**
 * `host`'s list "Grill <token>" with `items` and `mila` on it, all through the
 * API: `page` signed in as the owner, `them` as Mila, neither on a page yet.
 */
async function sharedList(page: Page, owner: Caller, browser: Browser, ...items: string[]) {
	const token = uniqueToken();
	const host = `own${token}`.slice(0, 20);
	const mila = `mil${token}`.slice(0, 20);
	await createUser(owner, { username: host });
	const { id: milaId } = await createUser(owner, {
		username: mila,
		role: 'user',
		displayName: 'Mila Majoran'
	});
	await signInAs(page, host);
	const name = `Grill ${token}`;
	const id = await listOf(page, name, ...items);
	const sent = await page.request.post(`/api/v1/shopping-lists/${id}/invitations`, {
		data: { userId: milaId }
	});
	expect(sent.ok(), await sent.text()).toBe(true);
	const them = await (await browser.newContext({ storageState: SIGNED_OUT })).newPage();
	await signIn(them, mila);
	const joined = await them.request.post(`/api/v1/shopping-lists/${id}/membership`);
	expect(joined.ok(), await joined.text()).toBe(true);
	return { host, mila, milaId, name, id, them };
}

test(
	'an invitation from the share dialog is accepted on the lists',
	{ tag: '@desktop-only' },
	async ({ page, owner }) => {
		const token = uniqueToken();
		const host = `own${token}`.slice(0, 20);
		const mila = `mil${token}`.slice(0, 20);
		await createUser(owner, { username: host });
		await createUser(owner, { username: mila });
		await signInAs(page, host);
		await page.goto(`/lists/${await listOf(page, `Grill ${token}`)}`);
		await shareWith(page, mila);

		await signInAs(page, mila);
		await visit(page, '/lists', page.getByRole('main'));
		await expect(page.getByText(`${host} invites you to “Grill ${token}”`)).toBeVisible();
		// The dot on the Lists segment says it to a screen reader.
		await expect(switchOf(page).getByText('1 invitation', { exact: true })).toBeAttached();
		await page
			.getByRole('button', { name: `Accept: ${host} invites you to “Grill ${token}”`, exact: true })
			.click();
		await expect(page.getByRole('heading', { level: 1, name: `Grill ${token}` })).toBeVisible();
	}
);

test(
	'a member sees who is on the list and whose ticks these are',
	{ tag: '@desktop-only' },
	async ({ page, browser, owner }) => {
		const { host, id, them } = await sharedList(page, owner, browser, 'Kohle');
		await them.goto(`/lists/${id}`);
		// Who is on the list, on any screen: the faces open it.
		await them.getByRole('button', { name: '2 people on this list' }).click();
		const people = them.getByRole('dialog', { name: 'Shared with' });
		await expect(people.getByText('You · can add and tick')).toBeVisible();
		await expect(people.getByText(host, { exact: true })).toBeVisible();
		// In shopping mode: hers, beside the owner's face.
		await them.goto(`/lists/${id}/shop`);
		await expect(them.getByRole('img', { name: 'Checking off as Mila Majoran' })).toBeVisible();
		await expect(them.getByText(`Shared with ${host}`, { exact: true })).toBeAttached();
		await them.context().close();
	}
);

test(
	'the owner sees a member’s tick, and who changed the list',
	{ tag: '@desktop-only' },
	async ({ page, browser, owner }) => {
		const { id, them } = await sharedList(page, owner, browser, 'Kohle', 'Brot');
		await them.goto(`/lists/${id}`);
		const ticked = them.waitForResponse('**/items/check');
		await them.getByRole('button', { name: 'Check off Kohle' }).click();
		await expect(them.getByRole('heading', { name: 'Done · 1' })).toBeVisible();
		// The tick shows at once: closing before the answer would abort the save.
		expect((await ticked).ok()).toBe(true);
		await them.context().close();
		await visit(page, `/lists/${id}`, page.getByRole('main'));
		await expect(page.getByRole('heading', { name: 'Done · 1', exact: true })).toBeVisible();
		await visit(page, '/lists', page.getByRole('main'));
		await expect(
			page.locator(`a[href="/lists/${id}"]`).getByText(/Changed by Mila Majoran/)
		).toBeVisible();
	}
);

test(
	'the owner takes a member off a list, after a question',
	{ tag: '@desktop-only' },
	async ({ page, browser, owner }) => {
		const { id, them } = await sharedList(page, owner, browser);
		await page.goto(`/lists/${id}`);
		await page.getByRole('button', { name: 'Share', exact: true }).first().click();
		await page.getByRole('dialog').getByRole('button', { name: 'Remove Mila Majoran' }).click();
		// Taking access away asks first.
		const ask = page.getByRole('dialog', { name: 'Remove Mila Majoran?' });
		await expect(ask).toContainText('loses access');
		await ask.getByRole('button', { name: 'Remove', exact: true }).click();
		await expect(page.getByRole('dialog').getByText('Mila Majoran')).toHaveCount(0);
		expect((await them.request.get(`/api/v1/shopping-lists/${id}`)).status()).toBe(404);
		await them.context().close();
	}
);

// The change on the list's stream refetches it, and its 404 says the list is gone.
test(
	'a member the owner removes is sent away from the open list',
	{ tag: '@desktop-only' },
	async ({ page, browser, owner }) => {
		const { id, name, milaId, them } = await sharedList(page, owner, browser);
		await them.clock.install();
		await them.goto(`/lists/${id}`);
		await expect(them.getByRole('heading', { level: 1, name })).toBeVisible();
		await stopClock(them);
		// The stream ends, and the browser asks again after some seconds of its own,
		// which the page's clock does not hold: its 404 says the reader is out.
		const refused = them.waitForResponse(
			(r) => r.url().endsWith(`/shopping-lists/${id}/events`) && r.status() === 404
		);
		const removed = await page.request.delete(`/api/v1/shopping-lists/${id}/members/${milaId}`);
		expect(removed.ok(), await removed.text()).toBe(true);
		await refused;
		await expectOnStoppedClock(them, them.getByText('This list is no longer there for you'));
		await expect(them).toHaveURL('/lists');
		await them.context().close();
	}
);

/** Mila signed in on `page`, with an invitation of `host`'s waiting to each of `names`; gives the lists' ids. */
async function invited(page: Page, owner: Caller, browser: Browser, ...names: string[]) {
	const token = uniqueToken();
	const host = `own${token}`.slice(0, 20);
	const mila = `mil${token}`.slice(0, 20);
	await createUser(owner, { username: host });
	const { id: milaId } = await createUser(owner, { username: mila });
	await page.context().clearCookies();
	const ownerPage = await (await browser.newContext({ storageState: SIGNED_OUT })).newPage();
	await signIn(ownerPage, host);
	const ids: string[] = [];
	for (const name of names) ids.push(await invitedTo(ownerPage, `${name} ${token}`, milaId));
	await signInAs(page, mila);
	return { token, ids, ownerPage };
}

/** The card of the invitation to `name`: the innermost element that holds its text and both buttons. */
const invitation = (page: Page, name: string) =>
	page
		.locator('div', { hasText: `invites you to “${name}”` })
		.filter({
			has: page.getByRole('button', { name: new RegExp(`^Accept: .+ invites you to “${name}”$`) })
		})
		.last();

test(
	'an invitation withdrawn meanwhile says so and drops its card',
	{ tag: '@desktop-only' },
	async ({ page, browser, owner }) => {
		await page.clock.install();
		const { token, ids, ownerPage } = await invited(page, owner, browser, 'Weg', 'Ja');
		await visit(page, '/lists', page.getByRole('main'));
		await expect(switchOf(page).getByText('2 invitations')).toBeAttached();
		// Withdrawn while the page is open: answering it drops the card.
		const withdrawn = await ownerPage.request.delete(`/api/v1/shopping-lists/${ids[0]}`);
		expect(withdrawn.ok()).toBe(true);
		await ownerPage.context().close();
		await stopClock(page);
		await invitation(page, `Weg ${token}`).getByRole('button', { name: 'Accept' }).click();
		await expectOnStoppedClock(
			page,
			page.getByText('This list is no longer there for you', { exact: true })
		);
		await page.clock.resume();
		await expect(page.getByText(`invites you to “Weg ${token}”`)).toHaveCount(0);
		await expect(switchOf(page).getByText('1 invitation', { exact: true })).toBeAttached();
	}
);

test('an invitation is declined', { tag: '@desktop-only' }, async ({ page, browser, owner }) => {
	const { token, ownerPage } = await invited(page, owner, browser, 'Nein');
	await ownerPage.context().close();
	await page.goto('/lists');
	const declined = page.waitForResponse(
		(r) => r.url().includes('/shopping-lists/') && r.request().method() === 'DELETE'
	);
	await invitation(page, `Nein ${token}`).getByRole('button', { name: 'Decline' }).click();
	expect((await declined).ok()).toBe(true);
	await expect(page.getByText(`invites you to “Nein ${token}”`)).toHaveCount(0);
	await expect(page.getByRole('heading', { level: 3, name: `Nein ${token}` })).toHaveCount(0);
});

test(
	'a member may leave a list but not share or delete it',
	{ tag: '@desktop-only' },
	async ({ page, browser, owner }) => {
		const { id, name, them } = await sharedList(page, owner, browser);
		await them.goto(`/lists/${id}`);
		await expect(them.getByRole('heading', { level: 1, name })).toBeVisible();
		await expect(them.getByRole('button', { name: 'Share', exact: true })).toHaveCount(0);
		await them.getByRole('button', { name: 'More actions' }).click();
		await expect(them.getByRole('menuitem', { name: 'Leave list' })).toBeVisible();
		await expect(them.getByRole('menuitem', { name: 'Delete list' })).toHaveCount(0);
		await them.getByRole('menuitem', { name: 'Leave list' }).click();
		await them.getByRole('dialog').getByRole('button', { name: 'Leave list' }).click();
		await expect(them).toHaveURL('/lists');
		await expect(them.getByRole('heading', { level: 3, name })).toHaveCount(0);
		await them.context().close();
	}
);

test(
	'a tick and a rename by one member appear for the other without reload',
	{ tag: '@desktop-only' },
	async ({ page, browser, owner }) => {
		const { id, name, them } = await sharedList(page, owner, browser, 'Kohle');
		await page.goto(`/lists/${id}`);
		await them.goto(`/lists/${id}`);
		await expect(page.getByRole('heading', { level: 1, name })).toBeVisible();

		// Mila ticks; the owner, who did not reload, sees it under Done (the linger in place is list-state's unit).
		await them.getByRole('button', { name: 'Check off Kohle' }).click();
		await expect(page.getByRole('heading', { name: 'Done · 1', exact: true })).toBeVisible();
		// A shared list's done row shows who ticked it.
		await expect(
			page.getByRole('img', { name: 'Ticked by Mila Majoran', exact: true })
		).toBeVisible();

		// The owner renames; Mila's heading follows.
		await page.getByRole('button', { name: 'More actions', exact: true }).click();
		await page.getByRole('menuitem', { name: 'Rename' }).click();
		await page.getByRole('dialog').getByLabel('Name').fill(`Neu ${name}`);
		await page.getByRole('dialog').getByRole('button', { name: 'Save' }).click();
		await expect(them.getByRole('heading', { level: 1, name: `Neu ${name}` })).toBeVisible();
		await them.context().close();
	}
);

test(
	'an item typed in by one member shows the other whose it is, ticked too',
	{ tag: '@desktop-only' },
	async ({ page, browser, owner }) => {
		const { id, host, name, them } = await sharedList(page, owner, browser);
		await visit(page, `/lists/${id}`, page.getByRole('main'));
		await expect(page.getByRole('heading', { level: 1, name })).toBeVisible();
		await them.goto(`/lists/${id}`);
		await addFree(them, 'Salz');
		// Mila's mark, then her first name.
		const salz = page.getByRole('main').locator('li').filter({ hasText: 'Salz' });
		const faces = salz.locator('.rounded-full[aria-hidden="true"]');
		await expect(salz.getByText('by Mila', { exact: true })).toBeVisible();
		await expect(faces).toHaveCount(1);
		// The owner ticks it: the row keeps one face, the ticker's, and names the adder in words.
		await page.getByRole('button', { name: 'Check off Salz', exact: true }).click();
		await expect(salz.getByRole('img', { name: `Ticked by ${host}` })).toBeVisible();
		await expect(salz.getByText('by Mila', { exact: true })).toBeVisible();
		await expect(faces).toHaveCount(1);
		await them.context().close();
	}
);

test('shopping mode ticks and collapses done items', async ({ page, owner }, testInfo) => {
	const token = uniqueToken();
	const person = `mode${token}`.slice(0, 20);
	await createUser(owner, { username: person });
	await signInAs(page, person);
	await page.goto(`/lists/${await listOf(page, `Laden ${token}`, 'Kohle', 'Senf')}`);

	const shop = page.getByRole('link', { name: 'Shop', exact: true }).filter({ visible: true });
	// On a phone the button carries the counts, read as its description.
	if (isPhone(testInfo)) await expect(shop).toHaveAccessibleDescription('2 open · 0 done');
	await shop.click();
	await expect(page).toHaveURL(/\/lists\/[^/]+\/shop$/);
	await expect(page.getByRole('main', { name: 'Shopping mode' })).toBeVisible();
	// The head names the account the ticks go to; a list of one shares with no one.
	await expect(page.getByRole('img', { name: `Checking off as ${person}` })).toBeVisible();
	await expect(page.getByText(/^Shared with/)).toHaveCount(0);
	// Nothing to type in the store: the list is kept before.
	await expect(page.getByRole('textbox')).toHaveCount(0);

	// A tap anywhere on the row ticks, not only on the circle; the row leaves the open groups.
	await page
		.getByRole('listitem')
		.filter({ has: page.getByText('Kohle', { exact: true }) })
		.click();
	const done = page.getByRole('button', { name: '1 done', exact: true });
	await expect(done).toHaveAttribute('aria-expanded', 'false');
	await expect(page.getByText('Kohle', { exact: true })).toHaveCount(0);
	await done.click();
	await expect(done).toHaveAttribute('aria-expanded', 'true');
	await expect(page.getByRole('button', { name: 'Check off Kohle', exact: true })).toHaveAttribute(
		'aria-pressed',
		'true'
	);

	await page.getByRole('link', { name: 'Leave shopping mode', exact: true }).click();
	await expect(page.getByRole('heading', { level: 1, name: `Laden ${token}` })).toBeVisible();
	await expect(page.getByRole('heading', { name: 'Done · 1', exact: true })).toBeVisible();
});

/** The list from the spec's shopping-list format, as an AI chat answers it. */
const PASTED_LIST = [
	'Liste: Wocheneinkauf',
	'2 l Milch, 1,5 %',
	'500 g Mehl',
	'6 Eier',
	'1 Bund Petersilie, glatt',
	'1 Glas Kapern',
	'Zahnpasta'
].join('\n');

const openRows = (page: Page) => page.getByRole('button', { name: /^Check off / });

/** Opens the import on the lists of a person of the test's own, who has none yet. */
async function openListImport(page: Page) {
	await page.goto('/lists');
	await startFromLists(page, 'import');
	const dialog = page.getByRole('dialog', { name: 'Import list' });
	return { dialog, field: dialog.getByRole('textbox', { name: 'Shopping list as text' }) };
}

test('a paste too long for a list is refused on the field', async ({ page }) => {
	// Without a list yet the import is there too, beside the steps' "New list".
	const { dialog, field } = await openListImport(page);
	// A touch screen's keyboard would cover the sheet: the dialog takes the focus, a tap the field.
	if (!isPhone(test.info())) await expect(field).toBeFocused();
	else {
		await expect(dialog).toBeFocused();
		await expect(field).not.toBeFocused();
	}
	const create = dialog.getByRole('button', { name: 'Import', exact: true });
	await expect(create).toBeDisabled();

	// 201 items are refused whole on the field, and no list is made.
	await field.fill(Array.from({ length: 201 }, (_, i) => `Artikel ${i + 1}`).join('\n'));
	await create.click();
	const bubble = dialog.locator('#list-import-field-error');
	await expect(bubble).toContainText('No more than 200 items');
	await expect(bubble).toContainText('Split the list and paste the rest afterwards');
	// Past the length limit the field says so at once, and the import sends nothing.
	await field.fill('x'.repeat(20001));
	await expect(bubble).toContainText('1 character too long');
	await expect(bubble).toContainText('Split the list and paste the rest afterwards.');
	await create.click();
	await expect(bubble).toContainText('1 character too long');
	const lists = await page.request.get('/api/v1/shopping-lists');
	expect(((await lists.json()) as { items: unknown[] }).items).toEqual([]);
});

test('a pasted list becomes a new list, named by its name line', async ({ page }) => {
	const { dialog, field } = await openListImport(page);
	await field.fill(PASTED_LIST);
	// A name typed behind the toggle and folded away again does not count.
	const naming = dialog.getByRole('button', { name: 'Choose a name' });
	await naming.click();
	await dialog.getByLabel('List name').fill('Vergessen');
	await naming.click();
	await dialog.getByRole('button', { name: 'Import', exact: true }).click();
	// The list page is the preview.
	await expect(
		page.getByRole('heading', { level: 1, name: 'Wocheneinkauf', exact: true })
	).toBeVisible();
	await expect(page).toHaveURL(/\/lists\/[^/]+$/);
	await expect(openRows(page)).toHaveCount(6);
	await expect(
		page
			.getByRole('listitem')
			.filter({ has: page.getByRole('button', { name: 'Milch', exact: true }) })
			.getByText('1,5 %', { exact: true })
	).toBeVisible();
});

test('a name typed for a pasted list beats its name line', async ({ page }) => {
	const { dialog, field } = await openListImport(page);
	await field.fill(PASTED_LIST);
	await dialog.getByRole('button', { name: 'Choose a name' }).click();
	await dialog.getByLabel('List name').fill('Samstag');
	await dialog.getByRole('button', { name: 'Import', exact: true }).click();
	await expect(page.getByRole('heading', { level: 1, name: 'Samstag', exact: true })).toBeVisible();
});

// The import is a sheet on a phone only.
test(
	'the + on the lists starts a list; a sheet that scrolls shows its thumb',
	{ tag: '@mobile-only' },
	async ({ page }) => {
		await page.goto('/lists');
		// The "+" on the lists makes a list, by the recipe's two ways; the
		// header has no import of its own.
		const plus = page.getByRole('button', { name: 'New list', exact: true });
		await expect(plus).toBeVisible();
		await frames(page);
		await expect(page.getByRole('button', { name: 'Import list', exact: true })).toHaveCount(0);
		await plus.click();
		const sheet = page.getByRole('dialog', { name: 'New list' });
		await expect(sheet.getByRole('button', { name: /Start one yourself/ })).toBeVisible();
		await expect(sheet.getByRole('button', { name: /Write it yourself/ })).toHaveCount(0);
		// Tall enough for all of it: no thumb.
		await sheet.getByRole('button', { name: /Import/ }).click();
		const dialog = page.getByRole('dialog', { name: 'Import list' });
		await expect(dialog.getByRole('button', { name: 'Import', exact: true })).toBeInViewport();
		await expect(dialog.locator('[data-sheet-thumb]')).toHaveCount(0);
		// Short, as above a keyboard: the body scrolls, its thumb shows without
		// a swipe, and Import stays in view at the sheet's foot.
		await page.setViewportSize({ width: 412, height: 420 });
		await expect(dialog.locator('[data-sheet-thumb]')).toBeVisible();
		await expect(dialog.getByRole('button', { name: 'Import', exact: true })).toBeInViewport();
	}
);

// The + is the phone's.
test(
	'"Start one yourself" hands the keyboard from the + sheet to the draft',
	{ tag: '@mobile-only' },
	async ({ page }) => {
		await page.goto('/lists');
		await page.getByRole('button', { name: 'New list', exact: true }).click();
		const start = page
			.getByRole('dialog', { name: 'New list' })
			.getByRole('button', { name: /Start one yourself/ });
		// The sheet opens focused itself, no field and no keyboard yet;
		// recording starts once it has.
		await expect(page.getByRole('dialog', { name: 'New list' })).toBeFocused();
		// iOS keeps the keyboard only while focus goes from field to field: after
		// the tapped row, the stand-in and then the draft's name take it, never
		// the sheet or "+" in between.
		await page.evaluate(() => {
			const seen: string[] = [];
			Object.assign(window, { seen });
			document.addEventListener(
				'focusin',
				(e) => {
					const el = e.target as HTMLElement;
					seen.push(
						el.id ||
							el.getAttribute('aria-label') ||
							el.textContent?.trim().split(' ')[0] ||
							el.tagName
					);
				},
				true
			);
		});
		await start.click();
		await expect(page.getByLabel('Name', { exact: true })).toBeFocused();
		// The tapped row, the stand-in (no name), the draft's name field.
		await expect
			.poll(() => page.evaluate(() => (window as unknown as { seen: string[] }).seen))
			.toEqual(['Start', 'INPUT', 'list-new-name']);
	}
);

test('text adds to a list, and Undo takes exactly that back', async ({ page, owner }) => {
	const token = uniqueToken();
	await page.clock.install();
	const person = `add${token}`.slice(0, 20);
	await createUser(owner, { username: person });
	await signInAs(page, person);
	await page.goto(`/lists/${await listOf(page, `Vorrat ${token}`, 'Zucker')}`);
	await expect(openRows(page)).toHaveCount(1);

	await page.getByRole('button', { name: 'Add several', exact: true }).click();
	const dialog = page.getByRole('dialog', { name: `Add to “Vorrat ${token}”` });
	// Adding has no name field: the list keeps its name.
	await expect(dialog.getByRole('button', { name: 'Choose a name' })).toHaveCount(0);
	await dialog
		.getByRole('textbox', { name: 'Shopping list as text' })
		.fill('Liste: Pfannkuchen\n250 g Mehl\n4 Eier');
	await dialog.getByRole('button', { name: 'Add', exact: true }).click();
	// The preview shows both before anything is added.
	const preview = page.getByRole('dialog', { name: 'Review suggestions' });
	const add = preview.getByRole('button', { name: 'Add 2 items' });
	await expect(add).toBeVisible();
	await stopClock(page);
	await add.click();
	await expectOnStoppedClock(page, page.getByText('2 items added', { exact: true }));
	await expect(preview).toHaveCount(0);
	await expect(page.getByRole('heading', { level: 1, name: `Vorrat ${token}` })).toBeVisible();
	await expect(openRows(page)).toHaveCount(3);

	await page.getByRole('button', { name: 'Undo', exact: true }).click();
	await page.clock.resume();
	await expect(openRows(page)).toHaveCount(1);
	await expect(page.getByRole('button', { name: 'Zucker', exact: true })).toBeVisible();
});

/**
 * A member of their own with the list `name`, holding "2 Stück Zwiebeln", made
 * through the API; opens the list, so a stub goes in before this call.
 */
async function onionList(page: Page, owner: Caller, prefix: string) {
	const token = uniqueToken();
	const person = `${prefix}${token}`.slice(0, 20);
	await createUser(owner, { username: person });
	await signInAs(page, person);
	const name = `Woche ${token}`;
	const made = await page.request.post('/api/v1/shopping-lists', { data: { name } });
	expect(made.ok(), await made.text()).toBe(true);
	const { id } = (await made.json()) as { id: string };
	const added = await page.request.post(`/api/v1/shopping-lists/${id}/items`, {
		data: { text: '2 Stück Zwiebeln' }
	});
	expect(added.ok(), await added.text()).toBe(true);
	await visit(page, `/lists/${id}`, page.getByRole('main'));
	await expect(openRows(page)).toHaveCount(1);
	return { name, id };
}

/** The owner's model: the AI's switch and the sparkle show. */
const qwen3 = { text: { name: 'qwen3', local: true }, image: null };

/** The preview's AI answer: the model is stubbed, a plain paste goes to the service. */
async function aiPreview(page: Page, answer: (route: Route) => Promise<void>) {
	await page.route('**/api/v1/shopping-lists/*/preview', (route) =>
		route.request().postDataJSON().ai ? answer(route) : route.fallback()
	);
}

/** The head's "Add several", with or without the AI's sparkle. */
const fromText = async (page: Page) => {
	await page.getByRole('button', { name: /^Add several/ }).click();
};

const AI_ITEMS = [
	{
		name: 'Zwiebeln',
		nameKey: 'zwiebel',
		quantity: 2,
		unit: 'Stück',
		note: null,
		department: 'produce'
	},
	{ name: 'Mehl', nameKey: 'mehl', quantity: 1, unit: 'kg', note: null, department: 'pantry' },
	{
		name: 'Leib Brot',
		nameKey: 'leib brot',
		quantity: 2,
		unit: null,
		note: null,
		department: 'pantry'
	}
];

test.describe('the list preview', () => {
	test('previews AI items, untick one, edit one, add', async ({ page, owner }) => {
		await page.clock.install();
		await stubAi(page, qwen3);
		await aiPreview(page, (route) => route.fulfill({ json: { items: AI_ITEMS } }));
		const list = await onionList(page, owner, 'pva');
		// The sparkle carries what was typed and reads it with the AI.
		await page.getByLabel('What do you need?', { exact: true }).fill('zwiebeln, mehl, brot');
		await page.getByRole('button', { name: 'Add with AI, from this text', exact: true }).click();
		const dialog = page.getByRole('dialog', { name: `Add to “${list.name}”` });
		await expect(dialog.getByRole('switch', { name: 'AI writes the items' })).toBeChecked();
		await expect(dialog.getByRole('textbox', { name: 'Shopping list as text' })).toHaveValue(
			'zwiebeln, mehl, brot'
		);
		await dialog.getByRole('button', { name: 'Get suggestions' }).click();

		const preview = page.getByRole('dialog', { name: 'Review suggestions' });
		// The lead names no number: the count row says it.
		await expect(preview.getByText('Pick what should go on the list.')).toBeVisible();
		const count = preview.getByText('3 of 3 selected');
		await expect(count).toBeVisible();
		// The onions add up with the row on the list; the rest are new. The
		// row's caption keeps the sum short, the edit's hint says it all.
		await expect(preview.getByText('+ 2 Stück · 4 Stück in all')).toBeVisible();
		// The dialog is too narrow for the tally on every size: the count row never wraps.
		await frames(page);
		await expect(preview.locator('[data-tally]')).toHaveCount(0);
		const height = (await count.boundingBox())!.height;

		await preview.getByRole('checkbox', { name: 'Take Mehl' }).uncheck();
		await expect(preview.getByText('2 of 3 selected')).toBeVisible();
		await expect
			.poll(async () => (await preview.getByText('2 of 3 selected').boundingBox())?.height)
			.toBe(height);
		// The pencil opens the row in place; Escape closes only the edit.
		await preview.getByRole('button', { name: 'Adjust Leib Brot' }).click();
		const item = preview.getByRole('textbox', { name: 'Item' });
		await expect(item).toBeFocused();
		await item.fill('Brot');
		await page.keyboard.press('Escape');
		await expect(item).toHaveCount(0);
		await expect(preview).toBeVisible();
		await expect(preview.getByRole('checkbox', { name: 'Take Leib Brot' })).toBeVisible();
		// Done (Enter) takes the edit, read again as the list will read it.
		await preview.getByRole('button', { name: 'Adjust Leib Brot' }).click();
		await preview.getByRole('textbox', { name: 'Item' }).fill('Brot');
		await preview.getByRole('combobox', { name: 'Unit' }).fill('Stück');
		await page.keyboard.press('Enter');
		await expect(preview.getByRole('checkbox', { name: 'Take Brot' })).toBeVisible();
		await expect(preview.getByText('· adjusted')).toBeVisible();

		await stopClock(page);
		await preview.getByRole('button', { name: 'Add 2 items' }).click();
		await expectOnStoppedClock(page, page.getByText('2 items added', { exact: true }));
		await page.clock.resume();
		await expect(preview).toHaveCount(0);
		await expect(page.getByRole('button', { name: 'Brot', exact: true })).toBeVisible();
		await expect(page.getByRole('button', { name: 'Mehl', exact: true })).toHaveCount(0);
		await expect(page.getByText('4 Stück', { exact: true }).first()).toBeVisible();
	});

	test(
		'marks an AI item whose number the text lacks until it is adjusted',
		{ tag: '@desktop-only' },
		async ({ page, owner }) => {
			await stubAi(page, qwen3);
			const items = AI_ITEMS.map((it) => (it.name === 'Mehl' ? { ...it, check: true } : it));
			await aiPreview(page, (route) => route.fulfill({ json: { items } }));
			await onionList(page, owner, 'pvc');
			await page.getByLabel('What do you need?', { exact: true }).fill('zwiebeln, mehl, brot');
			await page.getByRole('button', { name: 'Add with AI, from this text', exact: true }).click();
			await page.getByRole('button', { name: 'Get suggestions', exact: true }).click();

			const preview = page.getByRole('dialog', { name: 'Review suggestions' });
			const mark = preview.locator('[data-check]');
			await expect(mark).toHaveCount(1);
			await expect(mark).toHaveText('Please check');
			// Adjusting Mehl's row is the member's look: its mark goes.
			await preview.getByRole('button', { name: 'Adjust Mehl' }).click();
			await preview.getByRole('textbox', { name: 'Amount' }).fill('2');
			await page.keyboard.press('Enter');
			await expect(preview.getByText('· adjusted')).toBeVisible();
			await expect(mark).toHaveCount(0);
		}
	);

	test('back from the review, the same text goes back to it without asking again', async ({
		page,
		owner
	}) => {
		await stubAi(page, qwen3);
		let asked = 0;
		await aiPreview(page, (route) => {
			asked++;
			return route.fulfill({ json: { items: AI_ITEMS } });
		});
		const list = await onionList(page, owner, 'pvb');
		await fromText(page);
		const dialog = page.getByRole('dialog', { name: `Add to “${list.name}”` });
		const field = dialog.getByRole('textbox', { name: 'Shopping list as text' });
		await field.fill('zwiebeln, mehl, brot');
		// The foot's line on where the text goes; the switch's own mark stays.
		const privacy = dialog.locator('p', { hasText: 'Your text stays in your network.' });
		await expect(privacy).toBeVisible();
		await dialog.getByRole('button', { name: 'Get suggestions' }).click();
		const preview = page.getByRole('dialog', { name: 'Review suggestions' });
		await preview.getByRole('checkbox', { name: 'Take Mehl' }).uncheck();
		await preview.getByRole('button', { name: 'Back to your input' }).click();
		// Back on the text, the keyboard stays down on a touch screen.
		await expect(isPhone(test.info()) ? dialog : field).toBeFocused();
		await expect(dialog.getByRole('button', { name: 'Get suggestions' })).toHaveCount(0);
		// Nothing goes anywhere: no AI mark, no line on where the text goes.
		await expect(privacy).toHaveCount(0);
		await dialog.getByRole('button', { name: 'Review suggestions' }).click();
		await expect(preview.getByText('2 of 3 selected')).toBeVisible();
		expect(asked).toBe(1);
		// A changed text asks the AI again.
		await preview.getByRole('button', { name: 'Back to your input' }).click();
		await field.fill('zwiebeln, mehl');
		await expect(dialog.getByRole('button', { name: 'Review suggestions' })).toHaveCount(0);
		await dialog.getByRole('button', { name: 'Get suggestions' }).click();
		await expect(preview.getByText('3 of 3 selected')).toBeVisible();
		expect(asked).toBe(2);
	});

	test(
		'the AI switch turned on after Back asks the AI',
		{ tag: '@desktop-only' },
		async ({ page, owner }) => {
			await stubAi(page, qwen3);
			let asked = 0;
			await aiPreview(page, (route) => {
				asked++;
				return route.fulfill({ json: { items: AI_ITEMS } });
			});
			const list = await onionList(page, owner, 'pvs');
			await fromText(page);
			const dialog = page.getByRole('dialog', { name: `Add to “${list.name}”` });
			const ai = dialog.getByRole('switch', { name: 'AI writes the items' });
			await ai.click();
			await expect(ai).not.toBeChecked();
			await dialog
				.getByRole('textbox', { name: 'Shopping list as text' })
				.fill('2 Zwiebeln\n1 kg Mehl');
			await dialog.getByRole('button', { name: 'Add', exact: true }).click();
			const preview = page.getByRole('dialog', { name: 'Review suggestions' });
			await expect(preview.getByText('2 of 2 selected')).toBeVisible();
			await preview.getByRole('button', { name: 'Back to your input' }).click();
			await expect(dialog.getByRole('button', { name: 'Review suggestions' })).toBeVisible();
			// The switch changes what is sent: the AI reads the text anew.
			await ai.click();
			await expect(dialog.getByRole('button', { name: 'Review suggestions' })).toHaveCount(0);
			await dialog.getByRole('button', { name: 'Get suggestions' }).click();
			await expect(preview.getByText('3 of 3 selected')).toBeVisible();
			expect(asked).toBe(1);
		}
	);

	test(
		"the AI's clock counts on this device and holds what the read took",
		{ tag: '@desktop-only' },
		async ({ page, owner }) => {
			await stubAi(page, qwen3);
			const held: Route[] = [];
			await aiPreview(page, async (route) => void held.push(route));
			const now = Date.now();
			await page.clock.install({ time: now });
			const list = await onionList(page, owner, 'pvc');
			await fromText(page);
			const dialog = page.getByRole('dialog', { name: `Add to “${list.name}”` });
			await dialog.getByRole('textbox', { name: 'Shopping list as text' }).fill('zwiebeln, mehl');
			// Paused, the clock moves only when the test says so.
			await page.clock.pauseAt(now + 30 * 60_000);
			await dialog.getByRole('button', { name: 'Get suggestions' }).click();
			await expect.poll(() => held.length).toBe(1);
			const clock = page.locator('[data-ai-clock] > [aria-hidden="true"]');
			await expect(clock).toHaveText('0:00');
			await page.clock.runFor(12_000);
			await expect(clock).toHaveText('0:12');
			await held[0].fulfill({ json: { items: AI_ITEMS } });
			const preview = page.getByRole('dialog', { name: 'Review suggestions' });
			// The review names the model and what it took, frozen.
			await expect(preview).toContainText('qwen3');
			const took = preview.locator('[data-ai-clock="done"] > [aria-hidden="true"]');
			await expect(took).toHaveText('in 0:12');
			await page.clock.runFor(60_000);
			await expect(took).toHaveText('in 0:12');
		}
	);

	test(
		"the head's Add several opens with the AI choice last sent",
		{ tag: '@desktop-only' },
		async ({ page, owner }) => {
			await stubAi(page, qwen3);
			await aiPreview(page, (route) => route.fulfill({ json: { items: AI_ITEMS } }));
			const list = await onionList(page, owner, 'pvh');
			const head = page.getByRole('button', { name: 'Add several, with AI', exact: true });
			// The visible label never names the AI.
			await expect(page.getByRole('main')).not.toContainText(/Add several.*AI/);
			await head.click();
			const dialog = page.getByRole('dialog', { name: `Add to “${list.name}”` });
			const ai = dialog.getByRole('switch', { name: 'AI writes the items' });
			// On until a choice was sent; the submit says which way the text goes.
			await expect(ai).toBeChecked();
			await expect(dialog.getByRole('button', { name: 'Get suggestions' })).toBeVisible();
			await ai.click();
			await expect(dialog.getByRole('button', { name: 'Add', exact: true })).toBeVisible();
			await dialog.getByRole('textbox', { name: 'Shopping list as text' }).fill('1 kg Mehl');
			await dialog.getByRole('button', { name: 'Add', exact: true }).click();
			const preview = page.getByRole('dialog', { name: 'Review suggestions' });
			await preview.getByRole('button', { name: 'Add 1 item' }).click();
			await expect(preview).toHaveCount(0);
			// Sent without the AI: the next opening starts without it.
			await head.click();
			await expect(ai).not.toBeChecked();
		}
	);

	test(
		'without a model the head shows the plain button',
		{ tag: '@desktop-only' },
		async ({ page, owner }) => {
			await onionList(page, owner, 'pvn');
			await expect(page.getByRole('button', { name: 'Add several', exact: true })).toBeVisible();
			await expect(
				page.getByRole('button', { name: 'Add several, with AI', exact: true })
			).toHaveCount(0);
			// The menu no longer repeats it.
			await page.getByRole('button', { name: 'More actions', exact: true }).click();
			await expect(page.getByRole('menuitem', { name: 'Add from text' })).toHaveCount(0);
		}
	);

	test('the add dialog keeps its place from the text to the review', async ({
		page,
		isMobile,
		owner
	}) => {
		await stubAi(page, qwen3);
		await aiPreview(page, (route) => route.fulfill({ json: { items: AI_ITEMS } }));
		const list = await onionList(page, owner, 'pvc');
		await page.getByLabel('What do you need?', { exact: true }).fill('zwiebeln, mehl, brot');
		await page.getByRole('button', { name: 'Add with AI, from this text', exact: true }).click();
		// Centered on the computer, as every dialog, so it grows from the middle;
		// a phone's sheet keeps its foot on the screen's.
		const off = async (name: string) => {
			const box = (await page.getByRole('dialog', { name }).boundingBox())!;
			const height = page.viewportSize()!.height;
			return Math.abs(isMobile ? height - box.y - box.height : box.y + box.height / 2 - height / 2);
		};
		await expect.poll(() => off(`Add to “${list.name}”`)).toBeLessThan(3);
		await page.getByRole('button', { name: 'Get suggestions', exact: true }).click();
		await expect(page.getByText('3 of 3 selected', { exact: true })).toBeVisible();
		await expect.poll(() => off('Review suggestions')).toBeLessThan(3);
	});

	test(
		'at 360 an untick moves neither the bulk button nor the rows',
		{ tag: '@mobile-only' },
		async ({ page, owner }) => {
			await page.setViewportSize({ width: 360, height: 780 });
			await stubAi(page, qwen3);
			await aiPreview(page, (route) => route.fulfill({ json: { items: AI_ITEMS } }));
			await onionList(page, owner, 'pvs');
			await page.getByLabel('What do you need?', { exact: true }).fill('zwiebeln, mehl, brot');
			await page.getByRole('button', { name: 'Add with AI, from this text', exact: true }).click();
			await page.getByRole('button', { name: 'Get suggestions', exact: true }).click();
			const preview = page.getByRole('dialog', { name: 'Review suggestions' });
			const none = preview.getByRole('button', { name: 'Deselect all', exact: true });
			const mehl = preview.getByRole('checkbox', { name: 'Take Mehl' });
			// The link ends on the content's edge whatever its label.
			const place = async (button: typeof none) => {
				const [b, r] = [(await button.boundingBox())!, (await mehl.boundingBox())!];
				return { end: b.x + b.width, top: b.y, row: r.y };
			};
			await expect(preview.getByText('3 of 3 selected')).toBeVisible();
			await frames(page);
			const before = await place(none);
			await mehl.uncheck();
			const all = preview.getByRole('button', { name: 'Select all', exact: true });
			await expect(all).toBeVisible();
			await frames(page);
			expect(await place(all)).toEqual(before);
			// The footer says "Discard", as the refine's does.
			await expect(preview.getByRole('button', { name: 'Discard', exact: true })).toBeVisible();
		}
	);

	test('plain paste shows source lines', { tag: '@desktop-only' }, async ({ page, owner }) => {
		await onionList(page, owner, 'pvp');
		await fromText(page);
		await page
			.getByRole('textbox', { name: 'Shopping list as text' })
			.fill('1 kg Mehl\nzwei Leib Brot');
		await page.getByRole('dialog').getByRole('button', { name: 'Add', exact: true }).click();
		const preview = page.getByRole('dialog', { name: 'Review suggestions' });
		await expect(preview.getByText('Pick what should go on the list.')).toBeVisible();
		// The bulk row shows at every count, so the header keeps its shape.
		await expect(preview.getByText('2 of 2 selected')).toBeVisible();
		await expect(preview.getByRole('button', { name: 'Deselect all' })).toBeVisible();
		await preview.getByRole('button', { name: 'Adjust zwei Leib Brot' }).click();
		await expect(preview.getByText('from “zwei Leib Brot”')).toBeVisible();
		await preview.getByRole('button', { name: 'Cancel', exact: true }).first().click();
		await expect(preview.getByText('from “zwei Leib Brot”')).toHaveCount(0);
	});

	test(
		'the edit shows what adding does; without a name it stays open',
		{ tag: '@desktop-only' },
		async ({ page, owner }) => {
			await onionList(page, owner, 'pve');
			await fromText(page);
			await page.getByRole('textbox', { name: 'Shopping list as text' }).fill('1 kg Mehl\nBrot');
			await page.getByRole('dialog').getByRole('button', { name: 'Add', exact: true }).click();
			const preview = page.getByRole('dialog', { name: 'Review suggestions' });
			await preview.getByRole('button', { name: 'Adjust Brot' }).click();
			// The hint follows the fields as they are typed, read by the service.
			await preview.getByRole('textbox', { name: 'Item' }).fill('Zwiebeln');
			await preview.getByRole('textbox', { name: 'Amount' }).fill('3');
			await preview.getByRole('combobox', { name: 'Unit' }).fill('Stück');
			await expect(preview.getByText('2 Stück already on it, 5 Stück in all')).toBeVisible();
			// Without a name: the hint says so, "Done" keeps the row open with its bubble.
			const item = preview.getByRole('textbox', { name: 'Item' });
			await item.fill('');
			await expect(preview.getByText('Goes on the list only once it has a name')).toBeVisible();
			await preview.getByRole('button', { name: 'Done' }).click();
			await expect(item).toHaveAttribute('aria-invalid', 'true');
			await expect(
				preview.getByText('Give it a name, or it does not go on the list.')
			).toBeVisible();
			await expect(preview.getByRole('button', { name: 'Add 1 item' })).toBeVisible();
		}
	);

	test(
		'another pencil and the add take an open edit; one without a name holds the add',
		{ tag: '@desktop-only' },
		async ({ page, owner }) => {
			await onionList(page, owner, 'pvo');
			await fromText(page);
			await page.getByRole('textbox', { name: 'Shopping list as text' }).fill('1 kg Mehl\nBrot');
			await page.getByRole('dialog').getByRole('button', { name: 'Add', exact: true }).click();
			const preview = page.getByRole('dialog', { name: 'Review suggestions' });
			const item = preview.getByRole('textbox', { name: 'Item' });
			// The count leaves out a row without a name.
			const add = preview.getByRole('button', { name: /^Add \d+ items?$/ });
			// Typed and never confirmed, the next pencil takes it as Done would.
			await preview.getByRole('button', { name: 'Adjust Brot' }).click();
			await preview.getByRole('textbox', { name: 'Amount' }).fill('3');
			await preview.getByRole('combobox', { name: 'Unit' }).fill('Stück');
			await preview.getByRole('button', { name: 'Adjust Mehl' }).click();
			await expect(preview.getByText('3 Stück', { exact: false })).toBeVisible();
			// Without a name the add stays, the edit open with its bubble.
			await item.fill('');
			await add.click();
			await expect(item).toHaveAttribute('aria-invalid', 'true');
			await expect(preview).toBeVisible();
			await item.fill('Weizenmehl');
			await add.click();
			await expect(preview).toHaveCount(0);
			await expect(page.getByRole('button', { name: 'Weizenmehl', exact: true })).toBeVisible();
			await expect(page.getByText('3 Stück', { exact: true })).toBeVisible();
		}
	);

	test(
		'a plain paste without items says so and keeps the text',
		{ tag: '@desktop-only' },
		async ({ page, owner }) => {
			await onionList(page, owner, 'pvx');
			await fromText(page);
			const field = page.getByRole('textbox', { name: 'Shopping list as text' });
			await field.fill('Obst:');
			await page.getByRole('dialog').getByRole('button', { name: 'Add', exact: true }).click();
			await expect(page.locator('#list-import-field-error')).toContainText('No items found');
			await expect(page.getByRole('dialog', { name: 'Review suggestions' })).toHaveCount(0);
			await expect(field).toHaveValue('Obst:');
		}
	);

	test(
		'Escape in the wait goes back to the text',
		{ tag: '@desktop-only' },
		async ({ page, owner }) => {
			await stubAi(page, qwen3);
			await aiPreview(page, () => new Promise(() => {}));
			await onionList(page, owner, 'pvw');
			await fromText(page);
			const field = page.getByRole('textbox', { name: 'Shopping list as text' });
			await field.fill(RAMBLE);
			await page.getByRole('switch', { name: 'AI writes the items' }).check();
			await page.getByRole('button', { name: 'Get suggestions', exact: true }).click();
			await expect(page.getByText('Writing the suggestions…', { exact: true })).toBeVisible();
			// The quote's halo fades out before the dialog clips it.
			const quote = page.getByRole('dialog').locator('.ai-glow');
			await expect.poll(() => haloRoom(quote)).toBeGreaterThanOrEqual(34);
			await page.keyboard.press('Escape');
			await expect(field).toBeVisible();
			await expect(field).toHaveValue(RAMBLE);
			await expect(page.getByText('Writing the suggestions…', { exact: true })).toHaveCount(0);
		}
	);

	test(
		'merge caption sums onto an existing row',
		{ tag: '@desktop-only' },
		async ({ page, owner }) => {
			await onionList(page, owner, 'pvm');
			await fromText(page);
			await page
				.getByRole('textbox', { name: 'Shopping list as text' })
				.fill('3 Stück Zwiebeln\n200 g Zwiebeln\nrote Zwiebeln');
			await page.getByRole('dialog').getByRole('button', { name: 'Add', exact: true }).click();
			const preview = page.getByRole('dialog', { name: 'Review suggestions' });
			// The sum counts the ticked items of the key together, the list's rules.
			await expect(preview.getByText('5 Stück + 200 g in all')).toBeVisible();
			await expect(
				preview.getByText('already on the list (2 Stück) – stays as it is')
			).toBeVisible();
			await expect(preview.getByText('own line, not with “Zwiebeln”')).toBeVisible();
			// The list dialog has no room for the tally on any size.
			await frames(page);
			await expect(preview.locator('[data-tally]')).toHaveCount(0);
		}
	);

	test(
		'undo removes only my items while a concurrent add survives',
		{ tag: '@desktop-only' },
		async ({ page, owner }) => {
			await page.clock.install();
			const list = await onionList(page, owner, 'pvu');
			await fromText(page);
			await page.getByRole('textbox', { name: 'Shopping list as text' }).fill('2 Zwiebeln\nMehl');
			await page.getByRole('dialog').getByRole('button', { name: 'Add', exact: true }).click();
			const preview = page.getByRole('dialog', { name: 'Review suggestions' });
			await expect(preview.getByText('4 Stück in all')).toBeVisible();
			// Onions land on the list while the preview is open: the total follows.
			const added = await page.request.post(`/api/v1/shopping-lists/${list.id}/items`, {
				data: { text: '1 Stück Zwiebeln' },
				headers: { Origin: new URL(page.url()).origin }
			});
			expect(added.ok()).toBe(true);
			await expect(preview.getByText(/just added 1 Stück Zwiebeln/)).toBeVisible();
			await expect(preview.getByText('5 Stück in all')).toBeVisible();

			await stopClock(page);
			await preview.getByRole('button', { name: 'Add 2 items' }).click();
			await expectOnStoppedClock(page, page.getByText('2 items added', { exact: true }));
			await page.getByRole('button', { name: 'Undo', exact: true }).click();
			await expectOnStoppedClock(page, page.getByText('2 items taken back', { exact: true }));
			await page.clock.resume();
			await expect(page.getByRole('button', { name: 'Mehl', exact: true })).toHaveCount(0);
			await expect(page.getByText('3 Stück', { exact: true }).first()).toBeVisible();
		}
	);

	test('closing the preview confirms', { tag: '@desktop-only' }, async ({ page, owner }) => {
		await onionList(page, owner, 'pvc');
		await fromText(page);
		const field = page.getByRole('textbox', { name: 'Shopping list as text' });
		await field.fill('Mehl\nBrot\nMilch');
		await page.getByRole('dialog').getByRole('button', { name: 'Add', exact: true }).click();
		const preview = page.getByRole('dialog', { name: 'Review suggestions' });
		await expect(preview.getByText('3 of 3 selected')).toBeVisible();
		await page.keyboard.press('Escape');
		const confirm = page.getByRole('dialog', { name: 'Discard the suggestions?' });
		await confirm.getByRole('button', { name: 'Keep checking' }).click();
		await expect(confirm).toHaveCount(0);
		await expect(preview).toBeVisible();
		// The back chevron returns to the text as it was.
		await preview.getByRole('button', { name: 'Back to your input' }).click();
		await expect(field).toHaveValue('Mehl\nBrot\nMilch');
		// The text as it was read goes back to its review.
		await page.getByRole('dialog').getByRole('button', { name: 'Review suggestions' }).click();
		await expect(preview.getByText('3 of 3 selected')).toBeVisible();
		await page.keyboard.press('Escape');
		await confirm.getByRole('button', { name: 'Discard' }).click();
		await expect(preview).toHaveCount(0);
		await expect(openRows(page)).toHaveCount(1);
		// The text stays for the visit of the list page.
		await fromText(page);
		await expect(field).toHaveValue('Mehl\nBrot\nMilch');
	});

	test('nothing found says so calmly and keeps the text', async ({ page, owner }) => {
		await stubAi(page, qwen3);
		await aiPreview(page, (route) => route.fulfill({ json: { items: [] } }));
		await onionList(page, owner, 'pvn');
		await fromText(page);
		const field = page.getByRole('textbox', { name: 'Shopping list as text' });
		await field.fill('ach nee, doch nicht');
		const aiSwitch = page.getByRole('switch', { name: 'AI writes the items' });
		await aiSwitch.check();
		// The AI's own switch, as on every AI flow: its gradient once on.
		await expect(aiSwitch.locator('span').first()).toHaveCSS('background-image', /gradient/);
		await page.getByRole('button', { name: 'Get suggestions', exact: true }).click();
		const box = page.locator('[data-list-nothing]');
		await expect(box).toHaveRole('status');
		await expect(box).toContainText('The AI suggests nothing');
		// The one notice every AI state shares.
		await expect(box.locator('[data-notice]')).toBeVisible();
		await expect(page.locator('#list-import-field-error')).toHaveCount(0);
		await expect(field).toHaveValue('ach nee, doch nicht');
		// The field takes the focus by mouse; a touch screen reads the notice, its keyboard down.
		await expect(
			isPhone(test.info()) ? page.locator('#list-import-notice-title') : field
		).toBeFocused();
	});

	test('busy keeps the text', { tag: '@desktop-only' }, async ({ page, owner }) => {
		await stubAi(page, qwen3);
		await aiPreview(page, (route) =>
			route.fulfill({
				status: 429,
				json: {
					status: 429,
					detail: 'busy',
					errors: [{ code: 'rate_limited' }] satisfies Partial<Refusal>[]
				}
			})
		);
		await onionList(page, owner, 'pvb');
		await fromText(page);
		const field = page.getByRole('textbox', { name: 'Shopping list as text' });
		await field.fill(RAMBLE);
		await page.getByRole('switch', { name: 'AI writes the items' }).check();
		await page.getByRole('button', { name: 'Get suggestions', exact: true }).click();
		const busy = page.locator('[data-list-busy]');
		await expect(busy).toContainText('The AI is busy right now');
		await expect(busy).toContainText('Your text stays here');
		await expect(field).toHaveValue(RAMBLE);
	});
});

test('without a model the list import has no AI switch and offers the instruction', async ({
	page
}) => {
	const { dialog, field } = await openListImport(page);
	await field.fill(RAMBLE);
	await expect(dialog.getByRole('button', { name: 'Copy AI instruction' })).toBeVisible();
	await expect(dialog.getByRole('switch')).toHaveCount(0);
	await expect(dialog.getByRole('button', { name: 'Import', exact: true })).toBeEnabled();
});

test('with a model the import switches to the AI for a member’s own words', async ({ page }) => {
	await stubAi(page, qwen3);
	const { dialog, field } = await openListImport(page);
	const ai = dialog.getByRole('switch', { name: 'AI writes the list' });
	await expect(ai).not.toBeChecked();
	// Off, the text stays home: no local mark, no line.
	const home = dialog.locator('p', { hasText: 'Your text stays in your network.' });
	await expect(dialog.getByTitle('Your text stays in your network.')).toHaveCount(0);
	await expect(home).toHaveCount(0);

	// A laid-out list imports as it is, the instruction for another AI under it.
	const judged = page.waitForResponse('**/api/v1/shopping-lists/check');
	await field.fill(PASTED_LIST);
	expect((await judged).ok()).toBe(true);
	await expect(dialog.getByRole('button', { name: 'Import', exact: true })).toBeEnabled();
	await expect(ai).not.toBeChecked();
	await expect(dialog.getByRole('button', { name: 'Copy AI instruction' })).toBeVisible();

	// Rambling goes to the AI: the switch turns on, the button and the tip follow.
	await field.fill(RAMBLE);
	await expect(ai).toBeChecked();
	await expect(dialog.getByText('Rather talk?')).toBeVisible();
	await expect(dialog.getByRole('button', { name: 'Copy AI instruction' })).toBeHidden();
	await expect(dialog.getByRole('button', { name: 'Write list' })).toBeVisible();
	// On, the mark and the line say where the text goes, on phone and computer.
	await expect(dialog.getByTitle('Your text stays in your network.')).toBeVisible();
	await expect(home.filter({ visible: true })).toBeVisible();
});

// The model has no slot free, does not answer, or times out (the service's own
// timeout is a 504 too, with its code: not a proxy's), then writes.
for (const [what, status, code, box, says] of [
	['is busy', 429, 'rate_limited', '[data-list-busy]', 'The AI is busy right now'],
	['does not answer', 502, 'unreachable', '[data-list-failed]', 'The AI isn’t answering right now'],
	['takes too long', 504, 'ai_timeout', '[data-list-failed]', 'The AI took too long']
] as const) {
	test(`a model that ${what} leaves the text for another try`, async ({ page, owner }) => {
		const sent: string[] = [];
		const { dialog, field, write } = await aiNewList(page, owner, 'air', async (route) => {
			sent.push(route.request().postDataJSON().text);
			if (sent.length > 1) return answerWith(route, AI_ANSWER);
			return route.fulfill({
				status,
				json: { status, detail: what, errors: [{ code }] satisfies Partial<Refusal>[] }
			});
		});
		await write.click();
		// Said calmly in the dialog's quiet box: the text is not at fault.
		const notice = dialog.locator(box);
		await expect(notice).toContainText(says);
		await expect(dialog.locator('#list-import-field-error')).toHaveCount(0);
		await expect(field).toHaveValue(RAMBLE);
		if (status === 429) {
			await expect(notice).toHaveRole('status');
			await expect(notice).toContainText('Your text stays here');
			await expect(notice.locator('[data-notice] .text-destructive')).toHaveCount(0);
		} else {
			// The same notice; a real failure turns only its icon red.
			await expect(notice.locator('[data-notice] svg.text-destructive')).toBeVisible();
		}
		await write.click();
		await expect(
			page
				.getByRole('dialog', { name: 'Review suggestions' })
				.getByRole('button', { name: 'Create list with 3 items' })
		).toBeVisible();
		expect(sent).toEqual([RAMBLE, RAMBLE]);
	});
}

test('a new list waits on the AI; leaving the wait sends nothing on', async ({ page, owner }) => {
	const person = `aic${uniqueToken()}`.slice(0, 20);
	await createUser(owner, { username: person });
	await signInAs(page, person);
	await stubAi(page, qwen3);
	// The model is slow: its answer never comes while the dialog is open.
	await page.route('**/api/v1/shopping-lists/preview', () => {});
	await page.goto('/lists');
	await startFromLists(page, 'import');
	const dialog = page.getByRole('dialog', { name: 'Import list' });
	await dialog.getByRole('textbox', { name: 'Shopping list as text' }).fill(RAMBLE);
	await expect(dialog.getByRole('switch', { name: 'AI writes the list' })).toBeChecked();
	const writing = page.waitForRequest('**/api/v1/shopping-lists/preview');
	await dialog.getByRole('button', { name: 'Write list' }).click();
	const request = await writing;
	// The add path's wait: the text quoted, the clock, the local line.
	await expect(dialog.getByText('In a moment you see what the AI would add.')).toBeVisible();
	await expect(dialog.getByText('Writing the list…')).toBeVisible();
	await expect(dialog.getByText(`“${RAMBLE}”`)).toBeVisible();
	await expect(dialog.getByText('A local model can take longer', { exact: false })).toBeVisible();
	// Where the text goes is the quote's chip alone, on phone and computer: no line.
	await expect(dialog.getByText('local', { exact: true })).toBeVisible();
	await expect(dialog.getByText('Your text stays in your network.')).toHaveCount(0);
	// The refine's wait foot without "Let it run": Cancel alone, no faded submit.
	await expect(dialog.getByRole('button', { name: 'Write list' })).toHaveCount(0);
	await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeVisible();
	// Escape goes back to the text and ends the request, so the model stops.
	const failed = page.waitForEvent('requestfailed', (r) => r === request);
	await page.keyboard.press('Escape');
	await failed;
	const field = dialog.getByRole('textbox', { name: 'Shopping list as text' });
	await expect(field).toHaveValue(RAMBLE);
	await expect(dialog.getByText('Writing the list…')).toHaveCount(0);
	await page.keyboard.press('Escape');
	await expect(dialog).toBeHidden();
});

test(
	'closing the dialog while the AI writes a list leaves the next one fresh',
	{ tag: '@desktop-only' },
	async ({ page }) => {
		await stubAi(page, qwen3);
		const held: Route[] = [];
		await page.route('**/api/v1/shopping-lists/preview', (route) => void held.push(route));
		await page.goto('/lists');
		const open = page.getByRole('banner').getByRole('button', { name: 'Import list' });
		const d = page.getByRole('dialog', { name: 'Import list' });
		const text = d.getByRole('textbox').first();
		await open.click();
		await text.fill('we need milk and two packs of butter, and something for pasta tonight');
		await d.getByRole('button', { name: 'Write list' }).click();
		await expect.poll(() => held.length).toBe(1);
		// Leaving the wait ends the request, so no list opens later; closing
		// then makes the next opening a fresh form, not one still sending.
		const ended = page.waitForEvent('requestfailed', (r) => r === held[0].request());
		await page.keyboard.press('Escape');
		await ended;
		await expect(text).toBeEnabled();
		await page.keyboard.press('Escape');
		await expect(d).toBeHidden();
		await open.click();
		await expect(text).toHaveValue('');
		await expect(text).toBeEnabled();
		await expect(page).toHaveURL(/\/lists$/);
	}
);

test(
	"a list write the model's provider refuses says so, the text kept",
	{ tag: '@desktop-only' },
	async ({ page }) => {
		await stubAi(page, qwen3);
		await page.route('**/api/v1/shopping-lists/preview', (route) =>
			route.fulfill({
				status: 502,
				json: {
					status: 502,
					detail: 'refused',
					errors: [{ location: 'body', code: 'ai_refused' }] satisfies Refusal[]
				}
			})
		);
		await page.goto('/lists');
		await page.getByRole('banner').getByRole('button', { name: 'Import list' }).click();
		const d = page.getByRole('dialog', { name: 'Import list' });
		const text = d.getByRole('textbox').first();
		const ramble = 'we need milk and two packs of butter, and something for pasta tonight';
		await text.fill(ramble);
		await d.getByRole('button', { name: 'Write list' }).click();
		await expect(d.locator('[data-list-failed]')).toContainText(
			'The AI provider refused the request'
		);
		await expect(text).not.toHaveAttribute('aria-invalid');
		await expect(text).toHaveValue(ramble);
	}
);

test(
	'a submit before the verdict waits for it: prose goes to the AI',
	{ tag: '@desktop-only' },
	async ({ page, owner }) => {
		const person = `aiv${uniqueToken()}`.slice(0, 20);
		await createUser(owner, { username: person });
		await signInAs(page, person);
		await stubAi(page, qwen3);
		// The service's verdict is slow; the model's answer never comes.
		let release = () => {};
		const verdict = new Promise<void>((resolve) => (release = resolve));
		await page.route('**/api/v1/shopping-lists/check', async (route) => {
			await verdict;
			await route.fulfill({ json: { structured: false } }).catch(() => {});
		});
		const written: boolean[] = [];
		await page.route('**/api/v1/shopping-lists/preview', (route) => {
			written.push(route.request().postDataJSON().ai);
		});
		const imported: string[] = [];
		await page.route('**/api/v1/shopping-lists/import', (route) => {
			imported.push(route.request().url());
			return route.fallback();
		});
		await page.goto('/lists');
		await startFromLists(page, 'import');
		const dialog = page.getByRole('dialog', { name: 'Import list' });
		const checking = page.waitForRequest('**/api/v1/shopping-lists/check');
		await dialog.getByRole('textbox', { name: 'Shopping list as text' }).fill(RAMBLE);
		await checking;
		// Before the verdict the submit still reads Import: pressed, it waits.
		await dialog.getByRole('button', { name: 'Import', exact: true }).click();
		release();
		await expect(dialog.getByText('Writing the list…')).toBeVisible();
		await expect.poll(() => written).toEqual([true]);
		expect(imported).toEqual([]);
	}
);

test(
	'an unreadable AI answer for a new list says so and tries again',
	{ tag: '@desktop-only' },
	async ({ page, owner }) => {
		const person = `aiu${uniqueToken()}`.slice(0, 20);
		await createUser(owner, { username: person });
		await signInAs(page, person);
		await stubAi(page, { text: { name: 'qwen3', local: false }, image: null });
		// The model first answers prose (no_items), then the list.
		let calls = 0;
		await page.route('**/api/v1/shopping-lists/preview', async (route) => {
			if (!route.request().postDataJSON().ai) return route.fallback();
			if (++calls === 1)
				return route.fulfill({
					status: 422,
					json: {
						status: 422,
						detail: 'refused',
						errors: [{ code: 'no_items', location: 'body.text' }] satisfies Partial<Refusal>[]
					}
				});
			await answerWith(route, AI_ANSWER);
		});
		await page.goto('/lists');
		await startFromLists(page, 'import');
		const dialog = page.getByRole('dialog', { name: 'Import list' });
		const field = dialog.getByRole('textbox', { name: 'Shopping list as text' });
		await field.fill(RAMBLE);
		await expect(dialog.getByRole('switch', { name: 'AI writes the list' })).toBeChecked();
		const write = dialog.getByRole('button', { name: 'Write list' });
		await write.click();
		// The AI's failure in the dialog's quiet box, never "no items" for the
		// member's own words, nor a field error with its bubble and problem bar.
		const notice = dialog.locator('[data-list-failed]');
		await expect(notice).toHaveRole('status');
		await expect(notice).toContainText('The AI’s answer could not be read');
		await expect(notice).toContainText('A second try often helps');
		await expect(dialog).not.toContainText('No items found');
		await expect(field).not.toHaveAttribute('aria-invalid');
		await expect(dialog.locator('#list-import-field-error')).toHaveCount(0);
		await expect(page.locator('[data-problem-bar]')).toHaveCount(0);
		await expect(field).toHaveValue(RAMBLE);
		await write.click();
		await expect(page.getByRole('dialog', { name: 'Review suggestions' })).toBeVisible();
	}
);

/** The model stubbed: the service reads `answer` as a paste, as it reads a model's answer. */
const answerWith = async (route: Route, answer: string) =>
	route.fulfill({
		response: await route.fetch({ postData: JSON.stringify({ text: answer, ai: false }) })
	});

/** A member of their own on the lists, with a model, whose answer for a new list is `answer`; counts the AI's requests. */
async function aiNewList(
	page: Page,
	owner: Caller,
	prefix: string,
	answer: (route: Route) => Promise<void>
) {
	const person = `${prefix}${uniqueToken()}`.slice(0, 20);
	await createUser(owner, { username: person });
	await signInAs(page, person);
	await stubAi(page, qwen3);
	const asked = { count: 0 };
	await page.route('**/api/v1/shopping-lists/preview', (route) => {
		if (!route.request().postDataJSON().ai) return route.fallback();
		asked.count++;
		return answer(route);
	});
	const created: string[] = [];
	page.on('request', (r) => {
		if (r.method() === 'POST' && /\/shopping-lists\/(import|write)$/.test(r.url()))
			created.push(r.url());
	});
	await page.goto('/lists');
	await startFromLists(page, 'import');
	const dialog = page.getByRole('dialog', { name: 'Import list' });
	const field = dialog.getByRole('textbox', { name: 'Shopping list as text' });
	await field.fill(RAMBLE);
	await expect(dialog.getByRole('switch', { name: 'AI writes the list' })).toBeChecked();
	return {
		dialog,
		field,
		asked,
		created,
		write: dialog.getByRole('button', { name: 'Write list' })
	};
}

test(
	'a new list the AI writes is checked first and holds only what was picked',
	{ tag: '@desktop-only' },
	async ({ page, owner }) => {
		const { write, created } = await aiNewList(page, owner, 'ain', (route) =>
			answerWith(route, AI_ANSWER)
		);
		await write.click();
		const preview = page.getByRole('dialog', { name: 'Review suggestions' });
		await expect(preview.getByText('3 of 3 selected')).toBeVisible();
		// Nothing exists before the confirm.
		expect(created).toEqual([]);
		await expect(page).toHaveURL(/\/lists$/);
		await preview.getByRole('checkbox', { name: 'Take Milch' }).uncheck();
		await preview.getByRole('button', { name: 'Create list with 2 items' }).click();
		await expect(
			page.getByRole('heading', { level: 1, name: 'Wocheneinkauf', exact: true })
		).toBeVisible();
		expect(created).toHaveLength(1);
		await expect(openRows(page)).toHaveCount(2);
		await expect(page.getByRole('button', { name: 'Butter', exact: true })).toBeVisible();
		await expect(page.getByRole('button', { name: 'Milch', exact: true })).toHaveCount(0);
	}
);

test(
	'back from the preview keeps the picks; the same text asks no second time',
	{ tag: '@desktop-only' },
	async ({ page, owner }) => {
		const { dialog, field, write, asked } = await aiNewList(page, owner, 'aib', (route) =>
			answerWith(route, AI_ANSWER)
		);
		await write.click();
		const preview = page.getByRole('dialog', { name: 'Review suggestions' });
		await preview.getByRole('checkbox', { name: 'Take Milch' }).uncheck();
		await expect(preview.getByText('2 of 3 selected')).toBeVisible();
		await preview.getByRole('button', { name: 'Back to your input' }).click();
		await expect(field).toHaveValue(RAMBLE);
		// The kept answer is the way on: the submit says it goes back to the review.
		await expect(write).toHaveCount(0);
		await dialog.getByRole('button', { name: 'Review suggestions' }).click();
		await expect(preview.getByText('2 of 3 selected')).toBeVisible();
		await expect(preview.getByRole('checkbox', { name: 'Take Milch' })).not.toBeChecked();
		expect(asked.count).toBe(1);
		// A changed text is read again.
		await preview.getByRole('button', { name: 'Back to your input' }).click();
		await field.fill(`${RAMBLE} und Eier`);
		await write.click();
		await expect(preview.getByText('3 of 3 selected')).toBeVisible();
		expect(asked.count).toBe(2);
	}
);

test(
	'an empty AI answer for a new list says so calmly, the text kept',
	{ tag: '@desktop-only' },
	async ({ page, owner }) => {
		const { dialog, field, write } = await aiNewList(page, owner, 'aie', (route) =>
			route.fulfill({ json: { name: '', items: [] } })
		);
		await write.click();
		const box = dialog.locator('[data-list-nothing]');
		await expect(box).toHaveRole('status');
		await expect(box).toContainText('The AI suggests nothing');
		await expect(dialog.locator('#list-import-field-error')).toHaveCount(0);
		await expect(field).toHaveValue(RAMBLE);
	}
);

const RAMBLE = 'Wir brauchen Milch, zwei Packungen Butter und irgendwas für Pasta heute Abend';
const AI_ANSWER = '```\nListe: Wocheneinkauf\nMilch\n2 Packungen Butter\n500 g Spaghetti\n```';

/** How long the undo toast of a removal stays (`ui/undo.ts`). */
const UNDO_TOAST = 8_000;
/** The instant the undo tests pin the page to. */
const UNDO_NOW = new Date('2026-11-18T10:00:00Z');

/**
 * Opens the item's sheet and removes it on a paused clock, so its undo toast
 * runs only as far as the test moves time.
 */
async function removeOnPausedClock(page: Page, name: string) {
	await page.getByRole('button', { name, exact: true }).click();
	const remove = page.getByRole('dialog').getByRole('button', { name: 'Remove from list' });
	await expect(remove).toBeVisible();
	await page.clock.pauseAt(new Date(UNDO_NOW.getTime() + 10 * 60_000));
	await remove.click();
	await expect(page.getByText(`${name} removed from the list`)).toBeVisible();
}

test(
	'a removed item comes back with Undo, and a live change meanwhile keeps it hidden',
	{ tag: '@desktop-only' },
	async ({ page, owner }) => {
		const person = `undo${uniqueToken()}`.slice(0, 20);
		await createUser(owner, { username: person });
		await signInAs(page, person);
		await page.clock.install({ time: UNDO_NOW });
		await page.goto(`/lists/${await listOf(page, 'Undo', 'Brot')}`);
		const id = new URL(page.url()).pathname.split('/')[2];
		const removes: string[] = [];
		page.on('request', (r) => {
			if (r.url().includes('/items/remove')) removes.push(r.url());
		});

		await removeOnPausedClock(page, 'Brot');
		await expect(page.getByRole('button', { name: 'Check off Brot', exact: true })).toHaveCount(0);

		// Another change to the list arrives live; the removed item stays off.
		await page.request.post(`/api/v1/shopping-lists/${id}/items`, { data: { text: 'Eier' } });
		// The live update coalesces for 150 ms (`live.ts`) on the paused clock:
		// each look moves it on by that much, far short of the toast's 7 s.
		const eggs = page.getByRole('button', { name: 'Check off Eier', exact: true });
		await expect
			.poll(async () => {
				await page.clock.runFor(150);
				return eggs.count();
			})
			.toBe(1);
		await expect(page.getByRole('button', { name: 'Check off Brot', exact: true })).toHaveCount(0);

		await page.getByRole('button', { name: 'Undo', exact: true }).click();
		await expect(page.getByRole('button', { name: 'Check off Brot', exact: true })).toBeVisible();
		// Past the toast's own close, nothing is sent.
		await page.clock.fastForward(UNDO_TOAST + 1_000);
		// Frames wait on the paused clock: running it renders them.
		await page.clock.runFor(100);
		expect(removes).toEqual([]);
		await page.reload();
		await expect(page.getByRole('button', { name: 'Check off Brot', exact: true })).toBeVisible();
	}
);

test(
	'a removed item is deleted once its toast closes',
	{ tag: '@desktop-only' },
	async ({ page, owner }) => {
		const person = `gone${uniqueToken()}`.slice(0, 20);
		await createUser(owner, { username: person });
		await signInAs(page, person);
		await page.clock.install({ time: UNDO_NOW });
		await page.goto(`/lists/${await listOf(page, 'Gone', 'Brot')}`);

		await removeOnPausedClock(page, 'Brot');
		const sent = page.waitForResponse((r) => r.url().includes('/items/remove'));
		// Off the toast, so hovering does not hold its timer.
		await page.mouse.move(0, 0);
		await page.clock.fastForward(UNDO_TOAST);
		expect((await sent).ok()).toBe(true);
		await page.reload();
		await expect(page.getByRole('heading', { level: 1, name: 'Gone', exact: true })).toBeVisible();
		await expect(page.getByRole('button', { name: 'Check off Brot', exact: true })).toHaveCount(0);
	}
);

test(
	'a recipe leaves the list once its items are removed',
	{ tag: '@desktop-only' },
	async ({ page, owner }) => {
		const token = uniqueToken();
		await page.clock.install();
		const person = `gone${token}`.slice(0, 20);
		await createUser(owner, { username: person });
		await signInAs(page, person);
		const title = `Klopse ${token}`;
		const recipe = await createRecipe(page, { ...loadFixture(0, 'de'), title });
		const made = await page.request.post('/api/v1/shopping-lists', {
			data: { name: `Lauf ${token}` }
		});
		const { id } = (await made.json()) as { id: string };
		const added = await page.request.post(`/api/v1/shopping-lists/${id}/recipes`, {
			data: {
				recipeId: recipe.id,
				servings: 4,
				ingredients: [
					{ group: 0, index: 0 },
					{ group: 0, index: 1 }
				]
			}
		});
		const { items } = (await added.json()) as { items: { name: string }[] };
		await page.request.post(`/api/v1/shopping-lists/${id}/items`, { data: { text: '2 l Milch' } });

		await page.goto(`/lists/${id}`);
		await page.getByRole('radio', { name: 'Recipe' }).click();
		await expect(page.getByRole('heading', { level: 2, name: title })).toBeVisible();
		for (const { name } of items)
			await page.getByRole('button', { name: `Check off ${name}` }).click();
		const remove = page.getByRole('button', { name: 'Remove done', exact: true });
		await expect(remove).toBeVisible();
		await stopClock(page);
		await remove.click();

		// Gone at once, while the toast still offers Undo, and after a reload.
		await expectOnStoppedClock(
			page,
			page.getByText('2 done items removed from the list', { exact: true })
		);
		await expect(page.getByText(title)).toHaveCount(0);
		await expect(page.getByRole('button', { name: 'Milch', exact: true })).toBeVisible();
		await page.clock.resume();
		await page.reload();
		await expect(page.getByRole('button', { name: 'Milch', exact: true })).toBeVisible();
		await expect(page.getByText(title)).toHaveCount(0);
	}
);
