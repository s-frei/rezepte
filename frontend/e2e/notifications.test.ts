import type { Page, Request } from '@playwright/test';
import {
	addDiaryEntry,
	type Caller,
	createRecipe,
	createUser,
	expect,
	expectOnStoppedClock,
	frames,
	loadFixture,
	SIGNED_OUT,
	signInAs,
	stopClock,
	test,
	uniqueToken
} from './helpers';

// Push needs the app's worker registered (`navigator.serviceWorker.ready`),
// which the config blocks for every other file; Chromium's `page.route`
// still sees the stubbed requests.
test.use({ serviceWorkers: 'allow' });

// The mailed flow (comment mail, unsubscribe link, Undo) lives in
// mail.test.ts: mail settings are instance-wide, and only that file's serial
// run may change them.

test.describe('signed out', () => {
	test.use({ storageState: SIGNED_OUT });

	test('a broken unsubscribe link says so and leads to the settings', async ({ page }) => {
		await page.goto('/unsubscribe?u=nobody&k=comment&s=made-up');
		await expect(
			page.getByRole('heading', { name: 'This link no longer works', exact: true })
		).toBeVisible();
		await page.getByRole('link', { name: 'Manage all notifications', exact: true }).click();
		await expect(page).toHaveURL(/\/login\?next=%2Fsettings%2Fnotifications$/);
	});

	test('signed out, a push shows no toast', async ({ page }) => {
		await page.goto('/login');
		await expect(page.getByLabel('Username', { exact: true })).toBeVisible();
		// The message is handled inside the dispatch, which the evaluate awaits.
		await postToast(page, { type: 'rezepte-push', title: 'Soup', body: '', url: '/', tag: 'x' });
		await frames(page);
		await expect(page.locator('[data-sonner-toast]')).toHaveCount(0);
		await expect(page).toHaveURL(/\/login/);
	});
});

test('without an address the page says so and keeps the switches', async ({ page }) => {
	// Answered, not set: mail settings belong to mail.test.ts.
	let mailEnabled = true;
	await page.route('**/api/v1/settings', async (route) => {
		const response = await route.fetch();
		await route.fulfill({ response, json: { ...(await response.json()), mailEnabled } });
	});
	await page.goto('/settings/notifications');
	const mail = page.getByRole('region', { name: 'By mail', exact: true });
	await expect(mail.getByText('No address yet')).toBeVisible();
	// Grayed, but a preference outlives the missing address.
	await expect(
		mail.getByRole('radiogroup', { name: 'New comments' }).getByRole('radio', { name: 'Off' })
	).toBeEnabled();
	await expect(mail.getByRole('link', { name: 'Add in profile' })).toHaveAttribute(
		'href',
		'/settings'
	);
	// Confirming takes a mail too, so a page without mail says so instead;
	// only the owner can set mail up.
	mailEnabled = false;
	await page.reload();
	await expect(mail.getByText('Mail isn’t set up on this instance')).toBeVisible();
	await expect(mail.getByRole('link')).toHaveCount(0);
});

