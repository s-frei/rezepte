import type { Locator, Page } from '@playwright/test';
import type { UserAccount } from '../src/lib/api/users';
import {
	type Caller,
	createRecipe,
	createUser,
	devPassword,
	devPasswordNext,
	expect,
	frames,
	holdToasts,
	loadFixture,
	openDialog,
	type Refusal,
	search,
	setCover,
	signInAs,
	signInByForm,
	test,
	tinyPng,
	uniqueToken,
	uploadImage,
	visit
} from './helpers';

// Who a test runs as is what it is about: the own settings are `me`'s, an
// ordinary member; managing people is a new admin's; roles, names, new admins
// and the mail page are the owner's alone.

/** The people card. Toasts render as listitems too, but outside it, so its rows are the only listitems inside. */
function people(page: Page): Locator {
	return page.getByRole('region', { name: 'People', exact: true });
}

/** One person's row, matched on the login name, which the row always shows. */
function personRow(page: Page, username: string): Locator {
	return people(page)
		.getByRole('listitem')
		.filter({ has: page.getByText(username, { exact: true }) });
}

/**
 * Opens a person's page from their card, the one way to their account's
 * actions: the card is one link.
 */
async function openPerson(page: Page, username: string): Promise<void> {
	await personRow(page, username).getByRole('link').click();
	await expect(page).toHaveURL(`/settings/users/${username}`);
}

/** The login name of whoever `caller` acts as. */
async function usernameOf(caller: Caller): Promise<string> {
	return ((await (await caller.request.get('/api/v1/auth/me')).json()) as UserAccount).username;
}

/** Opens the own password dialog from its row on the profile page. */
async function openPasswordDialog(page: Page): Promise<Locator> {
	return openDialog(
		page,
		page.getByRole('button', { name: 'Change password', exact: true }),
		'Change password'
	);
}

test.beforeEach(({ page }) => holdToasts(page));

test(
	'a member changes the own password and logs in with it',
	{ tag: '@desktop-only' },
	async ({ page, me }) => {
		const { username } = me;
		await page.goto('/settings');
		await openPasswordDialog(page);
		await page.getByLabel('Current password', { exact: true }).fill(devPassword(username));
		await page.getByLabel('New password', { exact: true }).fill(devPasswordNext(username));
		await page
			.getByLabel('Repeat the new password', { exact: true })
			.fill(devPasswordNext(username));
		await page.getByRole('dialog').getByRole('button', { name: 'Save', exact: true }).click();
		// No toast; the dialog closes once the button has said Saved.
		await expect(page.getByRole('dialog')).toBeHidden();

		await page.context().clearCookies();
		await signInByForm(page, username, devPassword(username));
		await expect(page.getByRole('alert')).toContainText('That username or password is wrong');
		await signInByForm(page, username, devPasswordNext(username));
		await expect(page).toHaveURL('/');
	}
);

test(
	'a wrong current password shows an inline error',
	{ tag: '@desktop-only' },
	async ({ page, me }) => {
		const { username } = me;
		await page.goto('/settings');
		await openPasswordDialog(page);
		await page.getByLabel('Current password', { exact: true }).fill('definitely-wrong');
		await page.getByLabel('New password', { exact: true }).fill(devPasswordNext(username));
		await page
			.getByLabel('Repeat the new password', { exact: true })
			.fill(devPasswordNext(username));
		const save = page.getByRole('dialog').getByRole('button', { name: 'Save', exact: true });
		await save.click();
		await expect(page.getByText('The current password is wrong', { exact: true })).toBeVisible();
		// A refusal never turns the button red or green: it is Save again, the dialog stays.
		await expect(save).toBeVisible();
		await expect(save).toHaveClass(/\bbg-primary\b/);
		await expect(page.getByRole('dialog').getByRole('button', { name: 'Saved' })).toHaveCount(0);

		await test.step('a locked password change says to wait', async () => {
			// The lock itself is the service's (auth tests); here only what the dialog says to it.
			await page.route('**/api/v1/auth/me', (route) =>
				route.request().method() === 'PATCH'
					? route.fulfill({
							status: 429,
							headers: { 'Content-Type': 'application/problem+json', 'Retry-After': '60' },
							body: JSON.stringify({
								status: 429,
								errors: [{ code: 'rate_limited' }] satisfies Partial<Refusal>[]
							})
						})
					: route.fallback()
			);
			// Retyped: a field still marked wrong takes Save to itself, not to the server.
			await page.getByLabel('Current password', { exact: true }).fill('still-wrong');
			await save.click();
			await expect(
				page.getByText('Too many failed attempts. Wait a little, then try again.', { exact: true })
			).toBeVisible();
		});
	}
);

// huma words every 422 "validation failed"; a German reader gets the
// catalog's German instead, and the busy Save keeps the keyboard focus.
test(
	'a refused password change reads in German and keeps focus on Save',
	{ tag: '@desktop-only' },
	async ({ page, owner }) => {
		const username = `pwde${uniqueToken()}`;
		await createUser(owner, { username, locale: 'de' });
		await signInAs(page, username);
		await page.route('**/api/v1/auth/me', (route) =>
			route.request().method() !== 'PATCH'
				? route.continue()
				: route.fulfill({
						status: 422,
						contentType: 'application/problem+json',
						json: { title: 'Unprocessable Entity', status: 422, detail: 'validation failed' }
					})
		);
		await page.goto('/settings');
		const dialog = await openDialog(
			page,
			page.getByRole('button', { name: 'Passwort ändern', exact: true }),
			'Passwort ändern'
		);
		await dialog.getByLabel('Aktuelles Passwort').fill(devPassword(username));
		await dialog.getByLabel('Neues Passwort', { exact: true }).fill(devPasswordNext(username));
		await dialog.getByLabel('Neues Passwort wiederholen').fill(devPasswordNext(username));
		const save = dialog.getByRole('button', { name: 'Speichern', exact: true });
		await save.focus();
		await save.press('Enter');
		await expect(
			page.getByText('Passwort konnte nicht geändert werden.', { exact: true })
		).toBeVisible();
		await expect(page.locator('body')).not.toContainText('validation failed');
		await expect(save).toBeFocused();
	}
);

