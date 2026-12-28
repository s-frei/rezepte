import type { Locator, Page } from '@playwright/test';
import {
	createRecipe,
	createUser,
	expect,
	frames,
	loadFixture,
	openLinkTab,
	signInAs,
	test,
	uniqueToken
} from './helpers';

// The public-sharing tests that never flip the instance-wide switch: they
// read a page no share backs, or answer the settings themselves, so they run
// beside the rest and on a phone too. public-shares.test.ts holds the others.

test('an unknown token', { tag: '@desktop-only' }, async ({ page }) => {
	await page.goto(`/s/${uniqueToken()}`);
	await page
		.getByRole('heading', { level: 1, name: 'This link has expired', exact: true })
		.waitFor();
	await expect(
		page.getByText('Whoever shared it can send you a new one.', { exact: true })
	).toBeVisible();
	// A way to learn what sent the link, not a way into the app.
	await expect(page.getByRole('link', { name: 'What is Rezepte?', exact: true })).toHaveAttribute(
		'href',
		'https://getrezepte.app/'
	);
	// Nothing was shared, so there is nothing to credit.
	await expect(page.getByRole('contentinfo')).toHaveCount(0);
});

// getPublicRecipe bypasses api() and must never let a network failure or a
// malformed body propagate into SvelteKit's generic error page: that would
// drop this route's own header along with the friendly message. The other
// failures are covered in src/lib/api/public.test.ts.
test('a public link that fails to load', { tag: '@desktop-only' }, async ({ page }) => {
	await page.route('**/api/v1/public/shares/**', (route) => route.abort());
	await page.goto(`/s/${uniqueToken()}`);
	await page.getByRole('img', { name: 'Rezepte', exact: true }).waitFor();
	await expect(
		page.getByText('Whoever shared it can send you a new one.', { exact: true })
	).toBeVisible();
});

/**
 * The sheet has its layout: the fonts its texts asked for are in, and the
 * preview's fit, which the sheet runs in the frame after them, is done.
 */
async function settled(page: Page) {
	await page.evaluate(async () => void (await document.fonts.ready));
	await frames(page);
}

// The tabs share one height on a phone: whatever the Link tab holds, the
// switch above and the buttons below never move on a switch, nor on a pick
// of the audience. Answered, not set: public sharing is instance-wide and
// this runs beside the rest.
for (const [name, publicShares, linked] of [
	['just for us', false, false],
	['with the choice', true, false],
	['with a public link', true, true]
] as const)
	test(
		`the switch and the buttons stay put across the tabs, ${name}`,
		{ tag: '@mobile-only' },
		async ({ page }) => {
			// Short enough that the public rows cost the preview a fit step, and
			// narrow enough that a detail one line taller than the other shows.
			await page.setViewportSize({ width: 300, height: 640 });
			// A share sheet for files and links, so both tabs lead with Share.
			await page.addInitScript(() => {
				Object.defineProperty(Navigator.prototype, 'canShare', { value: () => true });
				Object.defineProperty(Navigator.prototype, 'share', { value: () => Promise.resolve() });
			});
			const title = `Steady ${uniqueToken()}`;
			const recipe = await createRecipe(page, { ...loadFixture(0), title });
			const now = Date.now();
			const share = linked
				? {
						id: 'steady',
						recipe: { id: recipe.id, slug: recipe.slug, title },
						path: '/s/steadytoken',
						createdAt: new Date(now).toISOString(),
						startsAt: new Date(now).toISOString(),
						expiresAt: new Date(now + 7 * 86_400_000).toISOString(),
						status: 'active'
					}
				: null;
			await page.route('**/api/v1/settings', async (route) => {
				const response = await route.fetch();
				await route.fulfill({ response, json: { ...(await response.json()), publicShares } });
			});
			await page.route('**/api/v1/shares/by-recipe/*', (route) =>
				route.fulfill({ json: { share } })
			);

			await page.goto(`/recipes/${recipe.slug}`);
			await page.getByRole('button', { name: 'Share', exact: true }).click();
			const sheet = page.getByRole('dialog', { name: 'Pass on recipe' });
			const where = async (button: string) => {
				const tabs = await sheet.getByRole('radiogroup', { name: 'Pass on as' }).boundingBox();
				const primary = await sheet
					.getByRole('button', { name: button, exact: true })
					.boundingBox();
				return { tabs: Math.round(tabs!.y), buttons: Math.round(primary!.y) };
			};
			await expect(sheet.getByRole('button', { name: 'Share image', exact: true })).toBeVisible();
			await settled(page);
			const image = await where('Share image');

			await sheet.getByRole('radio', { name: 'Link', exact: true }).click();
			const everyone = sheet.getByRole('radio', { name: 'For everyone with the link' });
			if (linked) await expect(everyone).toBeChecked();
			const ticket = sheet.locator('[data-ticket]');
			await expect(ticket).toBeVisible();
			await expect.poll(() => where('Share link')).toEqual(image);
			if (!publicShares) return;

			// Each row's detail is as tall as the other's, so the sheet keeps its
			// height and both audiences show the ticket at one step.
			const size = async () => {
				const box = (await ticket.boundingBox())!;
				return `${Math.round(box.width)}x${Math.round(box.height)}`;
			};
			await settled(page);
			const before = await size();
			const other = linked ? sheet.getByRole('radio', { name: 'Just for us' }) : everyone;
			await other.click();
			await expect(other).toBeChecked();
			const primary = linked ? 'Share link' : 'Create public link';
			await expect(sheet.getByRole('button', { name: primary, exact: true })).toBeVisible();
			await settled(page);
			expect(await where(primary)).toEqual(image);
			expect(await size()).toBe(before);
		}
	);

