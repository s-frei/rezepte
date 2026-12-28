import type { APIRequestContext, BrowserContext, Locator, Page } from '@playwright/test';
import type { UserAccount } from '../src/lib/api/users';
import {
	addDiaryEntry,
	type Caller,
	createRecipe,
	createUser,
	devPassword,
	devPasswordNext,
	expect,
	holdToasts,
	loadFixture,
	MAIL,
	openDialog,
	openLoginSheet,
	requireService,
	SIGNED_OUT,
	signInAs,
	signInByForm,
	test,
	uniqueToken
} from './helpers';
import {
	latestMailTo,
	linkIn,
	mailCountTo,
	mailpitSmtpHost,
	mailpitSmtpPort,
	mailpitUrl,
	setupLinkIn
} from './mailpit';

// Mail is instance-wide, so this file owns it and runs serially on the
// desktop project only (playwright.config.ts), like oidc.test.ts with its
// shared Dex accounts. Each test starts with Mailpit stored as the mail
// server and leaves the settings as it found them.
test.describe.configure({ mode: 'serial' });

type MailSettings = {
	source: 'env' | 'settings' | 'none';
	host: string;
	port: number;
	security: string;
	username: string;
	from: string;
	fromName: string;
};

// The mail settings the test found, put back after it.
let found: MailSettings | undefined;

test.beforeEach(async ({ page, owner }) => {
	await holdToasts(page);
	requireService(!!mailpitUrl, 'Mailpit (mise run mail:up)');
	found = await (await owner.request.get('/api/v1/settings/mail')).json();
	const put = await owner.request.put('/api/v1/settings/mail', {
		data: {
			host: mailpitSmtpHost,
			port: mailpitSmtpPort,
			security: 'none',
			from: 'rezepte@example.com'
		}
	});
	expect(put.ok(), `PUT /api/v1/settings/mail: ${put.status()}`).toBe(true);
});

test.afterEach(async ({ owner }) => {
	const before = found;
	found = undefined;
	if (!before) return;
	const { source, host, port, security, username, from, fromName } = before;
	const response =
		source === 'none'
			? await owner.request.delete('/api/v1/settings/mail')
			: await owner.request.put('/api/v1/settings/mail', {
					data: { host, port, security, username, from, fromName }
				});
	expect(response.ok(), `restoring the mail settings: ${response.status()}`).toBe(true);
});

async function configure(page: Page, port: number) {
	await page.goto('/settings/mail');
	const card = page.getByRole('region', { name: 'Email', exact: true });
	const dialog = await openDialog(page, card.getByRole('button', { name: /^(Set up mail|Edit)$/ }));
	await dialog.getByLabel('From address').fill('rezepte@example.com');
	await dialog.getByLabel('Server', { exact: true }).fill(mailpitSmtpHost);
	await dialog.getByLabel('Port').fill(String(port));
	await dialog.getByRole('radio', { name: 'None' }).click();
	await dialog.getByRole('button', { name: 'Save', exact: true }).click();
	await expect(card.getByText('Sending on')).toBeVisible();
	await expect(dialog).toBeHidden();
}

async function addAccount(page: Page, name: string, email?: string) {
	await page.goto('/settings/users');
	const dialog = await openDialog(
		page,
		page.getByRole('button', { name: 'Add account', exact: true })
	);
	await dialog.getByLabel('Username').fill(name);
	if (email) await dialog.getByLabel(/^Email/).fill(email);
	await dialog
		.getByRole('button', { name: email ? 'Create and send link' : 'Add', exact: true })
		.click();
}