test(
	'fixing the first password field clears the mismatch too',
	{ tag: '@desktop-only' },
	async ({ page, me }) => {
		const { username } = me;
		await page.goto('/settings');
		await openPasswordDialog(page);
		await page.getByLabel('Current password', { exact: true }).fill(devPassword(username));
		const next = page.getByLabel('New password', { exact: true });
		const repeat = page.getByLabel('Repeat the new password', { exact: true });
		const save = page.getByRole('dialog').getByRole('button', { name: 'Save', exact: true });

		await test.step('the own password change refuses a new password typed differently twice', async () => {
			await next.fill(devPasswordNext(username));
			await repeat.fill(`${devPasswordNext(username)}x`);
			await save.click();
			await expect(page.getByText('The passwords do not match', { exact: true })).toBeVisible();
			await repeat.fill(devPasswordNext(username));
			await expect(repeat).not.toHaveAttribute('aria-invalid', 'true');
		});

		// The mismatch is about the pair, so retyping either half answers it.
		await test.step('fixing the first field clears it too', async () => {
			await next.fill(`${devPasswordNext(username)}x`);
			await save.click();
			await expect(repeat).toHaveAttribute('aria-invalid', 'true');
			await next.fill(devPasswordNext(username));
			await expect(repeat).not.toHaveAttribute('aria-invalid', 'true');
		});
	}
);

test(
	'the new password is rated as it is typed, and only advised on',
	{ tag: '@desktop-only' },
	async ({ page }) => {
		await page.goto('/settings');
		await openPasswordDialog(page);
		const next = page.getByLabel('New password', { exact: true });
		await next.fill('password1');
		await expect(page.getByText('Strength: very weak', { exact: true })).toBeVisible();
		await next.fill('tangerine-orbit-velvet-harbor-91');
		await expect(page.getByText('Strength: strong', { exact: true })).toBeVisible();
		await next.fill('');
		await expect(page.getByText(/^Strength:/)).toHaveCount(0);
	}
);

test('a member sees everyone, read-only', { tag: '@desktop-only' }, async ({ page, me, owner }) => {
	const { username: adminName } = await createUser(owner, { role: 'admin' });
	const ownerName = await usernameOf(owner);
	await page.goto('/settings/users');
	await expect(page).toHaveURL('/settings/users');

	// Everyone, grouped under their role: the owner, the admin and the member
	// themselves, each with the login name - who takes part, not only who
	// wrote a recipe. Owner first, then admins, then members.
	await expect(people(page).getByRole('heading', { level: 3 })).toHaveText([
		/^Owner/,
		/^Admins/,
		/^Members/
	]);
	await expect(people(page).getByRole('list', { name: 'Owner' })).toContainText(ownerName);
	await expect(people(page).getByRole('list', { name: 'Admins' })).toContainText(adminName);
	await expect(people(page).getByRole('list', { name: 'Members' })).toContainText(me.username);
	await expect(
		page.getByText('Everyone with an account here. Admins manage accounts.', { exact: true })
	).toBeVisible();

	// Nothing to act on: no way to add an account, and no card but the own
	// one leads anywhere. The one button a card keeps is its circle, which
	// only shows who that person is. The counts are there for everyone.
	await expect(page.getByRole('button', { name: 'Add account', exact: true })).toHaveCount(0);
	await expect(people(page).getByRole('button', { name: /^(?!About )/ })).toHaveCount(0);
	await expect(people(page).getByRole('button', { name: `About ${adminName}` })).toBeVisible();
	await expect(personRow(page, adminName)).toContainText('No shopping list');
	await expect(personRow(page, adminName)).toContainText('No meal plan');
	await expect(personRow(page, adminName)).toContainText('No recipes');
	await expect(
		page.getByText(/^You see how many shopping lists and meal plans someone has/)
	).toBeVisible();
	// An address and its state are an admin's business: not even the symbol.
	await expect(people(page)).not.toContainText('Address');

	await test.step('a member sees the list without links', async () => {
		await expect(personRow(page, ownerName)).toBeVisible();
		await expect(people(page).locator('a[href^="/settings/users/"]')).toHaveCount(0);
		await expect(people(page).getByRole('link')).toHaveCount(1);
	});
});