test.describe('as the owner', () => {
	test.use({ account: 'owner' });

	test('the owner is offered to set up mail', async ({ page }) => {
		await page.route('**/api/v1/settings', async (route) => {
			const response = await route.fetch();
			await route.fulfill({ response, json: { ...(await response.json()), mailEnabled: false } });
		});
		await page.goto('/settings/notifications');
		const mail = page.getByRole('region', { name: 'By mail', exact: true });
		await expect(mail.getByRole('link', { name: 'Set up mail' })).toHaveAttribute(
			'href',
			'/settings/mail'
		);
	});

	// Without mail the digest still pushes, so the hour is there either way.
	for (const mailEnabled of [false, true]) {
		test(`the owner sets the daily new recipes hour, ${mailEnabled ? 'with' : 'without'} mail`, async ({
			page
		}) => {
			await page.clock.install();
			await ownSettings(page, mailEnabled);
			await page.goto('/settings/notifications');
			await expect(digestHour(page)).toContainText('5:00 PM');
			await expect(page.getByText(/^Mail isn’t set up on this instance/)).toHaveCount(
				mailEnabled ? 0 : 1
			);
			await digestHour(page).click();
			const seven = page.getByRole('option', { name: '7:00 AM', exact: true });
			await expect(seven).toBeVisible();
			await stopClock(page);
			await seven.click();
			await expectOnStoppedClock(page, page.getByText('Send time saved', { exact: true }));
			await page.clock.resume();
			await page.reload();
			await expect(digestHour(page)).toContainText('7:00 AM');
		});
	}

	test('an hour that could not be saved snaps back', async ({ page }) => {
		await page.clock.install();
		await ownSettings(page, false);
		await page.route('**/api/v1/settings', (route) =>
			route.request().method() === 'PATCH' ? route.fulfill({ status: 500 }) : route.fallback()
		);
		await page.goto('/settings/notifications');
		await expect(digestHour(page)).toContainText('5:00 PM');
		await digestHour(page).click();
		const nine = page.getByRole('option', { name: '9:00 AM', exact: true });
		await expect(nine).toBeVisible();
		await stopClock(page);
		await nine.click();
		await expectOnStoppedClock(
			page,
			page.getByText('The change could not be saved.', { exact: true })
		);
		await expect(digestHour(page)).toContainText('5:00 PM');
	});

	test('settings that cannot be read hide only the hour, not the page', async ({ page }) => {
		await page.route('**/api/v1/settings', (route) => route.fulfill({ status: 500 }));
		const refused = page.waitForResponse((r) => r.url().endsWith('/api/v1/settings'));
		await page.goto('/settings/notifications');
		expect((await refused).status()).toBe(500);
		await expect(page.getByRole('region', { name: 'By mail', exact: true })).toBeVisible();
		await expect(digestHour(page)).toHaveCount(0);
	});

	test('the notifications page fits a 360px phone', async ({ page }) => {
		await page.setViewportSize({ width: 360, height: 780 });
		// The owner with a long confirmed address: every group and its switches show.
		await page.route('**/api/v1/auth/me', async (route) => {
			const response = await route.fetch();
			const user = await response.json();
			await route.fulfill({
				response,
				json: { ...user, email: 'a.rather.long.address@kitchen.example.org', emailVerified: true }
			});
		});
		await page.goto('/settings/notifications');
		await expect(
			page
				.getByRole('region', { name: 'Push', exact: true })
				.getByRole('radiogroup', { name: 'Mail delivery failing' })
		).toBeVisible();
		await expect
			.poll(() => page.evaluate(() => document.documentElement.scrollWidth - innerWidth))
			.toBeLessThanOrEqual(0);
	});
});

/**
 * The settings as this page alone sees them: whether mail is set up (mail
 * settings belong to mail.test.ts) and the digest's hour, the instance's one,
 * which another copy of the test may be writing too. A write goes to the
 * service all the same, and its answer is what the page reads from then on.
 */
async function ownSettings(page: Page, mailEnabled: boolean) {
	const own = { mailEnabled, recipeDigestHour: 17 };
	await page.route('**/api/v1/settings', async (route) => {
		const response = await route.fetch();
		const settings = (await response.json()) as typeof own;
		if (route.request().method() === 'PATCH') own.recipeDigestHour = settings.recipeDigestHour;
		await route.fulfill({ response, json: { ...settings, ...own } });
	});
}

const digestHour = (page: Page) =>
	page.getByRole('button', { name: 'Daily new recipes at', exact: true });