test.describe('as the owner', () => {
	test.use({ account: 'owner' });

	test('the owner sets up mail and sends a test', async ({ page, request }) => {
		// Set up from off, through the card.
		expect((await page.request.delete('/api/v1/settings/mail')).ok()).toBe(true);
		await configure(page, mailpitSmtpPort);
		const to = `owner-${uniqueToken()}@example.com`;
		const card = page.getByRole('region', { name: 'Email', exact: true });
		await card.getByLabel('Send a test mail to').fill(to);
		await card.getByLabel('Send a test mail to').press('Enter');
		await expect(card.getByRole('status').filter({ hasText: 'Test mail sent' })).toContainText(
			`Test mail sent to ${to}`
		);
		expect((await latestMailTo(request, to)).subject).toBe('Rezepte can send mail');
		// The outbox under the settings lists it at once.
		const sent = page
			.getByRole('region', { name: 'Outbox', exact: true })
			.getByRole('listitem')
			.filter({ hasText: to });
		await expect(sent).toContainText('Rezepte can send mail');
	});

	test('a mail the server cannot take waits in the outbox, with the link on screen', async ({
		page
	}) => {
		await configure(page, 1); // nothing listens on port 1
		const name = `max${uniqueToken()}`;
		await addAccount(page, name, `${name}@example.com`);
		const dialog = page.getByRole('dialog', { name: `Setup link for ${name}` });
		// The answer comes before the server does: the mail is queued.
		await expect(dialog.getByText(`On its way to ${name}@example.com`)).toBeVisible();
		await expect(dialog.locator('textarea')).toHaveValue(/\/welcome#/);
		await page.keyboard.press('Escape');
		// The owner sees it waiting for its retry, and why.
		await page.goto('/settings/mail');
		const outbox = page.getByRole('region', { name: 'Outbox', exact: true });
		const row = outbox.getByRole('listitem').filter({ hasText: `${name}@example.com` });
		await expect(row.getByText('On the way')).toBeVisible();
		await expect(row.getByText(/connection refused/)).toBeVisible();
		const chip = outbox.getByRole('button', { name: /on the way/ });
		await chip.click();
		await expect(chip).toHaveAttribute('aria-pressed', 'true');
		await expect(row).toBeVisible();
		await expect(outbox.getByRole('listitem').filter({ hasNotText: 'On the way' })).toHaveCount(0);
	});
});

test.describe('as an admin', () => {
	test.use({ account: 'admin' });

	test('an invited person sets up their account from the mail', async ({
		page,
		request,
		browser
	}) => {
		const name = `lena${uniqueToken()}`;
		const address = `${name}@example.com`;
		await addAccount(page, name, address);
		await expect(
			page
				.getByRole('dialog')
				.getByRole('status')
				.filter({ hasText: `On its way to ${address}` })
		).toBeVisible();

		const mail = await latestMailTo(request, address);
		expect(mail.subject).toContain('invited you to Rezepte');
		const link = setupLinkIn(mail.text);

		const lena = await (await browser.newContext({ storageState: SIGNED_OUT })).newPage();
		await lena.goto(link);
		await lena.getByLabel('New password', { exact: true }).fill(devPassword(name));
		await lena.getByLabel('Repeat the new password').fill(devPassword(name));
		await lena.getByRole('button', { name: 'Save and sign in' }).click();
		await expect(lena).toHaveURL('/');

		const users = await (await page.request.get('/api/v1/users')).json();
		const row = users.items.find((u: { username: string }) => u.username === name);
		expect(row.emailVerified).toBe(true);
	});

	test('sending the link from the person page returns focus to its control', async ({
		page,
		request
	}) => {
		const name = `focus${uniqueToken()}`;
		const address = `${name}@example.com`;
		await addAccount(page, name);
		await expect(page.getByRole('dialog', { name: `Setup link for ${name}` })).toBeVisible();
		await expect(page.getByRole('dialog', { name: 'Add account' })).toBeHidden();
		await page.keyboard.press('Escape');
		await expect(page.getByRole('dialog')).toBeHidden();

		await page.goto(`/settings/users/${name}`);
		await page.getByRole('button', { name: 'Manage the setup link', exact: true }).click();
		await page.getByRole('menuitem', { name: 'Create a new link' }).click();
		const step = page.getByRole('dialog', { name: new RegExp(`^Setup link for ${name}`, 'i') });
		await step.getByLabel('Email').fill(address);
		await step.getByRole('button', { name: 'Send link' }).click();
		await expect(page.getByText(`On its way to ${address}`)).toBeVisible();
		// The step dialog has finished closing behind the result.
		await expect(page.getByRole('dialog')).toHaveCount(1);
		expect((await latestMailTo(request, address)).subject).toContain('invited you to Rezepte');
		await page.keyboard.press('Escape');
		await expect(page.getByRole('dialog')).toBeHidden();
		await expect(
			page.getByRole('button', { name: 'Manage the setup link', exact: true })
		).toBeFocused();
		// The email row follows the mailed link at once: no second mail to offer.
		const region = page.getByRole('region', { name, exact: true });
		await expect(region.getByText('Setup link sent', { exact: true })).toBeVisible();
		await expect(region.getByRole('button', { name: /^Send/ })).toHaveCount(0);
	});

	test('passing the link on by hand mails nothing', async ({ page, owner }) => {
		const name = `hand${uniqueToken()}`;
		const address = `${name}@example.com`;
		await addAccount(page, name, address);
		const result = page.getByRole('dialog', { name: `Setup link for ${name}` });
		await expect(result.getByText(`On its way to ${address}`)).toBeVisible();
		// Add account's own close has to finish before Escape reaches the result.
		await expect(page.getByRole('dialog', { name: 'Add account' })).toBeHidden();
		await page.keyboard.press('Escape');
		await expect(page.getByRole('dialog')).toBeHidden();

		await page.goto(`/settings/users/${name}`);
		await page.getByRole('button', { name: 'Manage the setup link', exact: true }).click();
		await page.getByRole('menuitem', { name: 'Create a new link' }).click();
		const step = page.getByRole('dialog', { name: new RegExp(`^Setup link for ${name}`, 'i') });
		await step.getByRole('radio', { name: 'Pass it on myself' }).click();
		await step.getByRole('button', { name: 'Show link' }).click();
		await expect(page.getByRole('dialog')).toHaveCount(1);
		await expect(result.locator('textarea')).toHaveValue(/\/welcome#/);
		await expect(result.getByText(`On its way to ${address}`)).toHaveCount(0);
		await expect(result.getByRole('status')).toHaveCount(0);
		// The outbox records a mail before the request that sends it answers,
		// and the link on screen is that answer: only the invite went out.
		expect(await outboxTo(owner, address)).toHaveLength(1);
	});

	test("an admin changes a member's address, sees the mail go out and sends it again", async ({
		page,
		request,
		me,
		owner
	}) => {
		const { username: member } = await createUser(owner);
		await page.goto(`/settings/users/${member}`);
		await page.getByRole('button', { name: `Change ${member}’s email` }).click();
		const dialog = page.getByRole('dialog', { name: 'Email address' });
		const address = `${member}@example.com`;
		await dialog.getByLabel('Email').fill(address);
		// Before the click the dialog says what saving mails, and to whom.
		await expect(
			dialog.getByText(`When you save, a confirmation mail goes to ${address}.`)
		).toBeVisible();
		// The note is the button's description, so a screen reader hears it too.
		await expect(
			dialog.getByRole('button', { name: 'Save and send mail' })
		).toHaveAccessibleDescription(
			`When you save, a confirmation mail goes to ${address}. Until ${member} opens the link in it, the address stays unconfirmed.`
		);
		await dialog.getByRole('button', { name: 'Save and send mail' }).click();
		await expect(
			page.getByText(`Saved. Confirmation mail on its way to ${address}.`)
		).toBeVisible();
		const region = page.getByRole('region', { name: member, exact: true });
		await expect(region.getByText('unconfirmed', { exact: true })).toBeVisible();
		await expect(region.getByText('Mail sent', { exact: true })).toBeVisible();
		const mail = await latestMailTo(request, address);
		expect(mail.subject).toBe('Confirm your email address for Rezepte');
		expect(mail.text).toContain(me.username);

		// An admin's change starts no minute, so the row sends again at once,
		// and a second click inside the minute waits.
		await region.getByRole('button', { name: 'Send again' }).click();
		await expect(
			page.getByText(`Confirmation mail on its way to ${address}`, { exact: true })
		).toBeVisible();
		await expect.poll(() => mailCountTo(request, address), { timeout: MAIL }).toBe(2);
		await region.getByRole('button', { name: 'Send again' }).click();
		await expect(
			page.getByText('A mail just went out. Wait a minute before sending again.', { exact: true })
		).toBeVisible();
		expect(await mailCountTo(request, address)).toBe(2);
	});

	test('a member invited by a mailed setup link shows the link in the email row', async ({
		page
	}) => {
		const name = `inv${uniqueToken()}`;
		await page.goto('/settings/users');
		const dialog = await openDialog(
			page,
			page.getByRole('button', { name: 'Add account', exact: true }).first()
		);
		await dialog.getByLabel('Username').fill(name);
		await dialog.getByLabel(/^Email/).fill(`${name}@example.com`);
		await expect(
			dialog.getByText(
				`The setup link goes to ${name}@example.com; opening it confirms the address.`
			)
		).toBeVisible();
		await dialog.getByRole('button', { name: 'Create and send link' }).click();
		// The account exists once its link is on its way; Add account has closed.
		const result = page.getByRole('dialog', { name: `Setup link for ${name}` });
		await expect(result.getByText(`On its way to ${name}@example.com`)).toBeVisible();
		await expect(page.getByRole('dialog', { name: 'Add account' })).toBeHidden();
		await page.keyboard.press('Escape');
		await page.goto(`/settings/users/${name}`);
		const region = page.getByRole('region', { name, exact: true });
		await expect(region.getByText('Setup link sent', { exact: true })).toBeVisible();
		// Redeeming the link confirms the address: no second mail to offer.
		await expect(region.getByRole('button', { name: /^Send/ })).toHaveCount(0);
	});

	test('an admin cannot save an address the service refuses', async ({ page, owner }) => {
		const member = `badaddr${uniqueToken()}`;
		await createUser(owner, { username: member });
		await page.goto(`/settings/users/${member}`);
		await page.getByRole('button', { name: `Change ${member}’s email` }).click();
		const dialog = page.getByRole('dialog', { name: 'Email address' });
		// The browser lets the double dot through; the service does not.
		await dialog.getByLabel('Email').fill(`a..b@example.com`);
		// Mail is on here, so the button names the mail the save would send.
		await dialog.getByRole('button', { name: 'Save and send mail' }).click();
		await expect(dialog.getByText('That is not an email address', { exact: true })).toBeVisible();
		await expect(dialog.getByText('One looks like name@example.com')).toBeVisible();
		await page.reload();
		await expect(page.getByText('No address', { exact: true })).toBeVisible();
	});
});

/** Saves the own address through the profile's e-mail dialog. */
async function saveOwnAddress(page: Page, address: string) {
	await page.getByRole('button', { name: 'Change email', exact: true }).click();
	const dialog = page.getByRole('dialog', { name: 'Email address' });
	await dialog.getByLabel('Email', { exact: true }).fill(address);
	await dialog.getByRole('button', { name: 'Save' }).click();
	await expect(dialog).toBeHidden();
}

/**
 * Gives `me`, signed in on `page`, a confirmed address through the API; returns
 * it. The steps on screen are the test's "a changed address is confirmed from
 * its mail".
 */
async function confirmAddress(
	page: Page,
	request: APIRequestContext,
	{ username: name }: UserAccount
) {
	const address = `${name}@example.com`;
	const saved = await page.request.patch('/api/v1/auth/me/profile', { data: { email: address } });
	expect(saved.ok(), `PATCH /api/v1/auth/me/profile: ${saved.status()}`).toBe(true);
	const mail = await latestMailTo(request, address);
	const token = new URL(linkIn(mail.text, '/confirm-email')).hash.slice(1);
	const confirmed = await request.post('/api/v1/auth/email/confirm', { data: { token } });
	expect(confirmed.ok(), `POST /api/v1/auth/email/confirm: ${confirmed.status()}`).toBe(true);
	return address;
}

/** Waits until the newest mail to address has subject, and returns that mail. */
async function mailWithSubject(request: APIRequestContext, address: string, subject: string) {
	let mail: Awaited<ReturnType<typeof latestMailTo>> | undefined;
	await expect
		.poll(async () => (mail = await latestMailTo(request, address)).subject, { timeout: MAIL })
		.toBe(subject);
	return mail!;
}

/** Deletes every mail Mailpit holds for address, so a poll sees only what comes next. */
async function clearMailsTo(request: APIRequestContext, address: string) {
	for (;;) {
		const res = await request.get(`${mailpitUrl}/api/v1/search`, {
			params: { query: `to:"${address}"` }
		});
		const ids = ((await res.json()) as { messages: { ID: string }[] }).messages.map((m) => m.ID);
		if (ids.length === 0) return;
		const deleted = await request.delete(`${mailpitUrl}/api/v1/messages`, { data: { IDs: ids } });
		expect(deleted.ok(), `deleting the mails to ${address}`).toBe(true);
	}
}

/** The owner's outbox rows to address, from every page. */
async function outboxTo(owner: Caller, address: string) {
	const rows: { to: string }[] = [];
	let before: number | undefined;
	for (;;) {
		const res = await owner.request.get('/api/v1/settings/mail/history', {
			params: before ? { before } : {}
		});
		expect(res.ok(), `GET /api/v1/settings/mail/history: ${res.status()}`).toBe(true);
		const { items, more } = (await res.json()) as {
			items: { id: number; to: string }[];
			more: boolean;
		};
		rows.push(...items.filter((m) => m.to === address));
		if (!more) return rows;
		before = items.at(-1)!.id;
	}
}

test('a change in letter case alone announces no mail', async ({ page, me }) => {
	const address = `${me.username}@example.com`;
	// A confirmed address, as the profile reads it.
	await page.route('**/api/v1/auth/me', async (route) => {
		const response = await route.fetch();
		await route.fulfill({
			response,
			json: { ...(await response.json()), email: address, emailVerified: true }
		});
	});
	await page.goto('/settings');
	await page.getByRole('button', { name: 'Change email', exact: true }).click();
	const dialog = page.getByRole('dialog', { name: 'Email address' });
	const field = dialog.getByLabel('Email', { exact: true });
	// Another address announces its mail: the dialog knows mail is on.
	await field.fill(`other-${address}`);
	await expect(dialog.getByRole('button', { name: 'Save and send mail' })).toBeVisible();
	await field.fill(address.toUpperCase());
	await expect(dialog.getByRole('button', { name: 'Save', exact: true })).toBeVisible();
	await expect(dialog.getByText(/confirmation mail goes to/)).toHaveCount(0);
});

test('a changed address is confirmed from its mail', async ({ page, request, owner, me }) => {
	const name = me.username;
	const address = `${name}@example.com`;
	await page.goto('/settings');
	await saveOwnAddress(page, address);
	// The row's card; the dialog closed on save and the toast named the address.
	await expect(page.getByText(`Saved. Confirmation mail on its way to ${address}.`)).toBeVisible();
	await expect(page.getByText('Mail sent', { exact: true })).toBeVisible();
	const mail = await latestMailTo(request, address);
	expect(mail.subject).toBe('Confirm your email address for Rezepte');
	await page.goto(linkIn(mail.text, '/confirm-email'));
	await expect(page.getByText('Address confirmed', { exact: true })).toBeVisible();
	await page.goto('/settings');
	await expect(page.getByText('confirmed', { exact: true })).toBeVisible();
	await signInAs(page, (await createUser(owner, { role: 'admin' })).username);
	await page.goto('/settings/users');
	const row = page.getByRole('listitem').filter({ hasText: name });
	await expect(row.getByText('Address confirmed', { exact: true })).toHaveCount(1);
});

test('a forgotten password is reset by username', async ({ page, request, me }) => {
	const name = me.username;
	const address = await confirmAddress(page, request, me);
	await page.context().clearCookies({ name: 'rezepte_session' });
	await page.goto('/login');
	await openLoginSheet(page);
	await page.getByLabel('Username', { exact: true }).fill(name);
	// The link sits in the password label's row but comes last by keyboard.
	await page.getByLabel('Username', { exact: true }).focus();
	await page.keyboard.press('Tab');
	await expect(page.getByLabel('Password', { exact: true })).toBeFocused();
	await page.keyboard.press('Tab');
	await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeFocused();
	await page.keyboard.press('Tab');
	await expect(page.getByRole('link', { name: 'Forgot password?', exact: true })).toBeFocused();
	await page.getByRole('link', { name: 'Forgot password?', exact: true }).click();
	// Carried in navigation state, never in the address bar.
	await expect(page).toHaveURL('/forgot-password');
	await expect(page.getByLabel('Username or email', { exact: true })).toHaveValue(name);
	await page.getByRole('button', { name: 'Send link', exact: true }).click();
	await expect(page.getByRole('heading', { name: 'Check your inbox', exact: true })).toBeVisible();

	const mail = await mailWithSubject(request, address, 'A new password for Rezepte');
	await page.goto(linkIn(mail.text, '/welcome'));
	await expect(page.getByRole('heading', { name: `A new password for ${name}` })).toBeVisible();
	await page.getByLabel('New password', { exact: true }).fill(devPasswordNext(name));
	await page.getByLabel('Repeat the new password', { exact: true }).fill(devPasswordNext(name));
	await page.getByRole('button', { name: 'Save password', exact: true }).click();
	await expect(page).toHaveURL('/');

	await page.context().clearCookies({ name: 'rezepte_session' });
	await signInByForm(page, name, devPassword(name));
	await expect(page.getByRole('alert')).toContainText('That username or password is wrong');
	await signInByForm(page, name, devPasswordNext(name));
	await expect(page).toHaveURL('/');
});

test('a forgotten password is reset by address', async ({ page, request, me }) => {
	const address = await confirmAddress(page, request, me);
	await page.context().clearCookies({ name: 'rezepte_session' });
	await page.goto('/forgot-password');
	await page.getByLabel('Username or email', { exact: true }).fill(address.toUpperCase());
	await page.getByRole('button', { name: 'Send link', exact: true }).click();
	await mailWithSubject(request, address, 'A new password for Rezepte');
});

test.describe('signed out', () => {
	test.use({ storageState: SIGNED_OUT });

	// That nothing is mailed is the service's (TestForgotReachesNobodyElse).
	test('an unknown name gets the same answer', async ({ page }) => {
		const address = `nobody${uniqueToken()}@example.com`;
		await page.goto('/forgot-password');
		await page.getByLabel('Username or email', { exact: true }).fill(address);
		await page.getByRole('button', { name: 'Send link', exact: true }).click();
		// The form is gone, so focus moves to the answer.
		await expect(
			page.getByRole('heading', { name: 'Check your inbox', exact: true })
		).toBeFocused();
	});

	// Reached by URL while mail is off. Stubbed, since mail is instance-wide and
	// this file keeps it on.
	test('the forgot page says when resetting by mail is not set up', async ({ page }) => {
		await page.route('**/api/v1/auth/password', (route) =>
			route.fulfill({ json: { available: false } })
		);
		await page.goto('/forgot-password');
		await expect(page.getByText(/^Resetting by mail isn’t set up here/)).toBeVisible();
		await expect(page.getByLabel('Username or email', { exact: true })).toHaveCount(0);
	});

	// Dex's demo@ account: oidc.test.ts uses mila@, gast@ and lotte@.
	test('an account that signs in only with Dex gets a hint', async ({
		page,
		request,
		browser,
		owner
	}) => {
		const oidc = await (await request.get('/api/v1/auth/oidc')).json();
		requireService(oidc.enabled, 'Dex (mise run oidc:up)');
		// Dex's own account, by the development-credential rule.
		const dexUser = 'demo';
		const name = `dexhint${uniqueToken()}`;
		let created: { id?: string; setupLink?: { path: string } } | undefined;
		let context: BrowserContext | undefined;
		try {
			created = await (
				await owner.request.post('/api/v1/users', {
					data: { username: name, role: 'user' }
				})
			).json();
			context = await browser.newContext({ storageState: SIGNED_OUT });
			const invited = await context.newPage();
			await invited.goto(created!.setupLink!.path);
			await invited.getByRole('button', { name: 'Continue with Dex' }).click();
			await invited.getByLabel(/email/i).fill('demo@example.com');
			await invited.getByLabel(/password/i).fill(devPassword(dexUser));
			await invited.getByRole('button', { name: /login/i }).click();
			await expect(invited).toHaveURL('/');
			const users = await (await owner.request.get('/api/v1/users')).json();
			const row = users.items.find((u: { username: string }) => u.username === name);
			// Dex vouches for its static accounts' addresses.
			expect(row).toMatchObject({
				email: 'demo@example.com',
				emailVerified: true,
				hasPassword: false
			});

			// demo@ is a fixed address: an earlier run's hint must not answer the poll.
			await clearMailsTo(request, 'demo@example.com');
			await page.goto('/forgot-password');
			await page.getByLabel('Username or email', { exact: true }).fill(name);
			await page.getByRole('button', { name: 'Send link', exact: true }).click();
			const mail = await mailWithSubject(request, 'demo@example.com', 'Signing in to Rezepte');
			expect(mail.text).toContain('with Dex; you have no password');
		} finally {
			await context?.close();
			if (created?.id) {
				await owner.request.delete(`/api/v1/users/${created.id}`);
			}
		}
	});
});

test('the reset page offers no provider sign-in', async ({ page, request, me }) => {
	const oidc = await (await request.get('/api/v1/auth/oidc')).json();
	requireService(oidc.enabled, 'Dex (mise run oidc:up)');
	const name = me.username;
	const address = await confirmAddress(page, request, me);
	await page.context().clearCookies({ name: 'rezepte_session' });
	// The provider is on, so the button would show if the page offered it.
	await page.goto('/login');
	await expect(page.getByRole('button', { name: `Continue with ${oidc.name}` })).toBeVisible();
	await page.goto('/forgot-password');
	await page.getByLabel('Username or email', { exact: true }).fill(name);
	await page.getByRole('button', { name: 'Send link', exact: true }).click();
	const mail = await mailWithSubject(request, address, 'A new password for Rezepte');
	await page.goto(linkIn(mail.text, '/welcome'));
	await expect(page.getByRole('heading', { name: `A new password for ${name}` })).toBeVisible();
	await expect(page.getByRole('button', { name: /^Continue with/ })).toHaveCount(0);
});

test('a used or made-up confirmation link no longer works', async ({ page, request, me }) => {
	const address = await confirmAddress(page, request, me);
	const mail = await latestMailTo(request, address);
	// The page is still on /confirm-email, and a goto that only changes the
	// fragment would not load it again.
	await page.goto('about:blank');
	await page.goto(linkIn(mail.text, '/confirm-email'));
	await expect(
		page.getByRole('heading', { name: 'This link no longer works', exact: true })
	).toBeVisible();
	await page.goto('about:blank');
	await page.goto('/confirm-email#made-up');
	await expect(
		page.getByRole('heading', { name: 'This link no longer works', exact: true })
	).toBeVisible();
	// A new link is sent from the profile: signed in it leads there,
	// signed out to the login first.
	await page.getByRole('link', { name: 'Go to your profile', exact: true }).click();
	await expect(page).toHaveURL(/\/settings$/);
	await page.context().clearCookies({ name: 'rezepte_session' });
	await page.goto('/confirm-email#made-up');
	await expect(
		page.getByText(/^It was used already or has expired\. Sign in and send yourself a new one/)
	).toBeVisible();
	await expect(page.getByRole('link', { name: 'Sign in', exact: true })).toHaveAttribute(
		'href',
		'/login'
	);
});

test('sending again right after saving waits, and the first link still works', async ({
	page,
	request,
	me
}) => {
	const address = `${me.username}@example.com`;
	await page.goto('/settings');
	await saveOwnAddress(page, address);
	await expect(page.getByText('Mail sent', { exact: true })).toBeVisible();
	const mail = await latestMailTo(request, address);
	// The save's mail started the minute. "Send again" sits in the row.
	const account = page.getByRole('group', { name: 'Your account', exact: true });
	await account.getByRole('button', { name: 'Send again' }).click();
	await expect(
		page.getByText('A mail just went out. Wait a minute before sending again.', { exact: true })
	).toBeVisible();
	await expect(account.getByText('Mail sent', { exact: true })).toBeVisible();
	expect(await mailCountTo(request, address)).toBe(1);

	// Confirmed in another tab from the first mail: "Send again" then
	// catches up instead of claiming a failed send.
	const other = await page.context().newPage();
	await other.goto(linkIn(mail.text, '/confirm-email'));
	await expect(other.getByText('Address confirmed', { exact: true })).toBeVisible();
	await other.close();
	await account.getByRole('button', { name: 'Send again' }).click();
	await expect(account.getByText('confirmed', { exact: true })).toBeVisible();
	await expect(page.locator('body')).not.toContainText('could not be sent');
});

/** The URL after label in a mail's plain-text part. */
function urlAfter(text: string, label: string): string {
	const match = text.match(new RegExp(`${label}: (https?://\\S+)`));
	if (!match) throw new Error(`no "${label}" link in: ${text}`);
	return match[1];
}

/** Makes `me` a cook with a confirmed address; answers it and the mail a guest's comment sent them. */
async function commentMail(page: Page, request: APIRequestContext, me: UserAccount, owner: Caller) {
	const address = await confirmAddress(page, request, me);
	const recipe = await createRecipe(page, loadFixture(1));
	const guest = (await createUser(owner)).username;
	await signInAs(page, guest);
	await addDiaryEntry(page, recipe.id, 'Lovely with capers.');
	const mail = await mailWithSubject(request, address, `${guest} commented on “${recipe.title}”`);
	await signInAs(page, me.username);
	return { address, unsubscribe: urlAfter(mail.text, NO_MORE_COMMENTS), mail };
}
const NO_MORE_COMMENTS = 'No more mails about new comments';
const byMail = (page: Page) => page.getByRole('region', { name: 'By mail', exact: true });
/** The "On" side of the comments' mail. */
const commentsOn = (page: Page) =>
	byMail(page).getByRole('radiogroup', { name: 'New comments' }).getByRole('radio', { name: 'On' });

/** Clicks a mail switch and waits for its save: the page shows the choice before the service has it. */
async function flip(page: Page, control: Locator) {
	const saved = page.waitForResponse(
		(r) => r.url().endsWith('/api/v1/auth/me/notifications') && r.request().method() === 'PUT'
	);
	await control.click();
	expect((await saved).ok()).toBe(true);
}

test('a comment mails the cook, and the mail opens the comments', async ({
	page,
	request,
	me,
	owner
}) => {
	const { mail } = await commentMail(page, request, me, owner);
	await page.goto(urlAfter(mail.text, 'View comment'));
	await expect(page.getByRole('tab', { name: /^Comments/ })).toHaveAttribute(
		'aria-selected',
		'true'
	);
});

test('the unsubscribe link works without a session, and so does its Undo', async ({
	page,
	browser,
	request,
	me,
	owner
}) => {
	const { address, unsubscribe } = await commentMail(page, request, me, owner);
	const stranger = await browser.newPage({ storageState: SIGNED_OUT });
	try {
		// Opening the link changes nothing.
		await stranger.goto(unsubscribe);
		await expect(stranger.getByRole('heading', { name: 'Unsubscribe from mails' })).toBeVisible();
		await expect(stranger.getByText(me.displayName, { exact: true })).toBeVisible();
		await page.goto('/settings/notifications');
		await expect(commentsOn(page)).toHaveAttribute('aria-checked', 'true');
		await stranger.getByRole('button', { name: NO_MORE_COMMENTS }).click();
		await expect(stranger.getByRole('heading', { name: 'Unsubscribed' })).toBeVisible();
		await expect(stranger.getByRole('link', { name: 'Manage all notifications' })).toHaveAttribute(
			'href',
			'/settings/notifications'
		);

		// The settings page shows it off (a comment then mails nothing:
		// TestCommentRespectsOptOut); Undo on the link's page turns it on.
		await page.reload();
		await expect(commentsOn(page)).toHaveAttribute('aria-checked', 'false');
		await expect(
			byMail(page).getByText('Confirmed. This is where Rezepte sends your mail.')
		).toBeVisible();
		await expect(page.getByText(address)).toBeVisible();
		await stranger.getByRole('button', { name: 'Undo' }).click();
		await expect(stranger.getByRole('heading', { name: 'Unsubscribe from mails' })).toBeVisible();
		await page.reload();
		await expect(commentsOn(page)).toHaveAttribute('aria-checked', 'true');
	} finally {
		await stranger.close();
	}
});

test('the unsubscribe link offers only the mails still on', async ({
	page,
	browser,
	request,
	me,
	owner
}) => {
	const { unsubscribe } = await commentMail(page, request, me, owner);
	await page.goto('/settings/notifications');
	const comments = commentsOn(page);
	// The toggle saves on flip.
	await flip(
		page,
		byMail(page)
			.getByRole('radiogroup', { name: 'New comments' })
			.getByRole('radio', { name: 'Off' })
	);
	await expect(comments).toHaveAttribute('aria-checked', 'false');
	await page.reload();
	await expect(comments).toHaveAttribute('aria-checked', 'false');
	const stranger = await browser.newPage({ storageState: SIGNED_OUT });
	try {
		// The group is still offered, whose new recipes mail is on.
		await stranger.goto(unsubscribe);
		await expect(
			stranger.getByRole('button', { name: 'No more mails about what everyone else does' })
		).toBeVisible();
		await expect(stranger.getByRole('button', { name: NO_MORE_COMMENTS })).toHaveCount(0);
		// With the group's switch off, it offers nothing.
		const others = byMail(page).getByRole('switch', { name: 'Everyone else' });
		await flip(page, others);
		await expect(others).toHaveAttribute('aria-checked', 'false');
		await stranger.reload();
		await expect(stranger.getByRole('heading', { name: 'Already unsubscribed' })).toBeVisible();
		await expect(
			stranger.getByRole('button', { name: /^No more mails about what everyone else does/ })
		).toHaveCount(0);
		// The group's switch is its own: on again, each kind keeps its choice.
		await flip(page, others);
		await page.reload();
		await expect(others).toHaveAttribute('aria-checked', 'true');
		await expect(comments).toHaveAttribute('aria-checked', 'false');
		await expect(
			byMail(page)
				.getByRole('radiogroup', { name: 'New recipes' })
				.getByRole('radio', { name: 'On' })
		).toHaveAttribute('aria-checked', 'true');
	} finally {
		await stranger.close();
	}
});

test('an unconfirmed address is named and the mail rows still switch', async ({ page, me }) => {
	const address = `${me.username}@example.com`;
	await page.goto('/settings');
	await saveOwnAddress(page, address);
	await expect(page.getByText('Mail sent', { exact: true })).toBeVisible();
	await page.goto('/settings/notifications');
	const byMail = page.getByRole('region', { name: 'By mail', exact: true });
	await expect(byMail.getByText(address)).toBeVisible();
	await expect(
		byMail.getByText('Not confirmed yet. Rezepte only writes to a confirmed address.')
	).toBeVisible();
	await expect(byMail.getByRole('link', { name: 'Confirm in profile' })).toHaveAttribute(
		'href',
		'/settings'
	);
	// Grayed, since nothing arrives yet, but the choice already counts.
	const off = byMail
		.getByRole('radiogroup', { name: 'New comments' })
		.getByRole('radio', { name: 'Off' });
	await off.click();
	await expect(off).toHaveAttribute('aria-checked', 'true');
});

// Both invitations are one template (share_invite), each kind with its own copy.
test('inviting someone to a shopping list or a meal plan mails them', async ({
	page,
	request,
	me,
	owner
}) => {
	const address = await confirmAddress(page, request, me);
	const { username: host } = await createUser(owner, { username: 'host' });
	await signInAs(page, host);
	const list = await (
		await page.request.post('/api/v1/shopping-lists', { data: { name: 'Picnic' } })
	).json();
	const res = await page.request.post(`/api/v1/shopping-lists/${list.id}/invitations`, {
		data: { userId: me.id }
	});
	expect(res.ok()).toBeTruthy();
	await mailWithSubject(request, address, `${host} invites you to “Picnic”`);

	const plan = await (
		await page.request.post('/api/v1/meal-plans', { data: { name: 'Family week' } })
	).json();
	const planInvite = await page.request.post(`/api/v1/meal-plans/${plan.id}/invitations`, {
		data: { userId: me.id }
	});
	expect(planInvite.ok()).toBeTruthy();
	await mailWithSubject(request, address, `${host} invites you to the meal plan “Family week”`);
});