test.describe('as an admin', () => {
	test.use({ account: 'admin' });

	test('the own card leads to the profile page', { tag: '@desktop-only' }, async ({ page, me }) => {
		await page.goto('/settings/users');

		const own = personRow(page, me.username);
		await expect(own).toContainText('you');
		await expect(own.getByRole('link')).toHaveAttribute('href', '/settings');
		await own.getByRole('link').click();
		await expect(page).toHaveURL('/settings');
	});

	test(
		'a reset password has to be typed the same twice',
		{ tag: '@desktop-only' },
		async ({ page, owner }) => {
			const username = `u${uniqueToken()}`;
			await createUser(owner, { username });
			await page.goto(`/settings/users/${username}`);

			const dialog = await openDialog(
				page,
				page.getByRole('button', { name: `Reset ${username}’s password` }),
				`Reset ${username}’s password`
			);
			const repeat = dialog.getByLabel('Repeat the new password');

			await dialog.getByLabel('New password', { exact: true }).fill(devPasswordNext(username));
			await repeat.fill(`${devPasswordNext(username)}x`);
			await dialog.getByRole('button', { name: 'Reset', exact: true }).click();
			await expect(dialog.getByText('The passwords do not match')).toBeVisible();
			await expect(repeat).toHaveAttribute('aria-invalid', 'true');

			// The mismatch answered the last attempt; retyping the field clears it.
			await repeat.fill(devPasswordNext(username));
			await expect(repeat).not.toHaveAttribute('aria-invalid', 'true');

			await dialog.getByRole('button', { name: 'Reset', exact: true }).click();
			await expect(page.getByText('Password reset', { exact: true })).toBeVisible();
		}
	);

	test(
		'adding an account refuses a password typed differently twice',
		{ tag: '@desktop-only' },
		async ({ page }) => {
			const username = `u${uniqueToken()}`;
			await page.goto('/settings/users');

			const dialog = await openDialog(
				page,
				page.getByRole('button', { name: 'Add account', exact: true }),
				'Add account'
			);
			await dialog.getByRole('radio', { name: 'Set a password now' }).click();
			const repeat = dialog.getByLabel('Repeat the new password');
			await dialog.getByLabel('Username').fill(username);
			await dialog.getByLabel('Password', { exact: true }).fill(devPassword(username));
			await repeat.fill(`${devPassword(username)}x`);
			await dialog.getByRole('button', { name: 'Add', exact: true }).click();

			await expect(dialog.getByText('The passwords do not match')).toBeVisible();
			await repeat.fill(devPassword(username));
			await expect(repeat).not.toHaveAttribute('aria-invalid', 'true');
			await dialog.getByRole('button', { name: 'Add', exact: true }).click();
			await expect(people(page).getByRole('list', { name: 'Members' })).toContainText(username);
		}
	);

	test(
		'every field that sets a password says how long it has to be',
		{ tag: '@desktop-only' },
		async ({ page, owner }) => {
			const username = `u${uniqueToken()}`;
			await createUser(owner, { username });

			await page.goto('/settings');
			await openPasswordDialog(page);
			await expect(page.getByLabel('New password', { exact: true })).toHaveAccessibleDescription(
				'At least 8 characters'
			);

			await page.goto('/settings/users');
			await page.getByRole('button', { name: 'Add account', exact: true }).click();
			const add = page.getByRole('dialog', { name: 'Add account' });
			await add.getByRole('radio', { name: 'Set a password now' }).click();
			await expect(add.getByLabel('Password', { exact: true })).toHaveAccessibleDescription(
				'At least 8 characters'
			);
			await page.keyboard.press('Escape');
			await expect(add).toBeHidden();

			await page.goto(`/settings/users/${username}`);
			await page.getByRole('button', { name: `Reset ${username}’s password` }).click();
			await expect(
				page
					.getByRole('dialog', { name: `Reset ${username}’s password` })
					.getByLabel('New password', { exact: true })
			).toHaveAccessibleDescription('At least 8 characters');
		}
	);

	test(
		'a second admin cannot touch the instance owner',
		{ tag: '@desktop-only' },
		async ({ page, owner }) => {
			const ownerName = await usernameOf(owner);
			await page.goto('/settings/users');

			// The owner's card leads nowhere: there is nothing on it to act on. Its
			// circle still opens who the person is.
			await expect(people(page).getByRole('list', { name: 'Owner' })).toContainText(ownerName);
			const card = personRow(page, ownerName);
			await expect(card.getByRole('link')).toHaveCount(0);
			await expect(card.getByRole('button')).toHaveCount(1);
			await expect(card.getByText('Owner', { exact: true })).toBeVisible();
		}
	);

	test(
		'a plain admin manages a member but cannot change their role',
		{ tag: '@desktop-only' },
		async ({ page, owner }) => {
			const { username: other } = await createUser(owner, { role: 'admin' });
			const { username: member } = await createUser(owner, { color: 'sage' });
			await page.goto('/settings/users');

			// Another admin is the owner's to manage: their card leads nowhere.
			await expect(personRow(page, other).getByRole('link')).toHaveCount(0);
			// Changing a role is the owner's alone, so there is no role control -
			// while delete and reset stay this admin's to use.
			await openPerson(page, member);
			const head = page.getByRole('region', { name: member, exact: true });
			await expect(head.getByRole('heading', { name: member })).toBeVisible();
			await expect(page.getByRole('button', { name: `${member}’s role` })).toHaveCount(0);
			await expect(page.getByRole('button', { name: 'Delete account', exact: true })).toBeVisible();
			await expect(page.getByRole('button', { name: `Reset ${member}’s password` })).toBeVisible();
			await test.step('the head is read-only, the account is this admin’s to manage', async () => {
				await expect(head.getByRole('button', { name: /^(Add|Change) photo$/ })).toHaveCount(0);
				await expect(head.getByRole('button', { name: 'Change name' })).toHaveCount(0);
				await expect(head.getByRole('radiogroup')).toHaveCount(0);
				await expect(head.getByText('Sage', { exact: true })).toBeVisible();
				await expect(head.getByRole('button', { name: `Change ${member}’s email` })).toBeVisible();
				await expect(head.getByRole('button', { name: `Create link for ${member}` })).toBeVisible();
				await expect(head.getByRole('switch', { name: 'May share publicly' })).toBeVisible();
			});
		}
	);

	test('only the owner can hand out the admin role', { tag: '@desktop-only' }, async ({ page }) => {
		await page.goto('/settings/users');
		await page.getByRole('button', { name: 'Add account', exact: true }).click();
		// The dialog offers "Member" only.
		const dialog = page.getByRole('dialog');
		await expect(dialog.getByRole('radio', { name: 'Member' })).toBeVisible();
		await expect(dialog.getByRole('radio', { name: 'Admin' })).toHaveCount(0);
	});

	test(
		"an admin changes a member's address but not their name",
		{ tag: '@desktop-only' },
		async ({ page, owner }) => {
			const { username: member } = await createUser(owner);

			// Managing a member is administration and takes in their address;
			// renaming them is not, so an admin who is not the owner gets the
			// address row and a head without a pencil. The refusal underneath it has
			// no path through the UI and is covered by the Go handler test.
			await page.goto('/settings/users');
			await openPerson(page, member);
			await expect(page.getByRole('button', { name: 'Change name', exact: true })).toHaveCount(0);
			const head = page.getByRole('region', { name: member, exact: true });
			await expect(head.getByText('No address')).toBeVisible();
			await page.getByRole('button', { name: `Change ${member}’s email` }).click();
			const emailDialog = page.getByRole('dialog', { name: 'Email address' });
			await emailDialog.getByLabel('Email').fill(`${member}@example.com`);
			// Mail is on or off on the shared instance, depending on which file ran first.
			await emailDialog.getByRole('button', { name: /^Save( and send mail)?$/ }).click();
			await expect(emailDialog).toBeHidden();
			// The new address is unconfirmed at once, on the page and on the card,
			// without a reload.
			await expect(head.getByText(`${member}@example.com`)).toBeVisible();
			await expect(page.getByText('unconfirmed', { exact: true })).toBeVisible();
			await page.goBack();
			await expect(personRow(page, member)).toContainText('Address not confirmed yet');
		}
	);

	test(
		'the add-account dialog names who already wears the picked color',
		{ tag: '@desktop-only' },
		async ({ page, owner }) => {
			const username = `f${uniqueToken()}`;
			// Unique, because every test shares one database: other people may wear
			// rose too, so the visible line may count Finn among "N more". The
			// screen-reader list names everyone in full.
			const displayName = `Finn Fenchel ${username}`;
			await createUser(owner, { username, displayName, color: 'rose' });
			await page.goto('/settings/users');
			await page.getByRole('button', { name: 'Add account', exact: true }).click();

			const dialog = page.getByRole('dialog', { name: 'Add account' });
			await dialog.getByRole('radio', { name: 'Rose' }).click();
			await expect(
				dialog.getByRole('radiogroup', { name: 'Color', exact: true })
			).toHaveAccessibleDescription(new RegExp(`Rose.*also .*${displayName}`));
			await expect(dialog).toContainText('also ');
			await expect(dialog).toContainText('Sharing a color is fine.');
		}
	);

	test(
		'every field that sets an address says what its mail is for, on request',
		{ tag: '@desktop-only' },
		async ({ page }) => {
			await page.goto('/settings/users');
			const add = await openDialog(
				page,
				page.getByRole('button', { name: 'Add account', exact: true }),
				'Add account'
			);
			const confirmLine = add.getByText('A link to confirm the address', { exact: true });
			await expect(confirmLine).toBeHidden();
			await add.getByText('What it’s used for', { exact: true }).click();
			await expect(confirmLine).toBeVisible();
			await add.getByRole('button', { name: 'Cancel' }).click();
			await expect(add).toBeHidden();

			await page.goto('/settings');
			const own = await openDialog(
				page,
				page.getByRole('button', { name: 'Change email', exact: true }),
				'Email address'
			);
			await own.getByText('What it’s used for', { exact: true }).click();
			await expect(own.getByText('A link to confirm the address', { exact: true })).toBeVisible();
		}
	);

	test(
		'the add-account dialog fits a short phone screen and scrolls',
		{ tag: '@desktop-only' },
		async ({ page }) => {
			// 360 wide, as docs/memory's verify-ui asks for, and short enough to
			// stand for a phone with its browser bar and keyboard up: the form is
			// taller than that, so it must scroll inside the dialog instead of
			// pushing its title and its buttons off the screen.
			await page.setViewportSize({ width: 360, height: 560 });
			await page.goto('/settings/users');
			await page.getByRole('button', { name: 'Add account', exact: true }).click();

			const dialog = page.getByRole('dialog');
			// Measured against the box of the nearest scroller, or the viewport:
			// toBeInViewport counts an element its scroller clips as in view.
			const shown = (el: Locator) =>
				el.evaluate((node) => {
					let scroller = node.parentElement;
					while (scroller && !/auto|scroll/.test(getComputedStyle(scroller).overflowY))
						scroller = scroller.parentElement;
					const box = scroller?.getBoundingClientRect() ?? { top: 0, bottom: innerHeight };
					const rect = node.getBoundingClientRect();
					return rect.top >= box.top - 1 && rect.bottom <= box.bottom + 1;
				});
			await expect
				.poll(() => shown(dialog.getByRole('heading', { name: 'Add account' })))
				.toBe(true);
			// Polled: at this width it is a bottom sheet, flying in from below.
			await expect.poll(async () => (await dialog.boundingBox())!.y).toBeGreaterThanOrEqual(0);
			await expect
				.poll(async () => {
					const box = (await dialog.boundingBox())!;
					return box.y + box.height;
				})
				.toBeLessThanOrEqual(560);

			const submit = dialog.getByRole('button', { name: 'Add', exact: true });
			await submit.scrollIntoViewIfNeeded();
			await expect.poll(() => shown(submit)).toBe(true);
		}
	);
});

