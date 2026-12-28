import type { Page } from '@playwright/test';
import {
	type Caller,
	comeDue,
	createUser,
	expect,
	frames,
	holdTimer,
	installUntil,
	openDialog,
	stubOidc,
	test
} from './helpers';

// The owner's Sign-in page, in whatever state the run left it: with Dex up
// (mise run oidc:up) the e2e task has saved Dex there, without it sign-in is
// off. Nothing here saves; the flows that need a provider that answers live
// in oidc.test.ts.

test.describe('as the owner', () => {
	test.use({ account: 'owner' });

	test('the owner sees the sign-in page', async ({ page }) => {
		await page.goto('/settings/sign-in');
		const card = page.getByRole('region', { name: 'Sign-in', exact: true });
		await expect(card.getByText('Redirect URI for the provider')).toBeVisible();
		await expect(card.getByText(/\/api\/v1\/auth\/oidc\/callback$/)).toBeVisible();
	});

	test('a wrong issuer shows a field error and saves nothing', async ({ page }) => {
		// The card is told nobody is connected, so no switch warning stands
		// between the save and its error: oidc.test.ts may have an account linked
		// at Dex right now, and the warning has its own test there.
		await page.route('**/api/v1/settings/sign-in', async (route) => {
			if (route.request().method() !== 'GET') return route.continue();
			const response = await route.fetch();
			await route.fulfill({
				response,
				json: { ...(await response.json()), connected: 0, connectedWithoutPassword: 0 }
			});
		});

		await page.goto('/settings/sign-in');
		const card = page.getByRole('region', { name: 'Sign-in', exact: true });
		const dialog = await openDialog(
			page,
			card.getByRole('button', { name: /^(Set up sign-in|Edit)$/ }),
			'Set up sign-in'
		);
		await dialog.getByLabel('Issuer URL').fill('http://localhost:1/nothing');
		await dialog.getByLabel('Client ID').fill('rezepte');
		// With Dex up a secret is stored, and it never goes to another issuer: a
		// fresh one lets the save reach the server's discovery.
		await dialog.getByLabel('Client secret').fill('another-secret');
		const saved = page.waitForResponse(
			(r) => r.url().endsWith('/api/v1/settings/sign-in') && r.request().method() === 'PUT'
		);
		await dialog.getByRole('button', { name: 'Save', exact: true }).click();
		expect((await saved).status()).toBe(422);
		await expect(dialog.getByText('No OpenID provider answers at this address.')).toBeVisible();
		await expect(dialog.getByLabel('Issuer URL')).toHaveAttribute('aria-invalid', 'true');
		// Read past the route: oidc.test.ts may change other fields meanwhile, never to this issuer.
		const stored = await (await page.request.get('/api/v1/settings/sign-in')).json();
		expect(stored.issuer).not.toBe('http://localhost:1/nothing');
	});

	test('a stored provider stays visible and can be turned off without a public URL', async ({
		page
	}) => {
		await page.route('**/api/v1/settings/sign-in', async (route) => {
			if (route.request().method() !== 'GET') return route.continue();
			await route.fulfill({
				json: {
					source: 'settings',
					issuer: 'https://id.example.org',
					clientId: 'rezepte',
					secretSet: true,
					name: 'Stored IdP',
					redirectUri: '',
					publicUrlMissing: true,
					connected: 0,
					connectedWithoutPassword: 0
				}
			});
		});
		await page.goto('/settings/sign-in');
		const card = page.getByRole('region', { name: 'Sign-in', exact: true });
		await expect(card.getByText('Stored IdP')).toBeVisible();
		await expect(card.getByText('rezepte', { exact: true })).toBeVisible();
		await expect(card.getByRole('button', { name: 'Turn off' })).toBeVisible();
		await expect(card.getByRole('button', { name: 'Edit' })).toHaveCount(0);

		// Nobody connected, and it still asks: the secret cannot be read back.
		await card.getByRole('button', { name: 'Turn off' }).click();
		const confirm = page.getByRole('dialog', { name: 'Turn off sign-in through Stored IdP?' });
		await expect(confirm).toContainText('removes the provider, the client ID and the secret');
		// Cancel only: the instance is shared with the other specs.
		await confirm.getByRole('button', { name: 'Cancel' }).click();
		await expect(confirm).toBeHidden();
	});

	test('turning off lists the connected accounts behind a summary', async ({ page }) => {
		await page.route('**/api/v1/settings/sign-in', async (route) => {
			if (route.request().method() !== 'GET') return route.continue();
			const response = await route.fetch();
			await route.fulfill({
				response,
				json: {
					...(await response.json()),
					source: 'settings',
					name: 'Stored IdP',
					connected: 4,
					connectedWithoutPassword: 1
				}
			});
		});
		// Four made-up accounts, so the box is the same whatever oidc.test.ts links.
		const account = (username: string, hasPassword: boolean) => ({
			id: username,
			username,
			displayName: `Person ${username}`,
			color: 'teal',
			role: 'member',
			avatarId: null,
			hasPassword,
			hasIdentity: true
		});
		await page.route('**/api/v1/users', (route) =>
			route.fulfill({
				json: {
					items: [
						account('ada', true),
						account('ben', false),
						account('cleo', true),
						account('dan', true),
						{ ...account('eve', true), hasIdentity: false }
					]
				}
			})
		);
		await page.goto('/settings/sign-in');
		await page
			.getByRole('region', { name: 'Sign-in', exact: true })
			.getByRole('button', { name: 'Turn off' })
			.click();
		const confirm = page.getByRole('dialog', { name: 'Turn off sign-in through Stored IdP?' });

		const summary = confirm.getByRole('button', { name: /4 connected accounts/ });
		await expect(summary).toContainText('1 needs a setup link');
		// Four slots hold all four faces; a count only takes the last slot beyond that.
		await expect(summary).not.toContainText('+');
		await expect(confirm.getByText('Person ada')).toBeHidden();

		await summary.click();
		// Who needs a setup link first, then who keeps their password.
		await expect(confirm.getByRole('listitem')).toHaveCount(4);
		await expect(confirm.getByRole('list')).toHaveText([
			/Person ben/,
			/Person ada.*Person cleo.*Person dan/
		]);
		await expect(confirm.getByText('Without a password · 1')).toBeVisible();
		await expect(confirm.getByText('With a password · 3')).toBeVisible();
		await confirm.getByRole('button', { name: 'Cancel' }).click();
	});

	/** Confirms "Disconnect" on a new person's page; its answer waits for `answer`. */
	async function disconnectHeld(page: Page, owner: Caller) {
		// Made up around a real account: no provider has to answer.
		const { username } = await createUser(owner);
		await installUntil(page);
		// The page looks where the focus went this long after a dialog closed.
		const LOOK = 300;
		await holdTimer(page, LOOK);
		await stubOidc(page, 'Dex');
		await page.route('**/api/v1/users', async (route) => {
			const response = await route.fetch();
			const list = (await response.json()) as { items: { username: string }[] };
			const items = list.items.map((user) =>
				user.username === username ? { ...user, hasPassword: false, hasIdentity: true } : user
			);
			await route.fulfill({ response, json: { ...list, items } });
		});
		const { promise: answered, resolve: answer } = Promise.withResolvers<void>();
		await page.route('**/api/v1/users/*/identity', async (route) => {
			await answered;
			await route.fulfill({ status: 204 });
		});
		await page.goto(`/settings/users/${username}`);
		const disconnect = page.getByRole('button', { name: 'Disconnect Dex', exact: true });
		await disconnect.click();
		const confirm = page.getByRole('dialog', { name: 'Disconnect Dex?' });
		await confirm.getByRole('button', { name: 'Disconnect Dex' }).click();
		// The closed dialog gave the focus back to the row, which then leaves.
		await expect(confirm).toHaveCount(0);
		await expect(disconnect).toBeFocused();
		await comeDue(page, LOOK);
		const createLink = page.getByRole('button', { name: `Create link for ${username}` });
		return { disconnect, createLink, answer };
	}

	test('focus moves on when the disconnect is answered late', async ({ page, owner }) => {
		const { disconnect, createLink, answer } = await disconnectHeld(page, owner);
		answer();
		await expect(disconnect).toHaveCount(0);
		await expect(createLink).toBeFocused();
	});

	test('a late disconnect leaves someone who has moved on where they are', async ({
		page,
		owner
	}) => {
		// Low enough that the end of the page has the row above it.
		await page.setViewportSize({ width: 1280, height: 320 });
		const { disconnect, createLink, answer } = await disconnectHeld(page, owner);
		// A click on text leaves the focus on no control at all.
		const text = page.getByText(/^Their recipes and collections go to you/);
		await text.click();
		await expect(disconnect).not.toBeFocused();
		await expect(createLink).not.toBeInViewport();
		answer();
		await expect(disconnect).toHaveCount(0);
		await expect(page.getByText(/^Dex disconnected from/)).toBeVisible();
		await frames(page);
		await expect(createLink).not.toBeFocused();
		await expect(createLink).not.toBeInViewport();
		await expect(text).toBeInViewport();
	});
});

test.describe('as an admin', () => {
	test.use({ account: 'admin' });

	test('an admin is sent to settings', async ({ page }) => {
		await page.goto('/settings/sign-in');
		await expect(page).toHaveURL('/settings');
	});
});