test.describe('as an admin', () => {
	test.use({ account: 'admin' });

	test('an admin who is not the owner sees neither the hour nor the mail page', async ({
		page
	}) => {
		await page.goto('/settings/notifications');
		await expect(page.getByRole('region', { name: 'By mail', exact: true })).toBeVisible();
		await expect(digestHour(page)).toHaveCount(0);
		await page.goto('/settings/mail');
		await expect(page).toHaveURL(/\/settings$/);
	});
});

// The rest reads the page in German, as a member: "Per Mail" and "Push".

/** Whether `r` saves the signed-in person's notification choices. */
const isPrefsPut = (r: Request) =>
	r.url().endsWith('/api/v1/auth/me/notifications') && r.method() === 'PUT';

/** A German member, signed in; `push` is what this browser makes of push. */
async function germanMember(
	page: Page,
	owner: Caller,
	push: NotificationPermission | 'unsupported' = 'denied'
) {
	// Playwright's Chromium has no push service: a fake subscription stands
	// in and the server's answer is stubbed, as in cook-timers.test.ts.
	await page.addInitScript((push) => {
		if (push === 'unsupported') {
			delete (window as { PushManager?: unknown }).PushManager;
			return;
		}
		let permission: NotificationPermission = push;
		Object.defineProperty(Notification, 'permission', { get: () => permission });
		Notification.requestPermission = async () => (permission = 'granted');
		PushManager.prototype.getSubscription = async () => null;
		PushManager.prototype.subscribe = async () =>
			({
				endpoint: 'https://fcm.googleapis.com/fcm/send/e2e',
				toJSON: () => ({ keys: { p256dh: 'p', auth: 'a' } })
			}) as unknown as PushSubscription;
	}, push);
	await page.route('**/api/v1/push/subscription', (route) => route.fulfill({ status: 204 }));
	await signInAs(page, (await createUser(owner, { locale: 'de' })).username);
	await page.goto('/settings/notifications');
	return {
		mail: page.getByRole('region', { name: 'Per Mail', exact: true }),
		push: page.getByRole('region', { name: 'Push', exact: true })
	};
}

test('a finished scan is told by push alone, in a group of its own', async ({ page, owner }) => {
	const { mail, push } = await germanMember(page, owner);
	await expect(push.getByText('Für dich', { exact: true })).toBeVisible();
	await expect(push.getByText('Wenn etwas fertig ist, das du gestartet hast')).toBeVisible();
	await expect(
		push.getByRole('radiogroup', { name: 'Rezept oder Vorschläge geschrieben' })
	).toBeVisible();
	await expect(mail.getByText('Für dich', { exact: true })).toHaveCount(0);
	await expect(
		mail.getByRole('radiogroup', { name: 'Rezept oder Vorschläge geschrieben' })
	).toHaveCount(0);
});

test('a kind is switched per channel', async ({ page, owner }) => {
	const { mail, push } = await germanMember(page, owner);
	let puts = 0;
	page.on('request', (r) => {
		if (isPrefsPut(r)) puts++;
	});
	const saved = page.waitForResponse((r) => isPrefsPut(r.request()));
	const comments = push.getByRole('radiogroup', { name: 'Neue Kommentare' });
	await comments.getByRole('radio', { name: 'Aus' }).click();
	expect((await saved).request().postDataJSON()).toEqual({
		kinds: { comment: { push: false } },
		groups: {}
	});
	await expect(comments.getByRole('radio', { name: 'Aus' })).toHaveAttribute(
		'aria-checked',
		'true'
	);
	// Clicking the chosen side again changes nothing.
	await comments.getByRole('radio', { name: 'Aus' }).click();
	await frames(page);
	expect(puts).toBe(1);
	await expect(comments.getByRole('radio', { name: 'Aus' })).toHaveAttribute(
		'aria-checked',
		'true'
	);
	await page.reload();
	await expect(comments.getByRole('radio', { name: 'Aus' })).toHaveAttribute(
		'aria-checked',
		'true'
	);
	await expect(
		mail.getByRole('radiogroup', { name: 'Neue Kommentare' }).getByRole('radio', { name: 'An' })
	).toHaveAttribute('aria-checked', 'true');
});