test(
	'the card shows the four newest covers, newest first, and no recipes calmly',
	{ tag: '@desktop-only' },
	async ({ page, me, owner }) => {
		const cook = me.username;
		const { username: idle } = await createUser(owner);
		const fixture = loadFixture(0);
		for (const n of [1, 2, 3, 4, 5]) {
			fixture.title = `Dish ${n} ${cook}`;
			const recipe = await createRecipe(page, fixture);
			if (n === 5)
				await setCover(page, recipe.id, (await uploadImage(page, recipe.id, tinyPng())).id);
		}
		await page.goto('/settings/users');

		const row = personRow(page, cook);
		const thumbs = row.locator('[data-thumb]');
		await expect(thumbs).toHaveCount(4);
		// The newest has a photo, an image the title beside it names.
		await expect(thumbs.first()).toHaveAttribute('alt', '');
		await expect(row).toContainText(`Dish 5 ${cook}`);
		await expect(row).toContainText('The newest of 5 recipes');
		await expect(personRow(page, idle)).toContainText('No recipes yet');
		await expect(personRow(page, idle).locator('[data-thumb]')).toHaveCount(0);
	}
);

/** A member of the test's own, open on their settings page; answers the card. */
async function openMember(page: Page, owner: Caller) {
	const username = `u${uniqueToken()}`;
	await createUser(owner, { username });
	await page.goto(`/settings/users/${username}`);
	return { username, card: page.getByRole('region', { name: username, exact: true }) };
}

