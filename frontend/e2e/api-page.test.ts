import { createUser, expect, isPhone, signInAs, test, uniqueToken } from './helpers';

test.describe('an admin', () => {
	test.use({ account: 'admin' });

	test(
		'an admin finds both ways in on the API page',
		{ tag: '@desktop-only' },
		async ({ page }) => {
			await page.goto('/settings/api');

			await expect(
				page.getByRole('heading', { name: 'Access for programs', exact: true })
			).toBeVisible();
			const scripts = page.getByRole('region', { name: 'For your own scripts', exact: true });
			// The card names the origin the page itself came from, whatever host or
			// port this instance happens to run on.
			const origin = new URL(page.url()).origin;
			await expect(scripts.getByText(`${origin}/api/v1`, { exact: true })).toBeVisible();

			// The figure comes from the document this instance actually serves, so the
			// test asserts it is a number rather than pinning today's count.
			await expect(
				scripts.getByText(/^\d+ endpoints, the same ones this app uses\.$/)
			).toBeVisible();
			await expect(scripts.getByRole('link', { name: 'Interactive docs' })).toHaveAttribute(
				'href',
				'/api/v1/docs'
			);
			await expect(scripts.getByRole('link', { name: 'openapi.json' })).toHaveAttribute(
				'href',
				'/api/v1/openapi.json'
			);
			// A script may also sign in the way this app does, so the token is one of
			// two ingredients there.
			await expect(scripts.getByText('Username and password')).toBeVisible();

			// "Create token" has one home, the token card, whatever state the list is
			// in - other specs create tokens on this account at the same time.
			await expect(page.getByRole('button', { name: 'Create token', exact: true })).toHaveCount(1);
			// An admin is not told to ask an admin.
			await expect(
				page.getByText('Only an account with the admin role can issue one.', { exact: true })
			).toHaveCount(0);

			await test.step('the API page shows the MCP endpoint', async () => {
				const card = page.getByRole('region', { name: 'For AI assistants', exact: true });
				await expect(card.getByText(/^http:\/\/.+\/mcp$/)).toBeVisible();
				await expect(card.getByRole('link', { name: 'Setup guide' })).toHaveAttribute(
					'href',
					'https://getrezepte.app/api/mcp/'
				);
			});
		}
	);
});

test('a member reaches the API page without the token section', async ({
	page,
	owner
}, testInfo) => {
	const username = `api${uniqueToken()}`;
	await createUser(owner, { username });

	await signInAs(page, username);

	await page.goto('/settings');
	// A phone lists the pages in the contents sheet behind the running head;
	// the desktop sidebar shows them outright.
	if (isPhone(testInfo)) {
		await page.getByRole('button', { name: 'Profile, open contents', exact: true }).click();
	}
	await expect(page.getByRole('link', { name: 'API', exact: true })).toBeVisible();
	// The people list is theirs to read, so its nav entry is there too.
	await expect(page.getByRole('link', { name: 'People', exact: true })).toBeVisible();

	await page.goto('/settings/api');
	await expect(page).toHaveURL('/settings/api');
	await expect(
		page.getByRole('heading', { name: 'Access for programs', exact: true })
	).toBeVisible();
	await expect(
		page.getByText('Only an account with the admin role can issue one.', { exact: true })
	).toBeVisible();
	// Both recipes name the same token, so both say where it comes from.
	await expect(page.getByText('from an admin', { exact: true })).toHaveCount(2);

	await expect(page.getByRole('heading', { name: 'API tokens', exact: true })).toHaveCount(0);
	await expect(page.getByRole('button', { name: 'Create token', exact: true })).toHaveCount(0);
});