test("a group's switch holds its kinds and keeps their choices", async ({ page, owner }) => {
	const { push } = await germanMember(page, owner);
	const recipes = push.getByRole('radiogroup', { name: 'Neue Rezepte' });
	const kindSaved = page.waitForResponse((r) => isPrefsPut(r.request()));
	await recipes.getByRole('radio', { name: 'Aus' }).click();
	await kindSaved;
	await expect(recipes.getByRole('radio', { name: 'Aus' })).toHaveAttribute('aria-checked', 'true');
	const others = push.getByRole('switch', { name: 'Die anderen' });
	const groupSaved = page.waitForResponse((r) => isPrefsPut(r.request()));
	await others.click();
	await groupSaved;
	await expect(others).toHaveAttribute('aria-checked', 'false');
	await expect(recipes.getByRole('radio', { name: 'An' })).toBeDisabled();
	await expect(
		push.getByRole('radiogroup', { name: 'Lecker' }).getByRole('radio', { name: 'Aus' })
	).toBeDisabled();
	await page.reload();
	await expect(recipes.getByRole('radio', { name: 'An' })).toBeDisabled();
	await others.click();
	await expect(recipes.getByRole('radio', { name: 'An' })).toBeEnabled();
	await expect(recipes.getByRole('radio', { name: 'Aus' })).toHaveAttribute('aria-checked', 'true');
	await expect(
		push.getByRole('radiogroup', { name: 'Neue Kommentare' }).getByRole('radio', { name: 'An' })
	).toHaveAttribute('aria-checked', 'true');
});

test('this device is enabled and sent a test', async ({ page, owner }) => {
	const { push } = await germanMember(page, owner, 'default');
	await page.route('**/api/v1/push/test', (route) => route.fulfill({ status: 204 }));
	await expect(push.getByText('Erlaube Benachrichtigungen, damit sie hier ankommen')).toBeVisible();
	await push.getByRole('button', { name: 'Auf diesem Gerät aktivieren' }).click();
	await expect(push.getByText('Empfängt Benachrichtigungen')).toBeVisible();
	const test = page.waitForRequest(
		(r) => r.url().endsWith('/api/v1/push/test') && r.method() === 'POST'
	);
	await push.getByRole('button', { name: 'Test senden' }).click();
	expect((await test).postDataJSON()).toEqual({
		endpoint: 'https://fcm.googleapis.com/fcm/send/e2e'
	});
	await expect(push.getByText(/^Gesendet\. Nichts angekommen\?/)).toBeVisible();
});

test('the live region for a sent test is there before it and speaks again on a repeat', async ({
	page,
	owner
}) => {
	const { push } = await germanMember(page, owner, 'granted');
	// A device allowed before is enabled on load.
	await expect(push.getByText('Empfängt Benachrichtigungen')).toBeVisible();
	await expect(push.getByRole('button', { name: 'Test senden' })).toBeVisible();
	// Screen readers announce a change of a live region's text, not one
	// inserted along with it.
	const status = push.getByRole('status');
	await expect(status).toHaveCount(1);
	await expect(status).toHaveText('');
	let release!: () => void;
	let hold: Promise<void> | null = null;
	await page.route('**/api/v1/push/test', async (route) => {
		await hold;
		await route.fulfill({ status: 204 });
	});
	const send = push.getByRole('button', { name: 'Test senden' });
	await send.click();
	await expect(status).toHaveText(/^Gesendet\. Nichts angekommen\?/);
	hold = new Promise((done) => (release = done));
	await send.click();
	// Cleared while the repeat is on its way, so its answer is new text.
	await expect(status).toHaveText('');
	release();
	await expect(status).toHaveText(/^Gesendet\. Nichts angekommen\?/);
});