test.describe('as the owner', () => {
	test.use({ account: 'owner' });

	test(
		"the owner reads a member's counts on the card and the rest on their page",
		{ tag: '@desktop-only' },
		async ({ page, me, owner }) => {
			const username = `d${uniqueToken()}`;
			await createUser(owner, { username, email: `${username}@example.com` });
			await signInAs(page, username);
			const fixture = loadFixture(0);
			fixture.title = `Soup ${username}`;
			await createRecipe(page, fixture);
			// The personal plan, made on first use, is everyone's and not counted.
			expect((await page.request.get('/api/v1/meal-plans')).ok()).toBe(true);
			const made = await page.request.post('/api/v1/meal-plans', { data: { name: 'Week' } });
			expect(made.ok(), await made.text()).toBe(true);
			await signInAs(page, me.username);
			await page.goto('/settings/users');

			const row = personRow(page, username);
			await expect(row).toContainText('No shopping list');
			await expect(row).toContainText('1 meal plan');
			// The newest recipe's cover and title, and how many there are.
			await expect(row.locator('[data-thumb]')).toHaveCount(1);
			await expect(row).toContainText(`Soup ${username}`);
			await expect(row).toContainText('So far the only recipe');
			// The whole card is one link to the person's page, with no controls inside.
			await expect(row.getByRole('link')).toHaveCount(1);
			await expect(row.getByRole('link')).toHaveAttribute('href', `/settings/users/${username}`);
			await expect(row.getByRole('button')).toHaveCount(0);
			await expect(row.getByRole('combobox')).toHaveCount(0);
			await openPerson(page, username);
			const card = page.getByRole('region', { name: username, exact: true });
			await expect(card.getByText(`${username}@example.com`)).toBeVisible();
			const overview = card.getByRole('group', { name: 'Overview' });
			await expect(overview).toContainText('1 recipe');
			await expect(overview).toContainText(`latest “Soup ${username}”`);
			await expect(overview).toContainText('No shopping list');
			await expect(overview).toContainText('1 meal plan');
			await expect(card.getByRole('button', { name: `${username}’s role` })).toBeVisible();
		}
	);

	test(
		'the owner creates a user with a password and opens their page',
		{ tag: '@desktop-only' },
		async ({ page }) => {
			const username = `u${uniqueToken()}`;
			await page.goto('/settings/users');

			const dialog = await openDialog(
				page,
				page.getByRole('button', { name: 'Add account', exact: true })
			);
			await dialog.getByLabel('Username').fill(username);
			// "Send a setup link" is the default mode; this test wants the old
			// admin-hands-over-a-password form.
			await dialog.getByRole('radio', { name: 'Set a password now' }).click();
			await dialog.getByLabel('Password', { exact: true }).fill(devPassword(username));
			await dialog.getByLabel('Repeat the new password').fill(devPassword(username));
			await dialog.getByRole('radio', { name: /Member/ }).click();
			await dialog.getByRole('button', { name: 'Add', exact: true }).click();
			await expect(people(page).getByRole('list', { name: 'Members' })).toContainText(username);
			await openPerson(page, username);
		}
	);

	test('the owner makes a member an admin', { tag: '@desktop-only' }, async ({ page, owner }) => {
		const { username, card } = await openMember(page, owner);
		// The role is a select on the person's page - Bits UI renders its
		// trigger as a plain <button> named "<name>'s role".
		await card.getByRole('button', { name: `${username}’s role` }).click();
		await page.getByRole('option', { name: 'Admin', exact: true }).click();
		await expect(page.getByText(`${username} is now Admin`)).toBeVisible();
		await expect(card.getByRole('button', { name: `${username}’s role` })).toBeFocused();
	});

	test(
		'the owner resets a member’s password',
		{ tag: '@desktop-only' },
		async ({ page, owner }) => {
			const { username, card } = await openMember(page, owner);
			const reset = await openDialog(
				page,
				card.getByRole('button', { name: `Reset ${username}’s password` }),
				`Reset ${username}’s password`
			);
			await reset.getByLabel('New password', { exact: true }).fill(devPasswordNext(username));
			await reset.getByLabel('Repeat the new password').fill(devPasswordNext(username));
			await reset.getByRole('button', { name: 'Reset', exact: true }).click();
			await expect(page.getByText('Password reset', { exact: true })).toBeVisible();
		}
	);

	test('the owner deletes a user', { tag: '@desktop-only' }, async ({ page, owner }) => {
		const { username, card } = await openMember(page, owner);
		await card.getByRole('button', { name: 'Delete account', exact: true }).click();
		const confirm = page.getByRole('dialog', { name: 'Delete account?' });
		// What happens to the data sits closed under the question until asked for.
		const recipes = confirm.getByText('Recipes and collections: go to you', { exact: true });
		await expect(recipes).toBeHidden();
		await confirm.getByText('What happens on delete?', { exact: true }).click();
		await expect(recipes).toBeVisible();
		await confirm.getByRole('button', { name: 'Delete' }).click();
		await expect(page).toHaveURL('/settings/users');
		// The list has loaded once the owner's group shows: the only group every
		// instance has. The Admins group exists only while some other test holds
		// an admin, since a role nobody holds gets no group.
		await expect(people(page).getByRole('list', { name: 'Owner' })).toBeVisible();
		await expect(personRow(page, username)).toHaveCount(0);
	});

	test(
		'a role change is undone from its toast',
		{ tag: '@desktop-only' },
		async ({ page, owner }) => {
			const username = `r${uniqueToken()}`;
			await createUser(owner, { username });
			await page.goto('/settings/users');

			await openPerson(page, username);
			await page.getByRole('button', { name: `${username}’s role` }).click();
			await page.getByRole('option', { name: 'Admin', exact: true }).click();
			await expect(page.getByText(`${username} is now Admin`)).toBeVisible();
			const head = page.getByRole('region', { name: username, exact: true });
			await expect(head.getByText(`Admin, signs in as ${username}`)).toBeVisible();

			await page.getByRole('button', { name: 'Undo', exact: true }).click();
			await expect(page.getByText(`${username} is now Member`)).toBeVisible();
			await expect(head.getByText(`Member, signs in as ${username}`)).toBeVisible();
			await page
				.getByRole('navigation', { name: 'Path' })
				.getByRole('link', { name: 'People' })
				.click();
			await expect(people(page).getByRole('list', { name: 'Members' })).toContainText(username);
		}
	);

	test(
		'the people page does not shift its cards down as the people load',
		{ tag: '@desktop-only' },
		async ({ page, owner }) => {
			await page.addInitScript(() => {
				const w = window as unknown as { shift: number };
				w.shift = 0;
				new PerformanceObserver((list) => {
					for (const entry of list.getEntries() as (PerformanceEntry & {
						value: number;
						hadRecentInput: boolean;
					})[])
						if (!entry.hadRecentInput) w.shift += entry.value;
				}).observe({ type: 'layout-shift', buffered: true });
			});
			// A member of its own: the last group's row, so the whole list has loaded.
			const member = `z${uniqueToken()}`;
			await createUser(owner, { username: member });
			await page.goto('/settings/users');
			await expect(personRow(page, member)).toBeVisible();
			await expect(
				page.getByRole('heading', { name: 'Public sharing', exact: true })
			).toBeVisible();
			await frames(page);
			const shift = await page.evaluate(() => (window as unknown as { shift: number }).shift);
			expect(shift).toBeLessThan(0.01);
		}
	);

	test(
		'the owner renames and recolors a member',
		{ tag: '@desktop-only' },
		async ({ page, owner }) => {
			const token = uniqueToken();
			const member = `ren${token}`;
			const displayName = `Renamed ${token}`;
			// Not teal, so picking Teal below is a change whatever the least worn color is.
			await createUser(owner, { username: member, color: 'rose' });
			await page.goto('/settings/users');
			await openPerson(page, member);
			await page.getByRole('button', { name: 'Change name', exact: true }).click();
			await page.getByLabel('Display name', { exact: true }).fill(displayName);
			await page.getByRole('button', { name: 'Save', exact: true }).click();
			// The head and the trail take the new name.
			await expect(
				page
					.getByRole('region', { name: displayName, exact: true })
					.getByRole('heading', { name: displayName })
			).toBeVisible();
			await expect(page.getByRole('navigation', { name: 'Path' })).toContainText(displayName);
			// The color is saved 400ms after the last pick; wait for that write
			// instead of racing the toast's own timeout on a loaded machine.
			const saved = page.waitForResponse(
				(r) => r.request().method() === 'PATCH' && r.url().includes('/api/v1/users/')
			);
			await page.getByRole('radio', { name: 'Teal' }).click();
			expect((await saved).ok()).toBe(true);
			await expect(page.getByText(`${displayName} now wears Teal`)).toBeVisible();
			await page.goBack();
			const row = personRow(page, member);
			await expect(row).toContainText(displayName);
			await expect(row.locator('span.size-9')).toHaveClass(/bg-user-teal/);
		}
	);

	// The running head is the phone layout only.
	test(
		'a phone reaches the settings pages and sign-out through the contents sheet',
		{
			tag: '@mobile-only'
		},
		async ({ page }) => {
			await page.goto('/settings');

			await page.getByRole('button', { name: 'Profile, open contents', exact: true }).click();
			const sheet = page.getByRole('dialog', { name: 'Contents' });
			await expect(sheet.getByRole('link')).toHaveText([
				'Profile',
				'Notifications',
				'Shared links',
				'API',
				'People',
				'Email',
				'Sign-in',
				'AI',
				'Import & export'
			]);
			await expect(sheet.getByRole('link', { name: 'Profile' })).toHaveAttribute(
				'aria-current',
				'page'
			);

			await sheet.getByRole('link', { name: 'API' }).click();
			await expect(page).toHaveURL('/settings/api');
			await expect(sheet).toBeHidden();

			await page.getByRole('button', { name: 'API, open contents', exact: true }).click();
			await sheet.getByRole('button', { name: 'Sign out' }).click();
			await expect(page).toHaveURL(/\/login/);
		}
	);

	// Answered here like the test above: a refused configuration reads in the
	// catalog's words, while a failed delivery keeps the mail server's reply.
	test(
		'mail shows catalog copy for a refused setup and the server reply for a failed send',
		{ tag: '@desktop-only' },
		async ({ page }) => {
			const problem = (status: number, detail: string) => ({
				status,
				contentType: 'application/problem+json',
				json: { title: 'Error', status, detail }
			});
			await page.route('**/api/v1/settings/mail', (route) =>
				route.request().method() === 'GET'
					? route.fulfill({
							json: {
								source: 'settings',
								host: 'mail.example.org',
								port: 587,
								security: 'none',
								username: 'rezepte',
								passwordSet: true,
								from: 'rezepte@example.org',
								fromName: '',
								publicUrlMissing: false
							}
						})
					: route.fulfill(
							problem(422, 'invalid mail configuration: credentials need starttls or tls')
						)
			);
			await page.route('**/api/v1/settings/mail/test', (route) =>
				route.fulfill(problem(502, 'send mail: 535 5.7.8 authentication failed'))
			);
			await page.goto('/settings/mail');
			const card = page.getByRole('region', { name: 'Email', exact: true });
			await card.getByLabel('Send a test mail to').fill('owner@example.org');
			await card.getByLabel('Send a test mail to').press('Enter');
			await expect(card.getByRole('alert')).toHaveText(
				'send mail: 535 5.7.8 authentication failed'
			);

			await card.getByRole('button', { name: 'Edit' }).click();
			const dialog = page.getByRole('dialog', { name: 'Set up mail' });
			await dialog.getByRole('button', { name: 'Save', exact: true }).click();
			await expect(dialog.getByRole('alert')).toHaveText(
				/^Rezepte cannot send with these settings/
			);
		}
	);

	test(
		'mail card stacks left-aligned on a 320px phone',
		{ tag: '@desktop-only' },
		async ({ page }) => {
			// A configured card with a sender too long for one line, answered here
			// rather than saved: mail is instance-wide, and mail.test.ts owns it.
			await page.route('**/api/v1/settings/mail', (route) =>
				route.request().method() === 'GET'
					? route.fulfill({
							json: {
								source: 'settings',
								host: 'mail.example.org',
								port: 587,
								security: 'starttls',
								username: 'rezepte',
								passwordSet: true,
								from: 'notifications.for.the.family.kitchen@rezepte.example.org',
								fromName: '',
								publicUrlMissing: false
							}
						})
					: route.continue()
			);
			await page.setViewportSize({ width: 320, height: 700 });
			await page.goto('/settings/mail');
			const values = page.getByRole('region', { name: 'Email', exact: true }).locator('dd');
			await expect(values).toHaveCount(3);
			await expect
				.poll(() =>
					values.evaluateAll((dds) =>
						dds.map((dd) => ({
							align: getComputedStyle(dd).textAlign,
							fits: dd.scrollWidth <= dd.clientWidth
						}))
					)
				)
				.toEqual(Array(3).fill({ align: 'left', fits: true }));

			// The address wraps where it reads well, before "@" or ".", never inside
			// a label: every line after the first starts with one of the two.
			const lineStarts = () =>
				values.first().evaluate((dd) => {
					const starts: string[] = [];
					const walker = document.createTreeWalker(dd, NodeFilter.SHOW_TEXT);
					let top: number | null = null;
					for (let node = walker.nextNode(); node; node = walker.nextNode()) {
						const text = node.textContent ?? '';
						for (let i = 0; i < text.length; i++) {
							const range = document.createRange();
							range.setStart(node, i);
							range.setEnd(node, i + 1);
							const rect = range.getBoundingClientRect();
							if (!rect.height || !text[i].trim()) continue;
							if (top !== null && rect.top > top + 2) starts.push(text[i]);
							top = rect.top;
						}
					}
					return starts;
				});
			await expect
				.poll(lineStarts)
				.toEqual(expect.arrayContaining([expect.stringMatching(/^[@.]$/)]));
			await expect
				.poll(async () => (await lineStarts()).filter((c) => c !== '@' && c !== '.'))
				.toEqual([]);
		}
	);
});

