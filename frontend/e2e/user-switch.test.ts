import type { Page, TestInfo } from '@playwright/test';
import {
	type Caller,
	createRecipe,
	createUser,
	devPassword,
	devPasswordNext,
	expect,
	isPhone,
	loadFixture,
	openAccountMenu,
	SIGNED_OUT,
	signIn,
	test,
	uniqueToken
} from './helpers';

// Switching people on one device against the real service, no mocks: add a
// second person, switch both ways, sign out as them, remove them, and a cook
// timer riding through a switch. The device's accounts live in the browser
// context's cookie jar: each test starts with `me` alone on it, and `signIn` adds
// the next one, where `signInAs` would clear the device.

/** The signed-in person, as the menu's header names them. */
async function expectCooking(page: Page, info: TestInfo, name: string) {
	const menu = await openAccountMenu(page, isPhone(info));
	await expect(menu).toContainText(name);
	await page.keyboard.press('Escape');
	await expect(menu).toBeHidden();
}

async function openSwitch(page: Page, info: TestInfo) {
	const menu = await openAccountMenu(page, isPhone(info));
	const row = isPhone(info)
		? menu.getByRole('link', { name: /Who’s cooking\?/ })
		: menu.getByRole('menuitem', { name: /Who’s cooking\?/ });
	await row.click();
	await expect(page.getByRole('heading', { name: 'Who’s cooking?', exact: true })).toBeVisible();
}

const card = (page: Page, name: string) => page.getByTitle(name, { exact: true });

/** Signs a second person in beside `me`, who stays on the device; answers her name. */
async function joinedByMila(page: Page, owner: Caller): Promise<string> {
	const { username } = await createUser(owner, { username: 'mila' });
	await signIn(page, username);
	return username;
}

/** Picks a card and waits for the app to open as that person. */
async function pick(page: Page, info: TestInfo, name: string) {
	await card(page, name).click();
	await page.waitForURL((url) => url.pathname === '/');
	await expectCooking(page, info, name);
}

test('a second person is added to the device through the menu', async ({ page, owner }, info) => {
	const { username: mila } = await createUser(owner, { username: 'mila' });
	await page.goto('/');

	// The menu row while nobody else is on the device yet.
	const menu = await openAccountMenu(page, isPhone(info));
	await (
		isPhone(info)
			? menu.getByRole('link', { name: 'Sign in another person' })
			: menu.getByRole('menuitem', { name: 'Sign in another person' })
	).click();
	// Both entry rows lead to the picker; its last card adds a person.
	await page.getByText('Add a person', { exact: true }).click();
	await expect(page).toHaveURL(/\/login\?add=1$/);
	await page.getByLabel('Username', { exact: true }).fill(mila);
	await page.getByLabel('Password', { exact: true }).fill(devPassword(mila));
	await page.getByRole('button', { name: 'Sign in', exact: true }).click();
	await page.waitForURL((url) => url.pathname === '/');
	await expectCooking(page, info, mila);
	// The add login replaced the picker and the arrival the login: Back
	// opens neither again.
	await expect
		.poll(() =>
			page.evaluate(() => navigation.entries().map((entry) => new URL(entry.url!).pathname))
		)
		.not.toContain('/switch');
});

test('the cards switch to the other person and back', async ({ page, me, owner }, info) => {
	const mila = await joinedByMila(page, owner);
	await page.goto('/');
	await openSwitch(page, info);
	await expect(page.getByText('Cooking now', { exact: true })).toBeVisible();
	await pick(page, info, me.username);
	await openSwitch(page, info);
	await pick(page, info, mila);
});

test('signing out leaves the card to sign in again, the others stay valid', async ({
	page,
	me,
	owner
}, info) => {
	const mila = await joinedByMila(page, owner);
	await page.goto('/');
	await signOutHere(page, info);
	await expect(card(page, mila).locator('..')).toContainText('Sign in again');
	await expect(card(page, me.username).locator('..')).not.toContainText('Sign in again');
	// The other card signs in without a password.
	await pick(page, info, me.username);
});

test('a person removed from the device stays gone after a reload', async ({ page, me, owner }) => {
	const mila = await joinedByMila(page, owner);
	await page.goto('/switch');
	await page.getByRole('button', { name: 'Edit', exact: true }).click();
	await page.getByRole('button', { name: `Remove ${me.username}` }).click();
	await page.getByRole('dialog').getByRole('button', { name: 'Remove', exact: true }).click();
	await expect(card(page, me.username)).toBeHidden();
	await page.reload();
	await expect(card(page, mila)).toBeVisible();
	await expect(card(page, me.username)).toHaveCount(0);
});