test('blocked notifications are explained', async ({ page, owner }) => {
	const { push } = await germanMember(page, owner, 'denied');
	await expect(push.getByText(/^Benachrichtigungen für Rezepte sind blockiert/)).toBeVisible();
	await expect(push.getByRole('button')).toHaveCount(0);
});

test('without push the device box says why, and the switches still work', async ({
	page,
	owner
}) => {
	const { push } = await germanMember(page, owner, 'unsupported');
	await expect(push.getByText(/Auf dem iPhone nur in der App vom Home-Bildschirm/)).toBeVisible();
	await expect(push.getByRole('button', { name: 'Auf diesem Gerät aktivieren' })).toHaveCount(0);
	const tasty = push.getByRole('radiogroup', { name: 'Lecker' });
	await tasty.getByRole('radio', { name: 'Aus' }).click();
	await expect(tasty.getByRole('radio', { name: 'Aus' })).toHaveAttribute('aria-checked', 'true');
});

// The race itself is optimistic.test.ts's; this is the card's wiring to it.
test('a late reply does not undo a newer flip', async ({ page, owner }) => {
	const { push } = await germanMember(page, owner);
	// The first save's reply is held until the second one has answered.
	let second!: () => void;
	const secondDone = new Promise<void>((done) => (second = done));
	let puts = 0;
	await page.route('**/api/v1/auth/me/notifications', async (route) => {
		if (route.request().method() !== 'PUT') return route.continue();
		const first = ++puts === 1;
		const response = await route.fetch();
		if (first) await secondDone;
		await route.fulfill({ response });
		if (!first) second();
	});
	const comments = push.getByRole('radiogroup', { name: 'Neue Kommentare · Push', exact: true });
	const replies = new Promise<void>((done) => {
		let seen = 0;
		page.on('response', (r) => {
			if (isPrefsPut(r.request()) && ++seen === 2) done();
		});
	});
	await comments.getByRole('radio', { name: 'Aus' }).click();
	await comments.getByRole('radio', { name: 'An' }).click();
	await replies;
	await frames(page);
	await expect(comments.getByRole('radio', { name: 'An' })).toHaveAttribute('aria-checked', 'true');
	await page.reload();
	await expect(comments.getByRole('radio', { name: 'An' })).toHaveAttribute('aria-checked', 'true');
});

test("a held group's rows stay focusable but do not change", async ({ page, owner }) => {
	const { mail, push } = await germanMember(page, owner);
	// Each toggle is named by its kind and its channel.
	await expect(
		mail.getByRole('radiogroup', { name: 'Neue Rezepte · Per Mail', exact: true })
	).toBeVisible();
	await push.getByRole('switch', { name: 'Die anderen · Push', exact: true }).click();
	const recipes = push.getByRole('radiogroup', { name: 'Neue Rezepte · Push', exact: true });
	const off = recipes.getByRole('radio', { name: 'Aus' });
	await expect(off).toHaveAttribute('aria-disabled', 'true');
	await expect(off).toHaveAttribute('aria-checked', 'false');
	let puts = 0;
	page.on('request', (r) => {
		if (isPrefsPut(r)) puts++;
	});
	await off.focus();
	await expect(off).toBeFocused();
	await page.keyboard.press('Space');
	await page.keyboard.press('Enter');
	// eslint-disable-next-line no-restricted-syntax -- a held row is aria-disabled; the click must land to prove it changes nothing
	await off.click({ force: true });
	// A row outside the held group saves: the page has handled every input
	// before it, so a save from the held row would have gone out first.
	const handled = page.waitForResponse((r) => isPrefsPut(r.request()));
	await push
		.getByRole('radiogroup', { name: 'Rezept oder Vorschläge geschrieben · Push', exact: true })
		.getByRole('radio', { name: 'Aus' })
		.click();
	await handled;
	await frames(page);
	expect(puts).toBe(1);
	await expect(off).toHaveAttribute('aria-checked', 'false');
	// Tab reaches the held rows too: from the switch into the first kind's toggle.
	await push.getByRole('switch', { name: 'Die anderen · Push', exact: true }).focus();
	await page.keyboard.press('Tab');
	await expect(
		push.getByRole('radiogroup', { name: 'Neue Kommentare · Push', exact: true }).locator(':focus')
	).toHaveCount(1);
});