test(
	'the command palette opens with Ctrl+K and jumps to a recipe',
	{ tag: '@desktop-only' },
	async ({ page }) => {
		const token = uniqueToken();
		await visit(page, '/');
		const fixture = loadFixture(3);
		fixture.title = `Fish and Chips ${token}`;
		const recipe = await createRecipe(page, fixture);

		await page.keyboard.press('Control+k');
		const dialog = page.getByRole('dialog', { name: 'Command palette' });
		await expect(dialog).toBeVisible();
		await dialog.getByRole('combobox').fill(token);
		await dialog.getByRole('option', { name: fixture.title }).click();
		await expect(page).toHaveURL(`/recipes/${recipe.slug}`);
		await expect(dialog).toHaveCount(0);
	}
);

// Each result says why it is one: the hit marked in the title, or a line
// per field the title does not show (recipe.Match).
test(
	'the palette shows what each recipe was found by',
	{ tag: '@desktop-only' },
	async ({ page }) => {
		const word = `${uniqueToken()}crumb`;
		await visit(page, '/');
		const base = loadFixture(1);
		await createRecipe(page, { ...base, title: `Pie ${word}` });
		await createRecipe(page, {
			...base,
			title: 'Ingredient pie',
			description: '',
			steps: [],
			ingredientGroups: [
				{
					name: null,
					ingredients: [{ quantity: null, unit: null, name: `Fresh ${word}s`, note: null }]
				}
			]
		});

		await page.keyboard.press('Control+k');
		const dialog = page.getByRole('dialog', { name: 'Command palette' });
		await dialog.getByRole('combobox').fill(word);
		const titled = dialog.getByRole('option', { name: `Pie ${word}` });
		await expect(titled.locator('b')).toHaveText(word);
		const found = dialog.getByRole('option', { name: /^Ingredient pie/ });
		await expect(found).toContainText(`Ingredient: · Fresh ${word}s`);
		await expect(found.locator('b')).toHaveText(word);
	}
);

