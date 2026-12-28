import type { APIRequestContext, Page } from '@playwright/test';
import {
	createRecipe,
	expect,
	holdToasts,
	loadFixture,
	openRecipeMenu,
	setLinkPreviews,
	SIGNED_OUT,
	test as base,
	tinyPng,
	uploadImage
} from './helpers';

// The crawler building a chat preview is not signed in, so every request
// below goes through `crawler`, which carries no session.
// Link previews are instance-wide and off by default; the tests that need
// them run in the desktop project only and switch them off again.
// Both tests flip the same instance-wide setting, so they run one after the
// other rather than in parallel.
base.describe.configure({ mode: 'serial' });

const test = base.extend<{ crawler: APIRequestContext }>({
	crawler: async ({ playwright, baseURL }, use) => {
		const crawler = await playwright.request.newContext({ baseURL, storageState: SIGNED_OUT });
		await use(crawler);
		await crawler.dispose();
	}
});

async function tags(request: APIRequestContext, path: string): Promise<Record<string, string>> {
	const html = await (await request.get(path)).text();
	const found: Record<string, string> = {};
	for (const [, key, value] of html.matchAll(
		/<meta\s+(?:property|name)="([^"]+)"\s+content="([^"]*)"/g
	)) {
		found[key] = value.replaceAll('&amp;', '&');
	}
	return found;
}

async function shareLink(
	page: Page,
	recipeId: string
): Promise<{ path: string; expiresAt: string | null }> {
	const response = await page.request.post(`/api/v1/recipes/${recipeId}/share-link`);
	expect(response.ok()).toBeTruthy();
	return (await response.json()) as { path: string; expiresAt: string | null };
}

test('a share link previews the recipe, a plain link the app', async ({
	page,
	crawler,
	owner,
	baseURL
}) => {
	const recipe = await createRecipe(page, { ...loadFixture(0), title: 'Preview' });
	const { title } = recipe;
	const cover = await uploadImage(page, recipe.id, tinyPng([60, 140, 70]));
	const origin = new URL(baseURL!).origin;

	try {
		await setLinkPreviews(owner, true);
		const link = await shareLink(page, recipe.id);
		expect(link.path).toMatch(new RegExp(`^/recipes/${recipe.slug}\\?share=`));
		expect(link.expiresAt).not.toBeNull();

		const shared = await tags(crawler, link.path);
		expect(shared['og:title']).toBe(title);
		expect(shared['og:url']).toBe(new URL(link.path, origin).href);
		const image = new URL(shared['og:image']);
		expect(image.origin).toBe(origin);
		expect(image.pathname).toBe(`/link-preview/${recipe.id}/${cover.id}`);
		expect(shared['twitter:image']).toBe(shared['og:image']);
		const picture = await crawler.get(image.pathname + image.search);
		expect(picture.status()).toBe(200);
		expect(picture.headers()['content-type']).toBe('image/jpeg');

		// Without the token the page is the app's, and the cover stays private.
		const plain = await tags(crawler, `/recipes/${recipe.slug}`);
		expect(plain['og:title']).toBe('Rezepte');
		expect(new URL(plain['og:image']).pathname).toBe('/og.png');
		expect((await crawler.get(image.pathname)).status()).toBe(404);

		// The recipe itself still takes a login.
		expect((await crawler.get(`/api/v1/recipes/${recipe.id}`)).status()).toBe(401);

		// Switched off, a link carries no token and previews the app.
		await setLinkPreviews(owner, false);
		const off = await shareLink(page, recipe.id);
		expect(off.path).toBe(`/recipes/${recipe.slug}`);
		expect(off.expiresAt).toBeNull();
		expect((await tags(crawler, link.path))['og:title']).toBe('Rezepte');
		expect((await crawler.get(image.pathname + image.search)).status()).toBe(404);
	} finally {
		await setLinkPreviews(owner, false);
	}
});

test('Copy link hands out a previewing link and renews it when the tab comes back', async ({
	page,
	context,
	crawler,
	owner
}) => {
	await context.grantPermissions(['clipboard-read', 'clipboard-write']);
	// A fake clock, so the page can be moved past the link's lifetime
	// without its renewal timer firing first. Installed before the first
	// navigation, as a clock installed later misses the page's timers.
	const now = Date.now();
	await page.clock.install({ time: now });
	await holdToasts(page);
	const recipe = await createRecipe(page, { ...loadFixture(0), title: 'Copied' });
	const { title } = recipe;
	const copied = async (times: number) => {
		await openRecipeMenu(page);
		await page.getByRole('menuitem', { name: 'Copy link' }).click();
		// Every toast stays: this copy is done once there is one more.
		await expect(page.getByText('Link copied', { exact: true })).toHaveCount(times);
		return page.evaluate(() => navigator.clipboard.readText());
	};

	try {
		await setLinkPreviews(owner, true);
		const first = page.waitForResponse((r) => r.url().endsWith(`/${recipe.id}/share-link`));
		await page.goto(`/recipes/${recipe.slug}`);
		await first;

		const link = await copied(1);
		expect(link).toMatch(new RegExp(`/recipes/${recipe.slug}\\?share=`));
		expect((await tags(crawler, new URL(link).pathname + new URL(link).search))['og:title']).toBe(
			title
		);

		// Twenty minutes later the tab becomes visible again: the page renews
		// its stale 15-minute link before anyone copies it.
		await page.clock.setSystemTime(now + 20 * 60_000);
		const renewed = page.waitForResponse((r) => r.url().endsWith(`/${recipe.id}/share-link`));
		await page.evaluate(() => {
			Object.defineProperty(document, 'visibilityState', {
				configurable: true,
				get: () => 'visible'
			});
			document.dispatchEvent(new Event('visibilitychange'));
		});
		await renewed;
		const again = await copied(2);
		expect(again).toMatch(/\?share=/);
		expect((await tags(crawler, new URL(again).pathname + new URL(again).search))['og:title']).toBe(
			title
		);
	} finally {
		await setLinkPreviews(owner, false);
	}
});

test.describe('the owner', () => {
	test.use({ account: 'owner' });

	test('switches link previews on and picks a lifetime', async ({ page, owner }) => {
		// One switch for the whole instance: only the desktop project flips it.
		// It starts off at 15 minutes, never assumed, and goes back off whatever
		// happens.
		await holdToasts(page);
		try {
			await setLinkPreviews(owner, false);
			await page.goto('/settings/users');
			await page.getByRole('heading', { name: 'Link previews', exact: true }).waitFor();
			const toggle = page.getByRole('switch', { name: 'Show recipes in link previews' });
			await expect(toggle).not.toBeChecked();
			await expect(
				page.getByRole('radiogroup', { name: 'How long a link shows the recipe' })
			).toHaveCount(0);

			await toggle.click();
			await expect(page.getByText('Link previews updated', { exact: true })).toBeVisible();
			await expect(page.getByRole('radio', { name: '15 min' })).toBeChecked();

			const saved = page.waitForResponse(
				(r) => r.request().method() === 'PATCH' && new URL(r.url()).pathname === '/api/v1/settings'
			);
			await page.getByRole('radio', { name: '1 hour' }).click();
			await expect(page.getByRole('radio', { name: '1 hour' })).toBeChecked();
			await saved;
			await page.reload();
			await page.getByRole('radio', { name: '1 hour' }).waitFor();
			await expect(page.getByRole('radio', { name: '1 hour' })).toBeChecked();
		} finally {
			await setLinkPreviews(owner, false);
		}
	});
});