/** Hands the page what the worker posts for a push: its listener takes the message at once. */
const postToast = (page: Page, data: unknown) =>
	page.evaluate((d) => {
		navigator.serviceWorker.dispatchEvent(new MessageEvent('message', { data: d }));
	}, data);

// The worker hands a push to a visible window with postMessage; the test
// dispatches that message itself, since Playwright's Chromium has no push
// service to send a real one.
test('a push in a visible window also shows as a toast that opens its page', async ({ page }) => {
	await page.clock.install();
	await page.goto('/settings/notifications');
	// The app's listener is up once it has rendered, not at the load event.
	await expect(page.getByRole('region', { name: 'Push', exact: true })).toBeVisible();
	await stopClock(page);
	// Not the worker's message, or a url leaving the app: no toast.
	await postToast(page, { type: 'other', title: 'Nope', body: '', url: '/', tag: 'x' });
	await postToast(page, {
		type: 'rezepte-push',
		title: 'Away',
		body: '',
		url: 'https://evil.example/',
		tag: 'x'
	});
	await postToast(page, {
		type: 'rezepte-push',
		title: 'Soup',
		body: '3 new comments',
		url: '/recipes/does-not-matter?tab=comments',
		tag: 'comment:r1'
	});
	const toast = page.locator('[data-sonner-toast]');
	await expectOnStoppedClock(page, toast);
	await expect(toast).toContainText('Soup');
	await expect(toast).toContainText('3 new comments');
	await toast.getByRole('button', { name: 'Open' }).click();
	await page.clock.resume();
	await expect(page).toHaveURL('/recipes/does-not-matter?tab=comments');
});

test("a toast's Open on the recipe already open shows the new comment", async ({ page }) => {
	await page.clock.install();
	const recipe = await createRecipe(page, { ...loadFixture(1), title: `Toast ${uniqueToken()}` });
	await page.goto(`/recipes/${recipe.slug}`);
	await expect(page.getByRole('heading', { name: recipe.title })).toBeVisible();
	const body = `Fresh comment ${uniqueToken()}`;
	await addDiaryEntry(page, recipe.id, body);
	await stopClock(page);
	await postToast(page, {
		type: 'rezepte-push',
		title: recipe.title,
		body: '1 new comment',
		url: `/recipes/${recipe.slug}?tab=comments`,
		tag: `comment:${recipe.id}`
	});
	const open = page.locator('[data-sonner-toast]').getByRole('button', { name: 'Open' });
	await expectOnStoppedClock(page, open);
	await open.click();
	await page.clock.resume();
	await expect(page.getByRole('tabpanel', { name: /^Comments/ }).getByText(body)).toBeVisible();
});

test('a later push under the same tag replaces its toast', async ({ page }) => {
	await page.clock.install();
	await page.goto('/settings/notifications');
	// The app's listener is up once it has rendered, not at the load event.
	await expect(page.getByRole('region', { name: 'Push', exact: true })).toBeVisible();
	await stopClock(page);
	const push = (body: string) =>
		postToast(page, { type: 'rezepte-push', title: 'Soup', body, url: '/', tag: 'comment:r9' });
	await push('1 new comment');
	const toast = page.locator('[data-sonner-toast]');
	await expectOnStoppedClock(page, toast);
	await expect(toast).toContainText('1 new comment');
	await push('2 new comments');
	await expectOnStoppedClock(page, toast.filter({ hasText: '2 new comments' }));
	await expect(toast).toHaveCount(1);
});