/** A dialog's top and height: a centered box that grew would move both its edges. */
async function size(dialog: Locator) {
	const box = (await dialog.boundingBox())!;
	return [Math.round(box.y), Math.round(box.height)];
}

test(
	'the dialog keeps its size when the audience changes',
	{ tag: '@desktop-only' },
	async ({ page }) => {
		await page.route('**/api/v1/settings', async (route) => {
			const response = await route.fetch();
			await route.fulfill({ response, json: { ...(await response.json()), publicShares: true } });
		});
		await page.route('**/api/v1/shares/by-recipe/*', (route) =>
			route.fulfill({ json: { share: null } })
		);
		// A title over three lines makes the column taller than the preview, so a
		// detail taller than the other would grow the dialog.
		const recipe = await createRecipe(page, {
			...loadFixture(0),
			title: `Sized ${uniqueToken()}, a recipe whose title runs on over three lines of the dialog`
		});
		await page.goto(`/recipes/${recipe.slug}`);

		const sheet = await openLinkTab(page);
		await expect(sheet.getByRole('radio', { name: 'Just for us' })).toBeChecked();
		await expect(sheet.getByRole('button', { name: 'Copy link', exact: true })).toBeVisible();
		await settled(page);
		const us = await size(sheet);
		await sheet.getByRole('radio', { name: 'For everyone with the link' }).click();
		await expect(sheet.getByRole('button', { name: 'Create public link' })).toBeVisible();
		await settled(page);
		expect(await size(sheet)).toEqual(us);
	}
);

// The Image tab's facts card gives way rather than make that tab taller
// than the Link tab: a long title and a third button ("Share…", where the
// browser shares files) leave it no room.
for (const [length, more] of [
	['short', ''],
	['long', ', a recipe whose title runs on over three lines of the dialog']
])
	test(
		`the dialog keeps its size between the Image and Link tabs under a ${length} title`,
		{ tag: '@desktop-only' },
		async ({ page }) => {
			await page.addInitScript(() => {
				Object.defineProperty(Navigator.prototype, 'canShare', { value: () => true });
				Object.defineProperty(Navigator.prototype, 'share', { value: () => Promise.resolve() });
			});
			await page.route('**/api/v1/settings', async (route) => {
				const response = await route.fetch();
				await route.fulfill({
					response,
					json: { ...(await response.json()), publicShares: false }
				});
			});
			const title = `Sized ${uniqueToken()}${more}`;
			const recipe = await createRecipe(page, { ...loadFixture(0), title });
			await page.goto(`/recipes/${recipe.slug}`);
			await page.getByRole('button', { name: 'Pass on', exact: true }).click();
			const sheet = page.getByRole('dialog', { name: 'Pass on recipe' });
			await expect(sheet.getByRole('radio', { name: 'Image', exact: true })).toBeChecked();
			await expect(sheet.getByRole('button', { name: 'Share…' })).toBeVisible();
			const facts = sheet.getByRole('definition').first();
			const line = sheet.getByText(/^Servings 4 · Ingredients \d+ · Steps \d+/);
			// The short title leaves the card its room; the long one gets the line.
			await expect(length === 'short' ? facts : line).toBeVisible();
			await expect(length === 'short' ? line : facts).toBeHidden();
			await settled(page);
			const image = await size(sheet);
			await sheet.getByRole('radio', { name: 'Link', exact: true }).click();
			await expect(sheet.getByRole('button', { name: 'Copy link' })).toBeVisible();
			await settled(page);
			expect(await size(sheet)).toEqual(image);
		}
	);

// People are grouped by role, one list per group, so a row is found by name
// across all of them. A card the viewer may open is one link.
const rowOf = (page: Page, username: string) =>
	page.getByRole('listitem').filter({ hasText: username });

test.describe('the owner', () => {
	test.use({ account: 'owner' });

	for (const role of ['admin', 'user'] as const)
		test(
			`the owner switches the right to share of ${role === 'admin' ? 'an admin' : 'a member'}`,
			{ tag: '@desktop-only' },
			async ({ page, owner }) => {
				const username = `rank${role}${uniqueToken()}`;
				await createUser(owner, { username, role });
				await page.goto('/settings/users');
				await rowOf(page, username).getByRole('link').click();
				await expect(page.getByRole('switch', { name: 'May share publicly' })).toBeVisible();
			}
		);
});

test(
	'an admin switches the right to share of members only, not of another admin or their own',
	{ tag: '@desktop-only' },
	async ({ page, owner }) => {
		const token = uniqueToken();
		const admin = `rankadmin${token}`;
		const otherAdmin = `rankpeer${token}`;
		const member = `rankmember${token}`;
		await createUser(owner, { username: admin, role: 'admin' });
		await createUser(owner, { username: otherAdmin, role: 'admin' });
		await createUser(owner, { username: member });

		await signInAs(page, admin);
		await page.goto('/settings/users');
		// Every card's link comes with its row.
		await rowOf(page, member).getByRole('link').waitFor();
		await expect(rowOf(page, admin).getByRole('link')).toHaveAttribute('href', '/settings');
		await expect(rowOf(page, otherAdmin)).toBeVisible();
		await expect(rowOf(page, otherAdmin).getByRole('link')).toHaveCount(0);
		await rowOf(page, member).getByRole('link').click();
		await expect(page.getByRole('switch', { name: 'May share publicly' })).toBeVisible();
	}
);