test(
	'a running cook timer survives a switch',
	{ tag: '@desktop-only' },
	async ({ page, me, owner }, info) => {
		await joinedByMila(page, owner);
		const fixture = loadFixture(0, 'de');
		const recipe = await createRecipe(page, {
			...fixture,
			title: `${fixture.title} ${uniqueToken()}`
		});
		await page.goto(`/recipes/${recipe.slug}/cook`);
		for (let i = 1; i < 3; i++)
			await page.getByRole('button', { name: 'Next', exact: true }).click();
		await page.getByRole('button', { name: /^Start timer: 15/ }).click();
		await expect(page.locator('[data-timer-dock]')).toBeVisible();

		// Cook mode has no menu, so the picker is reached by address.
		await page.goto('/switch');
		await pick(page, info, me.username);
		// The dock lives in cook mode only; the timer is still running there.
		await page.goto(`/recipes/${recipe.slug}/cook`);
		await expect(page.locator('[data-timer-dock]')).toBeVisible();
	}
);

/** Signs out through the menu; with the person still known it lands on the picker. */
async function signOutHere(page: Page, info: TestInfo) {
	const menu = await openAccountMenu(page, isPhone(info));
	await (
		isPhone(info)
			? menu.getByRole('button', { name: 'Sign out' })
			: menu.getByRole('menuitem', { name: 'Sign out' })
	).click();
	await page.waitForURL((url) => url.pathname === '/switch');
}

test(
	'a deep link after the own session ran out lands there after signing in again',
	{
		tag: '@desktop-only'
	},
	async ({ page, browser, me }) => {
		const recipe = await createRecipe(page, loadFixture(0));
		// A device that knows this person only, whose session is gone: a password
		// change elsewhere ends every other session of theirs.
		const elsewhere = await browser.newContext({ storageState: SIGNED_OUT });
		const there = await elsewhere.newPage();
		await signIn(there, me.username);
		const changed = await there.request.patch('/api/v1/auth/me', {
			data: { currentPassword: devPassword(me.username), password: devPasswordNext(me.username) }
		});
		expect(changed.ok()).toBe(true);
		await elsewhere.close();

		await page.goto(`/recipes/${recipe.slug}`);
		await page.waitForURL((url) => url.pathname === '/switch');
		await expect(card(page, me.username).locator('..')).toContainText('Sign in again');
		await card(page, me.username).click();
		await page.waitForURL((url) => url.pathname === '/login');
		await page.getByLabel('Password', { exact: true }).fill(devPasswordNext(me.username));
		await page.getByRole('button', { name: 'Sign in', exact: true }).click();
		await page.waitForURL((url) => url.pathname === `/recipes/${recipe.slug}`);
	}
);

test(
	'another open tab follows a switch and a sign-out',
	{ tag: '@desktop-only' },
	async ({ page, me, owner }, info) => {
		const mila = await joinedByMila(page, owner);
		const other = await page.context().newPage();
		await other.goto('/');
		await other.getByRole('main').waitFor();
		await expectCooking(other, info, mila);

		await page.goto('/switch');
		const reloaded = other.waitForEvent('load');
		await card(page, me.username).click();
		await reloaded;
		await expectCooking(other, info, me.username);

		await signOutHere(page, info);
		await other.waitForURL((url) => url.pathname === '/switch');
	}
);

test.describe('with motion', () => {
	test.use({ reducedMotion: 'no-preference' });

	test('a pick carries the splash into the app and clears it', async ({
		page,
		me,
		owner
	}, info) => {
		await joinedByMila(page, owner);

		await page.goto('/switch');
		await card(page, me.displayName).click();
		await page.waitForURL((url) => url.pathname === '/');
		// The reload opens under the splash's ground (app.html), which closes
		// into the avatar and clears.
		await expect(page.locator('html')).not.toHaveAttribute('data-arrival');
		await expect
			.poll(() =>
				page.evaluate(() => getComputedStyle(document.documentElement, '::after').content)
			)
			.toBe('none');
		await expectCooking(page, info, me.displayName);

		// One-shot: a reload later shows nothing.
		await page.reload();
		await page.getByRole('main').waitFor();
		await expect(page.locator('html')).not.toHaveAttribute('data-arrival');

		// The reload replaced the picker's entry: Back does not open it again.
		await page.goBack();
		await expect(page).not.toHaveURL(/\/switch/);
	});
});