test(
	'the palette stays open while the overview finishes loading',
	{ tag: '@desktop-only' },
	async ({ page }) => {
		const token = uniqueToken();
		const fixture = loadFixture(3);
		fixture.title = `Slow list ${token}`;
		await createRecipe(page, fixture);

		// The overview's list answers only after the palette is open; the
		// palette's own search (`limit=8`) goes through.
		let release = () => {};
		const released = new Promise<void>((resolve) => (release = resolve));
		let arrived = () => {};
		const held = new Promise<void>((resolve) => (arrived = resolve));
		await page.route(/\/api\/v1\/recipes(\?(?!.*\blimit=)|$)/, async (route) => {
			arrived();
			await released;
			await route.continue();
		});
		await page.goto('/');
		await held;
		await page.keyboard.press('Control+k');
		const dialog = page.getByRole('dialog', { name: 'Command palette' });
		await expect(dialog).toBeVisible();

		const listed = page.waitForResponse(
			(response) =>
				new URL(response.url()).pathname === '/api/v1/recipes' &&
				!new URL(response.url()).searchParams.has('limit')
		);
		release();
		await listed;
		await dialog.getByRole('combobox').fill(token);
		await expect(dialog.getByRole('option', { name: fixture.title })).toBeVisible();
	}
);

test(
	'the palette stays open when a search it interrupted lands',
	{ tag: '@desktop-only' },
	async ({ page }) => {
		await visit(page, '/');
		// The search's list answers only after the palette is open, and its URL
		// differs from the one the palette opened over.
		let release = () => {};
		const released = new Promise<void>((resolve) => (release = resolve));
		let arrived = () => {};
		const held = new Promise<void>((resolve) => (arrived = resolve));
		await page.route(/\/api\/v1\/recipes\?(.*&)?q=soup(&|$)/, async (route) => {
			arrived();
			await released;
			await route.continue();
		});
		await page.getByRole('combobox', { name: 'Search recipes' }).fill('soup');
		await page.keyboard.press('Enter');
		await held;
		await page.keyboard.press('Control+k');
		const dialog = page.getByRole('dialog', { name: 'Command palette' });
		await expect(dialog).toBeVisible();

		const landed = page.waitForResponse((r) => new URL(r.url()).searchParams.get('q') === 'soup');
		release();
		await landed;
		await expect(page).toHaveURL(/q=soup/);
		// Still there to type into once the search has landed.
		await dialog.getByRole('combobox').fill('settings');
		await expect(dialog.getByRole('option').first()).toBeVisible();
	}
);

test(
	'a member renames themselves and picks a color, and their cards follow',
	{ tag: '@desktop-only' },
	async ({ page, owner }) => {
		const token = uniqueToken();
		const username = `col${token}`;
		// The token rides along in the display name as well: both projects run
		// this test against the same database, so two accounts would otherwise
		// answer to "Added by Sam".
		const displayName = `Sam ${token}`;
		await createUser(owner, { username, color: 'amber' });

		await signInAs(page, username);
		await createRecipe(page, { ...loadFixture(0), title: `Color test ${token}` });

		await page.goto('/settings');
		// The pencil turns the name into a field in place.
		await page.getByRole('button', { name: 'Change name', exact: true }).click();
		await page.getByLabel('Display name', { exact: true }).fill(displayName);
		await page.getByRole('button', { name: 'Save', exact: true }).click();
		await expect(page.getByRole('heading', { name: displayName, level: 2 })).toBeVisible();

		// Picking a swatch is the save, after a short debounce; the band follows
		// the pick at once, so the round trip is read off the request instead.
		const saved = page.waitForResponse(
			(r) => r.url().endsWith('/api/v1/auth/me/profile') && r.request().method() === 'PATCH'
		);
		await page.getByRole('radio', { name: 'Sage' }).click();
		expect((await saved).ok()).toBe(true);

		// The recipe was written before the rename, and its card carries the name
		// and the color the account holds now: both are joined from `users` on
		// every read rather than copied onto the recipe.
		await page.goto('/');
		await search(page, token);
		const circle = page.getByLabel(`Added by ${displayName}`).locator('span').first();
		await expect(circle).toHaveClass(/bg-user-sage/);
		await expect(circle).toHaveText('S');
	}
);

test('plan dates can be switched off', { tag: '@desktop-only' }, async ({ page }) => {
	await page.goto('/settings');
	const toggle = page.getByRole('switch', { name: 'Plan dates on recipes' });
	await expect(toggle).toBeChecked();
	const saved = page.waitForResponse(
		(r) => r.url().endsWith('/api/v1/auth/me/profile') && r.request().method() === 'PATCH'
	);
	await toggle.click();
	expect((await saved).ok()).toBe(true);
	await expect(toggle).not.toBeChecked();

	await page.reload();
	await expect(page.getByRole('switch', { name: 'Plan dates on recipes' })).not.toBeChecked();

	// The hint describes the switch, and a failed write snaps back.
	const off = page.getByRole('switch', { name: 'Plan dates on recipes' });
	await expect(off).toHaveAccessibleDescription('Shows on a recipe when it is in your plans');
	await page.route('**/api/v1/auth/me/profile', (route) => route.fulfill({ status: 500 }));
	await off.click();
	await expect(page.getByText('Profile could not be saved.', { exact: true })).toBeVisible();
	await expect(off).not.toBeChecked();
	await page.unrouteAll();
});

test(
	'the profile page shows who else wears the own color',
	{ tag: '@desktop-only' },
	async ({ page, owner }) => {
		const token = uniqueToken();
		const member = `amb${token}`;
		await createUser(owner, { username: member, color: 'amber' });
		// Unique, because every test shares one database: others may wear amber
		// too, so the visible line may count Sofia among "N more". The
		// screen-reader list names everyone in full.
		const sofia = `Sofia Safran ${token}`;
		await createUser(owner, {
			username: `sof${token}`,
			role: 'user',
			displayName: sofia,
			color: 'amber'
		});

		await signInAs(page, member);
		await page.goto('/settings');
		await expect(
			page.getByRole('radiogroup', { name: 'Color', exact: true })
		).toHaveAccessibleDescription(new RegExp(`Amber.*also .*${sofia}`));
		await expect(page.getByText(/^Amber.*Sharing a color is fine\.$/)).toBeVisible();
	}
);

test(
	'a 64-character display name fits the profile head on a 320px phone',
	{ tag: '@desktop-only' },
	async ({ page, owner }) => {
		const username = `long${uniqueToken()}`;
		const displayName = 'Konstantin '.repeat(6).slice(0, 64);
		await createUser(owner, { username, displayName });
		await page.setViewportSize({ width: 320, height: 780 });
		await signInAs(page, username);
		await page.goto('/settings');

		await expect(page.getByRole('heading', { name: displayName.trim(), level: 2 })).toBeVisible();
		await expect(page.getByRole('button', { name: 'Change name', exact: true })).toBeInViewport();
		await expect
			.poll(() => page.evaluate(() => document.documentElement.scrollWidth))
			.toBeLessThanOrEqual(320);
	}
);

test(
	'the e-mail row says when there is no address and offers a send for an unconfirmed one',
	{ tag: '@desktop-only' },
	async ({ page, owner }) => {
		const unconfirmed = `unc${uniqueToken()}`;
		await createUser(owner, {
			username: unconfirmed,
			role: 'user',
			email: `${unconfirmed}@example.com`
		});

		await page.goto('/settings');
		const account = page.getByRole('group', { name: 'Your account', exact: true });
		await expect(account.getByText('none', { exact: true })).toBeVisible();

		await signInAs(page, unconfirmed);
		// Mail is on or off on the shared instance; the row offers a send only
		// while it is on, so it is on here, and the send itself is answered here.
		await page.route('**/api/v1/settings', async (route) => {
			if (route.request().method() !== 'GET') return route.continue();
			const response = await route.fetch();
			return route.fulfill({ response, json: { ...(await response.json()), mailEnabled: true } });
		});
		let resent = false;
		await page.route('**/api/v1/auth/me/email/confirmation', (route) => {
			resent = true;
			return route.fulfill({ status: 204 });
		});
		await page.goto('/settings');
		await expect(account.getByText(`${unconfirmed}@example.com`, { exact: true })).toBeVisible();
		await expect(account.getByText('unconfirmed', { exact: true })).toBeVisible();
		// With mail on the account was created with a confirmation already out
		// ("Send again"); with it off, none went ("Send").
		await account.getByRole('button', { name: /^(Send|Send again)$/ }).click();
		await expect(
			page.getByText(`Confirmation mail on its way to ${unconfirmed}@example.com`)
		).toBeVisible();
		expect(resent).toBe(true);
	}
);

test(
	'the settings page links to the user guide in a new tab',
	{ tag: '@desktop-only' },
	async ({ page }) => {
		await page.goto('/settings');
		const help = page.getByRole('link', { name: /^Help & guide/ });
		await expect(help).toBeVisible();
		await expect(help).toHaveAttribute('href', 'https://getrezepte.app/guide/');
		await expect(help).toHaveAttribute('target', '_blank');

		await test.step('the settings page says which Rezepte runs and where it comes from', async () => {
			const about = page.getByRole('region', { name: 'About Rezepte', exact: true });
			await expect(about).toContainText(/Version \S+/);
			await expect(about.getByRole('link', { name: /Source code/ })).toHaveAttribute(
				'href',
				'https://github.com/s-frei/rezepte'
			);
			await expect(about.getByRole('link', { name: /Changelog/ })).toHaveAttribute(
				'href',
				'https://getrezepte.app/changelog/'
			);
		});
	}
);

// The account menu is the desktop top bar; a phone has the You sheet.
test(
	'the account menu switches the theme and stays open',
	{ tag: '@desktop-only' },
	async ({ page }) => {
		await visit(page, '/');

		await page.getByRole('button', { name: 'Account menu', exact: true }).click();
		const menu = page.getByRole('menu');
		const theme = menu.getByRole('group', { name: 'Appearance' });
		await expect(theme.getByRole('menuitemradio', { name: 'System' })).toHaveAttribute(
			'aria-checked',
			'true'
		);

		await theme.getByRole('menuitemradio', { name: 'Dark' }).click();
		await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
		await expect(menu).toBeVisible();

		await theme.getByRole('menuitemradio', { name: 'System' }).click();
		await expect(page.locator('html')).not.toHaveAttribute('data-theme');
	}
);

// The menu sits in the top bar, which every page keeps, so nothing closed it
// when the back button left the page under it.
test('the account menu closes with the back button', { tag: '@desktop-only' }, async ({ page }) => {
	await visit(page, '/');
	const menuButton = page.getByRole('button', { name: 'Account menu', exact: true });
	await menuButton.click();
	await page.getByRole('menuitem', { name: 'Settings' }).click();
	await expect(page).toHaveURL('/settings');

	await menuButton.click();
	await expect(page.getByRole('menu')).toBeVisible();
	await page.goBack();
	await expect(page).toHaveURL('/');
	await expect(page.getByRole('menu')).toHaveCount(0);
});
